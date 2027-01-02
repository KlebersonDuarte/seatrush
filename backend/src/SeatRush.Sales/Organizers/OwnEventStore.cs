using Dapper;
using Npgsql;
using SeatRush.Sales.Events;

namespace SeatRush.Sales.Organizers;

public sealed class OwnEventStore(NpgsqlDataSource database)
{
    private const string Zone = "'America/Sao_Paulo'";

    // Every copy of the API remembers the opening for one second. With this distance they never disagree about it.
    private const string Soon = "statement_timestamp() + interval '5 seconds'";

    private const string ReserveTime = "interval '48 hours'";

    public async Task<IReadOnlyList<Room>> ListRoomsAsync(CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        var areas = await connection.QueryAsync<(Guid Id, string Name, string City, string Area, int Rows, int Seats)>(
            new CommandDefinition("""
                SELECT r.id, r.name, r.city, s.area, count(DISTINCT s.row_label)::int, count(*)::int
                FROM rooms r JOIN seats s ON s.room_id = r.id
                GROUP BY r.id, s.area
                ORDER BY r.name, r.id, count(*) DESC, s.area
                """, cancellationToken: cancellation));
        return
        [
            .. areas.GroupBy(area => (area.Id, area.Name, area.City)).Select(room => new Room(
                room.Key.Id, room.Key.Name, room.Key.City,
                [.. room.Select(area => new RoomArea(area.Area, area.Rows, area.Seats))]))
        ];
    }

    public Task<IReadOnlyList<OwnEvent>> ListAsync(Guid organizerId, CancellationToken cancellation) =>
        ReadAsync(organizerId, null, cancellation);

    public async Task<OwnEvent?> FindAsync(Guid organizerId, Guid eventId, CancellationToken cancellation) =>
        (await ReadAsync(organizerId, eventId, cancellation)).SingleOrDefault();

    private async Task<IReadOnlyList<OwnEvent>> ReadAsync(Guid organizerId, Guid? eventId, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        var events = await connection.QueryAsync<OwnEvent>(new CommandDefinition($"""
            SELECT e.id AS Id, e.name AS Name, e.artwork AS Artwork, r.name AS Room, r.city AS City,
                   e.sales_open_at AS SalesOpenAt, e.starts_at AS StartsAt, {EventCatalog.Status} AS Status,
                   e.admission_limit AS AdmissionLimit, e.entry_paused AS EntryPaused, c.public_total AS TotalTickets,
                   (SELECT count(*) FROM seat_allocations a WHERE a.event_id = e.id AND a.status = 'sold')::int AS TicketsSold,
                   (SELECT coalesce(sum(total_cents), 0) FROM orders o WHERE o.event_id = e.id AND o.status = 'paid') AS RevenueCents
            FROM events e
            JOIN rooms r ON r.id = e.room_id
            JOIN event_counters c ON c.event_id = e.id
            WHERE e.organizer_id = @organizerId AND (@eventId::uuid IS NULL OR e.id = @eventId)
            ORDER BY e.starts_at <= statement_timestamp(), abs(extract(epoch FROM e.starts_at - statement_timestamp())), e.id
            """, new { organizerId, eventId }, cancellationToken: cancellation));
        return events.AsList();
    }

    public async Task<PublishResult> PublishAsync(Guid organizerId, NewEvent wanted, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        await using var transaction = await connection.BeginTransactionAsync(cancellation);
        // Two publications in the same room wait for each other, so both see the other one.
        await connection.ExecuteAsync(new CommandDefinition(
            "SELECT pg_advisory_xact_lock(hashtextextended(@RoomId::text, 0))", new { wanted.RoomId },
            transaction, cancellationToken: cancellation));

        if (await FindRepeatedAsync(connection, organizerId, wanted, cancellation) is { } isSame)
            return isSame ? new PublishResult.Repeated() : new PublishResult.AnotherEvent();
        if (await FindFaultAsync(connection, wanted, cancellation) is { } fault) return new PublishResult.Invalid(fault);
        if (await FindNeighborAsync(connection, wanted, cancellation) is { } neighbor) return neighbor;

        var created = await connection.ExecuteAsync(new CommandDefinition($"""
            INSERT INTO events (id, room_id, name, artwork, admission_limit, sales_open_at, starts_at, organizer_id)
            VALUES (@Id, @RoomId, @Name, @Artwork, @AdmissionLimit,
                    coalesce(@SalesOpenAt::timestamp AT TIME ZONE {Zone}, {Soon}),
                    @StartsAt::timestamp AT TIME ZONE {Zone}, @organizerId)
            ON CONFLICT (id) DO NOTHING
            """, new
        {
            wanted.Id,
            wanted.RoomId,
            wanted.Name,
            wanted.Artwork,
            wanted.AdmissionLimit,
            wanted.SalesOpenAt,
            wanted.StartsAt,
            organizerId
        }, cancellationToken: cancellation));
        if (created == 0) return new PublishResult.AnotherEvent();
        await connection.ExecuteAsync(new CommandDefinition("""
            INSERT INTO price_areas (event_id, area, full_price_cents)
            SELECT @Id, area, cents FROM unnest(@areas, @cents) AS price (area, cents);
            SELECT create_event_counters(@Id)
            """, new
        {
            wanted.Id,
            areas = wanted.Prices.Select(price => price.Area).ToArray(),
            cents = wanted.Prices.Select(price => price.FullPriceCents).ToArray()
        }, cancellationToken: cancellation));
        await transaction.CommitAsync(CancellationToken.None);
        return new PublishResult.Published();
    }

    private static Task<bool?> FindRepeatedAsync(
        NpgsqlConnection connection, Guid organizerId, NewEvent wanted, CancellationToken cancellation) =>
        connection.QuerySingleOrDefaultAsync<bool?>(new CommandDefinition($"""
            SELECT organizer_id IS NOT DISTINCT FROM @organizerId AND room_id = @RoomId AND name = @Name
                   AND artwork = @Artwork AND admission_limit IS NOT DISTINCT FROM @AdmissionLimit
                   AND starts_at = @StartsAt::timestamp AT TIME ZONE {Zone}
                   AND (@SalesOpenAt::timestamp IS NULL OR sales_open_at = @SalesOpenAt::timestamp AT TIME ZONE {Zone})
                   AND (SELECT array_agg(area || ' ' || full_price_cents ORDER BY area || ' ' || full_price_cents)
                        FROM price_areas WHERE event_id = @Id)
                     = (SELECT array_agg(price ORDER BY price) FROM unnest(@prices) AS price)
            FROM events WHERE id = @Id
            """, new
        {
            wanted.Id,
            wanted.RoomId,
            wanted.Name,
            wanted.Artwork,
            wanted.AdmissionLimit,
            wanted.SalesOpenAt,
            wanted.StartsAt,
            organizerId,
            prices = wanted.Prices.Select(price => $"{price.Area} {price.FullPriceCents}").ToArray()
        }, cancellationToken: cancellation));

    private static async Task<EventFault?> FindFaultAsync(
        NpgsqlConnection connection, NewEvent wanted, CancellationToken cancellation)
    {
        var check = await connection.QuerySingleAsync<(string[]? Areas, bool IsPast, bool IsLate, bool IsFar)>(
            new CommandDefinition($"""
                SELECT (SELECT array_agg(DISTINCT area) FROM seats WHERE room_id = @RoomId),
                       opens_at < statement_timestamp(), starts_at < opens_at + {ReserveTime},
                       starts_at > statement_timestamp() + interval '2 years'
                FROM (SELECT coalesce(@SalesOpenAt::timestamp AT TIME ZONE {Zone}, {Soon}) AS opens_at,
                             @StartsAt::timestamp AT TIME ZONE {Zone} AS starts_at) AS wanted
                """, new { wanted.RoomId, wanted.SalesOpenAt, wanted.StartsAt }, cancellationToken: cancellation));
        if (check.Areas is null) return EventFault.UnknownRoom;
        if (!check.Areas.Order().SequenceEqual(wanted.Prices.Select(price => price.Area).Order())) return EventFault.WrongAreas;
        if (check.IsPast) return EventFault.OpeningInThePast;
        if (check.IsLate) return EventFault.OpeningTooLate;
        return check.IsFar ? EventFault.TooFarAhead : null;
    }

    private static Task<PublishResult.RoomBusy?> FindNeighborAsync(
        NpgsqlConnection connection, NewEvent wanted, CancellationToken cancellation) =>
        connection.QueryFirstOrDefaultAsync<PublishResult.RoomBusy>(new CommandDefinition($"""
            SELECT name AS EventName, starts_at AS StartsAt
            FROM events
            WHERE room_id = @RoomId
              AND starts_at > @StartsAt::timestamp AT TIME ZONE {Zone} - interval '4 hours'
              AND starts_at < @StartsAt::timestamp AT TIME ZONE {Zone} + interval '4 hours'
            ORDER BY starts_at
            """, new { wanted.RoomId, wanted.StartsAt }, cancellationToken: cancellation));

    public async Task<ChangeResult> RemoveAsync(Guid organizerId, Guid eventId, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        await using var transaction = await connection.BeginTransactionAsync(cancellation);
        if (await FindOpeningObstacleAsync(connection, organizerId, eventId, cancellation) is { } obstacle) return obstacle;
        if (await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
                "SELECT EXISTS (SELECT FROM orders WHERE event_id = @eventId)", new { eventId },
                cancellationToken: cancellation)))
            return ChangeResult.HasOrders;
        await connection.ExecuteAsync(new CommandDefinition("""
            DELETE FROM price_areas WHERE event_id = @eventId;
            DELETE FROM event_counters WHERE event_id = @eventId;
            DELETE FROM events WHERE id = @eventId
            """, new { eventId }, cancellationToken: cancellation));
        await transaction.CommitAsync(CancellationToken.None);
        return ChangeResult.Done;
    }

    public async Task<ChangeResult> ChangeOpeningAsync(
        Guid organizerId, Guid eventId, DateTime? salesOpenAt, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        await using var transaction = await connection.BeginTransactionAsync(cancellation);
        if (await FindOpeningObstacleAsync(connection, organizerId, eventId, cancellation) is { } obstacle) return obstacle;
        var check = await connection.QuerySingleAsync<(bool IsPast, bool IsLate)>(new CommandDefinition($"""
            SELECT coalesce(@salesOpenAt::timestamp AT TIME ZONE {Zone} < statement_timestamp(), false),
                   coalesce(@salesOpenAt::timestamp AT TIME ZONE {Zone} + {ReserveTime} > starts_at, false)
            FROM events WHERE id = @eventId
            """, new { eventId, salesOpenAt }, cancellationToken: cancellation));
        if (check.IsPast) return ChangeResult.OpeningInThePast;
        if (check.IsLate) return ChangeResult.OpeningTooLate;
        await connection.ExecuteAsync(new CommandDefinition($"""
            UPDATE events
            SET sales_open_at = greatest(coalesce(@salesOpenAt::timestamp AT TIME ZONE {Zone}, {Soon}), {Soon})
            WHERE id = @eventId
            """, new { eventId, salesOpenAt }, cancellationToken: cancellation));
        await transaction.CommitAsync(CancellationToken.None);
        return ChangeResult.Done;
    }

    public async Task<ChangeResult> PauseEntryAsync(
        Guid organizerId, Guid eventId, bool isPaused, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        var hasClosed = await connection.QuerySingleOrDefaultAsync<bool?>(new CommandDefinition("""
            UPDATE events
            SET entry_paused = CASE WHEN starts_at > statement_timestamp() THEN @isPaused ELSE entry_paused END
            WHERE id = @eventId AND organizer_id = @organizerId
            RETURNING starts_at <= statement_timestamp()
            """, new { organizerId, eventId, isPaused }, cancellationToken: cancellation));
        return hasClosed switch
        {
            null => ChangeResult.UnknownEvent,
            true => ChangeResult.SaleClosed,
            false => ChangeResult.Done
        };
    }

    private static async Task<ChangeResult?> FindOpeningObstacleAsync(
        NpgsqlConnection connection, Guid organizerId, Guid eventId, CancellationToken cancellation)
    {
        var canChange = await connection.QuerySingleOrDefaultAsync<bool?>(new CommandDefinition($"""
            SELECT sales_open_at > {Soon} FROM events
            WHERE id = @eventId AND organizer_id = @organizerId
            FOR UPDATE
            """, new { organizerId, eventId }, cancellationToken: cancellation));
        return canChange switch
        {
            null => ChangeResult.UnknownEvent,
            false => ChangeResult.AlreadyOpen,
            true => null
        };
    }

    public async Task<SalesReport?> ReportAsync(Guid organizerId, Guid eventId, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        await using var results = await connection.QueryMultipleAsync(new CommandDefinition($"""
            SELECT statement_timestamp() AS Now, {EventCatalog.Status} AS Status, e.sales_open_at AS SalesOpenAt,
                   e.admission_limit AS AdmissionLimit, e.entry_paused AS EntryPaused,
                   coalesce(sum(o.total_cents) FILTER (WHERE o.status = 'paid'), 0) AS RevenueCents,
                   coalesce(sum(s.seats) FILTER (WHERE o.status = 'cancelled'), 0)::int AS ReturnedTickets,
                   coalesce(sum(o.total_cents) FILTER (WHERE o.status = 'cancelled'), 0) AS ReturnedCents
            FROM events e
            LEFT JOIN orders o ON o.event_id = e.id AND o.status IN ('paid', 'cancelled')
            LEFT JOIN LATERAL (SELECT count(*) AS seats FROM order_seats WHERE order_id = o.id) AS s ON true
            WHERE e.id = @eventId AND e.organizer_id = @organizerId
            GROUP BY e.id;

            SELECT s.area AS Area, count(*)::int AS Seats,
                   count(*) FILTER (WHERE a.status = 'sold' AND a.price_type = 'full')::int AS "Full",
                   count(*) FILTER (WHERE a.status = 'sold' AND a.price_type = 'half')::int AS Half,
                   count(*) FILTER (WHERE a.status = 'sold' AND a.price_type = 'senior')::int AS Senior,
                   count(*) FILTER (WHERE a.status = 'held' AND a.expires_at > statement_timestamp())::int AS Held
            FROM events e
            JOIN price_areas p ON p.event_id = e.id
            JOIN seats s ON s.room_id = e.room_id AND s.area = p.area
            LEFT JOIN seat_allocations a ON a.event_id = e.id AND a.seat_id = s.id
            WHERE e.id = @eventId AND e.organizer_id = @organizerId
            GROUP BY s.area, p.full_price_cents
            ORDER BY p.full_price_cents DESC, s.area;

            SELECT count(s.seat_id)::int
            FROM generate_series(59, 0, -1) AS ago
            LEFT JOIN orders o ON o.event_id = @eventId AND o.paid_at IS NOT NULL
                AND o.paid_at > date_trunc('minute', statement_timestamp()) - interval '1 hour'
                AND date_trunc('minute', o.paid_at) = date_trunc('minute', statement_timestamp()) - ago * interval '1 minute'
            LEFT JOIN order_seats s ON s.order_id = o.id
            GROUP BY ago
            ORDER BY ago DESC
            """, new { organizerId, eventId }, cancellationToken: cancellation));
        if (await results.ReadSingleOrDefaultAsync<SalesReport>() is not { } report) return null;
        return report with
        {
            Areas = (await results.ReadAsync<AreaSales>()).AsList(),
            Pace = (await results.ReadAsync<int>()).AsList()
        };
    }
}

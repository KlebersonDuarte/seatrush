using Dapper;
using Microsoft.Extensions.Options;
using Npgsql;

namespace SeatRush.Api.Reservations;

public sealed class ReservationStore(NpgsqlDataSource database, IOptions<ReservationOptions> options)
{
    public async Task<ReserveResult> ReserveAsync(
        Guid eventId, Buyer buyer, IReadOnlyList<SeatChoice> choices, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        if (await FindSaleObstacleAsync(connection, eventId, cancellation) is { } obstacle) return obstacle;

        var prices = await ReadPricesAsync(connection, eventId, choices, cancellation);
        if (prices.Count != choices.Count) return new ReserveResult.UnknownSeat();

        // Runs in its own transaction: it locks the event counter, which must always be locked after the seats.
        await EndOverdueAsync(connection, eventId, buyer, cancellation);

        await using var transaction = await connection.BeginTransactionAsync(cancellation);
        var order = await CreateOrderAsync(connection, eventId, buyer, choices, prices, cancellation);
        if (order is null)
        {
            await transaction.RollbackAsync(cancellation);
            return await FindAsync(connection, eventId, buyer, cancellation) is { } current && IsSame(current, choices)
                ? new ReserveResult.Repeated(current)
                : new ReserveResult.AnotherReservation();
        }

        var taken = await TakeSeatsAsync(connection, eventId, order, choices, cancellation);
        if (taken.Count != choices.Count)
            return new ReserveResult.SeatsTaken(
                [.. choices.Select(choice => choice.SeatId).Except(taken.Select(seat => seat.SeatId))]);

        if (await CountTicketsAsync(connection, eventId, choices, taken, cancellation) is { } soldOut) return soldOut;

        await transaction.CommitAsync(CancellationToken.None);
        return await FindAsync(connection, eventId, buyer, cancellation) is { } created
            ? new ReserveResult.Created(created)
            : new ReserveResult.AnotherReservation();
    }

    public async Task<Reservation?> FindAsync(Guid eventId, Buyer buyer, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        return await FindAsync(connection, eventId, buyer, cancellation);
    }

    public async Task ReleaseAsync(Guid eventId, Buyer buyer, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        var orderId = await connection.QuerySingleOrDefaultAsync<Guid?>(new CommandDefinition("""
            SELECT id FROM orders WHERE event_id = @eventId AND buyer_hash = @Hash AND status = 'reserved'
            """, new { eventId, buyer.Hash }, cancellationToken: cancellation));
        if (orderId is not null) await EndAsync(connection, orderId.Value, "released", cancellation);
    }

    public async Task<IReadOnlyList<Guid>> FindOverdueAsync(CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        var orders = await connection.QueryAsync<Guid>(new CommandDefinition("""
            SELECT id FROM orders WHERE status = 'reserved' AND expires_at <= statement_timestamp() ORDER BY expires_at
            """, cancellationToken: cancellation));
        return orders.AsList();
    }

    public async Task ExpireAsync(Guid orderId, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        await EndAsync(connection, orderId, "expired", cancellation);
    }

    private static async Task<ReserveResult?> FindSaleObstacleAsync(
        NpgsqlConnection connection, Guid eventId, CancellationToken cancellation)
    {
        var sale = await connection.QuerySingleOrDefaultAsync<Sale>(new CommandDefinition("""
            SELECT sales_open_at AS OpensAt, sales_open_at <= statement_timestamp() AS HasOpened,
                   starts_at <= statement_timestamp() AS HasClosed
            FROM events WHERE id = @eventId
            """, new { eventId }, cancellationToken: cancellation));
        return sale switch
        {
            null => new ReserveResult.UnknownEvent(),
            { HasClosed: true } => new ReserveResult.SaleClosed(),
            { HasOpened: false } => new ReserveResult.SaleNotOpen(sale.OpensAt),
            _ => null
        };
    }

    private static async Task<IReadOnlyDictionary<Guid, int>> ReadPricesAsync(
        NpgsqlConnection connection, Guid eventId, IReadOnlyList<SeatChoice> choices, CancellationToken cancellation)
    {
        var fullPrices = await connection.QueryAsync<(Guid SeatId, int Cents)>(new CommandDefinition("""
            SELECT s.id, p.full_price_cents
            FROM events e
            JOIN price_areas p ON p.event_id = e.id
            JOIN seats s ON s.room_id = e.room_id AND s.area = p.area
            WHERE e.id = @eventId AND s.id = ANY(@seatIds)
            """, new { eventId, seatIds = SeatIds(choices) }, cancellationToken: cancellation));
        var types = choices.ToDictionary(choice => choice.SeatId, choice => choice.PriceType);
        return fullPrices.ToDictionary(
            price => price.SeatId, price => types[price.SeatId] is PriceType.Half ? price.Cents / 2 : price.Cents);
    }

    private async Task<NewOrder?> CreateOrderAsync(
        NpgsqlConnection connection, Guid eventId, Buyer buyer, IReadOnlyList<SeatChoice> choices,
        IReadOnlyDictionary<Guid, int> prices, CancellationToken cancellation)
    {
        var order = await connection.QuerySingleOrDefaultAsync<NewOrder>(new CommandDefinition("""
            INSERT INTO orders (event_id, buyer_hash, status, total_cents, created_at, expires_at)
            VALUES (@eventId, @Hash, 'reserved', @total, statement_timestamp(), statement_timestamp() + @HoldTime)
            ON CONFLICT (event_id, buyer_hash) WHERE status = 'reserved' DO NOTHING
            RETURNING id AS Id, expires_at AS ExpiresAt
            """, new { eventId, buyer.Hash, total = prices.Values.Sum(), options.Value.HoldTime },
            cancellationToken: cancellation));
        if (order is null) return null;

        await connection.ExecuteAsync(new CommandDefinition("""
            INSERT INTO order_seats (order_id, seat_id, price_type, price_cents)
            SELECT @Id, * FROM unnest(@seatIds, @priceTypes, @cents)
            """, new
        {
            order.Id,
            seatIds = SeatIds(choices),
            priceTypes = PriceTypes(choices),
            cents = choices.Select(choice => prices[choice.SeatId]).ToArray()
        }, cancellationToken: cancellation));
        return order;
    }

    private static async Task<IReadOnlyList<TakenSeat>> TakeSeatsAsync(
        NpgsqlConnection connection, Guid eventId, NewOrder order, IReadOnlyList<SeatChoice> choices,
        CancellationToken cancellation)
    {
        var taken = await connection.QueryAsync<TakenSeat>(new CommandDefinition("""
            INSERT INTO seat_allocations AS current (event_id, seat_id, order_id, price_type, status, expires_at)
            SELECT @eventId, choice.seat_id, @Id, choice.price_type, 'held', @ExpiresAt
            FROM unnest(@seatIds, @priceTypes) AS choice (seat_id, price_type)
            ORDER BY choice.seat_id
            ON CONFLICT (event_id, seat_id) DO UPDATE
            SET order_id = excluded.order_id, price_type = excluded.price_type, expires_at = excluded.expires_at
            WHERE current.status = 'held' AND current.expires_at <= statement_timestamp()
            RETURNING new.seat_id AS SeatId, old.price_type AS ExpiredType
            """, new
        {
            eventId,
            order.Id,
            order.ExpiresAt,
            seatIds = SeatIds(choices),
            priceTypes = PriceTypes(choices)
        }, cancellationToken: cancellation));
        return taken.AsList();
    }

    private static async Task<ReserveResult?> CountTicketsAsync(
        NpgsqlConnection connection, Guid eventId, IReadOnlyList<SeatChoice> choices, IReadOnlyList<TakenSeat> taken,
        CancellationToken cancellation)
    {
        var change = new
        {
            eventId,
            half = Added(PriceType.Half),
            full = Added(PriceType.Full)
        };
        var counted = await connection.ExecuteAsync(new CommandDefinition("""
            UPDATE event_counters c
            SET half_taken = c.half_taken + @half, full_taken = c.full_taken + @full
            FROM events e
            WHERE c.event_id = @eventId AND e.id = c.event_id
              AND c.half_taken + @half <= c.half_reserved
              AND (@full <= 0
                   OR c.full_taken + @full <= c.public_total - c.half_reserved
                   OR e.starts_at - interval '48 hours' <= statement_timestamp())
            """, change, cancellationToken: cancellation));
        if (counted == 1) return null;

        var (halfPriceSoldOut, reserveReleasedAt) = await connection.QuerySingleAsync<(bool, DateTime)>(
            new CommandDefinition("""
                SELECT c.half_taken + @half > c.half_reserved, e.starts_at - interval '48 hours'
                FROM event_counters c JOIN events e ON e.id = c.event_id
                WHERE c.event_id = @eventId
                """, change, cancellationToken: cancellation));
        return halfPriceSoldOut
            ? new ReserveResult.HalfPriceSoldOut()
            : new ReserveResult.FullPriceSoldOut(reserveReleasedAt);

        int Added(PriceType type) =>
            choices.Count(choice => choice.PriceType == type) - taken.Count(seat => seat.ExpiredType == type);
    }

    private static async Task EndOverdueAsync(
        NpgsqlConnection connection, Guid eventId, Buyer buyer, CancellationToken cancellation)
    {
        var orderId = await connection.QuerySingleOrDefaultAsync<Guid?>(new CommandDefinition("""
            SELECT id FROM orders
            WHERE event_id = @eventId AND buyer_hash = @Hash AND status = 'reserved'
              AND expires_at <= statement_timestamp()
            """, new { eventId, buyer.Hash }, cancellationToken: cancellation));
        if (orderId is not null) await EndAsync(connection, orderId.Value, "expired", cancellation);
    }

    private static async Task EndAsync(
        NpgsqlConnection connection, Guid orderId, string status, CancellationToken cancellation)
    {
        await using var transaction = await connection.BeginTransactionAsync(cancellation);
        var eventId = await connection.QuerySingleOrDefaultAsync<Guid?>(new CommandDefinition("""
            UPDATE orders SET status = @status WHERE id = @orderId AND status = 'reserved' RETURNING event_id
            """, new { orderId, status }, cancellationToken: cancellation));
        if (eventId is null) return;

        await connection.ExecuteAsync(new CommandDefinition("""
            SELECT FROM seat_allocations WHERE order_id = @orderId ORDER BY seat_id FOR UPDATE
            """, new { orderId }, cancellationToken: cancellation));
        var returned = (await connection.QueryAsync<string>(new CommandDefinition("""
            DELETE FROM seat_allocations WHERE order_id = @orderId RETURNING price_type
            """, new { orderId }, cancellationToken: cancellation))).AsList();
        await connection.ExecuteAsync(new CommandDefinition("""
            UPDATE event_counters SET half_taken = half_taken - @half, full_taken = full_taken - @full
            WHERE event_id = @eventId
            """, new
        {
            eventId,
            half = returned.Count(type => type == "half"),
            full = returned.Count(type => type == "full")
        }, cancellationToken: cancellation));
        await transaction.CommitAsync(CancellationToken.None);
    }

    private static async Task<Reservation?> FindAsync(
        NpgsqlConnection connection, Guid eventId, Buyer buyer, CancellationToken cancellation)
    {
        var reservation = await connection.QuerySingleOrDefaultAsync<Reservation>(new CommandDefinition("""
            SELECT id AS Id, expires_at AS ExpiresAt,
                   ceil(extract(epoch FROM expires_at - statement_timestamp()))::int AS SecondsLeft,
                   total_cents AS TotalCents
            FROM orders
            WHERE event_id = @eventId AND buyer_hash = @Hash AND status = 'reserved'
              AND expires_at > statement_timestamp()
            """, new { eventId, buyer.Hash }, cancellationToken: cancellation));
        if (reservation is null) return null;

        var seats = await connection.QueryAsync<ReservedSeat>(new CommandDefinition("""
            SELECT s.id AS SeatId, s.area AS Area, s.row_label AS Row, s.number AS Number,
                   o.price_type AS PriceType, o.price_cents AS PriceCents
            FROM order_seats o JOIN seats s ON s.id = o.seat_id
            WHERE o.order_id = @Id
            ORDER BY s.area, length(s.row_label), s.row_label, s.number
            """, new { reservation.Id }, cancellationToken: cancellation));
        return reservation with { Seats = seats.AsList() };
    }

    private static bool IsSame(Reservation reservation, IReadOnlyList<SeatChoice> choices) =>
        reservation.Seats.Select(seat => new SeatChoice(seat.SeatId, seat.PriceType)).ToHashSet().SetEquals(choices);

    private static Guid[] SeatIds(IReadOnlyList<SeatChoice> choices) => [.. choices.Select(choice => choice.SeatId)];

    private static string[] PriceTypes(IReadOnlyList<SeatChoice> choices) =>
        [.. choices.Select(choice => choice.PriceType is PriceType.Half ? "half" : "full")];

    private sealed record Sale(DateTime OpensAt, bool HasOpened, bool HasClosed);

    private sealed record NewOrder(Guid Id, DateTime ExpiresAt);

    private sealed record TakenSeat(Guid SeatId, PriceType? ExpiredType);
}

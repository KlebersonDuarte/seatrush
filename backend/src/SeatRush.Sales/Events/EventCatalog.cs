using Dapper;
using Npgsql;

namespace SeatRush.Sales.Events;

public enum SaleStatus { Scheduled, OnSale, Closed }

public enum SeatStatus { Available, Held, Sold }

public sealed record EventSummary(
    Guid Id, string Name, string Artwork, string Room, string City, DateTime SalesOpenAt, DateTime StartsAt, SaleStatus Status,
    int LowestPriceCents, int HighestPriceCents, int TotalTickets, int TicketsLeft);

public sealed record EventDetails(
    Guid Id, string Name, string Artwork, string Room, string City, DateTime SalesOpenAt, DateTime StartsAt, SaleStatus Status,
    int TotalTickets, int TicketsLeft, int HalfPriceTickets, int HalfPriceTicketsLeft, DateTime HalfPriceReservedUntil,
    bool HasLine, bool EntryPaused, DateTime Now)
{
    public IReadOnlyList<PriceArea> Areas { get; init; } = [];
}

// Without a limit the event has no line.
public sealed record Doors(
    int? Limit, DateTime OpensAt, bool HasOpened, bool HasClosed, bool HasTickets, bool EntryPaused);

public sealed record PriceArea(string Area, int FullPriceCents, int HalfPriceCents);

public sealed record MapSeat(Guid Id, string Area, string Row, int Number, SeatStatus Status);

public sealed record SeatChange(Guid Id, SeatStatus Status);

public sealed record RoomState(
    IReadOnlyDictionary<Guid, SeatStatus> Taken, int TicketsLeft, int HalfPriceTicketsLeft, bool EntryPaused,
    DateTime SalesOpenAt);

public sealed class EventCatalog(NpgsqlDataSource database)
{
    internal const string Status = """
        CASE WHEN e.starts_at <= statement_timestamp() THEN 'Closed'
             WHEN e.sales_open_at <= statement_timestamp() THEN 'OnSale'
             ELSE 'Scheduled' END
        """;

    public async Task<IEnumerable<EventSummary>> ListUpcomingAsync(CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        return await connection.QueryAsync<EventSummary>(new CommandDefinition($"""
            SELECT e.id AS Id, e.name AS Name, e.artwork AS Artwork, r.name AS Room, r.city AS City,
                   e.sales_open_at AS SalesOpenAt, e.starts_at AS StartsAt, {Status} AS Status,
                   min(p.full_price_cents) / 2 AS LowestPriceCents, max(p.full_price_cents) AS HighestPriceCents,
                   c.public_total AS TotalTickets, c.public_total - c.half_taken - c.general_taken AS TicketsLeft
            FROM events e
            JOIN rooms r ON r.id = e.room_id
            JOIN price_areas p ON p.event_id = e.id
            JOIN event_counters c ON c.event_id = e.id
            WHERE e.starts_at > statement_timestamp()
            GROUP BY e.id, r.id, c.event_id
            ORDER BY e.starts_at, e.id
            """, cancellationToken: cancellation));
    }

    public async Task<EventDetails?> FindAsync(Guid eventId, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        var details = await connection.QuerySingleOrDefaultAsync<EventDetails>(new CommandDefinition($"""
            SELECT e.id AS Id, e.name AS Name, e.artwork AS Artwork, r.name AS Room, r.city AS City,
                   e.sales_open_at AS SalesOpenAt, e.starts_at AS StartsAt, {Status} AS Status,
                   c.public_total AS TotalTickets, c.public_total - c.half_taken - c.general_taken AS TicketsLeft,
                   c.half_reserved AS HalfPriceTickets,
                   least(c.half_reserved - c.half_taken, c.public_total - c.half_taken - c.general_taken)
                       AS HalfPriceTicketsLeft,
                   e.starts_at - interval '48 hours' AS HalfPriceReservedUntil,
                   e.admission_limit IS NOT NULL AS HasLine, e.entry_paused AS EntryPaused, statement_timestamp() AS Now
            FROM events e
            JOIN rooms r ON r.id = e.room_id
            JOIN event_counters c ON c.event_id = e.id
            WHERE e.id = @eventId
            """, new { eventId }, cancellationToken: cancellation));
        if (details is null) return null;

        var areas = await connection.QueryAsync<PriceArea>(new CommandDefinition("""
            SELECT area AS Area, full_price_cents AS FullPriceCents, full_price_cents / 2 AS HalfPriceCents
            FROM price_areas
            WHERE event_id = @eventId
            ORDER BY full_price_cents DESC, area
            """, new { eventId }, cancellationToken: cancellation));
        return details with { Areas = areas.AsList() };
    }

    public async Task<Doors?> FindDoorsAsync(Guid eventId, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        return await connection.QuerySingleOrDefaultAsync<Doors>(new CommandDefinition("""
            SELECT e.admission_limit AS Limit, e.sales_open_at AS OpensAt,
                   e.sales_open_at <= statement_timestamp() AS HasOpened,
                   e.starts_at <= statement_timestamp() AS HasClosed,
                   c.public_total > c.half_taken + c.general_taken AS HasTickets, e.entry_paused AS EntryPaused
            FROM events e JOIN event_counters c ON c.event_id = e.id
            WHERE e.id = @eventId
            """, new { eventId }, cancellationToken: cancellation));
    }

    public async Task<IReadOnlyList<MapSeat>> ReadMapAsync(Guid eventId, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        var seats = await connection.QueryAsync<MapSeat>(new CommandDefinition("""
            SELECT s.id AS Id, s.area AS Area, s.row_label AS Row, s.number AS Number,
                   CASE WHEN a.status = 'sold' THEN 'Sold'
                        WHEN a.expires_at > statement_timestamp() THEN 'Held'
                        ELSE 'Available' END AS Status
            FROM events e
            JOIN price_areas p ON p.event_id = e.id
            JOIN seats s ON s.room_id = e.room_id AND s.area = p.area
            LEFT JOIN seat_allocations a ON a.event_id = e.id AND a.seat_id = s.id
            WHERE e.id = @eventId
            ORDER BY s.area, length(s.row_label), s.row_label, s.number
            """, new { eventId }, cancellationToken: cancellation));
        return seats.AsList();
    }

    public async Task<RoomState?> ReadRoomAsync(Guid eventId, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        await using var results = await connection.QueryMultipleAsync(new CommandDefinition("""
            SELECT c.public_total - c.half_taken - c.general_taken,
                   least(c.half_reserved - c.half_taken, c.public_total - c.half_taken - c.general_taken),
                   e.entry_paused, e.sales_open_at
            FROM event_counters c JOIN events e ON e.id = c.event_id
            WHERE c.event_id = @eventId;
            SELECT seat_id AS Id, CASE status WHEN 'sold' THEN 'Sold' ELSE 'Held' END AS Status
            FROM seat_allocations
            WHERE event_id = @eventId AND (status = 'sold' OR expires_at > statement_timestamp())
            """, new { eventId }, cancellationToken: cancellation));
        if (await results.ReadSingleOrDefaultAsync<(int Tickets, int HalfPrice, bool Paused, DateTime OpensAt)?>() is not { } sale) return null;
        var taken = await results.ReadAsync<SeatChange>();
        return new(taken.ToDictionary(seat => seat.Id, seat => seat.Status), sale.Tickets, sale.HalfPrice, sale.Paused, sale.OpensAt);
    }
}

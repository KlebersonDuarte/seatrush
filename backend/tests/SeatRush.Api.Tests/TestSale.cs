using System.Net.Http.Json;
using Dapper;

namespace SeatRush.Api.Tests;

public sealed record TestSale(ApiFixture Fixture, Guid EventId, IReadOnlyList<Guid> Seats)
{
    public string Path => $"/api/v1/events/{EventId}";

    public static async Task<TestSale> CreateAsync(
        ApiFixture fixture, int seats, int priceCents = 10_000, string opensIn = "-1 day", string startsIn = "30 days")
    {
        var eventId = Guid.CreateVersion7();
        await using var database = await fixture.Owner.OpenConnectionAsync();
        await database.ExecuteAsync("""
            INSERT INTO rooms (id, name, city) VALUES (@eventId, 'Test room', 'Test city');
            INSERT INTO seats (room_id, area, row_label, number)
            SELECT @eventId, 'Floor', 'A', number FROM generate_series(1, @seats) AS number;
            INSERT INTO events (id, room_id, name, sales_open_at, starts_at)
            VALUES (@eventId, @eventId, 'Test event', now() + @opensIn::interval, now() + @startsIn::interval);
            INSERT INTO price_areas (event_id, area, full_price_cents) VALUES (@eventId, 'Floor', @priceCents);
            SELECT create_event_counters(@eventId);
            """, new { eventId, seats, priceCents, opensIn, startsIn });
        var ids = await database.QueryAsync<Guid>(
            "SELECT id FROM seats WHERE room_id = @eventId ORDER BY number", new { eventId });
        return new(fixture, eventId, ids.AsList());
    }

    public Task<HttpResponseMessage> ReserveAsync(HttpClient buyer, params int[] positions) =>
        ReserveAsync(buyer, "full", positions);

    public Task<HttpResponseMessage> ReserveAsync(HttpClient buyer, string priceType, params int[] positions) =>
        buyer.PostAsJsonAsync($"{Path}/reservation", new
        {
            seats = positions.Select(position => new { seatId = Seats[position], priceType })
        });

    public async Task MakeOverdueAsync()
    {
        await using var database = await Fixture.Owner.OpenConnectionAsync();
        await database.ExecuteAsync("""
            UPDATE orders SET expires_at = now() - interval '1 second' WHERE event_id = @EventId AND status = 'reserved';
            UPDATE seat_allocations SET expires_at = now() - interval '1 second'
            WHERE event_id = @EventId AND status = 'held';
            """, new { EventId });
    }

    public async Task CleanAsync()
    {
        foreach (var order in await Fixture.Store.FindOverdueAsync(default))
            await Fixture.Store.ExpireAsync(order, default);
    }

    public async Task<(int Half, int Full)> AuditAsync()
    {
        await using var database = await Fixture.Owner.OpenConnectionAsync();
        var audit = await database.QuerySingleAsync<(int Half, int Full, int HalfSeats, int FullSeats, int Broken)>("""
            SELECT c.half_taken, c.full_taken,
                   (SELECT count(*) FROM seat_allocations WHERE event_id = @EventId AND price_type = 'half')::int,
                   (SELECT count(*) FROM seat_allocations WHERE event_id = @EventId AND price_type = 'full')::int,
                   (SELECT count(*) FROM orders o
                    WHERE o.event_id = @EventId AND o.status = 'reserved' AND o.expires_at > now()
                      AND (SELECT count(*) FROM order_seats WHERE order_id = o.id)
                       <> (SELECT count(*) FROM seat_allocations WHERE order_id = o.id))::int
            FROM event_counters c WHERE c.event_id = @EventId
            """, new { EventId });
        Assert.Equal((audit.HalfSeats, audit.FullSeats), (audit.Half, audit.Full));
        Assert.Equal(0, audit.Broken);
        return (audit.Half, audit.Full);
    }
}

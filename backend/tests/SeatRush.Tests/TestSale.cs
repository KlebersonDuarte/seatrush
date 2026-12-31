using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using SeatRush.Messages;
using SeatRush.Sales.Reservations;

namespace SeatRush.Tests;

public sealed record TestSale(ITestSystem System, Guid EventId, IReadOnlyList<Guid> Seats)
{
    public string Path => $"/api/v1/events/{EventId}";

    public static async Task<TestSale> CreateAsync(
        ITestSystem system, int seats, int priceCents = 10_000, string opensIn = "-1 day", string startsIn = "30 days",
        int? limit = null)
    {
        var eventId = Guid.CreateVersion7();
        await using var database = await system.Owner.OpenConnectionAsync();
        await database.ExecuteAsync("""
            INSERT INTO rooms (id, name, city) VALUES (@eventId, 'Test room', 'Test city');
            INSERT INTO seats (room_id, area, row_label, number)
            SELECT @eventId, 'Floor', 'A', number FROM generate_series(1, @seats) AS number;
            INSERT INTO events (id, room_id, name, sales_open_at, starts_at, admission_limit)
            VALUES (@eventId, @eventId, 'Test event', now() + @opensIn::interval, now() + @startsIn::interval, @limit);
            INSERT INTO price_areas (event_id, area, full_price_cents) VALUES (@eventId, 'Floor', @priceCents);
            SELECT create_event_counters(@eventId);
            """, new { eventId, seats, priceCents, opensIn, startsIn, limit });
        var ids = await database.QueryAsync<Guid>(
            "SELECT id FROM seats WHERE room_id = @eventId ORDER BY number", new { eventId });
        return new(system, eventId, ids.AsList());
    }

    public Task<HttpResponseMessage> ReserveAsync(HttpClient buyer, params int[] positions) =>
        ReserveAsync(buyer, "full", positions);

    public Task<HttpResponseMessage> ReserveAsync(HttpClient buyer, string priceType, params int[] positions) =>
        buyer.PostAsJsonAsync($"{Path}/reservation", new
        {
            seats = positions.Select(position => new { seatId = Seats[position], priceType })
        });

    public Task<HttpResponseMessage> PayAsync(
        HttpClient buyer, PaymentScenario scenario = PaymentScenario.Approve, Guid? key = null) =>
        SendPaymentAsync(buyer, (key ?? Guid.NewGuid()).ToString(), new { buyerName = "Ana Teste", scenario = Name(scenario) });

    public Task<HttpResponseMessage> SendPaymentAsync(HttpClient buyer, string? key, object body)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, $"{Path}/reservation/payment")
        {
            Content = JsonContent.Create(body)
        };
        if (key is not null) request.Headers.Add("Idempotency-Key", key);
        return buyer.SendAsync(request);
    }

    public async Task<TestOrder> StartPaymentAsync(
        HttpClient buyer, int[] positions, PaymentScenario scenario = PaymentScenario.Approve, string priceType = "full")
    {
        (await ReserveAsync(buyer, priceType, positions)).EnsureSuccessStatusCode();
        var response = await PayAsync(buyer, scenario);
        response.EnsureSuccessStatusCode();
        var order = await response.Content.ReadFromJsonAsync<JsonElement>();
        return await TestOrder.OpenAsync(System, buyer, order.GetProperty("id").GetGuid());
    }

    private static string Name(PaymentScenario scenario) => scenario.ToString().ToLowerInvariant();

    public Task MakeOverdueAsync() => EndInAsync("-1 second");

    public async Task EndInAsync(string time)
    {
        await using var database = await System.Owner.OpenConnectionAsync();
        await database.ExecuteAsync("""
            UPDATE orders SET expires_at = now() + @time::interval
            WHERE event_id = @EventId AND status IN ('reserved', 'paying');
            UPDATE seat_allocations SET expires_at = now() + @time::interval
            WHERE event_id = @EventId AND status = 'held';
            """, new { EventId, time });
    }

    public async Task TakeAndReturnLastHalfPriceAsync(TimeSpan time)
    {
        await using var database = await System.Owner.OpenConnectionAsync();
        await database.ExecuteAsync($"""
            DO $$
            DECLARE finish timestamptz := clock_timestamp() + interval '{time.TotalSeconds} seconds';
            BEGIN
                WHILE clock_timestamp() < finish LOOP
                    UPDATE event_counters SET half_taken = half_taken + 1
                    WHERE event_id = '{EventId}' AND half_taken < half_reserved;
                    IF FOUND THEN
                        COMMIT;
                        UPDATE event_counters SET half_taken = half_taken - 1 WHERE event_id = '{EventId}';
                    END IF;
                    COMMIT;
                END LOOP;
            END $$
            """);
    }

    public async Task OpenInAsync(string time)
    {
        await using var database = await System.Owner.OpenConnectionAsync();
        await database.ExecuteAsync(
            "UPDATE events SET sales_open_at = now() + @time::interval WHERE id = @EventId", new { EventId, time });
    }

    public async Task StartEventAsync(string ago = "1 second")
    {
        await using var database = await System.Owner.OpenConnectionAsync();
        await database.ExecuteAsync("""
            UPDATE events SET sales_open_at = now() - interval '90 days', starts_at = now() - @ago::interval
            WHERE id = @EventId
            """, new { EventId, ago });
    }

    public async Task CleanAsync()
    {
        var store = System.Service<ReservationStore>();
        await using var database = await System.Owner.OpenConnectionAsync();
        var own = await database.QueryAsync<Guid>("SELECT id FROM orders WHERE event_id = @EventId", new { EventId });
        foreach (var order in (await store.FindOverdueAsync(default)).Intersect(own))
            await store.ExpireAsync(order, default);
    }

    public async Task<(int Half, int General)> AuditAsync()
    {
        await using var database = await System.Owner.OpenConnectionAsync();
        var audit = await database.QuerySingleAsync<(int Half, int General, int HalfSeats, int GeneralSeats, int Broken)>("""
            SELECT c.half_taken, c.general_taken,
                   (SELECT count(*) FROM seat_allocations WHERE event_id = @EventId AND price_type = 'half')::int,
                   (SELECT count(*) FROM seat_allocations WHERE event_id = @EventId AND price_type <> 'half')::int,
                   (SELECT count(*) FROM orders o
                    WHERE o.event_id = @EventId AND (o.status = 'paid' OR o.status IN ('reserved', 'paying') AND o.expires_at > now())
                      AND (SELECT count(*) FROM order_seats WHERE order_id = o.id)
                       <> (SELECT count(*) FROM seat_allocations WHERE order_id = o.id)
                    OR o.event_id = @EventId AND o.status IN ('released', 'expired', 'cancelled')
                      AND EXISTS (SELECT FROM seat_allocations WHERE order_id = o.id)
                    OR o.event_id = @EventId
                      AND (SELECT count(*) FROM tickets WHERE order_id = o.id)
                       <> (SELECT count(*) FROM seat_allocations WHERE order_id = o.id AND status = 'sold'))::int
            FROM event_counters c WHERE c.event_id = @EventId
            """, new { EventId });
        Assert.Equal((audit.HalfSeats, audit.GeneralSeats), (audit.Half, audit.General));
        Assert.Equal(0, audit.Broken);
        return (audit.Half, audit.General);
    }
}

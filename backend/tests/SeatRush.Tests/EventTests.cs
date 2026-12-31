using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;

namespace SeatRush.Tests;

public sealed class EventTests(ApiFixture fixture)
{
    private readonly HttpClient visitor = fixture.Visitor();

    [Fact]
    public async Task Details_show_prices_total_and_half_price_tickets()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 11, priceCents: 10_001);

        var details = await visitor.GetFromJsonAsync<JsonElement>(sale.Path);

        Assert.Equal("on_sale", details.GetProperty("status").GetString());
        Assert.Equal(11, details.GetProperty("totalTickets").GetInt32());
        Assert.Equal(11, details.GetProperty("ticketsLeft").GetInt32());
        Assert.Equal(5, details.GetProperty("halfPriceTickets").GetInt32());
        Assert.Equal(5, details.GetProperty("halfPriceTicketsLeft").GetInt32());
        Assert.Equal(details.GetProperty("startsAt").GetDateTime().AddHours(-48),
            details.GetProperty("halfPriceReservedUntil").GetDateTime());
        var area = Assert.Single(details.GetProperty("areas").EnumerateArray());
        Assert.Equal(10_001, area.GetProperty("fullPriceCents").GetInt32());
        Assert.Equal(5_000, area.GetProperty("halfPriceCents").GetInt32());
    }

    [Theory]
    [InlineData("1 day", "30 days", "scheduled", true)]
    [InlineData("-1 day", "30 days", "on_sale", true)]
    [InlineData("-3 days", "-1 hour", "closed", false)]
    public async Task Status_follows_the_dates_and_started_events_leave_the_list(
        string opensIn, string startsIn, string status, bool listed)
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 2, opensIn: opensIn, startsIn: startsIn);

        var details = await visitor.GetFromJsonAsync<JsonElement>(sale.Path);
        var events = await visitor.GetFromJsonAsync<JsonElement>("/api/v1/events");

        Assert.Equal(status, details.GetProperty("status").GetString());
        Assert.Equal(listed, events.EnumerateArray().Any(item => item.GetProperty("id").GetGuid() == sale.EventId));
    }

    [Fact]
    public async Task The_artwork_of_the_show_follows_the_event_and_the_order()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 2);
        await using var database = await fixture.Owner.OpenConnectionAsync();
        await database.ExecuteAsync("UPDATE events SET artwork = 'moons' WHERE id = @EventId", new { sale.EventId });
        var buyer = await fixture.BuyerAsync();
        await sale.StartPaymentAsync(buyer, [0]);

        var details = await visitor.GetFromJsonAsync<JsonElement>(sale.Path);
        var events = await visitor.GetFromJsonAsync<JsonElement>("/api/v1/events");
        var orders = await buyer.GetFromJsonAsync<JsonElement>("/api/v1/orders");
        var listed = Assert.Single(orders.EnumerateArray());
        var order = await buyer.GetFromJsonAsync<JsonElement>($"/api/v1/orders/{listed.GetProperty("id").GetGuid()}");

        var inList = events.EnumerateArray().Single(item => item.GetProperty("id").GetGuid() == sale.EventId);
        Assert.All([details, inList, listed, order],
            item => Assert.Equal("moons", item.GetProperty("artwork").GetString()));
    }

    [Fact]
    public async Task Map_shows_held_expired_and_sold_seats()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        await sale.ReserveAsync(await fixture.BuyerAsync(), 0);
        await sale.MakeOverdueAsync();
        await sale.ReserveAsync(await fixture.BuyerAsync(), 1);
        await sale.ReserveAsync(await fixture.BuyerAsync(), 2);
        await using var database = await fixture.Owner.OpenConnectionAsync();
        await database.ExecuteAsync(
            "UPDATE seat_allocations SET status = 'sold' WHERE seat_id = @seat", new { seat = sale.Seats[2] });

        var map = await visitor.GetFromJsonAsync<JsonElement>($"{sale.Path}/seats");

        Assert.Equal(
            ["available", "held", "sold", "available"],
            map.EnumerateArray().Take(4).Select(seat => seat.GetProperty("status").GetString()));
        Assert.Equal(sale.Seats, map.EnumerateArray().Select(seat => seat.GetProperty("id").GetGuid()));
    }

    [Theory]
    [InlineData("/api/v1/events/0e000000-0000-4000-8000-00000000dead")]
    [InlineData("/api/v1/events/0e000000-0000-4000-8000-00000000dead/seats")]
    [InlineData("/api/v1/events/not-an-id")]
    [InlineData("/nothing")]
    public async Task Unknown_addresses_answer_not_found(string path) =>
        await ProblemAssert.RefusedAsync(await visitor.GetAsync(path), HttpStatusCode.NotFound, "not_found");
}

using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Dapper;

namespace SeatRush.Tests;

public sealed class ReservationTests(ApiFixture fixture)
{
    [Fact]
    public async Task A_reservation_takes_the_seats_for_five_minutes_with_server_prices()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10, priceCents: 10_001);
        var buyer = await fixture.BuyerAsync();

        var response = await buyer.PostAsJsonAsync($"{sale.Path}/reservation", new
        {
            seats = new[]
            {
                new { seatId = sale.Seats[1], priceType = "half", priceCents = 1 },
                new { seatId = sale.Seats[0], priceType = "full", priceCents = 1 }
            }
        });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var reservation = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(15_001, reservation.GetProperty("totalCents").GetInt32());
        Assert.InRange(reservation.GetProperty("secondsLeft").GetInt32(), 295, 300);
        Assert.Equal([10_001, 5_000],
            reservation.GetProperty("seats").EnumerateArray().Select(seat => seat.GetProperty("priceCents").GetInt32()));
        var current = await buyer.GetFromJsonAsync<JsonElement>($"{sale.Path}/reservation");
        Assert.Equal(reservation.GetProperty("id").GetGuid(), current.GetProperty("id").GetGuid());
        Assert.Equal((1, 1), await sale.AuditAsync());
    }

    [Fact]
    public async Task Taken_seats_are_named_and_the_free_ones_stay_free()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        await sale.ReserveAsync(await fixture.BuyerAsync(), 1);

        var late = await fixture.BuyerAsync();
        var problem = await ProblemAssert.RefusedAsync(
            await sale.ReserveAsync(late, 0, 1, 2), HttpStatusCode.Conflict, "seats_taken");

        Assert.Equal([sale.Seats[1]], problem.GetProperty("seatIds").EnumerateArray().Select(seat => seat.GetGuid()));
        Assert.Equal((0, 1), await sale.AuditAsync());
        Assert.Equal(HttpStatusCode.Created, (await sale.ReserveAsync(late, 0, 2)).StatusCode);
    }

    [Fact]
    public async Task Repeating_returns_the_same_reservation_and_other_seats_need_a_release()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();
        var first = await ReadIdAsync(await sale.ReserveAsync(buyer, 0, 1));

        var repeated = await sale.ReserveAsync(buyer, 1, 0);

        Assert.Equal(HttpStatusCode.OK, repeated.StatusCode);
        Assert.Equal(first, await ReadIdAsync(repeated));
        await ProblemAssert.RefusedAsync(
            await sale.ReserveAsync(buyer, 2), HttpStatusCode.Conflict, "reservation_exists");
        await ProblemAssert.RefusedAsync(
            await sale.ReserveAsync(buyer, "half", 0, 1), HttpStatusCode.Conflict, "reservation_exists");

        Assert.Equal(HttpStatusCode.NoContent, (await buyer.DeleteAsync($"{sale.Path}/reservation")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await buyer.DeleteAsync($"{sale.Path}/reservation")).StatusCode);
        Assert.Equal((0, 0), await sale.AuditAsync());
        Assert.Equal(HttpStatusCode.Created, (await sale.ReserveAsync(buyer, 2)).StatusCode);
    }

    [Fact]
    public async Task Buyers_only_reach_their_own_reservation()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var owner = await fixture.BuyerAsync();
        var stranger = await fixture.BuyerAsync();
        await sale.ReserveAsync(owner, 0);

        await ProblemAssert.RefusedAsync(
            await stranger.GetAsync($"{sale.Path}/reservation"), HttpStatusCode.NotFound, "not_found");
        await stranger.DeleteAsync($"{sale.Path}/reservation");

        Assert.Equal(HttpStatusCode.OK, (await owner.GetAsync($"{sale.Path}/reservation")).StatusCode);
    }

    [Fact]
    public async Task Starting_the_session_again_keeps_the_reservation()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();
        await sale.ReserveAsync(buyer, 0);

        await buyer.PostAsync("/api/v1/buyer-session", null);

        Assert.Equal(HttpStatusCode.OK, (await buyer.GetAsync($"{sale.Path}/reservation")).StatusCode);
    }

    [Fact]
    public async Task Reserving_and_paying_keep_the_browser_recognized_for_another_day()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 2);
        var cookie = await TestLine.CookieAsync(fixture);
        var buyer = fixture.Visitor();
        buyer.DefaultRequestHeaders.Add("Cookie", cookie);

        foreach (var answer in new[] { await sale.ReserveAsync(buyer, 0), await sale.PayAsync(buyer) })
        {
            answer.EnsureSuccessStatusCode();
            var renewed = answer.Headers.GetValues("Set-Cookie").Single(value => value.StartsWith(cookie, StringComparison.Ordinal));
            Assert.Contains("max-age=86400", renewed);
        }
    }

    [Fact]
    public async Task Answers_about_people_are_never_kept_by_the_browser()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 2);
        var buyer = await fixture.BuyerAsync();
        (await sale.ReserveAsync(buyer, 0)).EnsureSuccessStatusCode();

        foreach (var path in new[] { $"{sale.Path}/reservation", "/api/v1/orders", $"/api/v1/orders/{Guid.NewGuid()}" })
        {
            var answer = await buyer.GetAsync(path);
            Assert.True(answer.Headers.CacheControl?.NoStore, path);
            Assert.Equal("nosniff", answer.Headers.GetValues("X-Content-Type-Options").Single());
        }
    }

    [Fact]
    public async Task The_buyer_code_is_protected_in_the_browser_and_never_stored()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var visitor = fixture.Visitor();
        var cookie = (await visitor.PostAsync("/api/v1/buyer-session", null)).Headers.GetValues("Set-Cookie").Single();
        await sale.ReserveAsync(visitor, 0);

        Assert.All(["secure", "httponly", "samesite=lax", "path=/"],
            attribute => Assert.Contains(attribute, cookie, StringComparison.OrdinalIgnoreCase));
        await using var database = await fixture.Owner.OpenConnectionAsync();
        var stored = await database.QuerySingleAsync<byte[]>(
            "SELECT buyer_hash FROM orders WHERE event_id = @EventId", new { sale.EventId });
        var code = cookie.Split('=', 2)[1].Split(';')[0];
        Assert.NotEqual(code, System.Buffers.Text.Base64Url.EncodeToString(stored));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("short")]
    [InlineData("!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!")]
    [InlineData("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")]
    public async Task Without_a_valid_buyer_session_nothing_is_reserved(string? code)
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var visitor = fixture.Visitor();
        if (code is not null) visitor.DefaultRequestHeaders.Add("Cookie", $"__Host-seatrush-buyer={code}");

        await ProblemAssert.RefusedAsync(
            await sale.ReserveAsync(visitor, 0), HttpStatusCode.Unauthorized, "buyer_session_required");
        await ProblemAssert.RefusedAsync(
            await visitor.GetAsync($"{sale.Path}/reservation"), HttpStatusCode.Unauthorized, "buyer_session_required");
        await ProblemAssert.RefusedAsync(
            await visitor.DeleteAsync($"{sale.Path}/reservation"), HttpStatusCode.Unauthorized, "buyer_session_required");
        Assert.Equal((0, 0), await sale.AuditAsync());
    }

    [Theory]
    [InlineData("""{ "seats": [{ "seatId": "SEAT", "priceType": "half,senior" }] }""")]
    [InlineData("""{ "seats": [{ "seatId": "SEAT", "priceType": "full,senior" }] }""")]
    [InlineData("")]
    [InlineData("null")]
    [InlineData("{}")]
    [InlineData("{\"seats\":null}")]
    [InlineData("{\"seats\":[]}")]
    [InlineData("{\"seats\":[null]}")]
    [InlineData("{\"seats\":[{\"seatId\":\"SEAT\"}]}")]
    [InlineData("{\"seats\":[{\"priceType\":\"full\"}]}")]
    [InlineData("{\"seats\":[{\"seatId\":\"SEAT\",\"priceType\":1}]}")]
    [InlineData("{\"seats\":[{\"seatId\":\"SEAT\",\"priceType\":\"free\"}]}")]
    [InlineData("{\"seats\":[{\"seatId\":\"1\",\"priceType\":\"full\"}]}")]
    [InlineData("{\"seats\":[{\"seatId\":\"SEAT\",\"priceType\":\"full\"},{\"seatId\":\"SEAT\",\"priceType\":\"half\"}]}")]
    [InlineData("{\"seats\":[{\"seatId\":\"SEAT\"")]
    public async Task Bad_input_is_refused_without_reserving(string body)
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();
        var content = new StringContent(
            body.Replace("SEAT", sale.Seats[0].ToString()), Encoding.UTF8, "application/json");

        await ProblemAssert.RefusedAsync(
            await buyer.PostAsync($"{sale.Path}/reservation", content), HttpStatusCode.BadRequest, "invalid_request");
        Assert.Equal((0, 0), await sale.AuditAsync());
    }

    [Fact]
    public async Task Six_seats_are_the_limit()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 20);
        var buyer = await fixture.BuyerAsync();

        await ProblemAssert.RefusedAsync(
            await sale.ReserveAsync(buyer, 0, 1, 2, 3, 4, 5, 6), HttpStatusCode.BadRequest, "invalid_request");
        Assert.Equal(HttpStatusCode.Created, (await sale.ReserveAsync(buyer, 0, 1, 2, 3, 4, 5)).StatusCode);
    }

    [Fact]
    public async Task Seats_of_another_event_are_refused()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var other = await TestSale.CreateAsync(fixture, seats: 10);
        var mixed = sale with { Seats = [sale.Seats[0], other.Seats[0]] };

        await ProblemAssert.RefusedAsync(
            await mixed.ReserveAsync(await fixture.BuyerAsync(), 0, 1),
            HttpStatusCode.UnprocessableEntity, "unknown_seat");
        Assert.Equal((0, 0), await sale.AuditAsync());
    }

    [Theory]
    [InlineData("1 hour", "30 days", "sale_not_open")]
    [InlineData("-3 days", "-1 minute", "sale_closed")]
    public async Task Seats_are_only_sold_between_opening_and_start(string opensIn, string startsIn, string code)
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10, opensIn: opensIn, startsIn: startsIn);

        await ProblemAssert.RefusedAsync(
            await sale.ReserveAsync(await fixture.BuyerAsync(), 0), HttpStatusCode.Conflict, code);
    }

    [Fact]
    public async Task An_unknown_event_cannot_be_reserved()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10) with { EventId = Guid.CreateVersion7() };

        await ProblemAssert.RefusedAsync(
            await sale.ReserveAsync(await fixture.BuyerAsync(), 0), HttpStatusCode.NotFound, "not_found");
    }

    [Fact]
    public async Task Forty_percent_stays_reserved_for_half_price_until_48_hours_before()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10, startsIn: "49 hours");
        Assert.Equal(HttpStatusCode.Created,
            (await sale.ReserveAsync(await fixture.BuyerAsync(), 0, 1, 2, 3, 4, 5)).StatusCode);
        var late = await fixture.BuyerAsync();

        var problem = await ProblemAssert.RefusedAsync(
            await sale.ReserveAsync(late, 6), HttpStatusCode.Conflict, "full_price_sold_out");
        Assert.InRange(problem.GetProperty("reserveReleasedAt").GetDateTime(),
            DateTime.UtcNow.AddMinutes(50), DateTime.UtcNow.AddMinutes(70));
        Assert.Equal(HttpStatusCode.Created, (await sale.ReserveAsync(late, "half", 6, 7, 8, 9)).StatusCode);
        Assert.Equal((4, 6), await sale.AuditAsync());
    }

    [Fact]
    public async Task In_the_last_48_hours_full_price_uses_the_whole_room_and_half_price_keeps_its_limit()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10, startsIn: "47 hours");

        await ProblemAssert.RefusedAsync(
            await sale.ReserveAsync(await fixture.BuyerAsync(), "half", 0, 1, 2, 3, 4),
            HttpStatusCode.Conflict, "half_price_sold_out");
        await sale.ReserveAsync(await fixture.BuyerAsync(), 0, 1, 2, 3, 4, 5);
        Assert.Equal(HttpStatusCode.Created,
            (await sale.ReserveAsync(await fixture.BuyerAsync(), 6, 7, 8, 9)).StatusCode);
        Assert.Equal((0, 10), await sale.AuditAsync());
    }

    private static async Task<Guid> ReadIdAsync(HttpResponseMessage response) =>
        (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
}

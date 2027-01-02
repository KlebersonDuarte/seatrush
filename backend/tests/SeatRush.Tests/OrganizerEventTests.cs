using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using SeatRush.Api.Lines;

namespace SeatRush.Tests;

public sealed class OrganizerEventTests(ApiFixture fixture)
{
    [Fact]
    public async Task A_published_event_appears_to_buyers_with_the_times_of_sao_paulo()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var eventId = await organizer.PublishAsync(draft => draft["name"] = "  Test event  ");

        var shown = await fixture.Visitor().GetFromJsonAsync<JsonElement>($"/api/v1/events/{eventId}");

        Assert.Equal("Test event", shown.GetProperty("name").GetString());
        Assert.Equal("scheduled", shown.GetProperty("status").GetString());
        Assert.Equal((10, 4), (shown.GetProperty("totalTickets").GetInt32(), shown.GetProperty("halfPriceTickets").GetInt32()));
        Assert.True(shown.GetProperty("hasLine").GetBoolean());
        Assert.Equal(
            DateTime.Parse(TestOrganizer.Local(20)).AddHours(3), shown.GetProperty("startsAt").GetDateTime().ToUniversalTime());
        Assert.Equal(
            DateTime.Parse(TestOrganizer.Local(2, "10:00")).AddHours(3),
            shown.GetProperty("salesOpenAt").GetDateTime().ToUniversalTime());
        var own = (await organizer.Client.GetFromJsonAsync<JsonElement>($"{TestOrganizer.Path}/events")).EnumerateArray().Single();
        Assert.Equal(eventId, own.GetProperty("id").GetGuid());
    }

    [Fact]
    public async Task Without_an_opening_the_sale_starts_in_a_few_seconds()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var eventId = await organizer.PublishAsync(draft => (draft["salesOpenAt"], draft["admissionLimit"]) = (null, null));

        Assert.Equal("scheduled", (await organizer.ReadAsync(eventId)).GetProperty("status").GetString());
        await Task.Delay(5_200);
        Assert.Equal("on_sale", (await organizer.ReadAsync(eventId)).GetProperty("status").GetString());
    }

    [Fact]
    public async Task Publishing_twice_creates_one_event_and_other_details_are_refused()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var draft = TestOrganizer.Draft(await TestOrganizer.CreateRoomAsync(fixture));
        var eventId = Guid.NewGuid();

        var answers = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => organizer.PublishAsync(eventId, draft)));

        Assert.Single(answers, answer => answer.StatusCode is HttpStatusCode.Created);
        Assert.Equal(5, answers.Count(answer => answer.StatusCode is HttpStatusCode.OK));
        draft["prices"] = new object[]
        {
            new { area = "Floor", fullPriceCents = 90_000 }, new { area = "Balcony", fullPriceCents = 5_000 }
        };
        await ProblemAssert.RefusedAsync(
            await organizer.PublishAsync(eventId, draft), HttpStatusCode.Conflict, "event_exists");
        await ProblemAssert.RefusedAsync(
            await (await TestOrganizer.CreateAsync(fixture)).PublishAsync(eventId, draft), HttpStatusCode.Conflict, "event_exists");
    }

    [Fact]
    public async Task Two_people_cannot_use_the_same_room_at_the_same_time()
    {
        var organizers = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => TestOrganizer.CreateAsync(fixture)));
        var room = await TestOrganizer.CreateRoomAsync(fixture);
        var draft = TestOrganizer.Draft(room);

        var answers = await Task.WhenAll(organizers.Select(organizer => organizer.PublishAsync(Guid.NewGuid(), draft)));

        Assert.Single(answers, answer => answer.StatusCode is HttpStatusCode.Created);
        await ProblemAssert.RefusedAsync(
            answers.First(answer => answer.StatusCode is not HttpStatusCode.Created), HttpStatusCode.Conflict, "room_busy");
        draft["startsAt"] = TestOrganizer.Local(20, "17:01");
        await ProblemAssert.RefusedAsync(
            await organizers[0].PublishAsync(Guid.NewGuid(), draft), HttpStatusCode.Conflict, "room_busy");
        draft["startsAt"] = TestOrganizer.Local(20, "17:00");
        Assert.Equal(HttpStatusCode.Created, (await organizers[0].PublishAsync(Guid.NewGuid(), draft)).StatusCode);
    }

    public static TheoryData<string, object?, string> WrongDetails => new()
    {
        { "name", "", "name" },
        { "name", "   ", "name" },
        { "name", new string('a', 81), "name" },
        { "name", "Show\0", "name" },
        { "name", "Show \u202Etxt", "name" },
        { "roomId", Guid.NewGuid(), "roomId" },
        { "admissionLimit", 0, "admissionLimit" },
        { "admissionLimit", 1_001, "admissionLimit" },
        { "salesOpenAt", TestOrganizer.Local(-1), "salesOpenAt" },
        { "salesOpenAt", TestOrganizer.Local(18, "21:01"), "salesOpenAt" },
        { "salesOpenAt", "0001-01-01T00:00", "salesOpenAt" },
        { "salesOpenAt", TestOrganizer.Local(3) + ":00Z", "salesOpenAt" },
        { "startsAt", TestOrganizer.Local(800), "startsAt" },
        { "startsAt", "9999-12-31T23:59:59.9999999", "startsAt" },
        { "startsAt", TestOrganizer.Local(20) + ":00-08:00", "startsAt" },
        { "prices", Array.Empty<object>(), "prices" },
        { "prices", new object?[] { null }, "prices" },
        { "prices", new[] { new { area = "Floor", fullPriceCents = 100 } }, "prices" },
        { "prices", Prices("Floor", "Floor"), "prices" },
        { "prices", Prices("Floor", "Roof"), "prices" },
        { "prices", Prices("Floor", "Bal\0cony"), "prices" },
        { "prices", Prices("Floor", "Balcony", 99), "prices" },
        { "prices", Prices("Floor", "Balcony", -5_000), "prices" },
        { "prices", Prices("Floor", "Balcony", 1_000_001), "prices" }
    };

    private static object Prices(string first, string second, int cents = 5_000) =>
        new[] { new { area = first, fullPriceCents = 10_000 }, new { area = second, fullPriceCents = cents } };

    [Theory]
    [MemberData(nameof(WrongDetails), DisableDiscoveryEnumeration = true)]
    public async Task Wrong_details_point_to_the_field(string detail, object? value, string field)
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var draft = TestOrganizer.Draft(await TestOrganizer.CreateRoomAsync(fixture));
        draft[detail] = value;

        var problem = await ProblemAssert.RefusedAsync(
            await organizer.PublishAsync(Guid.NewGuid(), draft), HttpStatusCode.UnprocessableEntity, "invalid_event");

        Assert.Equal(field, problem.GetProperty("field").GetString());
    }

    [Fact]
    public async Task An_event_that_is_too_soon_points_to_the_start_when_the_sale_opens_now()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var draft = TestOrganizer.Draft(await TestOrganizer.CreateRoomAsync(fixture));
        (draft["salesOpenAt"], draft["startsAt"]) = (null, TestOrganizer.Local(1));

        var problem = await ProblemAssert.RefusedAsync(
            await organizer.PublishAsync(Guid.NewGuid(), draft), HttpStatusCode.UnprocessableEntity, "invalid_event");

        Assert.Equal("startsAt", problem.GetProperty("field").GetString());
    }

    [Theory]
    [InlineData("artwork", "7")]
    [InlineData("artwork", "beams,moons")]
    [InlineData("name", null)]
    [InlineData("startsAt", "tomorrow")]
    [InlineData("roomId", "x")]
    [InlineData("name", @"\ud800")]
    public async Task A_broken_request_is_refused_without_an_error(string detail, string? value)
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var draft = TestOrganizer.Draft(await TestOrganizer.CreateRoomAsync(fixture));
        draft[detail] = value;
        var body = JsonSerializer.Serialize(draft).Replace(@"\\ud800", @"\ud800");

        var response = await organizer.Client.PutAsync(
            $"{TestOrganizer.Path}/events/{Guid.NewGuid()}", new StringContent(body, null, "application/json"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task The_opening_changes_until_the_sale_is_about_to_open()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var eventId = await organizer.PublishAsync();

        Assert.Equal(HttpStatusCode.NoContent, (await organizer.OpenAsync(eventId, TestOrganizer.Local(3, "08:30"))).StatusCode);
        Assert.Equal(
            DateTime.Parse(TestOrganizer.Local(3, "08:30")).AddHours(3),
            (await organizer.ReadAsync(eventId)).GetProperty("salesOpenAt").GetDateTime().ToUniversalTime());
        await ProblemAssert.RefusedAsync(
            await organizer.OpenAsync(eventId, TestOrganizer.Local(-1)), HttpStatusCode.UnprocessableEntity, "invalid_event");
        await ProblemAssert.RefusedAsync(
            await organizer.OpenAsync(eventId, TestOrganizer.Local(19)), HttpStatusCode.UnprocessableEntity, "invalid_event");

        Assert.Equal(HttpStatusCode.NoContent, (await organizer.OpenAsync(eventId)).StatusCode);
        foreach (var answer in new[]
        {
            await organizer.OpenAsync(eventId, TestOrganizer.Local(4)), await organizer.OpenAsync(eventId),
            await organizer.Client.DeleteAsync($"{TestOrganizer.Path}/events/{eventId}")
        })
            await ProblemAssert.RefusedAsync(answer, HttpStatusCode.Conflict, "already_open");
    }

    [Fact]
    public async Task Opening_now_keeps_the_order_of_who_came_early()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var sale = await TestSale.CreateAsync(fixture, seats: 10, opensIn: "30 minutes", limit: 1);
        await organizer.OwnAsync(sale);
        var early = await fixture.BuyersAsync(3);
        foreach (var buyer in early) Assert.Equal(LinePhase.Early, (await sale.JoinAsync(buyer)).Phase);

        (await organizer.OpenAsync(sale.EventId)).EnsureSuccessStatusCode();
        await Task.Delay(5_500);
        var late = await fixture.BuyerAsync();
        await sale.JoinAsync(late);

        var places = new List<LineUpdate>();
        foreach (var buyer in early) places.Add(await sale.LookAsync(buyer));
        Assert.Single(places, place => place.Phase is LinePhase.Called);
        Assert.Equal(3, (await sale.LookAsync(late)).Position);
    }

    [Fact]
    public async Task A_new_opening_reaches_the_line_and_the_map()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var sale = await TestSale.CreateAsync(fixture, seats: 2, opensIn: "30 minutes", limit: 1);
        await organizer.OwnAsync(sale);
        var cookie = await TestLine.CookieAsync(fixture);
        var buyer = fixture.Visitor();
        buyer.DefaultRequestHeaders.Add("Cookie", cookie);
        await sale.JoinAsync(buyer);
        await using var page = TestLine.WatchAsync(fixture.Api, sale.EventId, cookie).GetAsyncEnumerator();
        await using var room = await WatchedRoom.OpenAsync(fixture.Api, sale.EventId);
        var before = (await room.NextAsync()).SalesOpenAt;
        Assert.True(await page.MoveNextAsync());
        Assert.InRange(page.Current.SecondsLeft, 1_700, 1_800);

        (await organizer.OpenAsync(sale.EventId, TestOrganizer.Local(5))).EnsureSuccessStatusCode();

        Assert.True((await room.NextAsync()).SalesOpenAt > before.AddDays(3));
        Assert.True(await page.MoveNextAsync());
        Assert.Equal(LinePhase.Early, page.Current.Phase);
        Assert.InRange(page.Current.SecondsLeft, 3 * 86_400, 6 * 86_400);
    }

    [Fact]
    public async Task A_removed_event_disappears_for_everyone()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var eventId = await organizer.PublishAsync();
        await using var room = await WatchedRoom.OpenAsync(fixture.Api, eventId);
        await room.NextAsync();

        Assert.Equal(
            HttpStatusCode.NoContent, (await organizer.Client.DeleteAsync($"{TestOrganizer.Path}/events/{eventId}")).StatusCode);

        Assert.False(await room.HasNextAsync());
        Assert.Equal(HttpStatusCode.NotFound, (await fixture.Visitor().GetAsync($"/api/v1/events/{eventId}")).StatusCode);
        await ProblemAssert.RefusedAsync(
            await organizer.Client.DeleteAsync($"{TestOrganizer.Path}/events/{eventId}"), HttpStatusCode.NotFound, "not_found");
    }

    [Fact]
    public async Task An_event_with_orders_stays_even_when_its_opening_moves_to_the_future()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var sale = await TestSale.CreateAsync(fixture, seats: 2);
        await organizer.OwnAsync(sale);
        (await sale.ReserveAsync(await fixture.BuyerAsync(), 0)).EnsureSuccessStatusCode();
        await sale.OpenInAsync("7 days");

        await ProblemAssert.RefusedAsync(
            await organizer.Client.DeleteAsync($"{TestOrganizer.Path}/events/{sale.EventId}"),
            HttpStatusCode.Conflict, "event_has_orders");

        Assert.Equal((0, 1), await sale.AuditAsync());
    }

    [Fact]
    public async Task The_line_ends_when_its_event_is_removed()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var sale = await TestSale.CreateAsync(fixture, seats: 2, opensIn: "30 minutes", limit: 1);
        await organizer.OwnAsync(sale);
        var cookie = await TestLine.CookieAsync(fixture);
        var buyer = fixture.Visitor();
        buyer.DefaultRequestHeaders.Add("Cookie", cookie);
        await sale.JoinAsync(buyer);
        await using var page = TestLine.WatchAsync(fixture.Api, sale.EventId, cookie).GetAsyncEnumerator();
        Assert.True(await page.MoveNextAsync());

        (await organizer.Client.DeleteAsync($"{TestOrganizer.Path}/events/{sale.EventId}")).EnsureSuccessStatusCode();

        Assert.False(await page.MoveNextAsync());
    }

    [Fact]
    public async Task While_paused_nobody_new_is_called_and_those_inside_continue()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 2);
        await organizer.OwnAsync(sale);
        var (inside, called, waiting) = (await fixture.BuyerAsync(), await fixture.BuyerAsync(), await fixture.BuyerAsync());
        await sale.GoInAsync(inside);
        Assert.Equal(LinePhase.Called, (await sale.JoinAsync(called)).Phase);

        Assert.Equal(HttpStatusCode.NoContent, (await organizer.PauseAsync(sale.EventId)).StatusCode);
        await Task.Delay(1_100);
        await sale.JoinAsync(waiting);

        (await sale.EnterAsync(called)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Created, (await sale.ReserveAsync(inside, 0)).StatusCode);
        await sale.LeaveAsync(inside);
        var place = await sale.LookAsync(waiting);
        Assert.Equal((LinePhase.Waiting, 1, true), (place.Phase, place.Position, place.EntryPaused));

        await organizer.PauseAsync(sale.EventId, paused: false);
        Assert.False((await sale.WaitForAsync(waiting, LinePhase.Called)).EntryPaused);
    }

    [Fact]
    public async Task Without_a_line_a_pause_stops_new_reservations_and_keeps_payments()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        await organizer.OwnAsync(sale);
        var (early, late) = (await fixture.BuyerAsync(), await fixture.BuyerAsync());
        (await sale.ReserveAsync(early, 0)).EnsureSuccessStatusCode();
        await using var room = await WatchedRoom.OpenAsync(fixture.Api, sale.EventId);
        Assert.False((await room.NextAsync()).EntryPaused);

        await organizer.PauseAsync(sale.EventId);

        Assert.True((await room.NextAsync()).EntryPaused);
        await Task.Delay(1_100);
        await ProblemAssert.RefusedAsync(await sale.ReserveAsync(late, 1), HttpStatusCode.Conflict, "entry_paused");
        (await sale.PayAsync(early)).EnsureSuccessStatusCode();

        await organizer.PauseAsync(sale.EventId, paused: false);
        await Task.Delay(1_100);
        Assert.Equal(HttpStatusCode.Created, (await sale.ReserveAsync(late, 1)).StatusCode);
    }

    [Fact]
    public async Task A_finished_event_cannot_be_paused()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var sale = await TestSale.CreateAsync(fixture, seats: 1);
        await organizer.OwnAsync(sale);
        await sale.StartEventAsync();

        await ProblemAssert.RefusedAsync(await organizer.PauseAsync(sale.EventId), HttpStatusCode.Conflict, "sale_closed");
        var finished = await organizer.ReadAsync(sale.EventId);
        Assert.Equal(("closed", false), (finished.GetProperty("status").GetString(), finished.GetProperty("entryPaused").GetBoolean()));
    }

    [Fact]
    public async Task The_database_refuses_to_remove_an_event_with_orders()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 2);
        (await sale.ReserveAsync(await fixture.BuyerAsync(), 0)).EnsureSuccessStatusCode();
        await using var database = new Npgsql.NpgsqlConnection(fixture.AppConnection);

        var refusal = await Assert.ThrowsAsync<Npgsql.PostgresException>(() => database.ExecuteAsync("""
            DELETE FROM price_areas WHERE event_id = @EventId;
            DELETE FROM event_counters WHERE event_id = @EventId;
            DELETE FROM events WHERE id = @EventId
            """, new { sale.EventId }));

        Assert.Equal(Npgsql.PostgresErrorCodes.ForeignKeyViolation, refusal.SqlState);
        Assert.Equal((0, 1), await sale.AuditAsync());
    }
}

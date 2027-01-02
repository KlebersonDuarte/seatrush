using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using SeatRush.Api.Lines;
using SeatRush.Messages;
using StackExchange.Redis;

namespace SeatRush.Tests;

public sealed class LineTests(ApiFixture fixture)
{
    [Fact]
    public async Task Only_whoever_goes_in_can_choose_seats()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);
        var (first, second) = (await fixture.BuyerAsync(), await fixture.BuyerAsync());
        await ProblemAssert.RefusedAsync(await sale.ReserveAsync(first, 0), HttpStatusCode.Forbidden, "turn_required");

        await sale.GoInAsync(first);
        var waiting = await sale.JoinAsync(second);

        Assert.Equal((LinePhase.Waiting, 1, 1), (waiting.Phase, waiting.Position, waiting.People));
        await ProblemAssert.RefusedAsync(await sale.EnterAsync(second), HttpStatusCode.Conflict, "not_your_turn");
        await ProblemAssert.RefusedAsync(await sale.ReserveAsync(second, 1), HttpStatusCode.Forbidden, "turn_required");
        Assert.Equal(HttpStatusCode.Created, (await sale.ReserveAsync(first, 0)).StatusCode);
    }

    [Fact]
    public async Task Whoever_comes_early_is_drawn_and_the_others_follow_in_order()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 100, opensIn: "10 minutes", limit: 1);
        var early = await fixture.BuyersAsync(30);
        foreach (var buyer in early)
            Assert.Equal((LinePhase.Early, 0), Summary(await sale.JoinAsync(buyer)));
        await ProblemAssert.RefusedAsync(await sale.EnterAsync(early[0]), HttpStatusCode.Conflict, "not_your_turn");
        await ProblemAssert.RefusedAsync(await sale.ReserveAsync(early[0], 0), HttpStatusCode.Conflict, "sale_not_open");

        await sale.OpenInAsync("-1 second");
        await Task.Delay(TimeSpan.FromSeconds(1.2));
        var late = await fixture.BuyersAsync(5);
        var latePositions = new List<int>();
        foreach (var buyer in late) latePositions.Add((await sale.JoinAsync(buyer)).Position);

        var drawn = await Task.WhenAll(early.Select(async buyer => (await sale.LookAsync(buyer)).Position));
        Assert.Equal(Enumerable.Range(0, 30), drawn.Order());
        // A fair draw of 30 people swaps about 217 of the 435 pairs. Less than 105 or more than 330 is one case in 15,000.
        Assert.InRange(CountSwappedPairs(drawn), 105, 330);
        Assert.Equal(Enumerable.Range(30, 5), latePositions);
    }

    [Fact]
    public async Task A_crowd_through_two_copies_of_the_api_never_passes_the_limit()
    {
        const int limit = 8;
        var sale = await TestSale.CreateAsync(fixture, seats: 300, opensIn: "3 seconds", limit: limit);
        await using var otherApi = fixture.CreateApi();
        var people = await Task.WhenAll(Enumerable.Range(0, 160).Select(index =>
            fixture.BuyerAsync(index % 2 == 0 ? fixture.Api : otherApi)));
        var redis = fixture.Api.Services.GetRequiredService<IConnectionMultiplexer>().GetDatabase();
        using var finished = new CancellationTokenSource();
        var highest = 0;
        var observing = Task.Run(async () =>
        {
            while (!finished.IsCancellationRequested)
            {
                var counts = (RedisResult[])(await redis.ScriptEvaluateAsync(
                    "return {redis.call('ZCARD', KEYS[1]) + redis.call('ZCARD', KEYS[2])}",
                    [Key(sale, "inside"), Key(sale, "called")]))!;
                highest = Math.Max(highest, (int)counts[0]);
            }
        });
        var inside = 0;
        var mostInside = 0;
        var answers = new ConcurrentBag<HttpStatusCode>();

        await Task.WhenAll(people.Select(async (person, index) =>
        {
            await sale.JoinAsync(person);
            await sale.WaitForAsync(person, LinePhase.Called);
            (await sale.EnterAsync(person)).EnsureSuccessStatusCode();
            InterlockedMax(ref mostInside, Interlocked.Increment(ref inside));
            answers.Add((await sale.ReserveAsync(person, index)).StatusCode);
            Interlocked.Decrement(ref inside);
            await sale.LeaveAsync(person);
        }));
        await finished.CancelAsync();
        await observing;

        Assert.Equal([(HttpStatusCode.Created, 160)], answers.CountBy(answer => answer).Select(pair => (pair.Key, pair.Value)));
        Assert.Equal(limit, highest);
        Assert.InRange(mostInside, 2, limit);
    }

    [Fact]
    public async Task One_person_has_one_place_in_every_tab()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);
        var (inside, person, last) =
            (await fixture.BuyerAsync(), await fixture.BuyerAsync(), await fixture.BuyerAsync());
        await sale.GoInAsync(inside);
        await sale.JoinAsync(person);
        await sale.JoinAsync(last);

        var repeated = await Task.WhenAll(Enumerable.Range(0, 10).Select(_ => sale.JoinAsync(person)));
        Assert.All(repeated, place => Assert.Equal((1, 2), (place.Position, place.People)));

        await sale.LeaveAsync(inside);
        await sale.WaitForAsync(person, LinePhase.Called);
        var entries = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => sale.EnterAsync(person)));
        Assert.All(entries, entry => Assert.Equal(HttpStatusCode.OK, entry.StatusCode));
        Assert.Equal((LinePhase.Waiting, 1), Summary(await sale.LookAsync(last)));
    }

    [Fact]
    public async Task Whoever_does_not_answer_goes_to_the_end()
    {
        await using var api = fixture.CreateApi(settings: [("Line:TurnTime", "00:00:01.5")]);
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);
        var people = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => fixture.BuyerAsync(api)));
        foreach (var person in people) await sale.JoinAsync(person);

        await sale.WaitForAsync(people[1], LinePhase.Called);

        Assert.Equal((LinePhase.Waiting, 1), Summary(await sale.LookAsync(people[2])));
        Assert.Equal((LinePhase.Waiting, 2), Summary(await sale.LookAsync(people[0])));
    }

    [Fact]
    public async Task Whoever_disappears_loses_the_place_and_never_returns_alone()
    {
        await using var api = fixture.CreateApi(settings: [("Line:TurnTime", "00:00:02"), ("Line:AbsenceTime", "00:00:01")]);
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);
        var people = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => fixture.BuyerAsync(api)));
        foreach (var person in people) await sale.JoinAsync(person);

        await sale.WaitForAsync(people[3], LinePhase.Called);

        Assert.Equal(0, (await sale.LookAsync(people[3])).People);
        Assert.Equal(LinePhase.None, (await sale.LookAsync(people[0])).Phase);
        Assert.Equal(LinePhase.None, (await sale.LookAsync(people[1])).Phase);
    }

    [Fact]
    public async Task Nobody_loses_the_place_because_the_whole_system_stopped()
    {
        await using var api = fixture.CreateApi(settings: [("Line:TurnTime", "00:00:02"), ("Line:AbsenceTime", "00:00:02")]);
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);
        var people = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => fixture.BuyerAsync(api)));
        foreach (var person in people) await sale.JoinAsync(person);

        await Task.Delay(TimeSpan.FromSeconds(6));

        Assert.Equal(2, (await sale.LookAsync(people[2])).Position);
        Assert.Equal(1, (await sale.LookAsync(people[1])).Position);
        Assert.Equal(LinePhase.Called, (await sale.LookAsync(people[0])).Phase);
        await sale.WaitForAsync(people[2], LinePhase.Called);
        Assert.Equal(LinePhase.None, (await sale.LookAsync(people[1])).Phase);
    }

    [Fact]
    public async Task The_time_inside_ends_and_calls_the_next_person()
    {
        await using var api = fixture.CreateApi(settings: [("Line:StayTime", "00:00:01.5")]);
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);
        var (first, second) = (await fixture.BuyerAsync(api), await fixture.BuyerAsync(api));
        await sale.GoInAsync(first);
        await sale.JoinAsync(second);
        (await sale.ReserveAsync(first, 0)).EnsureSuccessStatusCode();

        await sale.WaitForAsync(second, LinePhase.Called);

        Assert.Equal(HttpStatusCode.NoContent, (await first.DeleteAsync($"{sale.Path}/reservation")).StatusCode);
        await ProblemAssert.RefusedAsync(await sale.ReserveAsync(first, 1), HttpStatusCode.Forbidden, "turn_required");
        Assert.Equal((LinePhase.Waiting, 1), Summary(await sale.JoinAsync(first)));
    }

    [Fact]
    public async Task A_reservation_can_be_paid_after_the_time_inside()
    {
        await using var api = fixture.CreateApi(settings: [("Line:StayTime", "00:00:01")]);
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);
        var buyer = await fixture.BuyerAsync(api);
        await sale.GoInAsync(buyer);
        (await sale.ReserveAsync(buyer, 0)).EnsureSuccessStatusCode();
        await Task.Delay(TimeSpan.FromSeconds(1.2));

        Assert.Equal(HttpStatusCode.Accepted, (await sale.PayAsync(buyer)).StatusCode);
    }

    [Fact]
    public async Task Paying_opens_the_place_and_the_old_pass_stops_working()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);
        var session = await TestLine.CookieAsync(fixture);
        var buyer = WithCookies(session);
        var pass = await sale.GoInAsync(buyer);
        var next = await fixture.BuyerAsync();
        await sale.JoinAsync(next);
        buyer = WithCookies(session, pass);

        var order = await sale.StartPaymentAsync(buyer, [0]);

        await sale.WaitForAsync(next, LinePhase.Called);
        await order.AnswerAsync(PaymentOutcome.Approved);
        await ProblemAssert.RefusedAsync(await sale.ReserveAsync(buyer, 1), HttpStatusCode.Forbidden, "turn_required");
    }

    [Fact]
    public async Task A_pass_belongs_to_one_person_and_one_event()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 3);
        var other = await TestSale.CreateAsync(fixture, seats: 10, limit: 3);
        var (owner, thief) = (await TestLine.CookieAsync(fixture), await TestLine.CookieAsync(fixture));
        var pass = await sale.GoInAsync(WithCookies(owner));
        await other.GoInAsync(WithCookies(owner));
        await sale.GoInAsync(WithCookies(thief));
        var value = pass[(pass.IndexOf('=') + 1)..];
        var altered = pass[..^value.Length] + (value[0] == 'B' ? 'C' : 'B') + value[1..];
        var forOther = pass.Replace(sale.EventId.ToString("N"), other.EventId.ToString("N"));

        await RefuseAsync(sale, WithCookies(thief, pass));
        await RefuseAsync(sale, WithCookies(owner, altered));
        await RefuseAsync(sale, WithCookies(owner, pass[..^3]));
        await RefuseAsync(sale, WithCookies(owner, pass[..^value.Length] + new string('%', value.Length)));
        await RefuseAsync(other, WithCookies(owner, forOther));
        Assert.Equal(HttpStatusCode.Created, (await sale.ReserveAsync(WithCookies(owner, pass), 0)).StatusCode);

        static async Task RefuseAsync(TestSale sale, HttpClient buyer) => await ProblemAssert.RefusedAsync(
            await sale.ReserveAsync(buyer, 0), HttpStatusCode.Forbidden, "turn_required");
    }

    [Fact]
    public async Task Nobody_is_called_without_tickets_until_a_seat_returns()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 5, limit: 1, startsIn: "10 hours");
        var (first, second) = (await fixture.BuyerAsync(), await fixture.BuyerAsync());
        await sale.GoInAsync(first);
        (await sale.ReserveAsync(first, 0, 1, 2, 3, 4)).EnsureSuccessStatusCode();
        await sale.LeaveAsync(first);
        await Task.Delay(TimeSpan.FromSeconds(1.2));

        var waiting = await sale.JoinAsync(second);
        Assert.Equal((LinePhase.Waiting, 1, true), (waiting.Phase, waiting.Position, waiting.SoldOut));

        await first.DeleteAsync($"{sale.Path}/reservation");
        Assert.False((await sale.WaitForAsync(second, LinePhase.Called)).SoldOut);
    }

    [Fact]
    public async Task The_waiting_room_opens_one_hour_before_the_sale()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10, opensIn: "2 hours", limit: 1);
        var problem = await ProblemAssert.RefusedAsync(
            await (await fixture.BuyerAsync()).PostAsync($"{sale.Path}/line", null), HttpStatusCode.Conflict, "line_not_open");

        Assert.InRange(
            problem.GetProperty("opensAt").GetDateTime() - DateTime.UtcNow, TimeSpan.FromMinutes(59), TimeSpan.FromMinutes(61));
        Assert.NotNull(await Redis.KeyTimeToLiveAsync(Key(sale, "pulse")));
    }

    [Fact]
    public async Task The_line_ends_when_the_event_starts()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);
        var cookie = await TestLine.CookieAsync(fixture);
        await sale.GoInAsync(await fixture.BuyerAsync());
        await sale.JoinAsync(WithCookies(cookie));
        var updates = new List<LineUpdate>();

        await foreach (var update in TestLine.WatchAsync(fixture.Api, sale.EventId, cookie))
        {
            updates.Add(update);
            if (updates.Count == 1) await sale.StartEventAsync();
        }

        Assert.Equal([LinePhase.Waiting, LinePhase.Ended], updates.Select(update => update.Phase));
        await ProblemAssert.RefusedAsync(
            await WithCookies(cookie).PostAsync($"{sale.Path}/line", null), HttpStatusCode.Conflict, "sale_closed");
    }

    [Fact]
    public async Task Events_without_a_limit_have_no_line()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();

        await ProblemAssert.RefusedAsync(
            await buyer.PostAsync($"{sale.Path}/line", null), HttpStatusCode.Conflict, "no_line");
        await ProblemAssert.RefusedAsync(
            await buyer.PostAsync($"/api/v1/events/{Guid.NewGuid()}/line", null), HttpStatusCode.NotFound, "not_found");
        await ProblemAssert.RefusedAsync(
            await fixture.Visitor().PostAsync($"{sale.Path}/line", null), HttpStatusCode.Unauthorized, "buyer_session_required");
        Assert.Equal(HttpStatusCode.Created, (await sale.ReserveAsync(buyer, 0)).StatusCode);
        var details = await buyer.GetFromJsonAsync<JsonElement>(sale.Path);
        Assert.False(details.GetProperty("hasLine").GetBoolean());
    }

    [Fact]
    public async Task The_page_receives_each_change_and_keeps_the_place_while_it_is_open()
    {
        await using var api = fixture.CreateApi(settings: [("Line:AbsenceTime", "00:00:02")]);
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);
        var inside = await fixture.BuyerAsync(api);
        await sale.GoInAsync(inside);
        var cookie = await TestLine.CookieAsync(fixture);
        await sale.JoinAsync(WithCookies(cookie));
        var phases = new List<LinePhase>();

        await foreach (var update in TestLine.WatchAsync(api, sale.EventId, cookie))
        {
            phases.Add(update.Phase);
            if (phases.Count == 2) break;
            await Task.Delay(TimeSpan.FromSeconds(3));
            await sale.LeaveAsync(inside);
        }

        Assert.Equal([LinePhase.Waiting, LinePhase.Called], phases);
    }

    [Fact]
    public async Task Following_the_line_needs_a_session()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);

        await Assert.ThrowsAsync<HubException>(async () =>
        {
            await foreach (var _ in TestLine.WatchAsync(fixture.Api, sale.EventId, null)) { }
        });
    }

    [Fact]
    public async Task Waiting_in_line_writes_almost_nothing_to_the_disk()
    {
        await using var redis = ApiFixture.CreateRedis();
        await redis.StartAsync();
        await using var api = fixture.CreateApi(settings: [("ConnectionStrings:Redis", redis.GetConnectionString())]);
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);
        var buyers = await Task.WhenAll(Enumerable.Range(0, 20).Select(_ => fixture.BuyerAsync(api)));
        foreach (var buyer in buyers) await sale.JoinAsync(buyer);
        var database = api.Services.GetRequiredService<IConnectionMultiplexer>().GetDatabase();
        var before = await WritesAsync();

        for (var visit = 0; visit < 10; visit++)
            await Task.WhenAll(buyers.Select(buyer => sale.LookAsync(buyer)));

        Assert.InRange(await WritesAsync() - before, 0, 40);
        foreach (var part in new[] { "waiting", "called", "seen", "order", "pulse" })
            Assert.NotNull(await database.KeyTimeToLiveAsync(Key(sale, part)));

        async Task<long> WritesAsync()
        {
            var details = (await redis.ExecAsync(["redis-cli", "INFO", "persistence"])).Stdout;
            return long.Parse(details.Split("rdb_changes_since_last_save:")[1].Split('\n')[0]);
        }
    }

    [Fact]
    public async Task A_slow_moment_of_Redis_is_a_short_wait_and_not_an_error()
    {
        await using var redis = ApiFixture.CreateRedis();
        await redis.StartAsync();
        await using var api = fixture.CreateApi(settings: [("ConnectionStrings:Redis", redis.GetConnectionString())]);
        var sale = await TestSale.CreateAsync(fixture, seats: 2, limit: 1);
        var buyer = await fixture.BuyerAsync(api);
        await sale.JoinAsync(buyer);

        await redis.ExecAsync(["redis-cli", "CLIENT", "PAUSE", "1700", "ALL"]);
        var place = await sale.JoinAsync(buyer);

        Assert.Equal(LinePhase.Called, place.Phase);
    }

    [Fact]
    public async Task A_frozen_redis_only_stops_new_entries()
    {
        await using var redis = ApiFixture.CreateRedis();
        await redis.StartAsync();
        await using var api = fixture.CreateApi(settings: [("ConnectionStrings:Redis", redis.GetConnectionString())]);
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);
        var cookie = await TestLine.CookieAsync(fixture);
        var (inside, waiting) = (await fixture.BuyerAsync(api), WithCookies(api, cookie));
        await sale.GoInAsync(inside);
        await sale.JoinAsync(waiting);
        await using var page = TestLine.WatchAsync(api, sale.EventId, cookie).GetAsyncEnumerator();
        await page.MoveNextAsync();

        await redis.PauseAsync();

        Assert.True(await page.MoveNextAsync());
        Assert.Equal((LinePhase.Waiting, true), (page.Current.Phase, page.Current.Paused));
        await ProblemAssert.RefusedAsync(
            await waiting.PostAsync($"{sale.Path}/line", null), HttpStatusCode.ServiceUnavailable, "line_unavailable");
        Assert.Equal(HttpStatusCode.Created, (await sale.ReserveAsync(inside, 0)).StatusCode);
        Assert.Equal(HttpStatusCode.Accepted, (await sale.PayAsync(inside)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await inside.GetAsync("/health/ready")).StatusCode);

        await redis.UnpauseAsync();

        Assert.True(await page.MoveNextAsync());
        // The payment gave the place away, and Redis may only learn about it now.
        Assert.Contains(page.Current.Phase, new[] { LinePhase.Waiting, LinePhase.Called });
        Assert.False(page.Current.Paused);
    }

    [Fact]
    public async Task A_line_that_was_lost_starts_again_without_passing_the_limit()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);
        var (before, after) = (await fixture.BuyerAsync(), await fixture.BuyerAsync());
        await sale.GoInAsync(before);
        await Redis.KeyDeleteAsync([.. new[] { "waiting", "called", "inside", "seen", "order", "pulse" }.Select(part => Key(sale, part))]);

        await sale.GoInAsync(after);

        await ProblemAssert.RefusedAsync(await sale.ReserveAsync(before, 0), HttpStatusCode.Forbidden, "turn_required");
        Assert.Equal((LinePhase.Waiting, 1), Summary(await sale.JoinAsync(before)));
    }

    [Fact]
    public async Task The_line_keeps_only_a_hash_for_one_hour()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);
        var cookie = await TestLine.CookieAsync(fixture);
        await sale.GoInAsync(await fixture.BuyerAsync());
        await sale.JoinAsync(WithCookies(cookie));

        foreach (var part in new[] { "waiting", "inside", "seen", "order", "pulse" })
            Assert.InRange(
                (await Redis.KeyTimeToLiveAsync(Key(sale, part)))!.Value, TimeSpan.FromMinutes(59), TimeSpan.FromHours(1));
        var stored = (string)(await Redis.SortedSetRangeByRankAsync(Key(sale, "waiting"))).Single()!;
        Assert.Matches("^[0-9a-f]{64}$", stored);
        Assert.DoesNotContain(stored, cookie);
    }

    [Fact]
    public async Task A_person_who_insists_too_much_has_to_wait()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 1);
        var (insistent, calm) = (await fixture.BuyerAsync(), await fixture.BuyerAsync());

        var answers = await Task.WhenAll(
            Enumerable.Range(0, 80).Select(_ => insistent.PostAsync($"{sale.Path}/line", null)));

        var refused = answers.First(answer => answer.StatusCode is HttpStatusCode.TooManyRequests);
        await ProblemAssert.RefusedAsync(refused, HttpStatusCode.TooManyRequests, "too_many_requests");
        Assert.Equal(TimeSpan.FromSeconds(1), refused.Headers.RetryAfter?.Delta);
        Assert.InRange(answers.Count(answer => answer.IsSuccessStatusCode), 40, 60);
        await sale.LookAsync(insistent);
        await sale.JoinAsync(calm);
    }

    [Theory]
    [InlineData("Line:PassKey", "short")]
    [InlineData("Line:TurnTime", "00:00:00")]
    [InlineData("Line:StayTime", "02:00:00")]
    public void An_unsafe_configuration_stops_the_start(string name, string value)
    {
        using var api = fixture.CreateApi(settings: [(name, value)]);

        Assert.Throws<OptionsValidationException>(() => api.CreateClient());
    }

    private IDatabase Redis => fixture.Api.Services.GetRequiredService<IConnectionMultiplexer>().GetDatabase();

    private static RedisKey Key(TestSale sale, string part) => $"line:{{{sale.EventId:N}}}:{part}";

    private static (LinePhase, int) Summary(LineUpdate place) => (place.Phase, place.Position);

    private HttpClient WithCookies(params string[] cookies) => WithCookies(fixture.Api, cookies);

    private static HttpClient WithCookies(WebApplicationFactory<Program> api, params string[] cookies)
    {
        var client = api.CreateClient(new() { BaseAddress = new("https://localhost"), HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", string.Join("; ", cookies));
        return client;
    }

    private static int CountSwappedPairs(IReadOnlyList<int> places) =>
        places.Select((place, index) => places.Skip(index + 1).Count(later => later < place)).Sum();

    private static void InterlockedMax(ref int highest, int value)
    {
        for (var seen = highest; value > seen; seen = highest)
            if (Interlocked.CompareExchange(ref highest, value, seen) == seen) return;
    }
}

using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using SeatRush.Sales.Organizers;

using SeatRush.Api.Organizers;

namespace SeatRush.Tests;

public sealed class OrganizerAccessTests(ApiFixture fixture)
{
    private const string Path = TestOrganizer.Path;

    [Fact]
    public async Task The_session_opens_the_panel_until_the_sign_out()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);

        var session = await organizer.Client.GetFromJsonAsync<JsonElement>($"{Path}/session");
        Assert.Equal(organizer.Username, session.GetProperty("username").GetString());

        Assert.Equal(HttpStatusCode.NoContent, (await organizer.Client.DeleteAsync($"{Path}/session")).StatusCode);
        var copied = fixture.Visitor();
        copied.DefaultRequestHeaders.Add("Cookie", organizer.Cookie);
        await ProblemAssert.RefusedAsync(
            await copied.GetAsync($"{Path}/session"), HttpStatusCode.Unauthorized, "sign_in_required");
    }

    [Fact]
    public async Task The_session_cookie_is_protected_and_only_its_hash_is_kept()
    {
        var username = TestOrganizer.NewName();
        await TestOrganizer.SavePasswordAsync(fixture, username, TestOrganizer.Password);

        var response = await TestOrganizer.SignInAsync(fixture.Visitor(), username.ToUpperInvariant(), TestOrganizer.Password);

        var cookie = response.Headers.GetValues("Set-Cookie").Single();
        Assert.Matches("^__Host-seatrush-organizer=[A-Za-z0-9_-]{43};", cookie);
        foreach (var rule in new[] { "secure", "httponly", "samesite=lax", "path=/" }) Assert.Contains(rule, cookie);
        await using var database = await fixture.Owner.OpenConnectionAsync();
        var kept = await database.QuerySingleAsync<(string Password, int Hours)>("""
            SELECT o.password_hash, round(extract(epoch FROM s.expires_at - now()) / 3600)::int
            FROM organizers o JOIN organizer_sessions s ON s.organizer_id = o.id WHERE o.username = @username
            """, new { username });
        Assert.Equal(12, kept.Hours);
        Assert.DoesNotContain(TestOrganizer.Password, kept.Password);
    }

    [Theory]
    [InlineData("GET", "/session")]
    [InlineData("DELETE", "/session")]
    [InlineData("GET", "/rooms")]
    [InlineData("GET", "/events")]
    [InlineData("GET", "/events/0e000000-0000-4000-8000-000000000001")]
    [InlineData("PUT", "/events/0e000000-0000-4000-8000-000000000001")]
    [InlineData("DELETE", "/events/0e000000-0000-4000-8000-000000000001")]
    [InlineData("PUT", "/events/0e000000-0000-4000-8000-000000000001/opening")]
    [InlineData("PUT", "/events/0e000000-0000-4000-8000-000000000001/entry")]
    public async Task Without_a_session_nothing_answers(string method, string path)
    {
        var buyer = await fixture.BuyerAsync();
        var request = new HttpRequestMessage(new(method), Path + path) { Content = JsonContent.Create(new { }) };

        await ProblemAssert.RefusedAsync(await buyer.SendAsync(request), HttpStatusCode.Unauthorized, "sign_in_required");
    }

    [Fact]
    public async Task An_expired_session_is_refused()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        await using var database = await fixture.Owner.OpenConnectionAsync();
        await database.ExecuteAsync("""
            UPDATE organizer_sessions SET expires_at = now()
            WHERE organizer_id = (SELECT id FROM organizers WHERE username = @Username)
            """, new { organizer.Username });

        await ProblemAssert.RefusedAsync(
            await organizer.Client.GetAsync($"{Path}/events"), HttpStatusCode.Unauthorized, "sign_in_required");
    }

    [Fact]
    public async Task Wrong_password_and_unknown_name_answer_the_same()
    {
        var username = TestOrganizer.NewName();
        await TestOrganizer.SavePasswordAsync(fixture, username, TestOrganizer.Password);
        var visitor = fixture.Visitor();

        foreach (var (name, password) in new[]
        {
            (username, "another-password-here"), (TestOrganizer.NewName(), TestOrganizer.Password), ("", ""),
            (username, ""), (username, new string('a', 5_000)), ("a\0b", "x"), ("' OR 1=1 --", "x"), (username + "\n", "x")
        })
            await ProblemAssert.RefusedAsync(
                await TestOrganizer.SignInAsync(visitor, name, password), HttpStatusCode.Unauthorized, "wrong_credentials");
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("""{"username":null,"password":"x"}""")]
    [InlineData("""{"username":1,"password":true}""")]
    [InlineData("""{"username":"\ud800","password":"x"}""")]
    [InlineData("not json")]
    public async Task A_broken_sign_in_is_refused_without_an_error(string body)
    {
        var response = await fixture.Visitor().PostAsync(
            $"{Path}/session", new StringContent(body, null, "application/json"));

        Assert.InRange((int)response.StatusCode, 400, 401);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Many_attempts_at_once_are_slowed_down_for_known_and_unknown_names(bool exists)
    {
        var username = TestOrganizer.NewName();
        if (exists) await TestOrganizer.SavePasswordAsync(fixture, username, TestOrganizer.Password);
        await using var anotherCopy = fixture.CreateApi();

        var answers = await Task.WhenAll(Enumerable.Range(0, 20).Select(attempt =>
            TestOrganizer.SignInAsync(
                fixture.Visitor(attempt % 2 == 0 ? null : anotherCopy), username, $"wrong-password-{attempt}")));

        Assert.InRange(answers.Count(answer => answer.StatusCode is HttpStatusCode.Unauthorized), 5, 6);
        var refused = answers.First(answer => answer.StatusCode is HttpStatusCode.TooManyRequests);
        await ProblemAssert.RefusedAsync(refused, HttpStatusCode.TooManyRequests, "too_many_attempts");
        Assert.NotNull(refused.Headers.RetryAfter);
    }

    [Fact]
    public async Task Attempts_return_one_by_one_and_old_ones_are_forgotten()
    {
        var (slowed, old) = (TestOrganizer.NewName(), TestOrganizer.NewName());
        await TestOrganizer.SignInAsync(fixture.Visitor(), old, "wrong-password");
        for (var attempt = 0; attempt < 6; attempt++)
            await TestOrganizer.SignInAsync(fixture.Visitor(), slowed, "wrong-password");
        await PassAsync(slowed, OrganizerAccounts.AttemptInterval);
        await PassAsync(old, OrganizerAccounts.AttemptInterval);

        var next = await TestOrganizer.SignInAsync(fixture.Visitor(), slowed, "wrong-password");
        var oneMore = await TestOrganizer.SignInAsync(fixture.Visitor(), slowed, "wrong-password");

        Assert.Equal(HttpStatusCode.Unauthorized, next.StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, oneMore.StatusCode);
        await using var connection = await fixture.Owner.OpenConnectionAsync();
        Assert.Equal(0, await connection.ExecuteScalarAsync<int>(
            "SELECT count(*) FROM sign_in_attempts WHERE username = @old", new { old }));

        async Task PassAsync(string username, TimeSpan time)
        {
            await using var connection = await fixture.Owner.OpenConnectionAsync();
            await connection.ExecuteAsync(
                "UPDATE sign_in_attempts SET forgotten_at = forgotten_at - @time WHERE username = @username",
                new { username, time });
        }
    }

    [Fact]
    public async Task Attempts_against_a_name_do_not_end_its_session()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        for (var attempt = 0; attempt < 6; attempt++)
            await TestOrganizer.SignInAsync(fixture.Visitor(), organizer.Username, "wrong-password-again");

        Assert.Equal(HttpStatusCode.OK, (await organizer.Client.GetAsync($"{Path}/events")).StatusCode);
    }

    [Fact]
    public async Task A_new_password_ends_every_session_and_the_same_password_ends_none()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);

        await TestOrganizer.SavePasswordAsync(fixture, organizer.Username, TestOrganizer.Password);
        Assert.Equal(HttpStatusCode.OK, (await organizer.Client.GetAsync($"{Path}/session")).StatusCode);

        await TestOrganizer.SavePasswordAsync(fixture, organizer.Username, "another-long-password");
        Assert.Equal(HttpStatusCode.Unauthorized, (await organizer.Client.GetAsync($"{Path}/session")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await TestOrganizer.SignInAsync(
            fixture.Visitor(), organizer.Username, TestOrganizer.Password)).StatusCode);
    }

    [Fact]
    public async Task A_password_replaced_during_the_sign_in_refuses_the_session()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var store = ((ITestSystem)fixture).Service<OrganizerStore>();
        var old = await store.FindCredentialsAsync(organizer.Username, default);

        await TestOrganizer.SavePasswordAsync(fixture, organizer.Username, "another-long-password");

        Assert.False(await store.StartSessionAsync(old!, new byte[32], TimeSpan.FromHours(1), default));
    }

    [Fact]
    public async Task Ended_sessions_and_forgotten_attempts_are_erased_without_a_new_sign_in()
    {
        var (ended, current) = (await TestOrganizer.CreateAsync(fixture), await TestOrganizer.CreateAsync(fixture));
        await using var database = await fixture.Owner.OpenConnectionAsync();
        await database.ExecuteAsync("""
            UPDATE organizer_sessions SET expires_at = now() - interval '1 second'
            WHERE organizer_id = (SELECT id FROM organizers WHERE username = @Username);
            UPDATE sign_in_attempts SET forgotten_at = now() - interval '1 second' WHERE username = @Username
            """, new { ended.Username });

        await ((ITestSystem)fixture).Service<OrganizerStore>().ForgetEndedAsync(default);

        Assert.Equal((0, 0), await CountAsync(ended.Username));
        Assert.Equal((1, 1), await CountAsync(current.Username));

        Task<(int, int)> CountAsync(string username) => database.QuerySingleAsync<(int, int)>("""
            SELECT (SELECT count(*) FROM organizer_sessions s JOIN organizers o ON o.id = s.organizer_id
                    WHERE o.username = @username)::int,
                   (SELECT count(*) FROM sign_in_attempts WHERE username = @username)::int
            """, new { username });
    }

    [Theory]
    [InlineData("maria", "short")]
    [InlineData("Maria", "long-enough-password")]
    [InlineData("ma", "long-enough-password")]
    [InlineData("maria\n", "long-enough-password")]
    public async Task A_weak_account_is_not_created(string username, string password) =>
        await Assert.ThrowsAsync<InvalidOperationException>(
            () => TestOrganizer.SavePasswordAsync(fixture, username, password));

    [Theory]
    [InlineData("Sec-Fetch-Site", "cross-site")]
    [InlineData("Sec-Fetch-Site", "same-site")]
    [InlineData("Origin", "https://localhost:9999")]
    [InlineData("Origin", "null")]
    public async Task A_command_sent_by_another_page_has_no_session(string header, string value)
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var eventId = await organizer.PublishAsync();
        var request = new HttpRequestMessage(HttpMethod.Delete, $"{Path}/events/{eventId}");
        request.Headers.Add(header, value);

        await ProblemAssert.RefusedAsync(
            await organizer.Client.SendAsync(request), HttpStatusCode.Unauthorized, "sign_in_required");
        Assert.Equal("Test event", (await organizer.ReadAsync(eventId)).GetProperty("name").GetString());
    }

    [Theory]
    [InlineData("https://localhost:9999", null, false)]
    [InlineData("https://another.example", null, false)]
    [InlineData("null", null, false)]
    [InlineData("https://tickets.example", "tickets.example", true)]
    [InlineData("https://localhost", null, true)]
    [InlineData(null, null, true)]
    public async Task The_live_panel_opens_only_for_the_page_of_the_box_office(string? origin, string? host, bool opens)
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var eventId = await organizer.PublishAsync();

        var opened = false;
        try
        {
            await foreach (var _ in organizer.WatchAsync(eventId, origin: origin, forwardedHost: host))
            {
                opened = true;
                break;
            }
        }
        catch (InvalidOperationException) when (!opens) { }

        Assert.Equal(opens, opened);
    }

    [Fact]
    public async Task Another_organizer_finds_nothing_and_changes_nothing()
    {
        var owner = await TestOrganizer.CreateAsync(fixture);
        var eventId = await owner.PublishAsync();
        var intruder = await TestOrganizer.CreateAsync(fixture);

        foreach (var answer in new[]
        {
            await intruder.Client.GetAsync($"{Path}/events/{eventId}"), await intruder.OpenAsync(eventId),
            await intruder.PauseAsync(eventId), await intruder.Client.DeleteAsync($"{Path}/events/{eventId}")
        })
            await ProblemAssert.RefusedAsync(answer, HttpStatusCode.NotFound, "not_found");
        await foreach (var _ in intruder.WatchAsync(eventId)) Assert.Fail("The panel of another organizer opened.");
        Assert.Equal(0, (await intruder.Client.GetFromJsonAsync<JsonElement>($"{Path}/events")).GetArrayLength());

        var kept = await owner.ReadAsync(eventId);
        Assert.False(kept.GetProperty("entryPaused").GetBoolean());
        Assert.Equal("scheduled", kept.GetProperty("status").GetString());
    }
}

using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;
using SeatRush.Api.Organizers;
using SeatRush.Messages;
using SeatRush.Sales.Organizers;

namespace SeatRush.Tests;

public sealed record TestOrganizer(ITestSystem System, string Username, HttpClient Client, string Cookie)
{
    public const string Password = "only-for-tests-curtain";
    public const string Path = "/api/v1/organizer";

    public static async Task<TestOrganizer> CreateAsync(ITestSystem system, WebApplicationFactory<Program>? api = null)
    {
        var username = NewName();
        await SavePasswordAsync(system, username, Password);
        var client = (api ?? system.Api).CreateClient(new() { BaseAddress = new("https://localhost") });
        var response = await SignInAsync(client, username, Password);
        response.EnsureSuccessStatusCode();
        return new(system, username, client, response.Headers.GetValues("Set-Cookie").Single().Split(';')[0]);
    }

    public static string NewName() => $"test-{Guid.NewGuid():N}"[..24];

    public static async Task SavePasswordAsync(ITestSystem system, string username, string password)
    {
        using var accounts = new OrganizerAccounts(new OrganizerStore(system.Owner));
        await accounts.SavePasswordAsync(username, password, default);
    }

    public static Task<HttpResponseMessage> SignInAsync(HttpClient client, string username, string password) =>
        client.PostAsJsonAsync($"{Path}/session", new { username, password });

    public static async Task<Guid> CreateRoomAsync(ITestSystem system)
    {
        var id = Guid.CreateVersion7();
        await using var database = await system.Owner.OpenConnectionAsync();
        await database.ExecuteAsync("""
            INSERT INTO rooms (id, name, city) VALUES (@id, 'Test room', 'Test city');
            INSERT INTO seats (room_id, area, row_label, number)
            SELECT @id, area, 'A', number
            FROM (VALUES ('Floor', 8), ('Balcony', 2)) AS layout (area, seats), generate_series(1, seats) AS number
            """, new { id });
        return id;
    }

    // Days count from today in São Paulo, and the event starts at 21:00.
    public static string Local(int days, string time = "21:00") =>
        $"{DateTime.UtcNow.AddHours(-3).AddDays(days):yyyy-MM-dd}T{time}";

    public static Dictionary<string, object?> Draft(Guid roomId) => new()
    {
        ["roomId"] = roomId,
        ["name"] = "Test event",
        ["artwork"] = "moons",
        ["admissionLimit"] = 5,
        ["salesOpenAt"] = Local(2, "10:00"),
        ["startsAt"] = Local(20),
        ["prices"] = new object[]
        {
            new { area = "Floor", fullPriceCents = 10_000 }, new { area = "Balcony", fullPriceCents = 5_000 }
        }
    };

    public Task<HttpResponseMessage> PublishAsync(Guid eventId, object draft) =>
        Client.PutAsJsonAsync($"{Path}/events/{eventId}", draft);

    public async Task<Guid> PublishAsync(Action<Dictionary<string, object?>>? change = null)
    {
        var draft = Draft(await CreateRoomAsync(System));
        change?.Invoke(draft);
        var eventId = Guid.NewGuid();
        var response = await PublishAsync(eventId, draft);
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        return eventId;
    }

    public Task<HttpResponseMessage> OpenAsync(Guid eventId, string? salesOpenAt = null) =>
        Client.PutAsJsonAsync($"{Path}/events/{eventId}/opening", new { salesOpenAt });

    public Task<HttpResponseMessage> PauseAsync(Guid eventId, bool paused = true) =>
        Client.PutAsJsonAsync($"{Path}/events/{eventId}/entry", new { paused });

    public Task<JsonElement> ReadAsync(Guid eventId) =>
        Client.GetFromJsonAsync<JsonElement>($"{Path}/events/{eventId}");

    public async Task OwnAsync(TestSale sale)
    {
        await using var database = await System.Owner.OpenConnectionAsync();
        await database.ExecuteAsync(
            "UPDATE events SET organizer_id = (SELECT id FROM organizers WHERE username = @Username) WHERE id = @EventId",
            new { Username, sale.EventId });
    }

    public async IAsyncEnumerable<SalesUpdate> WatchAsync(
        Guid eventId, WebApplicationFactory<Program>? api = null, string? cookie = null, string? site = null,
        string? origin = null, string? forwardedHost = null)
    {
        await using var connection = new HubConnectionBuilder()
            .WithUrl("https://localhost/live/sales", options =>
            {
                options.SkipNegotiation = true;
                options.Transports = HttpTransportType.WebSockets;
                options.WebSocketFactory = async (context, cancellation) =>
                {
                    var client = (api ?? System.Api).Server.CreateWebSocketClient();
                    client.ConfigureRequest = request =>
                    {
                        request.Headers.Cookie = cookie ?? Cookie;
                        if (site is not null) request.Headers["Sec-Fetch-Site"] = site;
                        if (origin is not null) request.Headers.Origin = origin;
                        if (forwardedHost is not null) request.Headers["X-Forwarded-Host"] = forwardedHost;
                    };
                    return await client.ConnectAsync(context.Uri, cancellation);
                };
            })
            .AddJsonProtocol(json => json.PayloadSerializerOptions.Converters.Add(new StrictEnumConverter()))
            .Build();
        await connection.StartAsync();
        await foreach (var update in connection.StreamAsync<SalesUpdate>("Watch", eventId)) yield return update;
    }

    public static async Task<SalesUpdate> WaitForAsync(IAsyncEnumerator<SalesUpdate> panel, Func<SalesUpdate, bool> isExpected)
    {
        for (var reading = 0; reading < 15; reading++)
        {
            Assert.True(await panel.MoveNextAsync(), "The panel ended.");
            if (isExpected(panel.Current)) return panel.Current;
        }
        Assert.Fail($"The panel stayed at {panel.Current}.");
        return panel.Current;
    }
}

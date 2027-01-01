using System.Diagnostics;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;
using SeatRush.Api.Lines;
using SeatRush.Messages;

namespace SeatRush.Tests;

public static class TestLine
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new StrictEnumConverter() }
    };

    public static async Task<LineUpdate> JoinAsync(this TestSale sale, HttpClient buyer) =>
        await ReadAsync(await buyer.PostAsync($"{sale.Path}/line", null));

    public static async Task<LineUpdate> LookAsync(this TestSale sale, HttpClient buyer) =>
        await ReadAsync(await buyer.GetAsync($"{sale.Path}/line"));

    public static Task<HttpResponseMessage> EnterAsync(this TestSale sale, HttpClient buyer) =>
        buyer.PostAsync($"{sale.Path}/line/entry", null);

    public static Task<HttpResponseMessage> LeaveAsync(this TestSale sale, HttpClient buyer) =>
        buyer.DeleteAsync($"{sale.Path}/line");

    public static async Task<string> GoInAsync(this TestSale sale, HttpClient buyer)
    {
        Assert.Equal(LinePhase.Called, (await sale.JoinAsync(buyer)).Phase);
        var response = await sale.EnterAsync(buyer);
        Assert.Equal(LinePhase.Inside, (await ReadAsync(response)).Phase);
        return response.Headers.GetValues("Set-Cookie").Single().Split(';')[0];
    }

    public static async Task<LineUpdate> WaitForAsync(this TestSale sale, HttpClient buyer, LinePhase phase)
    {
        var waiting = Stopwatch.StartNew();
        var place = await sale.LookAsync(buyer);
        while (place.Phase != phase && waiting.Elapsed < TimeSpan.FromSeconds(30))
        {
            await Task.Delay(50);
            place = await sale.LookAsync(buyer);
        }
        Assert.Equal(phase, place.Phase);
        return place;
    }

    public static async Task<string> CookieAsync(ApiFixture fixture)
    {
        var response = await fixture.Visitor().PostAsync("/api/v1/buyer-session", null);
        return response.Headers.GetValues("Set-Cookie").Single().Split(';')[0];
    }

    public static async IAsyncEnumerable<LineUpdate> WatchAsync(
        WebApplicationFactory<Program> api, Guid eventId, string? cookie)
    {
        await using var connection = new HubConnectionBuilder()
            .WithUrl("https://localhost/live/lines", options =>
            {
                options.SkipNegotiation = true;
                options.Transports = HttpTransportType.WebSockets;
                options.WebSocketFactory = async (context, cancellation) =>
                {
                    var client = api.Server.CreateWebSocketClient();
                    client.ConfigureRequest = request => request.Headers.Cookie = cookie;
                    return await client.ConnectAsync(context.Uri, cancellation);
                };
            })
            .AddJsonProtocol(json => json.PayloadSerializerOptions.Converters.Add(new StrictEnumConverter()))
            .Build();
        await connection.StartAsync();
        await foreach (var update in connection.StreamAsync<LineUpdate>("Watch", eventId)) yield return update;
    }

    private static async Task<LineUpdate> ReadAsync(HttpResponseMessage response)
    {
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<LineUpdate>(Json))!;
    }
}

using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;
using SeatRush.Api.Live;
using SeatRush.Messages;
using SeatRush.Sales.Events;

namespace SeatRush.Tests;

public sealed class WatchedRoom : IAsyncDisposable
{
    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(20);

    private readonly HubConnection connection;
    private readonly CancellationTokenSource closing = new();
    private IAsyncEnumerator<RoomUpdate> updates = null!;

    private WatchedRoom(HubConnection connection) => this.connection = connection;

    public static async Task<WatchedRoom> OpenAsync(WebApplicationFactory<Program> api, Guid eventId)
    {
        var server = api.Server;
        var connection = new HubConnectionBuilder()
            .WithUrl("https://localhost/live/rooms", options =>
            {
                options.SkipNegotiation = true;
                options.Transports = HttpTransportType.WebSockets;
                options.WebSocketFactory = async (context, cancellation) =>
                    await server.CreateWebSocketClient().ConnectAsync(context.Uri, cancellation);
            })
            .AddJsonProtocol(json => json.PayloadSerializerOptions.Converters.Add(new Messages.StrictEnumConverter()))
            .Build();
        await connection.StartAsync();
        var room = new WatchedRoom(connection);
        room.updates = connection.StreamAsync<RoomUpdate>("Watch", eventId, room.closing.Token).GetAsyncEnumerator();
        return room;
    }

    public Task<bool> HasNextAsync() => updates.MoveNextAsync().AsTask().WaitAsync(Patience);

    public async Task<RoomUpdate> NextAsync()
    {
        Assert.True(await HasNextAsync());
        return updates.Current;
    }

    public async Task WatchAnotherAsync(Guid eventId)
    {
        await foreach (var _ in connection.StreamAsync<RoomUpdate>("Watch", eventId)) return;
    }

    public async Task<IReadOnlyDictionary<Guid, SeatStatus>> ReadAllAsync()
    {
        var taken = new Dictionary<Guid, SeatStatus>();
        var next = updates.MoveNextAsync().AsTask();
        while (await Task.WhenAny(next, Task.Delay(500)) == next && await next)
        {
            if (updates.Current.Complete) taken.Clear();
            foreach (var seat in updates.Current.Seats)
            {
                if (seat.Status is SeatStatus.Available) taken.Remove(seat.Id);
                else taken[seat.Id] = seat.Status;
            }
            next = updates.MoveNextAsync().AsTask();
        }
        return taken;
    }

    public async ValueTask DisposeAsync()
    {
        await closing.CancelAsync();
        await connection.DisposeAsync();
    }
}

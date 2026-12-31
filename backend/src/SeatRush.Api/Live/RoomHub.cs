using Microsoft.AspNetCore.SignalR;

namespace SeatRush.Api.Live;

public sealed class RoomHub(LiveRooms rooms) : Hub
{
    public IAsyncEnumerable<RoomUpdate> Watch(Guid eventId, CancellationToken cancellation) =>
        Context.Items.TryAdd(nameof(Watch), eventId)
            ? rooms.WatchAsync(eventId, cancellation)
            : throw new HubException("Each connection watches only one event.");
}

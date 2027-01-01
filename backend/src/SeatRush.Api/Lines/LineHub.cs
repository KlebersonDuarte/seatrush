using Microsoft.AspNetCore.SignalR;
using SeatRush.Api.Reservations;

namespace SeatRush.Api.Lines;

public sealed class LineHub(LineReader reader) : Hub
{
    public IAsyncEnumerable<LineUpdate> Watch(Guid eventId, CancellationToken cancellation)
    {
        if (BuyerSession.Read(Context.GetHttpContext()!) is not { } session)
            throw new HubException("Start a buyer session first.");
        return Context.Items.TryAdd(nameof(Watch), eventId)
            ? reader.FollowAsync(eventId, session.Buyer, cancellation)
            : throw new HubException("Each connection watches only one line.");
    }
}

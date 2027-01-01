using Microsoft.Extensions.Caching.Memory;
using SeatRush.Sales.Events;

namespace SeatRush.Api.Lines;

public sealed class EventDoors(EventCatalog catalog, IMemoryCache cache)
{
    private static readonly TimeSpan Remembered = TimeSpan.FromSeconds(1);

    public Task<Doors?> FindAsync(Guid eventId, CancellationToken cancellation) =>
        cache.GetOrCreate((typeof(EventDoors), eventId), entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = Remembered;
            return catalog.FindDoorsAsync(eventId, CancellationToken.None);
        })!.WaitAsync(cancellation);
}

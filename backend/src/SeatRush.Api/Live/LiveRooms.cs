using System.Runtime.CompilerServices;
using SeatRush.Sales.Events;

namespace SeatRush.Api.Live;

public sealed record RoomUpdate(
    bool Complete, bool Paused, bool EntryPaused, DateTime SalesOpenAt, int TicketsLeft, int HalfPriceTicketsLeft,
    IReadOnlyCollection<SeatChange> Seats);

public sealed class LiveRooms(EventCatalog catalog, ILogger<LiveRooms> logger)
{
    private static readonly TimeSpan Interval = TimeSpan.FromMilliseconds(250);

    private readonly Lock gate = new();
    private readonly Dictionary<Guid, Room> rooms = [];

    // The first update has every taken seat and the next ones only what changed. It ends when the event does not exist.
    public async IAsyncEnumerable<RoomUpdate> WatchAsync(
        Guid eventId, [EnumeratorCancellation] CancellationToken cancellation)
    {
        var room = Enter(eventId);
        try
        {
            var seen = room.Latest;
            if (seen.State is null) seen = await seen.Next.WaitAsync(cancellation);
            if (seen.State is null) yield break;
            yield return seen.ToComplete();

            while (true)
            {
                var next = await seen.Next.WaitAsync(cancellation);
                var isLate = next.Next.IsCompleted;
                if (isLate) next = room.Latest;
                if (next.State is null) yield break;
                yield return isLate ? next.ToComplete() : next.ToChanges();
                seen = next;
            }
        }
        finally
        {
            Leave(room);
        }
    }

    private Room Enter(Guid eventId)
    {
        lock (gate)
        {
            if (!rooms.TryGetValue(eventId, out var room))
            {
                rooms[eventId] = room = new Room(eventId);
                _ = Task.Run(() => FollowAsync(room));
            }
            room.Watchers++;
            return room;
        }
    }

    private void Leave(Room room)
    {
        lock (gate)
        {
            if (--room.Watchers > 0) return;
            rooms.Remove(room.EventId);
            room.Stopping.Cancel();
        }
    }

    private async Task FollowAsync(Room room)
    {
        using var timer = new PeriodicTimer(Interval);
        try
        {
            do await RefreshAsync(room);
            while (await timer.WaitForNextTickAsync(room.Stopping.Token));
        }
        catch (OperationCanceledException)
        {
            logger.LogDebug("Nobody is watching event {EventId} anymore.", room.EventId);
        }
    }

    private async Task RefreshAsync(Room room)
    {
        try
        {
            room.Show(await catalog.ReadRoomAsync(room.EventId, room.Stopping.Token));
        }
        catch (Exception exception) when (!room.Stopping.IsCancellationRequested)
        {
            if (room.Pause()) logger.LogWarning("Event {EventId} is not live: {Reason}", room.EventId, exception.Message);
        }
    }

    private sealed class Room(Guid eventId)
    {
        private volatile Moment latest = new(null, false, []);

        public Guid EventId => eventId;

        public int Watchers { get; set; }

        public CancellationTokenSource Stopping { get; } = new();

        public Moment Latest => latest;

        public void Show(RoomState? state)
        {
            var changes = Compare(latest.State, state);
            var isSame = state is not null && !latest.IsPaused && changes.Count == 0
                && state.TicketsLeft == latest.State?.TicketsLeft
                && state.HalfPriceTicketsLeft == latest.State.HalfPriceTicketsLeft
                && state.EntryPaused == latest.State.EntryPaused
                && state.SalesOpenAt == latest.State.SalesOpenAt;
            if (!isSame) Publish(new(state, false, changes));
        }

        public bool Pause()
        {
            if (latest.IsPaused || latest.State is null) return false;
            Publish(new(latest.State, true, []));
            return true;
        }

        private void Publish(Moment moment)
        {
            var previous = latest;
            latest = moment;
            previous.Continue(moment);
        }

        private static List<SeatChange> Compare(RoomState? before, RoomState? after)
        {
            if (before is null || after is null) return [];
            var taken = after.Taken
                .Where(seat => !before.Taken.TryGetValue(seat.Key, out var status) || status != seat.Value)
                .Select(seat => new SeatChange(seat.Key, seat.Value));
            var returned = before.Taken.Keys
                .Where(seat => !after.Taken.ContainsKey(seat))
                .Select(seat => new SeatChange(seat, SeatStatus.Available));
            return [.. taken, .. returned];
        }
    }

    private sealed class Moment(RoomState? state, bool isPaused, IReadOnlyCollection<SeatChange> changes)
    {
        private readonly TaskCompletionSource<Moment> next = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public RoomState? State => state;

        public bool IsPaused => isPaused;

        public Task<Moment> Next => next.Task;

        public void Continue(Moment moment) => next.TrySetResult(moment);

        public RoomUpdate ToComplete() => Create(true, [.. state!.Taken.Select(seat => new SeatChange(seat.Key, seat.Value))]);

        public RoomUpdate ToChanges() => Create(false, changes);

        private RoomUpdate Create(bool isComplete, IReadOnlyCollection<SeatChange> seats) =>
            new(isComplete, isPaused, state!.EntryPaused, state.SalesOpenAt, state.TicketsLeft, state.HalfPriceTicketsLeft, seats);
    }
}

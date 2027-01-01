using System.Diagnostics;
using System.Runtime.CompilerServices;
using Npgsql;
using SeatRush.Sales.Events;
using SeatRush.Sales.Reservations;

namespace SeatRush.Api.Lines;

public sealed record LineUpdate(
    LinePhase Phase, int Position = 0, int People = 0, int SecondsLeft = 0, bool SoldOut = false, bool Paused = false,
    bool EntryPaused = false)
{
    public static LineUpdate From(LinePlace place, Doors doors) => new(
        place.Phase, place.Position, place.People, (int)Math.Ceiling(place.Left.TotalSeconds), !doors.HasTickets,
        EntryPaused: doors.EntryPaused);

    // The page counts the time by itself, so the time only matters when it jumped, like in a new opening.
    public bool IsNewFor(LineUpdate? seen, TimeSpan passed) =>
        seen is null
        || this with { SecondsLeft = 0 } != seen with { SecondsLeft = 0 }
        || SecondsLeft > 0 && Math.Abs(seen.SecondsLeft - passed.TotalSeconds - SecondsLeft) > 2;
}

public sealed class LineReader(EventDoors doors, WaitingLine line, ILogger<LineReader> logger)
{
    private static readonly TimeSpan Interval = TimeSpan.FromSeconds(1);

    // Each reading also tells the line that the person is still there.
    public async IAsyncEnumerable<LineUpdate> FollowAsync(
        Guid eventId, Buyer buyer, [EnumeratorCancellation] CancellationToken cancellation)
    {
        LineUpdate? seen = null;
        var shown = Stopwatch.StartNew();
        using var timer = new PeriodicTimer(Interval);
        do
        {
            var update = await ReadAsync(eventId, buyer, seen, cancellation);
            if (update is null) yield break;
            if (update.IsNewFor(seen, shown.Elapsed))
            {
                shown.Restart();
                yield return seen = update;
            }
            if (update.Phase is LinePhase.Ended) yield break;
        }
        while (await timer.WaitForNextTickAsync(cancellation));
    }

    private async Task<LineUpdate?> ReadAsync(
        Guid eventId, Buyer buyer, LineUpdate? seen, CancellationToken cancellation)
    {
        try
        {
            if (await doors.FindAsync(eventId, cancellation) is not { Limit: not null } found) return null;
            if (found.HasClosed) return new(LinePhase.Ended);
            return LineUpdate.From(await line.LookAsync(eventId, found, buyer), found);
        }
        catch (Exception exception) when (exception is LineUnavailableException or NpgsqlException)
        {
            if (seen is not { Paused: true })
                logger.LogWarning("The line of event {EventId} is paused: {Reason}", eventId, exception.Message);
            return (seen ?? new(LinePhase.None)) with { Paused = true };
        }
    }
}

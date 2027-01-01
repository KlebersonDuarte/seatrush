using SeatRush.Api.Events;
using SeatRush.Sales.Events;
using SeatRush.Sales.Reservations;

namespace SeatRush.Api.Lines;

public sealed class LineGate(EventDoors doors, WaitingLine line, LinePass pass, ILogger<LineGate> logger)
{
    public async Task<IResult?> FindObstacleAsync(
        HttpContext context, Guid eventId, Buyer buyer, CancellationToken cancellation)
    {
        if (await doors.FindAsync(eventId, cancellation) is not { } found) return EventEndpoints.UnknownEvent();
        if (found.HasClosed) return null;
        if (found.Limit is null)
            return found is { EntryPaused: true, HasOpened: true }
                ? Problems.Conflict("entry_paused", "The organizer paused the sale for a moment. Your choices are kept.")
                : null;
        // The pass comes first: in the second of the opening, this copy may still remember the sale as closed.
        if (pass.IsValid(context, eventId, buyer) && await IsStillInsideAsync(eventId, found, buyer)) return null;
        if (!found.HasOpened)
            return Problems.Conflict("sale_not_open", "The sale has not started yet.", ("opensAt", found.OpensAt));
        return Problems.Create(
            StatusCodes.Status403Forbidden, "turn_required", "Your time inside has ended. Enter the line again.");
    }

    public async Task LeaveAsync(HttpContext context, Guid eventId, Buyer buyer, CancellationToken cancellation)
    {
        if (await doors.FindAsync(eventId, cancellation) is not { Limit: not null }) return;
        pass.TakeBack(context, eventId);
        try
        {
            await line.LeaveAsync(eventId, buyer);
        }
        catch (LineUnavailableException exception)
        {
            logger.LogWarning(exception, "A place of event {EventId} only opens when its time ends.", eventId);
        }
    }

    private async Task<bool> IsStillInsideAsync(Guid eventId, Doors found, Buyer buyer)
    {
        try
        {
            return (await line.LookAsync(eventId, found, buyer)).Phase is LinePhase.Inside;
        }
        catch (LineUnavailableException)
        {
            return true;
        }
    }
}

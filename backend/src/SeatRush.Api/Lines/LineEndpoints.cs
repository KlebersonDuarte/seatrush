using Microsoft.Extensions.Options;
using SeatRush.Api.Events;
using SeatRush.Api.Reservations;
using SeatRush.Sales.Events;
using SeatRush.Sales.Reservations;

namespace SeatRush.Api.Lines;

public static class LineEndpoints
{
    private delegate Task<LinePlace> Visit(WaitingLine line, Guid eventId, Doors doors, Buyer buyer);

    public static void MapLines(this IEndpointRouteBuilder api)
    {
        var line = api.MapGroup("/events/{eventId:guid}/line");
        line.MapGet("", (HttpContext context, Guid eventId, BuyerSession? session, CancellationToken cancellation) =>
            VisitAsync(context, eventId, session, (line, id, doors, buyer) => line.LookAsync(id, doors, buyer), cancellation));
        line.MapPost("", (HttpContext context, Guid eventId, BuyerSession? session, CancellationToken cancellation) =>
            VisitAsync(context, eventId, session, (line, id, doors, buyer) => line.JoinAsync(id, doors, buyer), cancellation));
        line.MapPost("/entry", EnterAsync);
        line.MapDelete("", async (
            HttpContext context, Guid eventId, BuyerSession? session, LineGate gate, CancellationToken cancellation) =>
        {
            if (session is null) return BuyerSession.Required();
            await gate.LeaveAsync(context, eventId, session.Buyer, cancellation);
            return Results.NoContent();
        });
    }

    private static Task<IResult> EnterAsync(
        HttpContext context, Guid eventId, BuyerSession? session, LinePass pass, CancellationToken cancellation) =>
        VisitAsync(context, eventId, session, async (line, id, doors, buyer) =>
        {
            var place = await line.EnterAsync(id, doors, buyer);
            if (place.Phase is LinePhase.Inside) pass.Give(context, id, buyer, place.Left);
            return place;
        }, cancellation, mustEnter: true);

    private static async Task<IResult> VisitAsync(
        HttpContext context, Guid eventId, BuyerSession? session, Visit visit, CancellationToken cancellation,
        bool mustEnter = false)
    {
        if (session is null) return BuyerSession.Required();
        var services = context.RequestServices;
        var doors = await services.GetRequiredService<EventDoors>().FindAsync(eventId, cancellation);
        if (doors is null) return EventEndpoints.UnknownEvent();
        if (doors.Limit is null) return Problems.Conflict("no_line", "This event has no line. Choose your seats.");
        if (doors.HasClosed) return Problems.Conflict("sale_closed", "The sale for this event has ended.");

        var place = await visit(services.GetRequiredService<WaitingLine>(), eventId, doors, session.Buyer);
        if (place.Phase is LinePhase.Closed)
            return Problems.Conflict("line_not_open", "The waiting room is not open yet.",
                ("opensAt", doors.OpensAt - services.GetRequiredService<IOptions<LineOptions>>().Value.EarlyTime));
        if (mustEnter && place.Phase is not LinePhase.Inside)
            return Problems.Conflict("not_your_turn", "It is not your turn yet. Your place in the line is kept.");
        return Results.Ok(LineUpdate.From(place, doors.HasTickets));
    }
}

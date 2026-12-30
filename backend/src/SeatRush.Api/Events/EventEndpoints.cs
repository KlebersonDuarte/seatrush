using SeatRush.Sales.Events;

namespace SeatRush.Api.Events;

public static class EventEndpoints
{
    public static void MapEvents(this IEndpointRouteBuilder api)
    {
        api.MapGet("/events", (EventCatalog catalog, CancellationToken cancellation) =>
            catalog.ListUpcomingAsync(cancellation));

        api.MapGet("/events/{eventId:guid}", async (
            Guid eventId, EventCatalog catalog, CancellationToken cancellation) =>
            await catalog.FindAsync(eventId, cancellation) is { } details ? Results.Ok(details) : UnknownEvent());

        api.MapGet("/events/{eventId:guid}/seats", async (
            Guid eventId, EventCatalog catalog, CancellationToken cancellation) =>
            await catalog.ReadMapAsync(eventId, cancellation) is { Count: > 0 } seats
                ? Results.Ok(seats)
                : UnknownEvent());
    }

    public static IResult UnknownEvent() => Problems.NotFound("This event does not exist.");
}

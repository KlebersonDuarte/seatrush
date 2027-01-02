using SeatRush.Api.Events;
using SeatRush.Api.Lines;
using SeatRush.Sales.Reservations;

namespace SeatRush.Api.Reservations;

public sealed record ReserveRequest(IReadOnlyList<SeatChoice?> Seats);

public static class ReservationEndpoints
{
    private const int MostSeats = 6;

    public static void MapReservations(this IEndpointRouteBuilder api)
    {
        api.MapPost("/buyer-session", (HttpContext context) =>
        {
            BuyerSession.Start(context);
            return Results.NoContent();
        });

        var reservation = api.MapGroup("/events/{eventId:guid}/reservation");
        reservation.MapPost("", ReserveAsync);
        reservation.MapGet("", async (
            Guid eventId, BuyerSession? session, ReservationStore store, CancellationToken cancellation) =>
        {
            if (session is null) return BuyerSession.Required();
            return await store.FindAsync(eventId, session.Buyer, cancellation) is { } current
                ? Results.Ok(current)
                : Problems.NotFound("You have no reservation for this event.");
        });
        reservation.MapDelete("", async (
            Guid eventId, BuyerSession? session, ReservationStore store, CancellationToken cancellation) =>
        {
            if (session is null) return BuyerSession.Required();
            return await store.ReleaseAsync(eventId, session.Buyer, cancellation)
                ? Results.NoContent()
                : Problems.Conflict("payment_in_progress", "The payment is being processed. Wait for the answer.");
        });
    }

    private static async Task<IResult> ReserveAsync(
        HttpContext context, Guid eventId, BuyerSession? session, ReserveRequest request, ReservationStore store,
        LineGate gate, CancellationToken cancellation)
    {
        if (session is null) return BuyerSession.Required();
        var choices = request.Seats.OfType<SeatChoice>().ToList();
        if (choices.Count != request.Seats.Count || choices.Count is 0 or > MostSeats)
            return Problems.InvalidRequest($"Choose from 1 to {MostSeats} seats.");
        if (choices.DistinctBy(choice => choice.SeatId).Count() != choices.Count)
            return Problems.InvalidRequest("Each seat can be chosen only once.");
        if (await gate.FindObstacleAsync(context, eventId, session.Buyer, cancellation) is { } obstacle) return obstacle;

        BuyerSession.Start(context);
        return await store.ReserveAsync(eventId, session.Buyer, choices, cancellation) switch
        {
            ReserveResult.Created created => Results.Created((string?)null, created.Reservation),
            ReserveResult.Repeated repeated => Results.Ok(repeated.Reservation),
            ReserveResult.UnknownEvent => EventEndpoints.UnknownEvent(),
            ReserveResult.UnknownSeat => Problems.Create(
                StatusCodes.Status422UnprocessableEntity, "unknown_seat", "One of the seats is not part of this event."),
            ReserveResult.SaleNotOpen notOpen => Problems.Conflict(
                "sale_not_open", "The sale has not started yet.", ("opensAt", notOpen.OpensAt)),
            ReserveResult.SaleClosed => Problems.Conflict("sale_closed", "The sale for this event has ended."),
            ReserveResult.SeatsTaken taken => Problems.Conflict(
                "seats_taken", "Someone was faster. Choose other seats.", ("seatIds", taken.SeatIds)),
            ReserveResult.AnotherReservation => Problems.Conflict(
                "reservation_exists", "You already have a reservation for this event. Release it to choose other seats."),
            ReserveResult.HalfPriceSoldOut => Problems.Conflict(
                "half_price_sold_out", "There are not enough half-price tickets left."),
            ReserveResult.FullPriceSoldOut soldOut => Problems.Conflict(
                "full_price_sold_out", "The remaining tickets are reserved for half price until the date shown.",
                ("reserveReleasedAt", soldOut.ReserveReleasedAt)),
            var unexpected => throw new InvalidOperationException($"Unexpected result {unexpected}.")
        };
    }
}

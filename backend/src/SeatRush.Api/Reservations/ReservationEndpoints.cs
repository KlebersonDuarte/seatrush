using SeatRush.Api.Events;

namespace SeatRush.Api.Reservations;

public sealed record ReserveRequest(IReadOnlyList<SeatChoice?> Seats);

public static class ReservationEndpoints
{
    private const int MostSeats = 6;

    public static void MapReservations(this IEndpointRouteBuilder api)
    {
        api.MapPost("/buyer-session", (HttpContext context) =>
        {
            Buyer.StartSession(context);
            return Results.NoContent();
        });

        var reservation = api.MapGroup("/events/{eventId:guid}/reservation");
        reservation.MapPost("", ReserveAsync);
        reservation.MapGet("", async (
            Guid eventId, Buyer? buyer, ReservationStore store, CancellationToken cancellation) =>
        {
            if (buyer is null) return SessionRequired();
            return await store.FindAsync(eventId, buyer, cancellation) is { } current
                ? Results.Ok(current)
                : Problems.NotFound("You have no reservation for this event.");
        });
        reservation.MapDelete("", async (
            Guid eventId, Buyer? buyer, ReservationStore store, CancellationToken cancellation) =>
        {
            if (buyer is null) return SessionRequired();
            await store.ReleaseAsync(eventId, buyer, cancellation);
            return Results.NoContent();
        });
    }

    private static async Task<IResult> ReserveAsync(
        Guid eventId, Buyer? buyer, ReserveRequest request, ReservationStore store, CancellationToken cancellation)
    {
        if (buyer is null) return SessionRequired();
        var choices = request.Seats.OfType<SeatChoice>().ToList();
        if (choices.Count != request.Seats.Count || choices.Count is 0 or > MostSeats)
            return Problems.InvalidRequest($"Choose from 1 to {MostSeats} seats.");
        if (choices.DistinctBy(choice => choice.SeatId).Count() != choices.Count)
            return Problems.InvalidRequest("Each seat can be chosen only once.");

        return await store.ReserveAsync(eventId, buyer, choices, cancellation) switch
        {
            ReserveResult.Created created => Results.Created((string?)null, created.Reservation),
            ReserveResult.Repeated repeated => Results.Ok(repeated.Reservation),
            ReserveResult.UnknownEvent => EventEndpoints.UnknownEvent(),
            ReserveResult.UnknownSeat => Problems.Create(
                StatusCodes.Status422UnprocessableEntity, "unknown_seat", "One of the seats is not part of this event."),
            ReserveResult.SaleNotOpen notOpen => Conflict(
                "sale_not_open", "The sale has not started yet.", ("opensAt", notOpen.OpensAt)),
            ReserveResult.SaleClosed => Conflict("sale_closed", "The sale for this event has ended."),
            ReserveResult.SeatsTaken taken => Conflict(
                "seats_taken", "Someone was faster. Choose other seats.", ("seatIds", taken.SeatIds)),
            ReserveResult.AnotherReservation => Conflict(
                "reservation_exists", "You already have a reservation for this event. Release it to choose other seats."),
            ReserveResult.HalfPriceSoldOut => Conflict(
                "half_price_sold_out", "There are not enough half-price tickets left."),
            ReserveResult.FullPriceSoldOut soldOut => Conflict(
                "full_price_sold_out", "The remaining tickets are reserved for half price until the date shown.",
                ("reserveReleasedAt", soldOut.ReserveReleasedAt)),
            var unexpected => throw new InvalidOperationException($"Unexpected result {unexpected}.")
        };
    }

    private static IResult SessionRequired() => Problems.Create(
        StatusCodes.Status401Unauthorized, "buyer_session_required", "Start a buyer session first.");

    private static IResult Conflict(string code, string detail, params (string, object?)[] extensions) =>
        Problems.Create(StatusCodes.Status409Conflict, code, detail, extensions);
}

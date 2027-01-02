using Microsoft.AspNetCore.Mvc;
using SeatRush.Api.Lines;
using SeatRush.Api.Reservations;
using SeatRush.Messages;
using SeatRush.Sales.Orders;

namespace SeatRush.Api.Orders;

public sealed record PayRequest(string BuyerName, PaymentScenario Scenario = PaymentScenario.Approve);

public static class OrderEndpoints
{
    private const int LongestName = 100;

    public static void MapOrders(this IEndpointRouteBuilder api)
    {
        api.MapPost("/events/{eventId:guid}/reservation/payment", PayAsync);
        api.MapGet("/orders", async (BuyerSession? session, OrderStore orders, CancellationToken cancellation) =>
            session is null
                ? BuyerSession.Required()
                : Results.Ok(await orders.ListAsync(session.Buyer, cancellation)));
        api.MapGet("/orders/{orderId:guid}", (
            Guid orderId, BuyerSession? session, [FromHeader(Name = "Order-Code")] Guid? code, OrderStore orders,
            CancellationToken cancellation) =>
            ShowAsync(orderId, new(session?.Buyer, code), orders, StatusCodes.Status200OK, cancellation));
        api.MapPost("/orders/{orderId:guid}/cancellation", async (
            Guid orderId, BuyerSession? session, [FromHeader(Name = "Order-Code")] Guid? code, OrderStore orders,
            CancellationToken cancellation) =>
        {
            var access = new OrderAccess(session?.Buyer, code);
            return await orders.CancelAsync(orderId, access, cancellation) switch
            {
                CancelResult.Cancelled =>
                    await ShowAsync(orderId, access, orders, StatusCodes.Status202Accepted, cancellation),
                CancelResult.Unavailable => Problems.Conflict(
                    "cancellation_unavailable",
                    "Only paid orders can be cancelled, within 7 days and before the event starts."),
                _ => UnknownOrder()
            };
        });
    }

    private static async Task<IResult> PayAsync(
        HttpContext context, Guid eventId, BuyerSession? session,
        [FromHeader(Name = "Idempotency-Key")] Guid? idempotencyKey, PayRequest request, PaymentStore payments,
        OrderStore orders, LineGate gate, CancellationToken cancellation)
    {
        if (session is null) return BuyerSession.Required();
        if (idempotencyKey is null)
            return Problems.InvalidRequest("Send a UUID in the Idempotency-Key header.");
        var name = request.BuyerName.Trim();
        if (name.Length is 0 or > LongestName || name.Any(char.IsControl))
            return Problems.InvalidRequest($"The name must have from 1 to {LongestName} characters.");

        BuyerSession.Start(context);
        var access = new OrderAccess(session.Buyer, null);
        var result = await payments.StartAsync(
            eventId, session.Buyer, idempotencyKey.Value, name, request.Scenario, cancellation);
        if (result is PayResult.Started) await gate.LeaveAsync(context, eventId, session.Buyer, CancellationToken.None);
        return result switch
        {
            PayResult.Started started =>
                await ShowAsync(started.OrderId, access, orders, StatusCodes.Status202Accepted, cancellation),
            PayResult.Repeated repeated =>
                await ShowAsync(repeated.OrderId, access, orders, StatusCodes.Status202Accepted, cancellation),
            PayResult.InProgress => Problems.Conflict(
                "payment_in_progress", "The payment is being processed. Wait for the answer."),
            PayResult.SaleClosed => Problems.Conflict("sale_closed", "The sale for this event has ended."),
            PayResult.ReservationExpired => Problems.Conflict(
                "reservation_expired", "The time to pay has ended and the seats are back on sale."),
            _ => Problems.NotFound("You have no reservation for this event.")
        };
    }

    private static async Task<IResult> ShowAsync(
        Guid orderId, OrderAccess access, OrderStore orders, int status, CancellationToken cancellation) =>
        await orders.FindAsync(orderId, access, cancellation) is { } order
            ? Results.Json(order, statusCode: status)
            : UnknownOrder();

    private static IResult UnknownOrder() => Problems.NotFound("This order does not exist.");
}

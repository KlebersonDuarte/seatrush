using SeatRush.Sales.Reservations;

namespace SeatRush.Sales.Orders;

public enum OrderStatus { Reserved, Paying, Paid, Released, Expired, Cancelled }

public enum PaymentStatus { Requested, Approved, Declined, NotSent, Refunding, Refunded }

public sealed record OrderAccess(Buyer? Buyer, Guid? Code);

public sealed record OrderSummary(
    Guid Id, Guid EventId, string EventName, string Artwork, DateTime StartsAt, OrderStatus Status, int TotalCents, int Seats);

public sealed record OrderDetails(
    Guid Id, Guid EventId, string EventName, string Artwork, string Room, string City, DateTime StartsAt, OrderStatus Status,
    string? BuyerName, int TotalCents, DateTime ExpiresAt, int SecondsLeft, DateTime? PaidAt, DateTime? CancelUntil,
    Guid AccessCode, PaymentStatus? PaymentStatus)
{
    public IReadOnlyList<OrderSeat> Seats { get; init; } = [];
}

public sealed record OrderSeat(
    Guid SeatId, string Area, string Row, int Number, PriceType PriceType, int PriceCents, Guid? TicketCode);

public abstract record PayResult
{
    public sealed record Started(Guid OrderId) : PayResult;
    public sealed record Repeated(Guid OrderId) : PayResult;
    public sealed record NoReservation : PayResult;
    public sealed record ReservationExpired : PayResult;
    public sealed record InProgress : PayResult;
    public sealed record SaleClosed : PayResult;
}

public enum CancelResult { Cancelled, UnknownOrder, Unavailable }

public enum AnswerResult { Applied, AlreadyApplied, UnknownPayment }

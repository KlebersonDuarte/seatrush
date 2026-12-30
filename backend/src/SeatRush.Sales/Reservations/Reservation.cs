using System.ComponentModel.DataAnnotations;
using SeatRush.Sales.Orders;

namespace SeatRush.Sales.Reservations;

public enum PriceType { Full, Half, Senior }

public sealed record Buyer(byte[] Hash);

public sealed record SeatChoice(Guid SeatId, PriceType PriceType);

public sealed record ReservedSeat(
    Guid SeatId, string Area, string Row, int Number, PriceType PriceType, int PriceCents);

public sealed record Reservation(Guid Id, OrderStatus Status, DateTime ExpiresAt, int SecondsLeft, int TotalCents)
{
    public IReadOnlyList<ReservedSeat> Seats { get; init; } = [];
}

public abstract record ReserveResult
{
    public sealed record Created(Reservation Reservation) : ReserveResult;
    public sealed record Repeated(Reservation Reservation) : ReserveResult;
    public sealed record UnknownEvent : ReserveResult;
    public sealed record UnknownSeat : ReserveResult;
    public sealed record SaleNotOpen(DateTime OpensAt) : ReserveResult;
    public sealed record SaleClosed : ReserveResult;
    public sealed record SeatsTaken(IReadOnlyList<Guid> SeatIds) : ReserveResult;
    public sealed record AnotherReservation : ReserveResult;
    public sealed record HalfPriceSoldOut : ReserveResult;
    public sealed record FullPriceSoldOut(DateTime ReserveReleasedAt) : ReserveResult;
}

public sealed class ReservationOptions
{
    [Range(typeof(TimeSpan), "00:00:01", "01:00:00")]
    public TimeSpan HoldTime { get; init; } = TimeSpan.FromMinutes(5);

    [Range(typeof(TimeSpan), "00:00:01", "01:00:00")]
    public TimeSpan PaymentTime { get; init; } = TimeSpan.FromMinutes(2);

    [Range(typeof(TimeSpan), "00:00:01", "01:00:00")]
    public TimeSpan CleaningInterval { get; init; } = TimeSpan.FromSeconds(5);
}

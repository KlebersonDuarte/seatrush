using SeatRush.Sales.Events;

namespace SeatRush.Sales.Organizers;

public sealed record RoomArea(string Area, int Rows, int Seats);

public sealed record Room(Guid Id, string Name, string City, IReadOnlyList<RoomArea> Areas);

public sealed record OwnEvent(
    Guid Id, string Name, string Artwork, string Room, string City, DateTime SalesOpenAt, DateTime StartsAt,
    SaleStatus Status, int? AdmissionLimit, bool EntryPaused, int TotalTickets, int TicketsSold, long RevenueCents);

public sealed record AreaPrice(string Area, int FullPriceCents);

// The times are local to São Paulo. Without an opening, the sale starts right after the publication.
public sealed record NewEvent(
    Guid Id, Guid RoomId, string Name, string Artwork, int? AdmissionLimit, DateTime? SalesOpenAt, DateTime StartsAt,
    IReadOnlyList<AreaPrice> Prices);

public abstract record PublishResult
{
    public sealed record Published : PublishResult;
    public sealed record Repeated : PublishResult;
    public sealed record AnotherEvent : PublishResult;
    public sealed record Invalid(EventFault Fault) : PublishResult;
    public sealed record RoomBusy(string EventName, DateTime StartsAt) : PublishResult;
}

public enum EventFault { UnknownRoom, WrongAreas, OpeningInThePast, OpeningTooLate, TooFarAhead }

public enum ChangeResult { Done, UnknownEvent, AlreadyOpen, HasOrders, SaleClosed, OpeningInThePast, OpeningTooLate }

public sealed record AreaSales(string Area, int Seats, int Full, int Half, int Senior, int Held)
{
    public int Sold => Full + Half + Senior;
}

public sealed record SalesReport(
    DateTime Now, SaleStatus Status, DateTime SalesOpenAt, int? AdmissionLimit, bool EntryPaused, long RevenueCents,
    int ReturnedTickets, long ReturnedCents)
{
    public IReadOnlyList<AreaSales> Areas { get; init; } = [];

    // Tickets sold in each of the last 60 minutes, and the last number is the current minute.
    public IReadOnlyList<int> Pace { get; init; } = [];
}

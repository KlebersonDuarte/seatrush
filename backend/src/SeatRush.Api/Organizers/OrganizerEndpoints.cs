using System.Globalization;
using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Http.Connections;
using SeatRush.Api.Events;
using SeatRush.Sales.Organizers;

namespace SeatRush.Api.Organizers;

public enum Artwork { Beams, Signal, Moons, Ghostlight }

public sealed record SignInRequest(string Username, string Password);

public sealed record PublishRequest(
    Guid RoomId, string Name, Artwork Artwork, int? AdmissionLimit, DateTime? SalesOpenAt, DateTime StartsAt,
    IReadOnlyList<AreaPrice?> Prices);

public sealed record OpeningRequest(DateTime? SalesOpenAt);

public sealed record EntryRequest(bool Paused);

public static class OrganizerEndpoints
{
    private const int LongestName = 80;
    private const int MostInside = 1_000;
    private const int MostAreas = 20;
    private const int LowestPrice = 1_00;
    private const int HighestPrice = 10_000_00;

    public static IServiceCollection AddOrganizers(this IServiceCollection services)
    {
        services.AddAuthentication(OrganizerSession.Scheme)
            .AddScheme<AuthenticationSchemeOptions, OrganizerSessionHandler>(OrganizerSession.Scheme, null);
        services.AddAuthorization();
        return services.AddSingleton<OrganizerAccounts>().AddSingleton<LiveSales>();
    }

    public static void MapOrganizers(this WebApplication app)
    {
        app.MapHub<SalesHub>("/live/sales", hub => hub.Transports = HttpTransportType.WebSockets);

        var organizer = app.MapGroup("/api/v1/organizer").RequireAuthorization();
        organizer.AddEndpointFilter((context, next) =>
        {
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            return next(context);
        });

        organizer.MapPost("/session", SignInAsync).AllowAnonymous();
        organizer.MapGet("/session", (ClaimsPrincipal user) => Results.Ok(new { username = user.Identity!.Name }));
        organizer.MapDelete("/session", async (
            HttpContext context, OrganizerStore store, CancellationToken cancellation) =>
        {
            await store.EndSessionAsync(OrganizerSession.ReadHash(context)!, cancellation);
            OrganizerSession.TakeBack(context);
            return Results.NoContent();
        });

        organizer.MapGet("/rooms", (OwnEventStore store, CancellationToken cancellation) =>
            store.ListRoomsAsync(cancellation));
        organizer.MapGet("/events", (ClaimsPrincipal user, OwnEventStore store, CancellationToken cancellation) =>
            store.ListAsync(user.OrganizerId(), cancellation));

        var own = organizer.MapGroup("/events/{eventId:guid}");
        own.MapGet("", async (
            Guid eventId, ClaimsPrincipal user, OwnEventStore store, CancellationToken cancellation) =>
            await store.FindAsync(user.OrganizerId(), eventId, cancellation) is { } found
                ? Results.Ok(found)
                : EventEndpoints.UnknownEvent());
        own.MapPut("", PublishAsync);
        own.MapDelete("", async (
            Guid eventId, ClaimsPrincipal user, OwnEventStore store, CancellationToken cancellation) =>
            Answer(await store.RemoveAsync(user.OrganizerId(), eventId, cancellation)));
        own.MapPut("/opening", async (
            Guid eventId, OpeningRequest request, ClaimsPrincipal user, OwnEventStore store,
            CancellationToken cancellation) =>
            IsLocal(request.SalesOpenAt)
                ? Answer(await store.ChangeOpeningAsync(user.OrganizerId(), eventId, request.SalesOpenAt, cancellation))
                : Invalid("salesOpenAt", "Send the time of São Paulo, without a time zone."));
        own.MapPut("/entry", async (
            Guid eventId, EntryRequest request, ClaimsPrincipal user, OwnEventStore store,
            CancellationToken cancellation) =>
            Answer(await store.PauseEntryAsync(user.OrganizerId(), eventId, request.Paused, cancellation)));
    }

    private static async Task<IResult> SignInAsync(
        HttpContext context, SignInRequest request, OrganizerAccounts accounts, OrganizerStore store,
        CancellationToken cancellation)
    {
        if (OrganizerSession.ComesFromElsewhere(context))
            return Problems.Create(StatusCodes.Status403Forbidden, "invalid_request", "Sign in from the site of the box office.");

        switch (await accounts.SignInAsync(request.Username, request.Password, cancellation))
        {
            case SignInResult.Started started:
                if (OrganizerSession.ReadHash(context) is { } previous) await store.EndSessionAsync(previous, cancellation);
                OrganizerSession.Give(context, started.Code);
                return Results.NoContent();
            case SignInResult.TooManyAttempts:
                context.Response.Headers.RetryAfter = "12";
                return Problems.Create(
                    StatusCodes.Status429TooManyRequests, "too_many_attempts",
                    "Too many attempts. Wait 12 seconds and try again.");
            default:
                return Problems.Create(
                    StatusCodes.Status401Unauthorized, "wrong_credentials", "The user name or the password is wrong.");
        }
    }

    private static async Task<IResult> PublishAsync(
        Guid eventId, PublishRequest request, ClaimsPrincipal user, OwnEventStore store, CancellationToken cancellation)
    {
        var name = request.Name.Trim();
        var prices = request.Prices.OfType<AreaPrice>().ToList();
        if (name.Length is 0 or > LongestName) return Invalid("name", $"The name has 1 to {LongestName} characters.");
        if (name.Any(IsInvisible)) return Invalid("name", "The name has a character that cannot be shown.");
        if (!IsLocal(request.StartsAt)) return Invalid("startsAt", "Send the time of São Paulo, without a time zone.");
        if (!IsLocal(request.SalesOpenAt)) return Invalid("salesOpenAt", "Send the time of São Paulo, without a time zone.");
        if (request.AdmissionLimit is < 1 or > MostInside)
            return Invalid("admissionLimit", $"From 1 to {MostInside} people can choose at the same time.");
        if (prices.Count != request.Prices.Count || prices.Count is 0 or > MostAreas
            || prices.Any(price => price.Area.Any(IsInvisible))) return WrongAreas();
        if (prices.FirstOrDefault(price => price.FullPriceCents is < LowestPrice or > HighestPrice) is { } wrong)
            return Invalid("prices", "The full price goes from R$ 1 to R$ 10,000.", wrong.Area);

        var wanted = new NewEvent(
            eventId, request.RoomId, name, request.Artwork.ToString().ToLowerInvariant(), request.AdmissionLimit,
            request.SalesOpenAt, request.StartsAt, prices);
        return await store.PublishAsync(user.OrganizerId(), wanted, cancellation) switch
        {
            PublishResult.Published => Results.Created(
                $"/api/v1/organizer/events/{eventId}", await store.FindAsync(user.OrganizerId(), eventId, cancellation)),
            PublishResult.Repeated => Results.Ok(await store.FindAsync(user.OrganizerId(), eventId, cancellation)),
            PublishResult.AnotherEvent => Problems.Conflict(
                "event_exists", "This event was already published with other details. Open it in your events to check."),
            PublishResult.RoomBusy busy => Problems.Conflict(
                "room_busy", $"{busy.EventName} uses this room near that time. Events in a room start at least 4 hours apart.",
                ("field", "startsAt"), ("startsAt", busy.StartsAt)),
            PublishResult.Invalid { Fault: EventFault.UnknownRoom } => Invalid("roomId", "Choose one of the rooms."),
            PublishResult.Invalid { Fault: EventFault.WrongAreas } => WrongAreas(),
            PublishResult.Invalid { Fault: EventFault.OpeningInThePast } => OpeningInThePast(),
            PublishResult.Invalid { Fault: EventFault.OpeningTooLate } when request.SalesOpenAt is null =>
                Invalid("startsAt", "The event starts at least 48 hours after the sale opens, because of the half-price tickets."),
            PublishResult.Invalid { Fault: EventFault.OpeningTooLate } => OpeningTooLate(),
            PublishResult.Invalid { Fault: EventFault.TooFarAhead } =>
                Invalid("startsAt", "The event starts within the next 2 years."),
            var unexpected => throw new InvalidOperationException($"Unexpected result {unexpected}.")
        };
    }

    private static IResult Answer(ChangeResult result) => result switch
    {
        ChangeResult.Done => Results.NoContent(),
        ChangeResult.UnknownEvent => EventEndpoints.UnknownEvent(),
        ChangeResult.AlreadyOpen => Problems.Conflict(
            "already_open", "The sale is open or opens in a few seconds, so this can no longer change."),
        ChangeResult.SaleClosed => Problems.Conflict("sale_closed", "The sale for this event has ended."),
        ChangeResult.OpeningInThePast => OpeningInThePast(),
        ChangeResult.OpeningTooLate => OpeningTooLate(),
        _ => throw new InvalidOperationException($"Unexpected result {result}.")
    };

    private static IResult OpeningInThePast() =>
        Invalid("salesOpenAt", "That time has already passed. Choose a later one, or open the sale now.");

    private static IResult OpeningTooLate() =>
        Invalid("salesOpenAt", "The sale opens at least 48 hours before the event, because of the half-price tickets.");

    private static IResult WrongAreas() => Invalid("prices", "Give one price to each area of the room.");

    private static IResult Invalid(string field, string detail, string? area = null) => Problems.Create(
        StatusCodes.Status422UnprocessableEntity, "invalid_event", detail, ("field", field), ("area", area));

    private static bool IsLocal(DateTime? time) => time is null or { Kind: DateTimeKind.Unspecified };

    private static bool IsInvisible(char character) => char.GetUnicodeCategory(character)
        is UnicodeCategory.Control or UnicodeCategory.Format or UnicodeCategory.LineSeparator
        or UnicodeCategory.ParagraphSeparator or UnicodeCategory.PrivateUse or UnicodeCategory.OtherNotAssigned;
}

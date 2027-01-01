using SeatRush.Sales.Reservations;

namespace SeatRush.Api.Reservations;

public sealed record BuyerSession(Buyer Buyer)
{
    public const string CookieName = "__Host-seatrush-buyer";

    public static ValueTask<BuyerSession?> BindAsync(HttpContext context) => ValueTask.FromResult(Read(context));

    public static void Start(HttpContext context)
    {
        var code = Read(context) is null
            ? SessionCode.Create()
            : context.Request.Cookies[CookieName]!;
        context.Response.Cookies.Append(CookieName, code, new CookieOptions
        {
            HttpOnly = true,
            Secure = true,
            SameSite = SameSiteMode.Lax,
            Path = "/",
            MaxAge = TimeSpan.FromHours(24)
        });
    }

    public static IResult Required() => Problems.Create(
        StatusCodes.Status401Unauthorized, "buyer_session_required", "Start a buyer session first.");

    public static BuyerSession? Read(HttpContext context) =>
        SessionCode.Hash(context.Request.Cookies[CookieName]) is { } hash ? new BuyerSession(new Buyer(hash)) : null;
}

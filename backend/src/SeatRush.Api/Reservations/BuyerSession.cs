using System.Buffers.Text;
using System.Security.Cryptography;
using SeatRush.Sales.Reservations;

namespace SeatRush.Api.Reservations;

public sealed record BuyerSession(Buyer Buyer)
{
    public const string CookieName = "__Host-seatrush-buyer";
    private const int CodeBytes = 32;

    public static ValueTask<BuyerSession?> BindAsync(HttpContext context) => ValueTask.FromResult(Read(context));

    public static void Start(HttpContext context)
    {
        var code = Read(context) is null
            ? Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(CodeBytes))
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

    private static BuyerSession? Read(HttpContext context)
    {
        Span<byte> code = stackalloc byte[CodeBytes];
        return context.Request.Cookies[CookieName] is { Length: 43 } value
            && Base64Url.IsValid(value)
            && Base64Url.TryDecodeFromChars(value, code, out var length)
            && length == CodeBytes
                ? new BuyerSession(new Buyer(SHA256.HashData(code)))
                : null;
    }
}

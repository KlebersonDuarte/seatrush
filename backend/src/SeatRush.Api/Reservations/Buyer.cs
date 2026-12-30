using System.Buffers.Text;
using System.Security.Cryptography;

namespace SeatRush.Api.Reservations;

public sealed record Buyer(byte[] Hash)
{
    public const string CookieName = "__Host-seatrush-buyer";
    private const int CodeBytes = 32;

    public static ValueTask<Buyer?> BindAsync(HttpContext context) => ValueTask.FromResult(Read(context));

    public static void StartSession(HttpContext context)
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

    private static Buyer? Read(HttpContext context)
    {
        Span<byte> code = stackalloc byte[CodeBytes];
        return context.Request.Cookies[CookieName] is { Length: 43 } value
            && Base64Url.IsValid(value)
            && Base64Url.TryDecodeFromChars(value, code, out var length)
            && length == CodeBytes
                ? new Buyer(SHA256.HashData(code))
                : null;
    }
}

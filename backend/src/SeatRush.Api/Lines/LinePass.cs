using System.Buffers.Binary;
using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using SeatRush.Sales.Reservations;

namespace SeatRush.Api.Lines;

public sealed class LinePass(IOptions<LineOptions> options)
{
    private const int TimeBytes = sizeof(long);

    private readonly byte[] key = Encoding.UTF8.GetBytes(options.Value.PassKey);

    public void Give(HttpContext context, Guid eventId, Buyer buyer, TimeSpan time)
    {
        var pass = new byte[TimeBytes + HMACSHA256.HashSizeInBytes];
        BinaryPrimitives.WriteInt64BigEndian(pass, DateTimeOffset.UtcNow.Add(time).ToUnixTimeMilliseconds());
        Sign(pass.AsSpan(0, TimeBytes), eventId, buyer).CopyTo(pass, TimeBytes);
        context.Response.Cookies.Append(CookieName(eventId), Base64Url.EncodeToString(pass), Cookie(time));
    }

    public void TakeBack(HttpContext context, Guid eventId) =>
        context.Response.Cookies.Delete(CookieName(eventId), Cookie(null));

    public bool IsValid(HttpContext context, Guid eventId, Buyer buyer)
    {
        var pass = new byte[TimeBytes + HMACSHA256.HashSizeInBytes];
        if (context.Request.Cookies[CookieName(eventId)] is not { } value
            || value.Length != Base64Url.GetEncodedLength(pass.Length)
            || !Base64Url.IsValid(value)
            || !Base64Url.TryDecodeFromChars(value, pass, out var length)
            || length != pass.Length)
            return false;

        var time = pass.AsSpan(0, TimeBytes);
        return CryptographicOperations.FixedTimeEquals(Sign(time, eventId, buyer), pass.AsSpan(TimeBytes))
            && BinaryPrimitives.ReadInt64BigEndian(time) > DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    }

    private byte[] Sign(ReadOnlySpan<byte> time, Guid eventId, Buyer buyer) =>
        HMACSHA256.HashData(key, (byte[])[.. time, .. eventId.ToByteArray(), .. buyer.Hash]);

    private static string CookieName(Guid eventId) => $"__Host-seatrush-pass-{eventId:N}";

    private static CookieOptions Cookie(TimeSpan? time) => new()
    {
        HttpOnly = true,
        Secure = true,
        SameSite = SameSiteMode.Lax,
        Path = "/",
        MaxAge = time
    };
}

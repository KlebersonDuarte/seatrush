using System.Buffers.Text;
using System.Security.Cryptography;

namespace SeatRush.Api;

public static class SessionCode
{
    private const int Bytes = 32;

    public static string Create() => Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(Bytes));

    public static byte[]? Hash(string? code)
    {
        Span<byte> bytes = stackalloc byte[Bytes];
        return code is { Length: 43 }
            && Base64Url.IsValid(code)
            && Base64Url.TryDecodeFromChars(code, bytes, out var length)
            && length == Bytes
                ? SHA256.HashData(bytes)
                : null;
    }
}

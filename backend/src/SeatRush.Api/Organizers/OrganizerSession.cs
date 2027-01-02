using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;
using SeatRush.Sales.Organizers;

namespace SeatRush.Api.Organizers;

public static class OrganizerSession
{
    public const string Scheme = "Organizer";
    public const string CookieName = "__Host-seatrush-organizer";

    public static Guid OrganizerId(this ClaimsPrincipal user) =>
        Guid.Parse(user.FindFirstValue(ClaimTypes.NameIdentifier)!);

    public static byte[]? ReadHash(HttpContext context) => SessionCode.Hash(context.Request.Cookies[CookieName]);

    public static void Give(HttpContext context, string code) =>
        context.Response.Cookies.Append(CookieName, code, Cookie(OrganizerAccounts.SessionTime));

    public static void TakeBack(HttpContext context) => context.Response.Cookies.Delete(CookieName, Cookie(null));

    // Browsers say where a request comes from. Another port of the same computer also counts as elsewhere.
    public static bool ComesFromElsewhere(HttpContext context) =>
        context.Request.Headers["Sec-Fetch-Site"].ToString() is "cross-site" or "same-site"
        || !IsFromThisAddress(context.Request);

    // Live channels may only carry Origin. Programs that are not browsers send none and have no cookie to lend.
    private static bool IsFromThisAddress(HttpRequest request)
    {
        var origin = request.Headers.Origin.ToString();
        if (origin.Length == 0) return true;
        var host = request.Headers["X-Forwarded-Host"].ToString() is { Length: > 0 } forwarded ? forwarded : request.Host.Value;
        return Uri.TryCreate(origin, UriKind.Absolute, out var page)
            && string.Equals(page.Authority, host, StringComparison.OrdinalIgnoreCase);
    }

    private static CookieOptions Cookie(TimeSpan? time) => new()
    {
        HttpOnly = true,
        Secure = true,
        SameSite = SameSiteMode.Lax,
        Path = "/",
        MaxAge = time
    };
}

public sealed class OrganizerSessionHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory loggers, UrlEncoder encoder, OrganizerStore store)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, loggers, encoder)
{
    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (OrganizerSession.ComesFromElsewhere(Context)
            || OrganizerSession.ReadHash(Context) is not { } hash
            || await store.FindBySessionAsync(hash, Context.RequestAborted) is not { } organizer)
            return AuthenticateResult.NoResult();

        var identity = new ClaimsIdentity(
            [new(ClaimTypes.NameIdentifier, organizer.Id.ToString()), new(ClaimTypes.Name, organizer.Username)], Scheme.Name);
        return AuthenticateResult.Success(new(new(identity), Scheme.Name));
    }

    protected override Task HandleChallengeAsync(AuthenticationProperties properties) =>
        Problems.Create(StatusCodes.Status401Unauthorized, "sign_in_required", "Sign in to continue.").ExecuteAsync(Context);
}

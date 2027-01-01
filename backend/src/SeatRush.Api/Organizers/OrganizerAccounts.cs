using System.Text.RegularExpressions;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Options;
using SeatRush.Sales.Organizers;

namespace SeatRush.Api.Organizers;

public abstract record SignInResult
{
    public sealed record Started(string Code) : SignInResult;
    public sealed record WrongCredentials : SignInResult;
    public sealed record TooManyAttempts : SignInResult;
}

public sealed partial class OrganizerAccounts(OrganizerStore store) : IDisposable
{
    public static readonly TimeSpan SessionTime = TimeSpan.FromHours(12);
    public const int ShortestPassword = 12;
    private const int LongestPassword = 128;
    private const int HashesAtOnce = 4;
    private const int HashesWaiting = 20;

    private static readonly Organizer Nobody = new(Guid.Empty, "");

    private static readonly PasswordHasher<Organizer> Hasher =
        new(Options.Create(new PasswordHasherOptions { IterationCount = 210_000 }));
    private static readonly string NobodysHash = Hasher.HashPassword(Nobody, SessionCode.Create());

    private readonly ConcurrencyLimiter work = new(new() { PermitLimit = HashesAtOnce, QueueLimit = HashesWaiting });
    private readonly PartitionedRateLimiter<string> attempts = PartitionedRateLimiter.Create<string, string>(username =>
        RateLimitPartition.GetTokenBucketLimiter(username, _ => new()
        {
            TokenLimit = 5,
            TokensPerPeriod = 1,
            ReplenishmentPeriod = TimeSpan.FromSeconds(12)
        }));

    public async Task<SignInResult> SignInAsync(string username, string password, CancellationToken cancellation)
    {
        var name = username.Trim().ToLowerInvariant();
        if (!Username().IsMatch(name) || password.Length is 0 or > LongestPassword) return new SignInResult.WrongCredentials();

        using var attempt = attempts.AttemptAcquire(name);
        if (!attempt.IsAcquired) return new SignInResult.TooManyAttempts();
        using var turn = await work.AcquireAsync(1, cancellation);
        if (!turn.IsAcquired) return new SignInResult.TooManyAttempts();

        // An unknown name costs the same work, so the answer time does not tell which names exist.
        var credentials = await store.FindCredentialsAsync(name, cancellation);
        var isRight = Hasher.VerifyHashedPassword(Nobody, credentials?.PasswordHash ?? NobodysHash, password)
            is not PasswordVerificationResult.Failed;
        if (credentials is null || !isRight) return new SignInResult.WrongCredentials();

        var code = SessionCode.Create();
        return await store.StartSessionAsync(credentials, SessionCode.Hash(code)!, SessionTime, cancellation)
            ? new SignInResult.Started(code)
            : new SignInResult.WrongCredentials();
    }

    public async Task SavePasswordAsync(string username, string password, CancellationToken cancellation)
    {
        if (!Username().IsMatch(username))
            throw new InvalidOperationException(
                "The user name has 3 to 40 characters: lowercase letters, numbers, dot, hyphen or underscore.");
        if (password.Length is < ShortestPassword or > LongestPassword)
            throw new InvalidOperationException(
                $"Organizer:Password needs {ShortestPassword} to {LongestPassword} characters.");

        var saved = await store.FindCredentialsAsync(username, cancellation);
        if (saved is not null && Hasher.VerifyHashedPassword(Nobody, saved.PasswordHash, password)
                is PasswordVerificationResult.Success) return;
        await store.SavePasswordAsync(username, Hasher.HashPassword(Nobody, password), cancellation);
    }

    public void Dispose()
    {
        work.Dispose();
        attempts.Dispose();
    }

    [GeneratedRegex(@"\A[a-z0-9][a-z0-9._-]{2,39}\z")]
    private static partial Regex Username();
}

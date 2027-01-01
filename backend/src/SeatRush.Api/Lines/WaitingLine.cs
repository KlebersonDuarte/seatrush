using System.Globalization;
using System.Security.Cryptography;
using Microsoft.Extensions.Options;
using SeatRush.Sales.Events;
using SeatRush.Sales.Reservations;
using StackExchange.Redis;

namespace SeatRush.Api.Lines;

public enum LinePhase { None, Closed, Early, Waiting, Called, Inside, Ended }

public sealed record LinePlace(LinePhase Phase, int Position, int People, TimeSpan Left);

public sealed record LineCount(int Waiting, int Called, int Inside);

public sealed class LineUnavailableException(Exception reason) : Exception("The line is unavailable.", reason);

public sealed class WaitingLine(IConnectionMultiplexer redis, IOptions<LineOptions> options)
{
    private static readonly string Visit = ReadVisit();

    public Task<LinePlace> JoinAsync(Guid eventId, Doors doors, Buyer buyer) => VisitAsync("join", eventId, doors, buyer);

    public Task<LinePlace> LookAsync(Guid eventId, Doors doors, Buyer buyer) => VisitAsync("look", eventId, doors, buyer);

    public Task<LinePlace> EnterAsync(Guid eventId, Doors doors, Buyer buyer) => VisitAsync("enter", eventId, doors, buyer);

    public Task LeaveAsync(Guid eventId, Buyer buyer) => AttemptAsync(async database =>
    {
        var places = Keys(eventId)[..4];
        var leaving = database.CreateTransaction();
        foreach (var place in places) _ = leaving.SortedSetRemoveAsync(place, Name(buyer));
        return await leaving.ExecuteAsync();
    });

    // Only reads. A visit would tell the line that its people are still there.
    public Task<LineCount> CountAsync(Guid eventId) => AttemptAsync(async database =>
    {
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var keys = Keys(eventId);
        var (called, inside, seen) = (keys[1], keys[2], keys[3]);
        var counts = await Task.WhenAll(
            database.SortedSetLengthAsync(seen, now - Milliseconds(options.Value.AbsenceTime)),
            database.SortedSetLengthAsync(called, now),
            database.SortedSetLengthAsync(inside, now));
        return new LineCount((int)Math.Max(0, counts[0] - counts[1]), (int)counts[1], (int)counts[2]);
    });

    private Task<LinePlace> VisitAsync(string action, Guid eventId, Doors doors, Buyer buyer) =>
        AttemptAsync(async database =>
        {
            var answer = (RedisResult[])(await database.ScriptEvaluateAsync(Visit, Keys(eventId),
            [
                action,
                Name(buyer),
                HiddenNumber(),
                new DateTimeOffset(doors.OpensAt).ToUnixTimeMilliseconds(),
                doors.Limit,
                doors.HasTickets && !doors.EntryPaused,
                Milliseconds(options.Value.EarlyTime),
                Milliseconds(options.Value.TurnTime),
                Milliseconds(options.Value.StayTime),
                Milliseconds(options.Value.AbsenceTime)
            ]))!;
            return new LinePlace(
                Enum.Parse<LinePhase>((string)answer[0]!, ignoreCase: true),
                (int)answer[1], (int)answer[2], TimeSpan.FromMilliseconds((long)answer[3]));
        });

    private async Task<T> AttemptAsync<T>(Func<IDatabase, Task<T>> work)
    {
        try
        {
            return await work(redis.GetDatabase());
        }
        catch (Exception exception) when (exception is RedisException or TimeoutException)
        {
            throw new LineUnavailableException(exception);
        }
    }

    // Whoever comes before the opening is ordered by this number, always below the counter used afterwards.
    private static string HiddenNumber() =>
        (RandomNumberGenerator.GetInt32(int.MaxValue) / (double)int.MaxValue).ToString("F12", CultureInfo.InvariantCulture);

    private static RedisKey[] Keys(Guid eventId) =>
        [.. new[] { "waiting", "called", "inside", "seen", "order", "pulse" }.Select(part => (RedisKey)$"line:{{{eventId:N}}}:{part}")];

    private static string Name(Buyer buyer) => Convert.ToHexStringLower(buyer.Hash);

    private static long Milliseconds(TimeSpan time) => (long)time.TotalMilliseconds;

    private static string ReadVisit()
    {
        using var script = typeof(WaitingLine).Assembly.GetManifestResourceStream("visit.lua")!;
        using var reader = new StreamReader(script);
        return reader.ReadToEnd();
    }
}

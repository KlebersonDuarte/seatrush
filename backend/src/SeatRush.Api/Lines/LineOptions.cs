namespace SeatRush.Api.Lines;

public sealed class LineOptions
{
    public string PassKey { get; init; } = "";

    public TimeSpan EarlyTime { get; init; } = TimeSpan.FromHours(1);

    public TimeSpan TurnTime { get; init; } = TimeSpan.FromSeconds(60);

    public TimeSpan StayTime { get; init; } = TimeSpan.FromMinutes(10);

    public TimeSpan AbsenceTime { get; init; } = TimeSpan.FromMinutes(2);

    public bool IsValid() => PassKey.Length >= 32 && new[] { EarlyTime, TurnTime, StayTime, AbsenceTime }
        .All(time => time >= TimeSpan.FromMilliseconds(100) && time <= TimeSpan.FromHours(1));
}

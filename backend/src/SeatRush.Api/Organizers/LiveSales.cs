using System.Runtime.CompilerServices;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Npgsql;
using SeatRush.Api.Lines;
using SeatRush.Sales.Organizers;

namespace SeatRush.Api.Organizers;

// Without a line count, either the event has no line or Redis is not answering. The report tells which one.
public sealed record SalesUpdate(bool Paused, SalesReport? Report, LineCount? Line);

public sealed class LiveSales(
    OwnEventStore events, OrganizerStore organizers, WaitingLine line, ILogger<LiveSales> logger)
{
    private static readonly TimeSpan Interval = TimeSpan.FromSeconds(1);

    public async IAsyncEnumerable<SalesUpdate> FollowAsync(
        Guid eventId, byte[] session, [EnumeratorCancellation] CancellationToken cancellation)
    {
        SalesUpdate? last = null;
        using var timer = new PeriodicTimer(Interval);
        do
        {
            var update = await ReadAsync(eventId, session, last, cancellation);
            if (update is null) yield break;
            yield return last = update;
        }
        while (await timer.WaitForNextTickAsync(cancellation));
    }

    private async Task<SalesUpdate?> ReadAsync(
        Guid eventId, byte[] session, SalesUpdate? last, CancellationToken cancellation)
    {
        try
        {
            if (await organizers.FindBySessionAsync(session, cancellation) is not { } organizer) return null;
            if (await events.ReportAsync(organizer.Id, eventId, cancellation) is not { } report) return null;
            return new(false, report, report.AdmissionLimit is null ? null : await CountLineAsync(eventId));
        }
        catch (NpgsqlException exception)
        {
            if (last is not { Paused: true })
                logger.LogWarning("The panel of event {EventId} is paused: {Reason}", eventId, exception.Message);
            return new(true, last?.Report, last?.Line);
        }
    }

    private async Task<LineCount?> CountLineAsync(Guid eventId)
    {
        try
        {
            return await line.CountAsync(eventId);
        }
        catch (LineUnavailableException)
        {
            return null;
        }
    }
}

[Authorize]
public sealed class SalesHub(LiveSales sales) : Hub
{
    public IAsyncEnumerable<SalesUpdate> Watch(Guid eventId, CancellationToken cancellation) =>
        Context.Items.TryAdd(nameof(Watch), eventId)
            ? sales.FollowAsync(eventId, OrganizerSession.ReadHash(Context.GetHttpContext()!)!, cancellation)
            : throw new HubException("Each connection watches only one event.");
}

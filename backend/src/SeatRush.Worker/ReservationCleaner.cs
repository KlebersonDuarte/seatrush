using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using SeatRush.Sales.Reservations;

namespace SeatRush.Worker;

public sealed class ReservationCleaner(
    ReservationStore store, IOptions<ReservationOptions> options, ILogger<ReservationCleaner> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stopping)
    {
        using var timer = new PeriodicTimer(options.Value.CleaningInterval);
        do
        {
            await AttemptAsync(async () =>
            {
                foreach (var orderId in await store.FindOverdueAsync(stopping))
                    await AttemptAsync(() => store.ExpireAsync(orderId, stopping), stopping);
            }, stopping);
        }
        while (await timer.WaitForNextTickAsync(stopping));
    }

    private async Task AttemptAsync(Func<Task> cleaning, CancellationToken stopping)
    {
        try
        {
            await cleaning();
        }
        catch (Exception exception) when (!stopping.IsCancellationRequested)
        {
            logger.LogError(exception, "Expired reservations were not cleaned. The next round tries again.");
        }
    }
}

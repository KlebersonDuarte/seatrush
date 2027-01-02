using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using SeatRush.Sales.Orders;
using SeatRush.Sales.Organizers;

namespace SeatRush.Worker;

public sealed class PersonalDataEraser(
    OrderStore orders, OrganizerStore organizers, ILogger<PersonalDataEraser> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stopping)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1));
        do
        {
            try
            {
                await organizers.ForgetEndedAsync(stopping);
                while (await orders.ErasePersonalDataAsync(stopping) is var erased and > 0)
                    logger.LogInformation("Personal data erased from {Count} old orders.", erased);
            }
            catch (Exception exception) when (!stopping.IsCancellationRequested)
            {
                logger.LogError(exception, "Personal data was not erased. The next round tries again.");
            }
        }
        while (await timer.WaitForNextTickAsync(stopping));
    }
}

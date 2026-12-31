using Microsoft.Extensions.Hosting;
using SeatRush.Messages;
using SeatRush.Sales.Orders;

namespace SeatRush.Worker;

public sealed class RequestSender(MessageBroker broker, PaymentStore payments) : BackgroundService
{
    private static readonly TimeSpan IdleDelay = TimeSpan.FromMilliseconds(250);
    private static readonly TimeSpan BatchLimit = TimeSpan.FromSeconds(5);

    protected override Task ExecuteAsync(CancellationToken stopping) =>
        broker.KeepConnectedAsync(async (channel, connected) =>
        {
            while (true)
            {
                using var limit = CancellationTokenSource.CreateLinkedTokenSource(connected);
                limit.CancelAfter(BatchLimit);
                var sent = await payments.SendPendingAsync(
                    (request, cancellation) => channel.SendAsync(Queues.PaymentRequests, request, cancellation),
                    limit.Token);
                if (sent == 0) await Task.Delay(IdleDelay, connected);
            }
        }, stopping);
}

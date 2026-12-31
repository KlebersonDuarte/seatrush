using Microsoft.Extensions.Hosting;
using SeatRush.Messages;

namespace SeatRush.Payments;

public sealed class LatePaymentSimulator(MessageBroker broker) : BackgroundService
{
    private static readonly TimeSpan LateBy = TimeSpan.FromSeconds(8);

    protected override Task ExecuteAsync(CancellationToken stopping) =>
        broker.KeepConnectedAsync((channel, connected) =>
            channel.ReceiveAsync<PaymentRequest>(Queues.LatePayments, async (request, cancellation) =>
            {
                var wait = request.SeatsHeldUntil + LateBy - DateTime.UtcNow;
                if (wait > TimeSpan.Zero) await Task.Delay(wait, cancellation);
                await PaymentSimulator.AnswerAsync(channel, request, cancellation);
                return true;
            }, connected), stopping);
}

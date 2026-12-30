using Microsoft.Extensions.Hosting;
using SeatRush.Messages;

namespace SeatRush.Payments;

public sealed class PaymentSimulator(MessageBroker broker) : BackgroundService
{
    private static readonly TimeSpan LateBy = TimeSpan.FromSeconds(3);

    protected override Task ExecuteAsync(CancellationToken stopping) =>
        broker.KeepConnectedAsync((channel, connected) =>
            channel.ReceiveAsync<PaymentRequest>(Queues.PaymentRequests, async (request, cancellation) =>
            {
                if (request is { Action: PaymentAction.Charge, Scenario: PaymentScenario.Late })
                    await WaitUntilAsync(request.SeatsHeldUntil + LateBy, cancellation);
                foreach (var outcome in Answer(request))
                    await channel.SendAsync(
                        Queues.PaymentAnswers, new PaymentAnswer(request.PaymentId, outcome), cancellation);
                return true;
            }, connected), stopping);

    private static PaymentOutcome[] Answer(PaymentRequest request) => (request.Action, request.Scenario) switch
    {
        (PaymentAction.Refund, PaymentScenario.Repeat) => [PaymentOutcome.Refunded, PaymentOutcome.Refunded],
        (PaymentAction.Refund, _) => [PaymentOutcome.Refunded],
        (_, PaymentScenario.Decline) => [PaymentOutcome.Declined],
        (_, PaymentScenario.Repeat) => [PaymentOutcome.Approved, PaymentOutcome.Approved],
        (_, PaymentScenario.Silent) => [],
        _ => [PaymentOutcome.Approved]
    };

    private static Task WaitUntilAsync(DateTime moment, CancellationToken cancellation)
    {
        var wait = moment - DateTime.UtcNow;
        return wait > TimeSpan.Zero ? Task.Delay(wait, cancellation) : Task.CompletedTask;
    }
}

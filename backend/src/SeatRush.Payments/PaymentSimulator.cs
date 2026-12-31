using Microsoft.Extensions.Hosting;
using SeatRush.Messages;

namespace SeatRush.Payments;

public sealed class PaymentSimulator(MessageBroker broker) : BackgroundService
{
    protected override Task ExecuteAsync(CancellationToken stopping) =>
        broker.KeepConnectedAsync((channel, connected) =>
            channel.ReceiveAsync<PaymentRequest>(Queues.PaymentRequests, async (request, cancellation) =>
            {
                if (request is { Action: PaymentAction.Charge, Scenario: PaymentScenario.Late })
                    await channel.SendAsync(Queues.LatePayments, request, cancellation);
                else
                    await AnswerAsync(channel, request, cancellation);
                return true;
            }, connected), stopping);

    internal static async Task AnswerAsync(
        MessageChannel channel, PaymentRequest request, CancellationToken cancellation)
    {
        foreach (var outcome in Outcomes(request))
            await channel.SendAsync(Queues.PaymentAnswers, new PaymentAnswer(request.PaymentId, outcome), cancellation);
    }

    private static PaymentOutcome[] Outcomes(PaymentRequest request) => (request.Action, request.Scenario) switch
    {
        (PaymentAction.Refund, PaymentScenario.Repeat) => [PaymentOutcome.Refunded, PaymentOutcome.Refunded],
        (PaymentAction.Refund, _) => [PaymentOutcome.Refunded],
        (_, PaymentScenario.Decline) => [PaymentOutcome.Declined],
        (_, PaymentScenario.Repeat) => [PaymentOutcome.Approved, PaymentOutcome.Approved],
        (_, PaymentScenario.Silent) => [],
        _ => [PaymentOutcome.Approved]
    };
}

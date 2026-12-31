using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Npgsql;
using SeatRush.Messages;
using SeatRush.Sales.Orders;

namespace SeatRush.Worker;

public sealed class AnswerReceiver(MessageBroker broker, PaymentStore payments, ILogger<AnswerReceiver> logger)
    : BackgroundService
{
    private static readonly TimeSpan RetryDelay = TimeSpan.FromSeconds(1);

    protected override Task ExecuteAsync(CancellationToken stopping) =>
        broker.KeepConnectedAsync((channel, connected) =>
            channel.ReceiveAsync<PaymentAnswer>(Queues.PaymentAnswers, ApplyAsync, connected), stopping);

    private async Task<bool> ApplyAsync(PaymentAnswer answer, CancellationToken cancellation)
    {
        while (true)
        {
            try
            {
                return await payments.ApplyAsync(answer, cancellation) is not AnswerResult.UnknownPayment;
            }
            catch (NpgsqlException exception) when (!IsCausedByTheAnswer(exception))
            {
                logger.LogWarning(
                    "Payment {PaymentId} waits for the database: {Reason}", answer.PaymentId, exception.Message);
                await Task.Delay(RetryDelay, cancellation);
            }
        }
    }

    private static bool IsCausedByTheAnswer(NpgsqlException exception) =>
        exception is PostgresException { SqlState: ['2', '2' or '3', ..] };
}

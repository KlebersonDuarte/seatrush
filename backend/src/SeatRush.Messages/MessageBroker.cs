using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using RabbitMQ.Client;
using RabbitMQ.Client.Events;

namespace SeatRush.Messages;

public sealed class MessageBroker(IConfiguration configuration, ILogger<MessageBroker> logger)
{
    private const ushort MostMessagesAtOnce = 200;
    private static readonly TimeSpan RetryDelay = TimeSpan.FromSeconds(1);

    private readonly ConnectionFactory factory = new()
    {
        Uri = new(configuration.GetConnectionString("RabbitMq")
            ?? throw new InvalidOperationException("ConnectionStrings:RabbitMq is required.")),
        AutomaticRecoveryEnabled = false
    };

    public async Task KeepConnectedAsync(
        Func<MessageChannel, CancellationToken, Task> work, CancellationToken stopping)
    {
        while (!stopping.IsCancellationRequested)
        {
            try
            {
                using var lost = CancellationTokenSource.CreateLinkedTokenSource(stopping);
                await using var connection = await factory.CreateConnectionAsync(stopping);
                await using var channel = await connection.CreateChannelAsync(new(
                    publisherConfirmationsEnabled: true,
                    publisherConfirmationTrackingEnabled: true,
                    // One more than the messages, so the end of a subscription is noticed while all of them wait.
                    consumerDispatchConcurrency: MostMessagesAtOnce + 1), stopping);
                channel.ChannelShutdownAsync += (_, _) => lost.CancelAsync();
                await channel.BasicQosAsync(0, MostMessagesAtOnce, false, stopping);
                foreach (var queue in new[] { Queues.PaymentRequests, Queues.LatePayments, Queues.PaymentAnswers })
                    await DeclareAsync(channel, queue, stopping);
                await work(new MessageChannel(channel, logger), lost.Token);
                await lost.CancelAsync();
            }
            catch (Exception exception) when (!stopping.IsCancellationRequested)
            {
                logger.LogWarning("Messages are paused and will be retried: {Reason}", exception.Message);
            }
            await Task.Delay(RetryDelay, stopping);
        }
    }

    private static async Task DeclareAsync(IChannel channel, string queue, CancellationToken cancellation)
    {
        await channel.QueueDeclareAsync(Queues.Refused(queue), durable: true, exclusive: false, autoDelete: false,
            new Dictionary<string, object?> { ["x-queue-type"] = "quorum" }, cancellationToken: cancellation);
        await channel.QueueDeclareAsync(queue, durable: true, exclusive: false, autoDelete: false,
            new Dictionary<string, object?>
            {
                ["x-queue-type"] = "quorum",
                // Lost connections count for this limit, so it would set valid answers aside.
                ["x-delivery-limit"] = -1,
                ["x-dead-letter-exchange"] = "",
                ["x-dead-letter-routing-key"] = Queues.Refused(queue)
            }, cancellationToken: cancellation);
    }
}

public sealed class MessageChannel(IChannel channel, ILogger logger)
{
    private const int MostAttempts = 5;
    private static readonly TimeSpan RetryDelay = TimeSpan.FromSeconds(1);

    public async Task SendAsync<T>(string queue, T message, CancellationToken cancellation) =>
        await channel.BasicPublishAsync("", queue, mandatory: true,
            new BasicProperties { Persistent = true, ContentType = "application/json" },
            JsonSerializer.SerializeToUtf8Bytes(message, MessageJson.Options), cancellation);

    public async Task ReceiveAsync<T>(
        string queue, Func<T, CancellationToken, Task<bool>> accept, CancellationToken cancellation)
    {
        var ended = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var consumer = new AsyncEventingBasicConsumer(channel);
        consumer.ReceivedAsync += (_, delivery) => HandleAsync(queue, delivery, accept, cancellation);
        consumer.UnregisteredAsync += (_, _) =>
        {
            ended.TrySetResult();
            return Task.CompletedTask;
        };
        await channel.BasicConsumeAsync(queue, autoAck: false, consumer, cancellation);
        await ended.Task.WaitAsync(cancellation);
        logger.LogWarning("RabbitMQ ended the subscription to {Queue}. Connecting again.", queue);
    }

    private async Task HandleAsync<T>(
        string queue, BasicDeliverEventArgs delivery, Func<T, CancellationToken, Task<bool>> accept,
        CancellationToken cancellation)
    {
        try
        {
            if (Read<T>(delivery.Body.Span) is { } message && await AcceptAsync(queue, message, accept, cancellation))
            {
                await channel.BasicAckAsync(delivery.DeliveryTag, false, cancellation);
                return;
            }
            logger.LogError("A message from {Queue} was refused and kept for analysis.", queue);
            await channel.BasicRejectAsync(delivery.DeliveryTag, requeue: false, cancellation);
        }
        catch (Exception exception)
        {
            logger.LogDebug(exception, "A message from {Queue} returns to the queue with the connection.", queue);
        }
    }

    private async Task<bool> AcceptAsync<T>(
        string queue, T message, Func<T, CancellationToken, Task<bool>> accept, CancellationToken cancellation)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                return await accept(message, cancellation);
            }
            catch (Exception exception) when (!cancellation.IsCancellationRequested)
            {
                logger.LogError(exception, "Attempt {Attempt} failed for a message from {Queue}.", attempt, queue);
                if (attempt == MostAttempts) return false;
                await Task.Delay(RetryDelay, cancellation);
            }
        }
    }

    private static T? Read<T>(ReadOnlySpan<byte> body)
    {
        try
        {
            return JsonSerializer.Deserialize<T>(body, MessageJson.Options);
        }
        catch (JsonException)
        {
            return default;
        }
    }
}

using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using RabbitMQ.Client;
using RabbitMQ.Client.Events;

namespace SeatRush.Messages;

public sealed class MessageBroker(IConfiguration configuration, ILogger<MessageBroker> logger)
{
    private const ushort MostMessagesAtOnce = 200;
    private const int DeliveryLimit = 5;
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
                    consumerDispatchConcurrency: MostMessagesAtOnce), stopping);
                channel.ChannelShutdownAsync += (_, _) => lost.CancelAsync();
                await channel.BasicQosAsync(0, MostMessagesAtOnce, false, stopping);
                await DeclareAsync(channel, Queues.PaymentRequests, stopping);
                await DeclareAsync(channel, Queues.PaymentAnswers, stopping);
                await work(new MessageChannel(channel, logger), lost.Token);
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
                ["x-delivery-limit"] = DeliveryLimit,
                ["x-dead-letter-exchange"] = "",
                ["x-dead-letter-routing-key"] = Queues.Refused(queue)
            }, cancellationToken: cancellation);
    }
}

public sealed class MessageChannel(IChannel channel, ILogger logger)
{
    private readonly SemaphoreSlim publishing = new(1);

    public async Task SendAsync<T>(string queue, T message, CancellationToken cancellation)
    {
        var body = JsonSerializer.SerializeToUtf8Bytes(message, MessageJson.Options);
        await publishing.WaitAsync(cancellation);
        try
        {
            await channel.BasicPublishAsync("", queue, mandatory: true,
                new BasicProperties { Persistent = true, ContentType = "application/json" }, body, cancellation);
        }
        finally
        {
            publishing.Release();
        }
    }

    public async Task ReceiveAsync<T>(
        string queue, Func<T, CancellationToken, Task<bool>> accept, CancellationToken cancellation)
    {
        var consumer = new AsyncEventingBasicConsumer(channel);
        consumer.ReceivedAsync += (_, delivery) => HandleAsync(queue, delivery, accept, cancellation);
        await channel.BasicConsumeAsync(queue, autoAck: false, consumer, cancellation);
        await Task.Delay(Timeout.Infinite, cancellation);
    }

    private async Task HandleAsync<T>(
        string queue, BasicDeliverEventArgs delivery, Func<T, CancellationToken, Task<bool>> accept,
        CancellationToken cancellation)
    {
        try
        {
            if (Read<T>(delivery.Body.Span) is { } message && await accept(message, cancellation))
            {
                await channel.BasicAckAsync(delivery.DeliveryTag, false, cancellation);
                return;
            }
            logger.LogError("A message from {Queue} was refused and kept for analysis.", queue);
            await channel.BasicRejectAsync(delivery.DeliveryTag, requeue: false, cancellation);
        }
        catch (Exception exception) when (!cancellation.IsCancellationRequested)
        {
            logger.LogError(exception, "A message from {Queue} failed and returns to the queue.", queue);
            // Only reject counts for the delivery limit since RabbitMQ 4.3. With nack it would return forever.
            await channel.BasicRejectAsync(delivery.DeliveryTag, requeue: true, cancellation);
        }
        catch (OperationCanceledException)
        {
            logger.LogDebug("A message from {Queue} returns to the queue because the connection ended.", queue);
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

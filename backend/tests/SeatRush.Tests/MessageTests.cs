using System.Collections.Concurrent;
using System.Net;
using System.Text;
using Dapper;
using Microsoft.Extensions.Hosting;
using RabbitMQ.Client;
using RabbitMQ.Client.Exceptions;
using SeatRush.Messages;
using SeatRush.Sales.Orders;

namespace SeatRush.Tests;

[Collection("Checkout")]
public sealed class MessageTests(ApiFixture fixture)
{
    [Fact]
    public async Task Every_scenario_reaches_its_final_state()
    {
        await using var system = await LiveSystem.StartAsync(fixture, holdTime: "00:00:06");
        var sale = await TestSale.CreateAsync(system, seats: 10);
        var orders = new Dictionary<PaymentScenario, TestOrder>();
        foreach (var scenario in Enum.GetValues<PaymentScenario>())
            orders[scenario] = await sale.StartPaymentAsync(await system.BuyerAsync(), [(int)scenario], scenario);

        await Task.WhenAll(
            orders[PaymentScenario.Approve].WaitForAsync("paid", "approved"),
            orders[PaymentScenario.Repeat].WaitForAsync("paid", "approved"),
            orders[PaymentScenario.Decline].WaitForAsync("reserved", "declined"));
        await sale.PayAsync(orders[PaymentScenario.Decline].Buyer);
        await Task.WhenAll(
            orders[PaymentScenario.Decline].WaitForAsync("paid", "approved"),
            orders[PaymentScenario.Late].WaitForAsync("expired", "refunded"),
            orders[PaymentScenario.Silent].WaitForAsync("expired", "requested"));

        Assert.Equal((0, 3), await sale.AuditAsync());
        await orders[PaymentScenario.Repeat].CancelAsync();
        await orders[PaymentScenario.Repeat].WaitForAsync("cancelled", "refunded");
        Assert.Equal((0, 2), await sale.AuditAsync());
    }

    [Fact]
    public async Task Without_rabbitmq_payments_wait_or_are_withdrawn()
    {
        await using var system = await LiveSystem.StartAsync(fixture);
        var sale = await TestSale.CreateAsync(system, seats: 10);
        await fixture.RabbitAsync("stop_app");
        TestOrder expired, waiting;
        try
        {
            expired = await sale.StartPaymentAsync(await system.BuyerAsync(), [0]);
            await sale.MakeOverdueAsync();
            await expired.WaitForAsync("expired", "not_sent");
            waiting = await sale.StartPaymentAsync(await system.BuyerAsync(), [1]);
            await Task.Delay(TimeSpan.FromSeconds(2));
            Assert.Equal(("paying", "requested"), await waiting.StateAsync());
        }
        finally
        {
            await fixture.RabbitAsync("start_app");
        }

        await waiting.WaitForAsync("paid", "approved");
        Assert.Equal(("expired", "not_sent"), await expired.StateAsync());
        Assert.Equal((0, 1), await sale.AuditAsync());
    }

    [Fact]
    public async Task Without_the_database_answers_wait_in_the_worker()
    {
        await using var system = await LiveSystem.StartAsync(fixture, holdTime: "00:00:04");
        var sale = await TestSale.CreateAsync(system, seats: 10);
        var order = await sale.StartPaymentAsync(await system.BuyerAsync(), [0, 1], PaymentScenario.Late);
        while (await order.CountAsync("outbox") > 0) await Task.Delay(50);

        await system.StopDatabaseAsync();
        await Task.Delay(TimeSpan.FromSeconds(14));
        await system.StartDatabaseAsync();
        while ((await order.Buyer.GetAsync(order.Path)).StatusCode == HttpStatusCode.ServiceUnavailable)
            await Task.Delay(100);

        var final = await order.WaitForAnyAsync(("expired", "refunded"), ("paid", "approved"));
        Assert.Equal((0, final.Order is "paid" ? 2 : 0), await sale.AuditAsync());
        Assert.Equal(0u, await CountRefusedAsync(system));
    }

    [Fact]
    public async Task Broken_messages_are_set_aside_without_stopping_the_others()
    {
        await using var system = await LiveSystem.StartAsync(fixture);
        var sale = await TestSale.CreateAsync(system, seats: 10);
        var first = await sale.StartPaymentAsync(await system.BuyerAsync(), [0]);
        await first.WaitForAsync("paid", "approved");
        string[] broken =
        [
            "", "null", "not json", "{}", """{"paymentId":"x","outcome":"approved"}""",
            $$"""{"paymentId":"{{first.PaymentId}}","outcome":"free"}""",
            $$"""{"paymentId":"{{Guid.NewGuid()}}","outcome":"approved"}"""
        ];
        await using (var connection = await system.ConnectAsync())
        await using (var channel = await connection.CreateChannelAsync())
            foreach (var body in broken)
                await channel.BasicPublishAsync("", Queues.PaymentAnswers, Encoding.UTF8.GetBytes(body));

        var second = await sale.StartPaymentAsync(await system.BuyerAsync(), [1]);
        await second.WaitForAsync("paid", "approved");

        for (var attempt = 0; attempt < 50 && await CountRefusedAsync(system) < broken.Length; attempt++)
            await Task.Delay(100);
        Assert.Equal((uint)broken.Length, await CountRefusedAsync(system));
        Assert.Equal((0, 2), await sale.AuditAsync());
    }

    [Fact]
    public async Task A_message_that_always_fails_is_set_aside_after_a_few_attempts()
    {
        await using var system = await LiveSystem.StartAsync(fixture, programs: false);
        var broker = system.CreateMessageBroker();
        using var stopping = new CancellationTokenSource();
        var attempts = 0;
        var receiving = broker.KeepConnectedAsync(async (channel, connected) =>
        {
            await channel.SendAsync(
                Queues.PaymentAnswers, new PaymentAnswer(Guid.NewGuid(), PaymentOutcome.Approved), connected);
            await channel.ReceiveAsync<PaymentAnswer>(Queues.PaymentAnswers, (_, _) =>
            {
                Interlocked.Increment(ref attempts);
                throw new InvalidOperationException();
            }, connected);
        }, stopping.Token);

        for (var wait = 0; wait < 100 && await CountRefusedAsync(system) == 0; wait++) await Task.Delay(100);

        Assert.Equal(1u, await CountRefusedAsync(system));
        Assert.InRange(attempts, 2, 10);
        await stopping.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => receiving);
    }

    [Fact]
    public async Task Answers_are_received_again_after_the_broker_ends_the_subscription()
    {
        await using var system = await LiveSystem.StartAsync(fixture);
        var sale = await TestSale.CreateAsync(system, seats: 10);
        var first = await sale.StartPaymentAsync(await system.BuyerAsync(), [0]);
        await first.WaitForAsync("paid", "approved");

        await using (var connection = await system.ConnectAsync())
        await using (var channel = await connection.CreateChannelAsync())
        {
            await channel.QueueDeleteAsync(Queues.PaymentAnswers);
            await channel.QueueDeleteAsync(Queues.PaymentRequests);
        }
        await Task.Delay(TimeSpan.FromSeconds(3));

        var second = await sale.StartPaymentAsync(await system.BuyerAsync(), [1]);
        await second.WaitForAsync("paid", "approved");
    }

    [Fact]
    public async Task Messages_held_for_too_long_are_received_again()
    {
        const int all = 200;
        await using var system = await LiveSystem.StartAsync(fixture, programs: false);
        await system.LimitHoldingAsync(TimeSpan.FromSeconds(2));
        await RunUntilAsync(system, async (channel, connected, done) =>
        {
            await Task.WhenAll(Enumerable.Range(0, all).Select(_ => channel.SendAsync(
                Queues.PaymentAnswers, new PaymentAnswer(Guid.NewGuid(), PaymentOutcome.Approved), connected)));
            done.SetResult();
        });
        var received = 0;

        await RunUntilAsync(system, (channel, connected, done) =>
            channel.ReceiveAsync<PaymentAnswer>(Queues.PaymentAnswers, async (_, cancellation) =>
            {
                var count = Interlocked.Increment(ref received);
                if (count <= all) await Task.Delay(Timeout.Infinite, cancellation);
                if (count == 2 * all) done.TrySetResult();
                return true;
            }, connected));

        Assert.Equal(0u, await CountRefusedAsync(system));
    }

    [Fact]
    public async Task Lost_connections_never_set_a_valid_answer_aside()
    {
        await using var system = await LiveSystem.StartAsync(fixture, programs: false);
        var answer = new PaymentAnswer(Guid.NewGuid(), PaymentOutcome.Approved);
        await RunUntilAsync(system, async (channel, connected, done) =>
        {
            await channel.SendAsync(Queues.PaymentAnswers, answer, connected);
            done.SetResult();
        });

        for (var loss = 0; loss < 8; loss++)
            await RunUntilAsync(system, (channel, connected, done) =>
                channel.ReceiveAsync<PaymentAnswer>(Queues.PaymentAnswers, async (received, cancellation) =>
                {
                    Assert.Equal(answer, received);
                    done.TrySetResult();
                    await Task.Delay(Timeout.Infinite, cancellation);
                    return true;
                }, connected));

        Assert.Equal(0u, await CountRefusedAsync(system));
    }

    [Fact]
    public async Task A_database_that_refuses_the_worker_only_delays_the_answers()
    {
        await using var system = await LiveSystem.StartAsync(fixture, programs: false);
        var sale = await TestSale.CreateAsync(system, seats: 10);
        var order = await sale.StartPaymentAsync(await system.BuyerAsync(), [0]);
        await using var owner = await system.Owner.OpenConnectionAsync();
        await owner.ExecuteAsync("REVOKE UPDATE (status) ON payments FROM seatrush_app");
        await system.StartWorkerAsync();
        await system.StartSimulatorAsync();
        while (await order.CountAsync("outbox") > 0) await Task.Delay(50);
        await Task.Delay(TimeSpan.FromSeconds(8));
        Assert.Equal(("paying", "requested"), await order.StateAsync());

        await owner.ExecuteAsync("GRANT UPDATE (status) ON payments TO seatrush_app");

        await order.WaitForAsync("paid", "approved");
        Assert.Equal(0u, await CountRefusedAsync(system));
    }

    [Fact]
    public async Task Hundreds_of_late_payments_never_delay_the_others()
    {
        await using var system = await LiveSystem.StartAsync(fixture);
        await RunUntilAsync(system, async (channel, connected, done) =>
        {
            for (var index = 0; index < 250; index++)
                await channel.SendAsync(Queues.PaymentRequests, new PaymentRequest(
                    Guid.NewGuid(), PaymentAction.Charge, 100, PaymentScenario.Late,
                    DateTime.UtcNow.AddMinutes(5)), connected);
            done.SetResult();
        });
        var sale = await TestSale.CreateAsync(system, seats: 10);

        var order = await sale.StartPaymentAsync(await system.BuyerAsync(), [0]);

        await order.WaitForAsync("paid", "approved");
    }

    [Fact]
    public async Task A_request_leaves_the_database_only_after_the_broker_confirms_it()
    {
        await using var system = await LiveSystem.StartAsync(fixture, programs: false);
        var sale = await TestSale.CreateAsync(system, seats: 10);
        var order = await sale.StartPaymentAsync(await system.BuyerAsync(), [0]);
        var failures = new ConcurrentBag<Exception?>();
        await RunUntilAsync(system, async (channel, connected, done) =>
        {
            await using (var connection = await system.ConnectAsync())
            await using (var other = await connection.CreateChannelAsync())
                await other.QueueDeleteAsync(Queues.PaymentRequests);
            failures.Add(await Record.ExceptionAsync(() => ((ITestSystem)system).Service<PaymentStore>()
                .SendPendingAsync((request, cancellation) =>
                    channel.SendAsync(Queues.PaymentRequests, request, cancellation), connected)));
            done.TrySetResult();
        });

        Assert.NotNull(Assert.Single(failures));
        Assert.Equal(1, await order.CountAsync("outbox"));
    }

    [Fact]
    public async Task The_worker_erases_old_personal_data_by_itself()
    {
        await using var system = await LiveSystem.StartAsync(fixture, programs: false);
        var sale = await TestSale.CreateAsync(system, seats: 10);
        var order = await sale.StartPaymentAsync(await system.BuyerAsync(), [0]);
        await order.AnswerAsync(PaymentOutcome.Approved);
        await sale.StartEventAsync("31 days");

        await system.StartWorkerAsync();

        for (var wait = 0; wait < 100 && await order.CountAsync("tickets") > 0; wait++) await Task.Delay(100);
        Assert.Equal(0, await order.CountAsync("tickets"));
    }

    [Fact]
    public async Task A_locked_order_never_stops_the_erasing_of_the_others()
    {
        const int all = 1_200;
        await using var system = await LiveSystem.StartAsync(fixture, programs: false);
        var sale = await TestSale.CreateAsync(system, seats: 10);
        await sale.StartEventAsync("31 days");
        await using var database = await system.Owner.OpenConnectionAsync();
        await database.ExecuteAsync("""
            INSERT INTO orders (event_id, buyer_hash, status, total_cents, created_at, expires_at)
            SELECT @EventId, sha256(number::text::bytea), 'released', 100, now(), now()
            FROM generate_series(1, @all) AS number
            """, new { sale.EventId, all });
        await using var locking = await database.BeginTransactionAsync();
        await database.ExecuteAsync("SELECT id FROM orders LIMIT 1 FOR UPDATE");

        await system.StartWorkerAsync();

        var erased = 0;
        for (var wait = 0; wait < 150 && erased < all - 1; wait++)
        {
            await Task.Delay(100);
            erased = await database.QuerySingleAsync<int>("SELECT count(erased_at)::int FROM orders");
        }
        Assert.Equal(all - 1, erased);
    }

    [Fact]
    public async Task A_crowd_reaches_final_states_while_programs_restart()
    {
        await using var system = await LiveSystem.StartAsync(fixture, holdTime: "00:00:08");
        var restarting = await system.StartWorkerAsync();
        var simulator = await system.StartSimulatorAsync();
        var sale = await TestSale.CreateAsync(system, seats: 100, startsIn: "1 day");
        var scenarios = new[]
        {
            PaymentScenario.Approve, PaymentScenario.Repeat, PaymentScenario.Late, PaymentScenario.Approve
        };

        var buying = Task.WhenAll(Enumerable.Range(0, 50).Select(async index =>
            await sale.StartPaymentAsync(
                await system.BuyerAsync(), [index * 2, index * 2 + 1], scenarios[index % 4], "senior")));
        await Task.Delay(300);
        await Task.WhenAll(restarting.StopAsync(), simulator.StopAsync());
        await system.StartWorkerAsync();
        var orders = await buying;

        await Task.WhenAll(orders.Select((order, index) => scenarios[index % 4] is PaymentScenario.Late
            ? order.WaitForAsync("expired", "refunded")
            : order.WaitForAsync("paid", "approved")));
        Assert.Equal((0, 2 * orders.Where((_, index) => index % 4 != 2).Count()), await sale.AuditAsync());
        Assert.Equal(0u, await CountRefusedAsync(system));
    }

    private static async Task RunUntilAsync(
        LiveSystem system, Func<MessageChannel, CancellationToken, TaskCompletionSource, Task> work)
    {
        using var stopping = new CancellationTokenSource();
        var done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var running = system.CreateMessageBroker().KeepConnectedAsync(
            (channel, connected) => work(channel, connected, done), stopping.Token);
        var finished = await Task.WhenAny(done.Task, Task.Delay(TimeSpan.FromSeconds(20)));
        await stopping.CancelAsync();
        await Record.ExceptionAsync(() => running);
        Assert.Same(done.Task, finished);
    }

    private static async Task<uint> CountRefusedAsync(LiveSystem system)
    {
        await using var connection = await system.ConnectAsync();
        await using var channel = await connection.CreateChannelAsync();
        try
        {
            return await channel.MessageCountAsync(Queues.Refused(Queues.PaymentAnswers));
        }
        catch (OperationInterruptedException)
        {
            return 0;
        }
    }
}

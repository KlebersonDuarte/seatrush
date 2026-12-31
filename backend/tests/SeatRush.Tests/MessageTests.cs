using System.Net;
using System.Text;
using Microsoft.Extensions.Hosting;
using RabbitMQ.Client;
using RabbitMQ.Client.Exceptions;
using SeatRush.Messages;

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

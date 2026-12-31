using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using SeatRush.Messages;
using SeatRush.Sales.Orders;

namespace SeatRush.Tests;

[Collection("Checkout")]
public sealed class CancellationTests(ApiFixture fixture)
{
    [Fact]
    public async Task A_cancelled_order_is_refunded_once_and_its_seats_return()
    {
        var (sale, order) = await BuyAsync("half", 0, 1);

        var responses = await Task.WhenAll(Enumerable.Range(0, 10).Select(_ => order.CancelAsync()));

        Assert.All(responses, response => Assert.Equal(HttpStatusCode.Accepted, response.StatusCode));
        Assert.Equal(("cancelled", "refunding"), await order.StateAsync());
        Assert.Equal(0, await order.CountAsync("tickets"));
        Assert.Equal((0, 0), await sale.AuditAsync());
        Assert.Equal(AnswerResult.AlreadyApplied, await order.AnswerAsync(PaymentOutcome.Approved));
        Assert.Equal(AnswerResult.Applied, await order.AnswerAsync(PaymentOutcome.Refunded));
        Assert.Equal(("cancelled", "refunded"), await order.StateAsync());
        Assert.Equal(HttpStatusCode.Created, (await sale.ReserveAsync(await fixture.BuyerAsync(), "half", 0, 1)).StatusCode);
    }

    [Fact]
    public async Task An_unpaid_order_cannot_be_cancelled()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var order = await sale.StartPaymentAsync(await fixture.BuyerAsync(), [0]);

        await ProblemAssert.RefusedAsync(
            await order.CancelAsync(), HttpStatusCode.Conflict, "cancellation_unavailable");
    }

    [Fact]
    public async Task Cancellation_closes_after_seven_days()
    {
        var (sale, order) = await BuyAsync("full", 0);
        await order.ChangeAsync("paid_at = now() - interval '9 days'");

        await ProblemAssert.RefusedAsync(
            await order.CancelAsync(), HttpStatusCode.Conflict, "cancellation_unavailable");
        Assert.Equal(("paid", "approved"), await order.StateAsync());
        Assert.Equal((0, 1), await sale.AuditAsync());
    }

    [Fact]
    public async Task Cancellation_closes_when_the_event_starts()
    {
        var (sale, order) = await BuyAsync("full", 0);
        await using (var database = await fixture.Owner.OpenConnectionAsync())
            await database.ExecuteAsync(
                "UPDATE events SET starts_at = now() WHERE id = @EventId", new { sale.EventId });

        await ProblemAssert.RefusedAsync(
            await order.CancelAsync(), HttpStatusCode.Conflict, "cancellation_unavailable");
    }

    [Theory]
    [InlineData("2026-03-01 15:00-03", "2026-06-01 20:00-03", "2026-03-09 00:00-03")]
    [InlineData("2026-03-01 23:59-03", "2026-06-01 20:00-03", "2026-03-09 00:00-03")]
    [InlineData("2026-03-02 00:00-03", "2026-06-01 20:00-03", "2026-03-10 00:00-03")]
    [InlineData("2026-03-01 15:00-03", "2026-03-04 20:00-03", "2026-03-04 20:00-03")]
    public async Task The_deadline_is_the_end_of_the_seventh_day_or_the_start(string paid, string starts, string deadline)
    {
        await using var database = await fixture.Owner.OpenConnectionAsync();
        Assert.True(await database.QuerySingleAsync<bool>("""
            SELECT cancellation_deadline(@paid::timestamptz, @starts::timestamptz) = @deadline::timestamptz
            """, new { paid, starts, deadline }));
    }

    [Fact]
    public async Task Senior_tickets_cost_half_and_leave_the_half_price_reserve_alone()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyers = await fixture.BuyersAsync(4);
        var senior = await sale.ReserveAsync(buyers[0], "senior", 0, 1, 2, 3, 4);
        var seniorTotal = (await senior.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("totalCents").GetInt32();
        Assert.Equal(25_000, seniorTotal);
        Assert.Equal(HttpStatusCode.Created, (await sale.ReserveAsync(buyers[1], "half", 5, 6, 7, 8)).StatusCode);
        Assert.Equal((4, 5), await sale.AuditAsync());

        await ProblemAssert.RefusedAsync(
            await sale.ReserveAsync(buyers[2], "half", 9), HttpStatusCode.Conflict, "half_price_sold_out");
        Assert.Equal(HttpStatusCode.Created, (await sale.ReserveAsync(buyers[2], "senior", 9)).StatusCode);
        Assert.Equal((4, 6), await sale.AuditAsync());
    }

    [Fact]
    public async Task Paid_full_and_senior_tickets_never_use_the_half_price_reserve()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        await PayAsync(sale, "full", 0, 1, 2);
        await PayAsync(sale, "senior", 3, 4, 5);

        foreach (var priceType in new[] { "full", "senior" })
            await ProblemAssert.RefusedAsync(await sale.ReserveAsync(await fixture.BuyerAsync(), priceType, 6),
                HttpStatusCode.Conflict, "full_price_sold_out");

        await PayAsync(sale, "half", 6, 7, 8, 9);
        Assert.Equal((4, 6), await sale.AuditAsync());
    }

    [Fact]
    public async Task Personal_data_is_erased_thirty_days_after_the_event()
    {
        var (recentSale, recent) = await BuyAsync("full", 0);
        var (oldSale, old) = await BuyAsync("full", 0);
        await using var database = await fixture.Owner.OpenConnectionAsync();
        await database.ExecuteAsync("""
            UPDATE events SET sales_open_at = now() - interval '90 days', starts_at = now() - interval '29 days'
            WHERE id = @recent;
            UPDATE events SET sales_open_at = now() - interval '90 days', starts_at = now() - interval '31 days'
            WHERE id = @old
            """, new { recent = recentSale.EventId, old = oldSale.EventId });
        var code = (await old.ReadAsync()).GetProperty("accessCode").GetString()!;
        var orders = ((ITestSystem)fixture).Service<OrderStore>();

        await orders.ErasePersonalDataAsync(default);

        Assert.Equal(0, await orders.ErasePersonalDataAsync(default));
        Assert.Equal(HttpStatusCode.NotFound, (await old.Buyer.GetAsync(old.Path)).StatusCode);
        old.Buyer.DefaultRequestHeaders.Add("Order-Code", code);
        Assert.Equal(HttpStatusCode.NotFound, (await old.Buyer.GetAsync(old.Path)).StatusCode);
        Assert.Equal(0, await old.CountAsync("tickets"));
        Assert.Null(await database.QuerySingleAsync<string?>("SELECT buyer_name FROM orders WHERE id = @Id", old));
        Assert.Equal("Ana Teste", (await recent.ReadAsync()).GetProperty("buyerName").GetString());
        Assert.Equal(1, await recent.CountAsync("tickets"));
    }

    private async Task<(TestSale Sale, TestOrder Order)> BuyAsync(string priceType, params int[] positions)
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        return (sale, await PayAsync(sale, priceType, positions));
    }

    private async Task<TestOrder> PayAsync(TestSale sale, string priceType, params int[] positions)
    {
        var order = await sale.StartPaymentAsync(await fixture.BuyerAsync(), positions, priceType: priceType);
        await order.AnswerAsync(PaymentOutcome.Approved);
        return order;
    }
}

using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using Npgsql;
using SeatRush.Messages;
using SeatRush.Sales.Orders;
using SeatRush.Sales.Reservations;

namespace SeatRush.Tests;

[Collection("Checkout")]
public sealed class PaymentTests(ApiFixture fixture)
{
    [Fact]
    public async Task An_approved_payment_delivers_one_ticket_per_seat()
    {
        var (sale, order) = await StartAsync(0, 1);
        Assert.Equal(("paying", "requested"), await order.StateAsync());

        Assert.Equal(AnswerResult.Applied, await order.AnswerAsync(PaymentOutcome.Approved));

        var paid = await order.ReadAsync();
        var tickets = paid.GetProperty("seats").EnumerateArray()
            .Select(seat => seat.GetProperty("ticketCode").GetGuid()).ToHashSet();
        Assert.Equal(("paid", "approved"), await order.StateAsync());
        Assert.Equal(2, tickets.Count);
        Assert.Equal("Ana Teste", paid.GetProperty("buyerName").GetString());
        Assert.Equal(20_000, paid.GetProperty("totalCents").GetInt32());
        Assert.Equal((0, 2), await sale.AuditAsync());
        await sale.CleanAsync();
        Assert.Equal((0, 2), await sale.AuditAsync());
        var purchases = await order.Buyer.GetFromJsonAsync<JsonElement>("/api/v1/orders");
        Assert.Equal(order.Id, purchases.EnumerateArray().Single().GetProperty("id").GetGuid());
    }

    [Fact]
    public async Task Repeated_clicks_with_the_same_key_charge_once()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();
        await sale.ReserveAsync(buyer, 0);
        var key = Guid.NewGuid();

        var responses = await Task.WhenAll(Enumerable.Range(0, 10).Select(_ => sale.PayAsync(buyer, key: key)));

        Assert.All(responses, response => Assert.Equal(HttpStatusCode.Accepted, response.StatusCode));
        var id = (await responses[0].Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var order = await TestOrder.OpenAsync(fixture, buyer, id);
        Assert.Equal((1, 1), (await order.CountAsync("payments"), await order.CountAsync("outbox")));

        await order.AnswerAsync(PaymentOutcome.Approved);
        var afterwards = await sale.PayAsync(buyer, key: key);
        Assert.Equal("paid", (await afterwards.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("status").GetString());
        Assert.Equal(1, await order.CountAsync("payments"));
    }

    [Fact]
    public async Task Different_keys_at_the_same_time_charge_once()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();
        await sale.ReserveAsync(buyer, 0);

        var responses = await Task.WhenAll(Enumerable.Range(0, 10).Select(_ => sale.PayAsync(buyer)));

        Assert.Single(responses, response => response.StatusCode == HttpStatusCode.Accepted);
        foreach (var refused in responses.Where(response => response.StatusCode != HttpStatusCode.Accepted))
            await ProblemAssert.RefusedAsync(refused, HttpStatusCode.Conflict, "payment_in_progress");
    }

    [Fact]
    public async Task Paid_seats_cannot_be_released_while_the_answer_is_pending()
    {
        var (sale, order) = await StartAsync(0);

        await ProblemAssert.RefusedAsync(
            await order.Buyer.DeleteAsync($"{sale.Path}/reservation"), HttpStatusCode.Conflict, "payment_in_progress");

        await order.AnswerAsync(PaymentOutcome.Declined);
        var released = await order.Buyer.DeleteAsync($"{sale.Path}/reservation");
        Assert.Equal(HttpStatusCode.NoContent, released.StatusCode);
        Assert.Equal((0, 0), await sale.AuditAsync());
    }

    [Fact]
    public async Task Only_the_first_payment_extends_the_time()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();
        await sale.ReserveAsync(buyer, 0);
        await using (var database = await fixture.Owner.OpenConnectionAsync())
            await database.ExecuteAsync("""
                UPDATE orders SET expires_at = now() + interval '20 seconds' WHERE event_id = @EventId
                """, new { sale.EventId });

        await sale.PayAsync(buyer);
        var first = await ReadReservationAsync(sale, buyer);
        Assert.InRange(first.GetProperty("secondsLeft").GetInt32(), 100, 120);

        var order = await TestOrder.OpenAsync(fixture, buyer, first.GetProperty("id").GetGuid());
        await order.AnswerAsync(PaymentOutcome.Declined);
        Assert.Equal(("reserved", "declined"), await order.StateAsync());
        await order.ChangeAsync("expires_at = now() + interval '20 seconds'");
        Assert.Equal(HttpStatusCode.Accepted, (await sale.PayAsync(buyer)).StatusCode);

        var second = await ReadReservationAsync(sale, buyer);
        Assert.InRange(second.GetProperty("secondsLeft").GetInt32(), 1, 20);
        Assert.Equal("paying", second.GetProperty("status").GetString());
    }

    [Fact]
    public async Task Paying_early_never_shortens_the_time()
    {
        var (sale, order) = await StartAsync(0);

        var reservation = await ReadReservationAsync(sale, order.Buyer);

        Assert.InRange(reservation.GetProperty("secondsLeft").GetInt32(), 280, 300);
    }

    [Fact]
    public async Task Nobody_takes_the_seats_during_the_extra_time()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();
        await sale.ReserveAsync(buyer, 0);
        await sale.EndInAsync("2 seconds");
        var order = await PayAsync(sale, buyer);
        await Task.Delay(TimeSpan.FromSeconds(2.2));

        await ProblemAssert.RefusedAsync(
            await sale.ReserveAsync(await fixture.BuyerAsync(), 0), HttpStatusCode.Conflict, "seats_taken");
        await order.AnswerAsync(PaymentOutcome.Approved);
        Assert.Equal(("paid", "approved"), await order.StateAsync());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_payment_accepted_at_the_last_second_keeps_its_extra_time(bool secondTab)
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();
        await sale.ReserveAsync(buyer, 0);
        await sale.EndInAsync("2 seconds");
        await using var blocker = await fixture.Owner.OpenConnectionAsync();
        await using var blocking = await blocker.BeginTransactionAsync();
        await blocker.ExecuteAsync(
            "SELECT 1 FROM seat_allocations WHERE event_id = @EventId FOR UPDATE", new { sale.EventId });
        var paying = sale.PayAsync(buyer);
        await fixture.WaitForBlockedAsync(blocker);
        await Task.Delay(TimeSpan.FromSeconds(2.2));

        var expiring = secondTab ? sale.ReserveAsync(buyer, 1) : sale.CleanAsync();
        await Task.Delay(TimeSpan.FromMilliseconds(500));
        await blocking.RollbackAsync();
        var response = await paying;
        await expiring;

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        var id = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var order = await TestOrder.OpenAsync(fixture, buyer, id);
        Assert.Equal(("paying", "requested"), await order.StateAsync());
        Assert.Equal((0, 1), await sale.AuditAsync());
    }

    [Fact]
    public async Task A_reservation_cannot_be_paid_after_the_event_starts()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();
        await sale.ReserveAsync(buyer, 0);
        await sale.StartEventAsync();

        await ProblemAssert.RefusedAsync(await sale.PayAsync(buyer), HttpStatusCode.Conflict, "sale_closed");
    }

    [Theory]
    [InlineData(false, "paid", "approved")]
    [InlineData(true, "expired", "refunding")]
    public async Task An_approval_after_the_event_starts_delivers_only_within_the_time(
        bool overdue, string status, string payment)
    {
        var (sale, order) = await StartAsync(0);
        await sale.StartEventAsync();
        if (overdue) await sale.MakeOverdueAsync();

        await order.AnswerAsync(PaymentOutcome.Approved);

        Assert.Equal((status, payment), await order.StateAsync());
        await sale.AuditAsync();
    }

    [Fact]
    public async Task An_overdue_reservation_cannot_be_paid()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();
        await ProblemAssert.RefusedAsync(await sale.PayAsync(buyer), HttpStatusCode.NotFound, "not_found");
        await sale.ReserveAsync(buyer, 0);
        await sale.MakeOverdueAsync();

        await ProblemAssert.RefusedAsync(await sale.PayAsync(buyer), HttpStatusCode.Conflict, "reservation_expired");
    }

    [Theory]
    [InlineData(PaymentOutcome.Approved, PaymentOutcome.Approved, "paid", "approved")]
    [InlineData(PaymentOutcome.Approved, PaymentOutcome.Declined, "paid", "approved")]
    [InlineData(PaymentOutcome.Approved, PaymentOutcome.Refunded, "paid", "approved")]
    [InlineData(PaymentOutcome.Declined, PaymentOutcome.Declined, "reserved", "declined")]
    public async Task A_second_answer_changes_nothing(
        PaymentOutcome first, PaymentOutcome second, string status, string payment)
    {
        var (sale, order) = await StartAsync(0, 1);
        await order.AnswerAsync(first);

        Assert.Equal(AnswerResult.AlreadyApplied, await order.AnswerAsync(second));

        Assert.Equal((status, payment), await order.StateAsync());
        Assert.Equal((0, 2), await sale.AuditAsync());
    }

    [Fact]
    public async Task An_approval_after_a_decline_is_refunded_without_touching_the_next_payment()
    {
        var (sale, first) = await StartAsync(0, 1);
        await first.AnswerAsync(PaymentOutcome.Declined);
        var second = await PayAsync(sale, first.Buyer);

        Assert.Equal(AnswerResult.Applied, await first.AnswerAsync(PaymentOutcome.Approved));
        Assert.Equal(AnswerResult.AlreadyApplied, await first.AnswerAsync(PaymentOutcome.Approved));

        Assert.Equal(("paying", "requested"), await second.StateAsync());
        Assert.Contains(
            await SendEverythingAsync(),
            request => (request.PaymentId, request.Action) == (first.PaymentId, PaymentAction.Refund));
        await second.AnswerAsync(PaymentOutcome.Approved);
        Assert.Equal(("paid", "approved"), await second.StateAsync());
        Assert.Equal((0, 2), await sale.AuditAsync());
    }

    [Fact]
    public async Task A_declined_request_is_never_sent_again_and_stays_declined()
    {
        var (sale, order) = await StartAsync(0);

        await order.AnswerAsync(PaymentOutcome.Declined);

        Assert.Equal(0, await order.CountAsync("outbox"));
        await sale.MakeOverdueAsync();
        await sale.CleanAsync();
        Assert.Equal(("expired", "declined"), await order.StateAsync());
    }

    [Fact]
    public async Task A_decline_after_expiring_leaves_the_next_reservation_alone()
    {
        var (sale, order) = await StartAsync(0);
        await SendEverythingAsync();
        await sale.MakeOverdueAsync();
        await sale.CleanAsync();
        await sale.ReserveAsync(order.Buyer, 1);

        Assert.Equal(AnswerResult.Applied, await order.AnswerAsync(PaymentOutcome.Declined));

        Assert.Equal(("expired", "declined"), await order.StateAsync());
        Assert.Equal("reserved", (await ReadReservationAsync(sale, order.Buyer)).GetProperty("status").GetString());
        Assert.Equal((0, 1), await sale.AuditAsync());
    }

    [Fact]
    public async Task An_approval_before_the_cleaning_still_delivers_the_tickets()
    {
        var (sale, order) = await StartAsync(0, 1);
        await sale.MakeOverdueAsync();

        await order.AnswerAsync(PaymentOutcome.Approved);
        await sale.CleanAsync();

        Assert.Equal(("paid", "approved"), await order.StateAsync());
        Assert.Equal((0, 2), await sale.AuditAsync());
    }

    [Fact]
    public async Task Releasing_an_order_that_was_just_paid_is_refused()
    {
        var (sale, order) = await StartAsync(0);
        await using var blocker = await fixture.Owner.OpenConnectionAsync();
        await using var approving = await blocker.BeginTransactionAsync();
        await blocker.ExecuteAsync("UPDATE orders SET status = 'paid', paid_at = now() WHERE id = @Id", order);
        var releasing = order.Buyer.DeleteAsync($"{sale.Path}/reservation");
        await fixture.WaitForBlockedAsync(blocker);

        await approving.CommitAsync();

        await ProblemAssert.RefusedAsync(await releasing, HttpStatusCode.Conflict, "payment_in_progress");
    }

    [Fact]
    public async Task An_answer_about_an_unknown_payment_is_refused() =>
        Assert.Equal(AnswerResult.UnknownPayment,
            await fixture.Payments.ApplyAsync(new(Guid.NewGuid(), PaymentOutcome.Approved), default));

    [Fact]
    public async Task An_approval_after_the_seats_were_released_is_refunded_once()
    {
        var (sale, order) = await StartAsync(0, 1);
        await SendEverythingAsync();
        await sale.MakeOverdueAsync();
        await sale.CleanAsync();
        Assert.Equal(("expired", "requested"), await order.StateAsync());

        await order.AnswerAsync(PaymentOutcome.Approved);
        await order.AnswerAsync(PaymentOutcome.Approved);

        Assert.Equal(("expired", "refunding"), await order.StateAsync());
        Assert.Equal((0, 1), (await order.CountAsync("tickets"), await order.CountAsync("outbox")));
        await order.AnswerAsync(PaymentOutcome.Refunded);
        Assert.Equal(("expired", "refunded"), await order.StateAsync());
        Assert.Equal((0, 0), await sale.AuditAsync());
    }

    [Fact]
    public async Task An_unsent_request_is_withdrawn_when_the_order_expires()
    {
        var (sale, order) = await StartAsync(0);
        await sale.MakeOverdueAsync();
        await sale.CleanAsync();

        Assert.Equal(("expired", "not_sent"), await order.StateAsync());
        Assert.Equal(0, await order.CountAsync("outbox"));

        await order.AnswerAsync(PaymentOutcome.Approved);
        Assert.Equal(("expired", "refunding"), await order.StateAsync());
    }

    [Fact]
    public async Task Losing_one_seat_refunds_the_whole_order()
    {
        var (sale, order) = await StartAsync(0, 1, 2);
        await sale.MakeOverdueAsync();
        Assert.Equal(HttpStatusCode.Created, (await sale.ReserveAsync(await fixture.BuyerAsync(), 1)).StatusCode);

        await order.AnswerAsync(PaymentOutcome.Approved);

        Assert.Equal(("expired", "refunding"), await order.StateAsync());
        Assert.Equal((0, 1), await sale.AuditAsync());
    }

    [Fact]
    public async Task Approval_and_expiration_together_never_leave_half_an_order()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 60, startsIn: "1 day");
        var buyers = await fixture.BuyersAsync(20);
        var orders = await Task.WhenAll(buyers.Select((buyer, index) =>
            sale.StartPaymentAsync(buyer, [index * 3, index * 3 + 1, index * 3 + 2])));
        await sale.MakeOverdueAsync();
        var store = fixture.Api.Services.GetService(typeof(ReservationStore)) as ReservationStore;

        await Task.WhenAll(orders.SelectMany(order => new[]
        {
            Task.Run(() => order.AnswerAsync(PaymentOutcome.Approved)),
            Task.Run(() => store!.ExpireAsync(order.Id, default)),
            Task.Run(() => order.AnswerAsync(PaymentOutcome.Approved))
        }));

        var states = await Task.WhenAll(orders.Select(order => order.StateAsync()));
        Assert.All(states, state => Assert.Contains(state, new[] { ("paid", "approved"), ("expired", "refunding") }));
        Assert.Equal((0, 3 * states.Count(state => state.Order == "paid")), await sale.AuditAsync());
    }

    [Fact]
    public async Task A_request_that_was_not_recorded_as_sent_goes_again()
    {
        var (_, order) = await StartAsync(0);
        await Assert.ThrowsAsync<IOException>(() =>
            fixture.Payments.SendPendingAsync((_, _) => throw new IOException(), default));
        Assert.Equal(1, await order.CountAsync("outbox"));

        var sent = await SendEverythingAsync();

        var request = Assert.Single(sent, request => request.PaymentId == order.PaymentId);
        Assert.Equal((PaymentAction.Charge, 10_000), (request.Action, request.AmountCents));
        Assert.Equal(0, await order.CountAsync("outbox"));
    }

    [Fact]
    public async Task A_slow_broker_never_loses_the_progress_already_made()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 60, startsIn: "1 day");
        var buyers = await fixture.BuyersAsync(60);
        await Task.WhenAll(buyers.Select((buyer, index) => sale.StartPaymentAsync(buyer, [index])));
        var confirmed = new List<(Guid, PaymentAction)>();

        for (var round = 0; round < 3; round++)
        {
            var left = 10;
            using var limit = new CancellationTokenSource(TimeSpan.FromMilliseconds(500));
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
                fixture.Payments.SendPendingAsync((request, cancellation) =>
                {
                    if (left-- <= 0) return Task.Delay(Timeout.Infinite, cancellation);
                    confirmed.Add((request.PaymentId, request.Action));
                    return Task.CompletedTask;
                }, limit.Token));
        }

        Assert.Equal(30, confirmed.Distinct().Count());
        await SendEverythingAsync();
    }

    [Fact]
    public async Task Two_workers_never_send_the_same_request()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 60, startsIn: "1 day");
        var buyers = await fixture.BuyersAsync(60);
        await Task.WhenAll(buyers.Select((buyer, index) => sale.StartPaymentAsync(buyer, [index])));

        var sent = await Task.WhenAll(SendEverythingAsync(), SendEverythingAsync(), SendEverythingAsync());

        var requests = sent.SelectMany(batch => batch).Select(request => (request.PaymentId, request.Action)).ToList();
        Assert.Equal(requests.Count, requests.Distinct().Count());
        Assert.True(requests.Count >= 60);
    }

    [Fact]
    public async Task An_order_opens_only_for_its_buyer_or_with_its_code()
    {
        var (_, order) = await StartAsync(0);
        await order.AnswerAsync(PaymentOutcome.Approved);
        var code = (await order.ReadAsync()).GetProperty("accessCode").GetString()!;

        var stranger = await fixture.BuyerAsync();
        await ProblemAssert.RefusedAsync(await stranger.GetAsync(order.Path), HttpStatusCode.NotFound, "not_found");
        await ProblemAssert.RefusedAsync(
            await stranger.PostAsync($"{order.Path}/cancellation", null), HttpStatusCode.NotFound, "not_found");
        await ProblemAssert.RefusedAsync(
            await fixture.Visitor().GetAsync(order.Path), HttpStatusCode.NotFound, "not_found");
        Assert.Empty((await stranger.GetFromJsonAsync<JsonElement>("/api/v1/orders")).EnumerateArray());

        var visitor = fixture.Visitor();
        visitor.DefaultRequestHeaders.Add("Order-Code", Guid.NewGuid().ToString());
        await ProblemAssert.RefusedAsync(await visitor.GetAsync(order.Path), HttpStatusCode.NotFound, "not_found");
        await ProblemAssert.RefusedAsync(
            await visitor.PostAsync($"{order.Path}/cancellation", null), HttpStatusCode.NotFound, "not_found");
        Assert.Equal(("paid", "approved"), await order.StateAsync());

        visitor.DefaultRequestHeaders.Remove("Order-Code");
        visitor.DefaultRequestHeaders.Add("Order-Code", code);
        Assert.Equal(HttpStatusCode.OK, (await visitor.GetAsync(order.Path)).StatusCode);
        Assert.Equal(
            HttpStatusCode.Accepted, (await visitor.PostAsync($"{order.Path}/cancellation", null)).StatusCode);
        Assert.Equal(("cancelled", "refunding"), await order.StateAsync());
    }

    public static TheoryData<string?, string> InvalidPayments => new()
    {
        { null, """{ "buyerName": "Ana" }""" },
        { "not-a-uuid", """{ "buyerName": "Ana" }""" },
        { Guid.NewGuid().ToString(), "{}" },
        { Guid.NewGuid().ToString(), """{ "buyerName": null }""" },
        { Guid.NewGuid().ToString(), """{ "buyerName": "   " }""" },
        { Guid.NewGuid().ToString(), """{ "buyerName": "Ana\u0000" }""" },
        { Guid.NewGuid().ToString(), """{ "buyerName": "Ana\nSilva" }""" },
        { Guid.NewGuid().ToString(), $$"""{ "buyerName": "{{new string('a', 101)}}" }""" },
        { Guid.NewGuid().ToString(), """{ "buyerName": "Ana", "scenario": "free" }""" },
        { Guid.NewGuid().ToString(), """{ "buyerName": "Ana", "scenario": 0 }""" },
        { Guid.NewGuid().ToString(), """{ "buyerName": "Ana", "scenario": "late,silent" }""" },
        { Guid.NewGuid().ToString(), """{ "buyerName": "Ana", "scenario": "approve, decline" }""" }
    };

    [Theory]
    [MemberData(nameof(InvalidPayments))]
    public async Task An_invalid_payment_is_refused(string? key, string body)
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 1);
        var buyer = await fixture.BuyerAsync();
        await sale.ReserveAsync(buyer, 0);

        var response = await sale.SendPaymentAsync(buyer, key, JsonSerializer.Deserialize<JsonElement>(body));

        await ProblemAssert.RefusedAsync(response, HttpStatusCode.BadRequest, "invalid_request");
    }

    [Fact]
    public async Task Paying_and_listing_require_a_session()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 1);
        var visitor = fixture.Visitor();

        await ProblemAssert.RefusedAsync(
            await sale.PayAsync(visitor), HttpStatusCode.Unauthorized, "buyer_session_required");
        await ProblemAssert.RefusedAsync(
            await visitor.GetAsync("/api/v1/orders"), HttpStatusCode.Unauthorized, "buyer_session_required");
    }

    private async Task<(TestSale Sale, TestOrder Order)> StartAsync(params int[] positions)
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        return (sale, await sale.StartPaymentAsync(await fixture.BuyerAsync(), positions));
    }

    private async Task<List<PaymentRequest>> SendEverythingAsync()
    {
        var sent = new List<PaymentRequest>();
        while (await fixture.Payments.SendPendingAsync((request, _) =>
        {
            sent.Add(request);
            return Task.CompletedTask;
        }, default) > 0) ;
        return sent;
    }

    private async Task<TestOrder> PayAsync(TestSale sale, HttpClient buyer)
    {
        var response = await sale.PayAsync(buyer);
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        var order = await response.Content.ReadFromJsonAsync<JsonElement>();
        return await TestOrder.OpenAsync(fixture, buyer, order.GetProperty("id").GetGuid());
    }

    private static async Task<JsonElement> ReadReservationAsync(TestSale sale, HttpClient buyer) =>
        await buyer.GetFromJsonAsync<JsonElement>($"{sale.Path}/reservation");
}

using Dapper;
using Microsoft.Extensions.Options;
using Npgsql;
using SeatRush.Messages;
using SeatRush.Sales.Reservations;

namespace SeatRush.Sales.Orders;

public sealed class PaymentStore(NpgsqlDataSource database, IOptions<ReservationOptions> options)
{
    private const int BatchSize = 50;

    public async Task<PayResult> StartAsync(
        Guid eventId, Buyer buyer, Guid idempotencyKey, string buyerName, PaymentScenario scenario,
        CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        await using var transaction = await connection.BeginTransactionAsync(cancellation);
        var order = await connection.QuerySingleOrDefaultAsync<OpenOrder>(new CommandDefinition("""
            SELECT o.id AS Id, o.status AS Status, e.starts_at <= statement_timestamp() AS EventStarted
            FROM orders o JOIN events e ON e.id = o.event_id
            WHERE o.event_id = @eventId AND o.buyer_hash = @Hash AND o.status IN ('reserved', 'paying')
            FOR UPDATE OF o
            """, new { eventId, buyer.Hash }, cancellationToken: cancellation));

        var previous = await connection.QueryFirstOrDefaultAsync<Guid?>(new CommandDefinition("""
            SELECT o.id FROM payments p JOIN orders o ON o.id = p.order_id
            WHERE o.event_id = @eventId AND o.buyer_hash = @Hash AND p.idempotency_key = @idempotencyKey
            """, new { eventId, buyer.Hash, idempotencyKey }, cancellationToken: cancellation));
        if (previous is not null) return new PayResult.Repeated(previous.Value);
        if (order is null) return new PayResult.NoReservation();
        if (order.Status is OrderStatus.Paying) return new PayResult.InProgress();
        if (order.EventStarted) return new PayResult.SaleClosed();

        var expiresAt = await connection.QuerySingleOrDefaultAsync<DateTime?>(new CommandDefinition("""
            UPDATE orders
            SET status = 'paying', buyer_name = @buyerName,
                expires_at = CASE WHEN EXISTS (SELECT FROM payments WHERE order_id = @Id) THEN expires_at
                                  ELSE greatest(expires_at, statement_timestamp() + @PaymentTime) END
            WHERE id = @Id AND expires_at > statement_timestamp()
            RETURNING expires_at
            """, new { order.Id, buyerName, options.Value.PaymentTime }, cancellationToken: cancellation));
        if (expiresAt is null || !await OrderEnding.LockSeatsAsync(connection, order.Id, cancellation))
            return new PayResult.ReservationExpired();

        await connection.ExecuteAsync(new CommandDefinition("""
            UPDATE seat_allocations SET expires_at = @expiresAt WHERE order_id = @Id;
            WITH payment AS (
                INSERT INTO payments (order_id, idempotency_key, amount_cents, scenario, status)
                SELECT id, @idempotencyKey, total_cents, @scenario, 'requested' FROM orders WHERE id = @Id
                RETURNING id
            )
            INSERT INTO outbox (payment_id, action) SELECT id, 'charge' FROM payment
            """, new { order.Id, expiresAt, idempotencyKey, scenario = scenario.ToString().ToLowerInvariant() },
            cancellationToken: cancellation));
        await transaction.CommitAsync(CancellationToken.None);
        return new PayResult.Started(order.Id);
    }

    public async Task<int> SendPendingAsync(
        Func<PaymentRequest, CancellationToken, Task> send, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        await using var transaction = await connection.BeginTransactionAsync(cancellation);
        var pending = (await connection.QueryAsync<PendingRequest>(new CommandDefinition("""
            SELECT m.id AS Id, p.id AS PaymentId, m.action AS Action, p.amount_cents AS AmountCents,
                   p.scenario AS Scenario, o.expires_at AS SeatsHeldUntil
            FROM outbox m
            JOIN payments p ON p.id = m.payment_id
            JOIN orders o ON o.id = p.order_id
            ORDER BY m.id
            LIMIT @BatchSize
            FOR UPDATE OF m SKIP LOCKED
            """, new { BatchSize }, cancellationToken: cancellation))).AsList();
        if (pending.Count == 0) return 0;

        var sending = pending.Select(SendAsync).ToList();
        try
        {
            await Task.WhenAll(sending);
        }
        finally
        {
            var ids = pending.Where((_, index) => sending[index].IsCompletedSuccessfully)
                .Select(request => request.Id).ToArray();
            await connection.ExecuteAsync("DELETE FROM outbox WHERE id = ANY(@ids)", new { ids });
            await transaction.CommitAsync(CancellationToken.None);
        }
        return pending.Count;

        async Task SendAsync(PendingRequest request) =>
            await send(new(request.PaymentId, request.Action, request.AmountCents, request.Scenario,
                request.SeatsHeldUntil), cancellation);
    }

    public async Task<AnswerResult> ApplyAsync(PaymentAnswer answer, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        await using var transaction = await connection.BeginTransactionAsync(cancellation);
        var order = await connection.QuerySingleOrDefaultAsync<AnsweredOrder>(new CommandDefinition("""
            SELECT o.id AS Id, o.status AS Status,
                   e.starts_at > statement_timestamp() OR o.expires_at > statement_timestamp() AS InTime
            FROM orders o JOIN events e ON e.id = o.event_id
            WHERE o.id = (SELECT order_id FROM payments WHERE id = @PaymentId)
            FOR UPDATE OF o
            """, answer, cancellationToken: cancellation));
        if (order is null) return AnswerResult.UnknownPayment;

        var status = await connection.QuerySingleAsync<string>(new CommandDefinition("""
            SELECT status FROM payments WHERE id = @PaymentId
            """, answer, cancellationToken: cancellation));
        switch (answer.Outcome, status)
        {
            case (PaymentOutcome.Approved, "requested" or "not_sent"):
                await ApproveAsync(connection, order, answer.PaymentId, cancellation);
                break;
            case (PaymentOutcome.Approved, "declined"):
                await RefundAsync(connection, answer.PaymentId, cancellation);
                break;
            case (PaymentOutcome.Declined, "requested"):
                await ChangeAsync(connection, answer.PaymentId, "declined", cancellation);
                await connection.ExecuteAsync(new CommandDefinition("""
                    DELETE FROM outbox WHERE payment_id = @PaymentId AND action = 'charge';
                    UPDATE orders SET status = 'reserved' WHERE id = @Id AND status = 'paying'
                    """, new { answer.PaymentId, order.Id }, cancellationToken: cancellation));
                break;
            case (PaymentOutcome.Refunded, "refunding"):
                await ChangeAsync(connection, answer.PaymentId, "refunded", cancellation);
                break;
            default:
                return AnswerResult.AlreadyApplied;
        }
        await transaction.CommitAsync(CancellationToken.None);
        return AnswerResult.Applied;
    }

    internal static Task RefundAsync(NpgsqlConnection connection, Guid paymentId, CancellationToken cancellation) =>
        connection.ExecuteAsync(new CommandDefinition("""
            UPDATE payments SET status = 'refunding' WHERE id = @paymentId;
            INSERT INTO outbox (payment_id, action) VALUES (@paymentId, 'refund')
            """, new { paymentId }, cancellationToken: cancellation));

    private static async Task ApproveAsync(
        NpgsqlConnection connection, AnsweredOrder order, Guid paymentId, CancellationToken cancellation)
    {
        var waiting = order.Status is OrderStatus.Paying;
        if (waiting && order.InTime && await OrderEnding.LockSeatsAsync(connection, order.Id, cancellation))
        {
            await ChangeAsync(connection, paymentId, "approved", cancellation);
            await connection.ExecuteAsync(new CommandDefinition("""
                UPDATE orders SET status = 'paid', paid_at = statement_timestamp() WHERE id = @Id;
                UPDATE seat_allocations SET status = 'sold' WHERE order_id = @Id;
                INSERT INTO tickets (event_id, seat_id, order_id)
                SELECT event_id, seat_id, order_id FROM seat_allocations WHERE order_id = @Id
                """, order, cancellationToken: cancellation));
            return;
        }

        await RefundAsync(connection, paymentId, cancellation);
        if (waiting) await OrderEnding.EndAsync(connection, order.Id, "expired", cancellation);
    }

    private static Task ChangeAsync(
        NpgsqlConnection connection, Guid paymentId, string status, CancellationToken cancellation) =>
        connection.ExecuteAsync(new CommandDefinition("""
            UPDATE payments SET status = @status WHERE id = @paymentId
            """, new { paymentId, status }, cancellationToken: cancellation));

    private sealed record OpenOrder(Guid Id, OrderStatus Status, bool EventStarted);

    private sealed record AnsweredOrder(Guid Id, OrderStatus Status, bool InTime);

    private sealed record PendingRequest(
        Guid Id, Guid PaymentId, PaymentAction Action, int AmountCents, PaymentScenario Scenario,
        DateTime SeatsHeldUntil);
}

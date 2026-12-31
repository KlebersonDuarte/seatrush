using Dapper;
using Npgsql;

namespace SeatRush.Sales.Orders;

internal static class OrderEnding
{
    public static async Task<bool> ReleaseAsync(
        NpgsqlConnection connection, Guid orderId, CancellationToken cancellation)
    {
        await using var transaction = await connection.BeginTransactionAsync(cancellation);
        var status = await connection.QuerySingleAsync<string>(new CommandDefinition("""
            SELECT status FROM orders WHERE id = @orderId FOR UPDATE
            """, new { orderId }, cancellationToken: cancellation));
        if (status is "paying" or "paid") return false;
        if (status is "reserved") await EndAsync(connection, orderId, "released", cancellation);
        await transaction.CommitAsync(CancellationToken.None);
        return true;
    }

    public static async Task ExpireAsync(NpgsqlConnection connection, Guid orderId, CancellationToken cancellation)
    {
        await using var transaction = await connection.BeginTransactionAsync(cancellation);
        var overdue = await connection.ExecuteScalarAsync<bool>(new CommandDefinition("""
            SELECT status IN ('reserved', 'paying') AND expires_at <= statement_timestamp()
            FROM orders WHERE id = @orderId FOR UPDATE
            """, new { orderId }, cancellationToken: cancellation));
        if (!overdue) return;

        // The worker may hold the message while RabbitMQ is slow, so it is waited for before any seat is locked.
        await connection.ExecuteAsync(new CommandDefinition("""
            WITH withdrawn AS (
                DELETE FROM outbox USING payments
                WHERE payments.id = outbox.payment_id AND payments.order_id = @orderId AND outbox.action = 'charge'
                RETURNING outbox.payment_id
            )
            UPDATE payments SET status = 'not_sent' WHERE id IN (SELECT payment_id FROM withdrawn)
            """, new { orderId }, cancellationToken: cancellation));
        await EndAsync(connection, orderId, "expired", cancellation);
        await transaction.CommitAsync(CancellationToken.None);
    }

    public static async Task EndAsync(
        NpgsqlConnection connection, Guid orderId, string status, CancellationToken cancellation)
    {
        await connection.ExecuteAsync(new CommandDefinition("""
            UPDATE orders SET status = @status WHERE id = @orderId
            """, new { orderId, status }, cancellationToken: cancellation));
        await LockSeatsAsync(connection, orderId, cancellation);
        await connection.ExecuteAsync(new CommandDefinition("""
            WITH returned AS (
                DELETE FROM seat_allocations WHERE order_id = @orderId RETURNING price_type
            )
            UPDATE event_counters
            SET half_taken = half_taken - (SELECT count(*) FROM returned WHERE price_type = 'half'),
                general_taken = general_taken - (SELECT count(*) FROM returned WHERE price_type <> 'half')
            WHERE event_id = (SELECT event_id FROM orders WHERE id = @orderId)
            """, new { orderId }, cancellationToken: cancellation));
    }

    public static async Task<bool> LockSeatsAsync(
        NpgsqlConnection connection, Guid orderId, CancellationToken cancellation)
    {
        var held = await connection.QueryAsync<Guid>(new CommandDefinition("""
            SELECT seat_id FROM seat_allocations WHERE order_id = @orderId ORDER BY seat_id FOR UPDATE
            """, new { orderId }, cancellationToken: cancellation));
        var chosen = await connection.ExecuteScalarAsync<int>(new CommandDefinition("""
            SELECT count(*)::int FROM order_seats WHERE order_id = @orderId
            """, new { orderId }, cancellationToken: cancellation));
        return held.Count() == chosen;
    }
}

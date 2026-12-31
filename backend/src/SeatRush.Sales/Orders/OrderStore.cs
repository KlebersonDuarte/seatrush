using Dapper;
using Npgsql;
using SeatRush.Sales.Reservations;

namespace SeatRush.Sales.Orders;

public sealed class OrderStore(NpgsqlDataSource database)
{
    private const int ErasingBatchSize = 500;

    public async Task<IEnumerable<OrderSummary>> ListAsync(Buyer buyer, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        return await connection.QueryAsync<OrderSummary>(new CommandDefinition("""
            SELECT o.id AS Id, e.id AS EventId, e.name AS EventName, e.artwork AS Artwork, e.starts_at AS StartsAt, o.status AS Status,
                   o.total_cents AS TotalCents,
                   (SELECT count(*) FROM order_seats WHERE order_id = o.id)::int AS Seats
            FROM orders o JOIN events e ON e.id = o.event_id
            WHERE o.buyer_hash = @Hash AND EXISTS (SELECT FROM payments WHERE order_id = o.id)
            ORDER BY o.created_at DESC
            """, buyer, cancellationToken: cancellation));
    }

    public async Task<OrderDetails?> FindAsync(Guid orderId, OrderAccess access, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        var order = await connection.QuerySingleOrDefaultAsync<OrderDetails>(new CommandDefinition("""
            SELECT o.id AS Id, e.id AS EventId, e.name AS EventName, e.artwork AS Artwork, r.name AS Room, r.city AS City,
                   e.starts_at AS StartsAt, o.status AS Status, o.buyer_name AS BuyerName,
                   o.total_cents AS TotalCents, o.expires_at AS ExpiresAt,
                   greatest(0, ceil(extract(epoch FROM o.expires_at - statement_timestamp())))::int AS SecondsLeft,
                   o.paid_at AS PaidAt,
                   CASE WHEN o.status = 'paid' THEN cancellation_deadline(o.paid_at, e.starts_at) END AS CancelUntil,
                   o.access_code AS AccessCode,
                   (SELECT replace(status, '_', '') FROM payments WHERE order_id = o.id ORDER BY id DESC LIMIT 1)
                       AS PaymentStatus
            FROM orders o
            JOIN events e ON e.id = o.event_id
            JOIN rooms r ON r.id = e.room_id
            WHERE o.id = @orderId AND (o.buyer_hash = @hash OR o.access_code = @Code)
            """, new { orderId, hash = access.Buyer?.Hash, access.Code }, cancellationToken: cancellation));
        if (order is null) return null;

        var seats = await connection.QueryAsync<OrderSeat>(new CommandDefinition("""
            SELECT s.id AS SeatId, s.area AS Area, s.row_label AS Row, s.number AS Number,
                   c.price_type AS PriceType, c.price_cents AS PriceCents, t.code AS TicketCode
            FROM order_seats c
            JOIN seats s ON s.id = c.seat_id
            LEFT JOIN tickets t ON t.order_id = c.order_id AND t.seat_id = c.seat_id
            WHERE c.order_id = @orderId
            ORDER BY s.area, length(s.row_label), s.row_label, s.number
            """, new { orderId }, cancellationToken: cancellation));
        return order with { Seats = seats.AsList() };
    }

    public async Task<CancelResult> CancelAsync(Guid orderId, OrderAccess access, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        await using var transaction = await connection.BeginTransactionAsync(cancellation);
        var status = await connection.QuerySingleOrDefaultAsync<string>(new CommandDefinition("""
            SELECT status FROM orders
            WHERE id = @orderId AND (buyer_hash = @hash OR access_code = @Code)
            FOR UPDATE
            """, new { orderId, hash = access.Buyer?.Hash, access.Code }, cancellationToken: cancellation));
        if (status is null) return CancelResult.UnknownOrder;
        if (status is "cancelled") return CancelResult.Cancelled;

        var paymentId = await connection.QuerySingleOrDefaultAsync<Guid?>(new CommandDefinition("""
            SELECT p.id
            FROM orders o
            JOIN events e ON e.id = o.event_id
            JOIN payments p ON p.order_id = o.id AND p.status = 'approved'
            WHERE o.id = @orderId AND o.status = 'paid'
              AND statement_timestamp() < cancellation_deadline(o.paid_at, e.starts_at)
            """, new { orderId }, cancellationToken: cancellation));
        if (paymentId is null) return CancelResult.Unavailable;

        await PaymentStore.RefundAsync(connection, paymentId.Value, cancellation);
        await connection.ExecuteAsync(new CommandDefinition("""
            DELETE FROM tickets WHERE order_id = @orderId
            """, new { orderId }, cancellationToken: cancellation));
        await OrderEnding.EndAsync(connection, orderId, "cancelled", cancellation);
        await transaction.CommitAsync(CancellationToken.None);
        return CancelResult.Cancelled;
    }

    public async Task<int> ErasePersonalDataAsync(CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        return await connection.ExecuteScalarAsync<int>(new CommandDefinition("""
            WITH old AS (
                SELECT o.id FROM orders o JOIN events e ON e.id = o.event_id
                WHERE o.erased_at IS NULL AND e.starts_at < statement_timestamp() - interval '30 days'
                LIMIT @ErasingBatchSize
                FOR UPDATE OF o SKIP LOCKED
            ), erased AS (
                UPDATE orders
                SET buyer_name = NULL, buyer_hash = sha256(uuid_send(gen_random_uuid())),
                    access_code = gen_random_uuid(), erased_at = statement_timestamp()
                FROM old
                WHERE orders.id = old.id
                RETURNING orders.id
            ), removed AS (
                DELETE FROM tickets WHERE order_id IN (SELECT id FROM erased)
            )
            SELECT count(*)::int FROM erased
            """, new { ErasingBatchSize }, cancellationToken: cancellation));
    }
}

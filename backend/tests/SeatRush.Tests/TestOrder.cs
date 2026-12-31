using System.Diagnostics;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using SeatRush.Messages;
using SeatRush.Sales.Orders;

namespace SeatRush.Tests;

public sealed record TestOrder(ITestSystem System, HttpClient Buyer, Guid Id, Guid PaymentId)
{
    public string Path => $"/api/v1/orders/{Id}";

    public static async Task<TestOrder> OpenAsync(ITestSystem system, HttpClient buyer, Guid id)
    {
        await using var database = await system.Owner.OpenConnectionAsync();
        var paymentId = await database.QuerySingleAsync<Guid>(
            "SELECT id FROM payments WHERE order_id = @id ORDER BY id DESC LIMIT 1", new { id });
        return new(system, buyer, id, paymentId);
    }

    public Task<AnswerResult> AnswerAsync(PaymentOutcome outcome) =>
        System.Service<PaymentStore>().ApplyAsync(new(PaymentId, outcome), default);

    public Task<HttpResponseMessage> CancelAsync() => Buyer.PostAsync($"{Path}/cancellation", null);

    public Task<JsonElement> ReadAsync() => Buyer.GetFromJsonAsync<JsonElement>(Path);

    public async Task<(string Order, string Payment)> StateAsync()
    {
        var order = await ReadAsync();
        return (order.GetProperty("status").GetString()!, order.GetProperty("paymentStatus").GetString()!);
    }

    public Task WaitForAsync(string order, string payment) => WaitForAnyAsync((order, payment));

    public async Task<(string Order, string Payment)> WaitForAnyAsync(params (string, string)[] expected)
    {
        var waiting = Stopwatch.StartNew();
        var state = await StateAsync();
        while (!expected.Contains(state) && waiting.Elapsed < TimeSpan.FromSeconds(40))
        {
            await Task.Delay(100);
            state = await StateAsync();
        }
        Assert.Contains(state, expected);
        return state;
    }

    public async Task<int> CountAsync(string table)
    {
        await using var database = await System.Owner.OpenConnectionAsync();
        return await database.QuerySingleAsync<int>(table is "outbox"
            ? "SELECT count(*)::int FROM outbox m JOIN payments p ON p.id = m.payment_id WHERE p.order_id = @Id"
            : $"SELECT count(*)::int FROM {table} WHERE order_id = @Id", new { Id });
    }

    public async Task ChangeAsync(string assignment)
    {
        await using var database = await System.Owner.OpenConnectionAsync();
        await database.ExecuteAsync($"UPDATE orders SET {assignment} WHERE id = @Id", new { Id });
    }
}

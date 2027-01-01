using System.Net;
using Dapper;
using Microsoft.Extensions.Options;

namespace SeatRush.Tests;

public sealed class ServiceTests(ApiFixture fixture)
{
    [Fact]
    public async Task Health_answers_when_the_database_is_ready()
    {
        Assert.Equal(HttpStatusCode.OK, (await fixture.Visitor().GetAsync("/health/live")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await fixture.Visitor().GetAsync("/health/ready")).StatusCode);
    }

    [Fact]
    public async Task Without_the_database_the_sale_pauses_and_the_process_stays_alive()
    {
        await using var api = fixture.CreateApi("Host=127.0.0.1;Port=1;Username=nobody;Database=none;Timeout=2");
        var visitor = fixture.Visitor(api);

        await ProblemAssert.RefusedAsync(
            await visitor.GetAsync("/api/v1/events"), HttpStatusCode.ServiceUnavailable, "database_unavailable");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await visitor.GetAsync("/health/ready")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await visitor.GetAsync("/health/live")).StatusCode);
    }

    [Fact]
    public async Task A_database_that_says_goodbye_in_the_middle_of_a_purchase_is_a_pause_and_not_an_error()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();
        await using var blocker = await fixture.Owner.OpenConnectionAsync();
        await using var locking = await blocker.BeginTransactionAsync();
        await blocker.ExecuteAsync("SELECT 1 FROM event_counters WHERE event_id = @EventId FOR UPDATE", new { sale.EventId });

        var interrupted = sale.ReserveAsync(buyer, 0);
        await fixture.WaitForBlockedAsync(blocker);
        await fixture.PostgresAsync(
            $"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE {blocker.ProcessID} = ANY(pg_blocking_pids(pid))");

        await ProblemAssert.RefusedAsync(await interrupted, HttpStatusCode.ServiceUnavailable, "database_unavailable");
        await locking.RollbackAsync();
        Assert.True((await sale.ReserveAsync(buyer, 0)).IsSuccessStatusCode);
    }

    [Theory]
    [InlineData("00:00:00")]
    [InlineData("02:00:00")]
    public void An_unreasonable_hold_time_stops_the_start(string holdTime)
    {
        using var api = fixture.CreateApi(holdTime: holdTime);

        Assert.Throws<OptionsValidationException>(() => api.CreateClient());
    }
}

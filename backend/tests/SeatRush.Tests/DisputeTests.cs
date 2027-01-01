using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;

namespace SeatRush.Tests;

public sealed class DisputeTests(ApiFixture fixture)
{
    [Fact]
    public async Task A_hundred_people_dispute_one_seat_and_one_gets_it()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyers = await fixture.BuyersAsync(100);

        var answers = await Task.WhenAll(buyers.Select(buyer => sale.ReserveAsync(buyer, 0)));

        Assert.Single(answers, answer => answer.StatusCode is HttpStatusCode.Created);
        foreach (var refused in answers.Where(answer => answer.StatusCode is not HttpStatusCode.Created))
            await ProblemAssert.RefusedAsync(refused, HttpStatusCode.Conflict, "seats_taken");
        Assert.Equal((0, 1), await sale.AuditAsync());
    }

    [Fact]
    public async Task Overlapping_groups_in_opposite_orders_never_block_each_other()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 40, startsIn: "1 day");
        var buyers = await fixture.BuyersAsync(100);

        var answers = await Task.WhenAll(buyers.Select((buyer, index) =>
        {
            int[] group = [.. Enumerable.Range(index % 35, 6)];
            if (index % 2 == 0) Array.Reverse(group);
            return sale.ReserveAsync(buyer, group);
        }));

        Assert.All(answers, answer =>
            Assert.True(answer.StatusCode is HttpStatusCode.Created or HttpStatusCode.Conflict, $"{answer.StatusCode}"));
        var created = answers.Count(answer => answer.StatusCode is HttpStatusCode.Created);
        Assert.InRange(created, 1, 6);
        Assert.Equal((0, created * 6), await sale.AuditAsync());
    }

    [Fact]
    public async Task Twenty_repeated_clicks_make_one_reservation()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();

        var answers = await Task.WhenAll(Enumerable.Range(0, 20).Select(_ => sale.ReserveAsync(buyer, 0, 1)));

        Assert.Single(answers, answer => answer.StatusCode is HttpStatusCode.Created);
        Assert.Equal(19, answers.Count(answer => answer.StatusCode is HttpStatusCode.OK));
        var ids = await Task.WhenAll(answers.Select(async answer =>
            (await answer.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid()));
        Assert.Single(ids.Distinct());
        Assert.Equal((0, 2), await sale.AuditAsync());
    }

    [Fact]
    public async Task Two_tabs_with_different_seats_keep_only_one_reservation()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();

        var answers = await Task.WhenAll(sale.ReserveAsync(buyer, 0, 1), sale.ReserveAsync(buyer, 2, 3));

        Assert.Single(answers, answer => answer.StatusCode is HttpStatusCode.Created);
        await ProblemAssert.RefusedAsync(
            answers.Single(answer => answer.StatusCode is not HttpStatusCode.Created),
            HttpStatusCode.Conflict, "reservation_exists");
        Assert.Equal((0, 2), await sale.AuditAsync());
    }

    [Fact]
    public async Task A_rush_for_full_price_never_uses_the_half_price_reserve()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 100);
        var buyers = await fixture.BuyersAsync(100);

        var answers = await Task.WhenAll(buyers.Select((buyer, index) => sale.ReserveAsync(buyer, index)));

        Assert.Equal(60, answers.Count(answer => answer.StatusCode is HttpStatusCode.Created));
        Assert.Equal((0, 60), await sale.AuditAsync());
    }

    [Fact]
    public async Task A_refusal_always_names_the_price_that_is_really_sold_out()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        (await sale.ReserveAsync(await fixture.BuyerAsync(), "half", 0, 1, 2)).EnsureSuccessStatusCode();
        using var time = new CancellationTokenSource(TimeSpan.FromSeconds(4));
        var refusals = new ConcurrentDictionary<string, int>();

        await Task.WhenAll(Enumerable.Range(0, 3).Select(async index =>
        {
            while (!time.IsCancellationRequested)
            {
                using var buyer = await fixture.BuyerAsync();
                var response = await buyer.PostAsJsonAsync($"{sale.Path}/reservation", new
                {
                    seats = new[]
                    {
                        new { seatId = sale.Seats[3 + 2 * index], priceType = "half" },
                        new { seatId = sale.Seats[4 + 2 * index], priceType = "full" }
                    }
                });
                if (response.StatusCode is HttpStatusCode.Created)
                    (await buyer.DeleteAsync($"{sale.Path}/reservation")).EnsureSuccessStatusCode();
                else
                    refusals.AddOrUpdate((await response.Content.ReadFromJsonAsync<JsonElement>())
                        .GetProperty("code").GetString()!, 1, (_, count) => count + 1);
            }
        }).Append(sale.TakeAndReturnLastHalfPriceAsync(TimeSpan.FromSeconds(4))));

        Assert.Equal(["half_price_sold_out"], refusals.Keys);
        await sale.AuditAsync();
    }

    [Fact]
    public async Task Repeating_a_reservation_that_ends_at_that_moment_reserves_again()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();
        (await sale.ReserveAsync(buyer, 0, 1)).EnsureSuccessStatusCode();
        await using var holder = await fixture.Owner.OpenConnectionAsync();
        await using var holding = await holder.BeginTransactionAsync();
        await holder.ExecuteAsync("UPDATE orders SET status = 'released' WHERE event_id = @EventId", sale);
        await using var next = await fixture.Owner.OpenConnectionAsync();
        await using var ending = await next.BeginTransactionAsync();

        var repeating = sale.ReserveAsync(buyer, 0, 1);
        await fixture.WaitForBlockedAsync(holder);
        var locking = next.ExecuteAsync("LOCK TABLE orders IN ACCESS EXCLUSIVE MODE");
        await fixture.WaitForBlockedAsync(holder, 2);
        await holding.RollbackAsync();
        await locking;
        await next.ExecuteAsync(
            "UPDATE orders SET expires_at = now() - interval '1 second' WHERE event_id = @EventId", sale);
        await ending.CommitAsync();

        Assert.Equal(HttpStatusCode.Created, (await repeating).StatusCode);
        Assert.Equal((0, 2), await sale.AuditAsync());
    }

    [Fact]
    public async Task Cleaning_release_and_takeover_at_the_same_time_keep_the_count()
    {
        for (var round = 0; round < 5; round++)
        {
            var sale = await TestSale.CreateAsync(fixture, seats: 60, startsIn: "1 day");
            var absent = await fixture.BuyersAsync(10);
            await Task.WhenAll(absent.Select((buyer, index) =>
                sale.ReserveAsync(buyer, index % 3 == 0 ? "half" : "full", [.. Enumerable.Range(index * 6, 6)])));
            await sale.MakeOverdueAsync();
            var newcomers = await fixture.BuyersAsync(20);

            await Task.WhenAll(
            [
                sale.CleanAsync(),
                sale.CleanAsync(),
                .. absent.Select(buyer => (Task)buyer.DeleteAsync($"{sale.Path}/reservation")),
                .. newcomers.Select((buyer, index) =>
                    (Task)sale.ReserveAsync(buyer, [.. Enumerable.Range(index * 5 % 54, 6).Reverse()]))
            ]);

            await sale.AuditAsync();
            await sale.CleanAsync();
            Assert.True((await sale.AuditAsync()).General > 0);
        }
    }
}

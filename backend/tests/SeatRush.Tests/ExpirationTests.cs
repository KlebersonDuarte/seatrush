using System.Net;
using Dapper;

namespace SeatRush.Tests;

public sealed class ExpirationTests(ApiFixture fixture)
{
    [Fact]
    public async Task Another_buyer_takes_expired_seats_before_the_cleaning()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        await sale.ReserveAsync(await fixture.BuyerAsync(), "half", 0, 1, 2);
        await sale.MakeOverdueAsync();

        var response = await sale.ReserveAsync(await fixture.BuyerAsync(), 1, 5);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        Assert.Equal((2, 2), await sale.AuditAsync());
        await sale.CleanAsync();
        Assert.Equal((0, 2), await sale.AuditAsync());
        await sale.CleanAsync();
        Assert.Equal((0, 2), await sale.AuditAsync());
    }

    [Fact]
    public async Task The_same_buyer_reserves_again_right_after_expiring()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();
        await sale.ReserveAsync(buyer, 0, 1);
        await sale.MakeOverdueAsync();

        await ProblemAssert.RefusedAsync(
            await buyer.GetAsync($"{sale.Path}/reservation"), HttpStatusCode.NotFound, "not_found");
        Assert.Equal(HttpStatusCode.Created, (await sale.ReserveAsync(buyer, 0, 1)).StatusCode);
        Assert.Equal((0, 2), await sale.AuditAsync());
    }

    [Fact]
    public async Task A_sold_seat_is_never_taken_over()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        await sale.ReserveAsync(await fixture.BuyerAsync(), 0);
        await sale.MakeOverdueAsync();
        await using var database = await fixture.Owner.OpenConnectionAsync();
        await database.ExecuteAsync(
            "UPDATE seat_allocations SET status = 'sold' WHERE event_id = @EventId", new { sale.EventId });

        await ProblemAssert.RefusedAsync(
            await sale.ReserveAsync(await fixture.BuyerAsync(), 0), HttpStatusCode.Conflict, "seats_taken");
    }
}

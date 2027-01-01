using SeatRush.Api.Lines;
using SeatRush.Api.Organizers;
using SeatRush.Messages;
using SeatRush.Sales.Events;

namespace SeatRush.Tests;

public sealed class LiveSalesTests(ApiFixture fixture)
{
    [Fact]
    public async Task The_panel_follows_reservations_sales_and_returns()
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        await organizer.OwnAsync(sale);
        await using var panel = organizer.WatchAsync(sale.EventId).GetAsyncEnumerator();
        var first = await NextAsync(panel);
        Assert.Equal((SaleStatus.OnSale, 0L, null), (first.Report!.Status, first.Report.RevenueCents, first.Line));
        Assert.Equal((10, 0, 0), (first.Report.Areas.Single().Seats, first.Report.Areas.Single().Sold, first.Report.Areas.Single().Held));
        Assert.Equal(60, first.Report.Pace.Count);

        var buyer = await fixture.BuyerAsync();
        var order = await sale.StartPaymentAsync(buyer, [0, 1], priceType: "half");
        await TestOrganizer.WaitForAsync(panel, update => update.Report!.Areas.Single() is { Held: 2, Sold: 0 });

        await order.AnswerAsync(PaymentOutcome.Approved);
        var sold = await TestOrganizer.WaitForAsync(panel, update => update.Report!.Areas.Single() is { Held: 0, Half: 2 });
        Assert.Equal(10_000, sold.Report!.RevenueCents);
        Assert.Equal(2, sold.Report.Pace.TakeLast(2).Sum());

        (await order.CancelAsync()).EnsureSuccessStatusCode();
        var returned = await TestOrganizer.WaitForAsync(panel, update => update.Report!.ReturnedTickets == 2);
        Assert.Equal((0L, 10_000L, 0), (returned.Report!.RevenueCents, returned.Report.ReturnedCents, returned.Report.Areas.Single().Sold));
    }

    [Fact]
    public async Task The_panel_counts_the_line_without_keeping_anyone_in_it()
    {
        await using var api = fixture.CreateApi(settings: [("Line:AbsenceTime", "00:00:02")]);
        var organizer = await TestOrganizer.CreateAsync(fixture, api);
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 2);
        await organizer.OwnAsync(sale);
        var buyers = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => fixture.BuyerAsync(api)));
        await sale.GoInAsync(buyers[0]);
        foreach (var buyer in buyers.Skip(1)) await sale.JoinAsync(buyer);
        await using var panel = organizer.WatchAsync(sale.EventId, api).GetAsyncEnumerator();

        Assert.Equal(new LineCount(2, 1, 1), (await NextAsync(panel)).Line);

        await TestOrganizer.WaitForAsync(panel, update => update.Line!.Waiting == 0);
    }

    [Fact]
    public async Task When_redis_stops_the_line_is_unknown_and_the_sales_continue()
    {
        await using var redis = ApiFixture.CreateRedis();
        await redis.StartAsync(TestContext.Current.CancellationToken);
        await using var api = fixture.CreateApi(settings: [("ConnectionStrings:Redis", redis.GetConnectionString())]);
        var organizer = await TestOrganizer.CreateAsync(fixture, api);
        var sale = await TestSale.CreateAsync(fixture, seats: 10, limit: 2);
        await organizer.OwnAsync(sale);
        await using var panel = organizer.WatchAsync(sale.EventId, api).GetAsyncEnumerator();
        Assert.Equal(new LineCount(0, 0, 0), (await NextAsync(panel)).Line);

        await redis.PauseAsync(TestContext.Current.CancellationToken);
        var without = await TestOrganizer.WaitForAsync(panel, update => update.Line is null);
        Assert.Equal((false, 2), (without.Paused, without.Report!.AdmissionLimit));

        await redis.UnpauseAsync(TestContext.Current.CancellationToken);
        await TestOrganizer.WaitForAsync(panel, update => update.Line is not null);
    }

    [Fact]
    public async Task When_the_database_stops_the_last_numbers_stay_marked_as_old()
    {
        await using var system = await LiveSystem.StartAsync(fixture, programs: false);
        var organizer = await TestOrganizer.CreateAsync(system);
        var sale = await TestSale.CreateAsync(system, seats: 10);
        await organizer.OwnAsync(sale);
        await using var panel = organizer.WatchAsync(sale.EventId).GetAsyncEnumerator();
        await NextAsync(panel);

        await system.StopDatabaseAsync();
        var old = await TestOrganizer.WaitForAsync(panel, update => update.Paused);
        Assert.Equal(10, old.Report!.Areas.Single().Seats);

        await system.StartDatabaseAsync();
        await TestOrganizer.WaitForAsync(panel, update => !update.Paused);
    }

    [Theory]
    [InlineData("sign out")]
    [InlineData("new password")]
    [InlineData("event removed")]
    public async Task An_open_panel_ends_with_the_right_to_see_it(string reason)
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var eventId = await organizer.PublishAsync();
        await using var panel = organizer.WatchAsync(eventId).GetAsyncEnumerator();
        await NextAsync(panel);

        await (reason switch
        {
            "sign out" => organizer.Client.DeleteAsync($"{TestOrganizer.Path}/session"),
            "new password" => TestOrganizer.SavePasswordAsync(fixture, organizer.Username, "another-long-password"),
            _ => organizer.Client.DeleteAsync($"{TestOrganizer.Path}/events/{eventId}")
        });

        for (var reading = 0; reading < 3; reading++)
            if (!await panel.MoveNextAsync()) return;
        Assert.Fail("The panel stayed open.");
    }

    [Theory]
    [InlineData("", null)]
    [InlineData("__Host-seatrush-organizer=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", null)]
    [InlineData(null, "same-site")]
    [InlineData(null, "cross-site")]
    public async Task The_live_channel_needs_the_session_of_this_site(string? cookie, string? site)
    {
        var organizer = await TestOrganizer.CreateAsync(fixture);
        var eventId = await organizer.PublishAsync();

        await Assert.ThrowsAnyAsync<Exception>(async () =>
        {
            await foreach (var _ in organizer.WatchAsync(eventId, cookie: cookie, site: site)) return;
        });
    }

    private static async Task<SalesUpdate> NextAsync(IAsyncEnumerator<SalesUpdate> panel)
    {
        Assert.True(await panel.MoveNextAsync(), "The panel ended.");
        return panel.Current;
    }
}

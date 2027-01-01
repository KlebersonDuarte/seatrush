using System.Diagnostics;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;
using SeatRush.Api.Live;
using SeatRush.Sales.Events;

namespace SeatRush.Tests;

public sealed class LiveRoomTests(ApiFixture fixture)
{
    [Fact]
    public async Task A_visitor_receives_the_whole_room_and_then_each_change()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();
        await sale.ReserveAsync(await fixture.BuyerAsync(), "half", 9);
        await using var room = await WatchedRoom.OpenAsync(fixture.Api, sale.EventId);

        var first = await room.NextAsync();
        Assert.True(first.Complete);
        Assert.Equal((9, 3), (first.TicketsLeft, first.HalfPriceTicketsLeft));
        Assert.Equal([new(sale.Seats[9], SeatStatus.Held)], first.Seats);

        await sale.ReserveAsync(buyer, 0, 1);
        var reserved = await room.NextAsync();
        Assert.False(reserved.Complete);
        Assert.Equal(7, reserved.TicketsLeft);
        Assert.Equal(
            sale.Seats.Take(2).Select(seat => new SeatChange(seat, SeatStatus.Held)).ToHashSet(), reserved.Seats.ToHashSet());

        await buyer.DeleteAsync($"{sale.Path}/reservation");
        var released = await room.NextAsync();
        Assert.Equal(9, released.TicketsLeft);
        Assert.All(released.Seats, seat => Assert.Equal(SeatStatus.Available, seat.Status));
    }

    [Fact]
    public async Task Seats_return_when_the_time_ends_even_before_the_cleaning()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        await sale.ReserveAsync(await fixture.BuyerAsync(), 3);
        await using var room = await WatchedRoom.OpenAsync(fixture.Api, sale.EventId);
        await room.NextAsync();

        await sale.MakeOverdueAsync();

        Assert.Equal([new(sale.Seats[3], SeatStatus.Available)], (await room.NextAsync()).Seats);
    }

    [Fact]
    public async Task An_unknown_event_ends_at_once()
    {
        await using var room = await WatchedRoom.OpenAsync(fixture.Api, Guid.NewGuid());

        Assert.False(await room.HasNextAsync());
    }

    [Fact]
    public async Task A_connection_watches_only_one_room()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 2);
        await using var room = await WatchedRoom.OpenAsync(fixture.Api, sale.EventId);
        await room.NextAsync();

        await Assert.ThrowsAsync<HubException>(() => room.WatchAnotherAsync(sale.EventId));
    }

    [Fact]
    public async Task A_database_outage_pauses_the_room_and_continues_afterwards()
    {
        await using var system = await LiveSystem.StartAsync(fixture, programs: false);
        var sale = await TestSale.CreateAsync(system, seats: 10);
        await using var room = await WatchedRoom.OpenAsync(system.Api, sale.EventId);
        await room.NextAsync();

        await system.StopDatabaseAsync();
        Assert.True((await room.NextAsync()).Paused);
        await system.StartDatabaseAsync();
        Assert.False((await room.NextAsync()).Paused);

        await sale.ReserveAsync(await system.BuyerAsync(), 5);
        Assert.Equal([new(sale.Seats[5], SeatStatus.Held)], (await room.NextAsync()).Seats);
    }

    [Fact]
    public async Task Changes_reach_another_screen_in_less_than_a_second()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 10);
        var buyer = await fixture.BuyerAsync();
        await using var room = await WatchedRoom.OpenAsync(fixture.Api, sale.EventId);
        await room.NextAsync();
        var delays = new List<double>();

        for (var change = 0; change < 40; change++)
        {
            var clock = Stopwatch.StartNew();
            if (change % 2 == 0) await sale.ReserveAsync(buyer, change % 10);
            else await buyer.DeleteAsync($"{sale.Path}/reservation");
            await room.NextAsync();
            delays.Add(clock.Elapsed.TotalSeconds);
        }

        Assert.InRange(delays.Order().ElementAt(37), 0, 1);
    }

    [Fact]
    public async Task Every_visitor_ends_with_the_same_room_as_the_database()
    {
        var sale = await TestSale.CreateAsync(fixture, seats: 60);
        var buyers = await fixture.BuyersAsync(10);
        var visitors = await Task.WhenAll(
            Enumerable.Range(0, 20).Select(_ => WatchedRoom.OpenAsync(fixture.Api, sale.EventId)));

        await Task.WhenAll(buyers.Select(async (buyer, index) =>
        {
            for (var round = 0; round < 10; round++)
            {
                await sale.ReserveAsync(buyer, (index * 7 + round) % 60, (index * 11 + round * 3 + 1) % 60);
                if (round < 9) await buyer.DeleteAsync($"{sale.Path}/reservation");
            }
        }));
        await Task.Delay(TimeSpan.FromSeconds(1));

        var state = await ((ITestSystem)fixture).Service<EventCatalog>().ReadRoomAsync(sale.EventId, default);
        foreach (var visitor in visitors)
        {
            Assert.Equal(state!.Taken.ToHashSet(), (await visitor.ReadAllAsync()).ToHashSet());
            await visitor.DisposeAsync();
        }
    }
}

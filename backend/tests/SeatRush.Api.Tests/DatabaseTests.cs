using Dapper;
using Npgsql;
using SeatRush.Api.Database;

namespace SeatRush.Api.Tests;

public sealed class DatabaseTests(ApiFixture fixture)
{
    [Theory]
    [InlineData("UPDATE price_areas SET full_price_cents = 1")]
    [InlineData("UPDATE orders SET total_cents = 1")]
    [InlineData("UPDATE event_counters SET public_total = 1")]
    [InlineData("DELETE FROM orders")]
    [InlineData("UPDATE order_seats SET price_cents = 1")]
    [InlineData("INSERT INTO events SELECT * FROM events")]
    [InlineData("CREATE TABLE intruder (id int)")]
    [InlineData("DROP TABLE seat_allocations")]
    public async Task The_api_user_cannot_change_prices_history_or_structure(string command)
    {
        await using var database = new NpgsqlConnection(fixture.AppConnection);
        var refusal = await Assert.ThrowsAsync<PostgresException>(() => database.ExecuteAsync(command));
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, refusal.SqlState);
    }

    [Fact]
    public async Task Migrating_and_renewing_the_demonstration_again_duplicates_nothing()
    {
        await DatabaseSetup.AddDemonstrationAsync(fixture.OwnerConnection);
        await using var database = await fixture.Owner.OpenConnectionAsync();
        await database.ExecuteAsync("""
            UPDATE events SET sales_open_at = sales_open_at - interval '1 year', starts_at = starts_at - interval '1 year'
            WHERE name = 'Midnight Signal'
            """);
        var before = await CountAsync(database);

        DatabaseSetup.Migrate(fixture.OwnerConnection);
        await DatabaseSetup.AddDemonstrationAsync(fixture.OwnerConnection);

        Assert.Equal(before, await CountAsync(database));
        Assert.True(await database.QuerySingleAsync<bool>(
            "SELECT starts_at > now() AND sales_open_at < now() FROM events WHERE name = 'Midnight Signal'"));
    }

    private static Task<(long, long, long)> CountAsync(NpgsqlConnection database) =>
        database.QuerySingleAsync<(long, long, long)>("""
            SELECT (SELECT count(*) FROM seats s JOIN rooms r ON r.id = s.room_id WHERE r.name <> 'Test room'),
                   (SELECT count(*) FROM events WHERE name <> 'Test event'),
                   (SELECT count(*) FROM schemaversions)
            """);
}

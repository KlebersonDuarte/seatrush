using System.Net;
using Dapper;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using SeatRush.Api.Organizers;
using SeatRush.Sales.Database;
using SeatRush.Sales.Reservations;

namespace SeatRush.Tests;

public sealed class DatabaseTests(ApiFixture fixture)
{
    [Theory]
    [InlineData("UPDATE price_areas SET full_price_cents = 1")]
    [InlineData("UPDATE orders SET total_cents = 1")]
    [InlineData("UPDATE event_counters SET public_total = 1")]
    [InlineData("DELETE FROM orders")]
    [InlineData("UPDATE payments SET amount_cents = 1")]
    [InlineData("DELETE FROM payments")]
    [InlineData("UPDATE tickets SET code = gen_random_uuid()")]
    [InlineData("UPDATE order_seats SET price_cents = 1")]
    [InlineData("INSERT INTO events SELECT * FROM events")]
    [InlineData("UPDATE events SET organizer_id = NULL")]
    [InlineData("UPDATE events SET starts_at = now()")]
    [InlineData("UPDATE organizers SET password_hash = ''")]
    [InlineData("DELETE FROM organizers")]
    [InlineData("UPDATE organizer_sessions SET expires_at = now()")]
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

    [Fact]
    public async Task A_room_never_sells_more_than_ten_thousand_seats()
    {
        await TestSale.CreateAsync(fixture, seats: 10_000);

        var refusal = await Assert.ThrowsAsync<PostgresException>(() => TestSale.CreateAsync(fixture, seats: 10_001));

        Assert.Equal(PostgresErrorCodes.CheckViolation, refusal.SqlState);
    }

    [Fact]
    public async Task Renewing_the_demonstration_never_gives_the_public_password_back()
    {
        var name = TestOrganizer.NewName();
        await PrepareAsync("the-password-of-the-repository");
        await TestOrganizer.SavePasswordAsync(fixture, name, TestOrganizer.Password);

        await PrepareAsync("the-password-of-the-repository");

        Assert.Equal(HttpStatusCode.NoContent, (await TestOrganizer.SignInAsync(
            fixture.Visitor(), name, TestOrganizer.Password)).StatusCode);

        Task PrepareAsync(string password) => OrganizerCommand.CreateWhenMissingAsync(
            new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:SeatRush"] = fixture.OwnerConnection,
                ["Organizer:Password"] = password
            }).Build(), name);
    }

    [Fact]
    public async Task A_database_from_part_one_keeps_its_reservations()
    {
        var connection = await fixture.CreateDatabaseAsync("part_one");
        await using var database = new NpgsqlConnection(connection);
        await using var script = typeof(DatabaseSetup).Assembly
            .GetManifestResourceStream("SeatRush.Api.Database.Scripts.0001_seats.sql")!;
        await database.ExecuteAsync(await new StreamReader(script).ReadToEndAsync());
        await database.ExecuteAsync("""
            CREATE TABLE schemaversions (
                schemaversionsid serial PRIMARY KEY, scriptname varchar(255) NOT NULL, applied timestamp NOT NULL);
            INSERT INTO schemaversions (scriptname, applied)
            VALUES ('SeatRush.Api.Database.Scripts.0001_seats.sql', now());
            """);
        await database.ExecuteAsync("""
            INSERT INTO rooms (id, name, city) VALUES (gen_random_uuid(), 'Old room', 'Test city');
            INSERT INTO events (id, room_id, name, sales_open_at, starts_at)
            SELECT id, id, 'Old event', now(), now() + interval '1 day' FROM rooms;
            INSERT INTO orders (event_id, buyer_hash, status, total_cents, created_at, expires_at)
            SELECT id, sha256('buyer'), 'reserved', 100, now(), now() + interval '5 minutes' FROM events
            """);

        DatabaseSetup.Migrate(connection);

        Assert.Equal((8L, 1L, "beams"), await database.QuerySingleAsync<(long, long, string)>("""
            SELECT (SELECT count(*) FROM schemaversions),
                   (SELECT count(*) FROM orders WHERE status = 'reserved' AND access_code IS NOT NULL),
                   (SELECT artwork FROM events)
            """));
    }

    [Fact]
    public async Task An_open_payment_with_a_combined_scenario_can_expire_after_the_upgrade()
    {
        var connection = await fixture.CreateDatabaseAsync("combined_scenario");
        DatabaseSetup.Migrate(connection);
        await DatabaseSetup.AddDemonstrationAsync(connection);
        await using var database = new NpgsqlConnection(connection);
        await database.OpenAsync();
        await database.ExecuteAsync("""
            ALTER TABLE payments DROP CONSTRAINT payments_scenario_check;
            DELETE FROM schemaversions WHERE scriptname LIKE '%0003_payment_scenarios.sql'
            """);
        var paying = await database.BeginTransactionAsync();
        var orderId = await database.QuerySingleAsync<Guid>("""
            WITH new_order AS (
                INSERT INTO orders (event_id, buyer_hash, status, total_cents, created_at, expires_at)
                SELECT id, sha256('buyer'), 'paying', 100, now(), now() - interval '1 second' FROM events LIMIT 1
                RETURNING id
            ), payment AS (
                INSERT INTO payments (order_id, idempotency_key, amount_cents, scenario, status)
                SELECT id, gen_random_uuid(), 100, '7', 'requested' FROM new_order
                RETURNING id
            ), message AS (
                INSERT INTO outbox (payment_id, action) SELECT id, 'charge' FROM payment
            )
            SELECT id FROM new_order
            """);

        var migrating = Task.Run(() => DatabaseSetup.Migrate(connection));
        await fixture.WaitForBlockedAsync(database);
        await paying.CommitAsync();
        await migrating;
        await using var api = fixture.CreateApi(fixture.AppOf("combined_scenario"));
        await api.Services.GetRequiredService<ReservationStore>().ExpireAsync(orderId, default);

        Assert.Equal(("expired", "not_sent", 0L), await database.QuerySingleAsync<(string, string, long)>("""
            SELECT o.status, p.status, (SELECT count(*) FROM outbox)
            FROM orders o JOIN payments p ON p.order_id = o.id
            """));
    }

    private static Task<(long, long, long)> CountAsync(NpgsqlConnection database) =>
        database.QuerySingleAsync<(long, long, long)>("""
            SELECT (SELECT count(*) FROM seats s JOIN rooms r ON r.id = s.room_id WHERE r.name <> 'Test room'),
                   (SELECT count(*) FROM events WHERE name <> 'Test event'),
                   (SELECT count(*) FROM schemaversions)
            """);
}

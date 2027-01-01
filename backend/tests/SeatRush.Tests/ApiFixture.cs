using Dapper;
using DotNet.Testcontainers.Builders;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using SeatRush.Sales.Database;
using SeatRush.Sales.Orders;
using SeatRush.Sales.Reservations;
using Testcontainers.PostgreSql;
using Testcontainers.RabbitMq;
using Testcontainers.Redis;

[assembly: AssemblyFixture(typeof(SeatRush.Tests.ApiFixture))]

namespace SeatRush.Tests;

public interface ITestSystem
{
    NpgsqlDataSource Owner { get; }

    WebApplicationFactory<Program> Api { get; }

    T Service<T>() where T : notnull => Api.Services.GetRequiredService<T>();
}

public sealed class ApiFixture : ITestSystem, IAsyncLifetime
{
    private readonly PostgreSqlContainer postgres = new PostgreSqlBuilder("postgres:18.7-alpine")
        .WithTmpfsMount("/var/lib/postgresql")
        .WithCommand("-c", "max_connections=400")
        .WithEnvironment("OWNER_PASSWORD", "owner-test")
        .WithEnvironment("APP_PASSWORD", "app-test")
        .WithResourceMapping(FilePath.Of("create-users.sh"), DirectoryPath.Of("/docker-entrypoint-initdb.d/"))
        .Build();

    private readonly RabbitMqContainer rabbit = new RabbitMqBuilder("rabbitmq:4.4.2-alpine").Build();

    private readonly SemaphoreSlim brokerInUse = new(1);

    private readonly RedisContainer redis = CreateRedis();

    public static RedisContainer CreateRedis() => new RedisBuilder("redis:8.12.2-alpine").Build();

    public string OwnerConnection => OwnerOf("seatrush");

    public string AppConnection => AppOf("seatrush");

    public string OwnerOf(string database) => Connection(database, "seatrush_owner", "owner-test");

    public string AppOf(string database) => Connection(database, "seatrush_app", "app-test");

    public NpgsqlDataSource Owner { get; private set; } = null!;

    public WebApplicationFactory<Program> Api { get; private set; } = null!;

    public PaymentStore Payments => Api.Services.GetRequiredService<PaymentStore>();

    public async ValueTask InitializeAsync()
    {
        await Task.WhenAll(postgres.StartAsync(), rabbit.StartAsync(), redis.StartAsync());
        await RabbitAsync("await_startup");
        DatabaseSetup.Migrate(OwnerConnection);
        Owner = NpgsqlDataSource.Create(OwnerConnection);
        Api = CreateApi();
    }

    public WebApplicationFactory<Program> CreateApi(
        string? connection = null, string holdTime = "00:05:00", string paymentTime = "00:02:00",
        params (string Name, string Value)[] settings) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(host =>
        {
            host.UseEnvironment("Production");
            host.UseSetting("ConnectionStrings:SeatRush", connection ?? AppConnection);
            host.UseSetting("Reservations:HoldTime", holdTime);
            host.UseSetting("Reservations:PaymentTime", paymentTime);
            host.UseSetting("ConnectionStrings:Redis", redis.GetConnectionString());
            host.UseSetting("Line:PassKey", "only-for-tests-only-for-tests-only");
            foreach (var (name, value) in settings) host.UseSetting(name, value);
        });

    public HttpClient Visitor(WebApplicationFactory<Program>? api = null) =>
        (api ?? Api).CreateClient(new() { BaseAddress = new("https://localhost") });

    public async Task<HttpClient> BuyerAsync(WebApplicationFactory<Program>? api = null)
    {
        var client = Visitor(api);
        (await client.PostAsync("/api/v1/buyer-session", null)).EnsureSuccessStatusCode();
        return client;
    }

    public Task<HttpClient[]> BuyersAsync(int count) =>
        Task.WhenAll(Enumerable.Range(0, count).Select(_ => BuyerAsync()));

    public async ValueTask DisposeAsync()
    {
        if (Api is not null) await Api.DisposeAsync();
        if (Owner is not null) await Owner.DisposeAsync();
        await Task.WhenAll(
            postgres.DisposeAsync().AsTask(), rabbit.DisposeAsync().AsTask(), redis.DisposeAsync().AsTask());
    }

    public async Task<string> CreateDatabaseAsync(string name)
    {
        await PostgresAsync($"CREATE DATABASE {name} OWNER seatrush_owner");
        return OwnerOf(name);
    }

    public async Task WaitForBlockedAsync(NpgsqlConnection blocker, int count = 1)
    {
        await using var observer = await Owner.OpenConnectionAsync();
        for (var wait = 0; wait < 100; wait++)
        {
            var blocked = await observer.QuerySingleAsync<int>(
                "SELECT count(*)::int FROM pg_stat_activity WHERE @ProcessID = ANY(pg_blocking_pids(pid))", new { blocker.ProcessID });
            if (blocked >= count) return;
            await Task.Delay(20);
        }
        Assert.Fail("Nothing waited for the lock.");
    }

    public async Task PostgresAsync(string command)
    {
        await using var administrator = new NpgsqlConnection(postgres.GetConnectionString());
        await administrator.ExecuteAsync(command);
    }

    public async Task<string> CreateBrokerAsync(string name)
    {
        var address = new UriBuilder(rabbit.GetConnectionString()) { Path = name };
        await brokerInUse.WaitAsync();
        try
        {
            await RabbitAsync("add_vhost", name);
            await RabbitAsync("set_permissions", "-p", name, address.UserName, ".*", ".*", ".*");
        }
        finally
        {
            brokerInUse.Release();
        }
        return address.Uri.ToString();
    }

    public async Task WithoutBrokerAsync(Func<Task> action)
    {
        await brokerInUse.WaitAsync();
        try
        {
            await RabbitAsync("stop_app");
            await action();
        }
        finally
        {
            await RabbitAsync("start_app");
            brokerInUse.Release();
        }
    }

    public async Task RabbitAsync(params string[] command)
    {
        var result = await rabbit.ExecAsync(["rabbitmqctl", .. command]);
        Assert.True(result.ExitCode == 0, result.Stderr);
    }

    private string Connection(string database, string user, string password) =>
        new NpgsqlConnectionStringBuilder(postgres.GetConnectionString())
        {
            Database = database,
            Username = user,
            Password = password,
            MaxPoolSize = 40
        }.ConnectionString;
}

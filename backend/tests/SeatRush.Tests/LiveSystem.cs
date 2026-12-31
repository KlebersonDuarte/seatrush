using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using RabbitMQ.Client;
using SeatRush.Messages;
using SeatRush.Payments;
using SeatRush.Sales.Database;
using SeatRush.Worker;

namespace SeatRush.Tests;

public sealed class LiveSystem : ITestSystem, IAsyncDisposable
{
    private readonly ApiFixture fixture;
    private readonly string name;
    private readonly string broker;
    private readonly List<IHost> programs = [];

    private LiveSystem(ApiFixture fixture, string name, string broker, string holdTime)
    {
        this.fixture = fixture;
        this.name = name;
        this.broker = broker;
        Owner = NpgsqlDataSource.Create(fixture.OwnerOf(name));
        Api = fixture.CreateApi(fixture.AppOf(name), holdTime, paymentTime: holdTime);
    }

    public NpgsqlDataSource Owner { get; }

    public WebApplicationFactory<Program> Api { get; }

    public static async Task<LiveSystem> StartAsync(
        ApiFixture fixture, string holdTime = "00:05:00", bool programs = true)
    {
        var name = $"live_{Guid.NewGuid():N}";
        var broker = fixture.CreateBrokerAsync(name);
        DatabaseSetup.Migrate(await fixture.CreateDatabaseAsync(name));
        var system = new LiveSystem(fixture, name, await broker, holdTime);
        if (!programs) return system;
        await system.StartWorkerAsync();
        await system.StartSimulatorAsync();
        return system;
    }

    public Task<IHost> StartWorkerAsync() => StartAsync(services => services.AddSalesWorker());

    public Task<IHost> StartSimulatorAsync() => StartAsync(services => services.AddPaymentSimulator());

    public Task<HttpClient> BuyerAsync() => fixture.BuyerAsync(Api);

    public async Task<IConnection> ConnectAsync() =>
        await new ConnectionFactory { Uri = new(broker) }.CreateConnectionAsync();

    public Task LimitHoldingAsync(TimeSpan time) => fixture.RabbitAsync(
        "set_policy", "-p", name, "--apply-to", "queues", "holding", ".*",
        $$"""{"consumer-timeout":{{time.TotalMilliseconds}}}""");

    public MessageBroker CreateMessageBroker() => new(
        new ConfigurationBuilder().AddInMemoryCollection([new("ConnectionStrings:RabbitMq", broker)]).Build(),
        NullLogger<MessageBroker>.Instance);

    public async Task StopDatabaseAsync()
    {
        await fixture.PostgresAsync($"ALTER DATABASE {name} ALLOW_CONNECTIONS false");
        await fixture.PostgresAsync($"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '{name}'");
    }

    public async Task StartDatabaseAsync()
    {
        await fixture.PostgresAsync($"ALTER DATABASE {name} ALLOW_CONNECTIONS true");
        Owner.Clear();
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var program in programs)
        {
            await program.StopAsync();
            program.Dispose();
        }
        await Api.DisposeAsync();
        await Owner.DisposeAsync();
    }

    private async Task<IHost> StartAsync(Action<IServiceCollection> configure)
    {
        var builder = Host.CreateApplicationBuilder();
        builder.Logging.ClearProviders();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:SeatRush"] = fixture.AppOf(name),
            ["ConnectionStrings:RabbitMq"] = broker,
            ["Reservations:CleaningInterval"] = "00:00:01"
        });
        configure(builder.Services);
        var program = builder.Build();
        await program.StartAsync();
        programs.Add(program);
        return program;
    }
}

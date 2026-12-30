using DotNet.Testcontainers.Builders;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using SeatRush.Api.Database;
using SeatRush.Api.Reservations;
using Testcontainers.PostgreSql;

[assembly: AssemblyFixture(typeof(SeatRush.Api.Tests.ApiFixture))]

namespace SeatRush.Api.Tests;

public sealed class ApiFixture : IAsyncLifetime
{
    private readonly PostgreSqlContainer postgres = new PostgreSqlBuilder("postgres:18.7-alpine")
        .WithEnvironment("OWNER_PASSWORD", "owner-test")
        .WithEnvironment("APP_PASSWORD", "app-test")
        .WithResourceMapping(FilePath.Of("create-users.sh"), DirectoryPath.Of("/docker-entrypoint-initdb.d/"))
        .Build();

    public string OwnerConnection => Connection("seatrush_owner", "owner-test");

    public string AppConnection => Connection("seatrush_app", "app-test");

    public NpgsqlDataSource Owner { get; private set; } = null!;

    public WebApplicationFactory<Program> Api { get; private set; } = null!;

    public ReservationStore Store => Api.Services.GetRequiredService<ReservationStore>();

    public async ValueTask InitializeAsync()
    {
        await postgres.StartAsync();
        DatabaseSetup.Migrate(OwnerConnection);
        Owner = NpgsqlDataSource.Create(OwnerConnection);
        Api = CreateApi(cleaningInterval: "01:00:00");
    }

    public WebApplicationFactory<Program> CreateApi(
        string? connection = null, string holdTime = "00:05:00", string cleaningInterval = "00:00:05") =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(host =>
        {
            host.UseEnvironment("Production");
            host.UseSetting("ConnectionStrings:SeatRush", connection ?? AppConnection);
            host.UseSetting("Reservations:HoldTime", holdTime);
            host.UseSetting("Reservations:CleaningInterval", cleaningInterval);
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
        await postgres.DisposeAsync();
    }

    private string Connection(string user, string password) =>
        new NpgsqlConnectionStringBuilder(postgres.GetConnectionString())
        {
            Database = "seatrush",
            Username = user,
            Password = password,
            MaxPoolSize = 40
        }.ConnectionString;
}

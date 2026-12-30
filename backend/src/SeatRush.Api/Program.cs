using System.Text.Json;
using System.Text.Json.Serialization;
using Npgsql;
using SeatRush.Api;
using SeatRush.Api.Database;
using SeatRush.Api.Events;
using SeatRush.Api.Reservations;

var builder = WebApplication.CreateBuilder(args);

if (args is ["migrate"] or ["migrate", "--demo"])
{
    var owner = RequireConnection(builder.Configuration);
    DatabaseSetup.Migrate(owner);
    if (args.Length == 2) await DatabaseSetup.AddDemonstrationAsync(owner);
    return;
}

builder.WebHost.ConfigureKestrel(server =>
{
    server.AddServerHeader = false;
    server.Limits.MaxRequestBodySize = 16 * 1024;
});
builder.Services.AddSingleton(services =>
    NpgsqlDataSource.Create(RequireConnection(services.GetRequiredService<IConfiguration>())));
builder.Services.AddSingleton<EventCatalog>();
builder.Services.AddSingleton<ReservationStore>();
builder.Services.AddHostedService<ReservationCleaner>();
builder.Services.AddOptions<ReservationOptions>()
    .BindConfiguration("Reservations")
    .ValidateDataAnnotations()
    .ValidateOnStart();
builder.Services.AddProblemDetails(problems => problems.CustomizeProblemDetails = Problems.AddDefaultCode);
builder.Services.Configure<RouteHandlerOptions>(routes => routes.ThrowOnBadRequest = false);
builder.Services.AddExceptionHandler<DatabaseOutageHandler>();
builder.Services.ConfigureHttpJsonOptions(json =>
{
    json.SerializerOptions.RespectNullableAnnotations = true;
    json.SerializerOptions.RespectRequiredConstructorParameters = true;
    json.SerializerOptions.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.SnakeCaseLower, false));
});
builder.Services.AddHealthChecks().AddCheck<DatabaseCheck>("database", tags: ["ready"]);

var app = builder.Build();

app.UseExceptionHandler();
app.UseStatusCodePages();
app.MapHealthChecks("/health/live", new() { Predicate = _ => false });
app.MapHealthChecks("/health/ready", new() { Predicate = check => check.Tags.Contains("ready") });
var api = app.MapGroup("/api/v1");
api.MapEvents();
api.MapReservations();

app.Run();

static string RequireConnection(IConfiguration configuration) =>
    configuration.GetConnectionString("SeatRush")
    ?? throw new InvalidOperationException("ConnectionStrings:SeatRush is required.");

public partial class Program;

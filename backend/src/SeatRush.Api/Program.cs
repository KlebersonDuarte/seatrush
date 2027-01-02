using Microsoft.AspNetCore.Http.Connections;
using SeatRush.Api;
using SeatRush.Api.Database;
using SeatRush.Api.Events;
using SeatRush.Api.Lines;
using SeatRush.Api.Live;
using SeatRush.Api.Orders;
using SeatRush.Api.Organizers;
using SeatRush.Api.Reservations;
using SeatRush.Messages;
using SeatRush.Sales;
using SeatRush.Sales.Database;

var builder = WebApplication.CreateBuilder(args);

if (args is ["migrate"] or ["migrate", "--demo"])
{
    var owner = builder.Configuration.RequireDatabase();
    DatabaseSetup.Migrate(owner);
    if (args.Length == 2)
    {
        await OrganizerCommand.CreateWhenMissingAsync(builder.Configuration, DatabaseSetup.DemonstrationOrganizer);
        await DatabaseSetup.AddDemonstrationAsync(owner);
    }
    return;
}
if (args is ["organizer", var username])
{
    await OrganizerCommand.SaveAsync(builder.Configuration, username);
    return;
}

builder.WebHost.ConfigureKestrel(server =>
{
    server.AddServerHeader = false;
    server.Limits.MaxRequestBodySize = 16 * 1024;
});
builder.Services.AddSales();
builder.Services.AddLines();
builder.Services.AddOrganizers();
builder.Services.AddRequestLimits();
builder.Services.AddProblemDetails(problems => problems.CustomizeProblemDetails = Problems.AddDefaultCode);
builder.Services.Configure<RouteHandlerOptions>(routes => routes.ThrowOnBadRequest = false);
builder.Services.AddExceptionHandler<DatabaseOutageHandler>();
builder.Services.ConfigureHttpJsonOptions(json =>
{
    json.SerializerOptions.RespectNullableAnnotations = true;
    json.SerializerOptions.RespectRequiredConstructorParameters = true;
    json.SerializerOptions.Converters.Add(new StrictEnumConverter());
});
builder.Services.AddSingleton<LiveRooms>();
builder.Services.AddSignalR(hub =>
    {
        hub.MaximumReceiveMessageSize = 1024;
        hub.KeepAliveInterval = TimeSpan.FromSeconds(5);
        // Browsers let hidden tabs answer only once per minute.
        hub.ClientTimeoutInterval = TimeSpan.FromSeconds(90);
    })
    .AddJsonProtocol(json => json.PayloadSerializerOptions.Converters.Add(new StrictEnumConverter()));
builder.Services.AddHealthChecks().AddCheck<DatabaseCheck>("database", tags: ["ready"]);

var app = builder.Build();

app.Use((context, next) =>
{
    context.Response.OnStarting(() =>
    {
        context.Response.Headers.CacheControl = "no-store";
        context.Response.Headers.XContentTypeOptions = "nosniff";
        return Task.CompletedTask;
    });
    return next(context);
});
app.UseExceptionHandler();
app.UseStatusCodePages();
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.MapHealthChecks("/health/live", new() { Predicate = _ => false });
app.MapHealthChecks("/health/ready", new() { Predicate = check => check.Tags.Contains("ready") });
var api = app.MapGroup("/api/v1");
api.MapEvents();
api.MapLines();
api.MapReservations();
api.MapOrders();
app.MapHub<RoomHub>("/live/rooms", hub => hub.Transports = HttpTransportType.WebSockets);
app.MapOrganizers();
app.MapHub<LineHub>("/live/lines", hub => hub.Transports = HttpTransportType.WebSockets);

app.Run();

public partial class Program;

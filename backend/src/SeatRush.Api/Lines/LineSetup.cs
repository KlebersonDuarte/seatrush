using Microsoft.AspNetCore.Diagnostics;
using Microsoft.Extensions.Options;
using StackExchange.Redis;

namespace SeatRush.Api.Lines;

public static class LineSetup
{
    private const int Patience = 1_000;

    public static IServiceCollection AddLines(this IServiceCollection services)
    {
        services.AddOptions<LineOptions>()
            .BindConfiguration("Line")
            .Validate(options => options.IsValid(),
                "Line:PassKey needs at least 32 characters, and the times of the line go up to one hour.")
            .ValidateOnStart();
        return services
            .AddMemoryCache()
            .AddSingleton<IConnectionMultiplexer>(provider => Connect(provider.GetRequiredService<IConfiguration>()))
            .AddSingleton<EventDoors>()
            .AddHostedService<LineConnection>()
            .AddSingleton<WaitingLine>()
            .AddSingleton<LinePass>()
            .AddSingleton<LineGate>()
            .AddSingleton<LineReader>()
            .AddExceptionHandler<LineOutageHandler>();
    }

    private static ConnectionMultiplexer Connect(IConfiguration configuration)
    {
        var options = ConfigurationOptions.Parse(configuration.GetConnectionString("Redis")
            ?? throw new InvalidOperationException("ConnectionStrings:Redis is required."));
        options.AbortOnConnectFail = false;
        options.BacklogPolicy = BacklogPolicy.FailFast;
        options.AsyncTimeout = Patience;
        options.ConnectTimeout = 2_000;
        options.ReconnectRetryPolicy = new LinearRetry(1_000);
        return ConnectionMultiplexer.Connect(options);
    }
}

// Connects before the first visitor arrives, so that a crowd at the start does not wait for the connection.
public sealed class LineConnection(IConnectionMultiplexer redis, ILogger<LineConnection> logger) : BackgroundService
{
    protected override Task ExecuteAsync(CancellationToken stopping)
    {
        if (!redis.IsConnected) logger.LogWarning("Redis did not answer. The line is paused until it returns.");
        return Task.CompletedTask;
    }
}

public sealed class LineOutageHandler(ILogger<LineOutageHandler> logger) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(
        HttpContext context, Exception exception, CancellationToken cancellation)
    {
        if (exception is not LineUnavailableException) return false;

        logger.LogWarning("The line is unavailable: {Reason}", exception.InnerException?.Message);
        await Problems.Create(
            StatusCodes.Status503ServiceUnavailable, "line_unavailable",
            "The line is paused for a moment. Your place is kept.").ExecuteAsync(context);
        return true;
    }
}

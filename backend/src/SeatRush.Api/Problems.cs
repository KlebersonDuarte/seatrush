using Microsoft.AspNetCore.Diagnostics;
using Npgsql;

namespace SeatRush.Api;

public static class Problems
{
    public static IResult NotFound(string detail) => Create(StatusCodes.Status404NotFound, "not_found", detail);

    public static IResult InvalidRequest(string detail) =>
        Create(StatusCodes.Status400BadRequest, "invalid_request", detail);

    public static IResult Conflict(string code, string detail, params (string Name, object? Value)[] extensions) =>
        Create(StatusCodes.Status409Conflict, code, detail, extensions);

    public static IResult Create(
        int status, string code, string detail, params (string Name, object? Value)[] extensions)
    {
        var members = extensions.ToDictionary(extension => extension.Name, extension => extension.Value);
        members["code"] = code;
        return Results.Problem(detail, statusCode: status, extensions: members);
    }

    public static void AddDefaultCode(ProblemDetailsContext context) =>
        context.ProblemDetails.Extensions.TryAdd("code", context.ProblemDetails.Status switch
        {
            >= 500 => "unexpected_error",
            StatusCodes.Status404NotFound => "not_found",
            _ => "invalid_request"
        });
}

public sealed class DatabaseOutageHandler(ILogger<DatabaseOutageHandler> logger) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(
        HttpContext context, Exception exception, CancellationToken cancellation)
    {
        if (exception is not NpgsqlException { IsTransient: true }) return false;

        logger.LogWarning("The database is unavailable: {Reason}", exception.Message);
        await Problems.Create(
            StatusCodes.Status503ServiceUnavailable, "database_unavailable",
            "The sale is paused for a moment. Try again.").ExecuteAsync(context);
        return true;
    }
}

using System.Threading.RateLimiting;
using SeatRush.Api.Reservations;

namespace SeatRush.Api;

public static class RequestLimits
{
    private const int AtOnce = 40;
    private const int PerSecond = 4;

    public static IServiceCollection AddRequestLimits(this IServiceCollection services) =>
        services.AddRateLimiter(limiter =>
        {
            limiter.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(context =>
                !HttpMethods.IsGet(context.Request.Method) && BuyerSession.Read(context) is { } session
                    ? RateLimitPartition.GetTokenBucketLimiter(Convert.ToHexString(session.Buyer.Hash), _ => new()
                    {
                        TokenLimit = AtOnce,
                        TokensPerPeriod = PerSecond,
                        ReplenishmentPeriod = TimeSpan.FromSeconds(1)
                    })
                    : RateLimitPartition.GetNoLimiter(""));
            limiter.OnRejected = async (rejected, _) =>
            {
                rejected.HttpContext.Response.Headers.RetryAfter = "1";
                await Problems.Create(
                    StatusCodes.Status429TooManyRequests, "too_many_requests",
                    "Too many requests in a short time. Wait a few seconds and try again.")
                    .ExecuteAsync(rejected.HttpContext);
            };
        });
}

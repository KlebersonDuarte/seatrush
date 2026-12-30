using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace SeatRush.Api.Tests;

public static class ProblemAssert
{
    public static async Task<JsonElement> RefusedAsync(
        HttpResponseMessage response, HttpStatusCode status, string code)
    {
        Assert.Equal(status, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        var problem = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(code, problem.GetProperty("code").GetString());
        return problem;
    }
}

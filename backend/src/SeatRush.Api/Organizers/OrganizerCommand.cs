using Npgsql;
using SeatRush.Sales;
using SeatRush.Sales.Organizers;

namespace SeatRush.Api.Organizers;

public static class OrganizerCommand
{
    public static async Task SaveAsync(IConfiguration configuration, string username)
    {
        var password = configuration["Organizer:Password"]
            ?? throw new InvalidOperationException("Organizer:Password is required.");
        await using var database = NpgsqlDataSource.Create(configuration.RequireDatabase());
        using var accounts = new OrganizerAccounts(new OrganizerStore(database));
        await accounts.SavePasswordAsync(username, password, CancellationToken.None);
        Console.WriteLine($"Organizer {username} can sign in.");
    }
}

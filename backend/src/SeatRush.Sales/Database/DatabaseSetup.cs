using Dapper;
using DbUp;
using Npgsql;

namespace SeatRush.Sales.Database;

public static class DatabaseSetup
{
    public const string DemonstrationOrganizer = "demo";
    private const string ScriptFolder = "SeatRush.Api.Database.Scripts.";
    private const string DemonstrationScript = "Demonstration.sql";

    public static void Migrate(string connection)
    {
        var result = DeployChanges.To
            .PostgresqlDatabase(connection)
            .WithScriptsEmbeddedInAssembly(
                typeof(DatabaseSetup).Assembly, name => name.StartsWith(ScriptFolder, StringComparison.Ordinal))
            .WithTransactionPerScript()
            .LogToConsole()
            .Build()
            .PerformUpgrade();

        if (!result.Successful)
            throw new InvalidOperationException($"Migration {result.ErrorScript?.Name} failed.", result.Error);
    }

    public static async Task AddDemonstrationAsync(string connection)
    {
        await using var script = typeof(DatabaseSetup).Assembly.GetManifestResourceStream(DemonstrationScript)!;
        using var reader = new StreamReader(script);
        await using var database = new NpgsqlConnection(connection);
        await database.OpenAsync();
        await using var transaction = await database.BeginTransactionAsync();
        await database.ExecuteAsync(await reader.ReadToEndAsync(), transaction: transaction);
        await transaction.CommitAsync();
    }
}

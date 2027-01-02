using Dapper;
using Npgsql;

namespace SeatRush.Sales.Organizers;

public sealed record Organizer(Guid Id, string Username);

public sealed record Credentials(Guid Id, string PasswordHash);

public sealed class OrganizerStore(NpgsqlDataSource database)
{
    // Each attempt costs one interval. The name is refused while it owes more than the attempts it may do at once.
    public async Task<bool> CountAttemptAsync(
        string username, int atOnce, TimeSpan interval, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        return await connection.ExecuteScalarAsync<bool>(new CommandDefinition("""
            WITH forgotten AS (
                DELETE FROM sign_in_attempts WHERE username IN (
                    SELECT username FROM sign_in_attempts
                    WHERE forgotten_at <= clock_timestamp() AND username <> @username
                    LIMIT 100 FOR UPDATE SKIP LOCKED)
            ), counted AS (
                INSERT INTO sign_in_attempts AS a (username, forgotten_at) VALUES (@username, clock_timestamp() + @interval)
                ON CONFLICT (username) DO UPDATE
                    SET forgotten_at = greatest(a.forgotten_at, clock_timestamp()) + @interval
                    WHERE greatest(a.forgotten_at, clock_timestamp()) + @interval <= clock_timestamp() + @interval * @atOnce
                RETURNING 1
            )
            SELECT EXISTS (SELECT FROM counted)
            """, new { username, atOnce, interval }, cancellationToken: cancellation));
    }

    public async Task ForgetEndedAsync(CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        await connection.ExecuteAsync(new CommandDefinition("""
            DELETE FROM organizer_sessions WHERE expires_at <= now();
            DELETE FROM sign_in_attempts WHERE username IN (
                SELECT username FROM sign_in_attempts WHERE forgotten_at <= now() FOR UPDATE SKIP LOCKED)
            """, cancellationToken: cancellation));
    }

    public async Task<Credentials?> FindCredentialsAsync(string username, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        return await connection.QuerySingleOrDefaultAsync<Credentials>(new CommandDefinition(
            "SELECT id AS Id, password_hash AS PasswordHash FROM organizers WHERE username = @username",
            new { username }, cancellationToken: cancellation));
    }

    public async Task<Organizer?> FindBySessionAsync(byte[] codeHash, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        return await connection.QuerySingleOrDefaultAsync<Organizer>(new CommandDefinition("""
            SELECT o.id AS Id, o.username AS Username
            FROM organizer_sessions s JOIN organizers o ON o.id = s.organizer_id
            WHERE s.code_hash = @codeHash AND s.expires_at > statement_timestamp()
            """, new { codeHash }, cancellationToken: cancellation));
    }

    // The password is compared again, so that replacing it also refuses a sign-in that was already in progress.
    public async Task<bool> StartSessionAsync(
        Credentials credentials, byte[] codeHash, TimeSpan duration, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        return await connection.ExecuteAsync(new CommandDefinition("""
            WITH ended AS (DELETE FROM organizer_sessions WHERE expires_at <= now())
            INSERT INTO organizer_sessions (code_hash, organizer_id, expires_at)
            SELECT @codeHash, id, now() + @duration
            FROM organizers WHERE id = @Id AND password_hash = @PasswordHash
            """, new { codeHash, credentials.Id, credentials.PasswordHash, duration }, cancellationToken: cancellation)) > 0;
    }

    public async Task EndSessionAsync(byte[] codeHash, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        await connection.ExecuteAsync(new CommandDefinition(
            "DELETE FROM organizer_sessions WHERE code_hash = @codeHash", new { codeHash }, cancellationToken: cancellation));
    }

    public async Task SavePasswordAsync(string username, string passwordHash, CancellationToken cancellation)
    {
        await using var connection = await database.OpenConnectionAsync(cancellation);
        await using var transaction = await connection.BeginTransactionAsync(cancellation);
        var id = await connection.QuerySingleAsync<Guid>(new CommandDefinition("""
            INSERT INTO organizers (username, password_hash) VALUES (@username, @passwordHash)
            ON CONFLICT (username) DO UPDATE SET password_hash = excluded.password_hash
            RETURNING id
            """, new { username, passwordHash }, transaction, cancellationToken: cancellation));
        await connection.ExecuteAsync(new CommandDefinition(
            "DELETE FROM organizer_sessions WHERE organizer_id = @id", new { id }, transaction, cancellationToken: cancellation));
        await transaction.CommitAsync(cancellation);
    }
}

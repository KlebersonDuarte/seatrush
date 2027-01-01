using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using SeatRush.Sales.Events;
using SeatRush.Sales.Orders;
using SeatRush.Sales.Organizers;
using SeatRush.Sales.Reservations;

namespace SeatRush.Sales;

public static class SalesSetup
{
    public static IServiceCollection AddSales(this IServiceCollection services)
    {
        services.AddOptions<ReservationOptions>()
            .BindConfiguration("Reservations")
            .Validate(options => options.IsValid(), "Reservation times go from one second to one hour.")
            .ValidateOnStart();
        return services
            .AddSingleton(provider =>
                NpgsqlDataSource.Create(provider.GetRequiredService<IConfiguration>().RequireDatabase()))
            .AddSingleton<EventCatalog>()
            .AddSingleton<ReservationStore>()
            .AddSingleton<PaymentStore>()
            .AddSingleton<OrderStore>()
            .AddSingleton<OrganizerStore>()
            .AddSingleton<OwnEventStore>();
    }

    public static string RequireDatabase(this IConfiguration configuration) =>
        configuration.GetConnectionString("SeatRush")
        ?? throw new InvalidOperationException("ConnectionStrings:SeatRush is required.");
}

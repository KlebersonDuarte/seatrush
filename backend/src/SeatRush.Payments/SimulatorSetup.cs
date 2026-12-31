using Microsoft.Extensions.DependencyInjection;
using SeatRush.Messages;

namespace SeatRush.Payments;

public static class SimulatorSetup
{
    public static IServiceCollection AddPaymentSimulator(this IServiceCollection services) => services
        .AddSingleton<MessageBroker>()
        .AddHostedService<PaymentSimulator>()
        .AddHostedService<LatePaymentSimulator>();
}

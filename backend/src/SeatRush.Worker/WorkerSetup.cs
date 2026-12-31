using Microsoft.Extensions.DependencyInjection;
using SeatRush.Messages;
using SeatRush.Sales;

namespace SeatRush.Worker;

public static class WorkerSetup
{
    public static IServiceCollection AddSalesWorker(this IServiceCollection services) => services
        .AddSales()
        .AddSingleton<MessageBroker>()
        .AddHostedService<RequestSender>()
        .AddHostedService<AnswerReceiver>()
        .AddHostedService<ReservationCleaner>()
        .AddHostedService<PersonalDataEraser>();
}

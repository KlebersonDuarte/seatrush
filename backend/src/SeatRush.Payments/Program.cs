using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using SeatRush.Messages;
using SeatRush.Payments;

var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddSingleton<MessageBroker>().AddHostedService<PaymentSimulator>();
builder.Build().Run();

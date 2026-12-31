using Microsoft.Extensions.Hosting;
using SeatRush.Payments;

var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddPaymentSimulator();
builder.Build().Run();

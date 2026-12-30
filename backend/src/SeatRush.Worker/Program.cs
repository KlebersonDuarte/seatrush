using Microsoft.Extensions.Hosting;
using SeatRush.Worker;

var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddSalesWorker();
builder.Build().Run();

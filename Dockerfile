FROM mcr.microsoft.com/dotnet/sdk:10.0.405-noble AS build
WORKDIR /source
COPY backend/global.json backend/Directory.Build.props ./
COPY backend/src/SeatRush.Api/SeatRush.Api.csproj backend/src/SeatRush.Api/packages.lock.json src/SeatRush.Api/
RUN dotnet restore src/SeatRush.Api --locked-mode
COPY backend/src/ src/
RUN dotnet publish src/SeatRush.Api --no-restore -c Release -o /app

FROM mcr.microsoft.com/dotnet/aspnet:10.0.16-noble-chiseled
WORKDIR /app
COPY --from=build /app ./
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "SeatRush.Api.dll"]

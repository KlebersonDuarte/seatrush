FROM --platform=$BUILDPLATFORM mcr.microsoft.com/dotnet/sdk:10.0.405-noble AS build
WORKDIR /source
ARG TARGETARCH
COPY backend/global.json backend/Directory.Build.props ./
COPY backend/src/SeatRush.Api/SeatRush.Api.csproj backend/src/SeatRush.Api/packages.lock.json src/SeatRush.Api/
COPY backend/src/SeatRush.Messages/SeatRush.Messages.csproj backend/src/SeatRush.Messages/packages.lock.json src/SeatRush.Messages/
COPY backend/src/SeatRush.Payments/SeatRush.Payments.csproj backend/src/SeatRush.Payments/packages.lock.json src/SeatRush.Payments/
COPY backend/src/SeatRush.Sales/SeatRush.Sales.csproj backend/src/SeatRush.Sales/packages.lock.json src/SeatRush.Sales/
COPY backend/src/SeatRush.Worker/SeatRush.Worker.csproj backend/src/SeatRush.Worker/packages.lock.json src/SeatRush.Worker/
RUN dotnet restore src/SeatRush.Api --locked-mode -p:PublishReadyToRun=true \
    && dotnet restore src/SeatRush.Worker --locked-mode \
    && dotnet restore src/SeatRush.Payments --locked-mode
COPY backend/src/ src/
# The API is already compiled for the processor, so a new copy keeps up with the crowd from its first second.
RUN dotnet publish src/SeatRush.Api --no-restore -c Release -o /api \
        -r linux-$(echo "$TARGETARCH" | sed s/amd64/x64/) --self-contained false -p:PublishReadyToRun=true \
    && dotnet publish src/SeatRush.Worker --no-restore -c Release -o /worker \
    && dotnet publish src/SeatRush.Payments --no-restore -c Release -o /payments

FROM mcr.microsoft.com/dotnet/runtime:10.0.16-noble-chiseled AS worker
WORKDIR /app
COPY --from=build /worker ./
USER $APP_UID
ENTRYPOINT ["dotnet", "SeatRush.Worker.dll"]

FROM mcr.microsoft.com/dotnet/runtime:10.0.16-noble-chiseled AS payments
WORKDIR /app
COPY --from=build /payments ./
USER $APP_UID
ENTRYPOINT ["dotnet", "SeatRush.Payments.dll"]

FROM mcr.microsoft.com/dotnet/aspnet:10.0.16-noble-chiseled AS api
WORKDIR /app
COPY --from=build /api ./
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "SeatRush.Api.dll"]

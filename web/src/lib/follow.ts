import {
  HttpTransportType,
  type HubConnection,
  HubConnectionBuilder,
  HubConnectionState,
  LogLevel,
} from '@microsoft/signalr';

const RETRY = 2_000;
const SILENCE = 12_000;

interface Listener<T> {
  onUpdate: (update: T) => void;
  onLost: () => void;
  onEnd: () => void;
}

export function follow<T>(address: string, eventId: string, { onUpdate, onLost, onEnd }: Listener<T>) {
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let connection: HubConnection | undefined;

  const tryLater = () => {
    if (stopped) return;
    onLost();
    clearTimeout(retry);
    retry = setTimeout(connect, RETRY);
  };

  const connect = async () => {
    clearTimeout(retry);
    if (stopped || (connection && connection.state !== HubConnectionState.Disconnected)) return;
    const current = new HubConnectionBuilder()
      .withUrl(address, { skipNegotiation: true, transport: HttpTransportType.WebSockets })
      .withServerTimeout(SILENCE)
      .configureLogging(LogLevel.None)
      .build();
    connection = current;
    current.onclose(tryLater);
    try {
      await current.start();
      if (stopped) return void current.stop();
      current.stream<T>('Watch', eventId).subscribe({
        next: (update) => {
          if (!stopped) onUpdate(update);
        },
        error: () => void current.stop(),
        complete: () => {
          if (!stopped) onEnd();
          stopped = true;
          void current.stop();
        },
      });
    } catch {
      tryLater();
    }
  };

  void connect();
  window.addEventListener('online', connect);
  return () => {
    stopped = true;
    clearTimeout(retry);
    window.removeEventListener('online', connect);
    void connection?.stop();
  };
}

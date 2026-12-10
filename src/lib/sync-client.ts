import { getApiBaseUrl } from './api';
import { getMobilePlatform, getOrCreateDeviceId } from './mobile';

export type SyncConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

export interface WorkspaceUpdateMessage {
  type: 'workspace:updated';
  householdId: number;
  eventType: string;
  entityType: string;
  entityId: number | null;
  actorUid: string;
  sourceDeviceId: string | null;
  syncVersion?: number;
  timestamp: string;
}

export interface SyncClientOptions {
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
  getHouseholdId: () => number | null | undefined;
  onStatusChange: (status: SyncConnectionStatus) => void;
  onWorkspaceUpdated: (event: WorkspaceUpdateMessage) => void;
  onDeviceRevoked: () => void;
  onSyncAck?: (info: { syncVersion?: number; serverTime?: string }) => void;
}

export function resolveSyncWebSocketUrl(): string {
  const base = getApiBaseUrl();
  const origin =
    base || (typeof window !== 'undefined' ? window.location.origin : '');
  if (!origin) return '';

  try {
    const parsed = new URL(origin);
    parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    parsed.pathname = '/ws/sync';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export class MoPlaScSyncClient {
  private ws: WebSocket | null = null;
  private disposed = false;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private retryAttempt = 0;
  private readonly options: SyncClientOptions;

  constructor(options: SyncClientOptions) {
    this.options = options;
  }

  connect(): void {
    if (this.disposed) return;
    if (typeof WebSocket === 'undefined') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.options.onStatusChange('offline');
      return;
    }

    const wsUrl = resolveSyncWebSocketUrl();
    if (!wsUrl) return;

    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.onerror = null;
        this.ws.onmessage = null;
        this.ws.onopen = null;
        this.ws.close(1000, 'Reconnecting');
      } catch {
        // Ignore cleanup errors
      }
      this.ws = null;
    }

    this.options.onStatusChange(this.retryAttempt > 0 ? 'reconnecting' : 'connecting');

    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;

    socket.onopen = () => {
      if (this.disposed || this.ws !== socket) return;
      void this.authenticateSocket(socket);
    };

    socket.onmessage = (event) => {
      if (this.disposed || this.ws !== socket) return;
      try {
        const msg = JSON.parse(String(event.data || '{}')) as Record<string, unknown>;
        if (msg.type === 'auth:ok') {
          this.retryAttempt = 0;
          this.options.onStatusChange('live');
          this.options.onSyncAck?.({
            syncVersion: typeof msg.syncVersion === 'number' ? msg.syncVersion : undefined,
            serverTime: typeof msg.serverTime === 'string' ? msg.serverTime : undefined,
          });
          this.startHeartbeat();
        } else if (msg.type === 'workspace:updated') {
          this.options.onWorkspaceUpdated(msg as unknown as WorkspaceUpdateMessage);
        } else if (msg.type === 'device:revoked') {
          this.disposed = true;
          this.clearTimers();
          this.options.onDeviceRevoked();
        } else if (msg.type === 'auth:error') {
          socket.close(4001, 'Auth rejected');
        }
      } catch {
        // Ignore malformed frames
      }
    };

    socket.onerror = () => {
      // Handled in onclose
    };

    socket.onclose = (ev) => {
      this.clearHeartbeat();
      if (this.ws === socket) {
        this.ws = null;
      }
      if (this.disposed) return;

      if (ev.code === 4003) {
        this.disposed = true;
        this.options.onDeviceRevoked();
        return;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.options.onStatusChange('offline');
        return;
      }
      this.scheduleReconnect();
    };
  }

  private async authenticateSocket(socket: WebSocket): Promise<void> {
    try {
      const [token, deviceId] = await Promise.all([
        this.options.getIdToken(false),
        getOrCreateDeviceId(),
      ]);
      if (this.disposed || this.ws !== socket || socket.readyState !== WebSocket.OPEN) {
        return;
      }
      socket.send(
        JSON.stringify({
          type: 'auth',
          token,
          deviceId,
          platform: getMobilePlatform(),
          householdId: this.options.getHouseholdId() ?? undefined,
        })
      );
    } catch {
      if (!this.disposed && socket.readyState === WebSocket.OPEN) {
        socket.close(4001, 'Token unavailable');
      }
    }
  }

  switchHousehold(householdId: number): void {
    if (this.disposed) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'switch_household', householdId }));
    } else {
      this.reconnectNow();
    }
  }

  reconnectNow(): void {
    if (this.disposed) return;
    this.retryAttempt = 0;
    this.connect();
  }

  private startHeartbeat(): void {
    this.clearHeartbeat();
    this.pingTimer = window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'ping' }));
      }
    }, 25000);
  }

  private scheduleReconnect(): void {
    if (this.disposed) return;
    this.clearTimers();
    this.options.onStatusChange('reconnecting');
    const delayMs = Math.min(30000, 1000 * Math.pow(2, Math.min(this.retryAttempt, 5)));
    this.retryAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      if (!this.disposed) {
        this.connect();
      }
    }, delayMs);
  }

  private clearHeartbeat(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearHeartbeat();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  close(): void {
    this.disposed = true;
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close(1000, 'Client closed');
      } catch {
        // Ignore
      }
      this.ws = null;
    }
  }
}

import type { Server as HttpServer } from 'http';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { WebSocket, WebSocketServer } from 'ws';
import { adminAuth } from './firebase-admin.ts';
import { getOrCreateUserAndWorkspace } from '../db/repository.ts';
import {
  getHouseholdSyncStatus,
  isDeviceSessionRevoked,
  normalizePlatform,
} from '../db/sync-repository.ts';

export type TokenVerifier = (token: string) => Promise<DecodedIdToken>;

interface ClientSession {
  ws: WebSocket;
  uid: string;
  email: string;
  householdId: number;
  deviceId: string;
  platform: 'web' | 'android' | 'ios';
  isAlive: boolean;
}

export interface WorkspaceSyncEvent {
  householdId: number;
  eventType: string;
  entityType: string;
  entityId?: number | null;
  actorUid: string;
  sourceDeviceId?: string | null;
  syncVersion?: number;
}

export interface SyncHub {
  broadcastHouseholdEvent: (event: WorkspaceSyncEvent) => Promise<void>;
  disconnectRevokedDevice: (uid: string, deviceId: string) => void;
  getConnectedClientCount: (householdId?: number) => number;
  close: () => Promise<void>;
}

export function attachSyncHub(
  httpServer: HttpServer,
  options?: { verifyToken?: TokenVerifier }
): SyncHub {
  const verifyToken: TokenVerifier =
    options?.verifyToken || ((token: string) => adminAuth.verifyIdToken(token));

  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<ClientSession>();

  const sendJson = (ws: WebSocket, payload: unknown) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const host = request.headers.host || 'localhost';
      const parsed = new URL(request.url || '/', `http://${host}`);
      if (parsed.pathname !== '/ws/sync') {
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    let session: ClientSession | null = null;
    let closed = false;

    const authTimeout = setTimeout(() => {
      if (!session && !closed && ws.readyState === WebSocket.OPEN) {
        sendJson(ws, { type: 'auth:error', error: 'Authentication timeout' });
        ws.close(4001, 'Authentication timeout');
      }
    }, 6000);
    authTimeout.unref();

    ws.on('pong', () => {
      if (session) session.isAlive = true;
    });

    ws.on('message', async (rawData) => {
      try {
        const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
        if (text.length > 16384) return;
        const msg = JSON.parse(text) as Record<string, unknown>;

        if (msg.type === 'ping') {
          sendJson(ws, { type: 'pong', serverTime: new Date().toISOString() });
          return;
        }

        if (msg.type === 'auth') {
          const token = typeof msg.token === 'string' ? msg.token.trim() : '';
          const deviceId =
            typeof msg.deviceId === 'string' && msg.deviceId.trim()
              ? msg.deviceId.trim().slice(0, 128)
              : 'unknown-device';
          const platform = normalizePlatform(msg.platform);
          const requestedHouseholdId =
            typeof msg.householdId === 'number' && Number.isInteger(msg.householdId) && msg.householdId > 0
              ? msg.householdId
              : undefined;

          if (!token) {
            sendJson(ws, { type: 'auth:error', error: 'Missing authentication token' });
            ws.close(4001, 'Unauthorized');
            return;
          }

          const decoded = await verifyToken(token);
          if (await isDeviceSessionRevoked(decoded.uid, deviceId, decoded.auth_time)) {
            sendJson(ws, { type: 'device:revoked', deviceId });
            ws.close(4003, 'Device revoked');
            return;
          }

          const email = decoded.email || `${decoded.uid}@moplasc.local`;
          const ctx = await getOrCreateUserAndWorkspace(
            decoded.uid,
            email,
            decoded.name,
            requestedHouseholdId
          );

          if (session) {
            clients.delete(session);
          }

          session = {
            ws,
            uid: decoded.uid,
            email,
            householdId: ctx.householdId,
            deviceId,
            platform,
            isAlive: true,
          };
          clients.add(session);
          clearTimeout(authTimeout);

          const syncStatus = await getHouseholdSyncStatus(ctx.householdId);
          sendJson(ws, {
            type: 'auth:ok',
            householdId: ctx.householdId,
            deviceId,
            syncVersion: syncStatus.syncVersion,
            serverTime: syncStatus.serverTime,
          });
          return;
        }

        if (msg.type === 'switch_household' && session) {
          const nextHouseholdId =
            typeof msg.householdId === 'number' && Number.isInteger(msg.householdId) && msg.householdId > 0
              ? msg.householdId
              : undefined;
          const ctx = await getOrCreateUserAndWorkspace(
            session.uid,
            session.email,
            undefined,
            nextHouseholdId
          );
          session.householdId = ctx.householdId;
          const syncStatus = await getHouseholdSyncStatus(ctx.householdId);
          sendJson(ws, {
            type: 'household:switched',
            householdId: ctx.householdId,
            syncVersion: syncStatus.syncVersion,
            serverTime: syncStatus.serverTime,
          });
        }
      } catch {
        if (!session) {
          sendJson(ws, { type: 'auth:error', error: 'Invalid authentication token' });
          ws.close(4001, 'Unauthorized');
        }
      }
    });

    ws.on('close', () => {
      closed = true;
      clearTimeout(authTimeout);
      if (session) {
        clients.delete(session);
        session = null;
      }
    });
  });

  const heartbeatInterval = setInterval(() => {
    for (const client of clients) {
      if (!client.isAlive) {
        clients.delete(client);
        client.ws.terminate();
        continue;
      }
      client.isAlive = false;
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.ping();
      }
    }
  }, 30000);
  heartbeatInterval.unref();

  return {
    async broadcastHouseholdEvent(event: WorkspaceSyncEvent) {
      let syncVersion = event.syncVersion;
      if (syncVersion === undefined) {
        try {
          const status = await getHouseholdSyncStatus(event.householdId);
          syncVersion = status.syncVersion;
        } catch {
          syncVersion = undefined;
        }
      }

      const frame = {
        type: 'workspace:updated',
        householdId: event.householdId,
        eventType: event.eventType,
        entityType: event.entityType,
        entityId: event.entityId ?? null,
        actorUid: event.actorUid,
        sourceDeviceId: event.sourceDeviceId ?? null,
        syncVersion,
        timestamp: new Date().toISOString(),
      };

      for (const client of clients) {
        if (client.householdId === event.householdId && client.ws.readyState === WebSocket.OPEN) {
          sendJson(client.ws, frame);
        }
      }
    },

    disconnectRevokedDevice(uid: string, deviceId: string) {
      for (const client of clients) {
        if (client.uid === uid && client.deviceId === deviceId) {
          sendJson(client.ws, { type: 'device:revoked', deviceId });
          client.ws.close(4003, 'Device session revoked');
          clients.delete(client);
        }
      }
    },

    getConnectedClientCount(householdId?: number) {
      if (householdId === undefined) return clients.size;
      let count = 0;
      for (const c of clients) {
        if (c.householdId === householdId) count += 1;
      }
      return count;
    },

    async close() {
      clearInterval(heartbeatInterval);
      for (const client of clients) {
        client.ws.terminate();
      }
      clients.clear();
      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
    },
  };
}

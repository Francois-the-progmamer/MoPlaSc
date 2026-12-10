import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { deviceSessions, financialAuditLogs, households } from './schema.ts';

export type DevicePlatform = 'web' | 'android' | 'ios';

export interface AuditContext {
  deviceId?: string | null;
  platform?: string | null;
}

type DbExecutor = Pick<typeof db, 'update' | 'insert' | 'select'>;

export function normalizePlatform(raw: unknown): DevicePlatform {
  if (raw === 'android' || raw === 'ios' || raw === 'web') return raw;
  return 'web';
}

export async function bumpHouseholdSyncVersion(
  executor: DbExecutor,
  householdId: number
): Promise<number> {
  const [updated] = await executor
    .update(households)
    .set({
      syncVersion: sql`${households.syncVersion} + 1`,
    })
    .where(eq(households.id, householdId))
    .returning({ syncVersion: households.syncVersion });

  return updated?.syncVersion ?? 1;
}

export async function recordAuditLog(
  executor: DbExecutor,
  entry: {
    householdId: number;
    actorUid: string;
    deviceId?: string | null;
    platform?: string | null;
    entityType: string;
    entityId?: number | null;
    action: string;
    summary: string;
    before?: unknown;
    after?: unknown;
  }
) {
  await executor.insert(financialAuditLogs).values({
    householdId: entry.householdId,
    actorUid: entry.actorUid,
    deviceId: entry.deviceId ? entry.deviceId.slice(0, 128) : null,
    platform: normalizePlatform(entry.platform),
    entityType: entry.entityType.slice(0, 40),
    entityId: entry.entityId ?? null,
    action: entry.action.slice(0, 40),
    summary: entry.summary.slice(0, 240),
    beforeJson: entry.before !== undefined ? JSON.stringify(entry.before).slice(0, 4000) : null,
    afterJson: entry.after !== undefined ? JSON.stringify(entry.after).slice(0, 4000) : null,
  });
}

export async function listAuditLogs(householdId: number, actorUid: string, limit = 40) {
  return db
    .select()
    .from(financialAuditLogs)
    .where(
      and(
        eq(financialAuditLogs.householdId, householdId),
        eq(financialAuditLogs.actorUid, actorUid)
      )
    )
    .orderBy(desc(financialAuditLogs.id))
    .limit(Math.min(100, Math.max(1, limit)));
}

export async function getHouseholdSyncStatus(householdId: number) {
  const [row] = await db
    .select({
      id: households.id,
      syncVersion: households.syncVersion,
    })
    .from(households)
    .where(eq(households.id, householdId))
    .limit(1);

  return {
    householdId,
    syncVersion: row?.syncVersion ?? 1,
    serverTime: new Date().toISOString(),
  };
}

export async function registerOrTouchDeviceSession(
  uid: string,
  input: {
    deviceId: string;
    deviceName: string;
    platform: DevicePlatform;
    appVersion?: string;
    pushToken?: string | null;
    authTimeSec?: number;
  }
) {
  const cleanDeviceId = input.deviceId.trim().slice(0, 128);
  const cleanName = input.deviceName.trim().slice(0, 80) || `${input.platform.toUpperCase()} Device`;
  const cleanAppVersion = (input.appVersion || '1.0.0').trim().slice(0, 32);

  const [existing] = await db
    .select()
    .from(deviceSessions)
    .where(and(eq(deviceSessions.uid, uid), eq(deviceSessions.deviceId, cleanDeviceId)))
    .limit(1);

  if (existing) {
    if (existing.revokedAt) {
      const tokenIssuedAtMs = (input.authTimeSec ?? 0) * 1000;
      if (tokenIssuedAtMs <= existing.revokedAt.getTime()) {
        return { session: existing, revoked: true as const };
      }
    }

    const [updated] = await db
      .update(deviceSessions)
      .set({
        deviceName: cleanName,
        platform: input.platform,
        appVersion: cleanAppVersion,
        ...(input.pushToken !== undefined ? { pushToken: input.pushToken } : {}),
        lastSeenAt: new Date(),
        revokedAt: null,
      })
      .where(eq(deviceSessions.id, existing.id))
      .returning();

    return { session: updated, revoked: false as const };
  }

  const [created] = await db
    .insert(deviceSessions)
    .values({
      uid,
      deviceId: cleanDeviceId,
      deviceName: cleanName,
      platform: input.platform,
      appVersion: cleanAppVersion,
      pushToken: input.pushToken ?? null,
      lastSeenAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [deviceSessions.uid, deviceSessions.deviceId],
      set: {
        deviceName: cleanName,
        platform: input.platform,
        appVersion: cleanAppVersion,
        lastSeenAt: new Date(),
      },
    })
    .returning();

  return { session: created, revoked: false as const };
}

export async function listDeviceSessions(uid: string) {
  return db
    .select()
    .from(deviceSessions)
    .where(and(eq(deviceSessions.uid, uid), isNull(deviceSessions.revokedAt)))
    .orderBy(desc(deviceSessions.lastSeenAt), desc(deviceSessions.id));
}

export async function revokeDeviceSession(uid: string, deviceId: string) {
  const cleanDeviceId = deviceId.trim().slice(0, 128);
  const [updated] = await db
    .update(deviceSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(deviceSessions.uid, uid), eq(deviceSessions.deviceId, cleanDeviceId)))
    .returning();

  return updated ?? null;
}

export async function isDeviceSessionRevoked(
  uid: string,
  deviceId: string,
  authTimeSec?: number
): Promise<boolean> {
  const cleanDeviceId = deviceId.trim().slice(0, 128);
  if (!cleanDeviceId) return false;

  const [row] = await db
    .select({ revokedAt: deviceSessions.revokedAt })
    .from(deviceSessions)
    .where(and(eq(deviceSessions.uid, uid), eq(deviceSessions.deviceId, cleanDeviceId)))
    .limit(1);

  if (!row || !row.revokedAt) return false;
  if (authTimeSec && authTimeSec * 1000 > row.revokedAt.getTime()) {
    return false;
  }
  return true;
}

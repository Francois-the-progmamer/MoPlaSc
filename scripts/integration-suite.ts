import 'dotenv/config';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { inArray, like } from 'drizzle-orm';
import { db, createPool } from '../src/db/index.ts';
import {
  apiIdempotencyKeys,
  deviceSessions,
  households,
  users,
} from '../src/db/schema.ts';
import { computeWorkspacePosition } from '../src/lib/financial-metrics.ts';
import type { TokenVerifier } from '../src/middleware/auth.ts';
import type { WorkspaceData } from '../src/types/finance.ts';

process.env.MOPLASC_NO_AUTOSTART = 'true';
process.env.MOPLASC_AI_RATE_LIMIT = '4';

interface DeviceCredentials {
  uid: string;
  email: string;
  name: string;
  token: string;
  deviceId: string;
  platform: 'web' | 'android' | 'ios';
}

interface WsEventMessage {
  type: string;
  householdId?: number;
  eventType?: string;
  entityType?: string;
  entityId?: number | null;
  actorUid?: string;
  sourceDeviceId?: string | null;
  reason?: string;
  syncVersion?: number;
}

class TestWsClient {
  private ws: WebSocket;
  private messages: WsEventMessage[] = [];
  private closedInfo: { code: number; reason: string } | null = null;
  private waiters: Array<{
    predicate: (msg: WsEventMessage) => boolean;
    resolve: (msg: WsEventMessage) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  private closeWaiters: Array<{
    resolve: (info: { code: number; reason: string }) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (raw) => {
      try {
        const parsed = JSON.parse(raw.toString()) as WsEventMessage;
        this.messages.push(parsed);
        for (let i = this.waiters.length - 1; i >= 0; i -= 1) {
          const waiter = this.waiters[i];
          if (waiter.predicate(parsed)) {
            clearTimeout(waiter.timer);
            this.waiters.splice(i, 1);
            waiter.resolve(parsed);
          }
        }
      } catch {
        // Ignore non-JSON frame
      }
    });

    ws.on('close', (code, reason) => {
      const info = { code, reason: reason.toString() };
      this.closedInfo = info;
      for (const cw of this.closeWaiters.splice(0)) {
        clearTimeout(cw.timer);
        cw.resolve(info);
      }
    });
  }

  static async connectAndAuth(
    wsUrl: string,
    creds: DeviceCredentials,
    householdId: number
  ): Promise<TestWsClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`WS connect timeout for ${creds.platform}`)), 5000);
      ws.once('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    const client = new TestWsClient(ws);
    ws.send(
      JSON.stringify({
        type: 'auth',
        token: creds.token,
        deviceId: creds.deviceId,
        platform: creds.platform,
        householdId,
      })
    );
    const ack = await client.waitFor((m) => m.type === 'auth:ok', 5000);
    assert.equal(ack.householdId, householdId);
    return client;
  }

  clearMessages() {
    this.messages.length = 0;
  }

  waitFor(predicate: (msg: WsEventMessage) => boolean, timeoutMs = 5000): Promise<WsEventMessage> {
    const existing = this.messages.find(predicate);
    if (existing) {
      return Promise.resolve(existing);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.resolve === resolve);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for WebSocket message after ${timeoutMs}ms`));
      }, timeoutMs);
      this.waiters.push({ predicate, resolve, reject, timer });
    });
  }

  waitForClose(timeoutMs = 5000): Promise<{ code: number; reason: string }> {
    if (this.closedInfo) {
      return Promise.resolve(this.closedInfo);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for WebSocket close after ${timeoutMs}ms`));
      }, timeoutMs);
      this.closeWaiters.push({ resolve, reject, timer });
    });
  }

  close() {
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close();
    }
  }
}

async function apiRequest<T = unknown>(
  baseUrl: string,
  path: string,
  creds: DeviceCredentials,
  options: {
    method?: string;
    body?: unknown;
    householdId?: number;
    idempotencyKey?: string;
    origin?: string;
  } = {}
): Promise<{ status: number; headers: Headers; data: T }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${creds.token}`,
    'X-Device-Id': creds.deviceId,
    'X-Device-Platform': creds.platform,
  };
  if (options.householdId !== undefined) {
    headers['X-Household-Id'] = String(options.householdId);
  }
  if (options.idempotencyKey) {
    headers['X-Idempotency-Key'] = options.idempotencyKey;
  }
  if (options.origin) {
    headers.Origin = options.origin;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, headers: res.headers, data: data as T };
}

async function main() {
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const authTimeBase = Math.floor(Date.now() / 1000) - 60;

  const uidA = `it-user-a-${runId}`;
  const uidB = `it-user-b-${runId}`;
  const uidC = `it-user-c-${runId}`;
  const uidRate = `it-rate-${runId}`;

  const tokenRegistry = new Map<
    string,
    { uid: string; email: string; name: string; auth_time: number }
  >([
    [`tok-a-${runId}`, { uid: uidA, email: `a-${runId}@moplasc.test`, name: 'Alice Owner', auth_time: authTimeBase }],
    [`tok-b-${runId}`, { uid: uidB, email: `b-${runId}@moplasc.test`, name: 'Bob Outsider', auth_time: authTimeBase }],
    [`tok-c-${runId}`, { uid: uidC, email: `c-${runId}@moplasc.test`, name: 'Claire Viewer', auth_time: authTimeBase }],
    [`tok-r-${runId}`, { uid: uidRate, email: `rate-${runId}@moplasc.test`, name: 'Rate Tester', auth_time: authTimeBase }],
  ]);

  const verifyToken: TokenVerifier = async (token: string) => {
    const entry = tokenRegistry.get(token);
    if (!entry) {
      throw new Error('Invalid synthetic integration token');
    }
    return {
      ...entry,
      aud: 'moplasc-test',
      exp: authTimeBase + 3600,
      iat: authTimeBase,
      iss: 'https://securetoken.google.com/moplasc-test',
      sub: entry.uid,
      firebase: {
        identities: { email: [entry.email] },
        sign_in_provider: 'password',
      },
    };
  };

  const { createMoPlaScApp } = await import('../server.ts');
  const { httpServer } = await createMoPlaScApp({ verifyToken, attachFrontend: false });

  await new Promise<void>((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = httpServer.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws/sync`;

  const devWebA: DeviceCredentials = {
    uid: uidA,
    email: `a-${runId}@moplasc.test`,
    name: 'Alice Owner',
    token: `tok-a-${runId}`,
    deviceId: `dev-web-${runId}`,
    platform: 'web',
  };
  const devAndroidA: DeviceCredentials = {
    uid: uidA,
    email: `a-${runId}@moplasc.test`,
    name: 'Alice Owner',
    token: `tok-a-${runId}`,
    deviceId: `dev-android-${runId}`,
    platform: 'android',
  };
  const devIosA: DeviceCredentials = {
    uid: uidA,
    email: `a-${runId}@moplasc.test`,
    name: 'Alice Owner',
    token: `tok-a-${runId}`,
    deviceId: `dev-ios-${runId}`,
    platform: 'ios',
  };
  const devBob: DeviceCredentials = {
    uid: uidB,
    email: `b-${runId}@moplasc.test`,
    name: 'Bob Outsider',
    token: `tok-b-${runId}`,
    deviceId: `dev-bob-${runId}`,
    platform: 'web',
  };
  const devClaire: DeviceCredentials = {
    uid: uidC,
    email: `c-${runId}@moplasc.test`,
    name: 'Claire Viewer',
    token: `tok-c-${runId}`,
    deviceId: `dev-claire-${runId}`,
    platform: 'android',
  };
  const devRate: DeviceCredentials = {
    uid: uidRate,
    email: `rate-${runId}@moplasc.test`,
    name: 'Rate Tester',
    token: `tok-r-${runId}`,
    deviceId: `dev-rate-${runId}`,
    platform: 'web',
  };

  const createdHouseholdIds = new Set<number>();
  const wsClients: TestWsClient[] = [];
  const results: Array<{ scenario: string; passed: boolean; details: string }> = [];

  try {
    // Health & CORS preflight check for Capacitor origins
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const corsPreflight = await fetch(`${baseUrl}/api/workspace`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'capacitor://localhost',
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.equal(corsPreflight.status, 204);
    assert.equal(corsPreflight.headers.get('access-control-allow-origin'), 'capacitor://localhost');

    // Bootstrap User A workspace & register 3 devices (Web, Android, iOS)
    const wsInitRes = await apiRequest<WorkspaceData>(baseUrl, '/api/workspace', devWebA);
    assert.equal(wsInitRes.status, 200);
    const householdAId = wsInitRes.data.household.id;
    createdHouseholdIds.add(householdAId);

    for (const dev of [devWebA, devAndroidA, devIosA]) {
      const regRes = await apiRequest(baseUrl, '/api/devices/register', dev, {
        method: 'POST',
        body: {
          deviceId: dev.deviceId,
          deviceName: `Test ${dev.platform}`,
          platform: dev.platform,
          appVersion: '1.0.0',
        },
      });
      assert.equal(regRes.status, 200);
    }

    // Create baseline Personal Checking Account (100,000 RWF) & Savings Transfer Target (50,000 RWF)
    const accMainRes = await apiRequest<{ id: number; balance: string }>(
      baseUrl,
      '/api/accounts',
      devWebA,
      {
        method: 'POST',
        householdId: householdAId,
        body: {
          name: 'BK Everyday',
          institution: 'Bank of Kigali',
          type: 'checking',
          mask: '1001',
          balance: 100000,
          currency: 'RWF',
          isShared: false,
        },
      }
    );
    assert.equal(accMainRes.status, 201);
    const accMainId = accMainRes.data.id;

    const accSecondRes = await apiRequest<{ id: number; balance: string }>(
      baseUrl,
      '/api/accounts',
      devWebA,
      {
        method: 'POST',
        householdId: householdAId,
        body: {
          name: 'MTN MoMo Pocket',
          institution: 'MTN Rwanda',
          type: 'mobile_money',
          mask: '2002',
          balance: 50000,
          currency: 'RWF',
          isShared: false,
        },
      }
    );
    assert.equal(accSecondRes.status, 201);
    const accSecondId = accSecondRes.data.id;

    const expenseCat = wsInitRes.data.categories.find((c) => c.type === 'expense');
    const incomeCat = wsInitRes.data.categories.find((c) => c.type === 'income');
    const todayIso = new Date().toISOString().slice(0, 10);
    const monthKey = todayIso.slice(0, 7);

    // Connect 3 live WebSocket sync clients (Web, Android, iOS)
    const wsWeb = await TestWsClient.connectAndAuth(wsUrl, devWebA, householdAId);
    const wsAndroid = await TestWsClient.connectAndAuth(wsUrl, devAndroidA, householdAId);
    const wsIos = await TestWsClient.connectAndAuth(wsUrl, devIosA, householdAId);
    wsClients.push(wsWeb, wsAndroid, wsIos);

    // -------------------------------------------------------------------------
    // SCENARIO 1: Record Expense on Android -> Sync to Web & iOS
    // -------------------------------------------------------------------------
    wsWeb.clearMessages();
    wsIos.clearMessages();
    const s1TxRes = await apiRequest<{ id: number; version: number; amount: string }>(
      baseUrl,
      '/api/transactions',
      devAndroidA,
      {
        method: 'POST',
        householdId: householdAId,
        idempotencyKey: `s1-${runId}`,
        body: {
          accountId: accMainId,
          categoryId: expenseCat?.id ?? null,
          type: 'expense',
          amount: 25000,
          merchant: 'Simba Supermarket',
          date: todayIso,
          status: 'cleared',
          scope: 'personal',
        },
      }
    );
    assert.equal(s1TxRes.status, 201);
    const txExpenseId = s1TxRes.data.id;

    const [s1WebEvent, s1IosEvent] = await Promise.all([
      wsWeb.waitFor((m) => m.type === 'workspace:updated' && m.eventType === 'transaction:created'),
      wsIos.waitFor((m) => m.type === 'workspace:updated' && m.eventType === 'transaction:created'),
    ]);
    assert.equal(s1WebEvent.entityId, txExpenseId);
    assert.equal(s1IosEvent.entityId, txExpenseId);

    const [s1WebData, s1IosData] = await Promise.all([
      apiRequest<WorkspaceData>(baseUrl, '/api/workspace', devWebA, { householdId: householdAId }),
      apiRequest<WorkspaceData>(baseUrl, '/api/workspace', devIosA, { householdId: householdAId }),
    ]);
    const balAfterS1Web = Number(s1WebData.data.accounts.find((a) => a.id === accMainId)?.balance);
    const balAfterS1Ios = Number(s1IosData.data.accounts.find((a) => a.id === accMainId)?.balance);
    assert.equal(balAfterS1Web, 75000);
    assert.equal(balAfterS1Ios, 75000);
    assert.ok(s1WebData.data.transactions.some((t) => t.id === txExpenseId));
    assert.ok(s1IosData.data.transactions.some((t) => t.id === txExpenseId));
    results.push({
      scenario: '1. Record expense on Android -> Web & iOS sync',
      passed: true,
      details: `tx#${txExpenseId} (-25,000 RWF) broadcast to Web & iOS; balance=75,000 RWF everywhere`,
    });

    // -------------------------------------------------------------------------
    // SCENARIO 2: Record Income on Web -> Sync to Android & iOS
    // -------------------------------------------------------------------------
    wsAndroid.clearMessages();
    wsIos.clearMessages();
    const s2IncomeRes = await apiRequest<{ id: number }>(
      baseUrl,
      '/api/transactions',
      devWebA,
      {
        method: 'POST',
        householdId: householdAId,
        idempotencyKey: `s2-${runId}`,
        body: {
          accountId: accMainId,
          categoryId: incomeCat?.id ?? null,
          type: 'income',
          amount: 120000,
          merchant: 'Client Consulting Retainer',
          date: todayIso,
          status: 'cleared',
          scope: 'personal',
        },
      }
    );
    assert.equal(s2IncomeRes.status, 201);
    const txIncomeId = s2IncomeRes.data.id;

    await Promise.all([
      wsAndroid.waitFor((m) => m.type === 'workspace:updated' && m.entityId === txIncomeId),
      wsIos.waitFor((m) => m.type === 'workspace:updated' && m.entityId === txIncomeId),
    ]);

    const s2AndroidData = await apiRequest<WorkspaceData>(baseUrl, '/api/workspace', devAndroidA, {
      householdId: householdAId,
    });
    assert.equal(Number(s2AndroidData.data.accounts.find((a) => a.id === accMainId)?.balance), 195000);
    results.push({
      scenario: '2. Record income on Web -> Android & iOS sync',
      passed: true,
      details: `tx#${txIncomeId} (+120,000 RWF) pushed to Android & iOS; balance=195,000 RWF`,
    });

    // -------------------------------------------------------------------------
    // SCENARIO 3: Edit Transaction on iOS -> Propagates + Version + Audit Log
    // -------------------------------------------------------------------------
    wsWeb.clearMessages();
    wsAndroid.clearMessages();
    const s3PatchRes = await apiRequest<{ id: number; version: number; amount: string }>(
      baseUrl,
      `/api/transactions/${txExpenseId}`,
      devIosA,
      {
        method: 'PATCH',
        householdId: householdAId,
        body: {
          accountId: accMainId,
          categoryId: expenseCat?.id ?? null,
          type: 'expense',
          amount: 30000,
          merchant: 'Simba Supermarket (Edited iOS)',
          date: todayIso,
          status: 'cleared',
          scope: 'personal',
          expectedVersion: 1,
        },
      }
    );
    assert.equal(s3PatchRes.status, 200);
    assert.equal(s3PatchRes.data.version, 2);

    await Promise.all([
      wsWeb.waitFor((m) => m.type === 'workspace:updated' && m.eventType === 'transaction:updated'),
      wsAndroid.waitFor((m) => m.type === 'workspace:updated' && m.eventType === 'transaction:updated'),
    ]);

    const [s3WebData, auditRes] = await Promise.all([
      apiRequest<WorkspaceData>(baseUrl, '/api/workspace', devWebA, { householdId: householdAId }),
      apiRequest<{ logs: Array<{ entityType: string; action: string; platform: string; entityId: number }> }>(
        baseUrl,
        '/api/audit-logs',
        devWebA,
        { householdId: householdAId }
      ),
    ]);
    assert.equal(Number(s3WebData.data.accounts.find((a) => a.id === accMainId)?.balance), 190000);
    assert.ok(
      auditRes.data.logs.some(
        (log) =>
          log.entityType === 'transaction' &&
          log.action === 'update' &&
          log.platform === 'ios' &&
          log.entityId === txExpenseId
      )
    );
    results.push({
      scenario: '3. Edit transaction on iOS -> propagates & audits',
      passed: true,
      details: `tx#${txExpenseId} updated 25k->30k (v1->v2), balance=190,000 RWF, iOS audit log recorded`,
    });

    // -------------------------------------------------------------------------
    // SCENARIO 4: Record Debt Repayment on Android -> Syncs Across Platforms
    // -------------------------------------------------------------------------
    const contactRes = await apiRequest<{ id: number }>(baseUrl, '/api/contacts', devAndroidA, {
      method: 'POST',
      householdId: householdAId,
      body: {
        name: 'Jean Paul',
        phone: '+250788000111',
        relationship: 'colleague',
        scope: 'personal',
      },
    });
    assert.equal(contactRes.status, 201);

    const debtRes = await apiRequest<{ id: number; remainingAmount: string }>(
      baseUrl,
      '/api/debts',
      devAndroidA,
      {
        method: 'POST',
        householdId: householdAId,
        body: {
          contactId: contactRes.data.id,
          title: 'Equipment Loan',
          direction: 'owed_by_me',
          principalAmount: 100000,
          currency: 'RWF',
          agreementDate: todayIso,
          dueDate: todayIso,
          linkedAccountId: accMainId,
          scope: 'personal',
        },
      }
    );
    assert.equal(debtRes.status, 201);
    const debtId = debtRes.data.id;

    wsWeb.clearMessages();
    wsIos.clearMessages();
    const payRes = await apiRequest(baseUrl, `/api/debts/${debtId}/payments`, devAndroidA, {
      method: 'POST',
      householdId: householdAId,
      idempotencyKey: `s4-${runId}`,
      body: {
        amount: 40000,
        paymentDate: todayIso,
        method: 'momo',
        accountId: accMainId,
        recordLedgerTransaction: true,
      },
    });
    assert.equal(payRes.status, 201);

    await Promise.all([
      wsWeb.waitFor((m) => m.type === 'workspace:updated' && m.eventType === 'debt_payment:created'),
      wsIos.waitFor((m) => m.type === 'workspace:updated' && m.eventType === 'debt_payment:created'),
    ]);

    const s4IosData = await apiRequest<WorkspaceData>(baseUrl, '/api/workspace', devIosA, {
      householdId: householdAId,
    });
    const syncedDebt = s4IosData.data.debts.find((d) => d.id === debtId);
    assert.equal(Number(syncedDebt?.remainingAmount), 60000);
    assert.equal(syncedDebt?.status, 'partially_paid');
    // Balance reduced by 40,000 ledger repayment: 190,000 -> 150,000
    assert.equal(Number(s4IosData.data.accounts.find((a) => a.id === accMainId)?.balance), 150000);
    results.push({
      scenario: '4. Debt repayment on Android -> updates debt & ledger everywhere',
      passed: true,
      details: `debt#${debtId} 100k->60k remaining (partially_paid); balance=150,000 RWF on iOS & Web`,
    });

    // -------------------------------------------------------------------------
    // SCENARIO 5: Create Savings Goal (+ Contribute) on Web -> Appears on Mobile
    // -------------------------------------------------------------------------
    wsAndroid.clearMessages();
    wsIos.clearMessages();
    const goalRes = await apiRequest<{ id: number }>(baseUrl, '/api/goals', devWebA, {
      method: 'POST',
      householdId: householdAId,
      idempotencyKey: `s5-create-${runId}`,
      body: {
        title: 'Emergency Reserve',
        targetAmount: 500000,
        currentAmount: 0,
        targetDate: todayIso,
        priority: 'high',
        scope: 'personal',
      },
    });
    assert.equal(goalRes.status, 201);
    const goalId = goalRes.data.id;

    const contribRes = await apiRequest(baseUrl, `/api/goals/${goalId}/contribute`, devWebA, {
      method: 'POST',
      householdId: householdAId,
      idempotencyKey: `s5-contrib-${runId}`,
      body: { amount: 75000 },
    });
    assert.equal(contribRes.status, 200);

    await Promise.all([
      wsAndroid.waitFor((m) => m.type === 'workspace:updated' && m.eventType === 'goal:updated'),
      wsIos.waitFor((m) => m.type === 'workspace:updated' && m.eventType === 'goal:updated'),
    ]);

    const s5MobileData = await apiRequest<WorkspaceData>(baseUrl, '/api/workspace', devAndroidA, {
      householdId: householdAId,
    });
    const syncedGoal = s5MobileData.data.goals.find((g) => g.id === goalId);
    assert.equal(Number(syncedGoal?.currentAmount), 75000);
    results.push({
      scenario: '5. Savings goal creation & contribution on Web -> mobile sync',
      passed: true,
      details: `goal#${goalId} Emergency Reserve (75,000 / 500,000 RWF) visible on Android & iOS`,
    });

    // -------------------------------------------------------------------------
    // SCENARIO 6: Conflict Resolution (Stale expectedVersion -> 409 VERSION_CONFLICT)
    // -------------------------------------------------------------------------
    const conflictRes = await apiRequest<{ code: string; serverRecord?: { version?: number; amount?: string } }>(
      baseUrl,
      `/api/transactions/${txExpenseId}`,
      devAndroidA,
      {
        method: 'PATCH',
        householdId: householdAId,
        body: {
          accountId: accMainId,
          categoryId: expenseCat?.id ?? null,
          type: 'expense',
          amount: 99999,
          merchant: 'Stale Overwrite Attempt',
          date: todayIso,
          status: 'cleared',
          scope: 'personal',
          expectedVersion: 1, // Stale! Already updated to v2 in Scenario 3
        },
      }
    );
    assert.equal(conflictRes.status, 409);
    assert.equal(conflictRes.data.code, 'VERSION_CONFLICT');
    assert.equal(conflictRes.data.serverRecord?.version, 2);
    assert.equal(Number(conflictRes.data.serverRecord?.amount), 30000);
    results.push({
      scenario: '6. Conflict resolution (optimistic locking)',
      passed: true,
      details: 'Stale expectedVersion=1 returned 409 VERSION_CONFLICT with serverRecord v2 intact',
    });

    // -------------------------------------------------------------------------
    // SCENARIO 7: Offline Queued Transaction Reconnect Flush
    // -------------------------------------------------------------------------
    wsAndroid.close();
    await wsAndroid.waitForClose(3000);
    const offlineQueueItem = {
      idempotencyKey: `offline-queue-${runId}`,
      path: '/api/transactions',
      method: 'POST',
      householdId: householdAId,
      body: {
        accountId: accMainId,
        categoryId: expenseCat?.id ?? null,
        type: 'expense',
        amount: 15000,
        merchant: 'Offline Moto Fare',
        date: todayIso,
        status: 'cleared',
        scope: 'personal',
      },
    };

    // Simulate reconnect: reconnect Android WS, check /api/sync/status, and flush queue
    const wsAndroidReconnected = await TestWsClient.connectAndAuth(wsUrl, devAndroidA, householdAId);
    wsClients.push(wsAndroidReconnected);
    wsWeb.clearMessages();

    const statusBeforeFlush = await apiRequest<{ syncVersion: number }>(
      baseUrl,
      '/api/sync/status',
      devAndroidA,
      { householdId: householdAId }
    );
    assert.equal(statusBeforeFlush.status, 200);

    const flushRes = await apiRequest<{ id: number }>(
      baseUrl,
      offlineQueueItem.path,
      devAndroidA,
      {
        method: offlineQueueItem.method,
        householdId: offlineQueueItem.householdId,
        idempotencyKey: offlineQueueItem.idempotencyKey,
        body: offlineQueueItem.body,
      }
    );
    assert.equal(flushRes.status, 201);
    const offlineTxId = flushRes.data.id;

    await wsWeb.waitFor((m) => m.type === 'workspace:updated' && m.entityId === offlineTxId);
    const statusAfterFlush = await apiRequest<{ syncVersion: number }>(
      baseUrl,
      '/api/sync/status',
      devWebA,
      { householdId: householdAId }
    );
    assert.ok(statusAfterFlush.data.syncVersion > statusBeforeFlush.data.syncVersion);
    results.push({
      scenario: '7. Offline queued transaction reconnect flush',
      passed: true,
      details: `Reconnected Android flushed queued tx#${offlineTxId} (-15,000 RWF); syncVersion ${statusBeforeFlush.data.syncVersion}->${statusAfterFlush.data.syncVersion}`,
    });

    // -------------------------------------------------------------------------
    // SCENARIO 8: Duplicate Prevention & Failed-Sync Recovery
    // -------------------------------------------------------------------------
    const replayRes = await apiRequest<{ id: number }>(
      baseUrl,
      offlineQueueItem.path,
      devAndroidA,
      {
        method: offlineQueueItem.method,
        householdId: offlineQueueItem.householdId,
        idempotencyKey: offlineQueueItem.idempotencyKey,
        body: offlineQueueItem.body,
      }
    );
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.headers.get('x-idempotent-replay'), 'true');
    assert.equal(replayRes.data.id, offlineTxId);

    const invalidRes = await apiRequest(baseUrl, '/api/transactions', devAndroidA, {
      method: 'POST',
      householdId: householdAId,
      body: {
        accountId: accMainId,
        type: 'expense',
        amount: -500,
        merchant: 'Invalid Negative Tx',
      },
    });
    assert.equal(invalidRes.status, 400);

    const s8CheckData = await apiRequest<WorkspaceData>(baseUrl, '/api/workspace', devWebA, {
      householdId: householdAId,
    });
    // Balance should be 150,000 - 15,000 (once only!) = 135,000
    assert.equal(Number(s8CheckData.data.accounts.find((a) => a.id === accMainId)?.balance), 135000);
    results.push({
      scenario: '8. Duplicate prevention & failed-sync recovery',
      passed: true,
      details: 'Replay returned X-Idempotent-Replay: true (same tx ID); invalid payload returned 400 with balance preserved at 135,000 RWF',
    });

    // -------------------------------------------------------------------------
    // SCENARIO 9: Security, Privacy Isolation, Device Revocation & Rate Limiting
    // -------------------------------------------------------------------------
    // 9a: Cross-user isolation (Bob cannot access Alice's workspace or records)
    const bobWsInit = await apiRequest<WorkspaceData>(baseUrl, '/api/workspace', devBob);
    assert.equal(bobWsInit.status, 200);
    createdHouseholdIds.add(bobWsInit.data.household.id);
    assert.notEqual(bobWsInit.data.household.id, householdAId);

    const bobCrossWs = await apiRequest<WorkspaceData>(baseUrl, '/api/workspace', devBob, {
      householdId: householdAId,
    });
    assert.equal(bobCrossWs.status, 200);
    assert.notEqual(bobCrossWs.data.household.id, householdAId);

    const bobMutateAliceTx = await apiRequest(
      baseUrl,
      `/api/transactions/${txExpenseId}`,
      devBob,
      { method: 'DELETE', householdId: householdAId }
    );
    assert.equal(bobMutateAliceTx.status, 404);

    // 9b: Private vs Shared household scope isolation (Claire invited as viewer)
    const inviteRes = await apiRequest<{ id: number }>(baseUrl, '/api/household/members', devWebA, {
      method: 'POST',
      householdId: householdAId,
      body: {
        name: 'Claire Viewer',
        email: devClaire.email,
        role: 'viewer',
        monthlyAllowance: 0,
      },
    });
    assert.equal(inviteRes.status, 201);
    const claireWsBoot = await apiRequest<WorkspaceData>(baseUrl, '/api/workspace', devClaire);
    createdHouseholdIds.add(claireWsBoot.data.household.id);
    const acceptRes = await apiRequest(
      baseUrl,
      `/api/invitations/${inviteRes.data.id}/respond`,
      devClaire,
      { method: 'POST', body: { accept: true } }
    );
    assert.equal(acceptRes.status, 200);

    const sharedAccRes = await apiRequest<{ id: number }>(baseUrl, '/api/accounts', devWebA, {
      method: 'POST',
      householdId: householdAId,
      body: {
        name: 'Family Joint Wallet',
        institution: 'Equity Bank',
        type: 'checking',
        mask: '9999',
        balance: 20000,
        currency: 'RWF',
        isShared: true,
      },
    });
    assert.equal(sharedAccRes.status, 201);

    const claireViewAliceWs = await apiRequest<WorkspaceData>(baseUrl, '/api/workspace', devClaire, {
      householdId: householdAId,
    });
    assert.equal(claireViewAliceWs.status, 200);
    assert.equal(claireViewAliceWs.data.household.id, householdAId);
    assert.ok(claireViewAliceWs.data.accounts.some((a) => a.id === sharedAccRes.data.id));
    assert.ok(!claireViewAliceWs.data.accounts.some((a) => a.id === accMainId));
    assert.ok(!claireViewAliceWs.data.transactions.some((t) => t.id === txExpenseId));
    assert.ok(!claireViewAliceWs.data.auditLogs?.some((l) => l.actorUid === uidA));

    // 9c: Remote device revocation for iOS
    const iosRevokedClosePromise = wsIos.waitForClose(5000);
    const iosRevokedMsgPromise = wsIos.waitFor((m) => m.type === 'device:revoked', 5000);
    const revokeRes = await apiRequest<{ revoked: boolean }>(
      baseUrl,
      `/api/devices/${encodeURIComponent(devIosA.deviceId)}/revoke`,
      devWebA,
      { method: 'POST', householdId: householdAId }
    );
    assert.equal(revokeRes.status, 200);
    assert.equal(revokeRes.data.revoked, true);

    const [revokedMsg, closedInfo] = await Promise.all([
      iosRevokedMsgPromise,
      iosRevokedClosePromise,
    ]);
    assert.equal(revokedMsg.type, 'device:revoked');
    assert.equal(closedInfo.code, 4003);

    const iosAfterRevoke = await apiRequest<{ code: string }>(
      baseUrl,
      '/api/workspace',
      devIosA,
      { householdId: householdAId }
    );
    assert.equal(iosAfterRevoke.status, 401);
    assert.equal(iosAfterRevoke.data.code, 'DEVICE_REVOKED');

    // 9d: AI Rate limiting (limit=4 for uidRate -> 5th returns 429 RATE_LIMITED)
    const rateBoot = await apiRequest<WorkspaceData>(baseUrl, '/api/workspace', devRate);
    createdHouseholdIds.add(rateBoot.data.household.id);
    for (let i = 1; i <= 4; i += 1) {
      const r = await apiRequest(baseUrl, '/api/assistant/chat', devRate, {
        method: 'POST',
        body: {}, // triggers validation 400 AFTER aiLimiter increments
      });
      assert.equal(r.status, 400);
      assert.equal(r.headers.get('x-ratelimit-limit'), '4');
      assert.equal(r.headers.get('x-ratelimit-remaining'), String(4 - i));
    }
    const rateLimitedRes = await apiRequest<{ code: string }>(
      baseUrl,
      '/api/assistant/chat',
      devRate,
      { method: 'POST', body: {} }
    );
    assert.equal(rateLimitedRes.status, 429);
    assert.equal(rateLimitedRes.data.code, 'RATE_LIMITED');

    results.push({
      scenario: '9. Security, privacy isolation, device revocation & rate limiting',
      passed: true,
      details:
        'Cross-user access blocked (404); viewer cannot read private personal accounts/tx/auditLogs; iOS revoked -> WS close 4003 + HTTP 401 DEVICE_REVOKED; 5th AI call hit 429 RATE_LIMITED',
    });

    // -------------------------------------------------------------------------
    // SCENARIO 10: Financial Position Calculation Parity Across Platforms
    // -------------------------------------------------------------------------
    // Add pending income (200k), pending expense (50k), cleared transfer (10k Main -> Second),
    // and active reservation (40k on Main).
    const pendingInRes = await apiRequest(baseUrl, '/api/transactions', devWebA, {
      method: 'POST',
      householdId: householdAId,
      body: {
        accountId: accMainId,
        categoryId: incomeCat?.id ?? null,
        type: 'income',
        amount: 200000,
        merchant: 'Scheduled Month-End Salary',
        date: todayIso,
        status: 'pending',
        scope: 'personal',
      },
    });
    assert.equal(pendingInRes.status, 201);

    const pendingOutRes = await apiRequest(baseUrl, '/api/transactions', devAndroidA, {
      method: 'POST',
      householdId: householdAId,
      body: {
        accountId: accMainId,
        categoryId: expenseCat?.id ?? null,
        type: 'expense',
        amount: 50000,
        merchant: 'Pending Utility Bill',
        date: todayIso,
        status: 'pending',
        scope: 'personal',
      },
    });
    assert.equal(pendingOutRes.status, 201);

    const transferRes = await apiRequest(baseUrl, '/api/transactions', devWebA, {
      method: 'POST',
      householdId: householdAId,
      body: {
        accountId: accMainId,
        toAccountId: accSecondId,
        type: 'transfer',
        amount: 10000,
        merchant: 'Top up MoMo',
        date: todayIso,
        status: 'cleared',
        scope: 'personal',
      },
    });
    assert.equal(transferRes.status, 201);

    const reservationRes = await apiRequest(baseUrl, '/api/reservations', devAndroidA, {
      method: 'POST',
      householdId: householdAId,
      body: {
        accountId: accMainId,
        title: 'Rent Reserve',
        purpose: 'rent',
        amount: 40000,
        dueDate: todayIso,
        scope: 'personal',
      },
    });
    assert.equal(reservationRes.status, 201);

    const [finalWeb, finalAndroid] = await Promise.all([
      apiRequest<WorkspaceData>(baseUrl, '/api/workspace', devWebA, { householdId: householdAId }),
      apiRequest<WorkspaceData>(baseUrl, '/api/workspace', devAndroidA, { householdId: householdAId }),
    ]);

    const posWeb = computeWorkspacePosition(
      {
        accounts: finalWeb.data.accounts,
        reservations: finalWeb.data.reservations,
        debts: finalWeb.data.debts,
        transactions: finalWeb.data.transactions,
        displayCurrency: 'RWF',
      },
      monthKey
    );
    const posAndroid = computeWorkspacePosition(
      {
        accounts: finalAndroid.data.accounts,
        reservations: finalAndroid.data.reservations,
        debts: finalAndroid.data.debts,
        transactions: finalAndroid.data.transactions,
        displayCurrency: 'RWF',
      },
      monthKey
    );

    // Main=125,000 + Second=60,000 + Shared=20,000 => 205,000 assets (pending excluded!)
    // Reserved=40,000 => availableLiquidFunds=165,000
    // Cleared Income=120,000 (transfer & pending excluded); Cleared Expenses=30k+40k(repayment)+15k=85,000
    assert.equal(posWeb.assets, 205000);
    assert.equal(posWeb.activeReserved, 40000);
    assert.equal(posWeb.availableLiquidFunds, 165000);
    assert.equal(posWeb.pendingInflows, 200000);
    assert.equal(posWeb.pendingOutflows, 50000);
    assert.equal(posWeb.monthlyIncome, 120000);
    assert.equal(posWeb.monthlyExpenses, 85000);
    assert.equal(posWeb.owedByMe, 60000);

    assert.equal(posAndroid.assets, posWeb.assets);
    assert.equal(posAndroid.availableLiquidFunds, posWeb.availableLiquidFunds);
    assert.equal(posAndroid.pendingInflows, posWeb.pendingInflows);
    assert.equal(posAndroid.pendingOutflows, posWeb.pendingOutflows);
    assert.equal(posAndroid.monthlyIncome, posWeb.monthlyIncome);
    assert.equal(posAndroid.monthlyExpenses, posWeb.monthlyExpenses);
    assert.equal(posAndroid.owedByMe, posWeb.owedByMe);

    results.push({
      scenario: '10. Financial position calculation parity',
      passed: true,
      details:
        'Web & Android matched identically: assets=205,000, reserved=40,000, safeToSpend=165,000, pendingIn=200,000, pendingOut=50,000, income=120,000, expenses=85,000',
    });

    console.log('\n=== MOPLASC 10-SCENARIO INTEGRATION SUITE SUMMARY ===');
    for (const r of results) {
      console.log(`PASS | ${r.scenario}\n     | ${r.details}`);
    }
    console.log(`\nALL ${results.length}/10 SCENARIOS PASSED.`);
  } finally {
    for (const c of wsClients) {
      c.close();
    }
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));

    // Clean up only synthetic test rows created during this suite run
    try {
      const testUids = [uidA, uidB, uidC, uidRate];
      const testDeviceIds = [
        devWebA.deviceId,
        devAndroidA.deviceId,
        devIosA.deviceId,
        devBob.deviceId,
        devClaire.deviceId,
        devRate.deviceId,
      ];
      if (createdHouseholdIds.size > 0) {
        await db.delete(households).where(inArray(households.id, Array.from(createdHouseholdIds)));
      }
      await db.delete(deviceSessions).where(inArray(deviceSessions.deviceId, testDeviceIds));
      await db.delete(apiIdempotencyKeys).where(like(apiIdempotencyKeys.cacheKey, `%${runId}%`));
      await db.delete(users).where(inArray(users.uid, testUids));
    } catch (cleanupErr) {
      console.error('Warning during synthetic test row cleanup:', cleanupErr);
    }

    try {
      await createPool().end();
    } catch {
      // Ignore pool shutdown error
    }
  }
}

main().catch((err) => {
  console.error('\nINTEGRATION SUITE FAILED:', err);
  process.exit(1);
});

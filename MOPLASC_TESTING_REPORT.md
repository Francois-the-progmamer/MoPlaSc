# MoPlaSc Three-Platform Integration & Security Testing Report

## 1. Environment & Scope
- **Platforms Covered:** Shared Web App (`web`), Capacitor 8 Android (`com.moplasc.app` / `android`), Capacitor 8 iOS (`com.moplasc.app` / `ios`)
- **Backend & Database:** Express HTTP + WebSocket Hub (`/ws/sync`) + Cloud SQL PostgreSQL (`drizzle-orm`) + Firebase Auth token verification pipeline (`src/middleware/auth.ts`)
- **Automated Integration Suite:** `scripts/integration-suite.ts` executed live against `createMoPlaScApp` bound to ephemeral localhost port with live Cloud SQL database and 3 simultaneous authenticated WebSocket clients (`web`, `android`, `ios`)

---

## 2. 10-Scenario Real Integration Test Results (`npx tsx scripts/integration-suite.ts`)

| # | Scenario | Status | Verified Behavior |
|---|----------|--------|-------------------|
| 1 | Record expense on Android -> Web & iOS sync | **PASS** | `POST /api/transactions` (`-25,000 RWF`) persisted in PostgreSQL, broadcast `workspace:updated` (`transaction:created`) to Web & iOS WebSockets, and reflected identically (`75,000 RWF`) across all platforms |
| 2 | Record income on Web -> Android & iOS sync | **PASS** | `POST /api/transactions` (`+120,000 RWF`) pushed via `/ws/sync` to Android & iOS clients with identical `195,000 RWF` balances |
| 3 | Edit transaction on iOS -> propagates & audits | **PASS** | `PATCH /api/transactions/:id` (`25,000 -> 30,000`, `expectedVersion: 1`) incremented row version (`1 -> 2`), adjusted balance (`190,000 RWF`), logged `entityType: 'transaction', action: 'update', platform: 'ios'` in `financial_audit_logs`, and pushed update to Web & Android |
| 4 | Debt repayment on Android -> updates debt & ledger | **PASS** | `POST /api/debts/:id/payments` (`40,000 RWF`, `recordLedgerTransaction: true`) updated `remainingAmount` (`100,000 -> 60,000 RWF`, `partially_paid`), created ledger expense (`150,000 RWF`), and synced via WS to Web & iOS |
| 5 | Savings goal creation & contribution on Web | **PASS** | `POST /api/goals` + `POST /api/goals/:id/contribute` (`75,000 / 500,000 RWF`) pushed via WS and verified identically on Android & iOS |
| 6 | Conflict resolution (optimistic locking) | **PASS** | Editing the updated transaction with stale `expectedVersion: 1` returned HTTP `409 VERSION_CONFLICT` with canonical `serverRecord` (`version: 2`, `30,000 RWF`) without corrupting newer state |
| 7 | Offline queued transaction reconnect flush | **PASS** | Simulated Android offline draft (`-15,000 RWF`) flushed on reconnect with `X-Idempotency-Key`, incremented `households.syncVersion` (`10 -> 11`), and broadcast to Web |
| 8 | Duplicate prevention & failed-sync recovery | **PASS** | Replaying the identical `POST /api/transactions` + `X-Idempotency-Key` returned HTTP `200` with `X-Idempotent-Replay: true` and the original transaction ID without double-deducting; invalid payload (`-500`) returned `400` leaving balance intact (`135,000 RWF`) |
| 9 | Cross-user/private isolation, revocation & rate limit | **PASS** | Outsider UID received `404` on foreign mutations and could not load foreign workspaces; invited `viewer` saw only `shared` accounts/records (zero private `personal` accounts/tx/auditLogs); revoking iOS session closed WS with code `4003` (`device:revoked`) and caused subsequent iOS HTTP calls to return `401 DEVICE_REVOKED`; 5th consecutive `/api/assistant/chat` call hit `429 RATE_LIMITED` with `X-RateLimit-*` headers |
| 10 | Financial position calculation parity | **PASS** | Running `computeWorkspacePosition` on Web & Android `/api/workspace` payloads yielded identical totals (`assets: 205,000`, `activeReserved: 40,000`, `availableLiquidFunds: 165,000`, `pendingInflows: 200,000`, `pendingOutflows: 50,000`, `monthlyIncome: 120,000`, `monthlyExpenses: 85,000`, `owedByMe: 60,000`) |

---

## 3. Additional Verification Runs
- **Multilingual Key Parity (`en`, `rw`, `fr`):** `1,781 / 1,781` recursive keys matched across all three languages (`0` missing, `0` extra, `0` empty values).
- **CORS & WebSocket Security:** Verified `OPTIONS` preflight for `capacitor://localhost` (`204`, `Access-Control-Allow-Origin` present, exposes `X-Idempotent-Replay`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`). Verified unauthenticated `/api/workspace` returns `401` and unauthenticated `/ws/sync` closes with code `4001`.
- **Native Asset & Plugin Sync (`npm run cap:sync`):** Vite production bundle (`dist/`) built cleanly and synced all 12 Capacitor 8 plugins into `android/` and `ios/`.

---

## 4. Native Host Packaging Note
Android Studio / Android SDK / Gradle and macOS / Xcode are not present inside this Linux container, so `.apk` / `.aab` (Play Store) and `.ipa` (App Store) native binaries must be compiled and signed on Android Studio / Xcode hosts following `docs/MOBILE_RELEASE_AND_STORE_GUIDE.md`.

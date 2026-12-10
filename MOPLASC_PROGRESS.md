# MoPlaSc Implementation Progress — Phase 1 Launch Readiness

## Overview
MoPlaSc is a personal and household financial management platform built with React, TypeScript, Tailwind CSS v4, Express, Drizzle ORM, PostgreSQL (Cloud SQL in `europe-west3`), Firebase Authentication (Email/Password + Google), and Gemini API (`gemini-4-hydrogen`).

MoPlaSc is launching **Phase 1 only** (75% manual user-entered financial records + 25% automated calculations, organization, scheduling, reminders, reporting, forecasting, and AI guidance/drafts requiring explicit confirmation). Phase 2 (live Bank/Mobile Money/Wallet API connectors, automated reconciliation, payment initiation) and Phase 3 (autonomous predictive agents) are **disabled** and isolated behind dormant architecture contracts (`src/lib/architecture/evolution.ts`) and schema provenance columns.

## Completed & Audited Phase 1 Modules

### 1. Database Schema & PostgreSQL Provisioning
- [x] Provisioned Cloud SQL PostgreSQL database in region `europe-west3` (`cloud_sql_development_database`)
- [x] Verified **21-table** normalized schema in `src/db/schema.ts` and `information_schema.columns`:
  - Core & Household: `users`, `households`, `household_members`, `accounts`, `categories`, `transactions`, `savings_goals`, `contributions`
  - Debts & Contacts: `contacts`, `debts`, `debt_installments`, `debt_payments`, `repayment_message_drafts`
  - Planning, Calendar & Reservations: `bills`, `bill_payments`, `reservations`, `reminders`, `notifications`
  - Imports, Documents & AI: `import_batches`, `documents`, `ai_action_drafts`, `ai_messages`
- [x] Added Phase 1 provenance & paired-transfer columns to Cloud SQL (`accounts.connection_source`, `transactions.source`, `transactions.transfer_group_id`, `transactions.transfer_direction`, `transactions.related_account_id`)

### 2. Accounts, Cash, Mobile Money, Digital Wallets & Paired Transfers
- [x] Supported all **7 Phase 1 account types**: `checking`, `savings`, `mobile_money`, `digital_wallet`, `cash`, `credit`, `investment` across backend API (`POST /api/accounts`), backup restore, UI forms, and localized labels
- [x] Atomic **paired internal transfers** (`POST /api/transactions` with optional `toAccountId`, rejecting same-account transfers): records linked `out`/`in` ledger legs with `transferGroupId` and `relatedAccountId`, converts cross-currency settlements automatically, handles credit-card payoffs accurately, and reverses both legs atomically on deletion (`DELETE /api/transactions/:id`)
- [x] Neutral `⇄` transfer rendering in Dashboard, Transactions Ledger, and Analytics CSV exports so transfers are never miscounted or displayed as income or expenses

### 3. Multi-Currency Financial Management (`src/lib/currency.ts`)
- [x] Native per-record currency support (`USD`, `RWF`, `EUR`, `GBP`, `CAD`, `CHF`, `AUD`, `JPY`) across Accounts, Debt Agreements, Reservations, and Transactions
- [x] Workspace display conversion (`convertCurrency`) across Dashboard KPIs, Accounts portfolio summary, CashflowChart, Budgets, Analytics, Debts portfolio totals, Forecasting baseline metrics, Notification sync, and AI Financial Assistant snapshots (while keeping native item currencies intact)
- [x] Dynamic What-If slider bounds & step scaling (`getCurrencyScaleConfig`) for high-denomination currencies such as `RWF` and `JPY`
- [x] Currency-aware debt repayments converting `debt.currency` to linked `account.currency` when syncing ledger settlements

### 4. Debts, Contacts, Reservations, Calendar & Budgets Reliability
- [x] Enforced strict overpayment rejection on debt repayments in both UI (`DebtsContactsView.tsx`) and backend (`recordDebtPayment`)
- [x] Strict enum validation (`400`) on debt status, reservation status/purpose, and reminder status/category mutations in `server.ts`
- [x] Budget tracking (`BudgetsView.tsx`) filters strictly by matching `category.type === tx.type` and converts foreign-account expenses into workspace display currency
- [x] Money Reservations reduce **Available Funds** (`Actual Liquid - Active Reserved`) while keeping **Actual Account Balances** untouched until explicit fulfillment

### 5. Security, Privacy Isolation & CSV Hardening
- [x] Private-by-default isolation (`isShared: false` / `scope: 'personal'`) and RBAC enforcement (`owner`, `partner`, `member`, `viewer`) via `src/middleware/policies.ts`
- [x] CSV export formula-injection neutralization (`sanitizeCsvCell`) across Transactions and Analytics exports while preserving valid negative decimal figures
- [x] Server-side encrypted `.moplasc` workspace backup & non-destructive restore preserving `connectionSource` and transfer lineage

### 6. Complete Multilingual Support (`en`, `rw`, `fr`)
- [x] Centralized typed dictionaries (`src/i18n/types.ts`, `en.ts`, `rw.ts`, `fr.ts`) verified for **1,480/1,480 recursive key parity** and zero empty translations across English, Kinyarwanda, and French

### 7. Phase 1 Usability, Navigation & Manual Entry Optimization
- [x] Grouped navigation (`Daily Money`, `Planning & Savings`, `Reports & Workspace`), clickable MoPlaSc header brand, and persistent **Back to Dashboard** breadcrumb on sub-views
- [x] Simplified Dashboard with top **Quick Actions** (`+ Add Income`, `+ Add Expense`, `Transfer`, `Debts & Repayments`), a 3-step **Getting Started** checklist for new users, and an Available-first KPI hierarchy
- [x] **RWF (`SUPPORTED_CURRENCIES[0]`)** as default currency for new profiles, households, and manual forms (with whole-number `RWF 150,000` display and `step="1"` integer entry for `RWF`/`JPY`) while keeping all existing saved user currency records untouched
- [x] Complete manual editing & reversal workflows: **Edit Transaction** (`PATCH /api/transactions/:id`), **Edit Debt Agreement** (`PATCH /api/debts/:id`), **Delete Repayment** (`DELETE /api/debts/:id/payments/:paymentId`), explicit `ConfirmDialog` confirmations before destructive deletes, and instant confirmation toasts

### 8. Smart Manual Transaction Management (Quick Entry, Batch Catch-Up, Weekly Review & Smart Reminders)
- [x] **Quick Transaction Entry (`AddTransactionModal.tsx`)**: Essential-first layout (`Amount, Account, Category, Date, Description`), `Today`/`Yesterday` 1-tap date buttons, frequent account/category memory + top 4 category chips, saved transaction templates (`POST /api/templates`, `DELETE /api/templates/:id`, `POST /api/templates/:id/use`), recent transaction reuse, `"Save & Add Another"` consecutive entry, and automatic anti-double-counting offset option against overlapping summarized expenses
- [x] **Batch & End-of-Day Recording (`BatchTransactionModal.tsx`, `POST /api/transactions/batch`)**: Multi-row batch editor for past/today entries with template autofill, row duplication, running totals, and an optional non-coercive Dashboard Daily Check-In (`POST /api/checkins/daily`: Yes / No activity / Remind me later) that never invents transactions when skipped
- [x] **Guided Weekly Financial Reconciliation (`ReconciliationView.tsx`, `POST /api/reconciliation/verify-account`, `POST /api/reconciliation/complete`)**: 4-step workflow (7-day review, recorded vs. actual account balance check, transparent resolution via Detailed Entries / Summarized Expense with anti-double-counting protection / Balance Adjustment / Verify Only, and completion or skip anytime)
- [x] **Configurable Reminders & Trust Transparency**: Optional daily check-in time and weekly/biweekly/off review cadence in Settings (`PATCH /api/profile`), last financial update timestamp, weekly itemized vs. summarized summary, next-14-day upcoming commitments, verified vs. unverified account badges, and full **1,681-key EN/RW/FR** multilingual coverage

### 9. Simplicity-First Design & 5-Section Navigation Optimization
- [x] **5-Section Logical Navigation (`AppShell.tsx`)**: Consolidated desktop sidebar and sticky 5-tab mobile bottom bar around **Home**, **Money** (`Transactions`, `Accounts`, `Weekly Review`), **Plan** (`Budgets`, `Savings Goals`, `Reserved Money`, `Bills & Calendar`, `Forecast`), **Debts**, and **More** (`Reports & Analytics`, `Statements & Docs`, `AI Assistant`, `Household`, `Settings`) with contextual sub-tabs and preserved deep-link navigation
- [x] **Unified Quick Add Menu & Action Wiring (`AppShell.tsx`, `App.tsx`, `DebtsContactsView.tsx`)**: Added single accessible top-bar `+ Quick Add` dropdown (`Add Expense`, `Add Income`, `Record a Transaction`, `Batch Catch-Up`, `Add a Debt`, `Record a Repayment`) wired directly into transaction, batch, contact/debt, and repayment workflows
- [x] **Clarity-First Home Screen (`DashboardView.tsx`)**: Highlighted **Available to Spend**, **Total Account Balances**, **Reserved Money**, **Expected / Pending** exclusion banner, and **Plan -> Forecast** distinction; prioritized Important Alerts, Upcoming Commitments, Money Owed & Debts, and tap-to-edit Recent Transactions; added **Progressive Disclosure** (`"View details & charts"` / `"Hide extra details"`) for weekly summary, 6-month chart, budget watch, bills, and savings goals; added dismissible **4-Step Optional Setup Guide** requiring no historical backfill
- [x] **Multilingual Parity (`src/i18n/*`)**: Added full English, Kinyarwanda, and French `simplicity` translations with zero missing keys

### 10. Mandatory Future Expansion Compatibility (Phase 1 Active, Phase 2 & 3 Ready)
- [x] **Phase 1 Boundaries Enforced (`src/lib/architecture/evolution.ts`)**: `ACTIVE_PHASE = 'phase_1_core'` with all Phase 2/3 runtime flags strictly `false` (`liveBankApiSync`, `liveMobileMoneyApiSync`, `automatedPaymentInitiation`, `automatedReconciliation`, `autonomousPredictiveOptimization`, `autonomousCategorizationAgents`). Zero simulated providers, fake APIs, or placeholder automation exist in production.
- [x] **Standardized Provenance, Verification & Sync Contracts (`src/lib/architecture/evolution.ts`, `src/types/finance.ts`)**:
  - `RecordSource` covers all Phase 1 entry channels (`manual`, `batch_manual`, `summarized_expense`, `balance_adjustment`, `csv_import`, `excel_import`, `pdf_import`, `bill_payment`, `debt_repayment`, `reservation_fulfillment`, `internal_transfer`, `ai_confirmed_draft`) alongside reserved Phase 2 external sync identifiers (`open_banking_sync`, `mobile_money_sync`, `digital_wallet_sync`).
  - `VerificationStatus` (`unverified`, `user_verified`, `statement_matched`, `provider_synced`) and `SyncMetadata` (`providerId`, `externalId`, `syncState`, `lastSyncedAt`, `syncCursor`) are resolved cleanly via `deriveVerificationStatus` and `deriveAccountSyncMetadata` without breaking existing records.
- [x] **Reusable Future Adapter Interfaces (`src/lib/architecture/evolution.ts`)**: Defined typed extension contracts (`AccountSyncConnector`, `NormalizedExternalTransaction`, `AutomatedReconciliationEngine`, `CategorizationSuggestionEngine`, `AuthorizedPaymentProvider`, `PredictiveAdvisoryEngine`) and reserved RBAC actions (`FuturePolicyAction`).
- [x] **Entry-Method-Agnostic Calculation Layer (`src/lib/financial-metrics.ts`, `src/lib/forecasting.ts`, `src/lib/reconciliation.ts`)**: Extracted `computeWorkspacePosition` so Dashboard KPIs, available-to-spend calculations, pending exclusions, debt totals, and category spending behave identically regardless of whether transactions enter manually, in batch, via file import, or via future API syncs.
- [x] **Backward-Compatible Future Migration Path**: Existing PostgreSQL tables (`accounts.connection_source`, `accounts.last_verified_at`, `accounts.last_verified_balance`, `transactions.source`, `transactions.import_batch_id`, `transactions.status`, `transactions.transfer_group_id`) preserve full compatibility. Phase 2 integration can add an `external_provider_connections` table plus nullable `transactions.external_id` and `accounts.sync_cursor` columns via additive migrations (`ALTER TABLE ... ADD COLUMN` + `CREATE UNIQUE INDEX`) with zero disruption to existing Phase 1 rows.
- [x] **Future Integration Opportunities**:
  - *Phase 2 (50% Manual / 50% Automated)*: Authorized Mobile Money APIs (MTN MoMo, Airtel Money), regional Open Banking aggregators, digital wallet connectors, idempotent webhook ingestion (`externalId` deduplication), AI-assisted category proposals (`CategorizationSuggestionEngine`), and automated reconciliation matching against pending manual entries.
  - *Phase 3 (20% Manual / 80% Automated)*: Predictive cashflow anomaly alerts (`PredictiveAdvisoryEngine`), automated budget/reservation rebalancing suggestions, proactive debt/bill optimization, and user-approved payment initiation (`AuthorizedPaymentProvider`) gated by household RBAC (`owner`/`partner`/`member`, with `viewer` strictly read-only).

### 11. Android & iOS Mobile Applications (Capacitor 8)
- [x] **Shared Cross-Platform Architecture (`capacitor.config.ts`, `android/`, `ios/`)**: Built native Android (`com.moplasc.app`, `minSdkVersion 24`, `targetSdkVersion 36`) and iOS (`com.moplasc.app`, `CapApp-SPM` Swift Package Manager) projects wrapping the shared React 19 + Vite + TypeScript + Tailwind CSS v4 application while keeping live Cloud Run web hosting (`PORT=3000`, relative `/api/*` paths) intact.
- [x] **Shared Backend & Auth Compatibility (`server.ts`, `src/lib/api.ts`, `src/lib/firebase.ts`, `src/context/AuthContext.tsx`, `src/lib/idempotency.ts`)**:
  - Strict origin-allowlist CORS middleware (`capacitor://localhost`, `ionic://localhost`, `https://localhost`, `http://localhost`, `APP_URL`, `MOBILE_ALLOWED_ORIGINS`) allowing `Authorization`, `Content-Type`, `X-Household-Id`, and `X-Idempotency-Key`.
  - Parameterized idempotency middleware (`runIdempotent` with `X-Idempotency-Key` / `clientRequestId`, UID+household scoped keys, replay headers, and in-memory + DB persistence) preventing duplicate transactions on offline sync retries.
  - Native platform API base resolution (`Capacitor.isNativePlatform()` -> `VITE_API_BASE_URL` or live Cloud Run URL), WKWebView/Android Firebase Auth persistence (`indexedDBLocalPersistence` + `browserLocalPersistence`), and redirect sign-in fallback.
- [x] **Offline Queue, Biometrics, Camera, Reminders & Native UI (`src/lib/mobile.ts`, `src/lib/offline-queue.ts`, `src/hooks/useWorkspace.ts`, `AppShell.tsx`, `VaultLockView.tsx`, `SettingsView.tsx`, `ImportsDocumentsView.tsx`, `DebtsContactsView.tsx`)**:
  - AES-256-GCM encrypted offline transaction draft queue (`Pending Sync` / `Sync Failed` explicit status, retry/discard draft modal, automatic sync on reconnect).
  - Opt-in hardware-backed Face ID / Touch ID / Android BiometricPrompt app lock (`@capgo/capacitor-native-biometric` with `AccessControl.BIOMETRY_ANY`).
  - Camera receipt snap upload (`@capacitor/camera`), scheduled local commitment & evening check-in reminders (`@capacitor/local-notifications`), native Share Sheet for approved repayment reminders (`@capacitor/share`), `moplasc://` deep-link routing, safe-area inset support, and generated Android/iOS launcher icons & light/dark splash screens (`assets/`).
- [x] **Store Compliance & Release Documentation (`docs/MOBILE_RELEASE_AND_STORE_GUIDE.md`, `docs/PRIVACY_POLICY.md`)**: Added Play Store / App Store build & signing instructions, privacy usage strings (`NSCameraUsageDescription`, `NSPhotoLibraryUsageDescription`, `NSFaceIDUsageDescription`, `ITSAppUsesNonExemptEncryption=false`, `android:allowBackup="false"`), Data Safety / Privacy Label disclosures, and store listing copy.

### 12. Unified Three-Platform Real-Time Sync, Conflict Protection & Multi-Device Security
- [x] **Real-Time WebSocket Sync Engine (`/ws/sync`, `src/lib/sync-hub.ts`, `src/lib/sync-client.ts`)**: First-message Firebase token authentication (`auth:ok`, heartbeat pings, exponential backoff `1s–30s`), household-scoped `workspace:updated` pushes across Web/Android/iOS, automatic foreground resume sync (`GET /api/sync/status`), and live sync status indicator in `AppShell.tsx`.
- [x] **Optimistic Locking & Persistent Idempotency (`src/db/schema.ts`, `src/db/repository.ts`, `src/lib/idempotency.ts`)**: Row `version` + `updatedAt` columns on accounts, transactions, savings goals, and debts (`409 VERSION_CONFLICT` with `serverRecord` on stale edits), persisted `api_idempotency_keys` (`X-Idempotency-Key` -> `X-Idempotent-Replay: true`), and `households.syncVersion` monotonic versioning.
- [x] **Multi-Device Session Registry, Revocation & Audit Trail (`src/db/sync-repository.ts`, `src/middleware/rate-limit.ts`, `SettingsView.tsx`)**: Connected device registration (`POST /api/devices/register`), remote session revocation (`POST /api/devices/:deviceId/revoke` -> immediate WebSocket `4003` close + `401 DEVICE_REVOKED`), per-user/IP rate limiting (`X-RateLimit-*`, `429 RATE_LIMITED`), `financial_audit_logs` per-device history, Android hardware back navigation, and complete **1,781-key EN/RW/FR** parity.
- [x] **10-Scenario Real Integration Verification (`scripts/integration-suite.ts`, `MOPLASC_TESTING_REPORT.md`)**: Executed all 10 live multi-device scenarios against Express + WS + Cloud SQL PostgreSQL with 10/10 passing and synced assets into `android/` and `ios/` (`npm run cap:sync`).

## Verified Test & Build Results (Latest Run)
- **TypeScript & Lint (`lint_applet`)** and **Build (`compile_applet` & `npm run cap:sync`)**: Verified clean production bundle and Capacitor 8 plugin/asset sync across `android/` and `ios/`.
- **10-Scenario Live Integration Suite (`npx tsx scripts/integration-suite.ts`)**: Passed 10/10 scenarios (Android/Web/iOS cross-platform create/edit/repay/goal sync, `409 VERSION_CONFLICT`, offline queue reconnect flush, `X-Idempotent-Replay` deduplication, privacy/viewer/revocation/rate-limit security, and `computeWorkspacePosition` calculation parity).
- **Multilingual Parity (`en`, `rw`, `fr`)**: Verified **1,781 / 1,781** recursive keys with zero missing or empty strings.
- **Production Container Boot (`NODE_ENV=production PORT=3099 tsx server.ts`)**: Verified `/api/health` (`200`), unauthenticated `/api/workspace` (`401`), and unauthenticated `/ws/sync` close (`4001`).

## Remaining Limitations & Deployment Prerequisites
- **Native Store Binary Compilation**: The Linux container lacks Android SDK/Gradle and macOS/Xcode; final signed `.aab`/`.apk` (Android Studio / Gradle) and `.ipa` (macOS Xcode Archive) binaries must be built on those respective toolchains following `docs/MOBILE_RELEASE_AND_STORE_GUIDE.md`.
- **Gemini AI Live Calls**: `GEMINI_API_KEY` must be configured in Cloud Run / AI Studio environment secrets for live Gemini assistant chat, PDF parsing, and repayment message drafting.
- **Firebase Authentication Provider & Push Keys**: Live Firebase browser/mobile sign-in and optional native APNs/FCM push registration require `google-services.json` (Android) / `GoogleService-Info.plist` + APNs key (iOS) in Firebase Console when enabling remote push notifications.
- **Exchange Rates**: Phase 1 cross-currency workspace aggregation uses fixed transparent reference rates in `src/lib/currency.ts` (live FX market feeds belong to Phase 2).

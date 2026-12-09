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

## Verified Test & Build Results (Latest Run)
- **TypeScript (`npm run lint` / `tsc --noEmit` & `lint_applet`)**: Passed with 0 errors.
- **Vite Production Build (`npm run build` & `compile_applet`)**: Succeeded cleanly.
- **Automated Verification (`npx tsx`)**: Passed — verified **1,681** recursive EN/RW/FR key parity (0 missing, 0 extra), `weekdaysFull` 7-day coverage across all 3 languages, `computeSummaryOffset` anti-double-counting behavior, `computeAccountDifference`, `getWeeklySummaryMetrics`, and `shouldShowDailyCheckinPrompt` / `shouldShowWeeklyReviewPrompt` cadence guards.
- **Production Container Boot (`NODE_ENV=production PORT=3001 node server.ts`)**: Started cleanly; verified `GET /api/health` (`200`), `GET /` (`200`), and unauthenticated auth guards (`401`) across existing and smart-manual endpoints.

## Remaining Limitations & Deployment Prerequisites
- **Gemini AI Live Calls**: `GEMINI_API_KEY` was not set in the local test shell (`false`), so live `gemini-4-hydrogen` calls (AI assistant chat, PDF statement extraction, and AI repayment message drafting) could not be executed locally and require setting `GEMINI_API_KEY` in Cloud Run / AI Studio environment secrets.
- **Firebase Authentication Provider**: Live Firebase browser sign-in (`Email/Password` and `Google`) and full authenticated UI walkthroughs were not executed inside a headless browser in this shell; ensure both Email/Password and Google providers are enabled in the linked Firebase project before launch.
- **Exchange Rates**: Phase 1 cross-currency workspace aggregation uses fixed transparent reference rates in `src/lib/currency.ts` (live FX market feeds belong to Phase 2).


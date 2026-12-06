# Security Summary

MoPlaSc Phase 1 implements defense-in-depth protections for personal and household financial records:

- **Workspace & Private Record Isolation**: All private accounts (`isShared: false`) and personal-scoped records (`scope: 'personal'`) are accessible strictly to their owner UID; shared household records enforce role permissions (`owner`, `partner`, `member`, `viewer`) on every Express endpoint (`server.ts`, `src/middleware/policies.ts`).
- **Authentication & Input Validation**: All `/api/*` workspace endpoints (except `/api/health`) require verified Firebase ID tokens (`requireAuth`). Route handlers validate numeric identifiers, enforce positive amounts, block same-account internal transfers, reject debt overpayments (`400`), and validate status/purpose enums server-side.
- **CSV Export Protection**: Exported CSV cells in `TransactionsView.tsx` and `AnalyticsReportsView.tsx` pass through `sanitizeCsvCell` (`src/lib/currency.ts`) to neutralize spreadsheet formula prefixes (`=`, `+`, `@`, tab, carriage return, and non-numeric `-` strings) while keeping genuine negative decimal figures intact.
- **Document & AI Confirmation Boundaries**: Document downloads include `X-Content-Type-Options: nosniff` and sanitized filenames. All AI assistant financial mutations (`ai_action_drafts`) and repayment messages (`repayment_message_drafts`) require explicit user confirmation/approval before execution or sharing.
- **Phase 1 Scope Boundary**: External Bank/Mobile Money/Wallet sync, automated payment initiation, and autonomous AI execution are explicitly disabled in `src/lib/architecture/evolution.ts`.

## PoC Verification

The following checks were executed and verified after the final code changes:

1. **Static Compilation & TypeScript Validation**:
   - `compile_applet` (`vite build`): **Passed** (`dist/` built cleanly in `1.50s`).
   - `lint_applet` (`tsc --noEmit`): **Passed** with 0 TypeScript errors.
2. **Domain Logic, Security & Localization Suite (`npx tsx .tmp-verify.ts`, temporary script removed)**:
   - Verified multi-currency conversion (`USD` ↔ `RWF`, `EUR`) and `getCurrencyScaleConfig` (`RWF`, `JPY`, `USD`).
   - Verified `sanitizeCsvCell` neutralizes formula payloads (`=SUM(A1:A2)`, `+cmd|calc`, `@HYPERLINK`, `-cmd`, `\t=1+1`) while preserving `-125.00`.
   - Verified `ACTIVE_PHASE === 'phase_1_core'` and Phase 2/3 capability flags remain `false`.
   - Verified RBAC role permissions and private/shared record access boundaries (`src/middleware/policies.ts`).
   - Verified `deriveBaselineMetrics` and `runForecastProjection` across all 6 horizons (`30d`, `90d`, `6m`, `1y`, `3y`, `5y`) convert multi-currency accounts/transactions accurately and exclude `transfer` entries.
   - Verified recursive key parity and non-empty strings across English, Kinyarwanda, and French (`1,423` keys each).
3. **Production Server Boot & HTTP Probes (`NODE_ENV=production PORT=3001 node server.ts`)**:
   - Server bound cleanly on port `3001` (`MoPlaSc server listening on port 3001`).
   - `GET /api/health` → `200 OK` (`{"status":"ok","service":"moplasc"}`)
   - `GET /` → `200 OK`
   - `GET /api/workspace` (unauthenticated) → `401 Unauthorized`
   - `GET /api/does-not-exist` → `404 Not Found` (`{"error":"API endpoint not found."}`)
4. **Unverified Runtime Dependencies (Environment Constraints)**:
   - `GEMINI_API_KEY` was not configured in the container shell (`false`), so live `gemini-4-hydrogen` API completions (assistant chat, PDF extraction, repayment message generation) could not be executed locally.
   - Full browser UI flows requiring live Firebase sign-in were not executed in a headless browser in this environment.

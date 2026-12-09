/**
 * MoPlaSc Multi-Phase Platform Architecture Contract
 *
 * Phase 1 — Financial Organization (Active Launch — 75% Manual / 25% Automated):
 *   Manual financial entry across Cash, Bank, Mobile Money, and Digital Wallets,
 *   multi-currency ledger, Debts/Contacts, Calendar/Bills, Reservations, Budgets,
 *   Goals, Forecasting, Document Imports, Household RBAC, and confirmation-gated AI.
 *
 * Phase 2 — Connected Financial Management (Dormant — 50% Manual / 50% Automated):
 *   Authorized Open Banking, Mobile Money, and Digital Wallet sync connectors,
 *   automated transaction recognition, categorization suggestions, and reconciliation.
 *
 * Phase 3 — Intelligent Financial Management (Dormant — 20% Manual / 80% Automated):
 *   Advanced predictive intelligence, proactive recommendations, automated financial
 *   organization, and authorized financial actions via regulated providers.
 *
 * IMPORTANT: Phase 2 and Phase 3 runtime capabilities MUST remain disabled (`false`)
 * during Phase 1. Do not add simulated providers or placeholder integrations.
 */

export type MoPlaScPhase = 'phase_1_core' | 'phase_2_integrations' | 'phase_3_intelligence';

export const ACTIVE_PHASE: MoPlaScPhase = 'phase_1_core';

/**
 * Standardized provenance across Phase 1 manual/imported records and future Phase 2 syncs.
 */
export type RecordSource =
  | 'manual'
  | 'batch_manual'
  | 'summarized_expense'
  | 'balance_adjustment'
  | 'csv_import'
  | 'excel_import'
  | 'pdf_import'
  | 'bill_payment'
  | 'debt_repayment'
  | 'reservation_fulfillment'
  | 'internal_transfer'
  | 'ai_confirmed_draft'
  // Reserved Phase 2 automated ingestion sources (not active in Phase 1)
  | 'open_banking_sync'
  | 'mobile_money_sync'
  | 'digital_wallet_sync';

export type AccountConnectionSource =
  | 'manual'
  | 'open_banking_api'
  | 'mobile_money_api'
  | 'digital_wallet_api';

export type VerificationStatus =
  | 'unverified'
  | 'user_verified'
  | 'statement_matched'
  | 'provider_synced';

export type SyncState =
  | 'manual_only'
  | 'imported'
  | 'pending_sync'
  | 'synced'
  | 'sync_error';

export interface SyncMetadata {
  providerId: string | null;
  externalId: string | null;
  syncState: SyncState;
  lastSyncedAt: string | null;
  syncCursor?: string | null;
}

export interface PhaseCapabilities {
  phase: MoPlaScPhase;
  manualLedgerAndAccounts: boolean;
  multiCurrencyConversion: boolean;
  reservationsAndAvailableFunds: boolean;
  debtInstallmentsAndDrafts: boolean;
  forecastingAndWhatIf: boolean;
  documentImportsAndVault: boolean;
  aiAssistantWithConfirmation: boolean;
  // Dormant Phase 2 flags (strictly false in Phase 1)
  liveBankApiSync: boolean;
  liveMobileMoneyApiSync: boolean;
  automatedPaymentInitiation: boolean;
  automatedReconciliation: boolean;
  // Dormant Phase 3 flags (strictly false in Phase 1)
  autonomousPredictiveOptimization: boolean;
  autonomousCategorizationAgents: boolean;
}

export const PHASE_CAPABILITIES: PhaseCapabilities = {
  phase: ACTIVE_PHASE,
  manualLedgerAndAccounts: true,
  multiCurrencyConversion: true,
  reservationsAndAvailableFunds: true,
  debtInstallmentsAndDrafts: true,
  forecastingAndWhatIf: true,
  documentImportsAndVault: true,
  aiAssistantWithConfirmation: true,
  liveBankApiSync: false,
  liveMobileMoneyApiSync: false,
  automatedPaymentInitiation: false,
  automatedReconciliation: false,
  autonomousPredictiveOptimization: false,
  autonomousCategorizationAgents: false,
};

export function isPhaseEnabled(phase: MoPlaScPhase): boolean {
  return phase === ACTIVE_PHASE;
}

export function isExternalSyncSource(source?: string | null): boolean {
  return (
    source === 'open_banking_sync' ||
    source === 'mobile_money_sync' ||
    source === 'digital_wallet_sync'
  );
}

/**
 * Pure verification status resolver compatible with Phase 1 manual verification
 * (weekly reconciliation / statement imports) and future Phase 2 provider syncs.
 */
export function deriveVerificationStatus(params: {
  source?: string | null;
  verificationStatus?: VerificationStatus | null;
  lastVerifiedAt?: string | null;
  importBatchId?: number | null;
  date?: string;
}): VerificationStatus {
  if (params.verificationStatus) {
    return params.verificationStatus;
  }
  if (isExternalSyncSource(params.source)) {
    return 'provider_synced';
  }
  if (
    params.importBatchId ||
    params.source === 'csv_import' ||
    params.source === 'excel_import' ||
    params.source === 'pdf_import'
  ) {
    return 'statement_matched';
  }
  if (
    params.lastVerifiedAt &&
    (!params.date || params.date <= params.lastVerifiedAt.slice(0, 10))
  ) {
    return 'user_verified';
  }
  return 'unverified';
}

export function deriveAccountSyncMetadata(account: {
  connectionSource?: string | null;
  externalProviderId?: string | null;
  lastVerifiedAt?: string | null;
  syncMetadata?: SyncMetadata | null;
}): SyncMetadata {
  if (account.syncMetadata) {
    return account.syncMetadata;
  }
  const conn = account.connectionSource || 'manual';
  return {
    providerId: account.externalProviderId ?? null,
    externalId: null,
    syncState: conn === 'manual' ? 'manual_only' : 'pending_sync',
    lastSyncedAt: account.lastVerifiedAt ?? null,
    syncCursor: null,
  };
}

export interface NormalizedExternalTransaction {
  externalId: string;
  accountId: number;
  date: string;
  merchant: string;
  amount: number;
  type: 'expense' | 'income' | 'transfer';
  currency: string;
  status: 'cleared' | 'pending';
  source: RecordSource;
  verificationStatus: VerificationStatus;
  syncMetadata: SyncMetadata;
}

/**
 * Future Phase 2 Connector Contract (not enabled in Phase 1).
 * Bank, Mobile Money, and Digital Wallet sync connectors normalize provider records
 * directly into MoPlaSc standardized transactions without modifying calculation modules.
 */
export interface AccountSyncConnector {
  readonly providerId: string;
  readonly providerName: string;
  readonly connectionSource: AccountConnectionSource;
  readonly supportedCurrencies: readonly string[];
  fetchNormalizedTransactions(params: {
    accountId: number;
    sinceIsoDate: string;
    cursor?: string | null;
  }): Promise<{
    transactions: NormalizedExternalTransaction[];
    nextCursor: string | null;
  }>;
  fetchAccountBalance?(params: {
    accountId: number;
  }): Promise<{ balance: number; currency: string; asOfIso: string }>;
}

/**
 * Future Phase 2 Automated Reconciliation Contract (not enabled in Phase 1).
 */
export interface AutomatedReconciliationEngine {
  reconcilePendingEntries(params: {
    householdId: number;
    accountId: number;
  }): Promise<{ matchedCount: number; flaggedIds: number[] }>;
}

/**
 * Future Phase 2/3 Categorization & Recognition Interface (confirmation-first).
 */
export interface CategorizationSuggestionEngine {
  suggestCategory(params: {
    householdId: number;
    merchant: string;
    amount: number;
    type: 'expense' | 'income' | 'transfer';
  }): Promise<{ categoryId: number | null; confidence: number; reason: string }>;
}

/**
 * Future Phase 3 Authorized Payment Initiation Interface (strictly dormant in Phase 1).
 */
export interface AuthorizedPaymentProvider {
  readonly providerId: string;
  initiateAuthorizedTransfer(params: {
    householdId: number;
    sourceAccountId: number;
    amount: number;
    currency: string;
    reference: string;
    explicitUserApprovalToken: string;
  }): Promise<{ externalReference: string; status: 'submitted' | 'pending_settlement' }>;
}

/**
 * Future Phase 3 Predictive Advisory Contract (not enabled in Phase 1).
 */
export interface PredictiveAdvisoryEngine {
  detectAnomalies(params: {
    householdId: number;
    lookbackDays: number;
  }): Promise<{ alerts: { title: string; severity: 'info' | 'warning' }[] }>;
}

/**
 * Reserved Phase 2/3 RBAC scopes (viewer remains strictly read-only).
 */
export type FuturePolicyAction =
  | 'connections:manage'
  | 'sync:execute'
  | 'payments:authorize'
  | 'intelligence:configure';

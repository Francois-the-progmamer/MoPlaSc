/**
 * MoPlaSc Multi-Phase Platform Architecture Contract
 *
 * Phase 1 (Active Launch):
 *   75% Manual financial records (Cash, Bank, Mobile Money, Digital Wallets,
 *   Multi-currency ledger, Debts/Contacts, Calendar/Bills, Reservations,
 *   Budgets, Goals, Forecasts, Document Imports, Household RBAC)
 *   + 25% Automated calculations, reminders, reporting, forecasting &
 *   explicitly confirmed AI guidance.
 *
 * Phase 2 (Dormant Adapter Boundary):
 *   External Open Banking, Mobile Money & Digital Wallet API ingestion,
 *   webhook reconciliation, and authorized payment initiation.
 *
 * Phase 3 (Dormant Intelligence Boundary):
 *   Autonomous behavioral forecasting & multi-agent categorization proposals.
 */

export type MoPlaScPhase = 'phase_1_core' | 'phase_2_integrations' | 'phase_3_intelligence';

export const ACTIVE_PHASE: MoPlaScPhase = 'phase_1_core';

export type RecordSource =
  | 'manual'
  | 'csv_import'
  | 'excel_import'
  | 'pdf_import'
  | 'bill_payment'
  | 'debt_repayment'
  | 'reservation_fulfillment'
  | 'internal_transfer'
  | 'ai_confirmed_draft';

export type AccountConnectionSource =
  | 'manual'
  | 'open_banking_api'
  | 'mobile_money_api'
  | 'digital_wallet_api';

export interface PhaseCapabilities {
  phase: MoPlaScPhase;
  manualLedgerAndAccounts: boolean;
  multiCurrencyConversion: boolean;
  reservationsAndAvailableFunds: boolean;
  debtInstallmentsAndDrafts: boolean;
  forecastingAndWhatIf: boolean;
  documentImportsAndVault: boolean;
  aiAssistantWithConfirmation: boolean;
  // Dormant Phase 2 flags
  liveBankApiSync: boolean;
  liveMobileMoneyApiSync: boolean;
  automatedPaymentInitiation: boolean;
  automatedReconciliation: boolean;
  // Dormant Phase 3 flags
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

/**
 * Future Phase 2 Connector Contract (not enabled in Phase 1).
 * Bank, Mobile Money, and Digital Wallet sync connectors will normalize
 * provider records directly into MoPlaSc Phase 1 transactions using `source`.
 */
export interface AccountSyncConnector {
  readonly providerId: string;
  readonly connectionSource: AccountConnectionSource;
  readonly supportedCurrencies: readonly string[];
  fetchNormalizedTransactions(params: {
    accountId: number;
    sinceIsoDate: string;
  }): Promise<
    {
      externalId: string;
      date: string;
      merchant: string;
      amount: number;
      type: 'expense' | 'income' | 'transfer';
      currency: string;
      source: RecordSource;
    }[]
  >;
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
 * Future Phase 3 Predictive Advisory Contract (not enabled in Phase 1).
 */
export interface PredictiveAdvisoryEngine {
  detectAnomalies(params: {
    householdId: number;
    lookbackDays: number;
  }): Promise<{ alerts: { title: string; severity: 'info' | 'warning' }[] }>;
}

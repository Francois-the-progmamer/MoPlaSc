import type {
  AccountConnectionSource,
  RecordSource,
  SyncMetadata,
  VerificationStatus,
} from '../lib/architecture/evolution';

export type HouseholdRole = 'owner' | 'partner' | 'member' | 'viewer';

export type AppLanguage = 'en' | 'rw' | 'fr';

export type RecordScope = 'personal' | 'shared';

export type PolicyAction =
  | 'household:read'
  | 'household:update'
  | 'members:manage'
  | 'accounts:create'
  | 'accounts:manage_shared'
  | 'transactions:create'
  | 'transactions:manage_any'
  | 'budgets:manage'
  | 'goals:manage'
  | 'bills:manage'
  | 'contributions:record'
  | 'contacts:manage'
  | 'debts:manage'
  | 'reservations:manage'
  | 'calendar:manage'
  | 'imports:execute'
  | 'documents:manage'
  | 'assistant:use';

export interface RolePolicy {
  role: HouseholdRole;
  label: string;
  description: string;
  permissions: PolicyAction[];
}

export interface UserProfile {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  avatarColor: string;
  currency: string;
  locale: string;
  language: AppLanguage;
  themePreference: 'light' | 'dark' | 'system';
  vaultEncryptionEnabled: boolean;
  budgetAlertThreshold: number;
  weeklyDigestEnabled: boolean;
  dailyCheckinEnabled: boolean;
  dailyReminderTime: string;
  weeklyReviewFrequency: 'weekly' | 'biweekly' | 'off';
  weeklyReviewDay: number;
  smartRemindersEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Household {
  id: number;
  name: string;
  ownerUid: string;
  baseCurrency: string;
  monthlyIncomeTarget: string;
  syncVersion?: number;
  createdAt: string;
}

export interface WorkspaceSummary {
  householdId: number;
  name: string;
  role: HouseholdRole;
  baseCurrency: string;
}

export interface PendingInvitation {
  memberId: number;
  householdId: number;
  householdName: string;
  role: HouseholdRole;
  invitedAsName: string;
  createdAt: string;
}

export interface HouseholdMember {
  id: number;
  householdId: number;
  userUid: string | null;
  email: string;
  name: string;
  role: HouseholdRole;
  monthlyAllowance: string;
  status: 'active' | 'invited' | 'declined';
  createdAt: string;
}

export type AccountType =
  | 'checking'
  | 'savings'
  | 'mobile_money'
  | 'digital_wallet'
  | 'cash'
  | 'credit'
  | 'investment';

export interface Account {
  id: number;
  householdId: number;
  ownerUid: string;
  name: string;
  institution: string;
  type: AccountType;
  mask: string;
  balance: string;
  currency: string;
  isShared: boolean;
  connectionSource?: AccountConnectionSource | string;
  externalProviderId?: string | null;
  syncMetadata?: SyncMetadata | null;
  encryptedNotes: string | null;
  lastVerifiedAt: string | null;
  lastVerifiedBalance: string | null;
  version?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: number;
  householdId: number;
  ownerUid: string;
  scope: RecordScope;
  name: string;
  type: 'expense' | 'income';
  color: string;
  monthlyLimit: string;
  createdAt: string;
}

export interface Transaction {
  id: number;
  householdId: number;
  accountId: number;
  categoryId: number | null;
  createdByUid: string;
  memberName: string;
  scope: RecordScope;
  importBatchId: number | null;
  source?: RecordSource | string;
  externalId?: string | null;
  verificationStatus?: VerificationStatus;
  syncMetadata?: SyncMetadata | null;
  transferGroupId?: string | null;
  transferDirection?: 'out' | 'in' | null;
  relatedAccountId?: number | null;
  type: 'expense' | 'income' | 'transfer';
  amount: string;
  merchant: string;
  date: string;
  status: 'cleared' | 'pending';
  isRecurring: boolean;
  recurrenceInterval: string | null;
  notes: string | null;
  isSummarized?: boolean;
  summaryStartDate?: string | null;
  summaryEndDate?: string | null;
  summaryOriginalAmount?: string | null;
  deductedFromSummaryId?: number | null;
  absorbedSummaryAmount?: string | null;
  version?: number;
  updatedAt?: string;
  createdAt: string;
}

export interface TransactionTemplate {
  id: number;
  householdId: number;
  ownerUid: string;
  scope: RecordScope;
  name: string;
  type: 'expense' | 'income' | 'transfer';
  accountId: number | null;
  toAccountId: number | null;
  categoryId: number | null;
  amount: string | null;
  merchant: string;
  notes: string | null;
  usageCount: number;
  lastUsedAt: string;
  createdAt: string;
}

export interface DailyCheckin {
  id: number;
  householdId: number;
  userUid: string;
  checkinDate: string;
  status: 'recorded' | 'no_activity' | 'snoozed' | 'skipped';
  activityCount: number;
  updatedAt: string;
}

export interface WeeklyAccountCheck {
  accountId: number;
  accountName: string;
  currency: string;
  recordedBalance: number;
  actualBalance: number;
  difference: number;
  resolution?: 'matched' | 'detailed' | 'summarized' | 'adjusted' | 'pending';
}

export interface WeeklyReconciliation {
  id: number;
  householdId: number;
  userUid: string;
  weekStart: string;
  weekEnd: string;
  status: 'completed' | 'skipped';
  recordedIncomeTotal: string;
  recordedExpenseTotal: string;
  actualBalancesJson: string;
  differenceTotal: string;
  notes: string | null;
  completedAt: string;
}

export interface SavingsGoal {
  id: number;
  householdId: number;
  ownerUid: string;
  scope: RecordScope;
  title: string;
  targetAmount: string;
  currentAmount: string;
  targetDate: string;
  priority: 'high' | 'medium' | 'low';
  linkedAccountId: number | null;
  version?: number;
  updatedAt?: string;
  createdAt: string;
}

export type BillKind = 'bill' | 'subscription';
export type BillFrequency = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly';

export interface Bill {
  id: number;
  householdId: number;
  ownerUid: string;
  scope: RecordScope;
  title: string;
  kind: BillKind;
  frequency: BillFrequency;
  vendor: string | null;
  amount: string;
  dueDay: number;
  nextDueDate: string | null;
  reminderDaysBefore: number;
  isActive: boolean;
  categoryId: number | null;
  accountId: number | null;
  autopay: boolean;
  lastPaidMonth: string | null;
  createdAt: string;
}

export interface Contribution {
  id: number;
  householdId: number;
  memberId: number | null;
  userUid: string;
  memberName: string;
  targetType: 'household_pool' | 'shared_goal' | 'shared_expense';
  goalId: number | null;
  accountId: number | null;
  amount: string;
  date: string;
  note: string | null;
  createdAt: string;
}

export type ContactRelationship =
  | 'friend'
  | 'family'
  | 'landlord'
  | 'lender'
  | 'colleague'
  | 'other';

export type MessageChannel = 'whatsapp' | 'sms' | 'email';

export interface Contact {
  id: number;
  householdId: number;
  ownerUid: string;
  scope: RecordScope;
  name: string;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  relationship: ContactRelationship;
  preferredChannel: MessageChannel;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export type DebtDirection = 'owed_by_me' | 'owed_to_me';
export type DebtStatus = 'active' | 'partially_paid' | 'settled' | 'overdue';
export type InstallmentFrequency = 'one_time' | 'weekly' | 'biweekly' | 'monthly' | 'custom';

export interface Debt {
  id: number;
  householdId: number;
  ownerUid: string;
  scope: RecordScope;
  contactId: number;
  title: string;
  direction: DebtDirection;
  principalAmount: string;
  remainingAmount: string;
  currency: string;
  interestRatePct: string;
  agreementTerms: string | null;
  agreementDate: string;
  dueDate: string;
  installmentCount: number;
  installmentFrequency: InstallmentFrequency;
  status: DebtStatus;
  linkedAccountId: number | null;
  notes: string | null;
  version?: number;
  createdAt: string;
  updatedAt: string;
}

export interface DebtInstallment {
  id: number;
  householdId: number;
  debtId: number;
  installmentNumber: number;
  dueDate: string;
  amountDue: string;
  amountPaid: string;
  status: 'pending' | 'partial' | 'paid' | 'overdue';
  paidDate: string | null;
  notes: string | null;
}

export interface DebtPayment {
  id: number;
  householdId: number;
  debtId: number;
  installmentId: number | null;
  accountId: number | null;
  recordedByUid: string;
  amount: string;
  paymentDate: string;
  method: 'bank_transfer' | 'cash' | 'card' | 'digital_wallet' | 'other';
  notes: string | null;
  createdAt: string;
}

export interface RepaymentMessageDraft {
  id: number;
  householdId: number;
  ownerUid: string;
  debtId: number;
  contactId: number;
  channel: MessageChannel;
  tone: 'friendly' | 'neutral' | 'firm' | 'thank_you';
  subject: string | null;
  messageBody: string;
  status: 'pending_approval' | 'approved' | 'shared' | 'dismissed';
  approvedAt: string | null;
  sharedAt: string | null;
  createdAt: string;
}

export type ReservationPurpose = 'rent' | 'fees' | 'repayment' | 'goal' | 'taxes' | 'other';

export interface Reservation {
  id: number;
  householdId: number;
  ownerUid: string;
  scope: RecordScope;
  accountId: number;
  title: string;
  purpose: ReservationPurpose;
  amount: string;
  dueDate: string | null;
  linkedDebtId: number | null;
  linkedGoalId: number | null;
  linkedBillId: number | null;
  status: 'active' | 'released' | 'fulfilled';
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Reminder {
  id: number;
  householdId: number;
  ownerUid: string;
  scope: RecordScope;
  title: string;
  dueDate: string;
  reminderDate: string;
  category: 'bill' | 'subscription' | 'debt' | 'reservation' | 'goal' | 'custom';
  amount: string | null;
  linkedBillId: number | null;
  linkedDebtId: number | null;
  linkedReservationId: number | null;
  status: 'active' | 'snoozed' | 'completed' | 'dismissed';
  notes: string | null;
  createdAt: string;
}

export interface AppNotification {
  id: number;
  householdId: number;
  userUid: string;
  type: string;
  severity: 'info' | 'warning' | 'urgent';
  title: string;
  message: string;
  actionSection: NavSection;
  sourceKey: string;
  isRead: boolean;
  dismissed: boolean;
  createdAt: string;
}

export interface StoredDocument {
  id: number;
  householdId: number;
  ownerUid: string;
  scope: RecordScope;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  docType: string;
  linkedTransactionId: number | null;
  linkedDebtId: number | null;
  createdAt: string;
}

export interface ImportBatch {
  id: number;
  householdId: number;
  ownerUid: string;
  fileName: string;
  format: 'csv' | 'excel' | 'pdf';
  totalRows: number;
  importedCount: number;
  skippedDuplicates: number;
  accountId: number | null;
  scope: RecordScope;
  createdAt: string;
}

export interface AiActionDraft {
  id: number;
  householdId: number;
  userUid: string;
  title: string;
  summary: string;
  actionType: string;
  payloadJson: string;
  status: 'pending' | 'confirmed' | 'dismissed';
  createdAt: string;
  resolvedAt: string | null;
}

export interface AiMessage {
  id: number;
  householdId: number;
  userUid: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface WorkspaceData {
  profile: UserProfile;
  household: Household;
  membership: HouseholdMember;
  role: HouseholdRole;
  workspaces: WorkspaceSummary[];
  pendingInvitations: PendingInvitation[];
  policies: Record<HouseholdRole, RolePolicy>;
  members: HouseholdMember[];
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  goals: SavingsGoal[];
  bills: Bill[];
  contributions: Contribution[];
  contacts: Contact[];
  debts: Debt[];
  debtInstallments: DebtInstallment[];
  debtPayments: DebtPayment[];
  repaymentDrafts: RepaymentMessageDraft[];
  reservations: Reservation[];
  reminders: Reminder[];
  notifications: AppNotification[];
  documents: StoredDocument[];
  importBatches: ImportBatch[];
  aiDrafts: AiActionDraft[];
  aiMessages: AiMessage[];
  transactionTemplates: TransactionTemplate[];
  dailyCheckins: DailyCheckin[];
  weeklyReconciliations: WeeklyReconciliation[];
  devices?: DeviceSession[];
  auditLogs?: FinancialAuditLog[];
}

export interface DeviceSession {
  id: number;
  uid: string;
  deviceId: string;
  deviceName: string;
  platform: 'web' | 'android' | 'ios';
  appVersion: string;
  lastSeenAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface FinancialAuditLog {
  id: number;
  householdId: number;
  actorUid: string;
  deviceId: string | null;
  platform: 'web' | 'android' | 'ios';
  entityType: string;
  entityId: number | null;
  action: string;
  summary: string;
  createdAt: string;
}

export type NavSection =
  | 'dashboard'
  | 'forecasting'
  | 'transactions'
  | 'reconciliation'
  | 'accounts'
  | 'reservations'
  | 'debts'
  | 'calendar'
  | 'budgets'
  | 'goals'
  | 'imports'
  | 'analytics'
  | 'assistant'
  | 'household'
  | 'settings';

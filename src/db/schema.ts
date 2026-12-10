import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull(),
  avatarColor: text('avatar_color').notNull().default('#0F766E'),
  currency: text('currency').notNull().default('RWF'),
  locale: text('locale').notNull().default('en-US'),
  language: text('language').notNull().default('en'),
  themePreference: text('theme_preference').notNull().default('system'),
  vaultEncryptionEnabled: boolean('vault_encryption_enabled').notNull().default(true),
  budgetAlertThreshold: integer('budget_alert_threshold').notNull().default(85),
  weeklyDigestEnabled: boolean('weekly_digest_enabled').notNull().default(true),
  dailyCheckinEnabled: boolean('daily_checkin_enabled').notNull().default(true),
  dailyReminderTime: text('daily_reminder_time').notNull().default('20:00'),
  weeklyReviewFrequency: text('weekly_review_frequency').notNull().default('weekly'),
  weeklyReviewDay: integer('weekly_review_day').notNull().default(0),
  smartRemindersEnabled: boolean('smart_reminders_enabled').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const households = pgTable('households', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  ownerUid: text('owner_uid').notNull(),
  baseCurrency: text('base_currency').notNull().default('RWF'),
  monthlyIncomeTarget: numeric('monthly_income_target', { precision: 14, scale: 2 })
    .notNull()
    .default('0'),
  syncVersion: integer('sync_version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const householdMembers = pgTable('household_members', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  userUid: text('user_uid'),
  email: text('email').notNull(),
  name: text('name').notNull(),
  role: text('role').notNull().default('member'), // 'owner' | 'partner' | 'member' | 'viewer'
  monthlyAllowance: numeric('monthly_allowance', { precision: 14, scale: 2 })
    .notNull()
    .default('0'),
  status: text('status').notNull().default('active'), // 'active' | 'invited' | 'declined'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const accounts = pgTable('accounts', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  ownerUid: text('owner_uid').notNull(),
  name: text('name').notNull(),
  institution: text('institution').notNull(),
  type: text('type').notNull(), // 'checking' | 'savings' | 'mobile_money' | 'digital_wallet' | 'cash' | 'credit' | 'investment'
  mask: text('mask').notNull().default('0000'),
  balance: numeric('balance', { precision: 14, scale: 2 }).notNull().default('0'),
  currency: text('currency').notNull().default('RWF'),
  isShared: boolean('is_shared').notNull().default(false), // Private by default
  connectionSource: text('connection_source').notNull().default('manual'), // 'manual' | 'open_banking_api' | 'mobile_money_api' | 'digital_wallet_api'
  encryptedNotes: text('encrypted_notes'),
  lastVerifiedAt: timestamp('last_verified_at'),
  lastVerifiedBalance: numeric('last_verified_balance', { precision: 14, scale: 2 }),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const categories = pgTable('categories', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  ownerUid: text('owner_uid').notNull().default(''),
  scope: text('scope').notNull().default('personal'), // 'personal' | 'shared'
  name: text('name').notNull(),
  type: text('type').notNull(), // 'expense' | 'income'
  color: text('color').notNull().default('#10B981'),
  monthlyLimit: numeric('monthly_limit', { precision: 14, scale: 2 })
    .notNull()
    .default('0'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const transactions = pgTable('transactions', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  accountId: integer('account_id')
    .references(() => accounts.id, { onDelete: 'cascade' })
    .notNull(),
  categoryId: integer('category_id').references(() => categories.id, {
    onDelete: 'set null',
  }),
  createdByUid: text('created_by_uid').notNull(),
  memberName: text('member_name').notNull(),
  scope: text('scope').notNull().default('personal'), // 'personal' | 'shared'
  importBatchId: integer('import_batch_id'),
  source: text('source').notNull().default('manual'), // 'manual' | 'csv_import' | 'excel_import' | 'pdf_import' | 'bill_payment' | 'debt_repayment' | 'reservation_fulfillment' | 'internal_transfer' | 'ai_confirmed_draft'
  transferGroupId: text('transfer_group_id'),
  transferDirection: text('transfer_direction'), // 'out' | 'in' | null
  relatedAccountId: integer('related_account_id'),
  type: text('type').notNull(), // 'expense' | 'income' | 'transfer'
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  merchant: text('merchant').notNull(),
  date: text('date').notNull(), // YYYY-MM-DD
  status: text('status').notNull().default('cleared'), // 'cleared' | 'pending'
  isRecurring: boolean('is_recurring').notNull().default(false),
  recurrenceInterval: text('recurrence_interval'),
  notes: text('notes'),
  isSummarized: boolean('is_summarized').notNull().default(false),
  summaryStartDate: text('summary_start_date'),
  summaryEndDate: text('summary_end_date'),
  summaryOriginalAmount: numeric('summary_original_amount', { precision: 14, scale: 2 }),
  deductedFromSummaryId: integer('deducted_from_summary_id'),
  absorbedSummaryAmount: numeric('absorbed_summary_amount', { precision: 14, scale: 2 }),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const transactionTemplates = pgTable('transaction_templates', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  ownerUid: text('owner_uid').notNull(),
  scope: text('scope').notNull().default('personal'),
  name: text('name').notNull(),
  type: text('type').notNull().default('expense'),
  accountId: integer('account_id').references(() => accounts.id, {
    onDelete: 'set null',
  }),
  toAccountId: integer('to_account_id').references(() => accounts.id, {
    onDelete: 'set null',
  }),
  categoryId: integer('category_id').references(() => categories.id, {
    onDelete: 'set null',
  }),
  amount: numeric('amount', { precision: 14, scale: 2 }),
  merchant: text('merchant').notNull(),
  notes: text('notes'),
  usageCount: integer('usage_count').notNull().default(1),
  lastUsedAt: timestamp('last_used_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const dailyCheckins = pgTable('daily_checkins', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  userUid: text('user_uid').notNull(),
  checkinDate: text('checkin_date').notNull(),
  status: text('status').notNull().default('recorded'), // 'recorded' | 'no_activity' | 'snoozed' | 'skipped'
  activityCount: integer('activity_count').notNull().default(0),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const weeklyReconciliations = pgTable('weekly_reconciliations', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  userUid: text('user_uid').notNull(),
  weekStart: text('week_start').notNull(),
  weekEnd: text('week_end').notNull(),
  status: text('status').notNull().default('completed'), // 'completed' | 'skipped'
  recordedIncomeTotal: numeric('recorded_income_total', { precision: 14, scale: 2 })
    .notNull()
    .default('0'),
  recordedExpenseTotal: numeric('recorded_expense_total', { precision: 14, scale: 2 })
    .notNull()
    .default('0'),
  actualBalancesJson: text('actual_balances_json').notNull().default('[]'),
  differenceTotal: numeric('difference_total', { precision: 14, scale: 2 })
    .notNull()
    .default('0'),
  notes: text('notes'),
  completedAt: timestamp('completed_at').defaultNow().notNull(),
});

export const savingsGoals = pgTable('savings_goals', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  ownerUid: text('owner_uid').notNull(),
  scope: text('scope').notNull().default('personal'), // 'personal' | 'shared'
  title: text('title').notNull(),
  targetAmount: numeric('target_amount', { precision: 14, scale: 2 }).notNull(),
  currentAmount: numeric('current_amount', { precision: 14, scale: 2 })
    .notNull()
    .default('0'),
  targetDate: text('target_date').notNull(),
  priority: text('priority').notNull().default('medium'), // 'high' | 'medium' | 'low'
  linkedAccountId: integer('linked_account_id').references(() => accounts.id, {
    onDelete: 'set null',
  }),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const bills = pgTable('bills', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  ownerUid: text('owner_uid').notNull(),
  scope: text('scope').notNull().default('personal'), // 'personal' | 'shared'
  title: text('title').notNull(),
  kind: text('kind').notNull().default('bill'), // 'bill' | 'subscription'
  frequency: text('frequency').notNull().default('monthly'), // 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly'
  vendor: text('vendor'),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  dueDay: integer('due_day').notNull(),
  nextDueDate: text('next_due_date'),
  reminderDaysBefore: integer('reminder_days_before').notNull().default(3),
  isActive: boolean('is_active').notNull().default(true),
  categoryId: integer('category_id').references(() => categories.id, {
    onDelete: 'set null',
  }),
  accountId: integer('account_id').references(() => accounts.id, {
    onDelete: 'set null',
  }),
  autopay: boolean('autopay').notNull().default(false),
  lastPaidMonth: text('last_paid_month'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const contributions = pgTable('contributions', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  memberId: integer('member_id').references(() => householdMembers.id, {
    onDelete: 'set null',
  }),
  userUid: text('user_uid').notNull(),
  memberName: text('member_name').notNull(),
  targetType: text('target_type').notNull().default('household_pool'), // 'household_pool' | 'shared_goal' | 'shared_expense'
  goalId: integer('goal_id').references(() => savingsGoals.id, {
    onDelete: 'set null',
  }),
  accountId: integer('account_id').references(() => accounts.id, {
    onDelete: 'set null',
  }),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  date: text('date').notNull(),
  note: text('note'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const importBatches = pgTable('import_batches', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  ownerUid: text('owner_uid').notNull(),
  fileName: text('file_name').notNull(),
  format: text('format').notNull(), // 'csv' | 'excel' | 'pdf'
  totalRows: integer('total_rows').notNull().default(0),
  importedCount: integer('imported_count').notNull().default(0),
  skippedDuplicates: integer('skipped_duplicates').notNull().default(0),
  accountId: integer('account_id').references(() => accounts.id, {
    onDelete: 'set null',
  }),
  scope: text('scope').notNull().default('personal'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const contacts = pgTable('contacts', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  ownerUid: text('owner_uid').notNull(),
  scope: text('scope').notNull().default('personal'), // 'personal' | 'shared'
  name: text('name').notNull(),
  email: text('email'),
  phone: text('phone'),
  whatsapp: text('whatsapp'),
  relationship: text('relationship').notNull().default('friend'), // 'friend' | 'family' | 'landlord' | 'lender' | 'colleague' | 'other'
  preferredChannel: text('preferred_channel').notNull().default('whatsapp'), // 'whatsapp' | 'sms' | 'email'
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const debts = pgTable('debts', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  ownerUid: text('owner_uid').notNull(),
  scope: text('scope').notNull().default('personal'), // 'personal' | 'shared'
  contactId: integer('contact_id')
    .references(() => contacts.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  direction: text('direction').notNull(), // 'owed_by_me' | 'owed_to_me'
  principalAmount: numeric('principal_amount', { precision: 14, scale: 2 }).notNull(),
  remainingAmount: numeric('remaining_amount', { precision: 14, scale: 2 }).notNull(),
  currency: text('currency').notNull().default('RWF'),
  interestRatePct: numeric('interest_rate_pct', { precision: 6, scale: 2 })
    .notNull()
    .default('0.00'),
  agreementTerms: text('agreement_terms'),
  agreementDate: text('agreement_date').notNull(),
  dueDate: text('due_date').notNull(),
  installmentCount: integer('installment_count').notNull().default(1),
  installmentFrequency: text('installment_frequency').notNull().default('one_time'), // 'one_time' | 'weekly' | 'biweekly' | 'monthly' | 'custom'
  status: text('status').notNull().default('active'), // 'active' | 'partially_paid' | 'settled' | 'overdue'
  linkedAccountId: integer('linked_account_id').references(() => accounts.id, {
    onDelete: 'set null',
  }),
  notes: text('notes'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const debtInstallments = pgTable('debt_installments', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  debtId: integer('debt_id')
    .references(() => debts.id, { onDelete: 'cascade' })
    .notNull(),
  installmentNumber: integer('installment_number').notNull(),
  dueDate: text('due_date').notNull(),
  amountDue: numeric('amount_due', { precision: 14, scale: 2 }).notNull(),
  amountPaid: numeric('amount_paid', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
  status: text('status').notNull().default('pending'), // 'pending' | 'partial' | 'paid' | 'overdue'
  paidDate: text('paid_date'),
  notes: text('notes'),
});

export const debtPayments = pgTable('debt_payments', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  debtId: integer('debt_id')
    .references(() => debts.id, { onDelete: 'cascade' })
    .notNull(),
  installmentId: integer('installment_id').references(() => debtInstallments.id, {
    onDelete: 'set null',
  }),
  accountId: integer('account_id').references(() => accounts.id, {
    onDelete: 'set null',
  }),
  recordedByUid: text('recorded_by_uid').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  paymentDate: text('payment_date').notNull(),
  method: text('method').notNull().default('bank_transfer'), // 'bank_transfer' | 'cash' | 'card' | 'digital_wallet' | 'other'
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const repaymentMessageDrafts = pgTable('repayment_message_drafts', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  ownerUid: text('owner_uid').notNull(),
  debtId: integer('debt_id')
    .references(() => debts.id, { onDelete: 'cascade' })
    .notNull(),
  contactId: integer('contact_id')
    .references(() => contacts.id, { onDelete: 'cascade' })
    .notNull(),
  channel: text('channel').notNull().default('whatsapp'), // 'whatsapp' | 'sms' | 'email'
  tone: text('tone').notNull().default('friendly'), // 'friendly' | 'neutral' | 'firm' | 'thank_you'
  subject: text('subject'),
  messageBody: text('message_body').notNull(),
  status: text('status').notNull().default('pending_approval'), // 'pending_approval' | 'approved' | 'shared' | 'dismissed'
  approvedAt: timestamp('approved_at'),
  sharedAt: timestamp('shared_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const reservations = pgTable('reservations', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  ownerUid: text('owner_uid').notNull(),
  scope: text('scope').notNull().default('personal'), // 'personal' | 'shared'
  accountId: integer('account_id')
    .references(() => accounts.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  purpose: text('purpose').notNull().default('rent'), // 'rent' | 'fees' | 'repayment' | 'goal' | 'taxes' | 'other'
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  dueDate: text('due_date'),
  linkedDebtId: integer('linked_debt_id').references(() => debts.id, {
    onDelete: 'set null',
  }),
  linkedGoalId: integer('linked_goal_id').references(() => savingsGoals.id, {
    onDelete: 'set null',
  }),
  linkedBillId: integer('linked_bill_id').references(() => bills.id, {
    onDelete: 'set null',
  }),
  status: text('status').notNull().default('active'), // 'active' | 'released' | 'fulfilled'
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const reminders = pgTable('reminders', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  ownerUid: text('owner_uid').notNull(),
  scope: text('scope').notNull().default('personal'), // 'personal' | 'shared'
  title: text('title').notNull(),
  dueDate: text('due_date').notNull(),
  reminderDate: text('reminder_date').notNull(),
  category: text('category').notNull().default('custom'), // 'bill' | 'subscription' | 'debt' | 'reservation' | 'goal' | 'custom'
  amount: numeric('amount', { precision: 14, scale: 2 }),
  linkedBillId: integer('linked_bill_id').references(() => bills.id, {
    onDelete: 'set null',
  }),
  linkedDebtId: integer('linked_debt_id').references(() => debts.id, {
    onDelete: 'set null',
  }),
  linkedReservationId: integer('linked_reservation_id').references(() => reservations.id, {
    onDelete: 'set null',
  }),
  status: text('status').notNull().default('active'), // 'active' | 'snoozed' | 'completed' | 'dismissed'
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  userUid: text('user_uid').notNull(),
  type: text('type').notNull(), // 'bill_due' | 'subscription_renewal' | 'debt_due' | 'debt_overdue' | 'installment_due' | 'reservation_shortfall' | 'budget_alert' | 'reminder'
  severity: text('severity').notNull().default('info'), // 'info' | 'warning' | 'urgent'
  title: text('title').notNull(),
  message: text('message').notNull(),
  actionSection: text('action_section').notNull().default('calendar'),
  sourceKey: text('source_key').notNull(),
  isRead: boolean('is_read').notNull().default(false),
  dismissed: boolean('dismissed').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const documents = pgTable('documents', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  ownerUid: text('owner_uid').notNull(),
  scope: text('scope').notNull().default('personal'), // 'personal' | 'shared'
  title: text('title').notNull(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull().default(0),
  docType: text('doc_type').notNull().default('statement'), // 'statement' | 'receipt' | 'tax' | 'spreadsheet' | 'agreement' | 'payment_proof' | 'other'
  contentBase64: text('content_base64').notNull(),
  linkedTransactionId: integer('linked_transaction_id').references(() => transactions.id, {
    onDelete: 'set null',
  }),
  linkedDebtId: integer('linked_debt_id').references(() => debts.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const aiActionDrafts = pgTable('ai_action_drafts', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  userUid: text('user_uid').notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  actionType: text('action_type').notNull(),
  payloadJson: text('payload_json').notNull(),
  status: text('status').notNull().default('pending'), // 'pending' | 'confirmed' | 'dismissed'
  createdAt: timestamp('created_at').defaultNow().notNull(),
  resolvedAt: timestamp('resolved_at'),
});

export const aiMessages = pgTable('ai_messages', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  userUid: text('user_uid').notNull(),
  role: text('role').notNull(), // 'user' | 'assistant'
  content: text('content').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const apiIdempotencyKeys = pgTable('api_idempotency_keys', {
  cacheKey: text('cache_key').primaryKey(),
  responseStatus: integer('response_status').notNull().default(201),
  responseJson: text('response_json').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const deviceSessions = pgTable(
  'device_sessions',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull(),
    deviceId: text('device_id').notNull(),
    deviceName: text('device_name').notNull(),
    platform: text('platform').notNull().default('web'), // 'web' | 'android' | 'ios'
    appVersion: text('app_version').notNull().default('1.0.0'),
    pushToken: text('push_token'),
    lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('device_sessions_uid_device_idx').on(table.uid, table.deviceId)]
);

export const financialAuditLogs = pgTable('financial_audit_logs', {
  id: serial('id').primaryKey(),
  householdId: integer('household_id')
    .references(() => households.id, { onDelete: 'cascade' })
    .notNull(),
  actorUid: text('actor_uid').notNull(),
  deviceId: text('device_id'),
  platform: text('platform').default('web'),
  entityType: text('entity_type').notNull(),
  entityId: integer('entity_id'),
  action: text('action').notNull(),
  summary: text('summary').notNull(),
  beforeJson: text('before_json'),
  afterJson: text('after_json'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const householdsRelations = relations(households, ({ many }) => ({
  members: many(householdMembers),
  accounts: many(accounts),
  categories: many(categories),
  transactions: many(transactions),
  savingsGoals: many(savingsGoals),
  bills: many(bills),
  contributions: many(contributions),
  contacts: many(contacts),
  debts: many(debts),
  reservations: many(reservations),
  reminders: many(reminders),
  notifications: many(notifications),
  documents: many(documents),
  importBatches: many(importBatches),
}));

export const householdMembersRelations = relations(householdMembers, ({ one }) => ({
  household: one(households, {
    fields: [householdMembers.householdId],
    references: [households.id],
  }),
}));

export const accountsRelations = relations(accounts, ({ one, many }) => ({
  household: one(households, {
    fields: [accounts.householdId],
    references: [households.id],
  }),
  transactions: many(transactions),
}));

export const categoriesRelations = relations(categories, ({ one, many }) => ({
  household: one(households, {
    fields: [categories.householdId],
    references: [households.id],
  }),
  transactions: many(transactions),
}));

export const transactionsRelations = relations(transactions, ({ one }) => ({
  household: one(households, {
    fields: [transactions.householdId],
    references: [households.id],
  }),
  account: one(accounts, {
    fields: [transactions.accountId],
    references: [accounts.id],
  }),
  category: one(categories, {
    fields: [transactions.categoryId],
    references: [categories.id],
  }),
}));

export const savingsGoalsRelations = relations(savingsGoals, ({ one }) => ({
  household: one(households, {
    fields: [savingsGoals.householdId],
    references: [households.id],
  }),
  linkedAccount: one(accounts, {
    fields: [savingsGoals.linkedAccountId],
    references: [accounts.id],
  }),
}));

export const billsRelations = relations(bills, ({ one }) => ({
  household: one(households, {
    fields: [bills.householdId],
    references: [households.id],
  }),
  category: one(categories, {
    fields: [bills.categoryId],
    references: [categories.id],
  }),
  account: one(accounts, {
    fields: [bills.accountId],
    references: [accounts.id],
  }),
}));

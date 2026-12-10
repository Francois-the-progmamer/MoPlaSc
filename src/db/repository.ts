import { randomUUID } from 'crypto';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  accounts,
  aiActionDrafts,
  aiMessages,
  bills,
  categories,
  contacts,
  contributions,
  dailyCheckins,
  debtInstallments,
  debtPayments,
  debts,
  documents,
  householdMembers,
  households,
  importBatches,
  reminders,
  repaymentMessageDrafts,
  reservations,
  savingsGoals,
  transactionTemplates,
  transactions,
  users,
  weeklyReconciliations,
} from './schema.ts';
import {
  canAccessAccount,
  canAccessScopedRecord,
  hasPermission,
  type HouseholdRole,
  ROLE_POLICIES,
} from '../middleware/policies.ts';
import {
  AiServiceError,
  askFinancialAssistant,
  type AssistantDraftProposal,
  type AuthorizedFinanceSnapshot,
  type SupportedAiLanguage,
} from '../lib/gemini-assistant.ts';
import { convertCurrency, normalizeCurrencyCode } from '../lib/currency.ts';
import {
  deriveBaselineMetrics,
  type ForecastHorizon,
  runForecastProjection,
} from '../lib/forecasting.ts';
import type { WorkspaceData } from '../types/finance.ts';
import { computeSummaryOffset } from '../lib/reconciliation.ts';
import { syncWorkspaceNotifications } from './notifications-sync.ts';
import {
  type AuditContext,
  bumpHouseholdSyncVersion,
  listAuditLogs,
  listDeviceSessions,
  recordAuditLog,
} from './sync-repository.ts';

const DEFAULT_CATEGORIES = [
  { name: 'Housing & Rent', type: 'expense', color: '#0F172A', monthlyLimit: '0.00' },
  { name: 'Groceries', type: 'expense', color: '#059669', monthlyLimit: '0.00' },
  { name: 'Utilities & Internet', type: 'expense', color: '#0284C7', monthlyLimit: '0.00' },
  { name: 'Dining & Coffee', type: 'expense', color: '#D97706', monthlyLimit: '0.00' },
  { name: 'Transportation', type: 'expense', color: '#475569', monthlyLimit: '0.00' },
  { name: 'Healthcare', type: 'expense', color: '#DC2626', monthlyLimit: '0.00' },
  { name: 'Personal & Family', type: 'expense', color: '#0D9488', monthlyLimit: '0.00' },
  { name: 'Salary & Paycheck', type: 'income', color: '#10B981', monthlyLimit: '0.00' },
  { name: 'Other Income', type: 'income', color: '#34D399', monthlyLimit: '0.00' },
];

export class PolicyError extends Error {
  status: number;
  code?: string;
  serverRecord?: unknown;
  constructor(
    message: string,
    status = 403,
    options?: { code?: string; serverRecord?: unknown }
  ) {
    super(message);
    this.status = status;
    this.code = options?.code;
    this.serverRecord = options?.serverRecord;
  }
}

function toMoneyString(value: number): string {
  return value.toFixed(2);
}

function parseMoney(value: string | number | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function computeBalanceDelta(accountType: string, txType: string, amount: number): number {
  if (accountType === 'credit') {
    if (txType === 'expense') return amount;
    if (txType === 'income') return -amount;
    return 0;
  }
  if (txType === 'income') return amount;
  if (txType === 'expense') return -amount;
  return 0;
}

export async function getOrCreateUserAndWorkspace(
  uid: string,
  email: string,
  displayName?: string,
  requestedHouseholdId?: number
) {
  try {
    const cleanEmail = email.toLowerCase().trim();
    const emailFallback =
      cleanEmail.split('@')[0]?.replace(/[._-]/g, ' ') || 'MoPlaSc Member';
    const trimmedDisplayName = displayName?.trim() || '';
    const cleanName = trimmedDisplayName || emailFallback;

    const existingUsers = await db
      .select()
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);

    let userRecord = existingUsers[0];
    if (!userRecord) {
      const inserted = await db
        .insert(users)
        .values({
          uid,
          email: cleanEmail,
          displayName: cleanName,
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email: cleanEmail,
            ...(trimmedDisplayName ? { displayName: trimmedDisplayName.slice(0, 60) } : {}),
            updatedAt: new Date(),
          },
        })
        .returning();
      userRecord = inserted[0];
    } else if (
      trimmedDisplayName &&
      (userRecord.displayName === emailFallback || userRecord.displayName === 'MoPlaSc Member')
    ) {
      const nextName = trimmedDisplayName.slice(0, 60);
      const [updatedUser] = await db
        .update(users)
        .set({ displayName: nextName, updatedAt: new Date() })
        .where(eq(users.uid, uid))
        .returning();
      if (updatedUser) {
        userRecord = updatedUser;
      }
      const fallbackWorkspaceName = `${emailFallback.split(' ')[0]}'s Workspace`;
      const nextWorkspaceName = `${nextName.split(' ')[0]}'s Workspace`;
      await db
        .update(households)
        .set({ name: nextWorkspaceName })
        .where(and(eq(households.ownerUid, uid), eq(households.name, fallbackWorkspaceName)));
      await db
        .update(householdMembers)
        .set({ name: nextName })
        .where(eq(householdMembers.userUid, uid));
    }

    // Fetch all memberships for user (active or invited)
    const allMemberships = await db
      .select()
      .from(householdMembers)
      .where(
        or(
          eq(householdMembers.userUid, uid),
          eq(householdMembers.email, cleanEmail)
        )
      );

    let activeMemberships = allMemberships.filter((m) => m.status === 'active');

    // Auto-create default personal household if user has no active workspace
    if (activeMemberships.length === 0) {
      const created = await db.transaction(async (tx) => {
        const [newHousehold] = await tx
          .insert(households)
          .values({
            name: `${userRecord.displayName.split(' ')[0]}'s Workspace`,
            ownerUid: uid,
            baseCurrency: userRecord.currency,
            monthlyIncomeTarget: '0.00',
          })
          .returning();

        const [newMember] = await tx
          .insert(householdMembers)
          .values({
            householdId: newHousehold.id,
            userUid: uid,
            email: cleanEmail,
            name: userRecord.displayName,
            role: 'owner',
            monthlyAllowance: '0.00',
            status: 'active',
          })
          .returning();

        await tx.insert(categories).values(
          DEFAULT_CATEGORIES.map((cat) => ({
            householdId: newHousehold.id,
            ownerUid: uid,
            scope: 'personal',
            name: cat.name,
            type: cat.type,
            color: cat.color,
            monthlyLimit: cat.monthlyLimit,
          }))
        );

        return newMember;
      });
      activeMemberships = [created];
    }

    let selectedMembership = requestedHouseholdId
      ? activeMemberships.find((m) => m.householdId === requestedHouseholdId)
      : activeMemberships[0];

    if (!selectedMembership) {
      selectedMembership = activeMemberships[0];
    }

    const pendingInvites = allMemberships.filter((m) => m.status === 'invited');

    return {
      user: userRecord,
      membership: selectedMembership,
      role: selectedMembership.role as HouseholdRole,
      householdId: selectedMembership.householdId,
      activeMemberships,
      pendingInvites,
    };
  } catch (error) {
    console.error('Database error in getOrCreateUserAndWorkspace:', error);
    throw new Error('Unable to load user workspace. Please try again.', { cause: error });
  }
}

export async function getWorkspaceData(
  uid: string,
  email: string,
  displayName?: string,
  requestedHouseholdId?: number
) {
  try {
    const context = await getOrCreateUserAndWorkspace(
      uid,
      email,
      displayName,
      requestedHouseholdId
    );
    const { householdId, role, user, membership, activeMemberships, pendingInvites } = context;

    const allAccessibleHouseholdIds = Array.from(
      new Set([
        ...activeMemberships.map((m) => m.householdId),
        ...pendingInvites.map((m) => m.householdId),
      ])
    );

    const [
      workspaceRows,
      householdRows,
      memberRows,
      accountRows,
      categoryRows,
      transactionRows,
      goalRows,
      billRows,
      contributionRows,
      contactRows,
      debtRows,
      installmentRows,
      paymentRows,
      repaymentDraftRows,
      reservationRows,
      reminderRows,
      documentRows,
      importBatchRows,
      draftRows,
      messageRows,
      templateRows,
      dailyCheckinRows,
      weeklyReconciliationRows,
      deviceRows,
      auditLogRows,
    ] = await Promise.all([
      allAccessibleHouseholdIds.length > 0
        ? db
            .select()
            .from(households)
            .where(inArray(households.id, allAccessibleHouseholdIds))
        : Promise.resolve([]),
      db.select().from(households).where(eq(households.id, householdId)).limit(1),
      db
        .select()
        .from(householdMembers)
        .where(eq(householdMembers.householdId, householdId)),
      db
        .select()
        .from(accounts)
        .where(eq(accounts.householdId, householdId))
        .orderBy(desc(accounts.createdAt)),
      db
        .select()
        .from(categories)
        .where(eq(categories.householdId, householdId)),
      db
        .select()
        .from(transactions)
        .where(eq(transactions.householdId, householdId))
        .orderBy(desc(transactions.date), desc(transactions.id)),
      db
        .select()
        .from(savingsGoals)
        .where(eq(savingsGoals.householdId, householdId))
        .orderBy(desc(savingsGoals.createdAt)),
      db.select().from(bills).where(eq(bills.householdId, householdId)),
      db
        .select()
        .from(contributions)
        .where(eq(contributions.householdId, householdId))
        .orderBy(desc(contributions.date), desc(contributions.id)),
      db
        .select()
        .from(contacts)
        .where(eq(contacts.householdId, householdId))
        .orderBy(contacts.name),
      db
        .select()
        .from(debts)
        .where(eq(debts.householdId, householdId))
        .orderBy(desc(debts.createdAt)),
      db
        .select()
        .from(debtInstallments)
        .where(eq(debtInstallments.householdId, householdId))
        .orderBy(debtInstallments.dueDate, debtInstallments.installmentNumber),
      db
        .select()
        .from(debtPayments)
        .where(eq(debtPayments.householdId, householdId))
        .orderBy(desc(debtPayments.paymentDate), desc(debtPayments.id)),
      db
        .select()
        .from(repaymentMessageDrafts)
        .where(
          and(
            eq(repaymentMessageDrafts.householdId, householdId),
            eq(repaymentMessageDrafts.ownerUid, uid)
          )
        )
        .orderBy(desc(repaymentMessageDrafts.createdAt)),
      db
        .select()
        .from(reservations)
        .where(eq(reservations.householdId, householdId))
        .orderBy(desc(reservations.createdAt)),
      db
        .select()
        .from(reminders)
        .where(eq(reminders.householdId, householdId))
        .orderBy(reminders.reminderDate, reminders.dueDate),
      db
        .select({
          id: documents.id,
          householdId: documents.householdId,
          ownerUid: documents.ownerUid,
          scope: documents.scope,
          title: documents.title,
          fileName: documents.fileName,
          mimeType: documents.mimeType,
          sizeBytes: documents.sizeBytes,
          docType: documents.docType,
          linkedTransactionId: documents.linkedTransactionId,
          linkedDebtId: documents.linkedDebtId,
          createdAt: documents.createdAt,
        })
        .from(documents)
        .where(eq(documents.householdId, householdId))
        .orderBy(desc(documents.createdAt)),
      db
        .select()
        .from(importBatches)
        .where(
          and(
            eq(importBatches.householdId, householdId),
            eq(importBatches.ownerUid, uid)
          )
        )
        .orderBy(desc(importBatches.createdAt)),
      db
        .select()
        .from(aiActionDrafts)
        .where(
          and(
            eq(aiActionDrafts.householdId, householdId),
            eq(aiActionDrafts.userUid, uid)
          )
        )
        .orderBy(desc(aiActionDrafts.createdAt)),
      db
        .select()
        .from(aiMessages)
        .where(
          and(
            eq(aiMessages.householdId, householdId),
            eq(aiMessages.userUid, uid)
          )
        )
        .orderBy(aiMessages.id),
      db
        .select()
        .from(transactionTemplates)
        .where(eq(transactionTemplates.householdId, householdId))
        .orderBy(desc(transactionTemplates.usageCount), desc(transactionTemplates.lastUsedAt)),
      db
        .select()
        .from(dailyCheckins)
        .where(
          and(
            eq(dailyCheckins.householdId, householdId),
            eq(dailyCheckins.userUid, uid)
          )
        )
        .orderBy(desc(dailyCheckins.checkinDate)),
      db
        .select()
        .from(weeklyReconciliations)
        .where(
          and(
            eq(weeklyReconciliations.householdId, householdId),
            eq(weeklyReconciliations.userUid, uid)
          )
        )
        .orderBy(desc(weeklyReconciliations.weekEnd), desc(weeklyReconciliations.id)),
      listDeviceSessions(uid),
      listAuditLogs(householdId, uid, 40),
    ]);

    const workspaceMap = new Map(workspaceRows.map((h) => [h.id, h]));

    const workspaces = activeMemberships.map((m) => ({
      householdId: m.householdId,
      name: workspaceMap.get(m.householdId)?.name || 'Workspace',
      role: m.role as HouseholdRole,
      baseCurrency: workspaceMap.get(m.householdId)?.baseCurrency || 'RWF',
    }));

    const pendingInvitations = pendingInvites.map((m) => ({
      memberId: m.id,
      householdId: m.householdId,
      householdName: workspaceMap.get(m.householdId)?.name || 'Shared Household',
      role: m.role as HouseholdRole,
      invitedAsName: m.name,
      createdAt: m.createdAt,
    }));

    // Strict private-by-default isolation
    const visibleAccounts = accountRows.filter((acc) => canAccessAccount(acc, uid));
    const visibleAccountIds = new Set(visibleAccounts.map((acc) => acc.id));

    const visibleCategories = categoryRows.filter((cat) =>
      canAccessScopedRecord(cat, uid)
    );
    const visibleTransactions = transactionRows.filter(
      (tx) => visibleAccountIds.has(tx.accountId) && canAccessScopedRecord(tx, uid)
    );
    const visibleGoals = goalRows.filter((g) => canAccessScopedRecord(g, uid));
    const visibleBills = billRows.filter((b) => canAccessScopedRecord(b, uid));
    const visibleContacts = contactRows.filter((c) => canAccessScopedRecord(c, uid));
    const visibleDebts = debtRows.filter((d) => canAccessScopedRecord(d, uid));
    const visibleDebtIds = new Set(visibleDebts.map((d) => d.id));
    const visibleInstallments = installmentRows.filter((i) => visibleDebtIds.has(i.debtId));
    const visibleDebtPayments = paymentRows.filter((p) => visibleDebtIds.has(p.debtId));
    const visibleReservations = reservationRows.filter(
      (r) => visibleAccountIds.has(r.accountId) && canAccessScopedRecord(r, uid)
    );
    const visibleReminders = reminderRows.filter((rem) => canAccessScopedRecord(rem, uid));
    const visibleDocuments = documentRows.filter((d) => canAccessScopedRecord(d, uid));
    const visibleTemplates = templateRows.filter((t) => canAccessScopedRecord(t, uid));

    const activeNotifications = await syncWorkspaceNotifications({
      householdId,
      userUid: uid,
      currency: user.currency || householdRows[0]?.baseCurrency || 'RWF',
      budgetAlertThreshold: user.budgetAlertThreshold || 85,
      accounts: visibleAccounts,
      categories: visibleCategories,
      transactions: visibleTransactions,
      bills: visibleBills,
      contacts: visibleContacts,
      debts: visibleDebts,
      installments: visibleInstallments,
      reservations: visibleReservations,
      reminders: visibleReminders,
    });

    return {
      profile: user,
      household: householdRows[0],
      membership,
      role,
      workspaces,
      pendingInvitations,
      policies: ROLE_POLICIES,
      members: memberRows,
      accounts: visibleAccounts,
      categories: visibleCategories,
      transactions: visibleTransactions,
      goals: visibleGoals,
      bills: visibleBills,
      contributions: contributionRows,
      contacts: visibleContacts,
      debts: visibleDebts,
      debtInstallments: visibleInstallments,
      debtPayments: visibleDebtPayments,
      repaymentDrafts: repaymentDraftRows,
      reservations: visibleReservations,
      reminders: visibleReminders,
      notifications: activeNotifications,
      documents: visibleDocuments,
      importBatches: importBatchRows,
      aiDrafts: draftRows,
      aiMessages: messageRows,
      transactionTemplates: visibleTemplates,
      dailyCheckins: dailyCheckinRows,
      weeklyReconciliations: weeklyReconciliationRows,
      devices: deviceRows,
      auditLogs: auditLogRows,
    };
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in getWorkspaceData:', error);
    throw new Error('Failed to fetch household finance data.', { cause: error });
  }
}

export async function createSharedWorkspace(
  uid: string,
  email: string,
  displayName: string | undefined,
  input: { name: string; baseCurrency: string; monthlyIncomeTarget: number }
) {
  try {
    const cleanEmail = email.toLowerCase().trim();
    const userRows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    const userName = userRows[0]?.displayName || displayName || cleanEmail.split('@')[0];

    return await db.transaction(async (tx) => {
      const [newHousehold] = await tx
        .insert(households)
        .values({
          name: input.name.trim(),
          ownerUid: uid,
          baseCurrency: input.baseCurrency || 'RWF',
          monthlyIncomeTarget: toMoneyString(Math.max(0, input.monthlyIncomeTarget)),
        })
        .returning();

      await tx.insert(householdMembers).values({
        householdId: newHousehold.id,
        userUid: uid,
        email: cleanEmail,
        name: userName,
        role: 'owner',
        monthlyAllowance: '0.00',
        status: 'active',
      });

      await tx.insert(categories).values(
        DEFAULT_CATEGORIES.map((cat) => ({
          householdId: newHousehold.id,
          ownerUid: uid,
          scope: 'shared',
          name: cat.name,
          type: cat.type,
          color: cat.color,
          monthlyLimit: cat.monthlyLimit,
        }))
      );

      return newHousehold;
    });
  } catch (error) {
    console.error('Database error in createSharedWorkspace:', error);
    throw new Error('Failed to create shared household workspace.', { cause: error });
  }
}

export async function respondToInvitation(
  uid: string,
  email: string,
  memberId: number,
  accept: boolean
) {
  try {
    const cleanEmail = email.toLowerCase().trim();
    const userRows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);

    const existing = await db
      .select()
      .from(householdMembers)
      .where(
        and(
          eq(householdMembers.id, memberId),
          eq(householdMembers.email, cleanEmail),
          eq(householdMembers.status, 'invited')
        )
      )
      .limit(1);

    if (!existing[0]) {
      throw new PolicyError('Invitation not found or already resolved.', 404);
    }

    const [updated] = await db
      .update(householdMembers)
      .set({
        userUid: accept ? uid : null,
        status: accept ? 'active' : 'declined',
        name: accept && userRows[0] ? userRows[0].displayName : existing[0].name,
      })
      .where(eq(householdMembers.id, memberId))
      .returning();

    return updated;
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in respondToInvitation:', error);
    throw new Error('Failed to process household invitation.', { cause: error });
  }
}

export async function updateUserProfile(
  uid: string,
  updates: {
    displayName?: string;
    avatarColor?: string;
    currency?: string;
    locale?: string;
    language?: 'en' | 'rw' | 'fr';
    themePreference?: string;
    vaultEncryptionEnabled?: boolean;
    budgetAlertThreshold?: number;
    weeklyDigestEnabled?: boolean;
    dailyCheckinEnabled?: boolean;
    dailyReminderTime?: string;
    weeklyReviewFrequency?: 'weekly' | 'biweekly' | 'off';
    weeklyReviewDay?: number;
    smartRemindersEnabled?: boolean;
  }
) {
  try {
    const [updated] = await db
      .update(users)
      .set({
        ...updates,
        updatedAt: new Date(),
      })
      .where(eq(users.uid, uid))
      .returning();

    if (updates.displayName) {
      await db
        .update(householdMembers)
        .set({ name: updates.displayName })
        .where(eq(householdMembers.userUid, uid));
    }

    return updated;
  } catch (error) {
    console.error('Database error in updateUserProfile:', error);
    throw new Error('Failed to update profile settings.', { cause: error });
  }
}

export async function updateHouseholdSettings(
  uid: string,
  email: string,
  householdId: number | undefined,
  updates: { name?: string; baseCurrency?: string; monthlyIncomeTarget?: number }
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'household:update')) {
      throw new PolicyError('Your role does not permit updating workspace settings.');
    }

    const setValues: Partial<typeof households.$inferInsert> = {};
    if (updates.name !== undefined) setValues.name = updates.name;
    if (updates.baseCurrency !== undefined) setValues.baseCurrency = updates.baseCurrency;
    if (updates.monthlyIncomeTarget !== undefined) {
      setValues.monthlyIncomeTarget = toMoneyString(updates.monthlyIncomeTarget);
    }

    const [updated] = await db
      .update(households)
      .set(setValues)
      .where(eq(households.id, ctx.householdId))
      .returning();

    return updated;
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in updateHouseholdSettings:', error);
    throw new Error('Failed to update household settings.', { cause: error });
  }
}

export async function addHouseholdMember(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: { name: string; email: string; role: HouseholdRole; monthlyAllowance: number }
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'members:manage')) {
      throw new PolicyError('Only the workspace owner can invite members.');
    }

    const [created] = await db
      .insert(householdMembers)
      .values({
        householdId: ctx.householdId,
        email: input.email.toLowerCase().trim(),
        name: input.name.trim(),
        role: input.role,
        monthlyAllowance: toMoneyString(input.monthlyAllowance),
        status: 'invited',
      })
      .returning();

    return created;
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in addHouseholdMember:', error);
    throw new Error('Failed to invite household member.', { cause: error });
  }
}

export async function updateHouseholdMember(
  uid: string,
  email: string,
  householdId: number | undefined,
  memberId: number,
  updates: { role?: HouseholdRole; monthlyAllowance?: number; name?: string }
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'members:manage')) {
      throw new PolicyError('Only the workspace owner can update member policies.');
    }

    const existing = await db
      .select()
      .from(householdMembers)
      .where(
        and(
          eq(householdMembers.id, memberId),
          eq(householdMembers.householdId, ctx.householdId)
        )
      )
      .limit(1);

    if (!existing[0]) {
      throw new PolicyError('Household member not found.', 404);
    }
    if (existing[0].role === 'owner' && updates.role && updates.role !== 'owner') {
      throw new PolicyError('Cannot downgrade the primary workspace owner.');
    }
    if (updates.role === 'owner' && existing[0].role !== 'owner') {
      throw new PolicyError('Cannot promote another member to workspace owner.');
    }

    const setValues: Partial<typeof householdMembers.$inferInsert> = {};
    if (updates.role !== undefined && updates.role !== 'owner') {
      setValues.role = updates.role;
    }
    if (updates.name !== undefined) setValues.name = updates.name.trim();
    if (updates.monthlyAllowance !== undefined) {
      setValues.monthlyAllowance = toMoneyString(updates.monthlyAllowance);
    }

    const [updated] = await db
      .update(householdMembers)
      .set(setValues)
      .where(
        and(
          eq(householdMembers.id, memberId),
          eq(householdMembers.householdId, ctx.householdId)
        )
      )
      .returning();

    return updated;
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in updateHouseholdMember:', error);
    throw new Error('Failed to update household member.', { cause: error });
  }
}

export async function deleteHouseholdMember(
  uid: string,
  email: string,
  householdId: number | undefined,
  memberId: number
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'members:manage')) {
      throw new PolicyError('Only the workspace owner can remove members.');
    }

    const existing = await db
      .select()
      .from(householdMembers)
      .where(
        and(
          eq(householdMembers.id, memberId),
          eq(householdMembers.householdId, ctx.householdId)
        )
      )
      .limit(1);

    if (!existing[0]) {
      throw new PolicyError('Household member not found.', 404);
    }
    if (existing[0].role === 'owner') {
      throw new PolicyError('Cannot remove the workspace owner.');
    }

    await db
      .delete(householdMembers)
      .where(
        and(
          eq(householdMembers.id, memberId),
          eq(householdMembers.householdId, ctx.householdId)
        )
      );

    return { deleted: true };
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in deleteHouseholdMember:', error);
    throw new Error('Failed to remove household member.', { cause: error });
  }
}

export async function createAccount(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    name: string;
    institution: string;
    type: string;
    mask?: string;
    balance: number;
    currency: string;
    isShared: boolean;
    encryptedNotes?: string | null;
  },
  audit?: AuditContext
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'accounts:create')) {
      throw new PolicyError('Your role does not permit creating accounts.');
    }

    return await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(accounts)
        .values({
          householdId: ctx.householdId,
          ownerUid: uid,
          name: input.name.trim(),
          institution: input.institution.trim(),
          type: input.type,
          connectionSource: 'manual',
          mask: (input.mask || '0000').slice(-4).padStart(4, '0'),
          balance: toMoneyString(input.balance),
          currency: input.currency || 'RWF',
          isShared: Boolean(input.isShared), // Private by default when false
          encryptedNotes: input.encryptedNotes ?? null,
        })
        .returning();

      await bumpHouseholdSyncVersion(tx, ctx.householdId);
      await recordAuditLog(tx, {
        householdId: ctx.householdId,
        actorUid: uid,
        deviceId: audit?.deviceId,
        platform: audit?.platform,
        entityType: 'account',
        entityId: created.id,
        action: 'create',
        summary: `Created account "${created.name}" (${created.currency} ${created.balance})`,
        after: { id: created.id, name: created.name, balance: created.balance, currency: created.currency },
      });

      return created;
    });
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in createAccount:', error);
    throw new Error('Failed to create account.', { cause: error });
  }
}

export async function updateAccount(
  uid: string,
  email: string,
  householdId: number | undefined,
  accountId: number,
  updates: {
    name?: string;
    institution?: string;
    balance?: number;
    isShared?: boolean;
    encryptedNotes?: string | null;
    expectedVersion?: number;
  },
  audit?: AuditContext
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    return await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, accountId), eq(accounts.householdId, ctx.householdId)))
        .limit(1);

      if (!existing[0] || !canAccessAccount(existing[0], uid)) {
        throw new PolicyError('Account not found or inaccessible.', 404);
      }

      if (
        existing[0].ownerUid !== uid &&
        !hasPermission(ctx.role, 'accounts:manage_shared')
      ) {
        throw new PolicyError('You do not have permission to edit this shared account.');
      }

      if (
        updates.expectedVersion !== undefined &&
        existing[0].version !== updates.expectedVersion
      ) {
        throw new PolicyError(
          'This account was modified on another device. Latest data has been loaded.',
          409,
          { code: 'VERSION_CONFLICT', serverRecord: existing[0] }
        );
      }

      const setValues: Record<string, unknown> = {
        updatedAt: new Date(),
        version: sql`${accounts.version} + 1`,
      };
      if (updates.name !== undefined) setValues.name = updates.name.trim();
      if (updates.institution !== undefined) setValues.institution = updates.institution.trim();
      if (updates.balance !== undefined) setValues.balance = toMoneyString(updates.balance);
      if (updates.isShared !== undefined) setValues.isShared = updates.isShared;
      if (updates.encryptedNotes !== undefined) setValues.encryptedNotes = updates.encryptedNotes;

      const [updated] = await tx
        .update(accounts)
        .set(setValues)
        .where(and(eq(accounts.id, accountId), eq(accounts.householdId, ctx.householdId)))
        .returning();

      await bumpHouseholdSyncVersion(tx, ctx.householdId);
      await recordAuditLog(tx, {
        householdId: ctx.householdId,
        actorUid: uid,
        deviceId: audit?.deviceId,
        platform: audit?.platform,
        entityType: 'account',
        entityId: updated.id,
        action: 'update',
        summary: `Updated account "${updated.name}"`,
        before: { name: existing[0].name, balance: existing[0].balance, version: existing[0].version },
        after: { name: updated.name, balance: updated.balance, version: updated.version },
      });

      return updated;
    });
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in updateAccount:', error);
    throw new Error('Failed to update account.', { cause: error });
  }
}

export async function deleteAccount(
  uid: string,
  email: string,
  householdId: number | undefined,
  accountId: number,
  audit?: AuditContext
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    return await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, accountId), eq(accounts.householdId, ctx.householdId)))
        .limit(1);

      if (!existing[0] || !canAccessAccount(existing[0], uid)) {
        throw new PolicyError('Account not found or inaccessible.', 404);
      }

      if (
        existing[0].ownerUid !== uid &&
        !hasPermission(ctx.role, 'accounts:manage_shared')
      ) {
        throw new PolicyError('You do not have permission to delete this account.');
      }

      await tx
        .delete(accounts)
        .where(and(eq(accounts.id, accountId), eq(accounts.householdId, ctx.householdId)));

      await bumpHouseholdSyncVersion(tx, ctx.householdId);
      await recordAuditLog(tx, {
        householdId: ctx.householdId,
        actorUid: uid,
        deviceId: audit?.deviceId,
        platform: audit?.platform,
        entityType: 'account',
        entityId: accountId,
        action: 'delete',
        summary: `Deleted account "${existing[0].name}"`,
        before: { id: existing[0].id, name: existing[0].name, balance: existing[0].balance },
      });

      return { deleted: true };
    });
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in deleteAccount:', error);
    throw new Error('Failed to delete account.', { cause: error });
  }
}

export async function createCategory(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    name: string;
    type: string;
    color: string;
    monthlyLimit: number;
    scope?: string;
  }
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'budgets:manage')) {
      throw new PolicyError('Your role does not permit modifying budget categories.');
    }

    const safeScope = input.scope === 'shared' ? 'shared' : 'personal';
    const [created] = await db
      .insert(categories)
      .values({
        householdId: ctx.householdId,
        ownerUid: uid,
        scope: safeScope,
        name: input.name.trim(),
        type: input.type,
        color: input.color,
        monthlyLimit: toMoneyString(input.monthlyLimit),
      })
      .returning();

    return created;
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in createCategory:', error);
    throw new Error('Failed to create budget category.', { cause: error });
  }
}

export async function updateCategory(
  uid: string,
  email: string,
  householdId: number | undefined,
  categoryId: number,
  updates: { name?: string; color?: string; monthlyLimit?: number; scope?: string }
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'budgets:manage')) {
      throw new PolicyError('Your role does not permit modifying budget categories.');
    }

    const existing = await db
      .select()
      .from(categories)
      .where(
        and(eq(categories.id, categoryId), eq(categories.householdId, ctx.householdId))
      )
      .limit(1);

    if (!existing[0] || !canAccessScopedRecord(existing[0], uid)) {
      throw new PolicyError('Category not found or private to another member.', 404);
    }

    const setValues: Partial<typeof categories.$inferInsert> = {};
    if (updates.name !== undefined) setValues.name = updates.name.trim();
    if (updates.color !== undefined) setValues.color = updates.color;
    if (updates.monthlyLimit !== undefined) {
      setValues.monthlyLimit = toMoneyString(updates.monthlyLimit);
    }
    if (updates.scope === 'personal' || updates.scope === 'shared') {
      setValues.scope = updates.scope;
    }

    const [updated] = await db
      .update(categories)
      .set(setValues)
      .where(
        and(eq(categories.id, categoryId), eq(categories.householdId, ctx.householdId))
      )
      .returning();

    return updated;
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in updateCategory:', error);
    throw new Error('Failed to update budget category.', { cause: error });
  }
}

export async function deleteCategory(
  uid: string,
  email: string,
  householdId: number | undefined,
  categoryId: number
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'budgets:manage')) {
      throw new PolicyError('Your role does not permit deleting budget categories.');
    }

    const existing = await db
      .select()
      .from(categories)
      .where(
        and(eq(categories.id, categoryId), eq(categories.householdId, ctx.householdId))
      )
      .limit(1);

    if (!existing[0] || !canAccessScopedRecord(existing[0], uid)) {
      throw new PolicyError('Category not found or private.', 404);
    }

    await db
      .delete(categories)
      .where(
        and(eq(categories.id, categoryId), eq(categories.householdId, ctx.householdId))
      );

    return { deleted: true };
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in deleteCategory:', error);
    throw new Error('Failed to delete category.', { cause: error });
  }
}

export async function createTransaction(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    accountId: number;
    toAccountId?: number | null;
    categoryId?: number | null;
    type: string;
    source?: string;
    amount: number;
    merchant: string;
    date: string;
    status?: string;
    scope?: string;
    isRecurring?: boolean;
    recurrenceInterval?: string | null;
    notes?: string | null;
    isSummarized?: boolean;
    summaryStartDate?: string | null;
    summaryEndDate?: string | null;
    deductFromSummaryId?: number | null;
  },
  audit?: AuditContext
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'transactions:create')) {
      throw new PolicyError('Your role does not permit logging transactions.');
    }

    return await db.transaction(async (tx) => {
      const [acc] = await tx
        .select()
        .from(accounts)
        .where(
          and(
            eq(accounts.id, input.accountId),
            eq(accounts.householdId, ctx.householdId)
          )
        )
        .limit(1);

      if (!acc || !canAccessAccount(acc, uid)) {
        throw new PolicyError('Selected account not found or inaccessible.', 404);
      }

      if (input.type === 'transfer' && input.toAccountId) {
        if (input.toAccountId === acc.id) {
          throw new PolicyError('Source and destination accounts must be different.', 400);
        }

        const [toAcc] = await tx
          .select()
          .from(accounts)
          .where(
            and(
              eq(accounts.id, input.toAccountId),
              eq(accounts.householdId, ctx.householdId)
            )
          )
          .limit(1);

        if (!toAcc || !canAccessAccount(toAcc, uid)) {
          throw new PolicyError('Destination account not found or inaccessible.', 404);
        }

        const transferGroupId = randomUUID();
        const resolvedStatus = input.status === 'pending' ? 'pending' : 'cleared';
        const fromDelta = acc.type === 'credit' ? input.amount : -input.amount;
        const targetAmount = convertCurrency(input.amount, acc.currency, toAcc.currency);
        const toDelta = toAcc.type === 'credit' ? -targetAmount : targetAmount;

        if (resolvedStatus === 'cleared') {
          await tx
            .update(accounts)
            .set({
              balance: toMoneyString(parseMoney(acc.balance) + fromDelta),
              version: sql`${accounts.version} + 1`,
              updatedAt: new Date(),
            })
            .where(eq(accounts.id, acc.id));

          await tx
            .update(accounts)
            .set({
              balance: toMoneyString(parseMoney(toAcc.balance) + toDelta),
              version: sql`${accounts.version} + 1`,
              updatedAt: new Date(),
            })
            .where(eq(accounts.id, toAcc.id));
        }

        const outScope = input.scope === 'shared' && acc.isShared ? 'shared' : 'personal';
        const inScope = input.scope === 'shared' && toAcc.isShared ? 'shared' : 'personal';
        const cleanNotes = input.notes?.trim() || '';

        const [outgoing] = await tx
          .insert(transactions)
          .values({
            householdId: ctx.householdId,
            accountId: acc.id,
            categoryId: null,
            createdByUid: uid,
            memberName: ctx.user.displayName,
            scope: outScope,
            source: input.source || 'internal_transfer',
            transferGroupId,
            transferDirection: 'out',
            relatedAccountId: toAcc.id,
            type: 'transfer',
            amount: toMoneyString(input.amount),
            merchant: input.merchant.trim(),
            date: input.date,
            status: resolvedStatus,
            isRecurring: Boolean(input.isRecurring),
            recurrenceInterval: input.recurrenceInterval ?? null,
            notes: cleanNotes ? `${cleanNotes} · → ${toAcc.name}` : `→ ${toAcc.name}`,
          })
          .returning();

        await tx.insert(transactions).values({
          householdId: ctx.householdId,
          accountId: toAcc.id,
          categoryId: null,
          createdByUid: uid,
          memberName: ctx.user.displayName,
          scope: inScope,
          source: input.source || 'internal_transfer',
          transferGroupId,
          transferDirection: 'in',
          relatedAccountId: acc.id,
          type: 'transfer',
          amount: toMoneyString(targetAmount),
          merchant: input.merchant.trim(),
          date: input.date,
          status: resolvedStatus,
          isRecurring: Boolean(input.isRecurring),
          recurrenceInterval: input.recurrenceInterval ?? null,
          notes: cleanNotes ? `${cleanNotes} · ← ${acc.name}` : `← ${acc.name}`,
        });

        await bumpHouseholdSyncVersion(tx, ctx.householdId);
        await recordAuditLog(tx, {
          householdId: ctx.householdId,
          actorUid: uid,
          deviceId: audit?.deviceId,
          platform: audit?.platform,
          entityType: 'transaction',
          entityId: outgoing.id,
          action: 'create',
          summary: `Transfer "${outgoing.merchant}" (${outgoing.amount})`,
          after: { id: outgoing.id, type: outgoing.type, amount: outgoing.amount, status: outgoing.status },
        });

        return outgoing;
      }

      let safeCategoryId: number | null = null;
      if (input.categoryId) {
        const [cat] = await tx
          .select()
          .from(categories)
          .where(
            and(
              eq(categories.id, input.categoryId),
              eq(categories.householdId, ctx.householdId)
            )
          )
          .limit(1);
        if (!cat || !canAccessScopedRecord(cat, uid)) {
          throw new PolicyError('Selected category not found or private to another member.', 404);
        }
        safeCategoryId = cat.id;
      }

      const resolvedStatus = input.status === 'pending' ? 'pending' : 'cleared';
      let absorbedFromSummary = 0;
      let resolvedSummaryId: number | null = null;
      let effectiveAmountForBalance = input.amount;

      if (
        resolvedStatus === 'cleared' &&
        input.type === 'expense' &&
        !input.isSummarized &&
        input.deductFromSummaryId
      ) {
        const [summaryTx] = await tx
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.id, input.deductFromSummaryId),
              eq(transactions.householdId, ctx.householdId),
              eq(transactions.accountId, acc.id),
              eq(transactions.type, 'expense'),
              eq(transactions.status, 'cleared')
            )
          )
          .limit(1);

        if (summaryTx && (summaryTx.isSummarized || summaryTx.source === 'summarized_expense')) {
          const remaining = parseMoney(summaryTx.amount);
          if (remaining > 0.009) {
            const offset = computeSummaryOffset(remaining, input.amount);
            absorbedFromSummary = offset.absorbed;
            effectiveAmountForBalance = offset.netAdditionalOutflow;
            resolvedSummaryId = summaryTx.id;
            await tx
              .update(transactions)
              .set({
                amount: toMoneyString(offset.nextSummaryRemaining),
              })
              .where(eq(transactions.id, summaryTx.id));
          }
        }
      }

      if (resolvedStatus === 'cleared' && effectiveAmountForBalance > 0) {
        const delta = computeBalanceDelta(acc.type, input.type, effectiveAmountForBalance);
        const nextBalance = parseMoney(acc.balance) + delta;

        await tx
          .update(accounts)
          .set({
            balance: toMoneyString(nextBalance),
            version: sql`${accounts.version} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(accounts.id, acc.id));
      }

      // Private by default unless explicitly shared on a shared account
      const resolvedScope =
        input.scope === 'shared' && acc.isShared ? 'shared' : 'personal';

      const isSummarizedTx = Boolean(input.isSummarized) && input.type === 'expense';
      const [created] = await tx
        .insert(transactions)
        .values({
          householdId: ctx.householdId,
          accountId: acc.id,
          categoryId: safeCategoryId,
          createdByUid: uid,
          memberName: ctx.user.displayName,
          scope: resolvedScope,
          source: isSummarizedTx
            ? 'summarized_expense'
            : input.source || (input.type === 'transfer' ? 'external_transfer' : 'manual'),
          type: input.type,
          amount: toMoneyString(input.amount),
          merchant: input.merchant.trim(),
          date: input.date,
          status: resolvedStatus,
          isRecurring: Boolean(input.isRecurring),
          recurrenceInterval: input.recurrenceInterval ?? null,
          notes: input.notes ?? null,
          isSummarized: isSummarizedTx,
          summaryStartDate: isSummarizedTx ? input.summaryStartDate ?? input.date : null,
          summaryEndDate: isSummarizedTx ? input.summaryEndDate ?? input.date : null,
          summaryOriginalAmount: isSummarizedTx ? toMoneyString(input.amount) : null,
          deductedFromSummaryId: resolvedSummaryId,
          absorbedSummaryAmount:
            absorbedFromSummary > 0 ? toMoneyString(absorbedFromSummary) : null,
        })
        .returning();

      await bumpHouseholdSyncVersion(tx, ctx.householdId);
      await recordAuditLog(tx, {
        householdId: ctx.householdId,
        actorUid: uid,
        deviceId: audit?.deviceId,
        platform: audit?.platform,
        entityType: 'transaction',
        entityId: created.id,
        action: 'create',
        summary: `Recorded ${created.type} "${created.merchant}" (${created.amount})`,
        after: { id: created.id, type: created.type, amount: created.amount, status: created.status },
      });

      return created;
    });
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in createTransaction:', error);
    throw new Error('Failed to log transaction.', { cause: error });
  }
}

export async function updateTransaction(
  uid: string,
  email: string,
  householdId: number | undefined,
  txId: number,
  input: {
    accountId: number;
    toAccountId?: number | null;
    categoryId?: number | null;
    type: string;
    amount: number;
    merchant: string;
    date: string;
    status?: string;
    scope?: string;
    isRecurring?: boolean;
    recurrenceInterval?: string | null;
    notes?: string | null;
    expectedVersion?: number;
  },
  audit?: AuditContext
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);

    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(transactions)
        .where(
          and(
            eq(transactions.id, txId),
            eq(transactions.householdId, ctx.householdId)
          )
        )
        .limit(1);

      if (!existing || !canAccessScopedRecord(existing, uid)) {
        throw new PolicyError('Transaction not found.', 404);
      }

      if (
        existing.createdByUid !== uid &&
        !hasPermission(ctx.role, 'transactions:manage_any')
      ) {
        throw new PolicyError('You can only edit your own transactions.');
      }

      if (
        input.expectedVersion !== undefined &&
        existing.version !== input.expectedVersion
      ) {
        throw new PolicyError(
          'This transaction was modified on another device. Latest data has been loaded.',
          409,
          { code: 'VERSION_CONFLICT', serverRecord: existing }
        );
      }

      const [newAcc] = await tx
        .select()
        .from(accounts)
        .where(
          and(
            eq(accounts.id, input.accountId),
            eq(accounts.householdId, ctx.householdId)
          )
        )
        .limit(1);

      if (!newAcc || !canAccessAccount(newAcc, uid)) {
        throw new PolicyError('Selected account not found or inaccessible.', 404);
      }

      let toAcc: typeof accounts.$inferSelect | null = null;
      if (input.type === 'transfer' && input.toAccountId) {
        if (input.toAccountId === newAcc.id) {
          throw new PolicyError('Source and destination accounts must be different.', 400);
        }
        const [foundTo] = await tx
          .select()
          .from(accounts)
          .where(
            and(
              eq(accounts.id, input.toAccountId),
              eq(accounts.householdId, ctx.householdId)
            )
          )
          .limit(1);
        if (!foundTo || !canAccessAccount(foundTo, uid)) {
          throw new PolicyError('Destination account not found or inaccessible.', 404);
        }
        toAcc = foundTo;
      }

      let safeCategoryId: number | null = null;
      if (input.type !== 'transfer' && input.categoryId) {
        const [cat] = await tx
          .select()
          .from(categories)
          .where(
            and(
              eq(categories.id, input.categoryId),
              eq(categories.householdId, ctx.householdId)
            )
          )
          .limit(1);
        if (!cat || !canAccessScopedRecord(cat, uid)) {
          throw new PolicyError('Selected category not found or private to another member.', 404);
        }
        safeCategoryId = cat.id;
      }

      // Accumulate exact balance deltas across all affected accounts cleanly
      const balanceDeltas = new Map<number, number>();
      const addBalanceDelta = (accId: number, delta: number) => {
        balanceDeltas.set(accId, (balanceDeltas.get(accId) ?? 0) + delta);
      };

      const wasCleared = existing.status !== 'pending';
      const nextStatus = input.status === 'pending' ? 'pending' : 'cleared';
      const willBeCleared = nextStatus === 'cleared';

      // Step 1: Reverse old transaction (only if it was cleared and affected real account balances)
      if (wasCleared) {
        if (existing.type === 'transfer' && existing.transferGroupId) {
          const groupRows = await tx
            .select()
            .from(transactions)
            .where(
              and(
                eq(transactions.transferGroupId, existing.transferGroupId),
                eq(transactions.householdId, ctx.householdId)
              )
            );
          for (const leg of groupRows) {
            if (leg.status === 'pending') continue;
            const [legAcc] = await tx
              .select()
              .from(accounts)
              .where(eq(accounts.id, leg.accountId))
              .limit(1);
            if (legAcc) {
              const legAmt = parseMoney(leg.amount);
              if (leg.transferDirection === 'out') {
                addBalanceDelta(legAcc.id, legAcc.type === 'credit' ? -legAmt : legAmt);
              } else if (leg.transferDirection === 'in') {
                addBalanceDelta(legAcc.id, legAcc.type === 'credit' ? legAmt : -legAmt);
              }
            }
          }
        } else {
          const [oldAcc] = await tx
            .select()
            .from(accounts)
            .where(eq(accounts.id, existing.accountId))
            .limit(1);
          let amountToReverseOnAccount = parseMoney(existing.amount);
          const absorbedOld = parseMoney(existing.absorbedSummaryAmount);
          if (existing.deductedFromSummaryId && absorbedOld > 0) {
            const [parentSummary] = await tx
              .select()
              .from(transactions)
              .where(
                and(
                  eq(transactions.id, existing.deductedFromSummaryId),
                  eq(transactions.householdId, ctx.householdId)
                )
              )
              .limit(1);
            if (parentSummary) {
              await tx
                .update(transactions)
                .set({
                  amount: toMoneyString(parseMoney(parentSummary.amount) + absorbedOld),
                })
                .where(eq(transactions.id, parentSummary.id));
              amountToReverseOnAccount = Math.max(0, amountToReverseOnAccount - absorbedOld);
            }
          }
          if (oldAcc && amountToReverseOnAccount > 0) {
            const reverseDelta = -computeBalanceDelta(
              oldAcc.type,
              existing.type,
              amountToReverseOnAccount
            );
            addBalanceDelta(oldAcc.id, reverseDelta);
          }
        }
      }

      // Step 2: Apply new transaction balance effect (only if next status is cleared)
      let targetTransferAmount =
        input.type === 'transfer' && toAcc
          ? convertCurrency(input.amount, newAcc.currency, toAcc.currency)
          : input.amount;

      if (willBeCleared) {
        if (input.type === 'transfer' && toAcc) {
          const fromDelta = newAcc.type === 'credit' ? input.amount : -input.amount;
          const toDelta = toAcc.type === 'credit' ? -targetTransferAmount : targetTransferAmount;
          addBalanceDelta(newAcc.id, fromDelta);
          addBalanceDelta(toAcc.id, toDelta);
        } else {
          addBalanceDelta(newAcc.id, computeBalanceDelta(newAcc.type, input.type, input.amount));
        }
      }

      // Step 3: Flush net account balance adjustments atomically
      for (const [accId, netDelta] of balanceDeltas.entries()) {
        if (Math.abs(netDelta) < 0.0001) continue;
        const [accRow] = await tx
          .select()
          .from(accounts)
          .where(eq(accounts.id, accId))
          .limit(1);
        if (accRow) {
          await tx
            .update(accounts)
            .set({
              balance: toMoneyString(parseMoney(accRow.balance) + netDelta),
              version: sql`${accounts.version} + 1`,
              updatedAt: new Date(),
            })
            .where(eq(accounts.id, accId));
        }
      }

      // Step 4: Clean up any previous transfer sibling leg and update/write row(s)
      if (existing.transferGroupId) {
        const groupRows = await tx
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.transferGroupId, existing.transferGroupId),
              eq(transactions.householdId, ctx.householdId)
            )
          );
        for (const leg of groupRows) {
          if (leg.id !== existing.id) {
            await tx.delete(transactions).where(eq(transactions.id, leg.id));
          }
        }
      }

      const cleanNotes = input.notes?.trim() || '';

      if (input.type === 'transfer' && toAcc) {
        const transferGroupId = existing.transferGroupId || randomUUID();
        const outScope = input.scope === 'shared' && newAcc.isShared ? 'shared' : 'personal';
        const inScope = input.scope === 'shared' && toAcc.isShared ? 'shared' : 'personal';

        const [updatedOut] = await tx
          .update(transactions)
          .set({
            accountId: newAcc.id,
            categoryId: null,
            scope: outScope,
            source: existing.source === 'manual' ? 'internal_transfer' : existing.source,
            transferGroupId,
            transferDirection: 'out',
            relatedAccountId: toAcc.id,
            type: 'transfer',
            amount: toMoneyString(input.amount),
            merchant: input.merchant.trim(),
            date: input.date,
            status: nextStatus,
            isRecurring: Boolean(input.isRecurring),
            recurrenceInterval: input.recurrenceInterval ?? null,
            notes: cleanNotes ? `${cleanNotes} · → ${toAcc.name}` : `→ ${toAcc.name}`,
            version: sql`${transactions.version} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(transactions.id, existing.id))
          .returning();

        await tx.insert(transactions).values({
          householdId: ctx.householdId,
          accountId: toAcc.id,
          categoryId: null,
          createdByUid: existing.createdByUid,
          memberName: existing.memberName,
          scope: inScope,
          source: existing.source === 'manual' ? 'internal_transfer' : existing.source,
          transferGroupId,
          transferDirection: 'in',
          relatedAccountId: newAcc.id,
          type: 'transfer',
          amount: toMoneyString(targetTransferAmount),
          merchant: input.merchant.trim(),
          date: input.date,
          status: nextStatus,
          isRecurring: Boolean(input.isRecurring),
          recurrenceInterval: input.recurrenceInterval ?? null,
          notes: cleanNotes ? `${cleanNotes} · ← ${newAcc.name}` : `← ${newAcc.name}`,
        });

        await bumpHouseholdSyncVersion(tx, ctx.householdId);
        await recordAuditLog(tx, {
          householdId: ctx.householdId,
          actorUid: uid,
          deviceId: audit?.deviceId,
          platform: audit?.platform,
          entityType: 'transaction',
          entityId: updatedOut.id,
          action: 'update',
          summary: `Updated transfer "${updatedOut.merchant}" (${updatedOut.amount})`,
          before: { amount: existing.amount, merchant: existing.merchant, version: existing.version },
          after: { amount: updatedOut.amount, merchant: updatedOut.merchant, version: updatedOut.version },
        });

        return updatedOut;
      }

      const resolvedScope =
        input.scope === 'shared' && newAcc.isShared ? 'shared' : 'personal';

      const [updated] = await tx
        .update(transactions)
        .set({
          accountId: newAcc.id,
          categoryId: safeCategoryId,
          scope: resolvedScope,
          transferGroupId: null,
          transferDirection: null,
          relatedAccountId: null,
          type: input.type,
          amount: toMoneyString(input.amount),
          merchant: input.merchant.trim(),
          date: input.date,
          status: nextStatus,
          isRecurring: Boolean(input.isRecurring),
          recurrenceInterval: input.recurrenceInterval ?? null,
          notes: cleanNotes || null,
          deductedFromSummaryId: null,
          absorbedSummaryAmount: null,
          version: sql`${transactions.version} + 1`,
          updatedAt: new Date(),
          ...(existing.isSummarized
            ? {
                summaryOriginalAmount: toMoneyString(
                  Math.max(input.amount, parseMoney(existing.summaryOriginalAmount))
                ),
              }
            : {}),
        })
        .where(eq(transactions.id, existing.id))
        .returning();

      await bumpHouseholdSyncVersion(tx, ctx.householdId);
      await recordAuditLog(tx, {
        householdId: ctx.householdId,
        actorUid: uid,
        deviceId: audit?.deviceId,
        platform: audit?.platform,
        entityType: 'transaction',
        entityId: updated.id,
        action: 'update',
        summary: `Edited ${updated.type} "${updated.merchant}" (${existing.amount} -> ${updated.amount})`,
        before: { amount: existing.amount, merchant: existing.merchant, status: existing.status, version: existing.version },
        after: { amount: updated.amount, merchant: updated.merchant, status: updated.status, version: updated.version },
      });

      return updated;
    });
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in updateTransaction:', error);
    throw new Error('Failed to update transaction.', { cause: error });
  }
}

export async function deleteTransaction(
  uid: string,
  email: string,
  householdId: number | undefined,
  txId: number,
  options?: { expectedVersion?: number },
  audit?: AuditContext
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);

    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(transactions)
        .where(
          and(
            eq(transactions.id, txId),
            eq(transactions.householdId, ctx.householdId)
          )
        )
        .limit(1);

      if (!existing || !canAccessScopedRecord(existing, uid)) {
        throw new PolicyError('Transaction not found.', 404);
      }

      if (
        existing.createdByUid !== uid &&
        !hasPermission(ctx.role, 'transactions:manage_any')
      ) {
        throw new PolicyError('You can only delete your own transactions.');
      }

      if (
        options?.expectedVersion !== undefined &&
        existing.version !== options.expectedVersion
      ) {
        throw new PolicyError(
          'This transaction was modified on another device. Latest data has been loaded.',
          409,
          { code: 'VERSION_CONFLICT', serverRecord: existing }
        );
      }

      if (existing.type === 'transfer' && existing.transferGroupId) {
        const groupRows = await tx
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.transferGroupId, existing.transferGroupId),
              eq(transactions.householdId, ctx.householdId)
            )
          );

        for (const leg of groupRows) {
          if (leg.status === 'pending') continue;
          const [acc] = await tx
            .select()
            .from(accounts)
            .where(eq(accounts.id, leg.accountId))
            .limit(1);
          if (acc) {
            const amt = parseMoney(leg.amount);
            let reverseDelta = 0;
            if (leg.transferDirection === 'out') {
              reverseDelta = acc.type === 'credit' ? -amt : amt;
            } else if (leg.transferDirection === 'in') {
              reverseDelta = acc.type === 'credit' ? amt : -amt;
            }
            if (reverseDelta !== 0) {
              await tx
                .update(accounts)
                .set({
                  balance: toMoneyString(parseMoney(acc.balance) + reverseDelta),
                  updatedAt: new Date(),
                })
                .where(eq(accounts.id, acc.id));
            }
          }
        }

        await tx
          .delete(transactions)
          .where(
            and(
              eq(transactions.transferGroupId, existing.transferGroupId),
              eq(transactions.householdId, ctx.householdId)
            )
          );
        await bumpHouseholdSyncVersion(tx, ctx.householdId);
        await recordAuditLog(tx, {
          householdId: ctx.householdId,
          actorUid: uid,
          deviceId: audit?.deviceId,
          platform: audit?.platform,
          entityType: 'transaction',
          entityId: txId,
          action: 'delete',
          summary: `Deleted transfer "${existing.merchant}" (${existing.amount})`,
          before: { id: existing.id, amount: existing.amount, merchant: existing.merchant },
        });
        return { deleted: true };
      }

      if (existing.status !== 'pending') {
        const [acc] = await tx
          .select()
          .from(accounts)
          .where(eq(accounts.id, existing.accountId))
          .limit(1);

        let amountToReverse = parseMoney(existing.amount);
        const absorbedOld = parseMoney(existing.absorbedSummaryAmount);
        if (existing.deductedFromSummaryId && absorbedOld > 0) {
          const [parentSummary] = await tx
            .select()
            .from(transactions)
            .where(
              and(
                eq(transactions.id, existing.deductedFromSummaryId),
                eq(transactions.householdId, ctx.householdId)
              )
            )
            .limit(1);
          if (parentSummary) {
            await tx
              .update(transactions)
              .set({
                amount: toMoneyString(parseMoney(parentSummary.amount) + absorbedOld),
              })
              .where(eq(transactions.id, parentSummary.id));
            amountToReverse = Math.max(0, amountToReverse - absorbedOld);
          }
        }

        if (acc && amountToReverse > 0) {
          const reverseDelta = -computeBalanceDelta(
            acc.type,
            existing.type,
            amountToReverse
          );
          await tx
            .update(accounts)
            .set({
              balance: toMoneyString(parseMoney(acc.balance) + reverseDelta),
              updatedAt: new Date(),
            })
            .where(eq(accounts.id, acc.id));
        }
      }

      await tx.delete(transactions).where(eq(transactions.id, txId));
      await bumpHouseholdSyncVersion(tx, ctx.householdId);
      await recordAuditLog(tx, {
        householdId: ctx.householdId,
        actorUid: uid,
        deviceId: audit?.deviceId,
        platform: audit?.platform,
        entityType: 'transaction',
        entityId: txId,
        action: 'delete',
        summary: `Deleted ${existing.type} "${existing.merchant}" (${existing.amount})`,
        before: { id: existing.id, type: existing.type, amount: existing.amount, merchant: existing.merchant },
      });
      return { deleted: true };
    });
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in deleteTransaction:', error);
    throw new Error('Failed to delete transaction.', { cause: error });
  }
}

export async function clearPendingTransaction(
  uid: string,
  email: string,
  householdId: number | undefined,
  txId: number
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);

    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(transactions)
        .where(
          and(
            eq(transactions.id, txId),
            eq(transactions.householdId, ctx.householdId)
          )
        )
        .limit(1);

      if (!existing || !canAccessScopedRecord(existing, uid)) {
        throw new PolicyError('Transaction not found.', 404);
      }

      if (
        existing.createdByUid !== uid &&
        !hasPermission(ctx.role, 'transactions:manage_any')
      ) {
        throw new PolicyError('You can only update your own transactions.');
      }

      if (existing.status !== 'pending') {
        throw new PolicyError('Transaction is already cleared.', 400);
      }

      if (existing.type === 'transfer' && existing.transferGroupId) {
        const groupRows = await tx
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.transferGroupId, existing.transferGroupId),
              eq(transactions.householdId, ctx.householdId)
            )
          );

        for (const leg of groupRows) {
          if (leg.status !== 'pending') continue;
          const [acc] = await tx
            .select()
            .from(accounts)
            .where(eq(accounts.id, leg.accountId))
            .limit(1);
          if (acc) {
            const amt = parseMoney(leg.amount);
            let delta = 0;
            if (leg.transferDirection === 'out') {
              delta = acc.type === 'credit' ? amt : -amt;
            } else if (leg.transferDirection === 'in') {
              delta = acc.type === 'credit' ? -amt : amt;
            }
            if (delta !== 0) {
              await tx
                .update(accounts)
                .set({
                  balance: toMoneyString(parseMoney(acc.balance) + delta),
                  updatedAt: new Date(),
                })
                .where(eq(accounts.id, acc.id));
            }
          }
          await tx
            .update(transactions)
            .set({ status: 'cleared', version: sql`${transactions.version} + 1`, updatedAt: new Date() })
            .where(eq(transactions.id, leg.id));
        }

        await bumpHouseholdSyncVersion(tx, ctx.householdId);
        const [updated] = await tx
          .select()
          .from(transactions)
          .where(eq(transactions.id, existing.id))
          .limit(1);
        return updated;
      }

      const [acc] = await tx
        .select()
        .from(accounts)
        .where(eq(accounts.id, existing.accountId))
        .limit(1);

      if (!acc || !canAccessAccount(acc, uid)) {
        throw new PolicyError('Linked account not found or inaccessible.', 404);
      }

      const delta = computeBalanceDelta(acc.type, existing.type, parseMoney(existing.amount));
      if (delta !== 0) {
        await tx
          .update(accounts)
          .set({
            balance: toMoneyString(parseMoney(acc.balance) + delta),
            version: sql`${accounts.version} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(accounts.id, acc.id));
      }

      const [updated] = await tx
        .update(transactions)
        .set({ status: 'cleared', version: sql`${transactions.version} + 1`, updatedAt: new Date() })
        .where(eq(transactions.id, existing.id))
        .returning();

      await bumpHouseholdSyncVersion(tx, ctx.householdId);
      return updated;
    });
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in clearPendingTransaction:', error);
    throw new Error('Failed to mark transaction as cleared.', { cause: error });
  }
}

export async function createGoal(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    title: string;
    targetAmount: number;
    currentAmount: number;
    targetDate: string;
    priority: string;
    scope?: string;
    linkedAccountId?: number | null;
  },
  audit?: AuditContext
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'goals:manage')) {
      throw new PolicyError('Your role does not permit creating savings goals.');
    }

    return await db.transaction(async (tx) => {
      let safeLinkedAccountId: number | null = null;
      if (input.linkedAccountId) {
        const [acc] = await tx
          .select()
          .from(accounts)
          .where(
            and(
              eq(accounts.id, input.linkedAccountId),
              eq(accounts.householdId, ctx.householdId)
            )
          )
          .limit(1);
        if (!acc || !canAccessAccount(acc, uid)) {
          throw new PolicyError('Linked account not found or inaccessible.', 404);
        }
        safeLinkedAccountId = acc.id;
      }

      const [created] = await tx
        .insert(savingsGoals)
        .values({
          householdId: ctx.householdId,
          ownerUid: uid,
          scope: input.scope === 'shared' ? 'shared' : 'personal',
          title: input.title.trim(),
          targetAmount: toMoneyString(input.targetAmount),
          currentAmount: toMoneyString(input.currentAmount),
          targetDate: input.targetDate,
          priority: input.priority || 'medium',
          linkedAccountId: safeLinkedAccountId,
        })
        .returning();

      await bumpHouseholdSyncVersion(tx, ctx.householdId);
      await recordAuditLog(tx, {
        householdId: ctx.householdId,
        actorUid: uid,
        deviceId: audit?.deviceId,
        platform: audit?.platform,
        entityType: 'goal',
        entityId: created.id,
        action: 'create',
        summary: `Created savings goal "${created.title}" (target ${created.targetAmount})`,
        after: { id: created.id, title: created.title, targetAmount: created.targetAmount },
      });

      return created;
    });
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in createGoal:', error);
    throw new Error('Failed to create savings goal.', { cause: error });
  }
}

export async function contributeToGoal(
  uid: string,
  email: string,
  householdId: number | undefined,
  goalId: number,
  amount: number,
  audit?: AuditContext
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'goals:manage')) {
      throw new PolicyError('Your role does not permit updating savings goals.');
    }

    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(savingsGoals)
        .where(
          and(
            eq(savingsGoals.id, goalId),
            eq(savingsGoals.householdId, ctx.householdId)
          )
        )
        .limit(1);

      if (!existing || !canAccessScopedRecord(existing, uid)) {
        throw new PolicyError('Savings goal not found.', 404);
      }

      const nextAmount = Math.max(0, parseMoney(existing.currentAmount) + amount);
      const [updated] = await tx
        .update(savingsGoals)
        .set({
          currentAmount: toMoneyString(nextAmount),
          version: sql`${savingsGoals.version} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(savingsGoals.id, goalId))
        .returning();

      await bumpHouseholdSyncVersion(tx, ctx.householdId);
      await recordAuditLog(tx, {
        householdId: ctx.householdId,
        actorUid: uid,
        deviceId: audit?.deviceId,
        platform: audit?.platform,
        entityType: 'goal',
        entityId: updated.id,
        action: 'contribute',
        summary: `Updated savings goal "${updated.title}" (${existing.currentAmount} -> ${updated.currentAmount})`,
        before: { currentAmount: existing.currentAmount },
        after: { currentAmount: updated.currentAmount },
      });

      return updated;
    });
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in contributeToGoal:', error);
    throw new Error('Failed to update savings goal.', { cause: error });
  }
}

export async function deleteGoal(
  uid: string,
  email: string,
  householdId: number | undefined,
  goalId: number
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'goals:manage')) {
      throw new PolicyError('Your role does not permit deleting savings goals.');
    }

    const [existing] = await db
      .select()
      .from(savingsGoals)
      .where(
        and(
          eq(savingsGoals.id, goalId),
          eq(savingsGoals.householdId, ctx.householdId)
        )
      )
      .limit(1);

    if (!existing || !canAccessScopedRecord(existing, uid)) {
      throw new PolicyError('Savings goal not found.', 404);
    }

    await db.transaction(async (tx) => {
      await tx.delete(savingsGoals).where(eq(savingsGoals.id, goalId));
      await bumpHouseholdSyncVersion(tx, ctx.householdId);
    });
    return { deleted: true };
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in deleteGoal:', error);
    throw new Error('Failed to delete savings goal.', { cause: error });
  }
}

export async function createBill(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    title: string;
    kind?: 'bill' | 'subscription';
    frequency?: 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly';
    vendor?: string | null;
    amount: number;
    dueDay: number;
    nextDueDate?: string | null;
    reminderDaysBefore?: number;
    categoryId?: number | null;
    accountId?: number | null;
    autopay: boolean;
    scope?: string;
  }
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'bills:manage')) {
      throw new PolicyError('Your role does not permit managing bills.');
    }

    let safeCategoryId: number | null = null;
    if (input.categoryId) {
      const [cat] = await db
        .select()
        .from(categories)
        .where(
          and(
            eq(categories.id, input.categoryId),
            eq(categories.householdId, ctx.householdId)
          )
        )
        .limit(1);
      if (!cat || !canAccessScopedRecord(cat, uid)) {
        throw new PolicyError('Selected category not found or inaccessible.', 404);
      }
      safeCategoryId = cat.id;
    }

    let safeAccountId: number | null = null;
    if (input.accountId) {
      const [acc] = await db
        .select()
        .from(accounts)
        .where(
          and(
            eq(accounts.id, input.accountId),
            eq(accounts.householdId, ctx.householdId)
          )
        )
        .limit(1);
      if (!acc || !canAccessAccount(acc, uid)) {
        throw new PolicyError('Selected payment account not found or inaccessible.', 404);
      }
      safeAccountId = acc.id;
    }

    const [created] = await db
      .insert(bills)
      .values({
        householdId: ctx.householdId,
        ownerUid: uid,
        scope: input.scope === 'shared' ? 'shared' : 'personal',
        title: input.title.trim(),
        kind: input.kind === 'subscription' ? 'subscription' : 'bill',
        frequency: input.frequency || 'monthly',
        vendor: input.vendor?.trim() || null,
        amount: toMoneyString(input.amount),
        dueDay: Math.min(31, Math.max(1, Math.round(input.dueDay))),
        nextDueDate: input.nextDueDate || null,
        reminderDaysBefore: Math.min(30, Math.max(0, Math.round(input.reminderDaysBefore ?? 3))),
        isActive: true,
        categoryId: safeCategoryId,
        accountId: safeAccountId,
        autopay: input.autopay,
      })
      .returning();

    return created;
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in createBill:', error);
    throw new Error('Failed to create recurring bill.', { cause: error });
  }
}

export async function markBillPaid(
  uid: string,
  email: string,
  householdId: number | undefined,
  billId: number,
  monthKey: string
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'transactions:create')) {
      throw new PolicyError('Your role does not permit paying bills.');
    }

    return await db.transaction(async (tx) => {
      const [bill] = await tx
        .select()
        .from(bills)
        .where(and(eq(bills.id, billId), eq(bills.householdId, ctx.householdId)))
        .limit(1);

      if (!bill || !canAccessScopedRecord(bill, uid)) {
        throw new PolicyError('Bill not found.', 404);
      }

      const isAlreadyPaid = bill.lastPaidMonth === monthKey;
      const [updated] = await tx
        .update(bills)
        .set({ lastPaidMonth: isAlreadyPaid ? null : monthKey })
        .where(eq(bills.id, billId))
        .returning();

      if (!isAlreadyPaid && bill.accountId) {
        const [acc] = await tx
          .select()
          .from(accounts)
          .where(eq(accounts.id, bill.accountId))
          .limit(1);

        if (acc && canAccessAccount(acc, uid)) {
          const amt = parseMoney(bill.amount);
          const delta = computeBalanceDelta(acc.type, 'expense', amt);
          await tx
            .update(accounts)
            .set({
              balance: toMoneyString(parseMoney(acc.balance) + delta),
              version: sql`${accounts.version} + 1`,
              updatedAt: new Date(),
            })
            .where(eq(accounts.id, acc.id));

          const today = new Date().toISOString().slice(0, 10);
          await tx.insert(transactions).values({
            householdId: ctx.householdId,
            accountId: acc.id,
            categoryId: bill.categoryId,
            createdByUid: uid,
            memberName: ctx.user.displayName,
            scope: bill.scope === 'shared' && acc.isShared ? 'shared' : 'personal',
            source: 'bill_payment',
            type: 'expense',
            amount: bill.amount,
            merchant: `${bill.title} (Bill Payment)`,
            date: today,
            status: 'cleared',
            isRecurring: true,
            recurrenceInterval: 'monthly',
            notes: `Paid for ${monthKey}`,
          });
        }
      }

      await bumpHouseholdSyncVersion(tx, ctx.householdId);
      return updated;
    });
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in markBillPaid:', error);
    throw new Error('Failed to update bill payment status.', { cause: error });
  }
}

export async function deleteBill(
  uid: string,
  email: string,
  householdId: number | undefined,
  billId: number
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'bills:manage')) {
      throw new PolicyError('Your role does not permit deleting bills.');
    }

    const [existing] = await db
      .select()
      .from(bills)
      .where(and(eq(bills.id, billId), eq(bills.householdId, ctx.householdId)))
      .limit(1);

    if (!existing || !canAccessScopedRecord(existing, uid)) {
      throw new PolicyError('Bill not found.', 404);
    }

    await db.delete(bills).where(eq(bills.id, billId));
    return { deleted: true };
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in deleteBill:', error);
    throw new Error('Failed to delete bill.', { cause: error });
  }
}

export async function recordContribution(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    targetType: 'household_pool' | 'shared_goal' | 'shared_expense';
    goalId?: number | null;
    accountId?: number | null;
    amount: number;
    date: string;
    note?: string;
  }
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'contributions:record')) {
      throw new PolicyError('Your role does not permit recording household contributions.');
    }

    return await db.transaction(async (tx) => {
      if (input.goalId) {
        const [goal] = await tx
          .select()
          .from(savingsGoals)
          .where(
            and(
              eq(savingsGoals.id, input.goalId),
              eq(savingsGoals.householdId, ctx.householdId)
            )
          )
          .limit(1);

        if (!goal || !canAccessScopedRecord(goal, uid)) {
          throw new PolicyError('Selected savings goal not found or inaccessible.', 404);
        }

        await tx
          .update(savingsGoals)
          .set({
            currentAmount: toMoneyString(parseMoney(goal.currentAmount) + input.amount),
          })
          .where(eq(savingsGoals.id, goal.id));
      }

      if (input.accountId) {
        const [acc] = await tx
          .select()
          .from(accounts)
          .where(
            and(
              eq(accounts.id, input.accountId),
              eq(accounts.householdId, ctx.householdId)
            )
          )
          .limit(1);

        if (!acc || !canAccessAccount(acc, uid)) {
          throw new PolicyError('Selected source account not found or inaccessible.', 404);
        }

        const delta = computeBalanceDelta(acc.type, 'expense', input.amount);
        await tx
          .update(accounts)
          .set({
            balance: toMoneyString(parseMoney(acc.balance) + delta),
            updatedAt: new Date(),
          })
          .where(eq(accounts.id, acc.id));
      }

      const [created] = await tx
        .insert(contributions)
        .values({
          householdId: ctx.householdId,
          memberId: ctx.membership.id,
          userUid: uid,
          memberName: ctx.user.displayName,
          targetType: input.targetType,
          goalId: input.goalId ?? null,
          accountId: input.accountId ?? null,
          amount: toMoneyString(input.amount),
          date: input.date,
          note: input.note?.trim() || null,
        })
        .returning();

      return created;
    });
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in recordContribution:', error);
    throw new Error('Failed to record household contribution.', { cause: error });
  }
}

export async function commitImportBatch(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    fileName: string;
    format: 'csv' | 'excel' | 'pdf';
    accountId: number;
    scope: 'personal' | 'shared';
    allowDuplicates: boolean;
    rows: {
      date: string;
      merchant: string;
      amount: number;
      type: 'expense' | 'income' | 'transfer';
      categoryId?: number | null;
      notes?: string;
    }[];
  }
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'imports:execute')) {
      throw new PolicyError('Your role does not permit importing transactions.');
    }
    if (input.rows.length > 2000) {
      throw new PolicyError('Import batch exceeds the 2,000-row limit per upload.', 400);
    }

    return await db.transaction(async (tx) => {
      const [acc] = await tx
        .select()
        .from(accounts)
        .where(
          and(
            eq(accounts.id, input.accountId),
            eq(accounts.householdId, ctx.householdId)
          )
        )
        .limit(1);

      if (!acc || !canAccessAccount(acc, uid)) {
        throw new PolicyError('Target account not found or inaccessible.', 404);
      }

      const householdCats = await tx
        .select()
        .from(categories)
        .where(eq(categories.householdId, ctx.householdId));
      const accessibleCatIds = new Set(
        householdCats.filter((c) => canAccessScopedRecord(c, uid)).map((c) => c.id)
      );

      const existingRows = await tx
        .select()
        .from(transactions)
        .where(
          and(
            eq(transactions.householdId, ctx.householdId),
            eq(transactions.accountId, acc.id)
          )
        );

      const fingerprint = (d: string, amt: number, merch: string) =>
        `${d}|${amt.toFixed(2)}|${merch.trim().toLowerCase().replace(/\s+/g, ' ')}`;

      const existingSet = new Set(
        existingRows.map((r) =>
          fingerprint(r.date, parseMoney(r.amount), r.merchant)
        )
      );

      const resolvedScope =
        input.scope === 'shared' && acc.isShared ? 'shared' : 'personal';

      const [batch] = await tx
        .insert(importBatches)
        .values({
          householdId: ctx.householdId,
          ownerUid: uid,
          fileName: input.fileName.slice(0, 120),
          format: input.format,
          totalRows: input.rows.length,
          importedCount: 0,
          skippedDuplicates: 0,
          accountId: acc.id,
          scope: resolvedScope,
        })
        .returning();

      let importedCount = 0;
      let skippedDuplicates = 0;
      let totalBalanceDelta = 0;

      for (const row of input.rows) {
        if (!row || typeof row !== 'object') {
          continue;
        }
        const merchantStr = typeof row.merchant === 'string' ? row.merchant.trim() : '';
        const dateStr =
          typeof row.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.date) ? row.date : '';
        const cleanAmount = Math.abs(Number(row.amount));
        const safeType: 'expense' | 'income' | 'transfer' =
          row.type === 'income' || row.type === 'transfer' ? row.type : 'expense';
        if (!dateStr || !merchantStr || !Number.isFinite(cleanAmount) || cleanAmount <= 0) {
          continue;
        }
        const key = fingerprint(dateStr, cleanAmount, merchantStr);
        if (!input.allowDuplicates && existingSet.has(key)) {
          skippedDuplicates += 1;
          continue;
        }
        existingSet.add(key);

        const safeCategoryId =
          typeof row.categoryId === 'number' &&
          Number.isInteger(row.categoryId) &&
          accessibleCatIds.has(row.categoryId)
            ? row.categoryId
            : null;

        await tx.insert(transactions).values({
          householdId: ctx.householdId,
          accountId: acc.id,
          categoryId: safeCategoryId,
          createdByUid: uid,
          memberName: ctx.user.displayName,
          scope: resolvedScope,
          source:
            input.format === 'csv'
              ? 'csv_import'
              : input.format === 'excel'
                ? 'excel_import'
                : 'pdf_import',
          importBatchId: batch.id,
          type: safeType,
          amount: toMoneyString(cleanAmount),
          merchant: merchantStr.slice(0, 100),
          date: dateStr,
          status: 'cleared',
          isRecurring: false,
          notes:
            typeof row.notes === 'string' && row.notes.trim()
              ? row.notes.trim().slice(0, 500)
              : `Imported from ${input.fileName}`,
        });

        totalBalanceDelta += computeBalanceDelta(acc.type, safeType, cleanAmount);
        importedCount += 1;
      }

      if (totalBalanceDelta !== 0) {
        await tx
          .update(accounts)
          .set({
            balance: toMoneyString(parseMoney(acc.balance) + totalBalanceDelta),
            updatedAt: new Date(),
          })
          .where(eq(accounts.id, acc.id));
      }

      const [updatedBatch] = await tx
        .update(importBatches)
        .set({ importedCount, skippedDuplicates })
        .where(eq(importBatches.id, batch.id))
        .returning();

      return updatedBatch;
    });
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in commitImportBatch:', error);
    throw new Error('Failed to import transaction batch.', { cause: error });
  }
}

export async function saveDocument(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    title: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    docType: string;
    scope: 'personal' | 'shared';
    contentBase64: string;
    linkedTransactionId?: number | null;
    linkedDebtId?: number | null;
  }
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'documents:manage')) {
      throw new PolicyError('Your role does not permit uploading documents.');
    }

    if (input.linkedDebtId) {
      const [debtRow] = await db
        .select()
        .from(debts)
        .where(and(eq(debts.id, input.linkedDebtId), eq(debts.householdId, ctx.householdId)))
        .limit(1);
      if (!debtRow || !canAccessScopedRecord(debtRow, uid)) {
        throw new PolicyError('Linked debt record not found or inaccessible.', 404);
      }
    }

    if (input.linkedTransactionId) {
      const [txRow] = await db
        .select()
        .from(transactions)
        .where(
          and(
            eq(transactions.id, input.linkedTransactionId),
            eq(transactions.householdId, ctx.householdId)
          )
        )
        .limit(1);
      if (!txRow || !canAccessScopedRecord(txRow, uid)) {
        throw new PolicyError('Linked transaction not found or inaccessible.', 404);
      }
    }

    const [created] = await db
      .insert(documents)
      .values({
        householdId: ctx.householdId,
        ownerUid: uid,
        scope: input.scope === 'shared' ? 'shared' : 'personal',
        title: input.title.trim().slice(0, 120),
        fileName: input.fileName.trim().slice(0, 160),
        mimeType: input.mimeType.slice(0, 100),
        sizeBytes: Math.max(0, Math.round(input.sizeBytes)),
        docType: input.docType || 'statement',
        contentBase64: input.contentBase64,
        linkedTransactionId: input.linkedTransactionId ?? null,
        linkedDebtId: input.linkedDebtId ?? null,
      })
      .returning({
        id: documents.id,
        householdId: documents.householdId,
        ownerUid: documents.ownerUid,
        scope: documents.scope,
        title: documents.title,
        fileName: documents.fileName,
        mimeType: documents.mimeType,
        sizeBytes: documents.sizeBytes,
        docType: documents.docType,
        linkedTransactionId: documents.linkedTransactionId,
        linkedDebtId: documents.linkedDebtId,
        createdAt: documents.createdAt,
      });

    return created;
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in saveDocument:', error);
    throw new Error('Failed to store document.', { cause: error });
  }
}

export async function getDocumentDownload(
  uid: string,
  email: string,
  householdId: number | undefined,
  docId: number
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    const [doc] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, docId), eq(documents.householdId, ctx.householdId)))
      .limit(1);

    if (!doc || !canAccessScopedRecord(doc, uid)) {
      throw new PolicyError('Document not found or private.', 404);
    }

    return doc;
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in getDocumentDownload:', error);
    throw new Error('Failed to retrieve document.', { cause: error });
  }
}

export async function deleteDocument(
  uid: string,
  email: string,
  householdId: number | undefined,
  docId: number
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    const [doc] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, docId), eq(documents.householdId, ctx.householdId)))
      .limit(1);

    if (!doc || !canAccessScopedRecord(doc, uid)) {
      throw new PolicyError('Document not found or private.', 404);
    }

    if (doc.ownerUid !== uid && ctx.role !== 'owner' && ctx.role !== 'partner') {
      throw new PolicyError('You can only delete documents you uploaded.');
    }

    await db.delete(documents).where(eq(documents.id, docId));
    return { deleted: true };
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in deleteDocument:', error);
    throw new Error('Failed to delete document.', { cause: error });
  }
}

export async function runAiAssistantChat(
  uid: string,
  email: string,
  householdId: number | undefined,
  question: string,
  requestedLanguage?: SupportedAiLanguage,
  requestedCurrency?: string
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    if (!hasPermission(ctx.role, 'assistant:use')) {
      throw new PolicyError('Your role does not permit AI assistant actions.');
    }

    const workspace = await getWorkspaceData(uid, email, undefined, ctx.householdId);
    const activeLanguage: SupportedAiLanguage =
      requestedLanguage === 'rw' || requestedLanguage === 'fr' || requestedLanguage === 'en'
        ? requestedLanguage
        : workspace.profile.language === 'rw' || workspace.profile.language === 'fr'
          ? workspace.profile.language
          : 'en';

    const displayCurrency = normalizeCurrencyCode(
      requestedCurrency,
      workspace.profile.currency || workspace.household.baseCurrency || 'RWF'
    );
    const accCurrencyMap = new Map(
      workspace.accounts.map((a) => [a.id, a.currency || displayCurrency])
    );

    const todayIso = new Date().toISOString().slice(0, 10);
    const currentMonth = todayIso.slice(0, 7);

    let totalAssets = 0;
    let totalDebt = 0;
    for (const acc of workspace.accounts) {
      const bal = convertCurrency(
        parseMoney(acc.balance),
        acc.currency || displayCurrency,
        displayCurrency
      );
      if (acc.type === 'credit') totalDebt += bal;
      else totalAssets += bal;
    }

    let income = 0;
    let expenses = 0;
    let pendingIncome = 0;
    let pendingExpenses = 0;
    let pendingCount = 0;
    const catSpend = new Map<number, number>();
    for (const tx of workspace.transactions) {
      const srcCurr = accCurrencyMap.get(tx.accountId) || displayCurrency;
      const amt = convertCurrency(parseMoney(tx.amount), srcCurr, displayCurrency);
      if (tx.status === 'pending') {
        pendingCount += 1;
        if (tx.type === 'income') pendingIncome += amt;
        if (tx.type === 'expense') pendingExpenses += amt;
        continue;
      }
      if (!tx.date.startsWith(currentMonth)) continue;
      if (tx.type === 'income') income += amt;
      if (tx.type === 'expense') {
        expenses += amt;
        if (tx.categoryId) {
          catSpend.set(tx.categoryId, (catSpend.get(tx.categoryId) ?? 0) + amt);
        }
      }
    }

    const accMap = new Map(workspace.accounts.map((a) => [a.id, a.name]));
    const catMap = new Map(workspace.categories.map((c) => [c.id, c.name]));
    const contactMap = new Map(workspace.contacts.map((c) => [c.id, c.name]));

    const reservedByAcc = new Map<number, number>();
    let totalReserved = 0;
    for (const r of workspace.reservations) {
      if (r.status !== 'active') continue;
      const amt = parseMoney(r.amount);
      reservedByAcc.set(r.accountId, (reservedByAcc.get(r.accountId) ?? 0) + amt);
      const accCurr = accCurrencyMap.get(r.accountId) || displayCurrency;
      totalReserved += convertCurrency(amt, accCurr, displayCurrency);
    }

    let liquidAssets = 0;
    for (const acc of workspace.accounts) {
      if (acc.type !== 'credit' && acc.type !== 'investment') {
        liquidAssets += convertCurrency(
          parseMoney(acc.balance),
          acc.currency || displayCurrency,
          displayCurrency
        );
      }
    }

    const owedByMeTotal = workspace.debts
      .filter((d) => d.direction === 'owed_by_me' && d.status !== 'settled')
      .reduce(
        (s, d) =>
          s +
          convertCurrency(
            parseMoney(d.remainingAmount),
            d.currency || displayCurrency,
            displayCurrency
          ),
        0
      );
    const owedToMeTotal = workspace.debts
      .filter((d) => d.direction === 'owed_to_me' && d.status !== 'settled')
      .reduce(
        (s, d) =>
          s +
          convertCurrency(
            parseMoney(d.remainingAmount),
            d.currency || displayCurrency,
            displayCurrency
          ),
        0
      );

    const baseWorkspace = workspace as unknown as WorkspaceData;
    const wsForForecast: WorkspaceData = {
      ...baseWorkspace,
      profile: {
        ...baseWorkspace.profile,
        currency: displayCurrency,
      },
    };
    const baseline = deriveBaselineMetrics(wsForForecast);
    const neutralWhatIf = {
      monthlyIncomeDelta: 0,
      monthlyExpenseDelta: 0,
      extraMonthlySavings: 0,
      oneTimeEventAmount: 0,
      oneTimeEventMonth: 0,
      annualYieldPct: 5,
      annualInflationPct: 2.5,
    };
    const horizons: ForecastHorizon[] = ['30d', '90d', '6m', '1y', '3y', '5y'];
    const forecastHorizons = horizons.map((horizon) => {
      const proj = runForecastProjection(wsForForecast, horizon, neutralWhatIf);
      const last = proj.points[proj.points.length - 1];
      return {
        horizon,
        endDate: last?.date ?? todayIso,
        conservativeNetWorth: last?.conservativeNetWorth ?? Math.round(baseline.startingNetWorth),
        expectedNetWorth: last?.expectedNetWorth ?? Math.round(baseline.startingNetWorth),
        optimisticNetWorth: last?.optimisticNetWorth ?? Math.round(baseline.startingNetWorth),
      };
    });

    const cutoff30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const upcomingNext30Days: AuthorizedFinanceSnapshot['upcomingNext30Days'] = [];
    for (const b of workspace.bills) {
      if (!b.isActive || b.lastPaidMonth === currentMonth) continue;
      const due =
        b.nextDueDate ||
        `${currentMonth}-${String(Math.min(28, Math.max(1, b.dueDay))).padStart(2, '0')}`;
      if (due <= cutoff30) {
        upcomingNext30Days.push({ kind: 'bill', title: b.title, date: due, amount: b.amount });
      }
    }
    for (const d of workspace.debts) {
      if (d.status !== 'settled' && d.dueDate <= cutoff30) {
        upcomingNext30Days.push({
          kind: 'debt',
          title: d.title,
          date: d.dueDate,
          amount: d.remainingAmount,
        });
      }
    }
    for (const r of workspace.reservations) {
      if (r.status === 'active' && r.dueDate && r.dueDate <= cutoff30) {
        upcomingNext30Days.push({
          kind: 'reservation',
          title: r.title,
          date: r.dueDate,
          amount: r.amount,
        });
      }
    }
    for (const rem of workspace.reminders) {
      if (rem.status === 'active' && rem.dueDate <= cutoff30) {
        upcomingNext30Days.push({
          kind: 'reminder',
          title: rem.title,
          date: rem.dueDate,
          amount: rem.amount,
        });
      }
    }
    upcomingNext30Days.sort((a, b) => a.date.localeCompare(b.date));

    const snapshot: AuthorizedFinanceSnapshot = {
      language: activeLanguage,
      workspaceName: workspace.household.name,
      userRole: workspace.role,
      currency: displayCurrency,
      currentDate: todayIso,
      accounts: workspace.accounts.map((a) => {
        const resAmt = reservedByAcc.get(a.id) ?? 0;
        const balNum = parseMoney(a.balance);
        return {
          id: a.id,
          name: a.name,
          type: a.type,
          currency: a.currency || displayCurrency,
          balance: a.balance,
          reservedAmount: resAmt,
          availableBalance: a.type === 'credit' ? balNum : balNum - resAmt,
          isShared: a.isShared,
        };
      }),
      categories: workspace.categories.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        monthlyLimit: c.monthlyLimit,
        scope: c.scope,
        currentMonthSpend: catSpend.get(c.id) ?? 0,
      })),
      goals: workspace.goals.map((g) => ({
        id: g.id,
        title: g.title,
        currentAmount: g.currentAmount,
        targetAmount: g.targetAmount,
        remainingAmount: Math.max(0, parseMoney(g.targetAmount) - parseMoney(g.currentAmount)),
        targetDate: g.targetDate,
        scope: g.scope,
      })),
      bills: workspace.bills.map((b) => ({
        id: b.id,
        title: b.title,
        kind: b.kind,
        frequency: b.frequency,
        amount: b.amount,
        dueDay: b.dueDay,
        nextDueDate: b.nextDueDate,
        lastPaidMonth: b.lastPaidMonth,
        isActive: b.isActive,
        scope: b.scope,
      })),
      debts: workspace.debts.map((d) => ({
        id: d.id,
        title: d.title,
        contactName: contactMap.get(d.contactId) || 'Contact',
        direction: d.direction,
        currency: d.currency || displayCurrency,
        principalAmount: d.principalAmount,
        remainingAmount: d.remainingAmount,
        dueDate: d.dueDate,
        status: d.status,
        installmentCount: d.installmentCount,
        scope: d.scope,
      })),
      reservations: workspace.reservations
        .filter((r) => r.status === 'active')
        .map((r) => ({
          id: r.id,
          title: r.title,
          purpose: r.purpose,
          amount: r.amount,
          accountName: accMap.get(r.accountId) || 'Account',
          dueDate: r.dueDate,
          scope: r.scope,
        })),
      reminders: workspace.reminders
        .filter((rem) => rem.status === 'active')
        .map((rem) => ({
          id: rem.id,
          title: rem.title,
          dueDate: rem.dueDate,
          reminderDate: rem.reminderDate,
          category: rem.category,
          amount: rem.amount,
          status: rem.status,
        })),
      recentTransactions: workspace.transactions.slice(0, 35).map((t) => ({
        id: t.id,
        date: t.date,
        merchant: t.merchant,
        amount: t.amount,
        currency: accCurrencyMap.get(t.accountId) || displayCurrency,
        type: t.type,
        status: t.status === 'pending' ? 'pending' : 'cleared',
        categoryName: t.categoryId ? catMap.get(t.categoryId) || 'Uncategorized' : 'Uncategorized',
        accountName: accMap.get(t.accountId) || 'Account',
        scope: t.scope,
      })),
      pendingTransactions: workspace.transactions
        .filter((t) => t.status === 'pending')
        .slice(0, 20)
        .map((t) => ({
          id: t.id,
          date: t.date,
          merchant: t.merchant,
          amount: t.amount,
          currency: accCurrencyMap.get(t.accountId) || displayCurrency,
          type: t.type,
          accountName: accMap.get(t.accountId) || 'Account',
        })),
      pendingSummary: {
        pendingIncome: Math.round(pendingIncome * 100) / 100,
        pendingExpenses: Math.round(pendingExpenses * 100) / 100,
        pendingCount,
      },
      monthlySummary: {
        income: Math.round(income * 100) / 100,
        expenses: Math.round(expenses * 100) / 100,
        netCashflow: Math.round((income - expenses) * 100) / 100,
        totalAssets: Math.round(totalAssets * 100) / 100,
        totalReserved: Math.round(totalReserved * 100) / 100,
        availableLiquidFunds: Math.round((liquidAssets - totalReserved) * 100) / 100,
        totalCreditDebt: Math.round(totalDebt * 100) / 100,
        owedByMeTotal: Math.round(owedByMeTotal * 100) / 100,
        owedToMeTotal: Math.round(owedToMeTotal * 100) / 100,
        netWorth: Math.round((totalAssets - totalDebt + owedToMeTotal - owedByMeTotal) * 100) / 100,
      },
      baselineRunRate: {
        monthlyIncome: Math.round(baseline.monthlyIncome * 100) / 100,
        monthlyExpenses: Math.round(baseline.monthlyExpenses * 100) / 100,
        monthlyBills: Math.round(baseline.monthlyBills * 100) / 100,
        monthlyNet: Math.round(baseline.monthlyNet * 100) / 100,
        startingNetWorth: Math.round(baseline.startingNetWorth * 100) / 100,
      },
      forecastHorizons,
      upcomingNext30Days: upcomingNext30Days.slice(0, 20),
    };

    const reply = await askFinancialAssistant(
      snapshot,
      question,
      workspace.aiMessages.map((m) => ({ role: m.role, content: m.content }))
    );

    await db.insert(aiMessages).values([
      {
        householdId: ctx.householdId,
        userUid: uid,
        role: 'user',
        content: question.trim(),
      },
      {
        householdId: ctx.householdId,
        userUid: uid,
        role: 'assistant',
        content: reply.answer,
      },
    ]);

    const savedDrafts = [];
    for (const draft of reply.actionDrafts.slice(0, 5)) {
      const [insertedDraft] = await db
        .insert(aiActionDrafts)
        .values({
          householdId: ctx.householdId,
          userUid: uid,
          title: draft.title.slice(0, 100),
          summary: draft.summary.slice(0, 400),
          actionType: draft.actionType,
          payloadJson: JSON.stringify(draft.payload ?? {}),
          status: 'pending',
        })
        .returning();
      savedDrafts.push(insertedDraft);
    }

    return {
      answer: reply.answer,
      drafts: savedDrafts,
    };
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    if (error instanceof AiServiceError) {
      throw new PolicyError(error.message, error.status);
    }
    console.error('Error in runAiAssistantChat:', error);
    const msg =
      error instanceof Error && error.message.trim()
        ? error.message
        : 'AI assistant request failed. Please verify your Gemini API configuration and try again.';
    throw new PolicyError(msg, 502);
  }
}

export async function confirmAiDraft(
  uid: string,
  email: string,
  householdId: number | undefined,
  draftId: number
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    const [draft] = await db
      .select()
      .from(aiActionDrafts)
      .where(
        and(
          eq(aiActionDrafts.id, draftId),
          eq(aiActionDrafts.householdId, ctx.householdId),
          eq(aiActionDrafts.userUid, uid)
        )
      )
      .limit(1);

    if (!draft) {
      throw new PolicyError('Action draft not found.', 404);
    }
    if (draft.status !== 'pending') {
      throw new PolicyError('Action draft was already resolved.', 400);
    }

    const p = JSON.parse(draft.payloadJson) as AssistantDraftProposal['payload'];

    if (draft.actionType === 'create_transaction') {
      let targetAccountId = Number(p.accountId);
      if (!Number.isInteger(targetAccountId) || targetAccountId <= 0) {
        const accs = await db
          .select()
          .from(accounts)
          .where(eq(accounts.householdId, ctx.householdId));
        const firstAcc = accs.find((a) => canAccessAccount(a, uid));
        if (!firstAcc) {
          throw new PolicyError('No accessible account available to log this transaction.', 400);
        }
        targetAccountId = firstAcc.id;
      }

      let safeCategoryId: number | null = null;
      if (p.categoryId && Number.isInteger(Number(p.categoryId))) {
        const catRows = await db
          .select()
          .from(categories)
          .where(
            and(
              eq(categories.id, Number(p.categoryId)),
              eq(categories.householdId, ctx.householdId)
            )
          )
          .limit(1);
        if (catRows[0] && canAccessScopedRecord(catRows[0], uid)) {
          safeCategoryId = catRows[0].id;
        }
      }

      await createTransaction(uid, email, ctx.householdId, {
        accountId: targetAccountId,
        categoryId: safeCategoryId,
        type: p.type === 'income' ? 'income' : p.type === 'transfer' ? 'transfer' : 'expense',
        source: 'ai_confirmed_draft',
        amount: Math.max(0.01, Number(p.amount) || 0),
        merchant: String(p.merchant || draft.title),
        date:
          typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date)
            ? p.date
            : new Date().toISOString().slice(0, 10),
        status: p.status === 'pending' ? 'pending' : 'cleared',
        scope: p.scope === 'shared' ? 'shared' : 'personal',
        notes: p.note || 'Confirmed via MoPlaSc AI Draft',
      });
    } else if (draft.actionType === 'create_budget') {
      await createCategory(uid, email, ctx.householdId, {
        name: String(p.name || draft.title),
        type: p.type === 'income' ? 'income' : 'expense',
        color: '#059669',
        monthlyLimit: Math.max(0, Number(p.monthlyLimit) || Number(p.amount) || 0),
        scope: p.scope === 'shared' ? 'shared' : 'personal',
      });
    } else if (draft.actionType === 'update_budget' && p.categoryId) {
      await updateCategory(uid, email, ctx.householdId, Number(p.categoryId), {
        monthlyLimit: Math.max(0, Number(p.monthlyLimit) || Number(p.amount) || 0),
      });
    } else if (draft.actionType === 'create_goal') {
      await createGoal(uid, email, ctx.householdId, {
        title: String(p.title || draft.title),
        targetAmount: Math.max(1, Number(p.targetAmount) || Number(p.amount) || 1000),
        currentAmount: 0,
        targetDate:
          typeof p.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.targetDate)
            ? p.targetDate
            : new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10),
        priority: ['high', 'medium', 'low'].includes(String(p.priority))
          ? String(p.priority)
          : 'medium',
        scope: p.scope === 'shared' ? 'shared' : 'personal',
      });
    } else if (draft.actionType === 'contribute_goal' && p.goalId) {
      await contributeToGoal(
        uid,
        email,
        ctx.householdId,
        Number(p.goalId),
        Number(p.amount) || 0
      );
    } else if (draft.actionType === 'record_contribution') {
      await recordContribution(uid, email, ctx.householdId, {
        targetType:
          p.targetType === 'shared_goal' || p.targetType === 'shared_expense'
            ? p.targetType
            : 'household_pool',
        goalId: p.goalId ? Number(p.goalId) : null,
        accountId: p.accountId ? Number(p.accountId) : null,
        amount: Math.max(0.01, Number(p.amount) || 0),
        date:
          typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date)
            ? p.date
            : new Date().toISOString().slice(0, 10),
        note: p.note || draft.summary,
      });
    } else if (draft.actionType === 'create_bill') {
      await createBill(uid, email, ctx.householdId, {
        title: String(p.title || draft.title),
        amount: Math.max(0.01, Number(p.amount) || 0),
        dueDay: Number(p.dueDay) || 1,
        categoryId: p.categoryId ? Number(p.categoryId) : null,
        accountId: p.accountId ? Number(p.accountId) : null,
        autopay: Boolean(p.autopay),
        scope: p.scope === 'shared' ? 'shared' : 'personal',
      });
    } else if (draft.actionType === 'create_reservation') {
      if (!hasPermission(ctx.role, 'reservations:manage')) {
        throw new PolicyError('Your role does not permit creating money reservations.', 403);
      }
      let targetAccountId = Number(p.accountId);
      const accs = await db
        .select()
        .from(accounts)
        .where(eq(accounts.householdId, ctx.householdId));
      if (Number.isInteger(targetAccountId) && targetAccountId > 0) {
        const chosen = accs.find((a) => a.id === targetAccountId);
        if (!chosen || !canAccessAccount(chosen, uid)) {
          throw new PolicyError('Selected account is private or not accessible.', 403);
        }
        if (chosen.type === 'credit') {
          throw new PolicyError('Money reservations must reference a cash, checking, savings, or investment account.', 400);
        }
      } else {
        const firstAcc = accs.find((a) => a.type !== 'credit' && canAccessAccount(a, uid));
        if (!firstAcc) {
          throw new PolicyError('No accessible liquid account found for reservation.', 400);
        }
        targetAccountId = firstAcc.id;
      }
      await db.insert(reservations).values({
        householdId: ctx.householdId,
        ownerUid: uid,
        scope: p.scope === 'shared' ? 'shared' : 'personal',
        accountId: targetAccountId,
        title: String(p.title || draft.title).slice(0, 100),
        purpose: ['rent', 'fees', 'repayment', 'goal', 'taxes', 'other'].includes(String(p.purpose))
          ? String(p.purpose)
          : 'other',
        amount: toMoneyString(Math.max(0.01, Number(p.amount) || 0)),
        dueDate: typeof p.dueDate === 'string' ? p.dueDate : null,
        status: 'active',
        notes: p.note || 'Confirmed via MoPlaSc AI Draft',
      });
    } else if (draft.actionType === 'create_reminder') {
      if (!hasPermission(ctx.role, 'calendar:manage')) {
        throw new PolicyError('Your role does not permit creating calendar reminders.', 403);
      }
      const dueD =
        typeof p.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.dueDate)
          ? p.dueDate
          : new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
      await db.insert(reminders).values({
        householdId: ctx.householdId,
        ownerUid: uid,
        scope: p.scope === 'shared' ? 'shared' : 'personal',
        title: String(p.title || draft.title).slice(0, 100),
        dueDate: dueD,
        reminderDate:
          typeof p.reminderDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.reminderDate)
            ? p.reminderDate
            : dueD,
        category: 'custom',
        amount: Number(p.amount) > 0 ? toMoneyString(Number(p.amount)) : null,
        status: 'active',
        notes: p.note || 'Confirmed via MoPlaSc AI Draft',
      });
    } else {
      throw new PolicyError('Draft payload missing required target parameters.', 400);
    }

    const [resolved] = await db
      .update(aiActionDrafts)
      .set({ status: 'confirmed', resolvedAt: new Date() })
      .where(eq(aiActionDrafts.id, draft.id))
      .returning();

    return resolved;
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in confirmAiDraft:', error);
    throw new Error('Failed to confirm and execute action draft.', { cause: error });
  }
}

export async function dismissAiDraft(
  uid: string,
  email: string,
  householdId: number | undefined,
  draftId: number
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    const [updated] = await db
      .update(aiActionDrafts)
      .set({ status: 'dismissed', resolvedAt: new Date() })
      .where(
        and(
          eq(aiActionDrafts.id, draftId),
          eq(aiActionDrafts.householdId, ctx.householdId),
          eq(aiActionDrafts.userUid, uid)
        )
      )
      .returning();

    if (!updated) throw new PolicyError('Action draft not found.', 404);
    return updated;
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in dismissAiDraft:', error);
    throw new Error('Failed to dismiss action draft.', { cause: error });
  }
}

export async function clearAiHistory(
  uid: string,
  email: string,
  householdId: number | undefined
) {
  try {
    const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
    await db
      .delete(aiMessages)
      .where(
        and(
          eq(aiMessages.householdId, ctx.householdId),
          eq(aiMessages.userUid, uid)
        )
      );
    return { cleared: true };
  } catch (error) {
    console.error('Database error in clearAiHistory:', error);
    throw new Error('Failed to clear assistant conversation.', { cause: error });
  }
}

export interface BackupRestorePayload {
  household?: {
    name?: string;
    baseCurrency?: string;
    monthlyIncomeTarget?: string | number;
  };
  accounts?: Array<{
    id?: number;
    name?: string;
    institution?: string;
    type?: string;
    mask?: string;
    connectionSource?: string;
    balance?: string | number;
    currency?: string;
    isShared?: boolean;
    encryptedNotes?: string | null;
  }>;
  categories?: Array<{
    id?: number;
    name?: string;
    type?: string;
    color?: string;
    monthlyLimit?: string | number;
    scope?: string;
  }>;
  goals?: Array<{
    id?: number;
    title?: string;
    targetAmount?: string | number;
    currentAmount?: string | number;
    targetDate?: string;
    priority?: string;
    scope?: string;
    linkedAccountId?: number | null;
  }>;
  bills?: Array<{
    id?: number;
    title?: string;
    kind?: string;
    frequency?: string;
    vendor?: string | null;
    amount?: string | number;
    dueDay?: number;
    nextDueDate?: string | null;
    reminderDaysBefore?: number;
    isActive?: boolean;
    categoryId?: number | null;
    accountId?: number | null;
    autopay?: boolean;
    lastPaidMonth?: string | null;
    scope?: string;
  }>;
  contacts?: Array<{
    id?: number;
    name?: string;
    email?: string | null;
    phone?: string | null;
    whatsapp?: string | null;
    relationship?: string;
    preferredChannel?: string;
    scope?: string;
    notes?: string | null;
  }>;
  debts?: Array<{
    id?: number;
    contactId?: number;
    title?: string;
    direction?: string;
    principalAmount?: string | number;
    remainingAmount?: string | number;
    currency?: string;
    interestRatePct?: string | number;
    agreementTerms?: string | null;
    agreementDate?: string;
    dueDate?: string;
    installmentCount?: number;
    installmentFrequency?: string;
    status?: string;
    linkedAccountId?: number | null;
    scope?: string;
    notes?: string | null;
  }>;
  debtInstallments?: Array<{
    debtId?: number;
    installmentNumber?: number;
    dueDate?: string;
    amountDue?: string | number;
    amountPaid?: string | number;
    status?: string;
    paidDate?: string | null;
    notes?: string | null;
  }>;
  debtPayments?: Array<{
    debtId?: number;
    accountId?: number | null;
    amount?: string | number;
    paymentDate?: string;
    method?: string;
    notes?: string | null;
  }>;
  reservations?: Array<{
    id?: number;
    accountId?: number;
    title?: string;
    purpose?: string;
    amount?: string | number;
    dueDate?: string | null;
    linkedDebtId?: number | null;
    linkedGoalId?: number | null;
    linkedBillId?: number | null;
    status?: string;
    scope?: string;
    notes?: string | null;
  }>;
  reminders?: Array<{
    title?: string;
    dueDate?: string;
    reminderDate?: string;
    category?: string;
    amount?: string | number | null;
    linkedBillId?: number | null;
    linkedDebtId?: number | null;
    linkedReservationId?: number | null;
    status?: string;
    scope?: string;
    notes?: string | null;
  }>;
  transactions?: Array<{
    accountId?: number;
    categoryId?: number | null;
    scope?: string;
    type?: string;
    amount?: string | number;
    merchant?: string;
    date?: string;
    status?: string;
    isRecurring?: boolean;
    recurrenceInterval?: string | null;
    notes?: string | null;
    source?: string;
    transferGroupId?: string | null;
    transferDirection?: string | null;
    relatedAccountId?: number | null;
  }>;
}

export async function restoreEncryptedBackupWorkspace(
  uid: string,
  email: string,
  displayName: string | undefined,
  backup: BackupRestorePayload
) {
  try {
    const cleanEmail = email.toLowerCase().trim();
    const ctx = await getOrCreateUserAndWorkspace(uid, cleanEmail, displayName);
    const todayIso = new Date().toISOString().slice(0, 10);

    const workspaceName = `${String(backup.household?.name || 'MoPlaSc Workspace')
      .trim()
      .slice(0, 60)} (Restored ${todayIso})`;
    const baseCurrency = String(backup.household?.baseCurrency || ctx.user.currency || 'RWF').slice(0, 6);
    const incomeTarget = Math.max(0, parseMoney(backup.household?.monthlyIncomeTarget));

    return await db.transaction(async (tx) => {
      const [newHousehold] = await tx
        .insert(households)
        .values({
          name: workspaceName,
          ownerUid: uid,
          baseCurrency,
          monthlyIncomeTarget: toMoneyString(incomeTarget),
        })
        .returning();

      await tx.insert(householdMembers).values({
        householdId: newHousehold.id,
        userUid: uid,
        email: cleanEmail,
        name: ctx.user.displayName,
        role: 'owner',
        monthlyAllowance: '0.00',
        status: 'active',
      });

      const accountIdMap = new Map<number, number>();
      for (const acc of (backup.accounts ?? []).slice(0, 100)) {
        if (!acc?.name) continue;
        const safeType = [
          'checking',
          'savings',
          'mobile_money',
          'digital_wallet',
          'cash',
          'credit',
          'investment',
        ].includes(String(acc.type))
          ? String(acc.type)
          : 'checking';
        const [inserted] = await tx
          .insert(accounts)
          .values({
            householdId: newHousehold.id,
            ownerUid: uid,
            name: String(acc.name).slice(0, 80),
            institution: String(acc.institution || 'Bank').slice(0, 80),
            type: safeType,
            connectionSource:
              typeof acc.connectionSource === 'string'
                ? acc.connectionSource.slice(0, 32)
                : 'backup_restore',
            mask: String(acc.mask || '0000').replace(/\D/g, '').slice(-4).padStart(4, '0'),
            balance: toMoneyString(parseMoney(acc.balance)),
            currency: String(acc.currency || baseCurrency).slice(0, 6),
            isShared: Boolean(acc.isShared),
            encryptedNotes: typeof acc.encryptedNotes === 'string' ? acc.encryptedNotes : null,
          })
          .returning();
        if (acc.id) accountIdMap.set(Number(acc.id), inserted.id);
      }

      const categoryIdMap = new Map<number, number>();
      const backupCats = (backup.categories ?? []).slice(0, 150);
      if (backupCats.length === 0) {
        await tx.insert(categories).values(
          DEFAULT_CATEGORIES.map((cat) => ({
            householdId: newHousehold.id,
            ownerUid: uid,
            scope: 'personal',
            name: cat.name,
            type: cat.type,
            color: cat.color,
            monthlyLimit: cat.monthlyLimit,
          }))
        );
      } else {
        for (const cat of backupCats) {
          if (!cat?.name) continue;
          const [inserted] = await tx
            .insert(categories)
            .values({
              householdId: newHousehold.id,
              ownerUid: uid,
              scope: cat.scope === 'shared' ? 'shared' : 'personal',
              name: String(cat.name).slice(0, 50),
              type: cat.type === 'income' ? 'income' : 'expense',
              color: String(cat.color || '#059669').slice(0, 20),
              monthlyLimit: toMoneyString(Math.max(0, parseMoney(cat.monthlyLimit))),
            })
            .returning();
          if (cat.id) categoryIdMap.set(Number(cat.id), inserted.id);
        }
      }

      const goalIdMap = new Map<number, number>();
      for (const goal of (backup.goals ?? []).slice(0, 100)) {
        if (!goal?.title) continue;
        const [inserted] = await tx
          .insert(savingsGoals)
          .values({
            householdId: newHousehold.id,
            ownerUid: uid,
            scope: goal.scope === 'shared' ? 'shared' : 'personal',
            title: String(goal.title).slice(0, 80),
            targetAmount: toMoneyString(Math.max(1, parseMoney(goal.targetAmount))),
            currentAmount: toMoneyString(Math.max(0, parseMoney(goal.currentAmount))),
            targetDate:
              typeof goal.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(goal.targetDate)
                ? goal.targetDate
                : todayIso,
            priority: ['high', 'medium', 'low'].includes(String(goal.priority))
              ? String(goal.priority)
              : 'medium',
            linkedAccountId: goal.linkedAccountId
              ? (accountIdMap.get(Number(goal.linkedAccountId)) ?? null)
              : null,
          })
          .returning();
        if (goal.id) goalIdMap.set(Number(goal.id), inserted.id);
      }

      const billIdMap = new Map<number, number>();
      for (const bill of (backup.bills ?? []).slice(0, 150)) {
        if (!bill?.title) continue;
        const [inserted] = await tx
          .insert(bills)
          .values({
            householdId: newHousehold.id,
            ownerUid: uid,
            scope: bill.scope === 'shared' ? 'shared' : 'personal',
            title: String(bill.title).slice(0, 80),
            kind: bill.kind === 'subscription' ? 'subscription' : 'bill',
            frequency: ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'].includes(
              String(bill.frequency)
            )
              ? String(bill.frequency)
              : 'monthly',
            vendor: typeof bill.vendor === 'string' ? bill.vendor.slice(0, 80) : null,
            amount: toMoneyString(Math.max(0.01, parseMoney(bill.amount))),
            dueDay: Math.min(31, Math.max(1, Math.round(Number(bill.dueDay) || 1))),
            nextDueDate:
              typeof bill.nextDueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(bill.nextDueDate)
                ? bill.nextDueDate
                : null,
            reminderDaysBefore: Math.min(30, Math.max(0, Number(bill.reminderDaysBefore ?? 3))),
            isActive: bill.isActive !== false,
            categoryId: bill.categoryId
              ? (categoryIdMap.get(Number(bill.categoryId)) ?? null)
              : null,
            accountId: bill.accountId ? (accountIdMap.get(Number(bill.accountId)) ?? null) : null,
            autopay: Boolean(bill.autopay),
            lastPaidMonth:
              typeof bill.lastPaidMonth === 'string' ? bill.lastPaidMonth.slice(0, 7) : null,
          })
          .returning();
        if (bill.id) billIdMap.set(Number(bill.id), inserted.id);
      }

      const contactIdMap = new Map<number, number>();
      for (const ct of (backup.contacts ?? []).slice(0, 200)) {
        if (!ct?.name) continue;
        const [inserted] = await tx
          .insert(contacts)
          .values({
            householdId: newHousehold.id,
            ownerUid: uid,
            scope: ct.scope === 'shared' ? 'shared' : 'personal',
            name: String(ct.name).slice(0, 80),
            email: typeof ct.email === 'string' ? ct.email.slice(0, 120) : null,
            phone: typeof ct.phone === 'string' ? ct.phone.slice(0, 40) : null,
            whatsapp: typeof ct.whatsapp === 'string' ? ct.whatsapp.slice(0, 40) : null,
            relationship: String(ct.relationship || 'friend').slice(0, 30),
            preferredChannel: ['whatsapp', 'sms', 'email'].includes(String(ct.preferredChannel))
              ? String(ct.preferredChannel)
              : 'whatsapp',
            notes: typeof ct.notes === 'string' ? ct.notes.slice(0, 500) : null,
          })
          .returning();
        if (ct.id) contactIdMap.set(Number(ct.id), inserted.id);
      }

      const debtIdMap = new Map<number, number>();
      for (const d of (backup.debts ?? []).slice(0, 200)) {
        if (!d?.title || !d.contactId) continue;
        const mappedContactId = contactIdMap.get(Number(d.contactId));
        if (!mappedContactId) continue;
        const [inserted] = await tx
          .insert(debts)
          .values({
            householdId: newHousehold.id,
            ownerUid: uid,
            scope: d.scope === 'shared' ? 'shared' : 'personal',
            contactId: mappedContactId,
            title: String(d.title).slice(0, 100),
            direction: d.direction === 'owed_to_me' ? 'owed_to_me' : 'owed_by_me',
            principalAmount: toMoneyString(Math.max(0.01, parseMoney(d.principalAmount))),
            remainingAmount: toMoneyString(Math.max(0, parseMoney(d.remainingAmount))),
            currency: String(d.currency || baseCurrency).slice(0, 6),
            interestRatePct: toMoneyString(Math.max(0, parseMoney(d.interestRatePct))),
            agreementTerms:
              typeof d.agreementTerms === 'string' ? d.agreementTerms.slice(0, 2000) : null,
            agreementDate:
              typeof d.agreementDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.agreementDate)
                ? d.agreementDate
                : todayIso,
            dueDate:
              typeof d.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.dueDate)
                ? d.dueDate
                : todayIso,
            installmentCount: Math.min(120, Math.max(1, Number(d.installmentCount) || 1)),
            installmentFrequency: ['one_time', 'weekly', 'biweekly', 'monthly', 'custom'].includes(
              String(d.installmentFrequency)
            )
              ? String(d.installmentFrequency)
              : 'one_time',
            status: ['active', 'partially_paid', 'settled', 'overdue'].includes(String(d.status))
              ? String(d.status)
              : 'active',
            linkedAccountId: d.linkedAccountId
              ? (accountIdMap.get(Number(d.linkedAccountId)) ?? null)
              : null,
            notes: typeof d.notes === 'string' ? d.notes.slice(0, 1000) : null,
          })
          .returning();
        if (d.id) debtIdMap.set(Number(d.id), inserted.id);
      }

      for (const inst of (backup.debtInstallments ?? []).slice(0, 1000)) {
        const mappedDebtId = inst.debtId ? debtIdMap.get(Number(inst.debtId)) : undefined;
        if (!mappedDebtId) continue;
        await tx.insert(debtInstallments).values({
          householdId: newHousehold.id,
          debtId: mappedDebtId,
          installmentNumber: Math.max(1, Number(inst.installmentNumber) || 1),
          dueDate:
            typeof inst.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(inst.dueDate)
              ? inst.dueDate
              : todayIso,
          amountDue: toMoneyString(Math.max(0.01, parseMoney(inst.amountDue))),
          amountPaid: toMoneyString(Math.max(0, parseMoney(inst.amountPaid))),
          status: ['pending', 'partial', 'paid', 'overdue'].includes(String(inst.status))
            ? String(inst.status)
            : 'pending',
          paidDate:
            typeof inst.paidDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(inst.paidDate)
              ? inst.paidDate
              : null,
          notes: typeof inst.notes === 'string' ? inst.notes.slice(0, 500) : null,
        });
      }

      for (const pay of (backup.debtPayments ?? []).slice(0, 1000)) {
        const mappedDebtId = pay.debtId ? debtIdMap.get(Number(pay.debtId)) : undefined;
        if (!mappedDebtId) continue;
        await tx.insert(debtPayments).values({
          householdId: newHousehold.id,
          debtId: mappedDebtId,
          accountId: pay.accountId ? (accountIdMap.get(Number(pay.accountId)) ?? null) : null,
          recordedByUid: uid,
          amount: toMoneyString(Math.max(0.01, parseMoney(pay.amount))),
          paymentDate:
            typeof pay.paymentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(pay.paymentDate)
              ? pay.paymentDate
              : todayIso,
          method: String(pay.method || 'bank_transfer').slice(0, 30),
          notes: typeof pay.notes === 'string' ? pay.notes.slice(0, 500) : null,
        });
      }

      const reservationIdMap = new Map<number, number>();
      for (const resv of (backup.reservations ?? []).slice(0, 200)) {
        const mappedAccountId = resv.accountId ? accountIdMap.get(Number(resv.accountId)) : undefined;
        if (!mappedAccountId || !resv.title) continue;
        const [inserted] = await tx
          .insert(reservations)
          .values({
            householdId: newHousehold.id,
            ownerUid: uid,
            scope: resv.scope === 'shared' ? 'shared' : 'personal',
            accountId: mappedAccountId,
            title: String(resv.title).slice(0, 100),
            purpose: ['rent', 'fees', 'repayment', 'goal', 'taxes', 'other'].includes(
              String(resv.purpose)
            )
              ? String(resv.purpose)
              : 'other',
            amount: toMoneyString(Math.max(0.01, parseMoney(resv.amount))),
            dueDate:
              typeof resv.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(resv.dueDate)
                ? resv.dueDate
                : null,
            linkedDebtId: resv.linkedDebtId
              ? (debtIdMap.get(Number(resv.linkedDebtId)) ?? null)
              : null,
            linkedGoalId: resv.linkedGoalId
              ? (goalIdMap.get(Number(resv.linkedGoalId)) ?? null)
              : null,
            linkedBillId: resv.linkedBillId
              ? (billIdMap.get(Number(resv.linkedBillId)) ?? null)
              : null,
            status: ['active', 'released', 'fulfilled'].includes(String(resv.status))
              ? String(resv.status)
              : 'active',
            notes: typeof resv.notes === 'string' ? resv.notes.slice(0, 500) : null,
          })
          .returning();
        if (resv.id) reservationIdMap.set(Number(resv.id), inserted.id);
      }

      for (const rem of (backup.reminders ?? []).slice(0, 200)) {
        if (!rem?.title) continue;
        await tx.insert(reminders).values({
          householdId: newHousehold.id,
          ownerUid: uid,
          scope: rem.scope === 'shared' ? 'shared' : 'personal',
          title: String(rem.title).slice(0, 100),
          dueDate:
            typeof rem.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rem.dueDate)
              ? rem.dueDate
              : todayIso,
          reminderDate:
            typeof rem.reminderDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rem.reminderDate)
              ? rem.reminderDate
              : todayIso,
          category: String(rem.category || 'custom').slice(0, 30),
          amount:
            rem.amount !== null && rem.amount !== undefined && parseMoney(rem.amount) > 0
              ? toMoneyString(parseMoney(rem.amount))
              : null,
          linkedBillId: rem.linkedBillId ? (billIdMap.get(Number(rem.linkedBillId)) ?? null) : null,
          linkedDebtId: rem.linkedDebtId ? (debtIdMap.get(Number(rem.linkedDebtId)) ?? null) : null,
          linkedReservationId: rem.linkedReservationId
            ? (reservationIdMap.get(Number(rem.linkedReservationId)) ?? null)
            : null,
          status: ['active', 'snoozed', 'completed', 'dismissed'].includes(String(rem.status))
            ? String(rem.status)
            : 'active',
          notes: typeof rem.notes === 'string' ? rem.notes.slice(0, 500) : null,
        });
      }

      for (const t of (backup.transactions ?? []).slice(0, 3000)) {
        const mappedAccId = t.accountId ? accountIdMap.get(Number(t.accountId)) : undefined;
        if (!mappedAccId || !t.merchant) continue;
        const amt = Math.abs(parseMoney(t.amount));
        if (amt <= 0) continue;
        await tx.insert(transactions).values({
          householdId: newHousehold.id,
          accountId: mappedAccId,
          categoryId: t.categoryId ? (categoryIdMap.get(Number(t.categoryId)) ?? null) : null,
          createdByUid: uid,
          memberName: ctx.user.displayName,
          scope: t.scope === 'shared' ? 'shared' : 'personal',
          source: typeof t.source === 'string' ? t.source.slice(0, 40) : 'backup_restore',
          transferGroupId:
            typeof t.transferGroupId === 'string' ? t.transferGroupId.slice(0, 64) : null,
          transferDirection:
            t.transferDirection === 'out' || t.transferDirection === 'in'
              ? t.transferDirection
              : null,
          relatedAccountId: t.relatedAccountId
            ? (accountIdMap.get(Number(t.relatedAccountId)) ?? null)
            : null,
          type: ['expense', 'income', 'transfer'].includes(String(t.type))
            ? String(t.type)
            : 'expense',
          amount: toMoneyString(amt),
          merchant: String(t.merchant).slice(0, 100),
          date:
            typeof t.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.date)
              ? t.date
              : todayIso,
          status: t.status === 'pending' ? 'pending' : 'cleared',
          isRecurring: Boolean(t.isRecurring),
          recurrenceInterval:
            typeof t.recurrenceInterval === 'string' ? t.recurrenceInterval.slice(0, 30) : null,
          notes: typeof t.notes === 'string' ? t.notes.slice(0, 500) : null,
        });
      }

      return newHousehold;
    });
  } catch (error) {
    if (error instanceof PolicyError) throw error;
    console.error('Database error in restoreEncryptedBackupWorkspace:', error);
    throw new Error('Failed to restore encrypted backup workspace.', { cause: error });
  }
}


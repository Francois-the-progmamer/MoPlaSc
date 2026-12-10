import { and, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  accounts,
  categories,
  dailyCheckins,
  transactionTemplates,
  transactions,
  weeklyReconciliations,
} from './schema.ts';
import { getOrCreateUserAndWorkspace, PolicyError } from './repository.ts';
import {
  type AuditContext,
  bumpHouseholdSyncVersion,
  recordAuditLog,
} from './sync-repository.ts';
import {
  canAccessAccount,
  canAccessScopedRecord,
  hasPermission,
} from '../middleware/policies.ts';
import { convertCurrency } from '../lib/currency.ts';
import { computeSummaryOffset } from '../lib/reconciliation.ts';
import type { WeeklyAccountCheck } from '../types/finance.ts';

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

export interface BatchTransactionItemInput {
  accountId: number;
  toAccountId?: number | null;
  categoryId?: number | null;
  type: 'expense' | 'income' | 'transfer';
  amount: number;
  merchant: string;
  date: string;
  status?: 'cleared' | 'pending';
  scope?: 'personal' | 'shared';
  notes?: string | null;
  deductFromSummaryId?: number | null;
}

export async function createTransactionBatch(
  uid: string,
  email: string,
  householdId: number | undefined,
  rows: BatchTransactionItemInput[],
  options?: { markDailyCheckinDate?: string },
  audit?: AuditContext
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'transactions:create')) {
    throw new PolicyError('Your role does not permit logging transactions.');
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new PolicyError('Add at least one transaction row.', 400);
  }
  if (rows.length > 50) {
    throw new PolicyError('Batch limit is 50 transactions per submission.', 400);
  }

  return await db.transaction(async (tx) => {
    const accountCache = new Map<number, typeof accounts.$inferSelect>();
    const categoryCache = new Map<number, typeof categories.$inferSelect>();
    const createdRows: (typeof transactions.$inferSelect)[] = [];

    const loadAccount = async (accId: number) => {
      if (accountCache.has(accId)) return accountCache.get(accId)!;
      const [found] = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, accId), eq(accounts.householdId, ctx.householdId)))
        .limit(1);
      if (!found || !canAccessAccount(found, uid)) {
        throw new PolicyError('Selected account not found or inaccessible.', 404);
      }
      accountCache.set(accId, found);
      return found;
    };

    const loadCategory = async (catId: number) => {
      if (categoryCache.has(catId)) return categoryCache.get(catId)!;
      const [found] = await tx
        .select()
        .from(categories)
        .where(and(eq(categories.id, catId), eq(categories.householdId, ctx.householdId)))
        .limit(1);
      if (!found || !canAccessScopedRecord(found, uid)) {
        throw new PolicyError('Selected category not found or inaccessible.', 404);
      }
      categoryCache.set(catId, found);
      return found;
    };

    for (const item of rows) {
      const acc = await loadAccount(item.accountId);
      const resolvedStatus = item.status === 'pending' ? 'pending' : 'cleared';

      if (item.type === 'transfer' && item.toAccountId) {
        if (item.toAccountId === acc.id) {
          throw new PolicyError('Source and destination accounts must be different.', 400);
        }
        const toAcc = await loadAccount(item.toAccountId);
        const targetAmt = convertCurrency(item.amount, acc.currency, toAcc.currency);
        if (resolvedStatus === 'cleared') {
          const fromDelta = acc.type === 'credit' ? item.amount : -item.amount;
          const toDelta = toAcc.type === 'credit' ? -targetAmt : targetAmt;
          acc.balance = toMoneyString(parseMoney(acc.balance) + fromDelta);
          toAcc.balance = toMoneyString(parseMoney(toAcc.balance) + toDelta);
        }
        const [outRow] = await tx
          .insert(transactions)
          .values({
            householdId: ctx.householdId,
            accountId: acc.id,
            categoryId: null,
            createdByUid: uid,
            memberName: ctx.user.displayName,
            scope: item.scope === 'shared' && acc.isShared ? 'shared' : 'personal',
            source: 'batch_manual',
            transferDirection: 'out',
            relatedAccountId: toAcc.id,
            type: 'transfer',
            amount: toMoneyString(item.amount),
            merchant: item.merchant.trim(),
            date: item.date,
            status: resolvedStatus,
            isRecurring: false,
            notes: item.notes?.trim() || `→ ${toAcc.name}`,
          })
          .returning();
        await tx.insert(transactions).values({
          householdId: ctx.householdId,
          accountId: toAcc.id,
          categoryId: null,
          createdByUid: uid,
          memberName: ctx.user.displayName,
          scope: item.scope === 'shared' && toAcc.isShared ? 'shared' : 'personal',
          source: 'batch_manual',
          transferDirection: 'in',
          relatedAccountId: acc.id,
          type: 'transfer',
          amount: toMoneyString(targetAmt),
          merchant: item.merchant.trim(),
          date: item.date,
          status: resolvedStatus,
          isRecurring: false,
          notes: item.notes?.trim() || `← ${acc.name}`,
        });
        createdRows.push(outRow);
        continue;
      }

      let safeCategoryId: number | null = null;
      if (item.categoryId) {
        const cat = await loadCategory(item.categoryId);
        safeCategoryId = cat.id;
      }

      let absorbed = 0;
      let resolvedSummaryId: number | null = null;
      let effectiveBalanceAmount = item.amount;

      if (
        resolvedStatus === 'cleared' &&
        item.type === 'expense' &&
        item.deductFromSummaryId
      ) {
        const [summaryTx] = await tx
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.id, item.deductFromSummaryId),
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
            const offset = computeSummaryOffset(remaining, item.amount);
            absorbed = offset.absorbed;
            effectiveBalanceAmount = offset.netAdditionalOutflow;
            resolvedSummaryId = summaryTx.id;
            await tx
              .update(transactions)
              .set({ amount: toMoneyString(offset.nextSummaryRemaining) })
              .where(eq(transactions.id, summaryTx.id));
          }
        }
      }

      if (resolvedStatus === 'cleared' && effectiveBalanceAmount > 0) {
        const delta = computeBalanceDelta(acc.type, item.type, effectiveBalanceAmount);
        acc.balance = toMoneyString(parseMoney(acc.balance) + delta);
      }

      const [created] = await tx
        .insert(transactions)
        .values({
          householdId: ctx.householdId,
          accountId: acc.id,
          categoryId: safeCategoryId,
          createdByUid: uid,
          memberName: ctx.user.displayName,
          scope: item.scope === 'shared' && acc.isShared ? 'shared' : 'personal',
          source: 'batch_manual',
          type: item.type,
          amount: toMoneyString(item.amount),
          merchant: item.merchant.trim(),
          date: item.date,
          status: resolvedStatus,
          isRecurring: false,
          notes: item.notes?.trim() || null,
          deductedFromSummaryId: resolvedSummaryId,
          absorbedSummaryAmount: absorbed > 0 ? toMoneyString(absorbed) : null,
        })
        .returning();
      createdRows.push(created);
    }

    for (const acc of accountCache.values()) {
      await tx
        .update(accounts)
        .set({
          balance: acc.balance,
          version: sql`${accounts.version} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(accounts.id, acc.id));
    }

    if (options?.markDailyCheckinDate) {
      const [existingCheckin] = await tx
        .select()
        .from(dailyCheckins)
        .where(
          and(
            eq(dailyCheckins.householdId, ctx.householdId),
            eq(dailyCheckins.userUid, uid),
            eq(dailyCheckins.checkinDate, options.markDailyCheckinDate)
          )
        )
        .limit(1);

      if (existingCheckin) {
        await tx
          .update(dailyCheckins)
          .set({
            status: 'recorded',
            activityCount: (existingCheckin.activityCount || 0) + createdRows.length,
            updatedAt: new Date(),
          })
          .where(eq(dailyCheckins.id, existingCheckin.id));
      } else {
        await tx.insert(dailyCheckins).values({
          householdId: ctx.householdId,
          userUid: uid,
          checkinDate: options.markDailyCheckinDate,
          status: 'recorded',
          activityCount: createdRows.length,
        });
      }
    }

    await bumpHouseholdSyncVersion(tx, ctx.householdId);
    await recordAuditLog(tx, {
      householdId: ctx.householdId,
      actorUid: uid,
      deviceId: audit?.deviceId,
      platform: audit?.platform,
      entityType: 'transaction_batch',
      entityId: createdRows[0]?.id ?? null,
      action: 'create',
      summary: `Batch recorded ${createdRows.length} transaction(s)`,
      after: { count: createdRows.length },
    });

    return { count: createdRows.length, transactions: createdRows };
  });
}

export async function createTransactionTemplate(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    name: string;
    type: 'expense' | 'income' | 'transfer';
    accountId?: number | null;
    toAccountId?: number | null;
    categoryId?: number | null;
    amount?: number | null;
    merchant: string;
    notes?: string | null;
    scope?: 'personal' | 'shared';
  }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'transactions:create')) {
    throw new PolicyError('Your role does not permit saving templates.');
  }

  let safeAccountId: number | null = null;
  if (input.accountId) {
    const [acc] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, input.accountId), eq(accounts.householdId, ctx.householdId)))
      .limit(1);
    if (acc && canAccessAccount(acc, uid)) safeAccountId = acc.id;
  }

  let safeCategoryId: number | null = null;
  if (input.categoryId) {
    const [cat] = await db
      .select()
      .from(categories)
      .where(and(eq(categories.id, input.categoryId), eq(categories.householdId, ctx.householdId)))
      .limit(1);
    if (cat && canAccessScopedRecord(cat, uid)) safeCategoryId = cat.id;
  }

  const [created] = await db
    .insert(transactionTemplates)
    .values({
      householdId: ctx.householdId,
      ownerUid: uid,
      scope: input.scope === 'shared' ? 'shared' : 'personal',
      name: input.name.trim().slice(0, 60),
      type: input.type,
      accountId: safeAccountId,
      toAccountId: input.toAccountId ?? null,
      categoryId: safeCategoryId,
      amount:
        input.amount !== undefined && input.amount !== null && input.amount > 0
          ? toMoneyString(input.amount)
          : null,
      merchant: input.merchant.trim().slice(0, 100),
      notes: input.notes?.trim().slice(0, 500) || null,
      usageCount: 1,
    })
    .returning();

  return created;
}

export async function bumpTemplateUsage(
  uid: string,
  email: string,
  householdId: number | undefined,
  templateId: number
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  const [existing] = await db
    .select()
    .from(transactionTemplates)
    .where(
      and(
        eq(transactionTemplates.id, templateId),
        eq(transactionTemplates.householdId, ctx.householdId)
      )
    )
    .limit(1);

  if (!existing || !canAccessScopedRecord(existing, uid)) {
    throw new PolicyError('Template not found.', 404);
  }

  const [updated] = await db
    .update(transactionTemplates)
    .set({
      usageCount: (existing.usageCount || 0) + 1,
      lastUsedAt: new Date(),
    })
    .where(eq(transactionTemplates.id, templateId))
    .returning();

  return updated;
}

export async function deleteTransactionTemplate(
  uid: string,
  email: string,
  householdId: number | undefined,
  templateId: number
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  const [existing] = await db
    .select()
    .from(transactionTemplates)
    .where(
      and(
        eq(transactionTemplates.id, templateId),
        eq(transactionTemplates.householdId, ctx.householdId)
      )
    )
    .limit(1);

  if (!existing || !canAccessScopedRecord(existing, uid)) {
    throw new PolicyError('Template not found.', 404);
  }

  if (existing.ownerUid !== uid && !hasPermission(ctx.role, 'transactions:manage_any')) {
    throw new PolicyError('You can only delete your own templates.');
  }

  await db.delete(transactionTemplates).where(eq(transactionTemplates.id, templateId));
  return { deleted: true };
}

export async function recordDailyCheckin(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    checkinDate: string;
    status: 'recorded' | 'no_activity' | 'snoozed' | 'skipped';
    activityCount?: number;
  }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  const [existing] = await db
    .select()
    .from(dailyCheckins)
    .where(
      and(
        eq(dailyCheckins.householdId, ctx.householdId),
        eq(dailyCheckins.userUid, uid),
        eq(dailyCheckins.checkinDate, input.checkinDate)
      )
    )
    .limit(1);

  if (existing) {
    const [updated] = await db
      .update(dailyCheckins)
      .set({
        status: input.status,
        activityCount:
          input.activityCount !== undefined
            ? Math.max(0, input.activityCount)
            : existing.activityCount,
        updatedAt: new Date(),
      })
      .where(eq(dailyCheckins.id, existing.id))
      .returning();
    return updated;
  }

  const [created] = await db
    .insert(dailyCheckins)
    .values({
      householdId: ctx.householdId,
      userUid: uid,
      checkinDate: input.checkinDate,
      status: input.status,
      activityCount: Math.max(0, input.activityCount ?? 0),
    })
    .returning();

  return created;
}

export async function verifyAccountBalanceWithAdjustment(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    accountId: number;
    actualBalance: number;
    resolution: 'verify_only' | 'balance_adjustment' | 'summarized_expense';
    summaryStartDate?: string;
    summaryEndDate?: string;
    categoryId?: number | null;
    merchant?: string;
    notes?: string | null;
  }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'transactions:create')) {
    throw new PolicyError('Your role does not permit reconciling balances.');
  }

  return await db.transaction(async (tx) => {
    const [acc] = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, input.accountId), eq(accounts.householdId, ctx.householdId)))
      .limit(1);

    if (!acc || !canAccessAccount(acc, uid)) {
      throw new PolicyError('Account not found or inaccessible.', 404);
    }

    const recorded = parseMoney(acc.balance);
    const diff = Number((input.actualBalance - recorded).toFixed(2));
    const todayIso = new Date().toISOString().slice(0, 10);

    let createdTransaction: typeof transactions.$inferSelect | null = null;

    if (input.resolution === 'summarized_expense' && Math.abs(diff) >= 0.01) {
      const expenseAmt = Math.abs(diff);
      const isExpenseDirection =
        acc.type === 'credit' ? diff > 0 : diff < 0;
      if (!isExpenseDirection) {
        throw new PolicyError(
          'Summarized expenses apply when actual available balance is lower than recorded.',
          400
        );
      }

      let safeCategoryId: number | null = null;
      if (input.categoryId) {
        const [cat] = await tx
          .select()
          .from(categories)
          .where(
            and(eq(categories.id, input.categoryId), eq(categories.householdId, ctx.householdId))
          )
          .limit(1);
        if (cat && canAccessScopedRecord(cat, uid)) {
          safeCategoryId = cat.id;
        }
      }

      const [summaryTx] = await tx
        .insert(transactions)
        .values({
          householdId: ctx.householdId,
          accountId: acc.id,
          categoryId: safeCategoryId,
          createdByUid: uid,
          memberName: ctx.user.displayName,
          scope: acc.isShared ? 'shared' : 'personal',
          source: 'summarized_expense',
          type: 'expense',
          amount: toMoneyString(expenseAmt),
          merchant: (input.merchant || 'Weekly Summarized Expenses').trim().slice(0, 100),
          date: input.summaryEndDate || todayIso,
          status: 'cleared',
          isRecurring: false,
          notes: input.notes?.trim() || null,
          isSummarized: true,
          summaryStartDate: input.summaryStartDate || todayIso,
          summaryEndDate: input.summaryEndDate || todayIso,
          summaryOriginalAmount: toMoneyString(expenseAmt),
        })
        .returning();

      createdTransaction = summaryTx;
    } else if (input.resolution === 'balance_adjustment' && Math.abs(diff) >= 0.01) {
      const txType =
        acc.type === 'credit'
          ? diff > 0
            ? 'expense'
            : 'income'
          : diff > 0
            ? 'income'
            : 'expense';

      const [adjTx] = await tx
        .insert(transactions)
        .values({
          householdId: ctx.householdId,
          accountId: acc.id,
          categoryId: null,
          createdByUid: uid,
          memberName: ctx.user.displayName,
          scope: acc.isShared ? 'shared' : 'personal',
          source: 'balance_adjustment',
          type: txType,
          amount: toMoneyString(Math.abs(diff)),
          merchant: (input.merchant || 'Balance Verification Adjustment').trim().slice(0, 100),
          date: todayIso,
          status: 'cleared',
          isRecurring: false,
          notes:
            input.notes?.trim() ||
            `Reconciled from ${recorded.toFixed(2)} to ${input.actualBalance.toFixed(2)} ${acc.currency}`,
        })
        .returning();

      createdTransaction = adjTx;
    }

    const nextBalance =
      input.resolution === 'verify_only' ? recorded : input.actualBalance;

    const [updatedAccount] = await tx
      .update(accounts)
      .set({
        balance: toMoneyString(nextBalance),
        lastVerifiedAt: new Date(),
        lastVerifiedBalance: toMoneyString(input.actualBalance),
        version: sql`${accounts.version} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(accounts.id, acc.id))
      .returning();

    await bumpHouseholdSyncVersion(tx, ctx.householdId);
    return {
      account: updatedAccount,
      transaction: createdTransaction,
    };
  });
}

export async function completeWeeklyReconciliation(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    weekStart: string;
    weekEnd: string;
    status: 'completed' | 'skipped';
    recordedIncomeTotal: number;
    recordedExpenseTotal: number;
    accountChecks: WeeklyAccountCheck[];
    differenceTotal: number;
    notes?: string | null;
  }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);

  return await db.transaction(async (tx) => {
    if (input.status === 'completed') {
      for (const check of input.accountChecks) {
        const [acc] = await tx
          .select()
          .from(accounts)
          .where(and(eq(accounts.id, check.accountId), eq(accounts.householdId, ctx.householdId)))
          .limit(1);
        if (acc && canAccessAccount(acc, uid) && Math.abs(check.actualBalance - parseMoney(acc.balance)) < 0.05) {
          await tx
            .update(accounts)
            .set({
              lastVerifiedAt: new Date(),
              lastVerifiedBalance: toMoneyString(check.actualBalance),
            })
            .where(eq(accounts.id, acc.id));
        }
      }
    }

    const [created] = await tx
      .insert(weeklyReconciliations)
      .values({
        householdId: ctx.householdId,
        userUid: uid,
        weekStart: input.weekStart,
        weekEnd: input.weekEnd,
        status: input.status,
        recordedIncomeTotal: toMoneyString(Math.max(0, input.recordedIncomeTotal)),
        recordedExpenseTotal: toMoneyString(Math.max(0, input.recordedExpenseTotal)),
        actualBalancesJson: JSON.stringify(input.accountChecks.slice(0, 50)),
        differenceTotal: toMoneyString(input.differenceTotal),
        notes: input.notes?.trim().slice(0, 500) || null,
      })
      .returning();

    return created;
  });
}

import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  accounts,
  bills,
  categories,
  contacts,
  debtInstallments,
  debts,
  notifications,
  reminders,
  reservations,
  transactions,
} from './schema.ts';
import { convertCurrency, normalizeCurrencyCode } from '../lib/currency.ts';

function parseMoney(value: string | number | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export async function syncWorkspaceNotifications(params: {
  householdId: number;
  userUid: string;
  currency: string;
  budgetAlertThreshold: number;
  accounts: (typeof accounts.$inferSelect)[];
  categories: (typeof categories.$inferSelect)[];
  transactions: (typeof transactions.$inferSelect)[];
  bills: (typeof bills.$inferSelect)[];
  contacts: (typeof contacts.$inferSelect)[];
  debts: (typeof debts.$inferSelect)[];
  installments: (typeof debtInstallments.$inferSelect)[];
  reservations: (typeof reservations.$inferSelect)[];
  reminders: (typeof reminders.$inferSelect)[];
}) {
  const existing = await db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.householdId, params.householdId),
        eq(notifications.userUid, params.userUid)
      )
    )
    .orderBy(desc(notifications.id));

  const existingKeys = new Set(existing.map((n) => n.sourceKey));
  const candidates: (typeof notifications.$inferInsert)[] = [];
  const accMap = new Map(params.accounts.map((a) => [a.id, a]));
  const contactMap = new Map(params.contacts.map((c) => [c.id, c]));

  const today = new Date();
  const todayIso = today.toISOString().slice(0, 10);
  const currentMonth = todayIso.slice(0, 7);

  const daysDiff = (targetIso: string) => {
    const t = new Date(`${targetIso}T12:00:00Z`).getTime();
    const nowT = new Date(`${todayIso}T12:00:00Z`).getTime();
    return Math.round((t - nowT) / 86400000);
  };

  // 1. Recurring bills & subscriptions due soon or overdue
  for (const bill of params.bills) {
    if (!bill.isActive) continue;
    if (bill.lastPaidMonth === currentMonth) continue;

    let dueIso = bill.nextDueDate;
    if (!dueIso) {
      const clampedDay = Math.min(28, Math.max(1, bill.dueDay));
      dueIso = `${currentMonth}-${String(clampedDay).padStart(2, '0')}`;
    }
    const diff = daysDiff(dueIso);
    const windowDays = Math.max(1, bill.reminderDaysBefore || 3);
    if (diff <= windowDays && diff >= -30) {
      const sourceKey = `${bill.kind}:${bill.id}:${dueIso}`;
      if (!existingKeys.has(sourceKey)) {
        existingKeys.add(sourceKey);
        const isSub = bill.kind === 'subscription';
        candidates.push({
          householdId: params.householdId,
          userUid: params.userUid,
          type: isSub ? 'subscription_renewal' : 'bill_due',
          severity: diff < 0 ? 'urgent' : diff <= 1 ? 'warning' : 'info',
          title: `${isSub ? 'Subscription' : 'Bill'} ${diff < 0 ? 'overdue' : 'due soon'}: ${bill.title}`,
          message: `${params.currency} ${bill.amount} due on ${dueIso}${bill.autopay ? ' (Autopay)' : ''}.`,
          actionSection: 'calendar',
          sourceKey,
        });
      }
    }
  }

  // 2. Debts & installments due soon, due today, or overdue (enhanced especially for people I owe)
  for (const debt of params.debts) {
    if (debt.status === 'settled' || parseMoney(debt.remainingAmount) <= 0.01) continue;

    const contactName = contactMap.get(debt.contactId)?.name?.trim() || '';
    const isPayable = debt.direction === 'owed_by_me';
    const dirTag = isPayable ? 'pay' : 'recv';
    // People you owe get an earlier 14-day heads-up plus staged escalations (soon, today, overdue)
    const maxWindowDays = isPayable ? 14 : 7;

    const resolveStage = (diff: number): 'overdue' | 'today' | 'soon' | 'upcoming' | null => {
      if (diff < -60 || diff > maxWindowDays) return null;
      if (diff < 0) return 'overdue';
      if (diff === 0) return 'today';
      if (diff <= 3) return 'soon';
      return 'upcoming';
    };

    const debtInsts = params.installments.filter(
      (i) => i.debtId === debt.id && i.status !== 'paid'
    );
    if (debtInsts.length > 0) {
      for (const inst of debtInsts) {
        const diff = daysDiff(inst.dueDate);
        const stage = resolveStage(diff);
        if (!stage) continue;

        const legacyKey = `inst:${debt.id}:${inst.id}:${inst.dueDate}`;
        const sourceKey = `inst:${debt.id}:${inst.id}:${inst.dueDate}:${dirTag}:${stage}`;
        if (!existingKeys.has(sourceKey) && !(stage === 'soon' && existingKeys.has(legacyKey))) {
          existingKeys.add(sourceKey);
          const left = Math.max(0, parseMoney(inst.amountDue) - parseMoney(inst.amountPaid));
          const whoSuffix = contactName ? (isPayable ? ` to ${contactName}` : ` from ${contactName}`) : '';
          const stageWord =
            stage === 'overdue'
              ? 'overdue'
              : stage === 'today'
                ? 'due today'
                : stage === 'soon'
                  ? 'due soon'
                  : 'upcoming';

          candidates.push({
            householdId: params.householdId,
            userUid: params.userUid,
            type: stage === 'overdue' ? 'debt_overdue' : 'installment_due',
            severity: stage === 'overdue' || stage === 'today' ? 'urgent' : stage === 'soon' ? 'warning' : 'info',
            title: `${
              isPayable ? 'Repayment' : 'Receivable'
            }${whoSuffix} installment #${inst.installmentNumber} ${stageWord}`,
            message: `${debt.title}${contactName ? ` (${contactName})` : ''}: ${debt.currency} ${left.toFixed(2)} due ${inst.dueDate}.`,
            actionSection: 'debts',
            sourceKey,
          });
        }
      }
    } else {
      const diff = daysDiff(debt.dueDate);
      const stage = resolveStage(diff);
      if (stage) {
        const legacyKey = `debt:${debt.id}:${debt.dueDate}`;
        const sourceKey = `debt:${debt.id}:${debt.dueDate}:${dirTag}:${stage}`;
        if (!existingKeys.has(sourceKey) && !(stage === 'soon' && existingKeys.has(legacyKey))) {
          existingKeys.add(sourceKey);
          const whoSuffix = contactName ? (isPayable ? ` to ${contactName}` : ` from ${contactName}`) : '';
          const stageWord =
            stage === 'overdue'
              ? 'overdue'
              : stage === 'today'
                ? 'due today'
                : stage === 'soon'
                  ? 'due soon'
                  : 'upcoming';

          candidates.push({
            householdId: params.householdId,
            userUid: params.userUid,
            type: stage === 'overdue' ? 'debt_overdue' : 'debt_due',
            severity: stage === 'overdue' || stage === 'today' ? 'urgent' : stage === 'soon' ? 'warning' : 'info',
            title: `${
              isPayable ? 'Owed payment' : 'Receivable'
            }${whoSuffix} ${stageWord}: ${debt.title}`,
            message: `Remaining balance ${debt.currency} ${debt.remainingAmount}${contactName ? ` (${contactName})` : ''} due ${debt.dueDate}.`,
            actionSection: 'debts',
            sourceKey,
          });
        }
      }
    }
  }

  // 3. Active custom reminders triggered on or before today
  for (const rem of params.reminders) {
    if (rem.status !== 'active') continue;
    if (rem.reminderDate <= todayIso) {
      const sourceKey = `rem:${rem.id}:${rem.reminderDate}`;
      if (!existingKeys.has(sourceKey)) {
        existingKeys.add(sourceKey);
        candidates.push({
          householdId: params.householdId,
          userUid: params.userUid,
          type: 'reminder',
          severity: rem.dueDate < todayIso ? 'urgent' : 'info',
          title: `Reminder: ${rem.title}`,
          message: `Due ${rem.dueDate}${rem.amount ? ` · ${params.currency} ${rem.amount}` : ''}.`,
          actionSection: 'calendar',
          sourceKey,
        });
      }
    }
  }

  // 4. Pending transactions due soon, today, or past expected date (prompt user to mark received/paid)
  for (const tx of params.transactions) {
    if (tx.status !== 'pending') continue;
    if (tx.transferDirection === 'in') continue; // avoid duplicate alert for paired internal transfer
    const diff = daysDiff(tx.date);
    if (diff < -30) continue;

    let stage: 'overdue' | 'today' | 'soon' | null = null;
    if (diff < 0) stage = 'overdue';
    else if (diff === 0) stage = 'today';
    else if (diff <= 3 && (tx.type === 'expense' || tx.type === 'transfer')) stage = 'soon';
    if (!stage) continue;

    const sourceKey = `pendingtx:${tx.id}:${tx.date}:${tx.type}:${stage}`;
    if (!existingKeys.has(sourceKey)) {
      existingKeys.add(sourceKey);
      const txCurr = normalizeCurrencyCode(accMap.get(tx.accountId)?.currency, params.currency);
      const txAmt = parseMoney(tx.amount);
      candidates.push({
        householdId: params.householdId,
        userUid: params.userUid,
        type: 'pending_tx_due',
        severity: stage === 'overdue' || stage === 'today' ? 'warning' : 'info',
        title: `${tx.type === 'income' ? 'Pending income' : 'Pending payment'} ${stage}: ${tx.merchant}`,
        message: `${txCurr} ${txAmt.toFixed(2)} scheduled for ${tx.date}. Mark as cleared once received or paid.`,
        actionSection: 'transactions',
        sourceKey,
      });
    }
  }

  // 5. Reservation shortfalls (reserved exceeds account actual balance)
  for (const acc of params.accounts) {
    if (acc.type === 'credit') continue;
    const reserved = params.reservations
      .filter((r) => r.accountId === acc.id && r.status === 'active')
      .reduce((s, r) => s + parseMoney(r.amount), 0);
    const actual = parseMoney(acc.balance);
    if (reserved > actual + 0.01) {
      const accCurrency = normalizeCurrencyCode(acc.currency, params.currency);
      const sourceKey = `res-shortfall:${acc.id}:${currentMonth}:${reserved.toFixed(0)}`;
      if (!existingKeys.has(sourceKey)) {
        existingKeys.add(sourceKey);
        candidates.push({
          householdId: params.householdId,
          userUid: params.userUid,
          type: 'reservation_shortfall',
          severity: 'urgent',
          title: `Reservation shortfall on ${acc.name}`,
          message: `Reserved ${accCurrency} ${reserved.toFixed(2)} exceeds actual balance ${accCurrency} ${actual.toFixed(2)}.`,
          actionSection: 'reservations',
          sourceKey,
        });
      }
    }
  }

  // 6. Budget threshold alerts (only count cleared transactions)
  const catSpend = new Map<number, number>();
  for (const tx of params.transactions) {
    if (tx.status === 'pending') continue;
    if (tx.type === 'expense' && tx.date.startsWith(currentMonth) && tx.categoryId) {
      const srcCurr = accMap.get(tx.accountId)?.currency || params.currency;
      const converted = convertCurrency(parseMoney(tx.amount), srcCurr, params.currency);
      catSpend.set(tx.categoryId, (catSpend.get(tx.categoryId) ?? 0) + converted);
    }
  }
  for (const cat of params.categories) {
    if (cat.type !== 'expense') continue;
    const limit = parseMoney(cat.monthlyLimit);
    if (limit <= 0) continue;
    const spent = catSpend.get(cat.id) ?? 0;
    const pct = Math.round((spent / limit) * 100);
    if (pct >= params.budgetAlertThreshold) {
      const bucket = pct >= 100 ? 'over' : 'warn';
      const sourceKey = `budget:${cat.id}:${currentMonth}:${bucket}`;
      if (!existingKeys.has(sourceKey)) {
        existingKeys.add(sourceKey);
        candidates.push({
          householdId: params.householdId,
          userUid: params.userUid,
          type: 'budget_alert',
          severity: pct >= 100 ? 'urgent' : 'warning',
          title: `${cat.name} budget at ${pct}%`,
          message: `Spent ${params.currency} ${spent.toFixed(2)} of ${params.currency} ${limit.toFixed(2)} this month.`,
          actionSection: 'budgets',
          sourceKey,
        });
      }
    }
  }

  if (candidates.length > 0) {
    const inserted = await db
      .insert(notifications)
      .values(candidates.slice(0, 12))
      .returning();
    return [...inserted, ...existing].filter((n) => !n.dismissed);
  }

  return existing.filter((n) => !n.dismissed);
}

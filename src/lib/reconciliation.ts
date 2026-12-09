import { convertCurrency } from './currency.ts';
import type {
  Account,
  Category,
  DailyCheckin,
  Transaction,
  TransactionTemplate,
  UserProfile,
  WeeklyReconciliation,
} from '../types/finance.ts';

export function toNumberSafe(val: string | number | null | undefined): number {
  const n = Number(val ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function getIsoDateOffset(baseIsoDate: string, deltaDays: number): string {
  const [y, m, d] = baseIsoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

export function getRollingWeekWindow(todayIso = new Date().toISOString().slice(0, 10)) {
  return {
    weekStart: getIsoDateOffset(todayIso, -6),
    weekEnd: todayIso,
  };
}

export function isSummarizedTransaction(tx: Pick<Transaction, 'isSummarized' | 'source'>): boolean {
  return Boolean(tx.isSummarized) || tx.source === 'summarized_expense';
}

export function computeSummaryOffset(
  remainingSummaryAmount: number,
  detailedExpenseAmount: number
): {
  absorbed: number;
  nextSummaryRemaining: number;
  netAdditionalOutflow: number;
} {
  const safeRemaining = Math.max(0, remainingSummaryAmount);
  const safeDetail = Math.max(0, detailedExpenseAmount);
  const absorbed = Math.min(safeRemaining, safeDetail);
  const nextSummaryRemaining = Math.max(0, Number((safeRemaining - absorbed).toFixed(2)));
  const netAdditionalOutflow = Math.max(0, Number((safeDetail - absorbed).toFixed(2)));
  return {
    absorbed: Number(absorbed.toFixed(2)),
    nextSummaryRemaining,
    netAdditionalOutflow,
  };
}

export function findMatchingSummarizedExpenses(
  allTransactions: Transaction[],
  accountId: number,
  txDate: string,
  txType: string,
  txStatus: string
): Transaction[] {
  if (txType !== 'expense' || txStatus === 'pending') return [];
  return allTransactions.filter((tx) => {
    if (!isSummarizedTransaction(tx)) return false;
    if (tx.accountId !== accountId || tx.status === 'pending' || tx.type !== 'expense') {
      return false;
    }
    if (toNumberSafe(tx.amount) <= 0.009) return false;
    const start = tx.summaryStartDate || getIsoDateOffset(tx.date, -6);
    const end = tx.summaryEndDate || tx.date;
    return txDate >= start && txDate <= end;
  });
}

export function computeAccountDifference(recordedBalance: number, actualBalance: number) {
  const diff = Number((actualBalance - recordedBalance).toFixed(2));
  return {
    recordedBalance: Number(recordedBalance.toFixed(2)),
    actualBalance: Number(actualBalance.toFixed(2)),
    difference: diff,
    isMatched: Math.abs(diff) < 0.01,
    direction: diff < -0.01 ? ('missing_outflow' as const) : diff > 0.01 ? ('missing_inflow' as const) : ('matched' as const),
  };
}

export function getWeeklySummaryMetrics(
  transactions: Transaction[],
  accounts: Account[],
  displayCurrency: string,
  todayIso = new Date().toISOString().slice(0, 10)
) {
  const { weekStart, weekEnd } = getRollingWeekWindow(todayIso);
  const accCurrency = new Map(accounts.map((a) => [a.id, a.currency || displayCurrency]));

  let incomeTotal = 0;
  let expenseTotal = 0;
  let summarizedExpenseTotal = 0;
  let detailedExpenseTotal = 0;
  let transactionCount = 0;
  let pendingCount = 0;

  for (const tx of transactions) {
    if (tx.date < weekStart || tx.date > weekEnd) continue;
    const srcCur = accCurrency.get(tx.accountId) || displayCurrency;
    const amt = convertCurrency(toNumberSafe(tx.amount), srcCur, displayCurrency);
    if (tx.status === 'pending') {
      pendingCount += 1;
      continue;
    }
    if (tx.type === 'income') {
      incomeTotal += amt;
      transactionCount += 1;
    } else if (tx.type === 'expense') {
      expenseTotal += amt;
      transactionCount += 1;
      if (isSummarizedTransaction(tx)) {
        summarizedExpenseTotal += amt;
      } else {
        detailedExpenseTotal += amt;
      }
    }
  }

  let latestUpdateIso: string | null = null;
  for (const tx of transactions) {
    if (tx.createdAt && (!latestUpdateIso || tx.createdAt > latestUpdateIso)) {
      latestUpdateIso = tx.createdAt;
    }
  }
  for (const acc of accounts) {
    if (acc.updatedAt && (!latestUpdateIso || acc.updatedAt > latestUpdateIso)) {
      latestUpdateIso = acc.updatedAt;
    }
    if (acc.lastVerifiedAt && (!latestUpdateIso || acc.lastVerifiedAt > latestUpdateIso)) {
      latestUpdateIso = acc.lastVerifiedAt;
    }
  }

  const activeSummarizedCount = transactions.filter(
    (tx) => isSummarizedTransaction(tx) && tx.status === 'cleared' && toNumberSafe(tx.amount) > 0.009
  ).length;

  const sevenDaysAgoIso = getIsoDateOffset(todayIso, -7);
  const unverifiedAccountsCount = accounts.filter((acc) => {
    if (!acc.lastVerifiedAt) return true;
    return acc.lastVerifiedAt.slice(0, 10) < sevenDaysAgoIso;
  }).length;

  return {
    weekStart,
    weekEnd,
    incomeTotal,
    expenseTotal,
    netTotal: incomeTotal - expenseTotal,
    summarizedExpenseTotal,
    detailedExpenseTotal,
    transactionCount,
    pendingCount,
    latestUpdateIso,
    activeSummarizedCount,
    unverifiedAccountsCount,
  };
}

export function getFrequentlyUsedData(
  transactions: Transaction[],
  accounts: Account[],
  categories: Category[],
  templates: TransactionTemplate[]
) {
  const accountCounts = new Map<number, number>();
  const categoryCounts = new Map<number, number>();
  const seenRecentKeys = new Set<string>();
  const recentReusableTxs: Transaction[] = [];

  for (const tpl of templates) {
    if (tpl.accountId) {
      accountCounts.set(tpl.accountId, (accountCounts.get(tpl.accountId) ?? 0) + tpl.usageCount * 2);
    }
    if (tpl.categoryId) {
      categoryCounts.set(tpl.categoryId, (categoryCounts.get(tpl.categoryId) ?? 0) + tpl.usageCount * 2);
    }
  }

  for (let i = 0; i < Math.min(transactions.length, 60); i++) {
    const tx = transactions[i];
    if (tx.source === 'balance_adjustment' || isSummarizedTransaction(tx)) continue;
    accountCounts.set(tx.accountId, (accountCounts.get(tx.accountId) ?? 0) + 1);
    if (tx.categoryId) {
      categoryCounts.set(tx.categoryId, (categoryCounts.get(tx.categoryId) ?? 0) + 1);
    }
    if (tx.type !== 'transfer') {
      const key = `${tx.type}|${tx.merchant.toLowerCase().trim()}|${tx.categoryId ?? 'none'}|${tx.accountId}`;
      if (!seenRecentKeys.has(key) && recentReusableTxs.length < 6) {
        seenRecentKeys.add(key);
        recentReusableTxs.push(tx);
      }
    }
  }

  const frequentAccountIds = [...accounts]
    .sort((a, b) => (accountCounts.get(b.id) ?? 0) - (accountCounts.get(a.id) ?? 0))
    .map((a) => a.id);

  const frequentCategoryIds = [...categories]
    .sort((a, b) => (categoryCounts.get(b.id) ?? 0) - (categoryCounts.get(a.id) ?? 0))
    .map((c) => c.id);

  return {
    topAccountId: frequentAccountIds[0] ?? accounts[0]?.id ?? 0,
    frequentAccountIds,
    frequentCategoryIds,
    recentReusableTxs,
  };
}

export function shouldShowDailyCheckinPrompt(
  profile: UserProfile,
  dailyCheckins: DailyCheckin[],
  todayIso = new Date().toISOString().slice(0, 10)
): boolean {
  if (!profile.dailyCheckinEnabled || !profile.smartRemindersEnabled) return false;
  const existingToday = dailyCheckins.find((c) => c.checkinDate === todayIso);
  if (existingToday && ['recorded', 'no_activity', 'snoozed', 'skipped'].includes(existingToday.status)) {
    return false;
  }
  return true;
}

export function shouldShowWeeklyReviewPrompt(
  profile: UserProfile,
  weeklyReconciliations: WeeklyReconciliation[],
  todayIso = new Date().toISOString().slice(0, 10)
): boolean {
  if (!profile.smartRemindersEnabled || profile.weeklyReviewFrequency === 'off') return false;
  const minGapDays = profile.weeklyReviewFrequency === 'biweekly' ? 13 : 6;
  const cutoffIso = getIsoDateOffset(todayIso, -minGapDays);
  const recentCompletedOrSkipped = weeklyReconciliations.find(
    (w) => w.weekEnd >= cutoffIso
  );
  return !recentCompletedOrSkipped;
}

import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  Clock,
  Handshake,
  Layers,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { translateCategoryName } from '../../i18n';
import { convertCurrency } from '../../lib/currency';
import {
  formatCurrency,
  formatDateShort,
  getMonthKey,
  toNumber,
} from '../../lib/formatters';
import {
  getIsoDateOffset,
  getWeeklySummaryMetrics,
  isSummarizedTransaction,
  shouldShowDailyCheckinPrompt,
  shouldShowWeeklyReviewPrompt,
} from '../../lib/reconciliation';
import { NavSection, WorkspaceData } from '../../types/finance';
import { CashflowChart } from '../charts/CashflowChart';
import {
  EmptyState,
  Panel,
  primaryBtnClassName,
  secondaryBtnClassName,
  StatCard,
} from '../ui/Primitives';

interface DashboardViewProps {
  data: WorkspaceData;
  canCreateAccount?: boolean;
  canCreateTx?: boolean;
  onNavigate: (section: NavSection) => void;
  onReviewPending?: () => void;
  onOpenAddAccount: () => void;
  onOpenAddTransaction: (type?: 'expense' | 'income' | 'transfer') => void;
  onOpenBatchAdd: (date?: string) => void;
  onDailyCheckin: (status: 'no_activity' | 'snoozed') => Promise<void>;
  onToggleBillPaid: (billId: number, monthKey: string) => Promise<void>;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  data,
  canCreateAccount = true,
  canCreateTx = true,
  onNavigate,
  onReviewPending,
  onOpenAddAccount,
  onOpenAddTransaction,
  onOpenBatchAdd,
  onDailyCheckin,
  onToggleBillPaid,
}) => {
  const { dict, tr, formatLocale } = useLanguage();
  const currency = data.profile.currency || data.household.baseCurrency || 'RWF';
  const locale = formatLocale(data.profile.locale);
  const currentMonth = getMonthKey();
  const todayIso = new Date().toISOString().slice(0, 10);
  const [checkinBusy, setCheckinBusy] = useState<'no_activity' | 'snoozed' | null>(null);

  const accountMap = useMemo(
    () => new Map(data.accounts.map((a) => [a.id, a])),
    [data.accounts]
  );

  const metrics = useMemo(() => {
    let assets = 0;
    let liabilities = 0;
    for (const acc of data.accounts) {
      const bal = convertCurrency(
        toNumber(acc.balance),
        acc.currency || currency,
        currency
      );
      if (acc.type === 'credit') {
        liabilities += bal;
      } else {
        assets += bal;
      }
    }

    const activeReserved = data.reservations
      .filter((r) => r.status === 'active')
      .reduce(
        (sum, r) =>
          sum +
          convertCurrency(
            toNumber(r.amount),
            accountMap.get(r.accountId)?.currency || currency,
            currency
          ),
        0
      );
    const availableLiquidFunds = assets - activeReserved;

    const owedToMe = data.debts
      .filter((d) => d.direction === 'owed_to_me' && d.status !== 'settled')
      .reduce(
        (sum, d) =>
          sum + convertCurrency(toNumber(d.remainingAmount), d.currency || currency, currency),
        0
      );
    const owedByMe = data.debts
      .filter((d) => d.direction === 'owed_by_me' && d.status !== 'settled')
      .reduce(
        (sum, d) =>
          sum + convertCurrency(toNumber(d.remainingAmount), d.currency || currency, currency),
        0
      );

    let monthlyIncome = 0;
    let monthlyExpenses = 0;
    let pendingInflows = 0;
    let pendingOutflows = 0;
    let pendingCount = 0;
    const categorySpend = new Map<number, number>();

    for (const tx of data.transactions) {
      const amt = convertCurrency(
        toNumber(tx.amount),
        accountMap.get(tx.accountId)?.currency || currency,
        currency
      );
      if (tx.status === 'pending') {
        if (tx.transferDirection !== 'in') {
          pendingCount += 1;
          if (tx.type === 'income') pendingInflows += amt;
          else if (tx.type === 'expense') pendingOutflows += amt;
        }
        continue;
      }
      if (!tx.date.startsWith(currentMonth)) continue;
      if (tx.type === 'income') {
        monthlyIncome += amt;
      } else if (tx.type === 'expense') {
        monthlyExpenses += amt;
        if (tx.categoryId) {
          categorySpend.set(
            tx.categoryId,
            (categorySpend.get(tx.categoryId) ?? 0) + amt
          );
        }
      }
    }

    const totalGoalSaved = data.goals.reduce(
      (sum, g) => sum + toNumber(g.currentAmount),
      0
    );
    const totalGoalTarget = data.goals.reduce(
      (sum, g) => sum + toNumber(g.targetAmount),
      0
    );

    const netCashflow = monthlyIncome - monthlyExpenses;
    const savingsRate =
      monthlyIncome > 0
        ? Math.round(((monthlyIncome - monthlyExpenses) / monthlyIncome) * 100)
        : 0;

    return {
      netWorth: assets - liabilities,
      assets,
      liabilities,
      activeReserved,
      availableLiquidFunds,
      owedToMe,
      owedByMe,
      monthlyIncome,
      monthlyExpenses,
      pendingInflows,
      pendingOutflows,
      pendingCount,
      netCashflow,
      savingsRate,
      categorySpend,
      totalGoalSaved,
      totalGoalTarget,
    };
  }, [
    data.accounts,
    data.reservations,
    data.debts,
    data.transactions,
    data.goals,
    accountMap,
    currency,
    currentMonth,
  ]);

  const expenseBudgets = useMemo(() => {
    return data.categories
      .filter((c) => c.type === 'expense' && toNumber(c.monthlyLimit) > 0)
      .map((c) => {
        const spent = metrics.categorySpend.get(c.id) ?? 0;
        const limit = toNumber(c.monthlyLimit);
        const pct = limit > 0 ? Math.min(100, Math.round((spent / limit) * 100)) : 0;
        const rawPct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
        return { category: c, spent, limit, pct, rawPct };
      })
      .sort((a, b) => b.rawPct - a.rawPct)
      .slice(0, 5);
  }, [data.categories, metrics.categorySpend]);

  const categoryMap = useMemo(
    () => new Map(data.categories.map((c) => [c.id, c])),
    [data.categories]
  );

  const weeklyMetrics = useMemo(
    () => getWeeklySummaryMetrics(data.transactions, data.accounts, currency, todayIso),
    [data.transactions, data.accounts, currency, todayIso]
  );

  const showDailyCheckin = useMemo(
    () => canCreateTx && shouldShowDailyCheckinPrompt(data.profile, data.dailyCheckins, todayIso),
    [canCreateTx, data.profile, data.dailyCheckins, todayIso]
  );

  const showWeeklyReview = useMemo(
    () => shouldShowWeeklyReviewPrompt(data.profile, data.weeklyReconciliations, todayIso),
    [data.profile, data.weeklyReconciliations, todayIso]
  );

  const upcomingCommitments = useMemo(() => {
    const horizonIso = getIsoDateOffset(todayIso, 14);
    const items: Array<{
      id: string;
      title: string;
      dueDate: string;
      amount: number;
      currencyCode: string;
      section: NavSection;
    }> = [];

    for (const bill of data.bills) {
      if (!bill.isActive || bill.lastPaidMonth === currentMonth) continue;
      if (bill.nextDueDate && bill.nextDueDate <= horizonIso) {
        items.push({
          id: `bill-${bill.id}`,
          title: bill.title,
          dueDate: bill.nextDueDate,
          amount: toNumber(bill.amount),
          currencyCode: currency,
          section: 'calendar',
        });
      }
    }

    for (const debt of data.debts) {
      if (debt.direction !== 'owed_by_me' || debt.status === 'settled') continue;
      if (debt.dueDate && debt.dueDate <= horizonIso) {
        items.push({
          id: `debt-${debt.id}`,
          title: debt.title,
          dueDate: debt.dueDate,
          amount: toNumber(debt.remainingAmount),
          currencyCode: debt.currency || currency,
          section: 'debts',
        });
      }
    }

    for (const rem of data.reminders) {
      if (rem.status !== 'active' && rem.status !== 'snoozed') continue;
      if (rem.dueDate && rem.dueDate <= horizonIso) {
        items.push({
          id: `rem-${rem.id}`,
          title: rem.title,
          dueDate: rem.dueDate,
          amount: toNumber(rem.amount),
          currencyCode: currency,
          section: rem.linkedDebtId
            ? 'debts'
            : rem.linkedReservationId
              ? 'reservations'
              : 'calendar',
        });
      }
    }

    for (const tx of data.transactions) {
      if (tx.status !== 'pending' || tx.type !== 'expense') continue;
      if (tx.date <= horizonIso) {
        items.push({
          id: `tx-${tx.id}`,
          title: tx.merchant,
          dueDate: tx.date,
          amount: toNumber(tx.amount),
          currencyCode: accountMap.get(tx.accountId)?.currency || currency,
          section: 'transactions',
        });
      }
    }

    return items.sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 6);
  }, [data.bills, data.debts, data.reminders, data.transactions, accountMap, currency, currentMonth, todayIso]);

  const formattedLastUpdate = useMemo(() => {
    if (!weeklyMetrics.latestUpdateIso) return dict.smartManual.neverUpdated;
    const datePart = weeklyMetrics.latestUpdateIso.slice(0, 10);
    return formatDateShort(datePart, locale);
  }, [weeklyMetrics.latestUpdateIso, dict.smartManual.neverUpdated, locale]);

  const handleDailyCheckinAction = async (status: 'no_activity' | 'snoozed') => {
    setCheckinBusy(status);
    try {
      await onDailyCheckin(status);
    } catch {
      // Surfacing via top workspace error banner
    } finally {
      setCheckinBusy(null);
    }
  };

  const alertThreshold = data.profile.budgetAlertThreshold || 85;
  const activeReservationsCount = data.reservations.filter((r) => r.status === 'active').length;
  const openRemindersCount = data.reminders.filter(
    (r) => r.status === 'active' || r.status === 'snoozed'
  ).length;
  const unreadNotifsCount = data.notifications.filter((n) => !n.isRead && !n.dismissed).length;
  const showGettingStarted = data.accounts.length === 0 || data.transactions.length === 0;
  const step1Done = data.accounts.length > 0;
  const step2Done = data.transactions.length > 0;
  const step3Done = expenseBudgets.length > 0 || activeReservationsCount > 0 || data.goals.length > 0;

  const gettingStartedCard = showGettingStarted ? (
    <Panel className="p-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {dict.dashboard.gettingStartedTitle}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {dict.dashboard.gettingStartedSub}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => (canCreateAccount ? onOpenAddAccount() : onNavigate('accounts'))}
          className={`flex items-start gap-3 p-3.5 rounded-lg border text-left transition-colors cursor-pointer ${
            step1Done
              ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20'
              : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
          }`}
        >
          {step1Done ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <Circle className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
          )}
          <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
            {dict.dashboard.stepAddAccount}
          </span>
        </button>

        <button
          type="button"
          onClick={() =>
            step1Done && canCreateTx
              ? onOpenAddTransaction('expense')
              : step1Done
                ? onNavigate('transactions')
                : onOpenAddAccount()
          }
          className={`flex items-start gap-3 p-3.5 rounded-lg border text-left transition-colors cursor-pointer ${
            step2Done
              ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20'
              : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
          }`}
        >
          {step2Done ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <Circle className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
          )}
          <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
            {dict.dashboard.stepLogTx}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate(expenseBudgets.length === 0 ? 'budgets' : 'reservations')}
          className={`flex items-start gap-3 p-3.5 rounded-lg border text-left transition-colors cursor-pointer ${
            step3Done
              ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20'
              : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
          }`}
        >
          {step3Done ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <Circle className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
          )}
          <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
            {dict.dashboard.stepSetBudgetOrReserve}
          </span>
        </button>
      </div>
    </Panel>
  ) : null;

  if (data.accounts.length === 0) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            label={dict.dashboard.availableFunds}
            value={formatCurrency(0, currency, locale)}
            detail={dict.dashboard.actualMinusReservations}
          />
          <StatCard
            label={dict.dashboard.totalBalancesLabel}
            value={formatCurrency(0, currency, locale)}
            detail={dict.dashboard.addAccountDetail}
          />
          <StatCard
            label={dict.dashboard.totalIncome}
            value={formatCurrency(0, currency, locale)}
            detail={dict.dashboard.currentMonthInflow}
          />
          <StatCard
            label={dict.dashboard.totalExpenses}
            value={formatCurrency(0, currency, locale)}
            detail={dict.dashboard.currentMonthOutflow}
          />
        </div>

        {gettingStartedCard}

        <EmptyState
          title={dict.dashboard.welcomeTitle}
          description={dict.dashboard.welcomeDesc}
          actionLabel={canCreateAccount ? dict.dashboard.addFirstAccountBtn : undefined}
          onAction={canCreateAccount ? onOpenAddAccount : undefined}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Quick Actions Strip */}
      <Panel className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            {dict.dashboard.quickActionsLabel}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {dict.smartManual.lastUpdatedLabel}:{' '}
            <span className="font-medium text-slate-700 dark:text-slate-200">
              {formattedLastUpdate}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canCreateTx && (
            <>
              <button
                type="button"
                onClick={() => onOpenAddTransaction('expense')}
                className={`${primaryBtnClassName} min-h-[40px] whitespace-nowrap`}
              >
                <ArrowUpRight className="w-3.5 h-3.5" />
                {dict.smartManual.quickAddExpense}
              </button>
              <button
                type="button"
                onClick={() => onOpenAddTransaction('income')}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                <ArrowDownLeft className="w-3.5 h-3.5" />
                {dict.smartManual.quickAddIncome}
              </button>
              <button
                type="button"
                onClick={() => onOpenAddTransaction()}
                className={`${secondaryBtnClassName} min-h-[40px] whitespace-nowrap`}
              >
                <Plus className="w-3.5 h-3.5" />
                {dict.smartManual.quickAddTransaction}
              </button>
              <button
                type="button"
                onClick={() => onOpenBatchAdd(todayIso)}
                className={`${secondaryBtnClassName} min-h-[40px] whitespace-nowrap`}
              >
                <Layers className="w-3.5 h-3.5" />
                {dict.smartManual.openBatchBtn}
              </button>
              <button
                type="button"
                onClick={() => onOpenAddTransaction('transfer')}
                className={`${secondaryBtnClassName} min-h-[40px] whitespace-nowrap`}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                {dict.dashboard.quickTransfer}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => onNavigate('reconciliation')}
            className={`${secondaryBtnClassName} min-h-[40px] whitespace-nowrap`}
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            {dict.smartManual.weeklyNavShort}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('debts')}
            className={`${secondaryBtnClassName} min-h-[40px] whitespace-nowrap`}
          >
            <Handshake className="w-3.5 h-3.5" />
            {dict.dashboard.quickDebts}
          </button>
          {canCreateAccount && (
            <button
              type="button"
              onClick={onOpenAddAccount}
              className={`${secondaryBtnClassName} min-h-[40px] whitespace-nowrap`}
            >
              <Plus className="w-3.5 h-3.5" />
              {dict.accounts.addAccount}
            </button>
          )}
        </div>
      </Panel>

      {/* Optional Daily Check-In & Gentle Weekly Review Prompts */}
      {(showDailyCheckin || showWeeklyReview) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {showDailyCheckin && (
            <Panel className="p-4 flex flex-col justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  {dict.smartManual.dailyCheckinTitle}
                </div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                  {dict.smartManual.dailyCheckinQuestion}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenBatchAdd(todayIso)}
                  disabled={checkinBusy !== null}
                  className={`${primaryBtnClassName} min-h-[38px] text-xs`}
                >
                  {dict.smartManual.dailyYesBtn}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDailyCheckinAction('no_activity')}
                  disabled={checkinBusy !== null}
                  className={`${secondaryBtnClassName} min-h-[38px] text-xs`}
                >
                  {dict.smartManual.dailyNoBtn}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDailyCheckinAction('snoozed')}
                  disabled={checkinBusy !== null}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  {dict.smartManual.dailyLaterBtn}
                </button>
              </div>
            </Panel>
          )}

          {showWeeklyReview && (
            <Panel className="p-4 flex flex-col justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-sky-700 dark:text-sky-400">
                  {dict.smartManual.weeklyBannerTitle}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                  {dict.smartManual.weeklyBannerDesc}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('reconciliation')}
                  className={`${primaryBtnClassName} min-h-[38px] text-xs`}
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  {dict.smartManual.startWeeklyBtn}
                </button>
              </div>
            </Panel>
          )}
        </div>
      )}

      {/* Primary KPI Row: Available First, Total Account Balances, Monthly Income, Monthly Expenses */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label={dict.dashboard.availableFunds}
          value={formatCurrency(metrics.availableLiquidFunds, currency, locale)}
          detail={tr(dict.dashboard.actualReservedDetail, {
            actual: formatCurrency(metrics.assets, currency, locale),
            reserved: formatCurrency(metrics.activeReserved, currency, locale),
          })}
          tone={metrics.availableLiquidFunds >= 0 ? 'emerald' : 'amber'}
        />
        <StatCard
          label={dict.dashboard.totalBalancesLabel}
          value={formatCurrency(metrics.assets, currency, locale)}
          detail={tr(dict.dashboard.netBalanceDetail, {
            net: formatCurrency(metrics.netWorth, currency, locale),
            debt: formatCurrency(metrics.liabilities, currency, locale),
          })}
          tone={metrics.netWorth >= 0 ? 'neutral' : 'crimson'}
        />
        <StatCard
          label={dict.dashboard.totalIncome}
          value={formatCurrency(metrics.monthlyIncome, currency, locale)}
          detail={tr(dict.dashboard.inflowsMonth, { month: currentMonth })}
          tone="emerald"
        />
        <StatCard
          label={dict.dashboard.totalExpenses}
          value={formatCurrency(metrics.monthlyExpenses, currency, locale)}
          detail={tr(dict.dashboard.netSavedDetail, {
            net: `${metrics.netCashflow >= 0 ? '+' : ''}${formatCurrency(metrics.netCashflow, currency, locale)}`,
            rate: metrics.savingsRate,
          })}
          tone={metrics.netCashflow >= 0 ? 'neutral' : 'amber'}
        />
      </div>

      {metrics.pendingCount > 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/25 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="flex items-start sm:items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
            <div>
              <span className="font-semibold">
                {tr(dict.dashboard.pendingSummaryTitle, { count: metrics.pendingCount })}
              </span>{' '}
              <span className="text-amber-800 dark:text-amber-300">
                {dict.dashboard.pendingExcludedDetail}
                {metrics.pendingInflows > 0
                  ? ` · +${formatCurrency(metrics.pendingInflows, currency, locale)} ${dict.dashboard.pendingInShort}`
                  : ''}
                {metrics.pendingOutflows > 0
                  ? ` · -${formatCurrency(metrics.pendingOutflows, currency, locale)} ${dict.dashboard.pendingOutShort}`
                  : ''}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => (onReviewPending ? onReviewPending() : onNavigate('transactions'))}
            className="text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline shrink-0 text-left sm:text-right cursor-pointer"
          >
            {dict.dashboard.reviewPendingBtn}
          </button>
        </div>
      )}

      {(weeklyMetrics.activeSummarizedCount > 0 || weeklyMetrics.unverifiedAccountsCount > 0) && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
          <div className="flex items-start sm:items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5 sm:mt-0" />
            <span>{dict.smartManual.manualEstimateNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('reconciliation')}
            className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline shrink-0 text-left sm:text-right cursor-pointer"
          >
            {dict.smartManual.startWeeklyBtn}
          </button>
        </div>
      )}

      {gettingStartedCard}

      {/* Weekly Summary + Upcoming Financial Commitments */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Panel className="lg:col-span-6 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {dict.smartManual.weeklySummaryTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {tr(dict.smartManual.last7DaysWindow, {
                  start: formatDateShort(weeklyMetrics.weekStart, locale),
                  end: formatDateShort(weeklyMetrics.weekEnd, locale),
                })}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reconciliation')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {dict.smartManual.weeklyNavShort}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-1">
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {dict.smartManual.weeklyIncomeTotal}
              </div>
              <div className="text-sm sm:text-base font-semibold font-mono-num text-emerald-700 dark:text-emerald-400 mt-0.5 truncate">
                +{formatCurrency(weeklyMetrics.incomeTotal, currency, locale)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {dict.smartManual.weeklyExpenseTotal}
              </div>
              <div className="text-sm sm:text-base font-semibold font-mono-num text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                -{formatCurrency(weeklyMetrics.expenseTotal, currency, locale)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {dict.smartManual.weeklyNetTotal}
              </div>
              <div
                className={`text-sm sm:text-base font-semibold font-mono-num mt-0.5 truncate ${
                  weeklyMetrics.netTotal >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {weeklyMetrics.netTotal >= 0 ? '+' : ''}
                {formatCurrency(weeklyMetrics.netTotal, currency, locale)}
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            {tr(dict.smartManual.detailedVsSummarized, {
              detailed: formatCurrency(weeklyMetrics.detailedExpenseTotal, currency, locale),
              summarized: formatCurrency(weeklyMetrics.summarizedExpenseTotal, currency, locale),
            })}
          </div>
        </Panel>

        <Panel className="lg:col-span-6 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {dict.smartManual.upcomingCommitmentsTitle}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {dict.dashboard.calendarBtn}
            </button>
          </div>

          {upcomingCommitments.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
              {dict.smartManual.noUpcomingCommitments}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {upcomingCommitments.map((item) => {
                const daysDiff = Math.round(
                  (new Date(`${item.dueDate}T00:00:00Z`).getTime() -
                    new Date(`${todayIso}T00:00:00Z`).getTime()) /
                    86400000
                );
                const whenLabel =
                  daysDiff < 0
                    ? dict.smartManual.overdueShort
                    : daysDiff === 0
                      ? dict.smartManual.dueTodayShort
                      : tr(dict.smartManual.dueInDays, { days: daysDiff });
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.section)}
                    className="w-full py-2 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded px-1 -mx-1 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.title}
                      </div>
                      <div
                        className={`text-[11px] ${
                          daysDiff < 0
                            ? 'text-rose-600 dark:text-rose-400 font-medium'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {formatDateShort(item.dueDate, locale)} · {whenLabel}
                      </div>
                    </div>
                    {item.amount > 0 && (
                      <span className="text-xs font-semibold font-mono-num text-slate-900 dark:text-slate-100 shrink-0">
                        {formatCurrency(item.amount, item.currencyCode, locale)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </Panel>
      </div>

      {/* Quick Operations Summary: Reservations, Debts, Savings Goals & Calendar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Panel className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {dict.dashboard.moneyReservationsCard}
            </div>
            <div className="text-base font-semibold tabular-nums font-mono-num text-slate-900 dark:text-slate-100 mt-0.5 truncate">
              {tr(dict.dashboard.earmarkedAmount, {
                amount: formatCurrency(metrics.activeReserved, currency, locale),
              })}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {tr(dict.dashboard.activeReducesAvailable, {
                count: activeReservationsCount,
              })}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('reservations')}
            className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline shrink-0 cursor-pointer"
          >
            {dict.dashboard.manageBtn}
          </button>
        </Panel>

        <Panel className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {dict.dashboard.personalDebtsCard}
            </div>
            <div className="text-base font-semibold tabular-nums font-mono-num text-slate-900 dark:text-slate-100 mt-0.5 truncate">
              +{formatCurrency(metrics.owedToMe, currency, locale)} / -
              {formatCurrency(metrics.owedByMe, currency, locale)}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {dict.dashboard.owedToYouVsByYou}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('debts')}
            className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline shrink-0 cursor-pointer"
          >
            {dict.dashboard.openBtn}
          </button>
        </Panel>

        <Panel className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {dict.dashboard.savingsSummaryLabel}
            </div>
            <div className="text-base font-semibold tabular-nums font-mono-num text-slate-900 dark:text-slate-100 mt-0.5 truncate">
              {formatCurrency(metrics.totalGoalSaved, currency, locale)}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {tr(dict.dashboard.goalsFundedDetail, {
                count: data.goals.length,
                target: formatCurrency(metrics.totalGoalTarget, currency, locale),
              })}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('goals')}
            className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline shrink-0 cursor-pointer"
          >
            {dict.dashboard.viewBtn}
          </button>
        </Panel>

        <Panel className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {dict.dashboard.calendarRemindersCard}
            </div>
            <div className="text-base font-semibold tabular-nums font-mono-num text-slate-900 dark:text-slate-100 mt-0.5 truncate">
              {tr(dict.dashboard.recurringAndReminders, {
                bills: data.bills.filter((b) => b.isActive).length,
                reminders: openRemindersCount,
              })}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {unreadNotifsCount > 0
                ? tr(dict.dashboard.unreadNotifications, { count: unreadNotifsCount })
                : dict.dashboard.allAlertsReviewed}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('calendar')}
            className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline shrink-0 cursor-pointer"
          >
            {dict.dashboard.viewBtn}
          </button>
        </Panel>
      </div>

      {/* Primary Charts & Budgets */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Panel className="lg:col-span-7 p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {dict.dashboard.cashflowOverviewTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {dict.dashboard.cashflowOverviewSub}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('transactions')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {dict.dashboard.viewLedgerBtn}
            </button>
          </div>
          <CashflowChart
            transactions={data.transactions}
            accounts={data.accounts}
            currency={currency}
            locale={locale}
          />
        </Panel>

        <Panel className="lg:col-span-5 p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {dict.dashboard.monthlyBudgetWatch}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {tr(dict.dashboard.topCategoriesForMonth, { month: currentMonth })}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('budgets')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {dict.dashboard.editBudgetsBtn}
            </button>
          </div>

          {expenseBudgets.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-8 text-center">
              {dict.dashboard.budgetEmptyPrompt}
            </p>
          ) : (
            <div className="space-y-4">
              {expenseBudgets.map(({ category, spent, limit, pct, rawPct }) => {
                const over = rawPct > 100;
                const warn = !over && rawPct >= alertThreshold;
                const barColor = over
                  ? 'bg-rose-600 dark:bg-rose-500'
                  : warn
                    ? 'bg-amber-500'
                    : 'bg-emerald-600 dark:bg-emerald-500';
                const statusLabel = over
                  ? dict.dashboard.overBudget
                  : warn
                    ? dict.dashboard.nearLimit
                    : dict.dashboard.onTrack;

                return (
                  <div key={category.id}>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {translateCategoryName(category.name, dict)}
                      </span>
                      <span className="tabular-nums font-mono-num text-slate-600 dark:text-slate-400 shrink-0 ml-2">
                        {formatCurrency(spent, currency, locale)} /{' '}
                        {formatCurrency(limit, currency, locale)}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${barColor}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{statusLabel}</span>
                      <span className="tabular-nums">{rawPct}%</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      </div>

      {/* Bottom Row: Recent Transactions + Bills & Goals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Panel className="lg:col-span-7 p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {dict.dashboard.recentTxTitle}
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('transactions')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {dict.dashboard.seeAllBtn}
            </button>
          </div>

          {data.transactions.length === 0 ? (
            <EmptyState
              title={dict.dashboard.noTxYet}
              description={dict.dashboard.noTxDesc}
              actionLabel={canCreateTx ? dict.dashboard.logTxBtn : undefined}
              onAction={canCreateTx ? () => onOpenAddTransaction('expense') : undefined}
            />
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.transactions.slice(0, 6).map((tx) => {
                const cat = tx.categoryId ? categoryMap.get(tx.categoryId) : null;
                const acc = accountMap.get(tx.accountId);
                const txCurrency = acc?.currency || currency;
                const isIncome = tx.type === 'income';
                const isTransfer = tx.type === 'transfer';
                const isPending = tx.status === 'pending';
                return (
                  <div
                    key={tx.id}
                    className="py-3 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {tx.merchant}
                        </span>
                        {isPending && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70 shrink-0">
                            {dict.common.pending}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {formatDateShort(tx.date, locale)}
                        {' · '}
                        {cat
                          ? translateCategoryName(cat.name, dict)
                          : isTransfer
                            ? dict.transactions.transfer
                            : dict.common.uncategorized}
                        {acc ? ` · ${acc.name}` : ''}
                        {isSummarizedTransaction(tx) ? ` · ${dict.smartManual.summarizedTag}` : ''}
                      </div>
                    </div>
                    <div
                      className={`text-sm font-semibold tabular-nums font-mono-num shrink-0 ${
                        isPending
                          ? 'text-amber-700 dark:text-amber-300'
                          : isIncome
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : isTransfer
                              ? 'text-sky-700 dark:text-sky-400'
                              : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {isIncome ? '+' : isTransfer ? '⇄ ' : '-'}
                      {formatCurrency(tx.amount, txCurrency, locale)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        <div className="lg:col-span-5 space-y-6">
          <Panel className="p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {tr(dict.dashboard.recurringBillsMonth, { month: currentMonth })}
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('calendar')}
                className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                {dict.dashboard.calendarBtn}
              </button>
            </div>
            {data.bills.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                {dict.dashboard.noBillsPrompt}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.bills.slice(0, 4).map((bill) => {
                  const paid = bill.lastPaidMonth === currentMonth;
                  return (
                    <div
                      key={bill.id}
                      className="py-2.5 flex items-center justify-between gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => void onToggleBillPaid(bill.id, currentMonth).catch(() => {})}
                        className="flex items-center gap-2.5 text-left min-w-0 cursor-pointer group"
                      >
                        {paid ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        ) : (
                          <Circle className="w-4 h-4 text-slate-400 group-hover:text-emerald-600 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div
                            className={`text-sm font-medium truncate ${
                              paid
                                ? 'line-through text-slate-400 dark:text-slate-500'
                                : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {bill.title}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {tr(dict.dashboard.dueDay, { day: bill.dueDay })}
                            {bill.autopay ? dict.dashboard.autopayDot : ''}
                            {paid ? dict.dashboard.paidDot : ''}
                          </div>
                        </div>
                      </button>
                      <span className="text-sm font-medium tabular-nums font-mono-num shrink-0">
                        {formatCurrency(bill.amount, currency, locale)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>

          <Panel className="p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {dict.dashboard.savingsGoalsTitle}
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('goals')}
                className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                {dict.dashboard.viewGoalsBtn}
              </button>
            </div>
            {data.goals.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                {dict.dashboard.noGoalsPrompt}
              </p>
            ) : (
              <div className="space-y-4">
                {data.goals.slice(0, 3).map((goal) => {
                  const cur = toNumber(goal.currentAmount);
                  const tgt = toNumber(goal.targetAmount);
                  const pct = tgt > 0 ? Math.min(100, Math.round((cur / tgt) * 100)) : 0;
                  return (
                    <div key={goal.id}>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {goal.title}
                        </span>
                        <span className="tabular-nums font-mono-num text-slate-600 dark:text-slate-400">
                          {pct}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#0F2942] dark:bg-emerald-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {tr(dict.dashboard.ofTarget, {
                          cur: formatCurrency(cur, currency, locale),
                          tgt: formatCurrency(tgt, currency, locale),
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
};

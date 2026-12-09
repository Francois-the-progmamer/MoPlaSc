import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BellRing,
  BookUser,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  ClipboardCheck,
  Clock,
  Layers,
  ShieldAlert,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { localizeNotification, translateCategoryName } from '../../i18n';
import { computeWorkspacePosition } from '../../lib/financial-metrics';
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
import { NavSection, Transaction, WorkspaceData } from '../../types/finance';
import { CashflowChart } from '../charts/CashflowChart';
import {
  EmptyState,
  Panel,
  primaryBtnClassName,
  secondaryBtnClassName,
} from '../ui/Primitives';

const HIDE_SETUP_GUIDE_KEY = 'moplasc_hide_setup_guide';

interface DashboardViewProps {
  data: WorkspaceData;
  canCreateAccount?: boolean;
  canCreateTx?: boolean;
  canManageDebts?: boolean;
  onNavigate: (section: NavSection) => void;
  onReviewPending?: () => void;
  onOpenAddAccount: () => void;
  onOpenAddTransaction: (type?: 'expense' | 'income' | 'transfer') => void;
  onEditTransaction?: (tx: Transaction) => void;
  onOpenBatchAdd: (date?: string) => void;
  onQuickAddDebt?: () => void;
  onQuickRecordRepayment?: () => void;
  onDailyCheckin: (status: 'no_activity' | 'snoozed') => Promise<void>;
  onToggleBillPaid: (billId: number, monthKey: string) => Promise<void>;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  data,
  canCreateAccount = true,
  canCreateTx = true,
  canManageDebts = true,
  onNavigate,
  onReviewPending,
  onOpenAddAccount,
  onOpenAddTransaction,
  onEditTransaction,
  onOpenBatchAdd,
  onQuickAddDebt,
  onQuickRecordRepayment,
  onDailyCheckin,
  onToggleBillPaid,
}) => {
  const { dict, tr, formatLocale } = useLanguage();
  const currency = data.profile.currency || data.household.baseCurrency || 'RWF';
  const locale = formatLocale(data.profile.locale);
  const currentMonth = getMonthKey();
  const todayIso = new Date().toISOString().slice(0, 10);

  const [checkinBusy, setCheckinBusy] = useState<'no_activity' | 'snoozed' | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [hideSetupGuide, setHideSetupGuide] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(HIDE_SETUP_GUIDE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [forceShowGuide, setForceShowGuide] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(HIDE_SETUP_GUIDE_KEY, hideSetupGuide ? '1' : '0');
    } catch {
      // Ignore storage errors cleanly
    }
  }, [hideSetupGuide]);

  const accountMap = useMemo(
    () => new Map(data.accounts.map((a) => [a.id, a])),
    [data.accounts]
  );

  const categoryMap = useMemo(
    () => new Map(data.categories.map((c) => [c.id, c])),
    [data.categories]
  );

  const metrics = useMemo(
    () =>
      computeWorkspacePosition(
        {
          accounts: data.accounts,
          reservations: data.reservations,
          debts: data.debts,
          transactions: data.transactions,
          displayCurrency: currency,
        },
        currentMonth
      ),
    [data.accounts, data.reservations, data.debts, data.transactions, currency, currentMonth]
  );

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

    return items.sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 5);
  }, [
    data.bills,
    data.debts,
    data.reminders,
    data.transactions,
    accountMap,
    currency,
    currentMonth,
    todayIso,
  ]);

  const unreadAlerts = useMemo(
    () => data.notifications.filter((n) => !n.isRead && !n.dismissed).slice(0, 3),
    [data.notifications]
  );

  const formattedLastUpdate = useMemo(() => {
    if (!weeklyMetrics.latestUpdateIso) return dict.smartManual.neverUpdated;
    return formatDateShort(weeklyMetrics.latestUpdateIso.slice(0, 10), locale);
  }, [weeklyMetrics.latestUpdateIso, dict.smartManual.neverUpdated, locale]);

  const handleDailyCheckinAction = async (status: 'no_activity' | 'snoozed') => {
    setCheckinBusy(status);
    try {
      await onDailyCheckin(status);
    } catch {
      // Surfacing via top workspace banner
    } finally {
      setCheckinBusy(null);
    }
  };

  const alertThreshold = data.profile.budgetAlertThreshold || 85;
  const activeReservationsCount = data.reservations.filter((r) => r.status === 'active').length;

  const step1Done = data.accounts.length > 0;
  const step2Done = data.transactions.some((t) => t.type === 'income');
  const step3Done =
    data.transactions.some((t) => t.type === 'expense') || data.bills.length > 0;
  const step4Done = expenseBudgets.length > 0 || data.goals.length > 0;
  const allStepsDone = step1Done && step2Done && step3Done && step4Done;
  const showSetupGuide = forceShowGuide || (!hideSetupGuide && !allStepsDone);

  const hasAlertsOrCheckins =
    showDailyCheckin ||
    showWeeklyReview ||
    unreadAlerts.length > 0 ||
    weeklyMetrics.activeSummarizedCount > 0 ||
    weeklyMetrics.unverifiedAccountsCount > 0;

  return (
    <div className="space-y-6">
      {/* Clean Quick Actions + Last Updated Strip */}
      <Panel className="p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {dict.dashboard.quickActionsLabel}
            </span>
            {!showSetupGuide && (
              <button
                type="button"
                onClick={() => {
                  setHideSetupGuide(false);
                  setForceShowGuide(true);
                }}
                className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                {dict.simplicity.showSetupGuide}
              </button>
            )}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {dict.smartManual.lastUpdatedLabel}:{' '}
            <span className="font-medium text-slate-700 dark:text-slate-200">
              {formattedLastUpdate}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canCreateTx && (
            <>
              <button
                type="button"
                onClick={() => onOpenAddTransaction('expense')}
                className={`${primaryBtnClassName} inline-flex items-center justify-center gap-1.5 min-h-[42px]`}
              >
                <ArrowUpRight className="w-4 h-4" />
                {dict.simplicity.quickAddExpense}
              </button>
              <button
                type="button"
                onClick={() => onOpenAddTransaction('income')}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[42px] rounded-lg text-sm font-medium bg-emerald-600 hover:bg-emerald-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowDownLeft className="w-4 h-4" />
                {dict.simplicity.quickAddIncome}
              </button>
              <button
                type="button"
                onClick={() => onOpenBatchAdd(todayIso)}
                className={`${secondaryBtnClassName} inline-flex items-center justify-center gap-1.5 min-h-[42px]`}
              >
                <Layers className="w-4 h-4" />
                {dict.simplicity.quickBatchEntry}
              </button>
            </>
          )}

          {canManageDebts && (
            <>
              <button
                type="button"
                onClick={() => (onQuickAddDebt ? onQuickAddDebt() : onNavigate('debts'))}
                className={`${secondaryBtnClassName} inline-flex items-center justify-center gap-1.5 min-h-[42px]`}
              >
                <BookUser className="w-4 h-4" />
                {dict.simplicity.quickAddDebt}
              </button>
              {metrics.openDebtsCount > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onQuickRecordRepayment ? onQuickRecordRepayment() : onNavigate('debts')
                  }
                  className={`${secondaryBtnClassName} inline-flex items-center justify-center gap-1.5 min-h-[42px]`}
                >
                  <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  {dict.simplicity.quickRecordRepayment}
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => onNavigate('reconciliation')}
            className={`${secondaryBtnClassName} inline-flex items-center justify-center gap-1.5 min-h-[42px]`}
          >
            <ClipboardCheck className="w-4 h-4" />
            {dict.smartManual.weeklyNavShort}
          </button>
        </div>
      </Panel>

      {/* Optional 4-Step Setup Guide (Dismissible, No History Required) */}
      {showSetupGuide && (
        <Panel className="p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {dict.simplicity.setupGuideTitle}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                {dict.simplicity.setupGuideSubtitle}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                {dict.simplicity.setupOptionalNote}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setForceShowGuide(false);
                setHideSetupGuide(true);
              }}
              className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 min-h-[36px] self-start cursor-pointer whitespace-nowrap"
            >
              {dict.simplicity.hideSetupGuide}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              {
                key: 'step1',
                done: step1Done,
                title: dict.simplicity.setupStep1Title,
                desc: dict.simplicity.setupStep1Desc,
                onClick: () =>
                  canCreateAccount ? onOpenAddAccount() : onNavigate('accounts'),
              },
              {
                key: 'step2',
                done: step2Done,
                title: dict.simplicity.setupStep2Title,
                desc: dict.simplicity.setupStep2Desc,
                onClick: () =>
                  canCreateTx && step1Done
                    ? onOpenAddTransaction('income')
                    : step1Done
                      ? onNavigate('transactions')
                      : canCreateAccount
                        ? onOpenAddAccount()
                        : onNavigate('accounts'),
              },
              {
                key: 'step3',
                done: step3Done,
                title: dict.simplicity.setupStep3Title,
                desc: dict.simplicity.setupStep3Desc,
                onClick: () =>
                  canCreateTx && step1Done && data.bills.length === 0
                    ? onOpenAddTransaction('expense')
                    : onNavigate('calendar'),
              },
              {
                key: 'step4',
                done: step4Done,
                title: dict.simplicity.setupStep4Title,
                desc: dict.simplicity.setupStep4Desc,
                onClick: () =>
                  onNavigate(expenseBudgets.length === 0 ? 'budgets' : 'goals'),
              },
            ].map((step) => (
              <button
                key={step.key}
                type="button"
                onClick={step.onClick}
                className={`flex items-start gap-3 p-3.5 rounded-lg border text-left transition-colors cursor-pointer min-h-[44px] ${
                  step.done
                    ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                {step.done ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <Circle className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {step.title}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                    {step.desc}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </Panel>
      )}

      {/* Primary Financial Position (3 Distinct Figures) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Panel className="p-5 border-emerald-200/80 dark:border-emerald-800/70">
          <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            {dict.simplicity.availableToSpendTitle}
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 tabular-nums font-display">
            {formatCurrency(metrics.availableLiquidFunds, currency, locale)}
          </div>
          <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
            {dict.simplicity.availableToSpendHint}
          </p>
        </Panel>

        <Panel className="p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {dict.simplicity.totalBalancesTitle}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('accounts')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {dict.simplicity.viewDetails}
            </button>
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 tabular-nums font-display">
            {formatCurrency(metrics.assets, currency, locale)}
          </div>
          <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
            {dict.simplicity.totalBalancesHint}
            {metrics.liabilities > 0
              ? ` · ${tr(dict.dashboard.netBalanceDetail, {
                  net: formatCurrency(metrics.netWorth, currency, locale),
                  debt: formatCurrency(metrics.liabilities, currency, locale),
                })}`
              : ''}
          </p>
        </Panel>

        <Panel className="p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {dict.simplicity.reservedMoneyTitle}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('reservations')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {dict.simplicity.viewDetails}
            </button>
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 tabular-nums font-display">
            {formatCurrency(metrics.activeReserved, currency, locale)}
          </div>
          <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
            {dict.simplicity.reservedMoneyHint} ({activeReservationsCount})
          </p>
        </Panel>
      </div>

      {/* Clear Distinction: Expected / Pending vs Confirmed vs Projected */}
      <div className="space-y-2">
        {metrics.pendingCount > 0 && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/25 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="flex items-start sm:items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200">
              <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
              <div>
                <span className="font-semibold">
                  {tr(dict.dashboard.pendingSummaryTitle, { count: metrics.pendingCount })}
                </span>{' '}
                <span className="text-amber-800 dark:text-amber-300">
                  {dict.simplicity.expectedPendingLine}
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
              className="text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline shrink-0 text-left sm:text-right min-h-[36px] cursor-pointer"
            >
              {dict.dashboard.reviewPendingBtn}
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-500 dark:text-slate-400">
          <span>{dict.simplicity.projectedDistinctionNote}</span>
          <button
            type="button"
            onClick={() => onNavigate('forecasting')}
            className="font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
          >
            {dict.simplicity.mainNav.plan} · {dict.simplicity.subNav.forecasting}
          </button>
        </div>
      </div>

      {/* Important Alerts & Optional Daily / Weekly Check-Ins */}
      <Panel className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BellRing className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {dict.simplicity.importantAlertsTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('calendar')}
            className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
          >
            {dict.simplicity.seeAll}
          </button>
        </div>

        {!hasAlertsOrCheckins ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {dict.simplicity.noAlertsCalm}
          </p>
        ) : (
          <div className="space-y-3">
            {(showDailyCheckin || showWeeklyReview) && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {showDailyCheckin && (
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-col justify-between gap-2.5">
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
                        className={`${primaryBtnClassName} min-h-[40px] text-xs`}
                      >
                        {dict.smartManual.dailyYesBtn}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDailyCheckinAction('no_activity')}
                        disabled={checkinBusy !== null}
                        className={`${secondaryBtnClassName} min-h-[40px] text-xs`}
                      >
                        {dict.smartManual.dailyNoBtn}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDailyCheckinAction('snoozed')}
                        disabled={checkinBusy !== null}
                        className="px-2.5 py-2 min-h-[40px] text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {dict.smartManual.dailyLaterBtn}
                      </button>
                    </div>
                  </div>
                )}

                {showWeeklyReview && (
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-col justify-between gap-2.5">
                    <div>
                      <div className="text-xs font-semibold text-sky-700 dark:text-sky-400">
                        {dict.smartManual.weeklyBannerTitle}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                        {dict.smartManual.weeklyBannerDesc}
                      </p>
                    </div>
                    <div>
                      <button
                        type="button"
                        onClick={() => onNavigate('reconciliation')}
                        className={`${primaryBtnClassName} inline-flex items-center gap-1.5 min-h-[40px] text-xs`}
                      >
                        <ClipboardCheck className="w-3.5 h-3.5" />
                        {dict.smartManual.startWeeklyBtn}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {(weeklyMetrics.activeSummarizedCount > 0 ||
              weeklyMetrics.unverifiedAccountsCount > 0) && (
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 pt-1">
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

            {unreadAlerts.length > 0 && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {unreadAlerts.map((n) => {
                  const localized = localizeNotification(n, dict, currency, locale);
                  return (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => onNavigate(n.actionSection)}
                      className="w-full py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded px-1.5 -mx-1.5 transition-colors cursor-pointer"
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {localized.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {localized.message}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </Panel>

      {/* Essential Overview: Upcoming Commitments & Money Owed / Debts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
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
              {dict.simplicity.seeAll}
            </button>
          </div>

          {upcomingCommitments.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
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
                    className="w-full py-2.5 min-h-[44px] flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded px-1.5 -mx-1.5 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.title}
                      </div>
                      <div
                        className={`text-[11px] mt-0.5 ${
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

        <Panel className="lg:col-span-6 p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookUser className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {dict.simplicity.debtsOverviewTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('debts')}
                className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                {dict.simplicity.seeAll}
              </button>
            </div>

            {metrics.openDebtsCount === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                {dict.simplicity.noOpenDebts}
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-4 pt-1">
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {dict.simplicity.owedToYouLabel}
                  </div>
                  <div className="mt-1 text-lg font-semibold tabular-nums font-mono-num text-emerald-700 dark:text-emerald-400 truncate">
                    +{formatCurrency(metrics.owedToMe, currency, locale)}
                  </div>
                </div>
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {dict.simplicity.youOweLabel}
                  </div>
                  <div className="mt-1 text-lg font-semibold tabular-nums font-mono-num text-slate-900 dark:text-slate-100 truncate">
                    -{formatCurrency(metrics.owedByMe, currency, locale)}
                  </div>
                </div>
              </div>
            )}
          </div>

          {canManageDebts && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => (onQuickAddDebt ? onQuickAddDebt() : onNavigate('debts'))}
                className={`${secondaryBtnClassName} min-h-[40px] text-xs`}
              >
                {dict.simplicity.quickAddDebt}
              </button>
              {metrics.openDebtsCount > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onQuickRecordRepayment ? onQuickRecordRepayment() : onNavigate('debts')
                  }
                  className={`${secondaryBtnClassName} min-h-[40px] text-xs`}
                >
                  {dict.simplicity.quickRecordRepayment}
                </button>
              )}
            </div>
          )}
        </Panel>
      </div>

      {/* Recent Activity (Compact, Tap to Edit) */}
      <Panel className="p-5 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {dict.dashboard.recentTxTitle}
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('transactions')}
            className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
          >
            {dict.simplicity.seeAll}
          </button>
        </div>

        {data.transactions.length === 0 ? (
          <EmptyState
            title={dict.dashboard.noTxYet}
            description={dict.dashboard.noTxDesc}
            actionLabel={canCreateTx ? dict.simplicity.quickAddExpense : undefined}
            onAction={canCreateTx ? () => onOpenAddTransaction('expense') : undefined}
          />
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.transactions.slice(0, 5).map((tx) => {
              const cat = tx.categoryId ? categoryMap.get(tx.categoryId) : null;
              const acc = accountMap.get(tx.accountId);
              const txCurrency = acc?.currency || currency;
              const isIncome = tx.type === 'income';
              const isTransfer = tx.type === 'transfer';
              const isPending = tx.status === 'pending';

              return (
                <button
                  key={tx.id}
                  type="button"
                  onClick={() =>
                    onEditTransaction
                      ? onEditTransaction(tx)
                      : onNavigate('transactions')
                  }
                  className="w-full py-3 min-h-[48px] flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded px-2 -mx-2 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {tx.merchant}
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
                      {isPending ? ` · ${dict.common.pending}` : ''}
                      {isSummarizedTransaction(tx)
                        ? ` · ${dict.smartManual.summarizedTag}`
                        : ''}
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
                </button>
              );
            })}
          </div>
        )}
      </Panel>

      {/* Progressive Disclosure: Secondary Charts, Budgets, Bills & Goals */}
      <div className="space-y-4">
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setShowDetails((prev) => !prev)}
            aria-expanded={showDetails}
            className={`${secondaryBtnClassName} inline-flex items-center justify-center gap-2 min-h-[44px] px-5`}
          >
            {showDetails ? (
              <>
                <ChevronUp className="w-4 h-4" />
                <span>{dict.simplicity.hideMoreDetails}</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-4 h-4" />
                <span>{dict.simplicity.showMoreDetails}</span>
              </>
            )}
          </button>
        </div>

        {showDetails && (
          <div className="space-y-6 pt-1">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {dict.simplicity.moreOverviewTitle}
              </h2>
            </div>

            {/* This Week Summary */}
            <Panel className="p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {dict.smartManual.weeklySummaryTitle}
                  </h3>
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {dict.smartManual.weeklyIncomeTotal}
                  </div>
                  <div className="text-base font-semibold font-mono-num text-emerald-700 dark:text-emerald-400 mt-0.5">
                    +{formatCurrency(weeklyMetrics.incomeTotal, currency, locale)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {dict.smartManual.weeklyExpenseTotal}
                  </div>
                  <div className="text-base font-semibold font-mono-num text-slate-900 dark:text-slate-100 mt-0.5">
                    -{formatCurrency(weeklyMetrics.expenseTotal, currency, locale)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {dict.smartManual.weeklyNetTotal}
                  </div>
                  <div
                    className={`text-base font-semibold font-mono-num mt-0.5 ${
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
                  summarized: formatCurrency(
                    weeklyMetrics.summarizedExpenseTotal,
                    currency,
                    locale
                  ),
                })}
              </div>
            </Panel>

            {/* Cashflow Chart + Monthly Budget Watch */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <Panel className="lg:col-span-7 p-6">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      {dict.dashboard.cashflowOverviewTitle}
                    </h3>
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
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      {dict.dashboard.monthlyBudgetWatch}
                    </h3>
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

            {/* Recurring Bills + Savings Goals */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Panel className="p-6">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    {tr(dict.dashboard.recurringBillsMonth, { month: currentMonth })}
                  </h3>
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
                            onClick={() =>
                              void onToggleBillPaid(bill.id, currentMonth).catch(() => {})
                            }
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
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    {dict.dashboard.savingsGoalsTitle}
                  </h3>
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
                      const pct =
                        tgt > 0 ? Math.min(100, Math.round((cur / tgt) * 100)) : 0;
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
        )}
      </div>
    </div>
  );
};

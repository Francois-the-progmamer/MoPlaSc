import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Layers,
  Pencil,
  Plus,
  ShieldCheck,
  SkipForward,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { translateCategoryName } from '../../i18n';
import { convertCurrency } from '../../lib/currency';
import { formatCurrency, formatDateShort } from '../../lib/formatters';
import {
  computeAccountDifference,
  getRollingWeekWindow,
  getWeeklySummaryMetrics,
  isSummarizedTransaction,
  toNumberSafe,
} from '../../lib/reconciliation';
import {
  Account,
  Transaction,
  WeeklyAccountCheck,
  WorkspaceData,
} from '../../types/finance';
import {
  FieldLabel,
  inputClassName,
  Panel,
  primaryBtnClassName,
  secondaryBtnClassName,
  StatCard,
} from '../ui/Primitives';

interface ReconciliationViewProps {
  data: WorkspaceData;
  canCreateTx: boolean;
  onOpenQuickAdd: (accountId?: number, date?: string) => void;
  onOpenBatchAdd: (date?: string) => void;
  onEditTransaction: (tx: Transaction) => void;
  onVerifyAccount: (payload: {
    accountId: number;
    actualBalance: number;
    resolution: 'verify_only' | 'balance_adjustment' | 'summarized_expense';
    summaryStartDate?: string;
    summaryEndDate?: string;
    categoryId?: number | null;
    merchant?: string;
    notes?: string;
  }) => Promise<void>;
  onCompleteReview: (payload: {
    weekStart: string;
    weekEnd: string;
    status: 'completed' | 'skipped';
    recordedIncomeTotal: number;
    recordedExpenseTotal: number;
    accountChecks: WeeklyAccountCheck[];
    differenceTotal: number;
    notes?: string;
  }) => Promise<void>;
}

export const ReconciliationView: React.FC<ReconciliationViewProps> = ({
  data,
  canCreateTx,
  onOpenQuickAdd,
  onOpenBatchAdd,
  onEditTransaction,
  onVerifyAccount,
  onCompleteReview,
}) => {
  const { dict, tr, formatLocale } = useLanguage();
  const currency = data.profile.currency || data.household.baseCurrency || 'RWF';
  const locale = formatLocale(data.profile.locale);
  const todayIso = new Date().toISOString().slice(0, 10);
  const { weekStart, weekEnd } = useMemo(() => getRollingWeekWindow(todayIso), [todayIso]);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [actualInputs, setActualInputs] = useState<Record<number, string>>({});
  const [resolvedAccounts, setResolvedAccounts] = useState<Record<number, WeeklyAccountCheck['resolution']>>({});
  const [summaryLabels, setSummaryLabels] = useState<Record<number, string>>({});
  const [summaryCategories, setSummaryCategories] = useState<Record<number, string>>({});
  const [resolvingAccountId, setResolvingAccountId] = useState<number | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const weeklyMetrics = useMemo(
    () => getWeeklySummaryMetrics(data.transactions, data.accounts, currency, todayIso),
    [data.transactions, data.accounts, currency, todayIso]
  );

  const weekTransactions = useMemo(
    () =>
      data.transactions.filter((tx) => tx.date >= weekStart && tx.date <= weekEnd),
    [data.transactions, weekStart, weekEnd]
  );

  const accountMap = useMemo(
    () => new Map(data.accounts.map((a) => [a.id, a])),
    [data.accounts]
  );
  const categoryMap = useMemo(
    () => new Map(data.categories.map((c) => [c.id, c])),
    [data.categories]
  );
  const expenseCategories = useMemo(
    () => data.categories.filter((c) => c.type === 'expense'),
    [data.categories]
  );

  const accountComparisons = useMemo(() => {
    return data.accounts.map((acc) => {
      const recorded = toNumberSafe(acc.balance);
      const rawInput = actualInputs[acc.id];
      const hasInput = rawInput !== undefined && rawInput.trim() !== '' && Number.isFinite(Number(rawInput));
      const actual = hasInput ? Number(rawInput) : recorded;
      const diffInfo = computeAccountDifference(recorded, actual);
      return {
        account: acc,
        hasInput,
        recorded,
        actual,
        ...diffInfo,
        resolution: resolvedAccounts[acc.id] ?? (hasInput && diffInfo.isMatched ? 'matched' : 'pending'),
      };
    });
  }, [data.accounts, actualInputs, resolvedAccounts]);

  const totalConvertedDiff = useMemo(() => {
    return accountComparisons.reduce((sum, item) => {
      if (!item.hasInput) return sum;
      return sum + convertCurrency(item.difference, item.account.currency, currency);
    }, 0);
  }, [accountComparisons, currency]);

  const handleSetMatches = (acc: Account) => {
    setActualInputs((prev) => ({
      ...prev,
      [acc.id]: String(Number(acc.balance)),
    }));
  };

  const handleResolveAccount = async (
    acc: Account,
    actualBalance: number,
    resolution: 'verify_only' | 'balance_adjustment' | 'summarized_expense'
  ) => {
    setResolvingAccountId(acc.id);
    setLocalError(null);
    try {
      const customLabel = summaryLabels[acc.id]?.trim();
      const catIdStr = summaryCategories[acc.id];
      await onVerifyAccount({
        accountId: acc.id,
        actualBalance,
        resolution,
        summaryStartDate: weekStart,
        summaryEndDate: weekEnd,
        categoryId: catIdStr ? Number(catIdStr) : null,
        merchant:
          resolution === 'summarized_expense'
            ? customLabel || dict.smartManual.summarizedDefaultName
            : resolution === 'balance_adjustment'
              ? dict.smartManual.adjustmentDefaultName
              : undefined,
      });
      setActualInputs((prev) => ({ ...prev, [acc.id]: String(actualBalance) }));
      setResolvedAccounts((prev) => ({
        ...prev,
        [acc.id]:
          resolution === 'summarized_expense'
            ? 'summarized'
            : resolution === 'balance_adjustment'
              ? 'adjusted'
              : 'matched',
      }));
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setResolvingAccountId(null);
    }
  };

  const handleSubmitWeekly = async (status: 'completed' | 'skipped') => {
    setSubmitting(true);
    setLocalError(null);
    try {
      const checks: WeeklyAccountCheck[] = accountComparisons.map((item) => ({
        accountId: item.account.id,
        accountName: item.account.name,
        currency: item.account.currency,
        recordedBalance: item.recorded,
        actualBalance: item.actual,
        difference: item.difference,
        resolution: item.resolution,
      }));
      await onCompleteReview({
        weekStart,
        weekEnd,
        status,
        recordedIncomeTotal: weeklyMetrics.incomeTotal,
        recordedExpenseTotal: weeklyMetrics.expenseTotal,
        accountChecks: checks,
        differenceTotal: totalConvertedDiff,
        notes: reviewNotes.trim() || undefined,
      });
      if (status === 'completed') {
        setReviewNotes('');
      }
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setSubmitting(false);
    }
  };

  const stepTabs: Array<{ id: 1 | 2 | 3 | 4; label: string }> = [
    { id: 1, label: dict.smartManual.step1Tab },
    { id: 2, label: dict.smartManual.step2Tab },
    { id: 3, label: dict.smartManual.step3Tab },
    { id: 4, label: dict.smartManual.step4Tab },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Stepper */}
      <Panel className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <ClipboardCheck className="w-4 h-4" />
              <span>{tr(dict.smartManual.last7DaysWindow, { start: weekStart, end: weekEnd })}</span>
            </div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {dict.smartManual.weeklyTitle}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 max-w-2xl">
              {dict.smartManual.weeklySubtitle}
            </p>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={() => handleSubmitWeekly('skipped')}
            className={`${secondaryBtnClassName} min-h-[40px] inline-flex items-center gap-1.5 shrink-0`}
          >
            <SkipForward className="w-3.5 h-3.5" />
            <span>{dict.smartManual.skipWeeklyBtn}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          {stepTabs.map((t) => {
            const active = step === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setStep(t.id)}
                className={`min-h-[42px] px-3 py-2 rounded-lg text-xs font-semibold text-left border transition-colors cursor-pointer ${
                  active
                    ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </Panel>

      {localError && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{localError}</span>
        </div>
      )}

      {/* Step 1: Review Recorded Last 7 Days */}
      {step === 1 && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label={dict.smartManual.weeklyIncomeTotal}
              value={formatCurrency(weeklyMetrics.incomeTotal, currency, locale)}
              tone="emerald"
            />
            <StatCard
              label={dict.smartManual.weeklyExpenseTotal}
              value={formatCurrency(weeklyMetrics.expenseTotal, currency, locale)}
              detail={
                weeklyMetrics.summarizedExpenseTotal > 0
                  ? tr(dict.smartManual.detailedVsSummarized, {
                      detailed: formatCurrency(weeklyMetrics.detailedExpenseTotal, currency, locale),
                      summarized: formatCurrency(weeklyMetrics.summarizedExpenseTotal, currency, locale),
                    })
                  : undefined
              }
            />
            <StatCard
              label={dict.smartManual.weeklyNetTotal}
              value={`${weeklyMetrics.netTotal >= 0 ? '+' : ''}${formatCurrency(
                weeklyMetrics.netTotal,
                currency,
                locale
              )}`}
              tone={weeklyMetrics.netTotal >= 0 ? 'emerald' : 'crimson'}
            />
            <StatCard
              label={dict.transactions.title}
              value={tr(dict.smartManual.weeklyTxCount, { count: weeklyMetrics.transactionCount })}
            />
          </div>

          <Panel className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {dict.smartManual.step1Tab}
              </h3>
              {canCreateTx && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenBatchAdd(weekEnd)}
                    className={`${secondaryBtnClassName} min-h-[40px] inline-flex items-center gap-1.5`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>{dict.smartManual.addForgottenBtn}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenQuickAdd(undefined, weekEnd)}
                    className={`${primaryBtnClassName} min-h-[40px] inline-flex items-center gap-1.5`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{dict.smartManual.quickAddTransaction}</span>
                  </button>
                </div>
              )}
            </div>

            {weekTransactions.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
                {dict.smartManual.noWeekTxYet}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {weekTransactions.map((tx) => {
                  const acc = accountMap.get(tx.accountId);
                  const cat = tx.categoryId ? categoryMap.get(tx.categoryId) : null;
                  const summarized = isSummarizedTransaction(tx);
                  return (
                    <div
                      key={tx.id}
                      className="py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                          <span className="truncate">{tx.merchant}</span>
                          {summarized && (
                            <span className="text-[11px] font-medium text-sky-700 dark:text-sky-400">
                              · {dict.smartManual.summarizedTag}
                            </span>
                          )}
                          {tx.status === 'pending' && (
                            <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                              · {dict.common.pending}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {formatDateShort(tx.date, locale)}
                          {acc ? ` · ${acc.name}` : ''}
                          {cat ? ` · ${translateCategoryName(cat.name, dict)}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-sm font-semibold font-mono-num ${
                            tx.type === 'income'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {tx.type === 'income' ? '+' : tx.type === 'expense' ? '−' : ''}
                          {formatCurrency(
                            toNumberSafe(tx.amount),
                            acc?.currency || currency,
                            locale
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => onEditTransaction(tx)}
                          aria-label={dict.transactions.editAria}
                          className="p-1.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setStep(2)}
                className={`${primaryBtnClassName} min-h-[42px]`}
              >
                {dict.smartManual.nextStepBtn}
              </button>
            </div>
          </Panel>
        </div>
      )}

      {/* Step 2: Check Recorded vs Actual Account Balances */}
      {step === 2 && (
        <Panel className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {dict.smartManual.step2Tab}
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {dict.smartManual.neverInventNotice}
            </span>
          </div>

          {data.accounts.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
              {dict.accounts.noAccounts}
            </p>
          ) : (
            <div className="space-y-3">
              {accountComparisons.map((item) => {
                const { account: acc, recorded, difference, isMatched, hasInput, direction } = item;
                return (
                  <div
                    key={acc.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/40 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center"
                  >
                    <div className="lg:col-span-4 space-y-0.5">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {acc.name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {acc.institution} · {acc.currency}
                        {acc.lastVerifiedAt
                          ? ` · ${tr(dict.smartManual.verifiedOnLabel, {
                              date: formatDateShort(acc.lastVerifiedAt.slice(0, 10), locale),
                            })}`
                          : ''}
                      </div>
                    </div>

                    <div className="lg:col-span-3">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {dict.smartManual.recordedBalanceCol}
                      </div>
                      <div className="text-sm font-semibold font-mono-num text-slate-900 dark:text-slate-100">
                        {formatCurrency(recorded, acc.currency, locale)}
                      </div>
                    </div>

                    <div className="lg:col-span-3">
                      <FieldLabel htmlFor={`actual-${acc.id}`}>
                        {dict.smartManual.actualBalanceCol} ({acc.currency})
                      </FieldLabel>
                      <div className="flex items-center gap-2">
                        <input
                          id={`actual-${acc.id}`}
                          type="number"
                          step="1"
                          value={actualInputs[acc.id] ?? ''}
                          onChange={(e) =>
                            setActualInputs((prev) => ({
                              ...prev,
                              [acc.id]: e.target.value,
                            }))
                          }
                          placeholder={dict.smartManual.actualPlaceholder}
                          className={`${inputClassName} font-mono-num min-h-[42px]`}
                        />
                        <button
                          type="button"
                          onClick={() => handleSetMatches(acc)}
                          className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                        >
                          {dict.smartManual.matchedLabel}
                        </button>
                      </div>
                    </div>

                    <div className="lg:col-span-2 text-left lg:text-right">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {dict.smartManual.differenceCol}
                      </div>
                      {!hasInput ? (
                        <span className="text-xs text-slate-400">—</span>
                      ) : isMatched ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {dict.smartManual.matchedLabel}
                        </span>
                      ) : (
                        <div>
                          <div
                            className={`text-sm font-semibold font-mono-num ${
                              difference < 0
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-sky-600 dark:text-sky-400'
                            }`}
                          >
                            {difference > 0 ? '+' : ''}
                            {formatCurrency(difference, acc.currency, locale)}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {direction === 'missing_outflow'
                              ? tr(dict.smartManual.missingOutflowHint, {
                                  amount: formatCurrency(Math.abs(difference), acc.currency, locale),
                                })
                              : tr(dict.smartManual.missingInflowHint, {
                                  amount: formatCurrency(Math.abs(difference), acc.currency, locale),
                                })}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex justify-between pt-2">
            <button
              type="button"
              onClick={() => setStep(1)}
              className={`${secondaryBtnClassName} min-h-[42px]`}
            >
              {dict.smartManual.backBtn}
            </button>
            <button
              type="button"
              onClick={() => setStep(3)}
              className={`${primaryBtnClassName} min-h-[42px]`}
            >
              {dict.smartManual.nextStepBtn}
            </button>
          </div>
        </Panel>
      )}

      {/* Step 3: Resolve Differences Transparently */}
      {step === 3 && (
        <Panel className="p-5 space-y-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {dict.smartManual.step3Tab}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {dict.smartManual.doubleCountNotice}
            </p>
          </div>

          <div className="space-y-4">
            {accountComparisons.map((item) => {
              const { account: acc, hasInput, isMatched, actual, recorded, difference } = item;
              const isOutflowGap =
                acc.type === 'credit' ? difference > 0.01 : difference < -0.01;
              const canSummarize = hasInput && !isMatched && isOutflowGap;
              const isBusy = resolvingAccountId === acc.id;

              return (
                <div
                  key={acc.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {acc.name}
                      </span>
                      <span className="ml-2 text-xs font-mono-num text-slate-500 dark:text-slate-400">
                        {formatCurrency(recorded, acc.currency, locale)} →{' '}
                        {formatCurrency(actual, acc.currency, locale)}
                      </span>
                    </div>

                    {item.resolution !== 'pending' && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        {dict.smartManual.resolvedLabel}
                      </span>
                    )}
                  </div>

                  {!hasInput || isMatched ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                      <span>{dict.smartManual.matchedLabel}</span>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleResolveAccount(acc, actual, 'verify_only')}
                        className={`${secondaryBtnClassName} min-h-[38px]`}
                      >
                        {dict.smartManual.markMatchedBtn}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {canSummarize && (
                        <div className="p-3 rounded-lg bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 space-y-2.5">
                          <div className="text-xs font-semibold text-sky-900 dark:text-sky-200">
                            {dict.smartManual.resolveSummarizedBtn} ·{' '}
                            {tr(dict.smartManual.summarizedRangeLabel, {
                              start: weekStart,
                              end: weekEnd,
                            })}
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400">
                            {dict.smartManual.summarizedExplain}
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <input
                              value={summaryLabels[acc.id] ?? dict.smartManual.summarizedDefaultName}
                              onChange={(e) =>
                                setSummaryLabels((prev) => ({
                                  ...prev,
                                  [acc.id]: e.target.value,
                                }))
                              }
                              placeholder={dict.smartManual.summarizedTitleLabel}
                              className={inputClassName}
                            />
                            <select
                              value={summaryCategories[acc.id] ?? ''}
                              onChange={(e) =>
                                setSummaryCategories((prev) => ({
                                  ...prev,
                                  [acc.id]: e.target.value,
                                }))
                              }
                              className={inputClassName}
                            >
                              <option value="">{dict.common.uncategorized}</option>
                              {expenseCategories.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {translateCategoryName(c.name, dict)}
                                </option>
                              ))}
                            </select>
                          </div>
                          <button
                            type="button"
                            disabled={isBusy || !canCreateTx}
                            onClick={() => handleResolveAccount(acc, actual, 'summarized_expense')}
                            className={`${primaryBtnClassName} min-h-[40px]`}
                          >
                            {dict.smartManual.resolveSummarizedBtn} (
                            {formatCurrency(Math.abs(difference), acc.currency, locale)})
                          </button>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        {canCreateTx && (
                          <button
                            type="button"
                            onClick={() => onOpenQuickAdd(acc.id, weekEnd)}
                            className={`${secondaryBtnClassName} min-h-[40px]`}
                          >
                            {dict.smartManual.resolveDetailedBtn}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy || !canCreateTx}
                          onClick={() => handleResolveAccount(acc, actual, 'balance_adjustment')}
                          className={`${secondaryBtnClassName} min-h-[40px]`}
                        >
                          {dict.smartManual.resolveAdjustmentBtn} (
                          {difference > 0 ? '+' : ''}
                          {formatCurrency(difference, acc.currency, locale)})
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {dict.smartManual.adjustmentExplain}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex justify-between pt-2">
            <button
              type="button"
              onClick={() => setStep(2)}
              className={`${secondaryBtnClassName} min-h-[42px]`}
            >
              {dict.smartManual.backBtn}
            </button>
            <button
              type="button"
              onClick={() => setStep(4)}
              className={`${primaryBtnClassName} min-h-[42px]`}
            >
              {dict.smartManual.nextStepBtn}
            </button>
          </div>
        </Panel>
      )}

      {/* Step 4: Confirm Weekly Review & History */}
      {step === 4 && (
        <Panel className="p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {dict.smartManual.step4Tab}
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <StatCard
              label={dict.smartManual.weeklyIncomeTotal}
              value={formatCurrency(weeklyMetrics.incomeTotal, currency, locale)}
            />
            <StatCard
              label={dict.smartManual.weeklyExpenseTotal}
              value={formatCurrency(weeklyMetrics.expenseTotal, currency, locale)}
            />
            <StatCard
              label={dict.smartManual.differenceCol}
              value={`${totalConvertedDiff > 0 ? '+' : ''}${formatCurrency(
                totalConvertedDiff,
                currency,
                locale
              )}`}
            />
          </div>

          <div>
            <FieldLabel htmlFor="weekly-review-notes">
              {dict.smartManual.reviewNotesLabel}
            </FieldLabel>
            <input
              id="weekly-review-notes"
              value={reviewNotes}
              onChange={(e) => setReviewNotes(e.target.value)}
              placeholder={dict.smartManual.reviewNotesPlaceholder}
              className={inputClassName}
            />
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            {dict.smartManual.neverInventNotice}
          </p>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={() => setStep(3)}
              className={`${secondaryBtnClassName} min-h-[42px]`}
            >
              {dict.smartManual.backBtn}
            </button>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSubmitWeekly('skipped')}
                className={`${secondaryBtnClassName} min-h-[42px]`}
              >
                {dict.smartManual.skipWeeklyBtn}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSubmitWeekly('completed')}
                className={`${primaryBtnClassName} min-h-[42px]`}
              >
                {submitting
                  ? dict.smartManual.completingReviewBtn
                  : dict.smartManual.completeReviewBtn}
              </button>
            </div>
          </div>
        </Panel>
      )}

      {/* Recent Weekly Reviews Log */}
      <Panel className="p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {dict.smartManual.recentReviewsTitle}
        </h3>
        {data.weeklyReconciliations.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {dict.smartManual.noReviewsYet}
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.weeklyReconciliations.slice(0, 6).map((rev) => (
              <div
                key={rev.id}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div>
                  <span className="font-medium text-slate-900 dark:text-slate-100 font-mono-num">
                    {rev.weekStart} → {rev.weekEnd}
                  </span>
                  <span className="ml-2 text-slate-500 dark:text-slate-400">
                    {rev.status === 'completed'
                      ? dict.smartManual.completedStatus
                      : dict.smartManual.skippedStatus}
                  </span>
                  {rev.notes && (
                    <span className="ml-2 text-slate-500 dark:text-slate-400">
                      · {rev.notes}
                    </span>
                  )}
                </div>
                <div className="font-mono-num text-slate-600 dark:text-slate-400">
                  +{formatCurrency(toNumberSafe(rev.recordedIncomeTotal), currency, locale)} / −
                  {formatCurrency(toNumberSafe(rev.recordedExpenseTotal), currency, locale)}
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
};

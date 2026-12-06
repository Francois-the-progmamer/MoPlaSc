import React, { useMemo, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { translateCategoryName } from '../../i18n';
import { convertCurrency, sanitizeCsvCell } from '../../lib/currency';
import { formatCurrency, getMonthKey, toNumber } from '../../lib/formatters';
import { WorkspaceData } from '../../types/finance';
import { CashflowChart } from '../charts/CashflowChart';
import {
  Panel,
  secondaryBtnClassName,
  StatCard,
} from '../ui/Primitives';

export const AnalyticsReportsView: React.FC<{ data: WorkspaceData }> = ({
  data,
}) => {
  const { dict, formatLocale, tr } = useLanguage();
  const an = dict.analytics;
  const c = dict.common;
  const txDict = dict.transactions;
  const currency = data.profile.currency || data.household.baseCurrency || 'RWF';
  const locale = formatLocale(data.profile.locale);
  const [selectedMonth, setSelectedMonth] = useState(getMonthKey());

  const analytics = useMemo(() => {
    const catMap = new Map(data.categories.map((c) => [c.id, c]));
    const accCurrencyMap = new Map(data.accounts.map((a) => [a.id, a.currency || currency]));
    let monthIncome = 0;
    let monthExpense = 0;
    let personalExpense = 0;
    let sharedExpense = 0;
    const monthTransactions = data.transactions.filter(
      (tx) => tx.status !== 'pending' && tx.date.startsWith(selectedMonth)
    );
    const catTotals = new Map<string, { name: string; color: string; amount: number }>();
    const merchantTotals = new Map<string, number>();

    for (const tx of monthTransactions) {
      const srcCurr = accCurrencyMap.get(tx.accountId) || currency;
      const amt = convertCurrency(toNumber(tx.amount), srcCurr, currency);
      if (tx.type === 'income') {
        monthIncome += amt;
      } else if (tx.type === 'expense') {
        monthExpense += amt;
        if (tx.scope === 'shared') sharedExpense += amt;
        else personalExpense += amt;
        const cat = tx.categoryId ? catMap.get(tx.categoryId) : null;
        const key = cat ? String(cat.id) : 'uncategorized';
        const cur = catTotals.get(key) ?? {
          name: cat ? translateCategoryName(cat.name, dict) : c.uncategorized,
          color: cat?.color || '#64748B',
          amount: 0,
        };
        cur.amount += amt;
        catTotals.set(key, cur);

        merchantTotals.set(
          tx.merchant,
          (merchantTotals.get(tx.merchant) ?? 0) + amt
        );
      }
    }

    const categoryBreakdown = Array.from(catTotals.values()).sort(
      (a, b) => b.amount - a.amount
    );
    const topMerchants = Array.from(merchantTotals.entries())
      .map(([merchant, amount]) => ({ merchant, amount }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 6);

    const contribTotals = new Map<string, number>();
    for (const item of data.contributions) {
      contribTotals.set(
        item.memberName,
        (contribTotals.get(item.memberName) ?? 0) + toNumber(item.amount)
      );
    }

    const daysInMonth = 30;
    const dailyBurnRate = monthExpense / daysInMonth;
    const savingsRate =
      monthIncome > 0
        ? Math.round(((monthIncome - monthExpense) / monthIncome) * 100)
        : 0;

    return {
      monthIncome,
      monthExpense,
      personalExpense,
      sharedExpense,
      monthTransactions,
      catMap,
      net: monthIncome - monthExpense,
      dailyBurnRate,
      savingsRate,
      categoryBreakdown,
      topMerchants,
      contributionsByMember: Array.from(contribTotals.entries()).map(
        ([name, total]) => ({ name, total })
      ),
    };
  }, [data.transactions, data.categories, data.contributions, data.accounts, currency, selectedMonth, dict, c.uncategorized]);

  // SVG Donut ring geometry
  const donutSegments = useMemo(() => {
    const total = analytics.monthExpense;
    if (total <= 0) return [];
    const radius = 58;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;
    return analytics.categoryBreakdown.map((item) => {
      const pct = item.amount / total;
      const dash = pct * circumference;
      const seg = {
        ...item,
        pct: Math.round(pct * 100),
        strokeDasharray: `${dash} ${circumference - dash}`,
        strokeDashoffset: -offset,
      };
      offset += dash;
      return seg;
    });
  }, [analytics]);

  const downloadCsv = (filename: string, headers: string[], rows: (string | number)[][]) => {
    const escape = (v: string | number) => `"${sanitizeCsvCell(String(v)).replace(/"/g, '""')}"`;
    const csv = [headers, ...rows]
      .map((r) => r.map(escape).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCategoryReport = () => {
    downloadCsv(
      `moplasc-category-report-${selectedMonth}.csv`,
      [an.csvCatCol, an.csvSpentCol, `${an.csvShareCol} (%)`],
      analytics.categoryBreakdown.map((item) => [
        item.name,
        item.amount.toFixed(2),
        analytics.monthExpense > 0
          ? ((item.amount / analytics.monthExpense) * 100).toFixed(1)
          : '0.0',
      ])
    );
  };

  const handleExportLedgerReport = () => {
    downloadCsv(
      `moplasc-ledger-${selectedMonth}.csv`,
      [
        txDict.csvHeaders.date,
        txDict.csvHeaders.merchant,
        txDict.csvHeaders.type,
        txDict.csvHeaders.scope,
        txDict.csvHeaders.category,
        txDict.csvHeaders.amount,
        txDict.csvHeaders.notes,
      ],
      analytics.monthTransactions.map((tx) => {
        const rawCat = tx.categoryId ? analytics.catMap.get(tx.categoryId)?.name ?? '' : '';
        const typeLabel =
          tx.type === 'income'
            ? txDict.income
            : tx.type === 'expense'
              ? txDict.expense
              : txDict.transfer;
        return [
          tx.date,
          tx.merchant,
          typeLabel,
          tx.scope === 'shared' ? c.shared : c.personal,
          rawCat ? translateCategoryName(rawCat, dict) : '',
          tx.type === 'expense' ? `-${tx.amount}` : tx.amount,
          tx.notes ?? '',
        ];
      })
    );
  };

  const handleExportContributionsReport = () => {
    downloadCsv(
      `moplasc-contributions-${selectedMonth}.csv`,
      [an.csvMemberCol, an.csvTargetCol, an.csvDateCol, an.csvAmountCol, an.csvNoteCol],
      data.contributions.map((item) => [
        item.memberName,
        dict.household.targetTypes[item.targetType as keyof typeof dict.household.targetTypes] ??
          item.targetType,
        item.date,
        item.amount,
        item.note || '',
      ])
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div className="flex items-center gap-3">
          <label
            htmlFor="analytics-month"
            className="text-xs font-medium text-slate-600 dark:text-slate-400"
          >
            {an.reportingPeriod}
          </label>
          <input
            id="analytics-month"
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportLedgerReport}
            className={`${secondaryBtnClassName} inline-flex items-center gap-1.5 text-xs px-3 py-1.5 whitespace-nowrap shrink-0`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>{an.ledgerCsvBtn}</span>
          </button>
          <button
            type="button"
            onClick={handleExportCategoryReport}
            className={`${secondaryBtnClassName} inline-flex items-center gap-1.5 text-xs px-3 py-1.5 whitespace-nowrap shrink-0`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>{an.categoryCsvBtn}</span>
          </button>
          <button
            type="button"
            onClick={handleExportContributionsReport}
            className={`${secondaryBtnClassName} inline-flex items-center gap-1.5 text-xs px-3 py-1.5 whitespace-nowrap shrink-0`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>{an.contributionsCsvBtn}</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className={`${secondaryBtnClassName} inline-flex items-center gap-1.5 text-xs px-3 py-1.5 whitespace-nowrap shrink-0`}
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{an.printPdfBtn}</span>
          </button>
        </div>
      </div>

      {/* KPI Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label={tr(an.incomeMonthLabel, { month: selectedMonth })}
          value={formatCurrency(analytics.monthIncome, currency, locale)}
          tone="emerald"
        />
        <StatCard
          label={tr(an.expensesMonthLabel, { month: selectedMonth })}
          value={formatCurrency(analytics.monthExpense, currency, locale)}
          detail={tr(an.privateVsSharedDetail, {
            priv: formatCurrency(analytics.personalExpense, currency, locale),
            shared: formatCurrency(analytics.sharedExpense, currency, locale),
          })}
        />
        <StatCard
          label={an.dailyBurnRate}
          value={formatCurrency(analytics.dailyBurnRate, currency, locale)}
          detail={an.avgDailyOutflow}
        />
        <StatCard
          label={an.monthlySavingsRate}
          value={`${analytics.savingsRate}%`}
          detail={tr(an.netInline, {
            amount: `${analytics.net >= 0 ? '+' : ''}${formatCurrency(analytics.net, currency, locale)}`,
          })}
          tone={analytics.net >= 0 ? 'emerald' : 'amber'}
        />
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Panel className="lg:col-span-5 p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {an.expenseAllocationTitle} ({selectedMonth})
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-5">
            {tr(an.expenseAllocationSub, { month: selectedMonth })}
          </p>

          {donutSegments.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              {tr(an.noExpensesInMonth, { month: selectedMonth })}
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row items-center gap-6">
              <svg viewBox="0 0 160 160" className="w-40 h-40 shrink-0 -rotate-90">
                <circle
                  cx="80"
                  cy="80"
                  r="58"
                  fill="none"
                  strokeWidth="18"
                  className="stroke-slate-100 dark:stroke-slate-800"
                />
                {donutSegments.map((seg) => (
                  <circle
                    key={seg.name}
                    cx="80"
                    cy="80"
                    r="58"
                    fill="none"
                    stroke={seg.color}
                    strokeWidth="18"
                    strokeDasharray={seg.strokeDasharray}
                    strokeDashoffset={seg.strokeDashoffset}
                  />
                ))}
              </svg>

              <div className="flex-1 w-full space-y-2.5 text-xs">
                {donutSegments.slice(0, 6).map((seg) => (
                  <div key={seg.name} className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 truncate">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: seg.color }}
                      />
                      <span className="text-slate-700 dark:text-slate-300 truncate">
                        {seg.name}
                      </span>
                    </span>
                    <span className="font-mono-num tabular-nums text-slate-900 dark:text-slate-100 shrink-0">
                      {seg.pct}% · {formatCurrency(seg.amount, currency, locale)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Panel>

        <Panel className="lg:col-span-7 p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {an.sixMonthTrendTitle}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            {an.sixMonthTrendSub}
          </p>
          <CashflowChart
            transactions={data.transactions}
            accounts={data.accounts}
            currency={currency}
            locale={locale}
          />
        </Panel>
      </div>

      {/* Top Merchants & Household Contributions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Panel className="p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
            {tr(an.topMerchantsMonth, { month: selectedMonth })}
          </h2>
          {analytics.topMerchants.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-6">
              {an.noMerchantExpenses}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {analytics.topMerchants.map((m) => (
                <div
                  key={m.merchant}
                  className="py-2.5 flex items-center justify-between gap-4"
                >
                  <span className="text-slate-800 dark:text-slate-200 truncate">
                    {m.merchant}
                  </span>
                  <span className="font-mono-num font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {formatCurrency(m.amount, currency, locale)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel className="p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
            {an.householdContribTitle}
          </h2>
          {analytics.contributionsByMember.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-6">
              {an.noMemberContrib}
            </p>
          ) : (
            <div className="space-y-3">
              {analytics.contributionsByMember.map((m) => (
                <div
                  key={m.name}
                  className="flex items-center justify-between text-sm py-2 border-b border-slate-100 dark:border-slate-800 last:border-b-0"
                >
                  <span className="text-slate-800 dark:text-slate-200">{m.name}</span>
                  <span className="font-mono-num font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatCurrency(m.total, currency, locale)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { convertCurrency } from '../../lib/currency';
import { formatCurrency, getMonthLabel, toNumber } from '../../lib/formatters';
import { Account, Transaction } from '../../types/finance';

interface MonthlyBucket {
  monthKey: string;
  label: string;
  income: number;
  expense: number;
}

export const CashflowChart: React.FC<{
  transactions: Transaction[];
  accounts?: Account[];
  currency: string;
  locale: string;
}> = ({ transactions, accounts, currency, locale }) => {
  const { dict, formatLocale } = useLanguage();
  const effectiveLocale = formatLocale(locale);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const accCurrencyMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const acc of accounts ?? []) {
      map.set(acc.id, acc.currency || currency);
    }
    return map;
  }, [accounts, currency]);

  const buckets: MonthlyBucket[] = useMemo(() => {
    const now = new Date();
    const list: MonthlyBucket[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const monthKey = `${y}-${m}`;
      list.push({
        monthKey,
        label: getMonthLabel(monthKey, effectiveLocale),
        income: 0,
        expense: 0,
      });
    }

    const map = new Map(list.map((b) => [b.monthKey, b]));
    for (const tx of transactions) {
      if (tx.status === 'pending') continue;
      const key = tx.date?.slice(0, 7);
      const bucket = map.get(key);
      if (!bucket) continue;
      const srcCurr = accCurrencyMap.get(tx.accountId) || currency;
      const amt = convertCurrency(toNumber(tx.amount), srcCurr, currency);
      if (tx.type === 'income') bucket.income += amt;
      if (tx.type === 'expense') bucket.expense += amt;
    }
    return list;
  }, [transactions, accCurrencyMap, currency, effectiveLocale]);

  const maxVal = useMemo(() => {
    let m = 0;
    for (const b of buckets) {
      m = Math.max(m, b.income, b.expense);
    }
    return m > 0 ? m * 1.15 : 1000;
  }, [buckets]);

  const hasData = buckets.some((b) => b.income > 0 || b.expense > 0);
  const chartHeight = 200;
  const chartWidth = 560;
  const padLeft = 10;
  const padRight = 10;
  const plotW = chartWidth - padLeft - padRight;
  const groupW = plotW / buckets.length;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
        <div className="flex items-center gap-5 text-xs text-slate-600 dark:text-slate-400">
          <span className="inline-flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600 dark:bg-emerald-500" />
            <span>{dict.charts.income}</span>
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#0F2942] dark:bg-slate-400" />
            <span>{dict.charts.expenses}</span>
          </span>
        </div>

        {hoveredIdx !== null && buckets[hoveredIdx] && (
          <div className="text-xs text-slate-700 dark:text-slate-300 tabular-nums font-mono-num">
            {buckets[hoveredIdx].label}: +{formatCurrency(buckets[hoveredIdx].income, currency, effectiveLocale)} / -
            {formatCurrency(buckets[hoveredIdx].expense, currency, effectiveLocale)}
          </div>
        )}
      </div>

      {!hasData ? (
        <div className="h-[220px] flex items-center justify-center text-sm text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg px-4 text-center">
          {dict.charts.noHistoryChart}
        </div>
      ) : (
        <div className="w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${chartWidth} ${chartHeight + 30}`}
            className="w-full h-56 min-w-[420px]"
            role="img"
            aria-label={dict.charts.cashflowChartAria}
          >
            {[0.25, 0.5, 0.75, 1].map((tick) => {
              const y = chartHeight - chartHeight * tick;
              return (
                <line
                  key={tick}
                  x1={padLeft}
                  x2={chartWidth - padRight}
                  y1={y}
                  y2={y}
                  className="stroke-slate-200 dark:stroke-slate-800"
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
              );
            })}
            <line
              x1={padLeft}
              x2={chartWidth - padRight}
              y1={chartHeight}
              y2={chartHeight}
              className="stroke-slate-300 dark:stroke-slate-700"
              strokeWidth={1}
            />

            {buckets.map((b, i) => {
              const cx = padLeft + i * groupW + groupW / 2;
              const barW = 18;
              const gap = 5;
              const incH = Math.max(2, (b.income / maxVal) * (chartHeight - 12));
              const expH = Math.max(2, (b.expense / maxVal) * (chartHeight - 12));

              return (
                <g
                  key={b.monthKey}
                  onMouseEnter={() => setHoveredIdx(i)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className="cursor-pointer"
                >
                  <rect
                    x={cx - barW - gap / 2}
                    y={b.income > 0 ? chartHeight - incH : chartHeight - 2}
                    width={barW}
                    height={b.income > 0 ? incH : 2}
                    rx={3}
                    className={`transition-opacity ${
                      hoveredIdx !== null && hoveredIdx !== i
                        ? 'opacity-45'
                        : 'opacity-100'
                    } fill-emerald-600 dark:fill-emerald-500`}
                  />
                  <rect
                    x={cx + gap / 2}
                    y={b.expense > 0 ? chartHeight - expH : chartHeight - 2}
                    width={barW}
                    height={b.expense > 0 ? expH : 2}
                    rx={3}
                    className={`transition-opacity ${
                      hoveredIdx !== null && hoveredIdx !== i
                        ? 'opacity-45'
                        : 'opacity-100'
                    } fill-[#0F2942] dark:fill-slate-400`}
                  />
                  <text
                    x={cx}
                    y={chartHeight + 20}
                    textAnchor="middle"
                    className="fill-slate-500 dark:fill-slate-400 text-[11px] font-medium"
                  >
                    {b.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
};

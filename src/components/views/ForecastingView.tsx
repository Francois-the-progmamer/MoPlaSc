import React, { useMemo, useState } from 'react';
import { RotateCcw, ShieldAlert, SlidersHorizontal } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { getCurrencyScaleConfig } from '../../lib/currency';
import {
  ForecastHorizon,
  runForecastProjection,
  WhatIfParams,
} from '../../lib/forecasting';
import { formatCompactCurrency, formatCurrency, toNumber } from '../../lib/formatters';
import { isSummarizedTransaction } from '../../lib/reconciliation';
import { WorkspaceData } from '../../types/finance';
import {
  FieldLabel,
  inputClassName,
  Panel,
  secondaryBtnClassName,
  StatCard,
} from '../ui/Primitives';

const HORIZON_IDS: ForecastHorizon[] = ['30d', '90d', '6m', '1y', '3y', '5y'];

const DEFAULT_WHAT_IF: WhatIfParams = {
  monthlyIncomeDelta: 0,
  monthlyExpenseDelta: 0,
  extraMonthlySavings: 0,
  oneTimeEventAmount: 0,
  oneTimeEventMonth: 3,
  annualYieldPct: 5,
  annualInflationPct: 2.5,
};

export const ForecastingView: React.FC<{ data: WorkspaceData }> = ({ data }) => {
  const { dict, tr, formatLocale } = useLanguage();
  const currency = data.profile.currency || data.household.baseCurrency || 'RWF';
  const locale = formatLocale(data.profile.locale);

  const [horizon, setHorizon] = useState<ForecastHorizon>('1y');
  const [chartMode, setChartMode] = useState<'networth' | 'cashflow'>('networth');
  const [whatIf, setWhatIf] = useState<WhatIfParams>(DEFAULT_WHAT_IF);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const scale = useMemo(() => getCurrencyScaleConfig(currency), [currency]);

  const { baseline, points } = useMemo(
    () =>
      runForecastProjection(data, horizon, whatIf, {
        locale,
        todayLabel: dict.common.today,
        weekPrefix: dict.common.weekShortPrefix,
      }),
    [data, horizon, whatIf, locale, dict.common.today, dict.common.weekShortPrefix]
  );

  const finalPoint = points[points.length - 1];
  const activePoint = hoveredIdx !== null ? points[hoveredIdx] ?? finalPoint : finalPoint;

  const { minY, maxY, cfMin, cfMax } = useMemo(() => {
    let min = Infinity;
    let max = -Infinity;
    let cMin = 0;
    let cMax = 0;
    for (const p of points) {
      min = Math.min(
        min,
        p.conservativeNetWorth,
        p.expectedNetWorth,
        p.optimisticNetWorth,
        p.whatIfNetWorth
      );
      max = Math.max(
        max,
        p.conservativeNetWorth,
        p.expectedNetWorth,
        p.optimisticNetWorth,
        p.whatIfNetWorth
      );
      cMin = Math.min(cMin, p.conservativeCashflow, p.expectedCashflow, p.whatIfCashflow);
      cMax = Math.max(cMax, p.optimisticCashflow, p.expectedCashflow, p.whatIfCashflow);
    }
    const nwBounds =
      min === max
        ? { minY: min - 1000, maxY: max + 1000 }
        : { minY: min - (max - min) * 0.12, maxY: max + (max - min) * 0.12 };
    const cfPad = Math.max(100, (cMax - cMin) * 0.15);
    return {
      ...nwBounds,
      cfMin: cMin - cfPad,
      cfMax: cMax + cfPad,
    };
  }, [points]);

  const width = 760;
  const height = 270;
  const padL = 68;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xFor = (i: number) =>
    padL + (points.length <= 1 ? 0 : (i / (points.length - 1)) * plotW);
  const yFor = (val: number) =>
    padT + plotH - ((val - minY) / Math.max(1, maxY - minY)) * plotH;
  const yForCf = (val: number) =>
    padT + plotH - ((val - cfMin) / Math.max(1, cfMax - cfMin)) * plotH;

  const buildPath = (getter: (p: (typeof points)[number]) => number) =>
    points
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(getter(p)).toFixed(1)}`)
      .join(' ');

  const whatIfDelta = finalPoint.whatIfNetWorth - finalPoint.expectedNetWorth;
  const monthlyCashflowWhatIf =
    baseline.monthlyNet +
    whatIf.monthlyIncomeDelta -
    whatIf.monthlyExpenseDelta +
    whatIf.extraMonthlySavings;

  return (
    <div className="space-y-6">
      {/* Top Baseline & Scenario Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label={dict.forecasting.startingNetWorth}
          value={formatCurrency(baseline.startingNetWorth, currency, locale)}
          detail={tr(dict.forecasting.monthlyBaselineDetail, {
            amount: `${baseline.monthlyNet >= 0 ? '+' : ''}${formatCurrency(baseline.monthlyNet, currency, locale)}`,
          })}
        />
        <StatCard
          label={dict.forecasting.conservativeCardLabel}
          value={formatCurrency(finalPoint.conservativeNetWorth, currency, locale)}
          detail={tr(dict.forecasting.atHorizon, {
            horizon: dict.forecasting.horizonsDaily[horizon],
          })}
          tone="amber"
        />
        <StatCard
          label={dict.forecasting.expectedCardLabel}
          value={formatCurrency(finalPoint.expectedNetWorth, currency, locale)}
          detail={dict.forecasting.expectedDetail}
          tone="emerald"
        />
        <StatCard
          label={dict.forecasting.whatIfCardLabel}
          value={formatCurrency(finalPoint.whatIfNetWorth, currency, locale)}
          detail={tr(dict.forecasting.vsExpected, {
            delta: `${whatIfDelta >= 0 ? '+' : ''}${formatCurrency(whatIfDelta, currency, locale)}`,
          })}
          tone={whatIfDelta >= 0 ? 'emerald' : 'crimson'}
        />
      </div>

      {/* Horizon Selector + Multi-Scenario Chart */}
      <Panel className="p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {chartMode === 'networth'
                ? dict.forecasting.chartTitle
                : dict.forecasting.projectedPeriodCashFlow}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {chartMode === 'networth'
                ? dict.forecasting.netWorthPathSubtitle
                : dict.forecasting.cashFlowPathSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setChartMode('networth')}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  chartMode === 'networth'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {dict.forecasting.modeNetWorth}
              </button>
              <button
                type="button"
                onClick={() => setChartMode('cashflow')}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  chartMode === 'cashflow'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {dict.forecasting.modeCashFlow}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              {HORIZON_IDS.map((hId) => (
                <button
                  key={hId}
                  type="button"
                  onClick={() => {
                    setHorizon(hId);
                    setHoveredIdx(null);
                  }}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    horizon === hId
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {dict.forecasting.horizonsDaily[hId]}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Legend & Hover Readout */}
        <div className="flex flex-wrap items-center justify-between gap-4 mb-3 text-xs">
          {chartMode === 'networth' ? (
            <div className="flex flex-wrap items-center gap-4 text-slate-600 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-amber-500 inline-block" />
                {dict.charts.conservative}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-[#0F2942] dark:bg-slate-200 inline-block" />
                {dict.charts.expected}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-emerald-600 dark:bg-emerald-400 inline-block" />
                {dict.charts.optimistic}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 border-t-2 border-dashed border-sky-600 dark:border-sky-400 inline-block" />
                {dict.charts.whatIf}
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-4 text-slate-600 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#0F2942] dark:bg-slate-300 inline-block" />
                {dict.forecasting.expectedCashFlow}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-sky-600 dark:bg-sky-400 inline-block" />
                {dict.forecasting.whatIfCashFlow}
              </span>
            </div>
          )}

          <div className="font-mono-num tabular-nums text-slate-700 dark:text-slate-300">
            {activePoint.label} ({activePoint.date}):{' '}
            {chartMode === 'networth' ? (
              <>
                {dict.forecasting.expShort}{' '}
                <strong>
                  {formatCompactCurrency(activePoint.expectedNetWorth, currency, locale)}
                </strong>{' '}
                · {dict.charts.whatIf}{' '}
                <strong className="text-sky-700 dark:text-sky-400">
                  {formatCompactCurrency(activePoint.whatIfNetWorth, currency, locale)}
                </strong>
              </>
            ) : (
              <>
                {dict.forecasting.expFlowShort}{' '}
                <strong>
                  {activePoint.expectedCashflow >= 0 ? '+' : ''}
                  {formatCompactCurrency(activePoint.expectedCashflow, currency, locale)}
                </strong>{' '}
                · {dict.forecasting.whatIfFlowShort}{' '}
                <strong className="text-sky-700 dark:text-sky-400">
                  {activePoint.whatIfCashflow >= 0 ? '+' : ''}
                  {formatCompactCurrency(activePoint.whatIfCashflow, currency, locale)}
                </strong>
              </>
            )}
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-72 min-w-[540px]"
            onMouseLeave={() => setHoveredIdx(null)}
          >
            {[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const val =
                chartMode === 'networth'
                  ? minY + (maxY - minY) * t
                  : cfMin + (cfMax - cfMin) * t;
              const y = chartMode === 'networth' ? yFor(val) : yForCf(val);
              return (
                <g key={t}>
                  <line
                    x1={padL}
                    x2={width - padR}
                    y1={y}
                    y2={y}
                    className="stroke-slate-200 dark:stroke-slate-800"
                    strokeDasharray="3 3"
                    strokeWidth={1}
                  />
                  <text
                    x={padL - 8}
                    y={y + 4}
                    textAnchor="end"
                    className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
                  >
                    {formatCompactCurrency(val, currency, locale)}
                  </text>
                </g>
              );
            })}

            {chartMode === 'networth' ? (
              <>
                <path
                  d={buildPath((p) => p.conservativeNetWorth)}
                  fill="none"
                  stroke="#D97706"
                  strokeWidth={2}
                />
                <path
                  d={buildPath((p) => p.expectedNetWorth)}
                  fill="none"
                  className="stroke-[#0F2942] dark:stroke-slate-200"
                  strokeWidth={2.5}
                />
                <path
                  d={buildPath((p) => p.optimisticNetWorth)}
                  fill="none"
                  stroke="#059669"
                  strokeWidth={2}
                />
                <path
                  d={buildPath((p) => p.whatIfNetWorth)}
                  fill="none"
                  stroke="#0284C7"
                  strokeWidth={2.25}
                  strokeDasharray="5 4"
                />
              </>
            ) : (
              <>
                <line
                  x1={padL}
                  x2={width - padR}
                  y1={yForCf(0)}
                  y2={yForCf(0)}
                  className="stroke-slate-400 dark:stroke-slate-600"
                  strokeWidth={1}
                />
                {points.slice(1).map((p) => {
                  const zeroY = yForCf(0);
                  const stepSlotW = plotW / Math.max(1, points.length - 1);
                  const barW = Math.max(2, Math.min(12, stepSlotW * 0.34));
                  const cx = xFor(p.index);

                  const expY = yForCf(p.expectedCashflow);
                  const wiY = yForCf(p.whatIfCashflow);
                  return (
                    <g key={p.index}>
                      <rect
                        x={cx - barW - 1}
                        y={Math.min(zeroY, expY)}
                        width={barW}
                        height={Math.max(1, Math.abs(zeroY - expY))}
                        rx={1.5}
                        className="fill-[#0F2942] dark:fill-slate-300 opacity-85"
                      />
                      <rect
                        x={cx + 1}
                        y={Math.min(zeroY, wiY)}
                        width={barW}
                        height={Math.max(1, Math.abs(zeroY - wiY))}
                        rx={1.5}
                        fill="#0284C7"
                        opacity={0.9}
                      />
                    </g>
                  );
                })}
              </>
            )}

            {/* X-axis sample labels */}
            {points
              .filter(
                (_, i) =>
                  i === 0 ||
                  i === points.length - 1 ||
                  i % Math.max(1, Math.floor(points.length / 5)) === 0
              )
              .map((p) => (
                <text
                  key={p.index}
                  x={xFor(p.index)}
                  y={height - 10}
                  textAnchor="middle"
                  className="fill-slate-500 dark:fill-slate-400 text-[10px]"
                >
                  {p.label}
                </text>
              ))}

            {/* Hover guide */}
            {hoveredIdx !== null && points[hoveredIdx] && (
              <line
                x1={xFor(hoveredIdx)}
                x2={xFor(hoveredIdx)}
                y1={padT}
                y2={height - padB}
                className="stroke-slate-400 dark:stroke-slate-600"
                strokeWidth={1}
              />
            )}

            {/* Invisible hover hit columns */}
            {points.map((p, i) => {
              const colW = plotW / Math.max(1, points.length);
              return (
                <rect
                  key={p.index}
                  x={xFor(i) - colW / 2}
                  y={padT}
                  width={colW}
                  height={plotH}
                  fill="transparent"
                  onMouseEnter={() => setHoveredIdx(i)}
                  className="cursor-crosshair"
                />
              );
            })}
          </svg>
        </div>
      </Panel>

      {/* What-If Simulator & Goal Impact */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Panel className="lg:col-span-7 p-6">
          <div className="flex items-center justify-between gap-4 mb-5">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {dict.forecasting.controlsTitle}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setWhatIf(DEFAULT_WHAT_IF)}
              className={`${secondaryBtnClassName} inline-flex items-center gap-1.5 text-xs px-3 py-1.5`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{dict.forecasting.resetBtn}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <FieldLabel>
                {dict.forecasting.monthlyIncomeDelta} (
                {whatIf.monthlyIncomeDelta >= 0 ? '+' : ''}
                {formatCurrency(whatIf.monthlyIncomeDelta, currency, locale)})
              </FieldLabel>
              <input
                type="range"
                min={-scale.incomeMax}
                max={scale.incomeMax}
                step={scale.incomeStep}
                value={whatIf.monthlyIncomeDelta}
                onChange={(e) =>
                  setWhatIf((w) => ({
                    ...w,
                    monthlyIncomeDelta: Number(e.target.value),
                  }))
                }
                className="w-full accent-emerald-600"
              />
            </div>

            <div>
              <FieldLabel>
                {dict.forecasting.monthlyExpenseDelta} (
                {whatIf.monthlyExpenseDelta >= 0 ? '+' : ''}
                {formatCurrency(whatIf.monthlyExpenseDelta, currency, locale)})
              </FieldLabel>
              <input
                type="range"
                min={-scale.savingsMax}
                max={scale.savingsMax}
                step={scale.savingsStep}
                value={whatIf.monthlyExpenseDelta}
                onChange={(e) =>
                  setWhatIf((w) => ({
                    ...w,
                    monthlyExpenseDelta: Number(e.target.value),
                  }))
                }
                className="w-full accent-[#0F2942] dark:accent-emerald-500"
              />
            </div>

            <div>
              <FieldLabel>
                {tr(dict.forecasting.extraSavingsDebtPaydown, {
                  amount: formatCurrency(whatIf.extraMonthlySavings, currency, locale),
                })}
              </FieldLabel>
              <input
                type="range"
                min="0"
                max={scale.savingsMax}
                step={scale.savingsStep}
                value={whatIf.extraMonthlySavings}
                onChange={(e) =>
                  setWhatIf((w) => ({
                    ...w,
                    extraMonthlySavings: Number(e.target.value),
                  }))
                }
                className="w-full accent-emerald-600"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel htmlFor="wi-yield">
                  {dict.forecasting.annualYieldPct}
                </FieldLabel>
                <input
                  id="wi-yield"
                  type="number"
                  step="0.5"
                  min="0"
                  max="15"
                  value={whatIf.annualYieldPct}
                  onChange={(e) =>
                    setWhatIf((w) => ({
                      ...w,
                      annualYieldPct: Number(e.target.value) || 0,
                    }))
                  }
                  className={`${inputClassName} font-mono-num`}
                />
              </div>
              <div>
                <FieldLabel htmlFor="wi-inf">
                  {dict.forecasting.inflationShort}
                </FieldLabel>
                <input
                  id="wi-inf"
                  type="number"
                  step="0.5"
                  min="0"
                  max="12"
                  value={whatIf.annualInflationPct}
                  onChange={(e) =>
                    setWhatIf((w) => ({
                      ...w,
                      annualInflationPct: Number(e.target.value) || 0,
                    }))
                  }
                  className={`${inputClassName} font-mono-num`}
                />
              </div>
            </div>

            <div>
              <FieldLabel htmlFor="wi-event">
                {dict.forecasting.oneTimeWindfallLabel}
              </FieldLabel>
              <input
                id="wi-event"
                type="number"
                step={scale.oneTimeStep}
                value={whatIf.oneTimeEventAmount}
                onChange={(e) =>
                  setWhatIf((w) => ({
                    ...w,
                    oneTimeEventAmount: Number(e.target.value) || 0,
                  }))
                }
                className={`${inputClassName} font-mono-num`}
              />
            </div>

            <div>
              <FieldLabel htmlFor="wi-event-month">
                {dict.forecasting.eventOffsetLabel}
              </FieldLabel>
              <input
                id="wi-event-month"
                type="number"
                min="1"
                max="60"
                value={whatIf.oneTimeEventMonth}
                onChange={(e) =>
                  setWhatIf((w) => ({
                    ...w,
                    oneTimeEventMonth: Math.max(1, Number(e.target.value) || 1),
                  }))
                }
                className={`${inputClassName} font-mono-num`}
              />
            </div>
          </div>
        </Panel>

        <Panel className="lg:col-span-5 p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {dict.forecasting.readinessTitle}
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {dict.forecasting.simulatedMonthlySurplus}{' '}
            <strong className="font-mono-num text-slate-900 dark:text-slate-100">
              {monthlyCashflowWhatIf >= 0 ? '+' : ''}
              {formatCurrency(monthlyCashflowWhatIf, currency, locale)}/{dict.common.monthAbbr}
            </strong>
          </p>

          <div className="mt-5 space-y-3 text-xs">
            <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-600 dark:text-slate-400">
                {dict.forecasting.optimisticEnd}
              </span>
              <span className="font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                {formatCurrency(finalPoint.optimisticNetWorth, currency, locale)}
              </span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-600 dark:text-slate-400">
                {dict.forecasting.expectedEnd}
              </span>
              <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                {formatCurrency(finalPoint.expectedNetWorth, currency, locale)}
              </span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-600 dark:text-slate-400">
                {dict.forecasting.conservativeEnd}
              </span>
              <span className="font-mono-num font-semibold text-amber-700 dark:text-amber-400">
                {formatCurrency(finalPoint.conservativeNetWorth, currency, locale)}
              </span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-600 dark:text-slate-400">
                {dict.forecasting.whatIfEnd}
              </span>
              <span className="font-mono-num font-semibold text-sky-700 dark:text-sky-400">
                {formatCurrency(finalPoint.whatIfNetWorth, currency, locale)}
              </span>
            </div>
          </div>

          {data.goals.length > 0 && (
            <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mb-3">
                {dict.forecasting.goalTimelineTitle}
              </div>
              <div className="space-y-2.5">
                {data.goals.slice(0, 3).map((g) => {
                  const remaining = Math.max(
                    0,
                    toNumber(g.targetAmount) - toNumber(g.currentAmount)
                  );
                  const monthsNeeded =
                    remaining === 0
                      ? 0
                      : monthlyCashflowWhatIf > 0
                        ? Math.ceil(remaining / monthlyCashflowWhatIf)
                        : null;
                  return (
                    <div
                      key={g.id}
                      className="flex items-center justify-between text-xs"
                    >
                      <span className="text-slate-700 dark:text-slate-300 truncate max-w-[180px]">
                        {g.title}
                      </span>
                      <span className="font-mono-num text-slate-500 dark:text-slate-400">
                        {remaining === 0
                          ? dict.forecasting.funded
                          : monthsNeeded !== null
                            ? tr(dict.forecasting.monthsLeftSummary, {
                                months: monthsNeeded,
                                mo: dict.common.monthAbbr,
                                remaining: formatCompactCurrency(remaining, currency, locale),
                              })
                            : dict.forecasting.positiveCashflowNeeded}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </Panel>
      </div>

      {(data.transactions.some(isSummarizedTransaction) ||
        data.accounts.some((a) => !a.lastVerifiedAt)) && (
        <Panel className="px-4 py-3 flex items-start sm:items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
          <ShieldAlert className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5 sm:mt-0" />
          <span>{dict.smartManual.manualEstimateNotice}</span>
        </Panel>
      )}
    </div>
  );
};

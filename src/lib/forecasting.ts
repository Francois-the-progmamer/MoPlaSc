import { convertCurrency } from './currency.ts';
import { toNumber } from './formatters.ts';
import type { WorkspaceData } from '../types/finance.ts';

export type ForecastHorizon = '30d' | '90d' | '6m' | '1y' | '3y' | '5y';
export type ScenarioKey = 'conservative' | 'expected' | 'optimistic';

export interface WhatIfParams {
  monthlyIncomeDelta: number;
  monthlyExpenseDelta: number;
  extraMonthlySavings: number;
  oneTimeEventAmount: number;
  oneTimeEventMonth: number;
  annualYieldPct: number;
  annualInflationPct: number;
}

export interface ForecastPoint {
  index: number;
  date: string;
  label: string;
  conservativeNetWorth: number;
  expectedNetWorth: number;
  optimisticNetWorth: number;
  whatIfNetWorth: number;
  conservativeCashflow: number;
  expectedCashflow: number;
  optimisticCashflow: number;
  whatIfCashflow: number;
}

export interface BaselineMetrics {
  startingAssets: number;
  startingDebt: number;
  startingNetWorth: number;
  monthlyIncome: number;
  monthlyExpenses: number;
  monthlyBills: number;
  monthlyNet: number;
}

function monthlyEquivalentMultiplier(frequency: string | null | undefined): number {
  switch (frequency) {
    case 'weekly':
      return 52 / 12;
    case 'biweekly':
      return 26 / 12;
    case 'quarterly':
      return 1 / 3;
    case 'yearly':
      return 1 / 12;
    default:
      return 1;
  }
}

export function deriveBaselineMetrics(data: WorkspaceData): BaselineMetrics {
  const targetCurrency = data.profile.currency || data.household.baseCurrency || 'RWF';
  const accCurrencyMap = new Map(
    data.accounts.map((a) => [a.id, a.currency || targetCurrency])
  );

  let startingAssets = 0;
  let startingDebt = 0;
  for (const acc of data.accounts) {
    const bal = convertCurrency(
      toNumber(acc.balance),
      acc.currency || targetCurrency,
      targetCurrency
    );
    if (acc.type === 'credit') startingDebt += bal;
    else startingAssets += bal;
  }

  // Average last 3 months of real transactions (or current month / budgets / bills fallback)
  const now = new Date();
  const recentMonths = new Set<string>();
  for (let i = 0; i < 3; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    recentMonths.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }

  const monthIncomeMap = new Map<string, number>();
  const monthExpenseMap = new Map<string, number>();

  for (const tx of data.transactions) {
    if (tx.status === 'pending') continue;
    const mk = tx.date.slice(0, 7);
    if (!recentMonths.has(mk)) continue;
    const srcCurr = accCurrencyMap.get(tx.accountId) || targetCurrency;
    const amt = convertCurrency(toNumber(tx.amount), srcCurr, targetCurrency);
    if (tx.type === 'income') {
      monthIncomeMap.set(mk, (monthIncomeMap.get(mk) ?? 0) + amt);
    } else if (tx.type === 'expense') {
      monthExpenseMap.set(mk, (monthExpenseMap.get(mk) ?? 0) + amt);
    }
  }

  const activeIncMonths = Math.max(1, monthIncomeMap.size);
  const activeExpMonths = Math.max(1, monthExpenseMap.size);

  const avgTxIncome =
    Array.from(monthIncomeMap.values()).reduce((a, b) => a + b, 0) / activeIncMonths;
  const avgTxExpense =
    Array.from(monthExpenseMap.values()).reduce((a, b) => a + b, 0) / activeExpMonths;

  const activeBills = data.bills.filter((b) => b.isActive !== false);
  const monthlyBills = activeBills.reduce(
    (sum, b) => sum + toNumber(b.amount) * monthlyEquivalentMultiplier(b.frequency),
    0
  );
  const budgetedExpenses = data.categories
    .filter((c) => c.type === 'expense')
    .reduce((sum, c) => sum + toNumber(c.monthlyLimit), 0);
  const targetIncome = toNumber(data.household.monthlyIncomeTarget);

  const monthlyIncome = avgTxIncome > 0 ? avgTxIncome : targetIncome;
  const monthlyExpenses =
    avgTxExpense > 0
      ? avgTxExpense
      : Math.max(monthlyBills, budgetedExpenses);

  return {
    startingAssets,
    startingDebt,
    startingNetWorth: startingAssets - startingDebt,
    monthlyIncome,
    monthlyExpenses,
    monthlyBills,
    monthlyNet: monthlyIncome - monthlyExpenses,
  };
}

function getHorizonConfig(horizon: ForecastHorizon): {
  steps: number;
  stepDays: number;
  granularity: 'day' | 'week' | 'month';
} {
  switch (horizon) {
    case '30d':
      return { steps: 30, stepDays: 1, granularity: 'day' };
    case '90d':
      return { steps: 90, stepDays: 1, granularity: 'day' };
    case '6m':
      return { steps: 26, stepDays: 7, granularity: 'week' };
    case '1y':
      return { steps: 12, stepDays: 30.4375, granularity: 'month' };
    case '3y':
      return { steps: 36, stepDays: 30.4375, granularity: 'month' };
    case '5y':
      return { steps: 60, stepDays: 30.4375, granularity: 'month' };
  }
}

export function runForecastProjection(
  data: WorkspaceData,
  horizon: ForecastHorizon,
  whatIf: WhatIfParams,
  options?: { locale?: string; todayLabel?: string; weekPrefix?: string }
): { baseline: BaselineMetrics; points: ForecastPoint[] } {
  const baseline = deriveBaselineMetrics(data);
  const cfg = getHorizonConfig(horizon);
  const today = new Date();
  const fmtLocale = options?.locale || 'en-US';
  const todayLabel = options?.todayLabel || 'Today';
  const weekPrefix = options?.weekPrefix || 'W';

  const nonBillMonthlyExpenses = Math.max(
    0,
    baseline.monthlyExpenses - baseline.monthlyBills
  );

  // Scenario parameters
  const scenarios = {
    conservative: {
      incomeMult: 0.92,
      expenseMult: 1.08,
      annualYield: 0.02,
      annualInflation: 0.04,
      extraMonthly: 0,
      oneTimeAmt: 0,
      oneTimeMonth: 0,
    },
    expected: {
      incomeMult: 1.0,
      expenseMult: 1.0,
      annualYield: 0.05,
      annualInflation: 0.025,
      extraMonthly: 0,
      oneTimeAmt: 0,
      oneTimeMonth: 0,
    },
    optimistic: {
      incomeMult: 1.06,
      expenseMult: 0.94,
      annualYield: 0.075,
      annualInflation: 0.02,
      extraMonthly: 0,
      oneTimeAmt: 0,
      oneTimeMonth: 0,
    },
    whatIf: {
      incomeMult: 1.0,
      expenseMult: 1.0,
      annualYield: whatIf.annualYieldPct / 100,
      annualInflation: whatIf.annualInflationPct / 100,
      extraMonthly: whatIf.extraMonthlySavings,
      oneTimeAmt: whatIf.oneTimeEventAmount,
      oneTimeMonth: whatIf.oneTimeEventMonth,
      incomeDelta: whatIf.monthlyIncomeDelta,
      expenseDelta: whatIf.monthlyExpenseDelta,
    },
  };

  let nwConservative = baseline.startingNetWorth;
  let nwExpected = baseline.startingNetWorth;
  let nwOptimistic = baseline.startingNetWorth;
  let nwWhatIf = baseline.startingNetWorth;

  const points: ForecastPoint[] = [];

  const safeDateFmt = (d: Date, opts: Intl.DateTimeFormatOptions) => {
    try {
      return d.toLocaleDateString(fmtLocale, opts);
    } catch {
      return d.toLocaleDateString('en-US', opts);
    }
  };

  for (let step = 0; step <= cfg.steps; step++) {
    const pointDate = new Date(today);
    if (cfg.granularity === 'month') {
      pointDate.setMonth(today.getMonth() + step);
    } else {
      pointDate.setDate(today.getDate() + step * cfg.stepDays);
    }

    const isoDate = pointDate.toISOString().slice(0, 10);
    const label =
      cfg.granularity === 'day'
        ? safeDateFmt(pointDate, { month: 'short', day: 'numeric' })
        : cfg.granularity === 'week'
          ? `${weekPrefix}${step} (${safeDateFmt(pointDate, { month: 'short', day: 'numeric' })})`
          : safeDateFmt(pointDate, { month: 'short', year: '2-digit' });

    if (step === 0) {
      points.push({
        index: 0,
        date: isoDate,
        label: todayLabel,
        conservativeNetWorth: Math.round(nwConservative),
        expectedNetWorth: Math.round(nwExpected),
        optimisticNetWorth: Math.round(nwOptimistic),
        whatIfNetWorth: Math.round(nwWhatIf),
        conservativeCashflow: 0,
        expectedCashflow: 0,
        optimisticCashflow: 0,
        whatIfCashflow: 0,
      });
      continue;
    }

    const yearsElapsed = (step * cfg.stepDays) / 365;
    const stepFractionOfMonth = cfg.granularity === 'month' ? 1 : cfg.stepDays / 30.4375;

    // For daily granularity, apply scheduled active bills matching their cadence on this date
    let stepBills = baseline.monthlyBills * stepFractionOfMonth;
    if (cfg.granularity === 'day' && data.bills.length > 0) {
      const dom = pointDate.getDate();
      const dow = pointDate.getDay();
      const month = pointDate.getMonth();
      stepBills = data.bills
        .filter((b) => {
          if (b.isActive === false) return false;
          switch (b.frequency) {
            case 'weekly':
              return dow === b.dueDay % 7;
            case 'biweekly':
              return step % 14 === b.dueDay % 14;
            case 'quarterly': {
              const anchorMonth = b.nextDueDate ? new Date(b.nextDueDate).getMonth() : 0;
              return b.dueDay === dom && month % 3 === anchorMonth % 3;
            }
            case 'yearly': {
              const anchorMonth = b.nextDueDate ? new Date(b.nextDueDate).getMonth() : 0;
              return b.dueDay === dom && month === anchorMonth;
            }
            default:
              return b.dueDay === dom;
          }
        })
        .reduce((s, b) => s + toNumber(b.amount), 0);
    }

    // Helper to advance a single scenario balance
    const advance = (
      currentNw: number,
      s: {
        incomeMult: number;
        expenseMult: number;
        annualYield: number;
        annualInflation: number;
        extraMonthly: number;
        incomeDelta?: number;
        expenseDelta?: number;
      }
    ) => {
      const inflationFactor = Math.pow(1 + s.annualInflation, yearsElapsed);
      const stepIncome =
        Math.max(0, baseline.monthlyIncome * s.incomeMult + (s.incomeDelta ?? 0)) *
        stepFractionOfMonth;
      const stepNonBill =
        Math.max(
          0,
          nonBillMonthlyExpenses * s.expenseMult * inflationFactor +
            (s.expenseDelta ?? 0)
        ) * stepFractionOfMonth;
      const stepExpense = stepNonBill + stepBills * s.expenseMult * inflationFactor;
      const stepExtra = s.extraMonthly * stepFractionOfMonth;

      const netCashflow = stepIncome - stepExpense + stepExtra;
      const periodYieldRate =
        currentNw > 0
          ? Math.pow(1 + s.annualYield, cfg.stepDays / 365) - 1
          : 0;
      const nextNw = currentNw * (1 + periodYieldRate) + netCashflow;
      return { nextNw, netCashflow };
    };

    const cRes = advance(nwConservative, scenarios.conservative);
    const eRes = advance(nwExpected, scenarios.expected);
    const oRes = advance(nwOptimistic, scenarios.optimistic);
    const wRes = advance(nwWhatIf, scenarios.whatIf);

    nwConservative = cRes.nextNw;
    nwExpected = eRes.nextNw;
    nwOptimistic = oRes.nextNw;
    nwWhatIf = wRes.nextNw;

    let stepOneTime = 0;
    // Apply one-time event in What-If when crossing the target month
    const approxMonth = Math.ceil((step * cfg.stepDays) / 30.4375);
    const prevApproxMonth = Math.ceil(((step - 1) * cfg.stepDays) / 30.4375);
    if (
      whatIf.oneTimeEventAmount !== 0 &&
      whatIf.oneTimeEventMonth > 0 &&
      approxMonth >= whatIf.oneTimeEventMonth &&
      prevApproxMonth < whatIf.oneTimeEventMonth
    ) {
      stepOneTime = whatIf.oneTimeEventAmount;
      nwWhatIf += stepOneTime;
    }

    points.push({
      index: step,
      date: isoDate,
      label,
      conservativeNetWorth: Math.round(nwConservative),
      expectedNetWorth: Math.round(nwExpected),
      optimisticNetWorth: Math.round(nwOptimistic),
      whatIfNetWorth: Math.round(nwWhatIf),
      conservativeCashflow: Math.round(cRes.netCashflow),
      expectedCashflow: Math.round(eRes.netCashflow),
      optimisticCashflow: Math.round(oRes.netCashflow),
      whatIfCashflow: Math.round(wRes.netCashflow + stepOneTime),
    });
  }

  return { baseline, points };
}

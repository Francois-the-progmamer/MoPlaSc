import { convertCurrency } from './currency.ts';
import type {
  Account,
  Debt,
  Reservation,
  Transaction,
} from '../types/finance.ts';

function toNumericAmount(value: string | number | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export interface WorkspaceFinancialPosition {
  displayCurrency: string;
  assets: number;
  liabilities: number;
  netWorth: number;
  activeReserved: number;
  availableLiquidFunds: number;
  owedToMe: number;
  owedByMe: number;
  openDebtsCount: number;
  monthlyIncome: number;
  monthlyExpenses: number;
  pendingInflows: number;
  pendingOutflows: number;
  pendingCount: number;
  netCashflow: number;
  savingsRate: number;
  categorySpend: Map<number, number>;
}

/**
 * Entry-method-agnostic financial position calculation engine.
 * Processes standardized accounts, reservations, debts, and transactions identically
 * whether created via manual entry, batch entry, file import, or future Phase 2 connectors.
 */
export function computeWorkspacePosition(
  input: {
    accounts: Pick<Account, 'id' | 'type' | 'balance' | 'currency'>[];
    reservations: Pick<Reservation, 'accountId' | 'amount' | 'status'>[];
    debts: Pick<Debt, 'direction' | 'status' | 'remainingAmount' | 'currency'>[];
    transactions: Pick<
      Transaction,
      'accountId' | 'categoryId' | 'type' | 'amount' | 'date' | 'status' | 'transferDirection'
    >[];
    displayCurrency: string;
  },
  monthKey: string
): WorkspaceFinancialPosition {
  const displayCurrency = input.displayCurrency || 'RWF';
  const accountCurrencyMap = new Map(
    input.accounts.map((a) => [a.id, a.currency || displayCurrency])
  );

  let assets = 0;
  let liabilities = 0;
  for (const acc of input.accounts) {
    const bal = convertCurrency(
      toNumericAmount(acc.balance),
      acc.currency || displayCurrency,
      displayCurrency
    );
    if (acc.type === 'credit') {
      liabilities += bal;
    } else {
      assets += bal;
    }
  }

  const activeReserved = input.reservations
    .filter((r) => r.status === 'active')
    .reduce(
      (sum, r) =>
        sum +
        convertCurrency(
          toNumericAmount(r.amount),
          accountCurrencyMap.get(r.accountId) || displayCurrency,
          displayCurrency
        ),
      0
    );

  // Confirmed liquid balances minus active earmarked reservations (pending items excluded)
  const availableLiquidFunds = assets - activeReserved;

  let owedToMe = 0;
  let owedByMe = 0;
  let openDebtsCount = 0;
  for (const debt of input.debts) {
    const rem = toNumericAmount(debt.remainingAmount);
    if (debt.status === 'settled' || rem <= 0.01) continue;
    openDebtsCount += 1;
    const converted = convertCurrency(rem, debt.currency || displayCurrency, displayCurrency);
    if (debt.direction === 'owed_to_me') {
      owedToMe += converted;
    } else {
      owedByMe += converted;
    }
  }

  let monthlyIncome = 0;
  let monthlyExpenses = 0;
  let pendingInflows = 0;
  let pendingOutflows = 0;
  let pendingCount = 0;
  const categorySpend = new Map<number, number>();

  for (const tx of input.transactions) {
    const amt = convertCurrency(
      toNumericAmount(tx.amount),
      accountCurrencyMap.get(tx.accountId) || displayCurrency,
      displayCurrency
    );
    if (tx.status === 'pending') {
      if (tx.transferDirection !== 'in') {
        pendingCount += 1;
        if (tx.type === 'income') pendingInflows += amt;
        else if (tx.type === 'expense') pendingOutflows += amt;
      }
      continue;
    }
    if (!tx.date.startsWith(monthKey)) continue;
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

  const netCashflow = monthlyIncome - monthlyExpenses;
  const savingsRate =
    monthlyIncome > 0
      ? Math.round(((monthlyIncome - monthlyExpenses) / monthlyIncome) * 100)
      : 0;

  return {
    displayCurrency,
    assets,
    liabilities,
    netWorth: assets - liabilities,
    activeReserved,
    availableLiquidFunds,
    owedToMe,
    owedByMe,
    openDebtsCount,
    monthlyIncome,
    monthlyExpenses,
    pendingInflows,
    pendingOutflows,
    pendingCount,
    netCashflow,
    savingsRate,
    categorySpend,
  };
}

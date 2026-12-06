export const SUPPORTED_CURRENCIES = [
  'RWF',
  'USD',
  'EUR',
  'GBP',
  'CAD',
  'CHF',
  'AUD',
  'JPY',
] as const;

export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

/**
 * Phase 1 transparent reference exchange rates relative to 1 USD.
 * Individual records keep their native currency intact; aggregated workspace
 * totals, budgets, forecasts, and analytics convert into the user's selected
 * display currency using these reference rates.
 */
export const DEFAULT_USD_RATES: Record<string, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  RWF: 1380,
  CAD: 1.38,
  CHF: 0.88,
  AUD: 1.54,
  JPY: 152,
};

export function normalizeCurrencyCode(
  currency?: string | null,
  fallback = 'RWF'
): string {
  const clean = String(currency || '').trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(clean) && clean in DEFAULT_USD_RATES) {
    return clean;
  }
  const cleanFallback = String(fallback || 'RWF').trim().toUpperCase();
  return cleanFallback in DEFAULT_USD_RATES ? cleanFallback : 'RWF';
}

export function convertCurrency(
  amount: number | string | null | undefined,
  fromCurrency?: string | null,
  toCurrency?: string | null,
  rates: Record<string, number> = DEFAULT_USD_RATES
): number {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num) || num === 0) return 0;

  const from = normalizeCurrencyCode(fromCurrency, 'RWF');
  const to = normalizeCurrencyCode(toCurrency, from);
  if (from === to) {
    return Math.round(num * 100) / 100;
  }

  const fromRate = rates[from] ?? 1;
  const toRate = rates[to] ?? 1;
  if (fromRate <= 0 || toRate <= 0) {
    return Math.round(num * 100) / 100;
  }

  const inUsd = num / fromRate;
  const converted = inUsd * toRate;
  return Math.round(converted * 100) / 100;
}

export interface CurrencySliderScale {
  incomeMax: number;
  incomeStep: number;
  savingsMax: number;
  savingsStep: number;
  oneTimeMax: number;
  oneTimeStep: number;
  billAmountStep: number;
}

export function getCurrencyScaleConfig(currency?: string | null): CurrencySliderScale {
  const code = normalizeCurrencyCode(currency, 'RWF');
  if (code === 'RWF') {
    return {
      incomeMax: 3000000,
      incomeStep: 25000,
      savingsMax: 2000000,
      savingsStep: 25000,
      oneTimeMax: 50000000,
      oneTimeStep: 50000,
      billAmountStep: 100,
    };
  }
  if (code === 'JPY') {
    return {
      incomeMax: 450000,
      incomeStep: 5000,
      savingsMax: 300000,
      savingsStep: 5000,
      oneTimeMax: 5000000,
      oneTimeStep: 10000,
      billAmountStep: 10,
    };
  }
  return {
    incomeMax: 3000,
    incomeStep: 50,
    savingsMax: 2000,
    savingsStep: 25,
    oneTimeMax: 50000,
    oneTimeStep: 250,
    billAmountStep: 0.01,
  };
}

/**
 * Neutralize spreadsheet formula injection payloads on exported CSV cells
 * while preserving genuine negative decimal figures (e.g. "-125.00").
 */
export function sanitizeCsvCell(value: string | number | null | undefined): string {
  const text = String(value ?? '');
  if (!text) return '';
  if (/^[=+@\t\r]/.test(text)) {
    return `'${text}`;
  }
  if (text.startsWith('-') && !/^-\d+(\.\d+)?$/.test(text)) {
    return `'${text}`;
  }
  return text;
}

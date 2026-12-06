export function toNumber(val: string | number | null | undefined): number {
  const num = Number(val ?? 0);
  return Number.isFinite(num) ? num : 0;
}

export function formatCurrency(
  amount: string | number,
  currency = 'RWF',
  locale = 'en-US'
): string {
  const num = toNumber(amount);
  const code = (currency || 'RWF').trim().toUpperCase();
  const isZeroDecimal = code === 'RWF' || code === 'JPY';
  const hasFraction = Math.abs(num - Math.trunc(num)) > 0.004;
  const fractionDigits = isZeroDecimal && !hasFraction ? 0 : 2;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(num);
  } catch {
    return `${code} ${num.toLocaleString('en-US', {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    })}`;
  }
}

export function formatCompactCurrency(
  amount: string | number,
  currency = 'RWF',
  locale = 'en-US'
): string {
  const num = toNumber(amount);
  const code = (currency || 'RWF').trim().toUpperCase();
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      notation: Math.abs(num) >= 10000 ? 'compact' : 'standard',
      maximumFractionDigits: Math.abs(num) >= 10000 ? 1 : 0,
    }).format(num);
  } catch {
    return `${code} ${Math.round(num).toLocaleString('en-US')}`;
  }
}

export function formatDateShort(isoDate: string, locale = 'en-US'): string {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dateObj = new Date(Date.UTC(y, m - 1, d));
  try {
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(dateObj);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(dateObj);
  }
}

export function getMonthKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getMonthLabel(monthKey: string, locale = 'en-US'): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  const dateObj = new Date(Date.UTC(y, m - 1, 1));
  try {
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      year: '2-digit',
      timeZone: 'UTC',
    }).format(dateObj);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      year: '2-digit',
      timeZone: 'UTC',
    }).format(dateObj);
  }
}

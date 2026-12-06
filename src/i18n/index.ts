import { formatCurrency, formatDateShort } from '../lib/formatters';
import { AppLanguage, AppNotification, HouseholdRole } from '../types/finance';
import { en } from './en';
import { fr } from './fr';
import { rw } from './rw';
import { TranslationDictionary } from './types';

export type { TranslationDictionary };

export const SUPPORTED_LANGUAGES: AppLanguage[] = ['en', 'rw', 'fr'];

export const dictionaries: Record<AppLanguage, TranslationDictionary> = {
  en,
  rw,
  fr,
};

export function normalizeLanguage(value?: string | null): AppLanguage {
  if (value === 'rw' || value === 'fr' || value === 'en') {
    return value;
  }
  return 'en';
}

export function intlLocaleFor(language: AppLanguage, profileLocale?: string): string {
  if (language === 'rw') return 'rw-RW';
  if (language === 'fr') {
    return profileLocale && profileLocale.startsWith('fr') ? profileLocale : 'fr-FR';
  }
  return profileLocale && profileLocale.startsWith('en') ? profileLocale : 'en-US';
}

export function interpolate(
  template: string,
  vars?: Record<string, string | number>
): string {
  if (!vars) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    const val = vars[key];
    return val === undefined || val === null ? '' : String(val);
  });
}

const DEFAULT_CATEGORY_KEY_MAP: Record<string, keyof TranslationDictionary['categories']> = {
  'housing & rent': 'housingRent',
  groceries: 'groceries',
  'utilities & internet': 'utilitiesInternet',
  'dining & coffee': 'diningCoffee',
  transportation: 'transportation',
  healthcare: 'healthcare',
  'personal & family': 'personalFamily',
  'salary & paycheck': 'salaryPaycheck',
  'other income': 'otherIncome',
};

export function translateCategoryName(
  name: string,
  dict: TranslationDictionary
): string {
  const mapped = DEFAULT_CATEGORY_KEY_MAP[name.trim().toLowerCase()];
  return mapped ? dict.categories[mapped] : name;
}

export function translateRole(
  role: HouseholdRole,
  dict: TranslationDictionary
): { label: string; description: string } {
  return dict.roles[role] ?? dict.roles.member;
}

export function localizeNotification(
  notif: AppNotification,
  dict: TranslationDictionary,
  fallbackCurrency: string,
  locale: string
): { title: string; message: string } {
  const n = dict.notifications;
  const parts = (notif.sourceKey || '').split(':');
  const prefix = parts[0];

  try {
    if (prefix === 'bill' || prefix === 'subscription') {
      const dueIso = parts[2] || '';
      const isSub = prefix === 'subscription';
      const isOverdue = notif.title.toLowerCase().includes('overdue') || notif.severity === 'urgent';
      const colonIdx = notif.title.indexOf(':');
      const itemTitle = colonIdx >= 0 ? notif.title.slice(colonIdx + 1).trim() : notif.title;
      const amtMatch = notif.message.match(/^([A-Z]{3})\s+([0-9.,]+)/);
      const cur = amtMatch?.[1] || fallbackCurrency;
      const amt = amtMatch ? Number(amtMatch[2].replace(/,/g, '')) : null;
      const autopay = notif.message.includes('(Autopay)') ? n.autopayTag : '';

      const titleKey = isSub
        ? isOverdue
          ? n.subOverdueTitle
          : n.subDueTitle
        : isOverdue
          ? n.billOverdueTitle
          : n.billDueTitle;

      return {
        title: interpolate(titleKey, { title: itemTitle }),
        message: amt !== null
          ? interpolate(n.billMessage, {
              amount: formatCurrency(amt, cur, locale),
              date: dueIso ? formatDateShort(dueIso, locale) : '',
              autopay,
            })
          : notif.message,
      };
    }

    if (prefix === 'inst') {
      const dueIso = parts[3] || '';
      const dirPart = parts[4];
      const stagePart = parts[5] as 'overdue' | 'today' | 'soon' | 'upcoming' | undefined;
      const stage: 'overdue' | 'today' | 'soon' | 'upcoming' =
        stagePart || (notif.type === 'debt_overdue' ? 'overdue' : 'soon');
      const isPayable = dirPart
        ? dirPart === 'pay'
        : notif.title.toLowerCase().startsWith('repayment');
      const numMatch = notif.title.match(/#(\d+)/);
      const num = numMatch?.[1] || '1';
      const whoMatch = notif.title.match(/\b(?:to|from)\s+(.+?)\s+installment/i);
      const contactName = whoMatch?.[1]?.trim() || '';
      const who = contactName
        ? interpolate(isPayable ? n.whoPayablePrefix : n.whoReceivablePrefix, { name: contactName })
        : '';

      const titleKey = isPayable
        ? stage === 'overdue'
          ? n.debtInstOverdueTitle
          : stage === 'today'
            ? n.debtInstDueTodayTitle
            : stage === 'upcoming'
              ? n.debtInstUpcomingTitle
              : n.debtInstDueTitle
        : stage === 'overdue'
          ? n.receivableInstOverdueTitle
          : stage === 'today'
            ? n.receivableInstDueTodayTitle
            : stage === 'upcoming'
              ? n.receivableInstUpcomingTitle
              : n.receivableInstDueTitle;

      const msgMatch = notif.message.match(/^(.*?):\s+([A-Z]{3})\s+([0-9.,]+)\s+due\s+(\d{4}-\d{2}-\d{2})/);
      return {
        title: interpolate(titleKey, { num, who }),
        message: msgMatch
          ? interpolate(n.debtMessage, {
              title: msgMatch[1],
              amount: formatCurrency(Number(msgMatch[3].replace(/,/g, '')), msgMatch[2], locale),
              date: formatDateShort(dueIso || msgMatch[4], locale),
            })
          : notif.message,
      };
    }

    if (prefix === 'debt') {
      const dueIso = parts[2] || '';
      const dirPart = parts[3];
      const stagePart = parts[4] as 'overdue' | 'today' | 'soon' | 'upcoming' | undefined;
      const stage: 'overdue' | 'today' | 'soon' | 'upcoming' =
        stagePart || (notif.type === 'debt_overdue' ? 'overdue' : 'soon');
      const isPayable = dirPart
        ? dirPart === 'pay'
        : notif.title.toLowerCase().startsWith('debt payment') ||
          notif.title.toLowerCase().startsWith('owed payment');
      const colonIdx = notif.title.indexOf(':');
      const itemTitle = colonIdx >= 0 ? notif.title.slice(colonIdx + 1).trim() : notif.title;
      const headerPart = colonIdx >= 0 ? notif.title.slice(0, colonIdx) : notif.title;
      const whoMatch = headerPart.match(/\b(?:to|from)\s+(.+?)\s+(?:overdue|due today|due soon|upcoming)$/i);
      const contactName = whoMatch?.[1]?.trim() || '';
      const who = contactName
        ? interpolate(isPayable ? n.whoPayablePrefix : n.whoReceivablePrefix, { name: contactName })
        : '';

      const titleKey = isPayable
        ? stage === 'overdue'
          ? n.debtOverdueTitle
          : stage === 'today'
            ? n.debtDueTodayTitle
            : stage === 'upcoming'
              ? n.debtUpcomingTitle
              : n.debtDueTitle
        : stage === 'overdue'
          ? n.receivableOverdueTitle
          : stage === 'today'
            ? n.receivableDueTodayTitle
            : stage === 'upcoming'
              ? n.receivableUpcomingTitle
              : n.receivableDueTitle;

      const msgMatch = notif.message.match(
        /Remaining balance\s+([A-Z]{3})\s+([0-9.,]+)(?:\s+\(([^)]+)\))?\s+due\s+(\d{4}-\d{2}-\d{2})/
      );
      const titleWithContact = msgMatch?.[3] ? `${itemTitle} (${msgMatch[3]})` : itemTitle;
      return {
        title: interpolate(titleKey, { title: itemTitle, who }),
        message: msgMatch
          ? interpolate(n.debtMessage, {
              title: titleWithContact,
              amount: formatCurrency(Number(msgMatch[2].replace(/,/g, '')), msgMatch[1], locale),
              date: formatDateShort(dueIso || msgMatch[4], locale),
            })
          : notif.message,
      };
    }

    if (prefix === 'pendingtx') {
      const txDate = parts[2] || '';
      const txType = parts[3] || 'expense';
      const stage = (parts[4] || 'today') as 'overdue' | 'today' | 'soon';
      const colonIdx = notif.title.indexOf(':');
      const merchant = colonIdx >= 0 ? notif.title.slice(colonIdx + 1).trim() : notif.title;
      const isIncome = txType === 'income' || notif.title.toLowerCase().startsWith('pending income');

      const titleKey = isIncome
        ? stage === 'overdue'
          ? n.pendingIncomeOverdueTitle
          : n.pendingIncomeTodayTitle
        : stage === 'overdue'
          ? n.pendingPaymentOverdueTitle
          : stage === 'today'
            ? n.pendingPaymentTodayTitle
            : n.pendingPaymentSoonTitle;

      const msgMatch = notif.message.match(/^([A-Z]{3})\s+([0-9.,]+)\s+scheduled for\s+(\d{4}-\d{2}-\d{2})/);
      return {
        title: interpolate(titleKey, { merchant }),
        message: msgMatch
          ? interpolate(n.pendingTxMessage, {
              amount: formatCurrency(Number(msgMatch[2].replace(/,/g, '')), msgMatch[1], locale),
              date: formatDateShort(txDate || msgMatch[3], locale),
            })
          : notif.message,
      };
    }

    if (prefix === 'rem') {
      const colonIdx = notif.title.indexOf(':');
      const itemTitle = colonIdx >= 0 ? notif.title.slice(colonIdx + 1).trim() : notif.title;
      const dueMatch = notif.message.match(/^Due\s+(\d{4}-\d{2}-\d{2})(?:\s+·\s+([A-Z]{3})\s+([0-9.,]+))?/);
      return {
        title: interpolate(n.reminderTitle, { title: itemTitle }),
        message: dueMatch
          ? interpolate(n.reminderMessage, {
              date: formatDateShort(dueMatch[1], locale),
              amountPart: dueMatch[3]
                ? ` · ${formatCurrency(Number(dueMatch[3].replace(/,/g, '')), dueMatch[2] || fallbackCurrency, locale)}`
                : '',
            })
          : notif.message,
      };
    }

    if (prefix === 'res-shortfall') {
      const accMatch = notif.title.match(/^Reservation shortfall on\s+(.+)$/);
      const accName = accMatch?.[1] || '';
      const msgMatch = notif.message.match(
        /^Reserved\s+([A-Z]{3})\s+([0-9.,]+)\s+exceeds actual balance\s+([A-Z]{3})\s+([0-9.,]+)/
      );
      return {
        title: accName ? interpolate(n.shortfallTitle, { account: accName }) : notif.title,
        message: msgMatch
          ? interpolate(n.shortfallMessage, {
              reserved: formatCurrency(Number(msgMatch[2].replace(/,/g, '')), msgMatch[1], locale),
              actual: formatCurrency(Number(msgMatch[4].replace(/,/g, '')), msgMatch[3], locale),
            })
          : notif.message,
      };
    }

    if (prefix === 'budget') {
      const tMatch = notif.title.match(/^(.*)\s+budget at\s+(\d+)%$/);
      const mMatch = notif.message.match(
        /^Spent\s+([A-Z]{3})\s+([0-9.,]+)\s+of\s+([A-Z]{3})\s+([0-9.,]+)\s+this month/
      );
      if (tMatch) {
        const localizedCat = translateCategoryName(tMatch[1], dict);
        return {
          title: interpolate(n.budgetAlertTitle, {
            category: localizedCat,
            pct: tMatch[2],
          }),
          message: mMatch
            ? interpolate(n.budgetAlertMessage, {
                spent: formatCurrency(Number(mMatch[2].replace(/,/g, '')), mMatch[1], locale),
                limit: formatCurrency(Number(mMatch[4].replace(/,/g, '')), mMatch[3], locale),
              })
            : notif.message,
        };
      }
    }
  } catch {
    return { title: notif.title, message: notif.message };
  }

  return { title: notif.title, message: notif.message };
}

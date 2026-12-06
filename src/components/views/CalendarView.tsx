import React, { useMemo, useState } from 'react';
import {
  Bell,
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  Pause,
  Pencil,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { localizeNotification, translateCategoryName } from '../../i18n';
import {
  formatCurrency,
  formatDateShort,
  getMonthKey,
  toNumber,
} from '../../lib/formatters';
import {
  Bill,
  BillFrequency,
  BillKind,
  NavSection,
  RecordScope,
  Reminder,
  WorkspaceData,
} from '../../types/finance';
import {
  ConfirmDialog,
  EmptyState,
  FieldLabel,
  inputClassName,
  Modal,
  Panel,
  primaryBtnClassName,
  secondaryBtnClassName,
  StatCard,
} from '../ui/Primitives';

interface CalendarViewProps {
  data: WorkspaceData;
  canManageBills: boolean;
  canManageCalendar: boolean;
  onNavigate: (section: NavSection) => void;
  onCreateBill: (payload: {
    title: string;
    kind: BillKind;
    frequency: BillFrequency;
    vendor: string | null;
    amount: number;
    dueDay: number;
    nextDueDate: string | null;
    reminderDaysBefore: number;
    categoryId: number | null;
    accountId: number | null;
    autopay: boolean;
    scope: RecordScope;
  }) => Promise<void>;
  onUpdateBill: (
    id: number,
    payload: {
      title?: string;
      kind?: BillKind;
      frequency?: BillFrequency;
      vendor?: string | null;
      amount?: number;
      dueDay?: number;
      nextDueDate?: string | null;
      reminderDaysBefore?: number;
      categoryId?: number | null;
      accountId?: number | null;
      isActive?: boolean;
      autopay?: boolean;
      scope?: RecordScope;
    }
  ) => Promise<void>;
  onToggleBillPaid: (id: number, monthKey: string) => Promise<void>;
  onDeleteBill: (id: number) => Promise<void>;
  onCreateReminder: (payload: {
    title: string;
    dueDate: string;
    reminderDate: string;
    category: Reminder['category'];
    amount: number | null;
    linkedBillId: number | null;
    linkedDebtId: number | null;
    linkedReservationId: number | null;
    scope: RecordScope;
    notes: string | null;
  }) => Promise<void>;
  onUpdateReminder: (
    id: number,
    payload: { status?: string; reminderDate?: string; dueDate?: string; title?: string }
  ) => Promise<void>;
  onDeleteReminder: (id: number) => Promise<void>;
  onMarkNotificationRead: (id: number, isRead: boolean) => Promise<void>;
  onDismissNotification: (id: number) => Promise<void>;
  onMarkAllNotificationsRead: () => Promise<void>;
}

type EventKind = 'bill' | 'subscription' | 'debt' | 'reservation' | 'reminder' | 'goal' | 'pending';

interface CalendarEvent {
  id: string;
  date: string;
  kind: EventKind;
  title: string;
  subtitle: string;
  amount?: number;
  direction?: 'inflow' | 'outflow' | 'neutral';
  billId?: number;
  billPaid?: boolean;
  reminderId?: number;
  reminderStatus?: Reminder['status'];
  targetSection: NavSection;
}

const EVENT_DOT_COLORS: Record<EventKind, string> = {
  bill: 'bg-[#0F2942] dark:bg-sky-400',
  subscription: 'bg-indigo-600 dark:bg-indigo-400',
  debt: 'bg-amber-600 dark:bg-amber-400',
  reservation: 'bg-emerald-600 dark:bg-emerald-400',
  reminder: 'bg-rose-600 dark:bg-rose-400',
  goal: 'bg-teal-600 dark:bg-teal-400',
  pending: 'bg-orange-500 dark:bg-orange-400',
};

const EVENT_TEXT_COLORS: Record<EventKind, string> = {
  bill: 'text-slate-800 dark:text-slate-200',
  subscription: 'text-indigo-700 dark:text-indigo-300',
  debt: 'text-amber-700 dark:text-amber-300',
  reservation: 'text-emerald-700 dark:text-emerald-300',
  reminder: 'text-rose-700 dark:text-rose-300',
  goal: 'text-teal-700 dark:text-teal-300',
  pending: 'text-orange-700 dark:text-orange-300',
};

function toMonthlyMultiplier(freq: BillFrequency): number {
  switch (freq) {
    case 'weekly':
      return 52 / 12;
    case 'biweekly':
      return 26 / 12;
    case 'monthly':
      return 1;
    case 'quarterly':
      return 1 / 3;
    case 'yearly':
      return 1 / 12;
  }
}

function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addMonthsIso(iso: string, months: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months);
  if (d.getUTCDate() < day) d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function clampDayToMonth(year: number, monthIndex: number, day: number): string {
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  const safeDay = Math.min(lastDay, Math.max(1, day));
  return `${year}-${pad2(monthIndex + 1)}-${pad2(safeDay)}`;
}

function getBillOccurrencesInMonth(
  bill: Bill,
  year: number,
  monthIndex: number
): string[] {
  if (!bill.isActive) return [];
  const monthStart = `${year}-${pad2(monthIndex + 1)}-01`;
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  const monthEnd = `${year}-${pad2(monthIndex + 1)}-${pad2(lastDay)}`;

  if (bill.frequency === 'monthly') {
    return [clampDayToMonth(year, monthIndex, bill.dueDay)];
  }

  const anchor =
    bill.nextDueDate && /^\d{4}-\d{2}-\d{2}$/.test(bill.nextDueDate)
      ? bill.nextDueDate
      : clampDayToMonth(year, monthIndex, bill.dueDay);

  const dates: string[] = [];

  if (bill.frequency === 'weekly' || bill.frequency === 'biweekly') {
    const step = bill.frequency === 'weekly' ? 7 : 14;
    let cursor = anchor;
    // Step backward if anchor is after monthEnd
    let guard = 0;
    while (cursor > monthEnd && guard < 120) {
      cursor = addDaysIso(cursor, -step);
      guard++;
    }
    // Step forward from before monthStart to cover entire month
    guard = 0;
    while (cursor < monthStart && guard < 200) {
      cursor = addDaysIso(cursor, step);
      guard++;
    }
    // Also step backward slightly in case anchor started inside month
    let back = addDaysIso(anchor, -step);
    let backGuard = 0;
    while (back >= monthStart && backGuard < 10) {
      if (back <= monthEnd) dates.push(back);
      back = addDaysIso(back, -step);
      backGuard++;
    }
    cursor = anchor < monthStart ? cursor : anchor;
    guard = 0;
    while (cursor <= monthEnd && guard < 10) {
      if (cursor >= monthStart && !dates.includes(cursor)) {
        dates.push(cursor);
      }
      cursor = addDaysIso(cursor, step);
      guard++;
    }
    return dates.sort();
  }

  if (bill.frequency === 'quarterly' || bill.frequency === 'yearly') {
    const stepMonths = bill.frequency === 'quarterly' ? 3 : 12;
    const anchorParts = anchor.split('-').map(Number);
    const anchorMonthTotal = anchorParts[0] * 12 + (anchorParts[1] - 1);
    const targetMonthTotal = year * 12 + monthIndex;
    const diff = targetMonthTotal - anchorMonthTotal;
    if (((diff % stepMonths) + stepMonths) % stepMonths === 0) {
      dates.push(clampDayToMonth(year, monthIndex, anchorParts[2] || bill.dueDay));
    }
    return dates;
  }

  return [clampDayToMonth(year, monthIndex, bill.dueDay)];
}

export const CalendarView: React.FC<CalendarViewProps> = ({
  data,
  canManageBills,
  canManageCalendar,
  onNavigate,
  onCreateBill,
  onUpdateBill,
  onToggleBillPaid,
  onDeleteBill,
  onCreateReminder,
  onUpdateReminder,
  onDeleteReminder,
  onMarkNotificationRead,
  onDismissNotification,
  onMarkAllNotificationsRead,
}) => {
  const { dict, formatLocale, tr } = useLanguage();
  const cal = dict.calendar;
  const c = dict.common;
  const currency = data.profile.currency || data.household.baseCurrency || 'RWF';
  const locale = formatLocale(data.profile.locale);
  const isZeroDecimal = currency === 'RWF' || currency === 'JPY';
  const todayIso = new Date().toISOString().slice(0, 10);

  const [tab, setTab] = useState<'grid' | 'bills' | 'reminders'>('grid');
  const [viewYear, setViewYear] = useState(() => new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState(() => new Date().getMonth());
  const [selectedDate, setSelectedDate] = useState(todayIso);

  const [enabledKinds, setEnabledKinds] = useState<Record<EventKind, boolean>>({
    bill: true,
    subscription: true,
    debt: true,
    reservation: true,
    reminder: true,
    goal: true,
    pending: true,
  });

  const [billFilter, setBillFilter] = useState<'all' | 'bill' | 'subscription' | 'paused'>('all');
  const [reminderFilter, setReminderFilter] = useState<'open' | 'completed'>('open');

  // Bill / Subscription modal state
  const [billModalOpen, setBillModalOpen] = useState(false);
  const [editingBill, setEditingBill] = useState<Bill | null>(null);
  const [billTitle, setBillTitle] = useState('');
  const [billKind, setBillKind] = useState<BillKind>('bill');
  const [billFrequency, setBillFrequency] = useState<BillFrequency>('monthly');
  const [billVendor, setBillVendor] = useState('');
  const [billAmount, setBillAmount] = useState('');
  const [billDueDay, setBillDueDay] = useState('1');
  const [billNextDueDate, setBillNextDueDate] = useState(todayIso);
  const [billReminderLead, setBillReminderLead] = useState('3');
  const [billCategoryId, setBillCategoryId] = useState('');
  const [billAccountId, setBillAccountId] = useState(
    data.accounts[0] ? String(data.accounts[0].id) : ''
  );
  const [billAutopay, setBillAutopay] = useState(false);
  const [billScope, setBillScope] = useState<RecordScope>('personal');

  // Reminder modal state
  const [remModalOpen, setRemModalOpen] = useState(false);
  const [remTitle, setRemTitle] = useState('');
  const [remDueDate, setRemDueDate] = useState(todayIso);
  const [remDate, setRemDate] = useState(todayIso);
  const [remCategory, setRemCategory] = useState<Reminder['category']>('custom');
  const [remAmount, setRemAmount] = useState('');
  const [remScope, setRemScope] = useState<RecordScope>('personal');
  const [remNotes, setRemNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [confirmDeleteBill, setConfirmDeleteBill] = useState<Bill | null>(null);
  const [confirmDeleteReminder, setConfirmDeleteReminder] = useState<Reminder | null>(null);
  const [deletingCalItem, setDeletingCalItem] = useState(false);

  const viewMonthKey = `${viewYear}-${pad2(viewMonth + 1)}`;
  const currentMonthKey = getMonthKey();

  const debtMap = useMemo(() => new Map(data.debts.map((d) => [d.id, d])), [data.debts]);
  const contactMap = useMemo(
    () => new Map(data.contacts.map((c) => [c.id, c])),
    [data.contacts]
  );

  // Build all calendar events for the visible month
  const monthEvents = useMemo(() => {
    const events: CalendarEvent[] = [];

    // 1. Recurring Bills & Subscriptions
    for (const bill of data.bills) {
      if (!bill.isActive) continue;
      const occurrences = getBillOccurrencesInMonth(bill, viewYear, viewMonth);
      const paid = bill.lastPaidMonth === viewMonthKey;
      for (const date of occurrences) {
        const kind: EventKind = bill.kind === 'subscription' ? 'subscription' : 'bill';
        events.push({
          id: `bill-${bill.id}-${date}`,
          date,
          kind,
          title: bill.title,
          subtitle: `${bill.kind === 'subscription' ? cal.eventTypes.subscription : cal.eventTypes.bill} · ${cal.frequencies[bill.frequency]}${bill.vendor ? ` · ${bill.vendor}` : ''}${paid ? ` · ${c.paid}` : ''}`,
          amount: toNumber(bill.amount),
          direction: 'outflow',
          billId: bill.id,
          billPaid: paid,
          targetSection: 'calendar',
        });
      }
    }

    // 2. Debt installments (preferred) or Debt due dates if single-lump
    const debtsWithInstallments = new Set(data.debtInstallments.map((i) => i.debtId));
    for (const inst of data.debtInstallments) {
      if (!inst.dueDate.startsWith(viewMonthKey)) continue;
      if (inst.status === 'paid') continue;
      const debt = debtMap.get(inst.debtId);
      if (!debt) continue;
      const contact = contactMap.get(debt.contactId);
      const remaining = Math.max(0, toNumber(inst.amountDue) - toNumber(inst.amountPaid));
      if (remaining <= 0) continue;
      events.push({
        id: `inst-${inst.id}`,
        date: inst.dueDate,
        kind: 'debt',
        title: `${debt.title} (#${inst.installmentNumber})`,
        subtitle:
          debt.direction === 'owed_to_me'
            ? tr(cal.receivableFrom, { name: contact?.name || c.none })
            : tr(cal.paymentTo, { name: contact?.name || c.none }),
        amount: remaining,
        direction: debt.direction === 'owed_to_me' ? 'inflow' : 'outflow',
        targetSection: 'debts',
      });
    }

    for (const debt of data.debts) {
      if (debt.status === 'settled') continue;
      if (debtsWithInstallments.has(debt.id)) continue;
      if (!debt.dueDate.startsWith(viewMonthKey)) continue;
      const contact = contactMap.get(debt.contactId);
      events.push({
        id: `debt-${debt.id}`,
        date: debt.dueDate,
        kind: 'debt',
        title: debt.title,
        subtitle:
          debt.direction === 'owed_to_me'
            ? tr(cal.owedToYouBy, { name: contact?.name || c.none })
            : tr(cal.youOwe, { name: contact?.name || c.none }),
        amount: toNumber(debt.remainingAmount),
        direction: debt.direction === 'owed_to_me' ? 'inflow' : 'outflow',
        targetSection: 'debts',
      });
    }

    // 3. Active Money Reservations with due dates
    for (const resv of data.reservations) {
      if (resv.status !== 'active' || !resv.dueDate) continue;
      if (!resv.dueDate.startsWith(viewMonthKey)) continue;
      const purposeLabel =
        dict.reservations.purposes[resv.purpose] ?? resv.purpose;
      events.push({
        id: `res-${resv.id}`,
        date: resv.dueDate,
        kind: 'reservation',
        title: tr(cal.reservedPrefix, { title: resv.title }),
        subtitle: `${purposeLabel} · ${cal.earmarkSuffix}`,
        amount: toNumber(resv.amount),
        direction: 'outflow',
        targetSection: 'reservations',
      });
    }

    // 4. Custom Reminders
    for (const rem of data.reminders) {
      if (rem.status === 'dismissed') continue;
      const anchorDate = rem.dueDate.startsWith(viewMonthKey)
        ? rem.dueDate
        : rem.reminderDate.startsWith(viewMonthKey)
          ? rem.reminderDate
          : null;
      if (!anchorDate) continue;
      const catLabel = cal.reminderCategories[rem.category] ?? rem.category;
      const statusLabel = cal.reminderStatuses[rem.status] ?? rem.status;
      events.push({
        id: `rem-${rem.id}`,
        date: anchorDate,
        kind: 'reminder',
        title: rem.title,
        subtitle: `${tr(cal.reminderEventSub, { category: catLabel })} · ${statusLabel}`,
        amount: rem.amount ? toNumber(rem.amount) : undefined,
        direction: 'neutral',
        reminderId: rem.id,
        reminderStatus: rem.status,
        targetSection: 'calendar',
      });
    }

    // 5. Savings Goal target dates
    for (const goal of data.goals) {
      if (!goal.targetDate.startsWith(viewMonthKey)) continue;
      const remaining = Math.max(0, toNumber(goal.targetAmount) - toNumber(goal.currentAmount));
      events.push({
        id: `goal-${goal.id}`,
        date: goal.targetDate,
        kind: 'goal',
        title: tr(cal.goalTargetTitle, { title: goal.title }),
        subtitle:
          remaining > 0
            ? tr(cal.remainingSub, { amount: formatCurrency(remaining, currency, locale) })
            : cal.targetFundedSub,
        amount: toNumber(goal.targetAmount),
        direction: 'neutral',
        targetSection: 'goals',
      });
    }

    // 6. Pending Transactions (expected inflows & upcoming outflows not yet cleared)
    for (const tx of data.transactions) {
      if (tx.status !== 'pending') continue;
      if (tx.transferDirection === 'in') continue;
      if (!tx.date.startsWith(viewMonthKey)) continue;
      events.push({
        id: `pendingtx-${tx.id}`,
        date: tx.date,
        kind: 'pending',
        title: tx.merchant,
        subtitle:
          tx.type === 'income'
            ? cal.pendingInflowEventSub
            : tx.type === 'transfer'
              ? cal.pendingTransferEventSub
              : cal.pendingOutflowEventSub,
        amount: toNumber(tx.amount),
        direction: tx.type === 'income' ? 'inflow' : tx.type === 'expense' ? 'outflow' : 'neutral',
        targetSection: 'transactions',
      });
    }

    return events.sort((a, b) => a.date.localeCompare(b.date));
  }, [
    data.bills,
    data.debtInstallments,
    data.debts,
    data.reservations,
    data.reminders,
    data.goals,
    data.transactions,
    viewYear,
    viewMonth,
    viewMonthKey,
    debtMap,
    contactMap,
    currency,
    locale,
    cal,
    c,
    dict.reservations.purposes,
    tr,
  ]);

  const filteredMonthEvents = useMemo(
    () => monthEvents.filter((ev) => enabledKinds[ev.kind]),
    [monthEvents, enabledKinds]
  );

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const ev of filteredMonthEvents) {
      const list = map.get(ev.date) ?? [];
      list.push(ev);
      map.set(ev.date, list);
    }
    return map;
  }, [filteredMonthEvents]);

  const kpis = useMemo(() => {
    let scheduledOutflows = 0;
    let expectedReceivables = 0;

    for (const ev of monthEvents) {
      if (!ev.amount) continue;
      if (ev.direction === 'outflow' && ev.kind !== 'reservation') {
        scheduledOutflows += ev.amount;
      } else if (ev.direction === 'inflow') {
        expectedReceivables += ev.amount;
      }
    }

    const activeSubs = data.bills.filter((b) => b.kind === 'subscription' && b.isActive);
    const monthlySubCost = activeSubs.reduce(
      (sum, sub) => sum + toNumber(sub.amount) * toMonthlyMultiplier(sub.frequency),
      0
    );

    const openReminders = data.reminders.filter(
      (r) => r.status === 'active' || r.status === 'snoozed'
    ).length;
    const unreadAlerts = data.notifications.filter((n) => !n.isRead && !n.dismissed).length;

    return {
      scheduledOutflows,
      expectedReceivables,
      activeSubCount: activeSubs.length,
      monthlySubCost,
      openReminders,
      unreadAlerts,
    };
  }, [monthEvents, data.bills, data.reminders, data.notifications]);

  // Calendar grid cells (always 35 or 42 cells starting Sunday)
  const calendarCells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    const startWeekday = firstDay.getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const totalCells = Math.ceil((startWeekday + daysInMonth) / 7) * 7;

    const cells: { iso: string | null; dayNumber: number | null }[] = [];
    for (let i = 0; i < totalCells; i++) {
      const dayNum = i - startWeekday + 1;
      if (dayNum < 1 || dayNum > daysInMonth) {
        cells.push({ iso: null, dayNumber: null });
      } else {
        cells.push({
          iso: `${viewYear}-${pad2(viewMonth + 1)}-${pad2(dayNum)}`,
          dayNumber: dayNum,
        });
      }
    }
    return cells;
  }, [viewYear, viewMonth]);

  const monthTitle = new Date(viewYear, viewMonth, 1).toLocaleDateString(locale, {
    month: 'long',
    year: 'numeric',
  });

  const stepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
    setSelectedDate(`${next.getFullYear()}-${pad2(next.getMonth() + 1)}-01`);
  };

  const jumpToToday = () => {
    const now = new Date();
    setViewYear(now.getFullYear());
    setViewMonth(now.getMonth());
    setSelectedDate(todayIso);
  };

  const selectedDayEvents = eventsByDate.get(selectedDate) ?? [];

  const filteredBills = useMemo(() => {
    return data.bills.filter((b) => {
      if (billFilter === 'paused') return !b.isActive;
      if (billFilter === 'bill') return b.isActive && b.kind === 'bill';
      if (billFilter === 'subscription') return b.isActive && b.kind === 'subscription';
      return true;
    });
  }, [data.bills, billFilter]);

  const filteredReminders = useMemo(() => {
    return data.reminders.filter((r) => {
      if (reminderFilter === 'open') return r.status === 'active' || r.status === 'snoozed';
      return r.status === 'completed' || r.status === 'dismissed';
    });
  }, [data.reminders, reminderFilter]);

  const activeNotifications = useMemo(
    () => data.notifications.filter((n) => !n.dismissed),
    [data.notifications]
  );

  const openCreateBill = (defaultKind: BillKind = 'bill') => {
    setModalError(null);
    setEditingBill(null);
    setBillTitle('');
    setBillKind(defaultKind);
    setBillFrequency('monthly');
    setBillVendor('');
    setBillAmount('');
    setBillDueDay(String(new Date().getDate()));
    setBillNextDueDate(todayIso);
    setBillReminderLead('3');
    setBillCategoryId('');
    setBillAccountId(data.accounts[0] ? String(data.accounts[0].id) : '');
    setBillAutopay(defaultKind === 'subscription');
    setBillScope('personal');
    setBillModalOpen(true);
  };

  const openEditBill = (b: Bill) => {
    setModalError(null);
    setEditingBill(b);
    setBillTitle(b.title);
    setBillKind(b.kind);
    setBillFrequency(b.frequency);
    setBillVendor(b.vendor || '');
    setBillAmount(
      isZeroDecimal ? String(Math.round(toNumber(b.amount))) : b.amount
    );
    setBillDueDay(String(b.dueDay));
    setBillNextDueDate(b.nextDueDate || todayIso);
    setBillReminderLead(String(b.reminderDaysBefore));
    setBillCategoryId(b.categoryId ? String(b.categoryId) : '');
    setBillAccountId(b.accountId ? String(b.accountId) : '');
    setBillAutopay(b.autopay);
    setBillScope(b.scope);
    setBillModalOpen(true);
  };

  const handleBillSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setModalError(null);
    try {
      const dueDayNum = Math.min(31, Math.max(1, Number(billDueDay) || 1));
      if (editingBill) {
        await onUpdateBill(editingBill.id, {
          title: billTitle,
          kind: billKind,
          frequency: billFrequency,
          vendor: billVendor.trim() || null,
          amount: Number(billAmount) || 0,
          dueDay: dueDayNum,
          nextDueDate: billNextDueDate || null,
          reminderDaysBefore: Math.min(30, Math.max(0, Number(billReminderLead) || 0)),
          categoryId: billCategoryId ? Number(billCategoryId) : null,
          accountId: billAccountId ? Number(billAccountId) : null,
          autopay: billAutopay,
          scope: billScope,
        });
      } else {
        await onCreateBill({
          title: billTitle,
          kind: billKind,
          frequency: billFrequency,
          vendor: billVendor.trim() || null,
          amount: Number(billAmount) || 0,
          dueDay: dueDayNum,
          nextDueDate: billNextDueDate || null,
          reminderDaysBefore: Math.min(30, Math.max(0, Number(billReminderLead) || 0)),
          categoryId: billCategoryId ? Number(billCategoryId) : null,
          accountId: billAccountId ? Number(billAccountId) : null,
          autopay: billAutopay,
          scope: billScope,
        });
      }
      setBillModalOpen(false);
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setSaving(false);
    }
  };

  const openCreateReminder = (prefillDate?: string) => {
    setModalError(null);
    const d = prefillDate || selectedDate || todayIso;
    setRemTitle('');
    setRemDueDate(d);
    setRemDate(d);
    setRemCategory('custom');
    setRemAmount('');
    setRemScope('personal');
    setRemNotes('');
    setRemModalOpen(true);
  };

  const handleReminderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setModalError(null);
    try {
      await onCreateReminder({
        title: remTitle,
        dueDate: remDueDate,
        reminderDate: remDate || remDueDate,
        category: remCategory,
        amount: remAmount ? Number(remAmount) : null,
        linkedBillId: null,
        linkedDebtId: null,
        linkedReservationId: null,
        scope: remScope,
        notes: remNotes.trim() || null,
      });
      setRemModalOpen(false);
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label={tr(cal.scheduledOutflows, { month: viewMonthKey })}
          value={formatCurrency(kpis.scheduledOutflows, currency, locale)}
          detail={cal.scheduledOutflowsDetail}
          tone="amber"
        />
        <StatCard
          label={cal.expectedReceivables}
          value={formatCurrency(kpis.expectedReceivables, currency, locale)}
          detail={cal.expectedReceivablesDetail}
          tone="emerald"
        />
        <StatCard
          label={cal.activeSubscriptions}
          value={`${kpis.activeSubCount} · ${formatCurrency(kpis.monthlySubCost, currency, locale)}/${c.monthAbbr}`}
          detail={tr(cal.annualizedRunRate, {
            amount: formatCurrency(kpis.monthlySubCost * 12, currency, locale),
          })}
          tone="neutral"
        />
        <StatCard
          label={cal.remindersAlertsLabel}
          value={tr(cal.openUnreadValue, {
            active: kpis.openReminders,
            unread: kpis.unreadAlerts,
          })}
          detail={tr(cal.activeNotificationsDetail, { count: activeNotifications.length })}
          tone={kpis.unreadAlerts > 0 ? 'amber' : 'emerald'}
        />
      </div>

      {/* Sub-navigation Tabs + Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
          {[
            { id: 'grid' as const, label: cal.tabGridLabel },
            { id: 'bills' as const, label: tr(cal.tabBillsCount, { count: data.bills.length }) },
            {
              id: 'reminders' as const,
              label: tr(cal.tabRemindersCount, {
                count: kpis.unreadAlerts + kpis.openReminders,
              }),
            },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                tab === item.id
                  ? 'bg-[#0F2942] text-white dark:bg-emerald-600'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {canManageBills && (
            <>
              <button
                type="button"
                onClick={() => openCreateBill('bill')}
                className={`${secondaryBtnClassName} inline-flex items-center gap-1.5`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{cal.addBillBtn}</span>
              </button>
              <button
                type="button"
                onClick={() => openCreateBill('subscription')}
                className={`${secondaryBtnClassName} inline-flex items-center gap-1.5`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{cal.addSubBtn}</span>
              </button>
            </>
          )}
          {canManageCalendar && (
            <button
              type="button"
              onClick={() => openCreateReminder()}
              className={`${primaryBtnClassName} inline-flex items-center gap-1.5`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{cal.addReminderBtn}</span>
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: MONTHLY CALENDAR GRID + DAY INSPECTOR */}
      {tab === 'grid' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <Panel className="xl:col-span-8 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-2">
                <CalendarIcon className="w-4 h-4 text-[#0F2942] dark:text-emerald-400" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {monthTitle}
                </h2>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => stepMonth(-1)}
                  aria-label={cal.prevMonth}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={jumpToToday}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {cal.goToday}
                </button>
                <button
                  type="button"
                  onClick={() => stepMonth(1)}
                  aria-label={cal.nextMonth}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Category Filters */}
            <div className="flex flex-wrap items-center gap-2 mb-4 pb-3 border-b border-slate-100 dark:border-slate-800">
              {(
                ['bill', 'subscription', 'debt', 'pending', 'reservation', 'reminder', 'goal'] as EventKind[]
              ).map((kindId) => {
                const active = enabledKinds[kindId];
                return (
                  <button
                    key={kindId}
                    type="button"
                    onClick={() =>
                      setEnabledKinds((prev) => ({ ...prev, [kindId]: !prev[kindId] }))
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                      active
                        ? 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200'
                        : 'border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500 opacity-60'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${EVENT_DOT_COLORS[kindId]}`} />
                    <span>{cal.eventTypeFilters[kindId]}</span>
                  </button>
                );
              })}
            </div>

            <div className="overflow-x-auto pb-1">
              <div className="min-w-[600px]">
                {/* Weekday Header */}
                <div className="grid grid-cols-7 gap-1 mb-1">
                  {cal.weekdaysShort.map((d) => (
                    <div
                      key={d}
                      className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 text-center py-1"
                    >
                      {d}
                    </div>
                  ))}
                </div>

                {/* Grid Cells */}
                <div className="grid grid-cols-7 gap-1">
                  {calendarCells.map((cell, idx) => {
                    if (!cell.iso || !cell.dayNumber) {
                      return (
                        <div
                          key={`empty-${idx}`}
                          className="min-h-[86px] rounded-lg bg-slate-50/60 dark:bg-slate-950/40 border border-slate-100 dark:border-slate-800/60"
                        />
                      );
                    }
                    const dayEvents = eventsByDate.get(cell.iso) ?? [];
                    const isToday = cell.iso === todayIso;
                    const isSelected = cell.iso === selectedDate;

                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        onClick={() => setSelectedDate(cell.iso!)}
                        className={`min-h-[86px] p-1.5 rounded-lg border text-left flex flex-col justify-between transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-[#0F2942] dark:border-emerald-500 bg-slate-50 dark:bg-slate-800/70'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="flex items-center justify-between w-full">
                          <span
                            className={`text-xs font-semibold tabular-nums ${
                              isToday
                                ? 'text-emerald-700 dark:text-emerald-400 underline underline-offset-2'
                                : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {cell.dayNumber}
                          </span>
                          {dayEvents.length > 0 && (
                            <span className="text-[10px] font-medium tabular-nums text-slate-400 dark:text-slate-500">
                              {dayEvents.length}
                            </span>
                          )}
                        </div>

                        <div className="space-y-0.5 mt-1 w-full overflow-hidden">
                          {dayEvents.slice(0, 2).map((ev) => (
                            <div
                              key={ev.id}
                              className={`flex items-center gap-1 text-[11px] truncate ${EVENT_TEXT_COLORS[ev.kind]}`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${EVENT_DOT_COLORS[ev.kind]}`}
                              />
                              <span className="truncate">{ev.title}</span>
                            </div>
                          ))}
                          {dayEvents.length > 2 && (
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 pl-2.5">
                              {tr(cal.moreCount, { count: dayEvents.length - 2 })}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </Panel>

          {/* Day Inspector */}
          <Panel className="xl:col-span-4 p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    {tr(cal.dayScheduleTitle, { date: formatDateShort(selectedDate, locale) })}
                  </h3>
                </div>
                {canManageCalendar && (
                  <button
                    type="button"
                    onClick={() => openCreateReminder(selectedDate)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{cal.reminderShortBtn}</span>
                  </button>
                )}
              </div>

              {selectedDayEvents.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    {cal.noItemsDayTitle}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {cal.noItemsDayDesc}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 mt-2">
                  {selectedDayEvents.map((ev) => (
                    <div key={ev.id} className="py-3 space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${EVENT_DOT_COLORS[ev.kind]}`}
                            />
                            <span
                              className={`text-sm font-medium truncate ${
                                ev.billPaid
                                  ? 'line-through text-slate-400 dark:text-slate-500'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {ev.title}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 pl-3.5">
                            {ev.subtitle}
                          </div>
                        </div>

                        {ev.amount !== undefined && (
                          <span
                            className={`text-sm font-semibold tabular-nums font-mono-num shrink-0 ${
                              ev.direction === 'inflow'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {ev.direction === 'inflow' ? '+' : ''}
                            {formatCurrency(ev.amount, currency, locale)}
                          </span>
                        )}
                      </div>

                      <div className="pl-3.5 flex flex-wrap items-center gap-3 text-xs">
                        {ev.billId && canManageBills && (
                          <button
                            type="button"
                            onClick={() => void onToggleBillPaid(ev.billId!, viewMonthKey).catch(() => {})}
                            className="text-emerald-700 dark:text-emerald-400 font-medium hover:underline cursor-pointer"
                          >
                            {ev.billPaid
                              ? cal.markUnpaid
                              : tr(cal.markPaidForMonth, { month: viewMonthKey })}
                          </button>
                        )}
                        {ev.reminderId && canManageCalendar && (
                          <>
                            {ev.reminderStatus !== 'completed' && (
                              <button
                                type="button"
                                onClick={() =>
                                  void onUpdateReminder(ev.reminderId!, { status: 'completed' }).catch(
                                    () => {}
                                  )
                                }
                                className="text-emerald-700 dark:text-emerald-400 font-medium hover:underline cursor-pointer"
                              >
                                {cal.completeBtn}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                void onUpdateReminder(ev.reminderId!, {
                                  status: 'snoozed',
                                  dueDate: addDaysIso(ev.date, 1),
                                  reminderDate: addDaysIso(ev.date, 1),
                                }).catch(() => {})
                              }
                              className="text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                            >
                              {cal.snooze1d}
                            </button>
                          </>
                        )}
                        {ev.targetSection !== 'calendar' && (
                          <button
                            type="button"
                            onClick={() => onNavigate(ev.targetSection)}
                            className="text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                          >
                            {cal.openTargetSection} · {dict.nav[ev.targetSection]}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              {tr(cal.showingMonthItems, {
                count: filteredMonthEvents.length,
                month: monthTitle,
              })}
            </div>
          </Panel>
        </div>
      )}

      {/* TAB 2: RECURRING BILLS & SUBSCRIPTIONS */}
      {tab === 'bills' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {[
                { id: 'all' as const, label: cal.allItemsTab },
                { id: 'bill' as const, label: cal.billsTab },
                { id: 'subscription' as const, label: cal.subscriptionsTab },
                { id: 'paused' as const, label: cal.pausedTab },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setBillFilter(f.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    billFilter === f.id
                      ? 'border-[#0F2942] bg-[#0F2942] text-white dark:border-emerald-600 dark:bg-emerald-600'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {tr(cal.checkingOffNote, { month: currentMonthKey })}
            </span>
          </div>

          {filteredBills.length === 0 ? (
            <EmptyState
              title={cal.noBillsFilterTitle}
              description={cal.noBillsFilterDesc}
              actionLabel={canManageBills ? cal.addRecurringBtn : undefined}
              onAction={canManageBills ? () => openCreateBill('subscription') : undefined}
            />
          ) : (
            <Panel className="overflow-hidden">
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredBills.map((bill) => {
                  const paid = bill.lastPaidMonth === currentMonthKey;
                  const monthlyEq =
                    toNumber(bill.amount) * toMonthlyMultiplier(bill.frequency);
                  return (
                    <div
                      key={bill.id}
                      className={`px-5 py-4 flex flex-wrap items-center justify-between gap-4 ${
                        !bill.isActive ? 'opacity-65' : ''
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={() => void onToggleBillPaid(bill.id, currentMonthKey).catch(() => {})}
                          className="shrink-0 cursor-pointer group"
                          aria-label={`${cal.markPaidBtn}: ${bill.title}`}
                        >
                          {paid ? (
                            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Circle className="w-5 h-5 text-slate-400 group-hover:text-emerald-600" />
                          )}
                        </button>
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
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {bill.kind === 'subscription'
                              ? cal.billKindSubscription
                              : cal.billKindBill}
                            {' · '}
                            {cal.frequencies[bill.frequency]}
                            {bill.vendor ? ` · ${bill.vendor}` : ''}
                            {' · '}
                            {tr(dict.goals.dueDayLabel, { day: bill.dueDay })}
                            {bill.nextDueDate
                              ? ` · ${cal.nextDuePrefix} ${formatDateShort(bill.nextDueDate, locale)}`
                              : ''}
                            {bill.autopay ? ` · ${cal.autopayLabel}` : ''}
                            {!bill.isActive ? ` · ${cal.pausedBadge}` : ''}
                            {' · '}
                            {bill.scope === 'shared' ? c.shared : c.personal}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-4 shrink-0">
                        <div className="text-right">
                          <div className="text-sm font-semibold tabular-nums font-mono-num text-slate-900 dark:text-slate-100">
                            {formatCurrency(bill.amount, currency, locale)}
                          </div>
                          {bill.frequency !== 'monthly' && (
                            <div className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                              ~{formatCurrency(monthlyEq, currency, locale)}{cal.monthlyEqSuffix}
                            </div>
                          )}
                        </div>

                        {canManageBills && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                void onUpdateBill(bill.id, { isActive: !bill.isActive }).catch(
                                  () => {}
                                )
                              }
                              title={bill.isActive ? cal.pauseBill : cal.resumeBill}
                              aria-label={`${bill.isActive ? cal.pauseBill : cal.resumeBill} ${bill.title}`}
                              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              {bill.isActive ? (
                                <Pause className="w-3.5 h-3.5" />
                              ) : (
                                <Play className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditBill(bill)}
                              aria-label={`${c.edit} ${bill.title}`}
                              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteBill(bill)}
                              aria-label={`${c.delete} ${bill.title}`}
                              className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Panel>
          )}
        </div>
      )}

      {/* TAB 3: REMINDERS & LIVE NOTIFICATIONS */}
      {tab === 'reminders' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Custom Reminders */}
          <Panel className="lg:col-span-6 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {cal.financialRemindersTitle}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {cal.financialRemindersSub}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {(['open', 'completed'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setReminderFilter(f)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      reminderFilter === f
                        ? 'bg-[#0F2942] text-white dark:bg-emerald-600'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {f === 'open' ? cal.filterActive : cal.filterCompleted}
                  </button>
                ))}
              </div>
            </div>

            {filteredReminders.length === 0 ? (
              <EmptyState
                title={
                  reminderFilter === 'open'
                    ? cal.noActiveRemindersTitle
                    : cal.noCompletedRemindersTitle
                }
                description={cal.remindersEmptyDesc}
                actionLabel={
                  canManageCalendar && reminderFilter === 'open'
                    ? cal.createReminderBtn
                    : undefined
                }
                onAction={
                  canManageCalendar && reminderFilter === 'open'
                    ? () => openCreateReminder()
                    : undefined
                }
              />
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredReminders.map((rem) => (
                  <div
                    key={rem.id}
                    className="py-3 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {rem.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {c.dueDate}: {formatDateShort(rem.dueDate, locale)}
                        {' · '}
                        {cal.reminderCategories[rem.category] ?? rem.category}
                        {' · '}
                        {cal.reminderStatuses[rem.status] ?? rem.status}
                        {rem.amount ? ` · ${formatCurrency(rem.amount, currency, locale)}` : ''}
                      </div>
                      {rem.notes && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          {rem.notes}
                        </p>
                      )}
                    </div>

                    {canManageCalendar && (
                      <div className="flex items-center gap-1 shrink-0">
                        {rem.status !== 'completed' ? (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                void onUpdateReminder(rem.id, { status: 'completed' }).catch(
                                  () => {}
                                )
                              }
                              title={cal.completeBtn}
                              aria-label={`${cal.completeBtn} ${rem.title}`}
                              className="p-1.5 rounded-md text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void onUpdateReminder(rem.id, {
                                  status: 'snoozed',
                                  dueDate: addDaysIso(rem.dueDate, 3),
                                  reminderDate: addDaysIso(rem.reminderDate, 3),
                                }).catch(() => {})
                              }
                              title={cal.snooze3d}
                              aria-label={`${cal.snooze3d} ${rem.title}`}
                              className="p-1.5 rounded-md text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                            >
                              <Clock className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              void onUpdateReminder(rem.id, { status: 'active' }).catch(() => {})
                            }
                            className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline px-1.5 cursor-pointer"
                          >
                            {cal.reopenBtn}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteReminder(rem)}
                          aria-label={`${c.delete} ${rem.title}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Panel>

          {/* Live Notifications */}
          <Panel className="lg:col-span-6 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#0F2942] dark:text-emerald-400" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    {cal.notificationsFeedTitle}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {cal.notificationsFeedSub}
                  </p>
                </div>
              </div>
              {kpis.unreadAlerts > 0 && (
                <button
                  type="button"
                  onClick={() => void onMarkAllNotificationsRead().catch(() => {})}
                  className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer shrink-0"
                >
                  {dict.shell.markAllRead}
                </button>
              )}
            </div>

            {activeNotifications.length === 0 ? (
              <EmptyState
                title={cal.allCaughtUpTitle}
                description={cal.allCaughtUpDesc}
              />
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {activeNotifications.map((notif) => {
                  const sevText =
                    notif.severity === 'urgent'
                      ? 'text-rose-700 dark:text-rose-400'
                      : notif.severity === 'warning'
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-500 dark:text-slate-400';
                  const localized = localizeNotification(notif, dict, currency, locale);
                  const sevLabel =
                    cal.severityLabels[notif.severity] ?? notif.severity;

                  return (
                    <div
                      key={notif.id}
                      className={`py-3 space-y-1.5 ${notif.isRead ? 'opacity-70' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            {!notif.isRead && (
                              <span className="w-2 h-2 rounded-full bg-emerald-600 dark:bg-emerald-400 shrink-0" />
                            )}
                            <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                              {localized.title}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                            {localized.message}
                          </p>
                          <div className={`text-[11px] font-medium mt-1 ${sevText}`}>
                            {sevLabel.toUpperCase()}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 text-xs pt-0.5">
                        <button
                          type="button"
                          onClick={() => onNavigate(notif.actionSection)}
                          className="text-emerald-700 dark:text-emerald-400 font-medium hover:underline cursor-pointer"
                        >
                          {cal.viewInSection} · {dict.nav[notif.actionSection]}
                        </button>
                        {!notif.isRead && (
                          <button
                            type="button"
                            onClick={() => void onMarkNotificationRead(notif.id, true).catch(() => {})}
                            className="text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                          >
                            {dict.shell.markReadBtn}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void onDismissNotification(notif.id).catch(() => {})}
                          className="text-slate-500 dark:text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:underline cursor-pointer"
                        >
                          {c.dismiss}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* Bill / Subscription Modal */}
      <Modal
        open={billModalOpen}
        onClose={() => {
          setModalError(null);
          setBillModalOpen(false);
        }}
        title={
          editingBill
            ? billKind === 'subscription'
              ? cal.modalEditSub
              : cal.modalEditBill
            : billKind === 'subscription'
              ? cal.modalAddSub
              : cal.modalAddBill
        }
        subtitle={cal.modalBillSub}
      >
        <form onSubmit={handleBillSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="cal-bill-kind">{cal.billKindLabel}</FieldLabel>
              <select
                id="cal-bill-kind"
                value={billKind}
                onChange={(e) => setBillKind(e.target.value as BillKind)}
                className={inputClassName}
              >
                <option value="bill">{cal.billKindBill}</option>
                <option value="subscription">{cal.billKindSubscription}</option>
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="cal-bill-freq">{cal.frequencyLabel}</FieldLabel>
              <select
                id="cal-bill-freq"
                value={billFrequency}
                onChange={(e) => setBillFrequency(e.target.value as BillFrequency)}
                className={inputClassName}
              >
                <option value="weekly">{cal.frequencies.weekly}</option>
                <option value="biweekly">{cal.frequencies.biweekly}</option>
                <option value="monthly">{cal.frequencies.monthly}</option>
                <option value="quarterly">{cal.frequencies.quarterly}</option>
                <option value="yearly">{cal.frequencies.yearly}</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="cal-bill-title">{c.title}</FieldLabel>
              <input
                id="cal-bill-title"
                required
                value={billTitle}
                onChange={(e) => setBillTitle(e.target.value)}
                placeholder={
                  billKind === 'subscription'
                    ? cal.titlePlaceholderSub
                    : cal.titlePlaceholderBill
                }
                className={inputClassName}
              />
            </div>
            <div>
              <FieldLabel htmlFor="cal-bill-vendor">{cal.vendorLabel}</FieldLabel>
              <input
                id="cal-bill-vendor"
                value={billVendor}
                onChange={(e) => setBillVendor(e.target.value)}
                placeholder={cal.vendorPlaceholder}
                className={inputClassName}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <FieldLabel htmlFor="cal-bill-amt">{c.amount}</FieldLabel>
              <input
                id="cal-bill-amt"
                type="number"
                step={isZeroDecimal ? '1' : '0.01'}
                min={isZeroDecimal ? '1' : '0.01'}
                required
                value={billAmount}
                onChange={(e) => setBillAmount(e.target.value)}
                placeholder={isZeroDecimal ? '0' : '0.00'}
                className={`${inputClassName} font-mono-num`}
              />
            </div>
            <div>
              <FieldLabel htmlFor="cal-bill-day">{cal.dueDayRangeLabel}</FieldLabel>
              <input
                id="cal-bill-day"
                type="number"
                min="1"
                max="31"
                required
                value={billDueDay}
                onChange={(e) => setBillDueDay(e.target.value)}
                className={`${inputClassName} font-mono-num`}
              />
            </div>
            <div>
              <FieldLabel htmlFor="cal-bill-next">{cal.nextDueDateLabel}</FieldLabel>
              <input
                id="cal-bill-next"
                type="date"
                value={billNextDueDate}
                onChange={(e) => {
                  setBillNextDueDate(e.target.value);
                  if (e.target.value) {
                    const dayPart = Number(e.target.value.slice(8, 10));
                    if (dayPart >= 1 && dayPart <= 31) setBillDueDay(String(dayPart));
                  }
                }}
                className={inputClassName}
              />
            </div>
            <div>
              <FieldLabel htmlFor="cal-bill-lead">{cal.reminderDaysBefore}</FieldLabel>
              <input
                id="cal-bill-lead"
                type="number"
                min="0"
                max="30"
                value={billReminderLead}
                onChange={(e) => setBillReminderLead(e.target.value)}
                className={`${inputClassName} font-mono-num`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <FieldLabel htmlFor="cal-bill-cat">{c.category}</FieldLabel>
              <select
                id="cal-bill-cat"
                value={billCategoryId}
                onChange={(e) => setBillCategoryId(e.target.value)}
                className={inputClassName}
              >
                <option value="">{c.uncategorized}</option>
                {data.categories
                  .filter((cat) => cat.type === 'expense')
                  .map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {translateCategoryName(cat.name, dict)}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="cal-bill-acc">{dict.goals.paymentAccountLabel}</FieldLabel>
              <select
                id="cal-bill-acc"
                value={billAccountId}
                onChange={(e) => setBillAccountId(e.target.value)}
                className={inputClassName}
              >
                <option value="">{c.none}</option>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="cal-bill-scope">{c.scope}</FieldLabel>
              <select
                id="cal-bill-scope"
                value={billScope}
                onChange={(e) => setBillScope(e.target.value as RecordScope)}
                className={inputClassName}
              >
                <option value="personal">{c.privatePersonal}</option>
                <option value="shared">{c.sharedHousehold}</option>
              </select>
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={billAutopay}
              onChange={(e) => setBillAutopay(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
            />
            <span>{cal.autopayLabel}</span>
          </label>

          {modalError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
            >
              {modalError}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setModalError(null);
                setBillModalOpen(false);
              }}
              className={secondaryBtnClassName}
            >
              {c.cancel}
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClassName}>
              {saving ? c.saving : editingBill ? c.save : cal.saveItemBtn}
            </button>
          </div>
        </form>
      </Modal>

      {/* Reminder Modal */}
      <Modal
        open={remModalOpen}
        onClose={() => {
          setModalError(null);
          setRemModalOpen(false);
        }}
        title={cal.modalReminderTitle}
        subtitle={cal.modalReminderSub}
      >
        <form onSubmit={handleReminderSubmit} className="space-y-4">
          <div>
            <FieldLabel htmlFor="rem-title">{cal.reminderTitle}</FieldLabel>
            <input
              id="rem-title"
              required
              value={remTitle}
              onChange={(e) => setRemTitle(e.target.value)}
              placeholder={cal.reminderTitlePlaceholder}
              className={inputClassName}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <FieldLabel htmlFor="rem-due">{c.dueDate}</FieldLabel>
              <input
                id="rem-due"
                type="date"
                required
                value={remDueDate}
                onChange={(e) => {
                  setRemDueDate(e.target.value);
                  if (!remDate) setRemDate(e.target.value);
                }}
                className={inputClassName}
              />
            </div>
            <div>
              <FieldLabel htmlFor="rem-date">{cal.reminderDate}</FieldLabel>
              <input
                id="rem-date"
                type="date"
                required
                value={remDate}
                onChange={(e) => setRemDate(e.target.value)}
                className={inputClassName}
              />
            </div>
            <div>
              <FieldLabel htmlFor="rem-cat">{cal.reminderCategory}</FieldLabel>
              <select
                id="rem-cat"
                value={remCategory}
                onChange={(e) => setRemCategory(e.target.value as Reminder['category'])}
                className={inputClassName}
              >
                <option value="custom">{cal.reminderCategories.custom}</option>
                <option value="bill">{cal.reminderCategories.bill}</option>
                <option value="subscription">{cal.reminderCategories.subscription}</option>
                <option value="debt">{cal.reminderCategories.debt}</option>
                <option value="reservation">{cal.reminderCategories.reservation}</option>
                <option value="goal">{cal.reminderCategories.goal}</option>
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="rem-amt">
                {c.amount} ({cal.optionalAmt})
              </FieldLabel>
              <input
                id="rem-amt"
                type="number"
                step={isZeroDecimal ? '1' : '0.01'}
                min="0"
                value={remAmount}
                onChange={(e) => setRemAmount(e.target.value)}
                placeholder={isZeroDecimal ? '0' : '0.00'}
                className={`${inputClassName} font-mono-num`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel htmlFor="rem-scope">{c.scope}</FieldLabel>
              <select
                id="rem-scope"
                value={remScope}
                onChange={(e) => setRemScope(e.target.value as RecordScope)}
                className={inputClassName}
              >
                <option value="personal">{c.privatePersonal}</option>
                <option value="shared">{c.sharedHousehold}</option>
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="rem-notes">{c.optionalNotes}</FieldLabel>
              <input
                id="rem-notes"
                value={remNotes}
                onChange={(e) => setRemNotes(e.target.value)}
                placeholder={cal.reminderNotesPlaceholder}
                className={inputClassName}
              />
            </div>
          </div>

          {modalError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
            >
              {modalError}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setModalError(null);
                setRemModalOpen(false);
              }}
              className={secondaryBtnClassName}
            >
              {c.cancel}
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClassName}>
              {saving ? cal.schedulingBtn : cal.saveReminderBtn}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmDeleteBill !== null}
        onClose={() => !deletingCalItem && setConfirmDeleteBill(null)}
        onConfirm={async () => {
          if (!confirmDeleteBill) return;
          setDeletingCalItem(true);
          try {
            await onDeleteBill(confirmDeleteBill.id);
            setConfirmDeleteBill(null);
          } catch {
            setConfirmDeleteBill(null);
          } finally {
            setDeletingCalItem(false);
          }
        }}
        title={c.confirmDeleteTitle}
        message={
          confirmDeleteBill
            ? `${confirmDeleteBill.title} (${formatCurrency(confirmDeleteBill.amount, currency, locale)})`
            : ''
        }
        confirmLabel={c.delete}
        confirmingLabel={c.deleting}
        loading={deletingCalItem}
      />

      <ConfirmDialog
        open={confirmDeleteReminder !== null}
        onClose={() => !deletingCalItem && setConfirmDeleteReminder(null)}
        onConfirm={async () => {
          if (!confirmDeleteReminder) return;
          setDeletingCalItem(true);
          try {
            await onDeleteReminder(confirmDeleteReminder.id);
            setConfirmDeleteReminder(null);
          } catch {
            setConfirmDeleteReminder(null);
          } finally {
            setDeletingCalItem(false);
          }
        }}
        title={c.confirmDeleteTitle}
        message={confirmDeleteReminder ? confirmDeleteReminder.title : ''}
        confirmLabel={c.delete}
        confirmingLabel={c.deleting}
        loading={deletingCalItem}
      />
    </div>
  );
};

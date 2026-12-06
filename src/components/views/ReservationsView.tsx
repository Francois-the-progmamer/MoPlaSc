import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Lock, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { convertCurrency } from '../../lib/currency';
import { formatCurrency, formatDateShort, toNumber } from '../../lib/formatters';
import { RecordScope, Reservation, ReservationPurpose, WorkspaceData } from '../../types/finance';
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

interface ReservationsViewProps {
  data: WorkspaceData;
  canManage: boolean;
  onCreateReservation: (payload: {
    accountId: number;
    title: string;
    purpose: ReservationPurpose;
    amount: number;
    dueDate: string | null;
    linkedDebtId: number | null;
    linkedGoalId: number | null;
    linkedBillId: number | null;
    scope: RecordScope;
    notes: string | null;
  }) => Promise<void>;
  onUpdateReservation: (
    id: number,
    payload: {
      title?: string;
      purpose?: ReservationPurpose;
      amount?: number;
      dueDate?: string | null;
      status?: 'active' | 'released' | 'fulfilled';
      notes?: string | null;
      recordPaymentTransaction?: boolean;
    }
  ) => Promise<void>;
  onDeleteReservation: (id: number) => Promise<void>;
}

const PURPOSE_KEYS: ReservationPurpose[] = [
  'rent',
  'fees',
  'repayment',
  'goal',
  'taxes',
  'other',
];

export const ReservationsView: React.FC<ReservationsViewProps> = ({
  data,
  canManage,
  onCreateReservation,
  onUpdateReservation,
  onDeleteReservation,
}) => {
  const { dict, tr, formatLocale } = useLanguage();
  const currency = data.profile.currency || data.household.baseCurrency || 'RWF';
  const locale = formatLocale(data.profile.locale);

  const [statusFilter, setStatusFilter] = useState<'active' | 'all' | 'fulfilled' | 'released'>('active');
  const [purposeFilter, setPurposeFilter] = useState<string>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Reservation | null>(null);
  const [accountId, setAccountId] = useState<string>(
    data.accounts.find((a) => a.type !== 'credit')
      ? String(data.accounts.find((a) => a.type !== 'credit')!.id)
      : ''
  );
  const [title, setTitle] = useState('');
  const [purpose, setPurpose] = useState<ReservationPurpose>('rent');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [linkedDebtId, setLinkedDebtId] = useState<string>('');
  const [linkedGoalId, setLinkedGoalId] = useState<string>('');
  const [linkedBillId, setLinkedBillId] = useState<string>('');
  const [scope, setScope] = useState<RecordScope>('personal');
  const [notes, setNotes] = useState('');

  const [fulfillTarget, setFulfillTarget] = useState<Reservation | null>(null);
  const [recordTxOnFulfill, setRecordTxOnFulfill] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteRes, setConfirmDeleteRes] = useState<Reservation | null>(null);
  const [deletingRes, setDeletingRes] = useState(false);

  const liquidAccounts = useMemo(
    () => data.accounts.filter((a) => a.type !== 'credit'),
    [data.accounts]
  );

  useEffect(() => {
    if (!liquidAccounts.length) {
      if (accountId !== '') setAccountId('');
      return;
    }
    if (!liquidAccounts.some((a) => String(a.id) === accountId)) {
      setAccountId(String(liquidAccounts[0].id));
    }
  }, [liquidAccounts, accountId]);

  const accountMap = useMemo(
    () => new Map(data.accounts.map((a) => [a.id, a])),
    [data.accounts]
  );

  const metrics = useMemo(() => {
    const liquidList = data.accounts.filter((a) => a.type !== 'credit');
    const actualLiquid = liquidList.reduce(
      (s, a) => s + convertCurrency(toNumber(a.balance), a.currency || currency, currency),
      0
    );
    const activeReservations = data.reservations.filter((r) => r.status === 'active');
    const totalReserved = activeReservations.reduce(
      (s, r) =>
        s +
        convertCurrency(
          toNumber(r.amount),
          accountMap.get(r.accountId)?.currency || currency,
          currency
        ),
      0
    );
    const availableFunds = actualLiquid - totalReserved;

    const perAccount = liquidList.map((acc) => {
      const actual = toNumber(acc.balance);
      const reserved = activeReservations
        .filter((r) => r.accountId === acc.id)
        .reduce((s, r) => s + toNumber(r.amount), 0);
      return {
        account: acc,
        actual,
        reserved,
        available: actual - reserved,
      };
    });

    return {
      actualLiquid,
      totalReserved,
      availableFunds,
      activeCount: activeReservations.length,
      perAccount,
    };
  }, [data.accounts, data.reservations, accountMap, currency]);

  const filteredReservations = useMemo(() => {
    return data.reservations.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (purposeFilter !== 'all' && r.purpose !== purposeFilter) return false;
      return true;
    });
  }, [data.reservations, statusFilter, purposeFilter]);

  const resCurrency = accountMap.get(Number(accountId))?.currency || currency;
  const isZeroDecimalRes = resCurrency === 'RWF' || resCurrency === 'JPY';

  const [localError, setLocalError] = useState<string | null>(null);

  const openNewModal = () => {
    setLocalError(null);
    setEditing(null);
    const firstLiquid = liquidAccounts[0];
    setAccountId(firstLiquid ? String(firstLiquid.id) : '');
    setTitle('');
    setPurpose('rent');
    setAmount('');
    setDueDate('');
    setLinkedDebtId('');
    setLinkedGoalId('');
    setLinkedBillId('');
    setScope('personal');
    setNotes('');
    setModalOpen(true);
  };

  const openEditModal = (res: Reservation) => {
    setLocalError(null);
    setEditing(res);
    setAccountId(String(res.accountId));
    setTitle(res.title);
    setPurpose(res.purpose);
    const accCurr = accountMap.get(res.accountId)?.currency || currency;
    setAmount(
      accCurr === 'RWF' || accCurr === 'JPY'
        ? String(Math.round(toNumber(res.amount)))
        : res.amount
    );
    setDueDate(res.dueDate || '');
    setLinkedDebtId(res.linkedDebtId ? String(res.linkedDebtId) : '');
    setLinkedGoalId(res.linkedGoalId ? String(res.linkedGoalId) : '');
    setLinkedBillId(res.linkedBillId ? String(res.linkedBillId) : '');
    setScope(res.scope);
    setNotes(res.notes || '');
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId) return;
    setSaving(true);
    setLocalError(null);
    try {
      if (editing) {
        await onUpdateReservation(editing.id, {
          title,
          purpose,
          amount: Number(amount) || 0,
          dueDate: dueDate || null,
          notes: notes.trim() || null,
        });
      } else {
        await onCreateReservation({
          accountId: Number(accountId),
          title,
          purpose,
          amount: Number(amount) || 0,
          dueDate: dueDate || null,
          linkedDebtId: linkedDebtId ? Number(linkedDebtId) : null,
          linkedGoalId: linkedGoalId ? Number(linkedGoalId) : null,
          linkedBillId: linkedBillId ? Number(linkedBillId) : null,
          scope,
          notes: notes.trim() || null,
        });
      }
      setModalOpen(false);
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setSaving(false);
    }
  };

  const handleFulfillConfirm = async () => {
    if (!fulfillTarget) return;
    setSaving(true);
    setLocalError(null);
    try {
      await onUpdateReservation(fulfillTarget.id, {
        status: 'fulfilled',
        recordPaymentTransaction: recordTxOnFulfill,
      });
      setFulfillTarget(null);
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setSaving(false);
    }
  };

  const coveragePct =
    metrics.actualLiquid > 0
      ? Math.min(999, Math.round((metrics.totalReserved / metrics.actualLiquid) * 100))
      : 0;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label={dict.reservations.actualLiquidBalance}
          value={formatCurrency(metrics.actualLiquid, currency, locale)}
          detail={dict.reservations.trueBankUnchanged}
          tone="neutral"
        />
        <StatCard
          label={dict.reservations.reservedFundsTitle}
          value={formatCurrency(metrics.totalReserved, currency, locale)}
          detail={tr(dict.reservations.activeEarmarks, { count: metrics.activeCount })}
          tone="amber"
        />
        <StatCard
          label={dict.reservations.availableFundsTitle}
          value={formatCurrency(metrics.availableFunds, currency, locale)}
          detail={dict.reservations.actualMinusActive}
          tone={metrics.availableFunds >= 0 ? 'emerald' : 'crimson'}
        />
        <StatCard
          label={dict.reservations.coverageRatio}
          value={`${coveragePct}%`}
          detail={tr(dict.reservations.coverageShareDetail, { pct: coveragePct })}
          tone={metrics.totalReserved > metrics.actualLiquid ? 'crimson' : 'neutral'}
        />
      </div>

      {/* Per-Account Actual vs Reserved vs Available Breakdown */}
      {metrics.perAccount.length > 0 && (
        <Panel className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {dict.reservations.availableByAccount}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {dict.reservations.availableByAccountSub}
              </p>
            </div>
            {canManage && data.accounts.length > 0 && (
              <button
                type="button"
                onClick={openNewModal}
                className={`${primaryBtnClassName} inline-flex items-center gap-1.5`}
              >
                <Plus className="w-4 h-4" />
                <span>{dict.reservations.reserveMoneyBtn}</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {metrics.perAccount.map(({ account, actual, reserved, available }) => {
              const pct = actual > 0 ? Math.min(100, Math.round((reserved / actual) * 100)) : 0;
              const shortfall = available < 0;
              return (
                <div
                  key={account.id}
                  className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {account.name}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      •••• {account.mask}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {dict.reservations.actualCol}
                      </div>
                      <div className="font-semibold tabular-nums font-mono-num text-slate-800 dark:text-slate-200">
                        {formatCurrency(actual, account.currency || currency, locale)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {dict.reservations.reservedCol}
                      </div>
                      <div className="font-semibold tabular-nums font-mono-num text-amber-700 dark:text-amber-400">
                        -{formatCurrency(reserved, account.currency || currency, locale)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {dict.reservations.availableCol}
                      </div>
                      <div
                        className={`font-semibold tabular-nums font-mono-num ${
                          shortfall
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {formatCurrency(available, account.currency || currency, locale)}
                      </div>
                    </div>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        shortfall ? 'bg-rose-600' : 'bg-amber-500'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {(
            [
              ['active', tr(dict.reservations.activeHoldsTab, { count: metrics.activeCount })],
              ['fulfilled', dict.common.fulfilled],
              ['released', dict.common.released],
              ['all', dict.common.all],
            ] as const
          ).map(([st, lbl]) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        <select
          aria-label={dict.reservations.filterPurposeAria}
          value={purposeFilter}
          onChange={(e) => setPurposeFilter(e.target.value)}
          className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
        >
          <option value="all">{dict.reservations.allPurposes}</option>
          {PURPOSE_KEYS.map((k) => (
            <option key={k} value={k}>
              {dict.reservations.purposes[k]}
            </option>
          ))}
        </select>
      </div>

      {/* Reservations List */}
      {filteredReservations.length === 0 ? (
        <EmptyState
          title={dict.reservations.emptyTitle}
          description={dict.reservations.emptyDesc}
          actionLabel={
            canManage && data.accounts.length > 0
              ? dict.reservations.createReservationBtn
              : undefined
          }
          onAction={canManage && data.accounts.length > 0 ? openNewModal : undefined}
        />
      ) : (
        <Panel className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">{dict.reservations.reservationCol}</th>
                <th className="py-3 px-4">{dict.reservations.purposeCol}</th>
                <th className="py-3 px-4">{dict.reservations.accountCol}</th>
                <th className="py-3 px-4">{dict.reservations.dueDateCol}</th>
                <th className="py-3 px-4">{dict.reservations.statusCol}</th>
                <th className="py-3 px-4 text-right">{dict.reservations.reservedAmountCol}</th>
                <th className="py-3 px-4 text-right">{dict.reservations.actionsCol}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredReservations.map((res) => {
                const acc = accountMap.get(res.accountId);
                return (
                  <tr key={res.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {res.title}
                      </div>
                      {res.notes && (
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {res.notes}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400">
                      {dict.reservations.purposes[res.purpose] || res.purpose}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400">
                      {acc?.name || dict.common.account}
                    </td>
                    <td className="py-3 px-4 text-xs tabular-nums text-slate-600 dark:text-slate-400">
                      {res.dueDate ? formatDateShort(res.dueDate, locale) : dict.reservations.flexibleDate}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span
                        className={
                          res.status === 'active'
                            ? 'text-amber-700 dark:text-amber-400 font-medium'
                            : res.status === 'fulfilled'
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {res.status === 'active'
                          ? dict.reservations.activeHoldStatus
                          : res.status === 'fulfilled'
                            ? dict.common.fulfilled
                            : dict.common.released}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-semibold tabular-nums font-mono-num text-slate-900 dark:text-slate-100">
                      {formatCurrency(res.amount, acc?.currency || currency, locale)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {canManage && (
                        <div className="inline-flex items-center gap-1.5">
                          {res.status === 'active' && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setLocalError(null);
                                  setRecordTxOnFulfill(true);
                                  setFulfillTarget(res);
                                }}
                                title={dict.reservations.fulfillOnlyBtn}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 rounded cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>{dict.common.fulfill}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void onUpdateReservation(res.id, { status: 'released' }).catch(
                                    () => {}
                                  )
                                }
                                title={dict.reservations.releaseTooltip}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>{dict.common.release}</span>
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(res)}
                            aria-label={tr(dict.reservations.editAria, { title: res.title })}
                            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteRes(res)}
                            aria-label={tr(dict.reservations.deleteAria, { title: res.title })}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>
      )}

      {/* Create/Edit Reservation Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editing
            ? dict.reservations.editModalTitle
            : dict.reservations.createModalTitle
        }
        subtitle={dict.reservations.modalSubtitle2}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <FieldLabel htmlFor="res-title">{dict.reservations.titleLabel}</FieldLabel>
            <input
              id="res-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={dict.reservations.titlePlaceholder}
              className={inputClassName}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {!editing && (
              <div>
                <FieldLabel htmlFor="res-acc">
                  {dict.reservations.liquidAccountLabel}
                </FieldLabel>
                {liquidAccounts.length === 0 ? (
                  <p className="text-xs text-rose-600 dark:text-rose-400">
                    {dict.reservations.noLiquidAccountWarn}
                  </p>
                ) : (
                  <select
                    id="res-acc"
                    required
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    className={inputClassName}
                  >
                    {liquidAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({formatCurrency(a.balance, a.currency || currency, locale)})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
            <div className={editing ? 'sm:col-span-2' : ''}>
              <FieldLabel htmlFor="res-purpose">
                {dict.reservations.purposeLabel}
              </FieldLabel>
              <select
                id="res-purpose"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value as ReservationPurpose)}
                className={inputClassName}
              >
                {PURPOSE_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {dict.reservations.purposes[k]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <FieldLabel htmlFor="res-amt">
                {dict.common.amount} ({resCurrency})
              </FieldLabel>
              <input
                id="res-amt"
                type="number"
                step={isZeroDecimalRes ? '1' : '0.01'}
                min={isZeroDecimalRes ? '1' : '0.01'}
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={isZeroDecimalRes ? '0' : '0.00'}
                className={`${inputClassName} font-mono-num`}
              />
            </div>
            <div>
              <FieldLabel htmlFor="res-due">{dict.reservations.targetDateLabel}</FieldLabel>
              <input
                id="res-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className={inputClassName}
              />
            </div>
            {!editing && (
              <div>
                <FieldLabel htmlFor="res-scope">{dict.reservations.privacyLabel}</FieldLabel>
                <select
                  id="res-scope"
                  value={scope}
                  onChange={(e) => setScope(e.target.value as RecordScope)}
                  className={inputClassName}
                >
                  <option value="personal">{dict.common.personal}</option>
                  <option value="shared">{dict.common.shared}</option>
                </select>
              </div>
            )}
          </div>

          {!editing && purpose === 'repayment' && data.debts.length > 0 && (
            <div>
              <FieldLabel htmlFor="res-debt">{dict.reservations.linkedDebt}</FieldLabel>
              <select
                id="res-debt"
                value={linkedDebtId}
                onChange={(e) => setLinkedDebtId(e.target.value)}
                className={inputClassName}
              >
                <option value="">{dict.common.none}</option>
                {data.debts
                  .filter((d) => d.status !== 'settled')
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title} ({formatCurrency(d.remainingAmount, d.currency || currency, locale)})
                    </option>
                  ))}
              </select>
            </div>
          )}

          {!editing && purpose === 'goal' && data.goals.length > 0 && (
            <div>
              <FieldLabel htmlFor="res-goal">{dict.reservations.linkedGoal}</FieldLabel>
              <select
                id="res-goal"
                value={linkedGoalId}
                onChange={(e) => setLinkedGoalId(e.target.value)}
                className={inputClassName}
              >
                <option value="">{dict.common.none}</option>
                {data.goals.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          {!editing && (purpose === 'rent' || purpose === 'fees') && data.bills.length > 0 && (
            <div>
              <FieldLabel htmlFor="res-bill">{dict.reservations.linkedBill}</FieldLabel>
              <select
                id="res-bill"
                value={linkedBillId}
                onChange={(e) => setLinkedBillId(e.target.value)}
                className={inputClassName}
              >
                <option value="">{dict.common.none}</option>
                {data.bills.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <FieldLabel htmlFor="res-notes">{dict.common.notes}</FieldLabel>
            <input
              id="res-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={dict.reservations.notesPlaceholder}
              className={inputClassName}
            />
          </div>

          {localError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
            >
              {localError}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setLocalError(null);
                setModalOpen(false);
              }}
              className={secondaryBtnClassName}
            >
              {dict.common.cancel}
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClassName}>
              {saving
                ? dict.common.saving
                : editing
                  ? dict.reservations.updateReservationBtn
                  : dict.reservations.createReservationBtn}
            </button>
          </div>
        </form>
      </Modal>

      {/* Fulfill Confirmation Modal */}
      <Modal
        open={fulfillTarget !== null}
        onClose={() => {
          setLocalError(null);
          setFulfillTarget(null);
        }}
        title={dict.reservations.fulfillModalTitle}
      >
        {fulfillTarget && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {tr(dict.reservations.fulfillConfirmPrompt, {
                title: fulfillTarget.title,
                amount: formatCurrency(
                  fulfillTarget.amount,
                  accountMap.get(fulfillTarget.accountId)?.currency || currency,
                  locale
                ),
              })}
            </p>
            <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={recordTxOnFulfill}
                onChange={(e) => setRecordTxOnFulfill(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span>
                {tr(dict.reservations.fulfillRecordTxCheck, {
                  account: accountMap.get(fulfillTarget.accountId)?.name || dict.common.account,
                })}
              </span>
            </label>
            {localError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
              >
                {localError}
              </div>
            )}
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setLocalError(null);
                  setFulfillTarget(null);
                }}
                className={secondaryBtnClassName}
              >
                {dict.common.cancel}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleFulfillConfirm}
                className={primaryBtnClassName}
              >
                {saving
                  ? dict.reservations.processingBtn
                  : dict.reservations.confirmFulfilledBtn}
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={confirmDeleteRes !== null}
        onClose={() => !deletingRes && setConfirmDeleteRes(null)}
        onConfirm={async () => {
          if (!confirmDeleteRes) return;
          setDeletingRes(true);
          try {
            await onDeleteReservation(confirmDeleteRes.id);
            setConfirmDeleteRes(null);
          } catch {
            setConfirmDeleteRes(null);
          } finally {
            setDeletingRes(false);
          }
        }}
        title={dict.common.confirmDeleteTitle}
        message={
          confirmDeleteRes
            ? `${confirmDeleteRes.title} (${formatCurrency(
                confirmDeleteRes.amount,
                accountMap.get(confirmDeleteRes.accountId)?.currency || currency,
                locale
              )})`
            : ''
        }
        confirmLabel={dict.common.delete}
        confirmingLabel={dict.common.deleting}
        loading={deletingRes}
      />
    </div>
  );
};

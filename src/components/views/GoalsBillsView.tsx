import React, { useEffect, useState } from 'react';
import { CheckCircle2, Circle, Plus, Trash2 } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { translateCategoryName } from '../../i18n';
import {
  formatCurrency,
  formatDateShort,
  getMonthKey,
  toNumber,
} from '../../lib/formatters';
import { Bill, RecordScope, SavingsGoal, WorkspaceData } from '../../types/finance';
import {
  ConfirmDialog,
  EmptyState,
  FieldLabel,
  inputClassName,
  Modal,
  Panel,
  primaryBtnClassName,
  secondaryBtnClassName,
} from '../ui/Primitives';

interface GoalsBillsViewProps {
  data: WorkspaceData;
  canManageGoals: boolean;
  canManageBills: boolean;
  onCreateGoal: (payload: {
    title: string;
    targetAmount: number;
    currentAmount: number;
    targetDate: string;
    priority: 'high' | 'medium' | 'low';
    scope: RecordScope;
    linkedAccountId: number | null;
  }) => Promise<void>;
  onContributeGoal: (id: number, amount: number) => Promise<void>;
  onDeleteGoal: (id: number) => Promise<void>;
  onCreateBill: (payload: {
    title: string;
    amount: number;
    dueDay: number;
    categoryId: number | null;
    accountId: number | null;
    autopay: boolean;
    scope: RecordScope;
  }) => Promise<void>;
  onToggleBillPaid: (id: number, monthKey: string) => Promise<void>;
  onDeleteBill: (id: number) => Promise<void>;
}

export const GoalsBillsView: React.FC<GoalsBillsViewProps> = ({
  data,
  canManageGoals,
  canManageBills,
  onCreateGoal,
  onContributeGoal,
  onDeleteGoal,
  onCreateBill,
  onToggleBillPaid,
  onDeleteBill,
}) => {
  const { dict, tr, formatLocale } = useLanguage();
  const currency = data.profile.currency || data.household.baseCurrency || 'RWF';
  const locale = formatLocale(data.profile.locale);
  const currentMonth = getMonthKey();
  const isZeroDecimal = currency === 'RWF' || currency === 'JPY';

  const [goalModal, setGoalModal] = useState(false);
  const [goalTitle, setGoalTitle] = useState('');
  const [goalTarget, setGoalTarget] = useState('');
  const [goalCurrent, setGoalCurrent] = useState('0');
  const [goalDate, setGoalDate] = useState(
    new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10)
  );
  const [goalPriority, setGoalPriority] = useState<'high' | 'medium' | 'low'>('high');
  const [goalScope, setGoalScope] = useState<RecordScope>('personal');
  const [goalAccountId, setGoalAccountId] = useState<string>('');

  const [contribGoalId, setContribGoalId] = useState<number | null>(null);
  const [contribAmount, setContribAmount] = useState('');

  const [billModal, setBillModal] = useState(false);
  const [billTitle, setBillTitle] = useState('');
  const [billAmount, setBillAmount] = useState('');
  const [billDueDay, setBillDueDay] = useState('1');
  const [billCategoryId, setBillCategoryId] = useState<string>('');
  const [billAccountId, setBillAccountId] = useState<string>(
    data.accounts[0] ? String(data.accounts[0].id) : ''
  );
  const [billAutopay, setBillAutopay] = useState(false);
  const [billScope, setBillScope] = useState<RecordScope>('personal');

  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [confirmDeleteGoal, setConfirmDeleteGoal] = useState<SavingsGoal | null>(null);
  const [confirmDeleteBill, setConfirmDeleteBill] = useState<Bill | null>(null);
  const [deletingItem, setDeletingItem] = useState(false);

  useEffect(() => {
    if (!data.accounts.length) {
      if (billAccountId !== '') setBillAccountId('');
    } else if (!data.accounts.some((a) => String(a.id) === billAccountId)) {
      setBillAccountId(String(data.accounts[0].id));
    }
  }, [data.accounts, billAccountId]);

  const handleGoalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setLocalError(null);
    try {
      await onCreateGoal({
        title: goalTitle,
        targetAmount: Math.max(1, Number(goalTarget) || 0),
        currentAmount: Math.max(0, Number(goalCurrent) || 0),
        targetDate: goalDate,
        priority: goalPriority,
        scope: goalScope,
        linkedAccountId: goalAccountId ? Number(goalAccountId) : null,
      });
      setGoalModal(false);
      setGoalTitle('');
      setGoalTarget('');
      setGoalCurrent('0');
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setSaving(false);
    }
  };

  const handleContribSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contribGoalId) return;
    setSaving(true);
    setLocalError(null);
    try {
      await onContributeGoal(contribGoalId, Number(contribAmount) || 0);
      setContribGoalId(null);
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setSaving(false);
    }
  };

  const handleBillSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setLocalError(null);
    try {
      await onCreateBill({
        title: billTitle,
        amount: Number(billAmount) || 0,
        dueDay: Math.min(31, Math.max(1, Number(billDueDay) || 1)),
        categoryId: billCategoryId ? Number(billCategoryId) : null,
        accountId: billAccountId ? Number(billAccountId) : null,
        autopay: billAutopay,
        scope: billScope,
      });
      setBillModal(false);
      setBillTitle('');
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setSaving(false);
    }
  };

  const contribGoal = contribGoalId
    ? data.goals.find((g) => g.id === contribGoalId)
    : null;

  return (
    <div className="space-y-8">
      {/* Savings Goals */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {dict.goals.sectionTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {dict.goals.sectionSub}
            </p>
          </div>
          {canManageGoals && (
            <button
              type="button"
              onClick={() => setGoalModal(true)}
              className={`${primaryBtnClassName} inline-flex items-center gap-1.5`}
            >
              <Plus className="w-4 h-4" />
              <span>{dict.goals.newGoalBtn}</span>
            </button>
          )}
        </div>

        {data.goals.length === 0 ? (
          <EmptyState
            title={dict.goals.noGoalsTitle}
            description={dict.goals.noGoalsDesc}
            actionLabel={canManageGoals ? dict.goals.createGoalBtn : undefined}
            onAction={canManageGoals ? () => setGoalModal(true) : undefined}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {data.goals.map((goal) => {
              const cur = toNumber(goal.currentAmount);
              const tgt = toNumber(goal.targetAmount);
              const pct = tgt > 0 ? Math.min(100, Math.round((cur / tgt) * 100)) : 0;

              return (
                <Panel key={goal.id} className="p-5 flex flex-col justify-between">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {goal.scope === 'shared' ? dict.common.shared : dict.common.personal} ·{' '}
                          {tr(dict.goals.priorityDueMeta, {
                            priority: dict.goals.priorities[goal.priority],
                            date: formatDateShort(goal.targetDate, locale),
                          })}
                        </div>
                        <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100">
                          {goal.title}
                        </h3>
                      </div>
                      {canManageGoals && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteGoal(goal)}
                          aria-label={tr(dict.debts.deleteAria, { name: goal.title })}
                          className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="mt-4 flex items-baseline justify-between">
                      <span className="text-lg font-semibold tabular-nums font-mono-num text-slate-900 dark:text-slate-50">
                        {formatCurrency(cur, currency, locale)}
                      </span>
                      <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
                        {tr(dict.goals.ofTargetPct, {
                          target: formatCurrency(tgt, currency, locale),
                          pct,
                        })}
                      </span>
                    </div>

                    <div className="mt-2 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {canManageGoals && (
                    <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setContribGoalId(goal.id);
                          setContribAmount('');
                        }}
                        className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        + {dict.goals.recordContributionLink}
                      </button>
                    </div>
                  )}
                </Panel>
              );
            })}
          </div>
        )}
      </section>

      {/* Recurring Bills */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {dict.goals.recurringBillsHeading} ({currentMonth})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {dict.goals.recurringBillsNote}
            </p>
          </div>
          {canManageBills && (
            <button
              type="button"
              onClick={() => setBillModal(true)}
              className={`${secondaryBtnClassName} inline-flex items-center gap-1.5`}
            >
              <Plus className="w-4 h-4" />
              <span>{dict.goals.addBillBtn}</span>
            </button>
          )}
        </div>

        {data.bills.length === 0 ? (
          <EmptyState
            title={dict.goals.noBillsTitle}
            description={dict.goals.noBillsDesc}
            actionLabel={canManageBills ? dict.goals.addRecurringBillBtn : undefined}
            onAction={canManageBills ? () => setBillModal(true) : undefined}
          />
        ) : (
          <Panel className="overflow-hidden">
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.bills.map((bill) => {
                const paid = bill.lastPaidMonth === currentMonth;
                return (
                  <div
                    key={bill.id}
                    className="px-5 py-4 flex items-center justify-between gap-4"
                  >
                    <button
                      type="button"
                      onClick={() => void onToggleBillPaid(bill.id, currentMonth).catch(() => {})}
                      className="flex items-center gap-3 text-left min-w-0 cursor-pointer group"
                    >
                      {paid ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <Circle className="w-5 h-5 text-slate-400 group-hover:text-emerald-600 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div
                          className={`text-sm font-medium ${
                            paid
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {bill.title}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {bill.scope === 'shared' ? dict.common.shared : dict.common.personal} ·{' '}
                          {tr(dict.goals.dueDayLabel, { day: bill.dueDay })}
                          {bill.autopay
                            ? dict.goals.autopayEnabled
                            : dict.goals.manualPayment}{' '}
                          ·{' '}
                          {paid
                            ? tr(dict.goals.paidThisMonthTag, { month: currentMonth })
                            : dict.goals.dueTag}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-sm font-semibold tabular-nums font-mono-num text-slate-900 dark:text-slate-100">
                        {formatCurrency(bill.amount, currency, locale)}
                      </span>
                      {canManageBills && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteBill(bill)}
                          aria-label={tr(dict.debts.deleteAria, { name: bill.title })}
                          className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>
        )}
      </section>

      {/* New Goal Modal */}
      <Modal
        open={goalModal}
        onClose={() => {
          setLocalError(null);
          setGoalModal(false);
        }}
        title={dict.goals.addGoal}
      >
        <form onSubmit={handleGoalSubmit} className="space-y-4">
          <div>
            <FieldLabel htmlFor="goal-title">{dict.goals.goalTitle}</FieldLabel>
            <input
              id="goal-title"
              required
              value={goalTitle}
              onChange={(e) => setGoalTitle(e.target.value)}
              placeholder={dict.goals.goalTitlePlaceholder}
              className={inputClassName}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="goal-target">{dict.goals.targetAmount}</FieldLabel>
              <input
                id="goal-target"
                type="number"
                step={isZeroDecimal ? '1' : '0.01'}
                min="1"
                required
                value={goalTarget}
                onChange={(e) => setGoalTarget(e.target.value)}
                placeholder={isZeroDecimal ? '0' : '0.00'}
                className={`${inputClassName} font-mono-num`}
              />
            </div>
            <div>
              <FieldLabel htmlFor="goal-current">{dict.goals.startingAmountLabel}</FieldLabel>
              <input
                id="goal-current"
                type="number"
                step={isZeroDecimal ? '1' : '0.01'}
                min="0"
                value={goalCurrent}
                onChange={(e) => setGoalCurrent(e.target.value)}
                placeholder={isZeroDecimal ? '0' : '0.00'}
                className={`${inputClassName} font-mono-num`}
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <FieldLabel htmlFor="goal-date">{dict.goals.targetDate}</FieldLabel>
              <input
                id="goal-date"
                type="date"
                required
                value={goalDate}
                onChange={(e) => setGoalDate(e.target.value)}
                className={inputClassName}
              />
            </div>
            <div>
              <FieldLabel htmlFor="goal-priority">{dict.goals.priority}</FieldLabel>
              <select
                id="goal-priority"
                value={goalPriority}
                onChange={(e) =>
                  setGoalPriority(e.target.value as 'high' | 'medium' | 'low')
                }
                className={inputClassName}
              >
                <option value="high">{dict.goals.priorities.high}</option>
                <option value="medium">{dict.goals.priorities.medium}</option>
                <option value="low">{dict.goals.priorities.low}</option>
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="goal-scope">{dict.common.scope}</FieldLabel>
              <select
                id="goal-scope"
                value={goalScope}
                onChange={(e) => setGoalScope(e.target.value as RecordScope)}
                className={inputClassName}
              >
                <option value="personal">{dict.common.personal}</option>
                <option value="shared">{dict.common.shared}</option>
              </select>
            </div>
          </div>
          <div>
            <FieldLabel htmlFor="goal-acc">{dict.goals.linkedAccountOpt}</FieldLabel>
            <select
              id="goal-acc"
              value={goalAccountId}
              onChange={(e) => setGoalAccountId(e.target.value)}
              className={inputClassName}
            >
              <option value="">{dict.common.none}</option>
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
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
                setGoalModal(false);
              }}
              className={secondaryBtnClassName}
            >
              {dict.common.cancel}
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClassName}>
              {saving ? dict.common.saving : dict.goals.createGoalSubmit}
            </button>
          </div>
        </form>
      </Modal>

      {/* Contribute Modal */}
      <Modal
        open={contribGoalId !== null}
        onClose={() => {
          setLocalError(null);
          setContribGoalId(null);
        }}
        title={tr(dict.goals.contribModalTitle, {
          title: contribGoal?.title || '',
        })}
      >
        <form onSubmit={handleContribSubmit} className="space-y-4">
          <div>
            <FieldLabel htmlFor="contrib-amt">{dict.goals.contributeAmount}</FieldLabel>
            <input
              id="contrib-amt"
              type="number"
              step={isZeroDecimal ? '1' : '0.01'}
              min={isZeroDecimal ? '1' : '0.01'}
              required
              value={contribAmount}
              onChange={(e) => setContribAmount(e.target.value)}
              placeholder={isZeroDecimal ? '0' : '0.00'}
              className={`${inputClassName} font-mono-num`}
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
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => {
                setLocalError(null);
                setContribGoalId(null);
              }}
              className={secondaryBtnClassName}
            >
              {dict.common.cancel}
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClassName}>
              {saving ? dict.goals.updatingBtn : dict.goals.addContributionSubmit}
            </button>
          </div>
        </form>
      </Modal>

      {/* New Bill Modal */}
      <Modal
        open={billModal}
        onClose={() => {
          setLocalError(null);
          setBillModal(false);
        }}
        title={dict.goals.addBillModalTitle}
      >
        <form onSubmit={handleBillSubmit} className="space-y-4">
          <div>
            <FieldLabel htmlFor="bill-title">{dict.goals.billNameLabel}</FieldLabel>
            <input
              id="bill-title"
              required
              value={billTitle}
              onChange={(e) => setBillTitle(e.target.value)}
              placeholder={dict.goals.billNamePlaceholder}
              className={inputClassName}
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <FieldLabel htmlFor="bill-amount">{dict.common.amount}</FieldLabel>
              <input
                id="bill-amount"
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
              <FieldLabel htmlFor="bill-due">{dict.goals.dueDayRange}</FieldLabel>
              <input
                id="bill-due"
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
              <FieldLabel htmlFor="bill-scope">{dict.common.scope}</FieldLabel>
              <select
                id="bill-scope"
                value={billScope}
                onChange={(e) => setBillScope(e.target.value as RecordScope)}
                className={inputClassName}
              >
                <option value="personal">{dict.common.personal}</option>
                <option value="shared">{dict.common.shared}</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="bill-cat">{dict.goals.budgetCategoryLabel}</FieldLabel>
              <select
                id="bill-cat"
                value={billCategoryId}
                onChange={(e) => setBillCategoryId(e.target.value)}
                className={inputClassName}
              >
                <option value="">{dict.common.uncategorized}</option>
                {data.categories
                  .filter((c) => c.type === 'expense')
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {translateCategoryName(c.name, dict)}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="bill-acc">{dict.goals.paymentAccountLabel}</FieldLabel>
              <select
                id="bill-acc"
                value={billAccountId}
                onChange={(e) => setBillAccountId(e.target.value)}
                className={inputClassName}
              >
                <option value="">{dict.common.none}</option>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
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
            <span>{dict.goals.autopayInstitution}</span>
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
                setBillModal(false);
              }}
              className={secondaryBtnClassName}
            >
              {dict.common.cancel}
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClassName}>
              {saving ? dict.common.saving : dict.goals.saveBillSubmit}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmDeleteGoal !== null}
        onClose={() => !deletingItem && setConfirmDeleteGoal(null)}
        onConfirm={async () => {
          if (!confirmDeleteGoal) return;
          setDeletingItem(true);
          try {
            await onDeleteGoal(confirmDeleteGoal.id);
            setConfirmDeleteGoal(null);
          } catch {
            setConfirmDeleteGoal(null);
          } finally {
            setDeletingItem(false);
          }
        }}
        title={dict.common.confirmDeleteTitle}
        message={
          confirmDeleteGoal
            ? `${confirmDeleteGoal.title} (${formatCurrency(confirmDeleteGoal.targetAmount, currency, locale)})`
            : ''
        }
        confirmLabel={dict.common.delete}
        confirmingLabel={dict.common.deleting}
        loading={deletingItem}
      />

      <ConfirmDialog
        open={confirmDeleteBill !== null}
        onClose={() => !deletingItem && setConfirmDeleteBill(null)}
        onConfirm={async () => {
          if (!confirmDeleteBill) return;
          setDeletingItem(true);
          try {
            await onDeleteBill(confirmDeleteBill.id);
            setConfirmDeleteBill(null);
          } catch {
            setConfirmDeleteBill(null);
          } finally {
            setDeletingItem(false);
          }
        }}
        title={dict.common.confirmDeleteTitle}
        message={
          confirmDeleteBill
            ? `${confirmDeleteBill.title} (${formatCurrency(confirmDeleteBill.amount, currency, locale)})`
            : ''
        }
        confirmLabel={dict.common.delete}
        confirmingLabel={dict.common.deleting}
        loading={deletingItem}
      />
    </div>
  );
};

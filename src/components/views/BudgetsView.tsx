import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { translateCategoryName } from '../../i18n';
import { convertCurrency } from '../../lib/currency';
import { formatCurrency, getMonthKey, toNumber } from '../../lib/formatters';
import { Category, RecordScope, WorkspaceData } from '../../types/finance';
import {
  ConfirmDialog,
  FieldLabel,
  inputClassName,
  Modal,
  Panel,
  primaryBtnClassName,
  secondaryBtnClassName,
  StatCard,
} from '../ui/Primitives';

interface BudgetsViewProps {
  data: WorkspaceData;
  canManage: boolean;
  onCreateCategory: (payload: {
    name: string;
    type: 'expense' | 'income';
    color: string;
    monthlyLimit: number;
    scope: RecordScope;
  }) => Promise<void>;
  onUpdateCategory: (
    id: number,
    payload: { name: string; color: string; monthlyLimit: number; scope: RecordScope }
  ) => Promise<void>;
  onDeleteCategory: (id: number) => Promise<void>;
}

const COLOR_SWATCHES = [
  '#0F2942',
  '#059669',
  '#0284C7',
  '#D97706',
  '#DC2626',
  '#0D9488',
  '#475569',
  '#4F46E5',
];

export const BudgetsView: React.FC<BudgetsViewProps> = ({
  data,
  canManage,
  onCreateCategory,
  onUpdateCategory,
  onDeleteCategory,
}) => {
  const { dict, tr, formatLocale } = useLanguage();
  const currency = data.profile.currency || data.household.baseCurrency || 'RWF';
  const locale = formatLocale(data.profile.locale);
  const alertThreshold = data.profile.budgetAlertThreshold || 85;
  const isZeroDecimal = currency === 'RWF' || currency === 'JPY';

  const [selectedMonth, setSelectedMonth] = useState(getMonthKey());
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);

  const [name, setName] = useState('');
  const [type, setType] = useState<'expense' | 'income'>('expense');
  const [color, setColor] = useState('#059669');
  const [monthlyLimit, setMonthlyLimit] = useState('0');
  const [scope, setScope] = useState<RecordScope>('personal');
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [confirmDeleteCat, setConfirmDeleteCat] = useState<Category | null>(null);
  const [deletingCat, setDeletingCat] = useState(false);

  const accountCurrencyMap = useMemo(
    () => new Map(data.accounts.map((a) => [a.id, a.currency || currency])),
    [data.accounts, currency]
  );

  const categoryMap = useMemo(
    () => new Map(data.categories.map((c) => [c.id, c])),
    [data.categories]
  );

  const spendByCategory = useMemo(() => {
    const map = new Map<number, number>();
    for (const tx of data.transactions) {
      if (tx.status === 'pending') continue;
      if (!tx.date.startsWith(selectedMonth) || !tx.categoryId) continue;
      const cat = categoryMap.get(tx.categoryId);
      if (!cat || tx.type !== cat.type) continue;
      const srcCurrency = accountCurrencyMap.get(tx.accountId) || currency;
      const convertedAmt = convertCurrency(toNumber(tx.amount), srcCurrency, currency);
      map.set(tx.categoryId, (map.get(tx.categoryId) ?? 0) + convertedAmt);
    }
    return map;
  }, [data.transactions, selectedMonth, categoryMap, accountCurrencyMap, currency]);

  const expenseCategories = useMemo(
    () => data.categories.filter((c) => c.type === 'expense'),
    [data.categories]
  );

  const totals = useMemo(() => {
    let budgeted = 0;
    let spent = 0;
    for (const cat of expenseCategories) {
      budgeted += toNumber(cat.monthlyLimit);
      spent += spendByCategory.get(cat.id) ?? 0;
    }
    return {
      budgeted,
      spent,
      remaining: budgeted - spent,
    };
  }, [expenseCategories, spendByCategory]);

  const openCreate = () => {
    setLocalError(null);
    setEditing(null);
    setName('');
    setType('expense');
    setColor('#059669');
    setMonthlyLimit('0');
    setScope('personal');
    setModalOpen(true);
  };

  const openEdit = (cat: Category) => {
    setLocalError(null);
    setEditing(cat);
    setName(cat.name);
    setType(cat.type);
    setColor(cat.color);
    const limNum = toNumber(cat.monthlyLimit);
    setMonthlyLimit(isZeroDecimal ? String(Math.round(limNum)) : cat.monthlyLimit);
    setScope(cat.scope || 'personal');
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setLocalError(null);
    try {
      if (editing) {
        await onUpdateCategory(editing.id, {
          name,
          color,
          monthlyLimit: Math.max(0, Number(monthlyLimit) || 0),
          scope,
        });
      } else {
        await onCreateCategory({
          name,
          type,
          color,
          monthlyLimit: Math.max(0, Number(monthlyLimit) || 0),
          scope,
        });
      }
      setModalOpen(false);
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          label={dict.budgets.monthlyBudgetTarget}
          value={formatCurrency(totals.budgeted, currency, locale)}
          detail={tr(dict.budgets.acrossCategories, {
            count: expenseCategories.length,
          })}
        />
        <StatCard
          label={tr(dict.budgets.spentInMonth, { month: selectedMonth })}
          value={formatCurrency(totals.spent, currency, locale)}
          detail={
            totals.budgeted > 0
              ? tr(dict.budgets.ofMonthlyLimit, {
                  pct: Math.round((totals.spent / totals.budgeted) * 100),
                })
              : dict.budgets.noLimitsConfigured
          }
          tone={totals.spent > totals.budgeted && totals.budgeted > 0 ? 'crimson' : 'neutral'}
        />
        <StatCard
          label={dict.budgets.remainingAllowance}
          value={formatCurrency(totals.remaining, currency, locale)}
          detail={
            totals.remaining >= 0
              ? dict.budgets.withinMonthlyPlan
              : dict.budgets.overMonthlyTarget
          }
          tone={totals.remaining >= 0 ? 'emerald' : 'crimson'}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <label
            htmlFor="budget-month"
            className="text-xs font-medium text-slate-600 dark:text-slate-400"
          >
            {dict.budgets.budgetPeriod}
          </label>
          <input
            id="budget-month"
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
          />
        </div>

        {canManage && (
          <button
            type="button"
            onClick={openCreate}
            className={`${primaryBtnClassName} inline-flex items-center gap-1.5`}
          >
            <Plus className="w-4 h-4" />
            <span>{dict.budgets.addCategory}</span>
          </button>
        )}
      </div>

      <Panel className="overflow-hidden">
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {data.categories.map((cat) => {
            const actual = spendByCategory.get(cat.id) ?? 0;
            const limit = toNumber(cat.monthlyLimit);
            const rawPct = limit > 0 ? Math.round((actual / limit) * 100) : 0;
            const pct = Math.min(100, rawPct);
            const isExpense = cat.type === 'expense';
            const over = isExpense && limit > 0 && rawPct > 100;
            const warn = isExpense && limit > 0 && !over && rawPct >= alertThreshold;
            const catLabel = translateCategoryName(cat.name, dict);

            const statusLabel = !isExpense
              ? dict.budgets.incomeCategoryTag
              : limit === 0
                ? dict.budgets.noCapSet
                : over
                  ? dict.budgets.overBudget
                  : warn
                    ? dict.budgets.approachingLimit
                    : dict.budgets.onTrack;

            return (
              <div key={cat.id} className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="w-3 h-3 rounded-sm shrink-0"
                      style={{ backgroundColor: cat.color }}
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {catLabel}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {cat.scope === 'shared'
                          ? dict.modals.privacySharedWorkspace
                          : dict.common.personal}{' '}
                        · {statusLabel}
                        {isExpense && limit > 0
                          ? ` · ${tr(dict.budgets.percentUsed, { pct: rawPct })}`
                          : ''}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <div className="text-sm font-semibold tabular-nums font-mono-num text-slate-900 dark:text-slate-100">
                        {formatCurrency(actual, currency, locale)}
                        {isExpense && limit > 0 && (
                          <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                            {' '}
                            / {formatCurrency(limit, currency, locale)}
                          </span>
                        )}
                      </div>
                    </div>

                    {canManage && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(cat)}
                          aria-label={tr(dict.debts.editAria, { name: catLabel })}
                          className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCat(cat)}
                          aria-label={tr(dict.debts.deleteAria, { name: catLabel })}
                          className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {isExpense && limit > 0 && (
                  <div className="mt-3 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        over
                          ? 'bg-rose-600 dark:bg-rose-500'
                          : warn
                            ? 'bg-amber-500'
                            : 'bg-emerald-600 dark:bg-emerald-500'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Panel>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editing
            ? dict.budgets.editCategoryModalTitle
            : dict.budgets.addCategoryModalTitle
        }
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <FieldLabel htmlFor="cat-name">{dict.budgets.categoryNameLabel}</FieldLabel>
            <input
              id="cat-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={dict.budgets.categoryNamePlaceholder}
              className={inputClassName}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            {!editing && (
              <div>
                <FieldLabel htmlFor="cat-type">{dict.budgets.categoryType}</FieldLabel>
                <select
                  id="cat-type"
                  value={type}
                  onChange={(e) => setType(e.target.value as 'expense' | 'income')}
                  className={inputClassName}
                >
                  <option value="expense">{dict.budgets.typeExpense}</option>
                  <option value="income">{dict.budgets.typeIncome}</option>
                </select>
              </div>
            )}

            <div className={editing ? 'col-span-2' : ''}>
              <FieldLabel htmlFor="cat-scope">{dict.common.scope}</FieldLabel>
              <select
                id="cat-scope"
                value={scope}
                onChange={(e) => setScope(e.target.value as RecordScope)}
                className={inputClassName}
              >
                <option value="personal">{dict.budgets.privateDefaultOption}</option>
                <option value="shared">{dict.modals.privacySharedWorkspace}</option>
              </select>
            </div>
          </div>

          {type === 'expense' && (
            <div>
              <FieldLabel htmlFor="cat-limit">
                {dict.budgets.monthlyBudgetLimitLabel}
              </FieldLabel>
              <input
                id="cat-limit"
                type="number"
                step={isZeroDecimal ? '1' : '0.01'}
                min="0"
                value={monthlyLimit}
                onChange={(e) => setMonthlyLimit(e.target.value)}
                placeholder={isZeroDecimal ? '0' : '0.00'}
                className={`${inputClassName} font-mono-num`}
              />
            </div>
          )}

          <div>
            <FieldLabel>{dict.budgets.categoryColorLabel}</FieldLabel>
            <div className="flex items-center gap-2">
              {COLOR_SWATCHES.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  onClick={() => setColor(swatch)}
                  aria-label={tr(dict.settings.avatarColorAria, { color: swatch })}
                  className={`w-7 h-7 rounded-md cursor-pointer transition-transform ${
                    color === swatch
                      ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white dark:ring-offset-slate-900 scale-105'
                      : ''
                  }`}
                  style={{ backgroundColor: swatch }}
                />
              ))}
            </div>
          </div>

          {localError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
            >
              {localError}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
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
                  ? dict.budgets.saveCategoryBtn
                  : dict.budgets.createCategoryBtn}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmDeleteCat !== null}
        onClose={() => !deletingCat && setConfirmDeleteCat(null)}
        onConfirm={async () => {
          if (!confirmDeleteCat) return;
          setDeletingCat(true);
          try {
            await onDeleteCategory(confirmDeleteCat.id);
            setConfirmDeleteCat(null);
          } catch {
            setConfirmDeleteCat(null);
          } finally {
            setDeletingCat(false);
          }
        }}
        title={dict.common.confirmDeleteTitle}
        message={
          confirmDeleteCat
            ? translateCategoryName(confirmDeleteCat.name, dict)
            : ''
        }
        confirmLabel={dict.common.delete}
        confirmingLabel={dict.common.deleting}
        loading={deletingCat}
      />
    </div>
  );
};

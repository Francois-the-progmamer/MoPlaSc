import React, { useEffect, useMemo, useState } from 'react';
import { Copy, Plus, Trash2 } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { translateCategoryName } from '../../i18n';
import { formatCurrency } from '../../lib/formatters';
import {
  findMatchingSummarizedExpenses,
  getFrequentlyUsedData,
  getIsoDateOffset,
  toNumberSafe,
} from '../../lib/reconciliation';
import {
  Account,
  Category,
  Transaction,
  TransactionTemplate,
} from '../../types/finance';
import {
  inputClassName,
  Modal,
  primaryBtnClassName,
  secondaryBtnClassName,
} from '../ui/Primitives';

interface BatchRow {
  rowKey: string;
  type: 'expense' | 'income';
  amount: string;
  accountId: string;
  categoryId: string;
  date: string;
  merchant: string;
  deductFromSummaryId: number | null;
}

interface BatchTransactionModalProps {
  open: boolean;
  onClose: () => void;
  accounts: Account[];
  categories: Category[];
  templates?: TransactionTemplate[];
  allTransactions?: Transaction[];
  displayCurrency: string;
  initialDate?: string;
  markDailyCheckinDate?: string;
  onSubmitBatch: (payload: {
    rows: Array<{
      accountId: number;
      categoryId: number | null;
      type: 'expense' | 'income';
      amount: number;
      merchant: string;
      date: string;
      status: 'cleared';
      scope: 'personal' | 'shared';
      deductFromSummaryId?: number | null;
    }>;
    markDailyCheckinDate?: string;
  }) => Promise<void>;
}

let rowCounter = 1;
function nextKey(): string {
  rowCounter += 1;
  return `batch-${rowCounter}-${Date.now()}`;
}

export const BatchTransactionModal: React.FC<BatchTransactionModalProps> = ({
  open,
  onClose,
  accounts,
  categories,
  templates = [],
  allTransactions = [],
  displayCurrency,
  initialDate,
  markDailyCheckinDate,
  onSubmitBatch,
}) => {
  const { dict, tr, formatLocale } = useLanguage();
  const locale = formatLocale();
  const todayIso = new Date().toISOString().slice(0, 10);
  const yesterdayIso = getIsoDateOffset(todayIso, -1);

  const frequentData = useMemo(
    () => getFrequentlyUsedData(allTransactions, accounts, categories, templates),
    [allTransactions, accounts, categories, templates]
  );

  const defaultAccountId = frequentData.topAccountId
    ? String(frequentData.topAccountId)
    : accounts[0]
      ? String(accounts[0].id)
      : '';

  const defaultExpenseCatId = useMemo(() => {
    const expCats = categories.filter((c) => c.type === 'expense');
    const top =
      frequentData.frequentCategoryIds
        .map((id) => expCats.find((c) => c.id === id))
        .find(Boolean) || expCats[0];
    return top ? String(top.id) : '';
  }, [categories, frequentData.frequentCategoryIds]);

  const makeBlankRow = (overrideDate?: string): BatchRow => {
    const rowDate = overrideDate || initialDate || todayIso;
    const accNum = Number(defaultAccountId);
    const matching = accNum
      ? findMatchingSummarizedExpenses(allTransactions, accNum, rowDate, 'expense', 'cleared')
      : [];
    return {
      rowKey: nextKey(),
      type: 'expense',
      amount: '',
      accountId: defaultAccountId,
      categoryId: defaultExpenseCatId,
      date: rowDate,
      merchant: '',
      deductFromSummaryId: matching[0]?.id ?? null,
    };
  };

  const [rows, setRows] = useState<BatchRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLocalError(null);
    setRows([makeBlankRow(), makeBlankRow()]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialDate, defaultAccountId, defaultExpenseCatId]);

  const updateRow = (rowKey: string, patch: Partial<BatchRow>) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.rowKey !== rowKey) return row;
        const merged = { ...row, ...patch };
        if (patch.type && patch.type !== row.type) {
          const validCats = categories.filter((c) => c.type === patch.type);
          if (!validCats.some((c) => String(c.id) === merged.categoryId)) {
            merged.categoryId = validCats[0] ? String(validCats[0].id) : '';
          }
        }
        if (patch.accountId !== undefined || patch.date !== undefined || patch.type !== undefined) {
          const accNum = Number(merged.accountId);
          const matches = accNum
            ? findMatchingSummarizedExpenses(
                allTransactions,
                accNum,
                merged.date,
                merged.type,
                'cleared'
              )
            : [];
          merged.deductFromSummaryId = matches[0]?.id ?? null;
        }
        return merged;
      })
    );
  };

  const addFromTemplate = (tplIdStr: string) => {
    const tpl = templates.find((t) => String(t.id) === tplIdStr);
    if (!tpl) return;
    const safeType: 'expense' | 'income' = tpl.type === 'income' ? 'income' : 'expense';
    const accStr = tpl.accountId ? String(tpl.accountId) : defaultAccountId;
    const rowDate = initialDate || todayIso;
    const matches = accStr
      ? findMatchingSummarizedExpenses(
          allTransactions,
          Number(accStr),
          rowDate,
          safeType,
          'cleared'
        )
      : [];
    setRows((prev) => [
      ...prev.filter((r) => r.amount.trim() !== '' || r.merchant.trim() !== ''),
      {
        rowKey: nextKey(),
        type: safeType,
        amount: tpl.amount && toNumberSafe(tpl.amount) > 0 ? String(Number(tpl.amount)) : '',
        accountId: accStr,
        categoryId: tpl.categoryId ? String(tpl.categoryId) : '',
        date: rowDate,
        merchant: tpl.merchant,
        deductFromSummaryId: matches[0]?.id ?? null,
      },
    ]);
  };

  const validRows = useMemo(
    () =>
      rows.filter(
        (r) =>
          Boolean(r.accountId) &&
          Number(r.amount) > 0 &&
          Boolean(r.merchant.trim()) &&
          /^\d{4}-\d{2}-\d{2}$/.test(r.date)
      ),
    [rows]
  );

  const totals = useMemo(() => {
    let outflow = 0;
    let inflow = 0;
    for (const r of validRows) {
      const amt = Number(r.amount) || 0;
      if (r.type === 'income') inflow += amt;
      else outflow += amt;
    }
    return { outflow, inflow };
  }, [validRows]);

  const handleSaveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (validRows.length === 0) {
      setLocalError(dict.errors.invalidInput);
      return;
    }
    setSaving(true);
    setLocalError(null);
    try {
      const accMap = new Map(accounts.map((a) => [String(a.id), a]));
      await onSubmitBatch({
        rows: validRows.map((r) => ({
          accountId: Number(r.accountId),
          categoryId: r.categoryId ? Number(r.categoryId) : null,
          type: r.type,
          amount: Number(r.amount),
          merchant: r.merchant.trim(),
          date: r.date,
          status: 'cleared',
          scope: accMap.get(r.accountId)?.isShared ? 'shared' : 'personal',
          deductFromSummaryId: r.deductFromSummaryId,
        })),
        markDailyCheckinDate,
      });
      onClose();
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={dict.smartManual.batchTitle}
      subtitle={dict.smartManual.batchSubtitle}
      maxWidth="max-w-3xl"
    >
      {accounts.length === 0 ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {dict.modals.noAccountsCreateFirst}
          </p>
          <div className="flex justify-end">
            <button type="button" onClick={onClose} className={primaryBtnClassName}>
              {dict.common.close}
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSaveBatch} className="space-y-4">
          {templates.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                {dict.smartManual.savedTemplatesLabel}
              </span>
              <select
                value=""
                onChange={(e) => {
                  if (e.target.value) addFromTemplate(e.target.value);
                }}
                className={`${inputClassName} max-w-xs`}
              >
                <option value="">{dict.smartManual.applyTemplatePlaceholder}</option>
                {templates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name}
                    {tpl.amount ? ` (${Number(tpl.amount).toLocaleString(locale)})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-3 max-h-[55vh] overflow-y-auto pr-1">
            {rows.map((row, idx) => {
              const rowCats = categories.filter((c) => c.type === row.type);
              const matchingSummaries = findMatchingSummarizedExpenses(
                allTransactions,
                Number(row.accountId),
                row.date,
                row.type,
                'cleared'
              );
              return (
                <div
                  key={row.rowKey}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono-num font-semibold text-slate-500 dark:text-slate-400">
                        #{idx + 1}
                      </span>
                      <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 overflow-hidden">
                        {(['expense', 'income'] as const).map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => updateRow(row.rowKey, { type: t })}
                            className={`px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                              row.type === t
                                ? t === 'expense'
                                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                                  : 'bg-emerald-600 text-white'
                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {dict.transactions[t]}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateRow(row.rowKey, { date: todayIso })}
                        className={`px-2 py-1 rounded text-[11px] border cursor-pointer ${
                          row.date === todayIso
                            ? 'border-slate-800 dark:border-slate-300 font-semibold text-slate-900 dark:text-slate-100'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {dict.smartManual.todayBtn}
                      </button>
                      <button
                        type="button"
                        onClick={() => updateRow(row.rowKey, { date: yesterdayIso })}
                        className={`px-2 py-1 rounded text-[11px] border cursor-pointer ${
                          row.date === yesterdayIso
                            ? 'border-slate-800 dark:border-slate-300 font-semibold text-slate-900 dark:text-slate-100'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {dict.smartManual.yesterdayBtn}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setRows((prev) => [
                            ...prev,
                            { ...row, rowKey: nextKey() },
                          ])
                        }
                        title={dict.smartManual.duplicateRowBtn}
                        className="p-1.5 rounded text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      {rows.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setRows((prev) => prev.filter((r) => r.rowKey !== row.rowKey))
                          }
                          aria-label={dict.smartManual.removeRowBtn}
                          className="p-1.5 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                    <div>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={row.amount}
                        onChange={(e) => updateRow(row.rowKey, { amount: e.target.value })}
                        placeholder={dict.common.amount}
                        className={`${inputClassName} font-mono-num min-h-[40px]`}
                      />
                    </div>
                    <div>
                      <input
                        value={row.merchant}
                        onChange={(e) => updateRow(row.rowKey, { merchant: e.target.value })}
                        placeholder={dict.modals.merchantDescLabel}
                        className={`${inputClassName} min-h-[40px]`}
                      />
                    </div>
                    <div>
                      <select
                        value={row.accountId}
                        onChange={(e) => updateRow(row.rowKey, { accountId: e.target.value })}
                        className={`${inputClassName} min-h-[40px]`}
                      >
                        {accounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {acc.name} ({acc.currency})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <select
                        value={row.categoryId}
                        onChange={(e) => updateRow(row.rowKey, { categoryId: e.target.value })}
                        className={`${inputClassName} min-h-[40px]`}
                      >
                        <option value="">{dict.common.uncategorized}</option>
                        {rowCats.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {translateCategoryName(cat.name, dict)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <input
                        type="date"
                        value={row.date}
                        onChange={(e) => updateRow(row.rowKey, { date: e.target.value })}
                        className={`${inputClassName} min-h-[40px]`}
                      />
                    </div>
                  </div>

                  {matchingSummaries.length > 0 && (
                    <label className="flex items-center gap-2 text-[11px] text-sky-800 dark:text-sky-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={row.deductFromSummaryId === matchingSummaries[0].id}
                        onChange={(e) =>
                          updateRow(row.rowKey, {
                            deductFromSummaryId: e.target.checked ? matchingSummaries[0].id : null,
                          })
                        }
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                      />
                      <span>
                        {tr(dict.smartManual.deductFromSummaryLabel, {
                          name: matchingSummaries[0].merchant,
                          remaining: formatCurrency(
                            toNumberSafe(matchingSummaries[0].amount),
                            displayCurrency,
                            locale
                          ),
                        })}
                      </span>
                    </label>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setRows((prev) => [...prev, makeBlankRow()])}
              className={`${secondaryBtnClassName} min-h-[40px] inline-flex items-center gap-1.5`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{dict.smartManual.addRowBtn}</span>
            </button>

            <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-3 font-mono-num">
              <span>{tr(dict.smartManual.rowCountLabel, { count: validRows.length })}</span>
              {totals.outflow > 0 && (
                <span className="text-rose-600 dark:text-rose-400">
                  {tr(dict.smartManual.totalSelectedOutflow, {
                    amount: formatCurrency(totals.outflow, displayCurrency, locale),
                  })}
                </span>
              )}
              {totals.inflow > 0 && (
                <span className="text-emerald-600 dark:text-emerald-400">
                  {tr(dict.smartManual.totalSelectedInflow, {
                    amount: formatCurrency(totals.inflow, displayCurrency, locale),
                  })}
                </span>
              )}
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

          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className={`${secondaryBtnClassName} min-h-[42px]`}
            >
              {dict.common.cancel}
            </button>
            <button
              type="submit"
              disabled={saving || validRows.length === 0}
              className={`${primaryBtnClassName} min-h-[42px]`}
            >
              {saving
                ? dict.smartManual.savingBatchBtn
                : tr(dict.smartManual.saveBatchBtn, { count: validRows.length })}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
};

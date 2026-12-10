import React, { useEffect, useMemo, useState } from 'react';
import { Bookmark, Check, ChevronDown, ChevronUp, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { translateCategoryName } from '../../i18n';
import { ApiError } from '../../lib/api';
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
  RecordScope,
  Transaction,
  TransactionTemplate,
} from '../../types/finance';
import {
  FieldLabel,
  inputClassName,
  Modal,
  primaryBtnClassName,
  secondaryBtnClassName,
} from '../ui/Primitives';

interface AddTransactionModalProps {
  open: boolean;
  onClose: () => void;
  accounts: Account[];
  categories: Category[];
  templates?: TransactionTemplate[];
  initialType?: 'expense' | 'income' | 'transfer';
  initialDate?: string;
  initialAccountId?: number;
  initialTransaction?: Transaction | null;
  allTransactions?: Transaction[];
  onSubmit: (
    payload: {
      accountId: number;
      toAccountId?: number | null;
      categoryId: number | null;
      type: 'expense' | 'income' | 'transfer';
      amount: number;
      merchant: string;
      date: string;
      status: 'cleared' | 'pending';
      scope: RecordScope;
      isRecurring: boolean;
      notes: string;
      deductFromSummaryId?: number | null;
      expectedVersion?: number;
    },
    editingId?: number
  ) => Promise<void>;
  onVersionConflict?: () => Promise<void> | void;
  onSaveTemplate?: (payload: {
    name: string;
    type: 'expense' | 'income' | 'transfer';
    accountId: number | null;
    toAccountId?: number | null;
    categoryId: number | null;
    amount: number | null;
    merchant: string;
    notes: string;
    scope: RecordScope;
  }) => Promise<void>;
  onUseTemplate?: (templateId: number) => Promise<void>;
  onDeleteTemplate?: (templateId: number) => Promise<void>;
}

function stripTransferNoteSuffix(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/\s*·\s*[→←]\s*[^·]+$/u, '')
    .replace(/^[→←]\s*.+$/u, '')
    .trim();
}

export const AddTransactionModal: React.FC<AddTransactionModalProps> = ({
  open,
  onClose,
  accounts,
  categories,
  templates = [],
  initialType = 'expense',
  initialDate,
  initialAccountId,
  initialTransaction = null,
  allTransactions = [],
  onSubmit,
  onVersionConflict,
  onSaveTemplate,
  onUseTemplate,
  onDeleteTemplate,
}) => {
  const { dict, tr, formatLocale } = useLanguage();
  const locale = formatLocale('en-US');

  const [type, setType] = useState<'expense' | 'income' | 'transfer'>('expense');
  const [accountId, setAccountId] = useState<string>('');
  const [toAccountId, setToAccountId] = useState<string>('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [amount, setAmount] = useState('');
  const [merchant, setMerchant] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState<'cleared' | 'pending'>('cleared');
  const [scope, setScope] = useState<RecordScope>('personal');
  const [isRecurring, setIsRecurring] = useState(false);
  const [notes, setNotes] = useState('');
  const [showMoreDetails, setShowMoreDetails] = useState(false);

  const [saveAsTemplate, setSaveAsTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [deductSummaryId, setDeductSummaryId] = useState<number | null>(null);

  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [savedAnotherBanner, setSavedAnotherBanner] = useState<string | null>(null);

  const isEditing = Boolean(initialTransaction);
  const todayIso = new Date().toISOString().slice(0, 10);
  const yesterdayIso = getIsoDateOffset(todayIso, -1);

  const frequentData = useMemo(
    () => getFrequentlyUsedData(allTransactions, accounts, categories, templates),
    [allTransactions, accounts, categories, templates]
  );

  const selectedAccount = accounts.find((a) => String(a.id) === accountId);
  const accCurrency = (selectedAccount?.currency || 'RWF').toUpperCase();
  const isZeroDecimal = accCurrency === 'RWF' || accCurrency === 'JPY';

  const matchingSummaries = useMemo(() => {
    if (isEditing || !accountId) return [];
    return findMatchingSummarizedExpenses(
      allTransactions,
      Number(accountId),
      date,
      type,
      status
    );
  }, [isEditing, allTransactions, accountId, date, type, status]);

  useEffect(() => {
    if (matchingSummaries.length > 0) {
      setDeductSummaryId((prev) =>
        prev && matchingSummaries.some((s) => s.id === prev) ? prev : matchingSummaries[0].id
      );
    } else {
      setDeductSummaryId(null);
    }
  }, [matchingSummaries]);

  useEffect(() => {
    if (!open) return;
    setLocalError(null);
    setSavedAnotherBanner(null);
    setSaveAsTemplate(false);
    setTemplateName('');

    if (initialTransaction) {
      let baseTx = initialTransaction;
      let resolvedFromId = String(initialTransaction.accountId);
      let resolvedToId = '';

      if (initialTransaction.type === 'transfer' && initialTransaction.transferGroupId) {
        const outLeg =
          allTransactions.find(
            (t) =>
              t.transferGroupId === initialTransaction.transferGroupId &&
              t.transferDirection === 'out'
          ) || initialTransaction;
        baseTx = outLeg;
        if (outLeg.transferDirection === 'in' && outLeg.relatedAccountId) {
          resolvedFromId = String(outLeg.relatedAccountId);
          resolvedToId = String(outLeg.accountId);
        } else {
          resolvedFromId = String(outLeg.accountId);
          resolvedToId = outLeg.relatedAccountId ? String(outLeg.relatedAccountId) : '';
        }
      }

      const txType: 'expense' | 'income' | 'transfer' =
        baseTx.type === 'income' || baseTx.type === 'transfer' ? baseTx.type : 'expense';
      setType(txType);
      setAccountId(resolvedFromId);
      setToAccountId(resolvedToId);
      setCategoryId(baseTx.categoryId ? String(baseTx.categoryId) : '');
      const numericAmt = Number(baseTx.amount);
      setAmount(Number.isFinite(numericAmt) ? String(numericAmt) : baseTx.amount);
      setMerchant(baseTx.merchant);
      setDate(baseTx.date);
      setStatus(baseTx.status === 'pending' ? 'pending' : 'cleared');
      setScope(baseTx.scope === 'shared' ? 'shared' : 'personal');
      setIsRecurring(Boolean(baseTx.isRecurring));
      setNotes(
        txType === 'transfer'
          ? stripTransferNoteSuffix(baseTx.notes)
          : baseTx.notes || ''
      );
      setShowMoreDetails(true);
    } else {
      const nextType = initialType || 'expense';
      setType(nextType);
      const preferredAcc =
        initialAccountId && accounts.some((a) => a.id === initialAccountId)
          ? String(initialAccountId)
          : frequentData.topAccountId
            ? String(frequentData.topAccountId)
            : accounts[0]
              ? String(accounts[0].id)
              : '';
      setAccountId(preferredAcc);
      setToAccountId('');
      const matchingCats = categories.filter((c) =>
        nextType === 'income' ? c.type === 'income' : c.type === 'expense'
      );
      const topCat =
        frequentData.frequentCategoryIds
          .map((id) => matchingCats.find((c) => c.id === id))
          .find(Boolean) || matchingCats[0];
      setCategoryId(topCat ? String(topCat.id) : '');
      setAmount('');
      setMerchant('');
      setDate(initialDate || todayIso);
      setStatus('cleared');
      setScope('personal');
      setIsRecurring(false);
      setNotes('');
      setShowMoreDetails(false);
    }
  }, [
    open,
    initialTransaction,
    initialType,
    initialDate,
    initialAccountId,
    accounts,
    categories,
    allTransactions,
    frequentData.topAccountId,
    frequentData.frequentCategoryIds,
    todayIso,
  ]);

  useEffect(() => {
    if (!open || isEditing) return;
    const matchingCats = categories.filter((c) =>
      type === 'income' ? c.type === 'income' : c.type === 'expense'
    );
    if (type !== 'transfer' && !matchingCats.some((c) => String(c.id) === categoryId)) {
      const topCat =
        frequentData.frequentCategoryIds
          .map((id) => matchingCats.find((c) => c.id === id))
          .find(Boolean) || matchingCats[0];
      setCategoryId(topCat ? String(topCat.id) : '');
    }
  }, [open, isEditing, type, categories, categoryId, frequentData.frequentCategoryIds]);

  useEffect(() => {
    if (selectedAccount && !selectedAccount.isShared && scope === 'shared') {
      setScope('personal');
    }
  }, [selectedAccount, scope]);

  useEffect(() => {
    if (type !== 'transfer' || (toAccountId && toAccountId === accountId)) {
      setToAccountId('');
    }
  }, [type, accountId, toAccountId]);

  const isFutureDate = Boolean(date && date > todayIso);

  const filteredCategories = useMemo(() => {
    const raw = categories.filter((c) =>
      type === 'income' ? c.type === 'income' : c.type === 'expense'
    );
    const rank = new Map(frequentData.frequentCategoryIds.map((id, idx) => [id, idx]));
    return [...raw].sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999));
  }, [categories, type, frequentData.frequentCategoryIds]);

  const frequentAccountsOrdered = useMemo(() => {
    const rank = new Map(frequentData.frequentAccountIds.map((id, idx) => [id, idx]));
    return [...accounts].sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999));
  }, [accounts, frequentData.frequentAccountIds]);

  const topQuickCategories = filteredCategories.slice(0, 4);
  const sameTransferAccount =
    type === 'transfer' && Boolean(toAccountId) && toAccountId === accountId;

  const applyTemplate = (tpl: TransactionTemplate) => {
    setType(tpl.type);
    if (tpl.accountId && accounts.some((a) => a.id === tpl.accountId)) {
      setAccountId(String(tpl.accountId));
    }
    if (tpl.toAccountId && accounts.some((a) => a.id === tpl.toAccountId)) {
      setToAccountId(String(tpl.toAccountId));
    }
    if (tpl.categoryId) setCategoryId(String(tpl.categoryId));
    if (tpl.amount && toNumberSafe(tpl.amount) > 0) {
      setAmount(String(Number(tpl.amount)));
    }
    setMerchant(tpl.merchant);
    if (tpl.notes) setNotes(tpl.notes);
    setScope(tpl.scope === 'shared' ? 'shared' : 'personal');
    setSavedAnotherBanner(null);
    if (onUseTemplate) {
      onUseTemplate(tpl.id).catch(() => {});
    }
  };

  const applyRecentTx = (tx: Transaction) => {
    const txType: 'expense' | 'income' = tx.type === 'income' ? 'income' : 'expense';
    setType(txType);
    setAccountId(String(tx.accountId));
    setCategoryId(tx.categoryId ? String(tx.categoryId) : '');
    setAmount(String(Number(tx.amount)));
    setMerchant(tx.merchant);
    setNotes(tx.notes || '');
    setSavedAnotherBanner(null);
  };

  const persistEntry = async (keepOpenForAnother: boolean) => {
    if (!accountId || !(Number(amount) > 0) || !merchant.trim() || sameTransferAccount) {
      setLocalError(dict.errors.invalidInput);
      return;
    }
    setSaving(true);
    setLocalError(null);
    setSavedAnotherBanner(null);
    try {
      await onSubmit(
        {
          accountId: Number(accountId),
          toAccountId: type === 'transfer' && toAccountId ? Number(toAccountId) : null,
          categoryId: type === 'transfer' || !categoryId ? null : Number(categoryId),
          type,
          amount: Number(amount),
          merchant: merchant.trim(),
          date,
          status,
          scope: selectedAccount?.isShared ? scope : 'personal',
          isRecurring,
          notes,
          deductFromSummaryId: !isEditing ? deductSummaryId : null,
          ...(isEditing && initialTransaction?.version !== undefined
            ? { expectedVersion: initialTransaction.version }
            : {}),
        },
        initialTransaction?.id
      );

      if (!isEditing && saveAsTemplate && onSaveTemplate) {
        const safeName = (templateName.trim() || merchant.trim()).slice(0, 60);
        await onSaveTemplate({
          name: safeName,
          type,
          accountId: Number(accountId),
          toAccountId: type === 'transfer' && toAccountId ? Number(toAccountId) : null,
          categoryId: type === 'transfer' || !categoryId ? null : Number(categoryId),
          amount: Number(amount),
          merchant: merchant.trim(),
          notes,
          scope: selectedAccount?.isShared ? scope : 'personal',
        });
      }

      setAmount('');
      setMerchant('');
      setNotes('');
      setSaveAsTemplate(false);
      setTemplateName('');

      if (keepOpenForAnother && !isEditing) {
        setSavedAnotherBanner(dict.smartManual.savedNextReady);
      } else {
        setToAccountId('');
        onClose();
      }
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 409 && err.code === 'VERSION_CONFLICT') {
        setLocalError(dict.sync.conflictDetected);
        void Promise.resolve(onVersionConflict?.()).catch(() => {});
      } else {
        setLocalError(err instanceof Error ? err.message : dict.errors.generic);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistEntry(false);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? dict.modals.editTxTitle : dict.modals.logTxTitle}
      subtitle={isEditing ? dict.modals.editTxSubtitle : dict.modals.logTxSubtitle}
      maxWidth="max-w-xl"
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
        <form onSubmit={handleSubmit} className="space-y-4">
          {savedAnotherBanner && (
            <div
              role="status"
              className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-300"
            >
              <Check className="w-4 h-4 shrink-0" />
              <span>{savedAnotherBanner}</span>
            </div>
          )}

          {/* Type switcher */}
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {(['expense', 'income', 'transfer'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                className={`min-h-[40px] py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  type === t
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {dict.transactions[t]}
              </button>
            ))}
          </div>

          {/* Saved Templates & Reuse Recent (New entry only) */}
          {!isEditing && (templates.length > 0 || frequentData.recentReusableTxs.length > 0) && (
            <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3">
              {templates.length > 0 && (
                <div>
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5 flex items-center gap-1.5">
                    <Bookmark className="w-3 h-3" />
                    <span>{dict.smartManual.savedTemplatesLabel}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {templates.slice(0, 6).map((tpl) => (
                      <div
                        key={tpl.id}
                        className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => applyTemplate(tpl)}
                          className="px-2.5 py-1.5 font-medium text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer"
                        >
                          {tpl.name}
                          {tpl.amount ? ` · ${Number(tpl.amount).toLocaleString(locale)}` : ''}
                        </button>
                        {onDeleteTemplate && (
                          <button
                            type="button"
                            onClick={() => onDeleteTemplate(tpl.id).catch(() => {})}
                            aria-label={dict.smartManual.deleteTemplateAria}
                            className="pr-2 pl-1 py-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {frequentData.recentReusableTxs.length > 0 && (
                <div>
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5 flex items-center gap-1.5">
                    <RotateCcw className="w-3 h-3" />
                    <span>{dict.smartManual.reuseRecentLabel}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {frequentData.recentReusableTxs.slice(0, 4).map((tx) => (
                      <button
                        key={tx.id}
                        type="button"
                        onClick={() => applyRecentTx(tx)}
                        className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600 cursor-pointer"
                      >
                        {tx.merchant} ·{' '}
                        <span className="font-mono-num">
                          {Number(tx.amount).toLocaleString(locale)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Essential fields first: Amount & Account */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="tx-amount">
                {dict.common.amount} ({accCurrency})
              </FieldLabel>
              <input
                id="tx-amount"
                type="number"
                step={isZeroDecimal ? '1' : '0.01'}
                min={isZeroDecimal ? '1' : '0.01'}
                required
                autoFocus={!isEditing}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={isZeroDecimal ? '0' : '0.00'}
                className={`${inputClassName} font-mono-num text-base font-semibold min-h-[44px]`}
              />
            </div>

            <div>
              <FieldLabel htmlFor="tx-account">{dict.common.account}</FieldLabel>
              <select
                id="tx-account"
                required
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className={`${inputClassName} min-h-[44px]`}
              >
                {frequentAccountsOrdered.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} · {acc.currency} ({acc.isShared ? dict.common.shared : dict.common.personal})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Essential fields continued: Category & Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {type === 'transfer' ? (
              <div>
                <FieldLabel htmlFor="tx-to-account">{dict.modals.transferToAccount}</FieldLabel>
                <select
                  id="tx-to-account"
                  value={toAccountId}
                  onChange={(e) => setToAccountId(e.target.value)}
                  className={`${inputClassName} min-h-[44px]`}
                >
                  <option value="">{dict.modals.transferExternalOption}</option>
                  {accounts
                    .filter((acc) => String(acc.id) !== accountId)
                    .map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} · {acc.currency} ({acc.isShared ? dict.common.shared : dict.common.personal})
                      </option>
                    ))}
                </select>
                {sameTransferAccount && (
                  <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                    {dict.modals.transferSameAccountErr}
                  </p>
                )}
              </div>
            ) : (
              <div>
                <FieldLabel htmlFor="tx-category">{dict.common.category}</FieldLabel>
                <select
                  id="tx-category"
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className={`${inputClassName} min-h-[44px]`}
                >
                  <option value="">{dict.common.uncategorized}</option>
                  {filteredCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {translateCategoryName(cat.name, dict)}
                    </option>
                  ))}
                </select>
                {!isEditing && topQuickCategories.length > 1 && (
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {topQuickCategories.map((cat) => {
                      const active = String(cat.id) === categoryId;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setCategoryId(String(cat.id))}
                          className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                            active
                              ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {translateCategoryName(cat.name, dict)}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div>
              <FieldLabel htmlFor="tx-date">{dict.common.date}</FieldLabel>
              <input
                id="tx-date"
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className={`${inputClassName} min-h-[44px]`}
              />
              <div className="flex items-center gap-2 mt-1.5">
                <button
                  type="button"
                  onClick={() => setDate(todayIso)}
                  className={`px-2 py-1 rounded text-[11px] font-medium border cursor-pointer ${
                    date === todayIso
                      ? 'border-slate-900 dark:border-slate-200 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {dict.smartManual.todayBtn}
                </button>
                <button
                  type="button"
                  onClick={() => setDate(yesterdayIso)}
                  className={`px-2 py-1 rounded text-[11px] font-medium border cursor-pointer ${
                    date === yesterdayIso
                      ? 'border-slate-900 dark:border-slate-200 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {dict.smartManual.yesterdayBtn}
                </button>
              </div>
            </div>
          </div>

          {/* Description / Merchant */}
          <div>
            <FieldLabel htmlFor="tx-merchant">
              {type === 'income' ? dict.modals.sourcePayerLabel : dict.modals.merchantDescLabel}
            </FieldLabel>
            <input
              id="tx-merchant"
              required
              value={merchant}
              onChange={(e) => setMerchant(e.target.value)}
              placeholder={
                type === 'income'
                  ? dict.modals.merchantPayrollPlaceholder
                  : dict.modals.merchantGroceryPlaceholder
              }
              className={`${inputClassName} min-h-[44px]`}
            />
          </div>

          {/* Anti-double-counting notice & toggle when matching summarized expense exists */}
          {!isEditing && matchingSummaries.length > 0 && (
            <div className="p-3 rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 space-y-2">
              {matchingSummaries.map((sumTx) => {
                const checked = deductSummaryId === sumTx.id;
                const rangeStr = `${sumTx.summaryStartDate || sumTx.date} – ${sumTx.summaryEndDate || sumTx.date}`;
                return (
                  <label
                    key={sumTx.id}
                    className="flex items-start gap-2.5 text-xs text-slate-800 dark:text-slate-200 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => setDeductSummaryId(e.target.checked ? sumTx.id : null)}
                      className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                    />
                    <span>
                      <span className="font-semibold block">
                        {tr(dict.smartManual.deductFromSummaryLabel, {
                          name: sumTx.merchant,
                          remaining: formatCurrency(toNumberSafe(sumTx.amount), accCurrency, locale),
                        })}
                      </span>
                      <span className="text-[11px] text-slate-600 dark:text-slate-400">
                        {tr(dict.smartManual.deductFromSummaryHint, { range: rangeStr })}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}

          {/* Future date smart warning */}
          {isFutureDate && status === 'cleared' && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200">
              <span>{dict.modals.futureDatePendingHint}</span>
              <button
                type="button"
                onClick={() => {
                  setStatus('pending');
                  setShowMoreDetails(true);
                }}
                className="font-semibold text-amber-800 dark:text-amber-300 underline hover:opacity-80 cursor-pointer shrink-0"
              >
                {dict.modals.switchToPendingBtn}
              </button>
            </div>
          )}

          {/* Toggle optional details */}
          {!isEditing && (
            <button
              type="button"
              onClick={() => setShowMoreDetails((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
            >
              {showMoreDetails ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>{dict.smartManual.hideDetailsToggle}</span>
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span>{dict.smartManual.moreDetailsToggle}</span>
                </>
              )}
            </button>
          )}

          {(showMoreDetails || isEditing) && (
            <div className="space-y-4 pt-1 border-t border-slate-100 dark:border-slate-800">
              <div className="space-y-2 pt-2">
                <FieldLabel>{dict.modals.txStatusLabel}</FieldLabel>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setStatus('cleared')}
                    aria-pressed={status === 'cleared'}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      status === 'cleared'
                        ? 'border-emerald-600 dark:border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {dict.common.cleared}
                      </span>
                      <span
                        className={`w-2 h-2 rounded-full ${
                          status === 'cleared'
                            ? 'bg-emerald-600 dark:bg-emerald-400'
                            : 'bg-slate-300 dark:bg-slate-600'
                        }`}
                      />
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 leading-snug">
                      {dict.modals.statusClearedDesc}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setStatus('pending')}
                    aria-pressed={status === 'pending'}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      status === 'pending'
                        ? 'border-amber-500 dark:border-amber-400 bg-amber-50/70 dark:bg-amber-950/30'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {dict.common.pending}
                      </span>
                      <span
                        className={`w-2 h-2 rounded-full ${
                          status === 'pending'
                            ? 'bg-amber-500 dark:bg-amber-400'
                            : 'bg-slate-300 dark:bg-slate-600'
                        }`}
                      />
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 leading-snug">
                      {dict.modals.statusPendingDesc}
                    </p>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <FieldLabel htmlFor="tx-scope">{dict.common.scope}</FieldLabel>
                  <select
                    id="tx-scope"
                    value={scope}
                    disabled={!selectedAccount?.isShared}
                    onChange={(e) => setScope(e.target.value as RecordScope)}
                    className={inputClassName}
                  >
                    <option value="personal">{dict.modals.privacyPrivateToMe}</option>
                    <option value="shared">{dict.modals.privacySharedWorkspace}</option>
                  </select>
                </div>

                <div>
                  <FieldLabel htmlFor="tx-notes">{dict.common.optionalNotes}</FieldLabel>
                  <input
                    id="tx-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={dict.modals.txNotesPlaceholder}
                    className={inputClassName}
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isRecurring}
                  onChange={(e) => setIsRecurring(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
                <span>{dict.modals.recurringEntryLabel}</span>
              </label>

              {!isEditing && onSaveTemplate && (
                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveAsTemplate}
                      onChange={(e) => setSaveAsTemplate(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                    />
                    <span>{dict.smartManual.saveAsTemplateLabel}</span>
                  </label>
                  {saveAsTemplate && (
                    <input
                      value={templateName}
                      onChange={(e) => setTemplateName(e.target.value)}
                      placeholder={dict.smartManual.templateNamePlaceholder}
                      className={inputClassName}
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {localError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
            >
              {localError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className={`${secondaryBtnClassName} min-h-[42px]`}
            >
              {dict.common.cancel}
            </button>
            {!isEditing && (
              <button
                type="button"
                disabled={saving}
                onClick={() => persistEntry(true)}
                className={`${secondaryBtnClassName} min-h-[42px] inline-flex items-center gap-1.5`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{dict.smartManual.saveAndAddAnother}</span>
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className={`${primaryBtnClassName} min-h-[42px]`}
            >
              {saving
                ? dict.modals.recordingBtn
                : isEditing
                  ? dict.modals.updateTransaction
                  : dict.modals.saveTransaction}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
};

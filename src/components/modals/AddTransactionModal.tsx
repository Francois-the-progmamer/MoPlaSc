import React, { useEffect, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { translateCategoryName } from '../../i18n';
import { Account, Category, RecordScope, Transaction } from '../../types/finance';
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
  initialType?: 'expense' | 'income' | 'transfer';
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
    },
    editingId?: number
  ) => Promise<void>;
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
  initialType = 'expense',
  initialTransaction = null,
  allTransactions = [],
  onSubmit,
}) => {
  const { dict } = useLanguage();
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
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const isEditing = Boolean(initialTransaction);
  const selectedAccount = accounts.find((a) => String(a.id) === accountId);
  const accCurrency = (selectedAccount?.currency || 'RWF').toUpperCase();
  const isZeroDecimal = accCurrency === 'RWF' || accCurrency === 'JPY';

  useEffect(() => {
    if (!open) return;
    setLocalError(null);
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
      setAmount(
        Number.isFinite(numericAmt)
          ? Number.isInteger(numericAmt)
            ? String(numericAmt)
            : String(numericAmt)
          : baseTx.amount
      );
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
    } else {
      const nextType = initialType || 'expense';
      setType(nextType);
      const firstAccId = accounts[0] ? String(accounts[0].id) : '';
      setAccountId(firstAccId);
      setToAccountId('');
      const matchingCats = categories.filter((c) =>
        nextType === 'income' ? c.type === 'income' : c.type === 'expense'
      );
      setCategoryId(matchingCats[0] ? String(matchingCats[0].id) : '');
      setAmount('');
      setMerchant('');
      setDate(new Date().toISOString().slice(0, 10));
      setStatus('cleared');
      setScope('personal');
      setIsRecurring(false);
      setNotes('');
    }
  }, [open, initialTransaction, initialType, accounts, categories, allTransactions]);

  useEffect(() => {
    if (!open || isEditing) return;
    const matchingCats = categories.filter((c) =>
      type === 'income' ? c.type === 'income' : c.type === 'expense'
    );
    if (
      type !== 'transfer' &&
      !matchingCats.some((c) => String(c.id) === categoryId)
    ) {
      setCategoryId(matchingCats[0] ? String(matchingCats[0].id) : '');
    }
  }, [open, isEditing, type, categories, categoryId]);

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

  const todayIso = new Date().toISOString().slice(0, 10);
  const isFutureDate = Boolean(date && date > todayIso);

  const filteredCategories = categories.filter((c) =>
    type === 'income' ? c.type === 'income' : c.type === 'expense'
  );

  const sameTransferAccount =
    type === 'transfer' && Boolean(toAccountId) && toAccountId === accountId;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId || !(Number(amount) > 0) || sameTransferAccount) return;
    setSaving(true);
    setLocalError(null);
    try {
      await onSubmit(
        {
          accountId: Number(accountId),
          toAccountId: type === 'transfer' && toAccountId ? Number(toAccountId) : null,
          categoryId: type === 'transfer' || !categoryId ? null : Number(categoryId),
          type,
          amount: Number(amount),
          merchant,
          date,
          status,
          scope: selectedAccount?.isShared ? scope : 'personal',
          isRecurring,
          notes,
        },
        initialTransaction?.id
      );
      setAmount('');
      setMerchant('');
      setNotes('');
      setToAccountId('');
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
      title={isEditing ? dict.modals.editTxTitle : dict.modals.logTxTitle}
      subtitle={isEditing ? dict.modals.editTxSubtitle : dict.modals.logTxSubtitle}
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
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {(['expense', 'income', 'transfer'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  type === t
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {dict.transactions[t]}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                className={inputClassName}
              />
            </div>

            <div>
              <FieldLabel htmlFor="tx-amount">
                {dict.common.amount}
                {selectedAccount?.currency ? ` (${selectedAccount.currency})` : ''}
              </FieldLabel>
              <input
                id="tx-amount"
                type="number"
                step={isZeroDecimal ? '1' : '0.01'}
                min={isZeroDecimal ? '1' : '0.01'}
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={isZeroDecimal ? '0' : '0.00'}
                className={`${inputClassName} font-mono-num`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="tx-account">{dict.common.account}</FieldLabel>
              <select
                id="tx-account"
                required
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className={inputClassName}
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} · {acc.currency} ({acc.isShared ? dict.common.shared : dict.common.personal})
                  </option>
                ))}
              </select>
            </div>

            {type === 'transfer' ? (
              <div>
                <FieldLabel htmlFor="tx-to-account">{dict.modals.transferToAccount}</FieldLabel>
                <select
                  id="tx-to-account"
                  value={toAccountId}
                  onChange={(e) => setToAccountId(e.target.value)}
                  className={inputClassName}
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
                  className={inputClassName}
                >
                  <option value="">{dict.common.uncategorized}</option>
                  {filteredCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {translateCategoryName(cat.name, dict)}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="tx-date">{dict.common.date}</FieldLabel>
              <input
                id="tx-date"
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className={inputClassName}
              />
            </div>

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
          </div>

          <div className="space-y-2">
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
                      status === 'cleared' ? 'bg-emerald-600 dark:bg-emerald-400' : 'bg-slate-300 dark:bg-slate-600'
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
                      status === 'pending' ? 'bg-amber-500 dark:bg-amber-400' : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                  />
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 leading-snug">
                  {dict.modals.statusPendingDesc}
                </p>
              </button>
            </div>

            {isFutureDate && status === 'cleared' && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200">
                <span>{dict.modals.futureDatePendingHint}</span>
                <button
                  type="button"
                  onClick={() => setStatus('pending')}
                  className="font-semibold text-amber-800 dark:text-amber-300 underline hover:opacity-80 cursor-pointer shrink-0"
                >
                  {dict.modals.switchToPendingBtn}
                </button>
              </div>
            )}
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

          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={isRecurring}
              onChange={(e) => setIsRecurring(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
            />
            <span>{dict.modals.recurringEntryLabel}</span>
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
              onClick={onClose}
              className={secondaryBtnClassName}
            >
              {dict.common.cancel}
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClassName}>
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

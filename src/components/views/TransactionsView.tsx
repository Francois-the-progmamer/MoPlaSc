import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  Layers,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { translateCategoryName } from '../../i18n';
import { convertCurrency, sanitizeCsvCell } from '../../lib/currency';
import { formatCurrency, formatDateShort, toNumber } from '../../lib/formatters';
import { isSummarizedTransaction } from '../../lib/reconciliation';
import { Transaction, WorkspaceData } from '../../types/finance';
import {
  ConfirmDialog,
  EmptyState,
  inputClassName,
  Panel,
  primaryBtnClassName,
  secondaryBtnClassName,
} from '../ui/Primitives';

interface TransactionsViewProps {
  data: WorkspaceData;
  canCreate: boolean;
  canManageAny: boolean;
  currentUid: string;
  initialStatusFilter?: 'all' | 'cleared' | 'pending';
  onOpenAdd: () => void;
  onOpenBatchAdd?: () => void;
  onOpenWeeklyReview?: () => void;
  onEdit: (tx: Transaction) => void;
  onClearTransaction: (txId: number) => Promise<void>;
  onDelete: (txId: number) => Promise<void>;
}

export const TransactionsView: React.FC<TransactionsViewProps> = ({
  data,
  canCreate,
  canManageAny,
  currentUid,
  initialStatusFilter = 'all',
  onOpenAdd,
  onOpenBatchAdd,
  onOpenWeeklyReview,
  onEdit,
  onClearTransaction,
  onDelete,
}) => {
  const { dict, tr, formatLocale } = useLanguage();
  const currency = data.profile.currency || data.household.baseCurrency || 'RWF';
  const locale = formatLocale(data.profile.locale);

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'expense' | 'income' | 'transfer'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'cleared' | 'pending'>(initialStatusFilter);
  const [scopeFilter, setScopeFilter] = useState<'all' | 'personal' | 'shared'>('all');
  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [confirmDeleteTx, setConfirmDeleteTx] = useState<Transaction | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [clearingId, setClearingId] = useState<number | null>(null);

  useEffect(() => {
    setStatusFilter(initialStatusFilter);
  }, [initialStatusFilter]);

  const accountMap = useMemo(
    () => new Map(data.accounts.map((a) => [a.id, a])),
    [data.accounts]
  );
  const categoryMap = useMemo(
    () => new Map(data.categories.map((c) => [c.id, c])),
    [data.categories]
  );

  const pendingCounts = useMemo(() => {
    let pending = 0;
    let cleared = 0;
    for (const tx of data.transactions) {
      if (tx.status === 'pending') pending += 1;
      else cleared += 1;
    }
    return { pending, cleared };
  }, [data.transactions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.transactions.filter((tx) => {
      if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
      if (statusFilter === 'pending' && tx.status !== 'pending') return false;
      if (statusFilter === 'cleared' && tx.status === 'pending') return false;
      if (scopeFilter !== 'all' && tx.scope !== scopeFilter) return false;
      if (accountFilter !== 'all' && String(tx.accountId) !== accountFilter) return false;
      if (categoryFilter !== 'all' && String(tx.categoryId ?? '') !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      const cat = tx.categoryId ? categoryMap.get(tx.categoryId) : null;
      const catName = cat ? `${cat.name} ${translateCategoryName(cat.name, dict)}` : '';
      const accName = accountMap.get(tx.accountId)?.name ?? '';
      return (
        tx.merchant.toLowerCase().includes(q) ||
        catName.toLowerCase().includes(q) ||
        accName.toLowerCase().includes(q) ||
        tx.memberName.toLowerCase().includes(q) ||
        (tx.notes ?? '').toLowerCase().includes(q)
      );
    });
  }, [
    data.transactions,
    search,
    typeFilter,
    statusFilter,
    scopeFilter,
    accountFilter,
    categoryFilter,
    categoryMap,
    accountMap,
    dict,
  ]);

  const totals = useMemo(() => {
    let clearedIncome = 0;
    let clearedExpense = 0;
    let pendingIncome = 0;
    let pendingExpense = 0;
    for (const tx of filtered) {
      const srcCurr = accountMap.get(tx.accountId)?.currency || currency;
      const amt = convertCurrency(toNumber(tx.amount), srcCurr, currency);
      if (tx.status === 'pending') {
        if (tx.type === 'income') pendingIncome += amt;
        if (tx.type === 'expense') pendingExpense += amt;
      } else {
        if (tx.type === 'income') clearedIncome += amt;
        if (tx.type === 'expense') clearedExpense += amt;
      }
    }
    return {
      clearedIncome,
      clearedExpense,
      clearedNet: clearedIncome - clearedExpense,
      pendingIncome,
      pendingExpense,
    };
  }, [filtered, accountMap, currency]);

  const txTypeLabel = (type: string) => {
    if (type === 'income') return dict.transactions.income;
    if (type === 'expense') return dict.transactions.expense;
    if (type === 'transfer') return dict.transactions.transfer;
    return type;
  };

  const handleExportCsv = () => {
    const escapeCsv = (val: string) => `"${sanitizeCsvCell(val).replace(/"/g, '""')}"`;
    const h = dict.transactions.csvHeaders;
    const headers = [
      h.date,
      h.merchant,
      h.type,
      h.scope,
      h.category,
      h.account,
      h.member,
      h.amount,
      h.status,
      h.notes,
    ];
    const rows = filtered.map((tx) => {
      const cat = tx.categoryId ? categoryMap.get(tx.categoryId) : null;
      return [
        tx.date,
        tx.merchant,
        txTypeLabel(tx.type),
        tx.scope === 'shared' ? dict.common.shared : dict.common.personal,
        cat ? translateCategoryName(cat.name, dict) : '',
        accountMap.get(tx.accountId)?.name ?? '',
        tx.memberName,
        tx.type === 'expense' ? `-${tx.amount}` : tx.amount,
        tx.status === 'pending' ? dict.common.pending : dict.common.cleared,
        tx.notes ?? '',
      ];
    });
    const csv = [headers, ...rows]
      .map((row) => row.map((cell) => escapeCsv(String(cell))).join(','))
      .join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${dict.transactions.csvExportTitle}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteTx) return;
    setDeletingId(confirmDeleteTx.id);
    try {
      await onDelete(confirmDeleteTx.id);
      setConfirmDeleteTx(null);
    } catch {
      setConfirmDeleteTx(null);
    } finally {
      setDeletingId(null);
    }
  };

  const handleClearNow = async (tx: Transaction) => {
    setClearingId(tx.id);
    try {
      await onClearTransaction(tx.id);
    } catch {
      // Error surfaced via top workspace banner
    } finally {
      setClearingId(null);
    }
  };

  const deleteTargetCurrency = confirmDeleteTx
    ? accountMap.get(confirmDeleteTx.accountId)?.currency || currency
    : currency;

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <Panel className="p-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              {(
                [
                  { id: 'all', label: dict.transactions.typeFilterAll },
                  { id: 'expense', label: dict.transactions.typeFilterExpenses },
                  { id: 'income', label: dict.transactions.typeFilterIncome },
                  { id: 'transfer', label: dict.transactions.typeFilterTransfers },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTypeFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    typeFilter === tab.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="inline-flex p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              {(
                [
                  { id: 'all', label: dict.transactions.statusFilterAll },
                  { id: 'cleared', label: `${dict.common.cleared} (${pendingCounts.cleared})` },
                  { id: 'pending', label: `${dict.common.pending} (${pendingCounts.pending})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <select
              aria-label={dict.transactions.filterScopeAria}
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value as 'all' | 'personal' | 'shared')}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
            >
              <option value="all">{dict.transactions.allScopes}</option>
              <option value="personal">{dict.transactions.privateOnly}</option>
              <option value="shared">{dict.transactions.sharedOnly}</option>
            </select>

            <select
              aria-label={dict.transactions.filterAccountAria}
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
            >
              <option value="all">{dict.transactions.allAccounts}</option>
              {data.accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
                </option>
              ))}
            </select>

            <select
              aria-label={dict.transactions.filterCategoryAria}
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
            >
              <option value="all">{dict.transactions.allCategories}</option>
              {data.categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {translateCategoryName(cat.name, dict)}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={dict.transactions.searchPlaceholder}
                className={`${inputClassName} pl-8 py-1.5 text-xs`}
              />
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filtered.length === 0}
              className={`${secondaryBtnClassName} inline-flex items-center gap-1.5 py-1.5 px-3 text-xs disabled:opacity-50 whitespace-nowrap shrink-0`}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{dict.common.exportCsv}</span>
            </button>

            {canCreate && onOpenBatchAdd && (
              <button
                type="button"
                onClick={onOpenBatchAdd}
                className={`${secondaryBtnClassName} inline-flex items-center gap-1.5 py-1.5 px-3 text-xs whitespace-nowrap shrink-0`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>{dict.smartManual.openBatchBtn}</span>
              </button>
            )}

            {onOpenWeeklyReview && (
              <button
                type="button"
                onClick={onOpenWeeklyReview}
                className={`${secondaryBtnClassName} inline-flex items-center gap-1.5 py-1.5 px-3 text-xs whitespace-nowrap shrink-0`}
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                <span>{dict.smartManual.weeklyNavShort}</span>
              </button>
            )}

            {canCreate && (
              <button
                type="button"
                onClick={onOpenAdd}
                className={`${primaryBtnClassName} inline-flex items-center gap-1.5 py-1.5 px-3 text-xs whitespace-nowrap shrink-0`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{dict.transactions.addEntryBtn}</span>
              </button>
            )}
          </div>
        </div>

        <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600 dark:text-slate-400">
          <span>
            {tr(dict.transactions.showingEntries, { count: filtered.length })}
          </span>
          <span>
            {dict.transactions.clearedInflowsPrefix}{' '}
            <strong className="text-emerald-700 dark:text-emerald-400 tabular-nums font-mono-num">
              +{formatCurrency(totals.clearedIncome, currency, locale)}
            </strong>
          </span>
          <span>
            {dict.transactions.clearedOutflowsPrefix}{' '}
            <strong className="text-slate-900 dark:text-slate-100 tabular-nums font-mono-num">
              -{formatCurrency(totals.clearedExpense, currency, locale)}
            </strong>
          </span>
          <span>
            {dict.transactions.clearedNetPrefix}{' '}
            <strong
              className={`tabular-nums font-mono-num ${
                totals.clearedNet >= 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-rose-700 dark:text-rose-400'
              }`}
            >
              {totals.clearedNet >= 0 ? '+' : ''}
              {formatCurrency(totals.clearedNet, currency, locale)}
            </strong>
          </span>
          {(totals.pendingIncome > 0 || totals.pendingExpense > 0) && (
            <span className="inline-flex items-center gap-2 text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 rounded-md px-2.5 py-1">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>
                {dict.transactions.pendingExcludedLabel}{' '}
                {totals.pendingIncome > 0 && (
                  <strong className="tabular-nums font-mono-num">
                    +{formatCurrency(totals.pendingIncome, currency, locale)} {dict.transactions.inTag}
                  </strong>
                )}
                {totals.pendingIncome > 0 && totals.pendingExpense > 0 ? ' · ' : ''}
                {totals.pendingExpense > 0 && (
                  <strong className="tabular-nums font-mono-num">
                    -{formatCurrency(totals.pendingExpense, currency, locale)} {dict.transactions.outTag}
                  </strong>
                )}
              </span>
            </span>
          )}
        </div>
      </Panel>

      {/* Ledger Table */}
      {filtered.length === 0 ? (
        <EmptyState
          title={dict.transactions.noMatchingTitle}
          description={
            data.transactions.length === 0
              ? dict.transactions.noMatchingEmptyDesc
              : dict.transactions.noMatchingFilterDesc
          }
          actionLabel={
            data.transactions.length === 0 && canCreate
              ? dict.transactions.logFirstTxBtn
              : undefined
          }
          onAction={data.transactions.length === 0 && canCreate ? onOpenAdd : undefined}
        />
      ) : (
        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/80 dark:bg-slate-900/60">
                  <th className="py-3 px-4">{dict.common.date}</th>
                  <th className="py-3 px-4">{dict.transactions.merchantOrNote}</th>
                  <th className="py-3 px-4">{dict.common.category}</th>
                  <th className="py-3 px-4">{dict.common.account}</th>
                  <th className="py-3 px-4">{dict.common.status}</th>
                  <th className="py-3 px-4">{dict.transactions.memberScopeCol}</th>
                  <th className="py-3 px-4 text-right">{dict.common.amount}</th>
                  <th className="py-3 px-4 text-right">{dict.transactions.actionCol}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {filtered.map((tx) => {
                  const cat = tx.categoryId ? categoryMap.get(tx.categoryId) : null;
                  const acc = accountMap.get(tx.accountId);
                  const txCurrency = acc?.currency || currency;
                  const isIncome = tx.type === 'income';
                  const isTransfer = tx.type === 'transfer';
                  const isPending = tx.status === 'pending';
                  const canManage = canManageAny || tx.createdByUid === currentUid;
                  const clearLabel = isIncome
                    ? dict.transactions.markReceivedBtn
                    : isTransfer
                      ? dict.transactions.markClearedBtn
                      : dict.transactions.markPaidBtn;

                  return (
                    <tr
                      key={tx.id}
                      className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors ${
                        isPending ? 'bg-amber-50/25 dark:bg-amber-950/10' : ''
                      }`}
                    >
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap tabular-nums">
                        {formatDateShort(tx.date, locale)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {tx.merchant}
                        </div>
                        {isSummarizedTransaction(tx) && (
                          <div className="text-[11px] font-medium text-sky-700 dark:text-sky-400 mt-0.5">
                            {toNumber(tx.amount) <= 0.009
                              ? dict.smartManual.summarizedFullyItemized
                              : tr(dict.smartManual.summarizedRemainingShort, {
                                  remaining: formatCurrency(tx.amount, txCurrency, locale),
                                  original: formatCurrency(
                                    tx.summaryOriginalAmount ?? tx.amount,
                                    txCurrency,
                                    locale
                                  ),
                                })}
                          </div>
                        )}
                        {tx.notes && (
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-xs">
                            {tx.notes}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {cat
                          ? translateCategoryName(cat.name, dict)
                          : isTransfer
                            ? tx.transferGroupId
                              ? dict.transactions.internalTransferTag
                              : dict.transactions.transfer
                            : dict.common.uncategorized}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {acc?.name || dict.common.account}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {isPending ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70">
                            <Clock className="w-3 h-3" />
                            <span>{dict.common.pending}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>{dict.common.cleared}</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {tx.memberName} ·{' '}
                        {tx.scope === 'shared' ? dict.common.shared : dict.common.personal}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-medium tabular-nums font-mono-num whitespace-nowrap ${
                          isPending
                            ? 'text-amber-700 dark:text-amber-300'
                            : isIncome
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : isTransfer
                                ? 'text-sky-700 dark:text-sky-400'
                                : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        <div>
                          {isIncome ? '+' : isTransfer ? '⇄ ' : '-'}
                          {formatCurrency(tx.amount, txCurrency, locale)}
                        </div>
                        {txCurrency !== currency && (
                          <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                            ≈ {formatCurrency(convertCurrency(tx.amount, txCurrency, currency), currency, locale)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {canManage ? (
                          <div className="inline-flex items-center gap-1.5">
                            {isPending && (
                              <button
                                type="button"
                                onClick={() => handleClearNow(tx)}
                                disabled={clearingId === tx.id}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>
                                  {clearingId === tx.id ? dict.transactions.clearingBtn : clearLabel}
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onEdit(tx)}
                              aria-label={tr(dict.transactions.editAria, {
                                merchant: tx.merchant,
                              })}
                              title={dict.common.edit}
                              className="p-1.5 rounded-md text-slate-400 hover:text-[#0F2942] dark:hover:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTx(tx)}
                              disabled={deletingId === tx.id}
                              aria-label={tr(dict.transactions.deleteAria, {
                                merchant: tx.merchant,
                              })}
                              title={dict.common.delete}
                              className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer disabled:opacity-40"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteTx)}
        onClose={() => setConfirmDeleteTx(null)}
        onConfirm={handleConfirmDelete}
        loading={confirmDeleteTx !== null && deletingId === confirmDeleteTx.id}
        title={dict.transactions.deleteDialogTitle}
        message={
          confirmDeleteTx?.status === 'pending'
            ? dict.transactions.deletePendingConfirm
            : dict.transactions.deleteConfirm
        }
        detail={
          confirmDeleteTx
            ? `${confirmDeleteTx.merchant} · ${formatDateShort(confirmDeleteTx.date, locale)} · ${formatCurrency(confirmDeleteTx.amount, deleteTargetCurrency, locale)}`
            : undefined
        }
        confirmLabel={dict.common.delete}
        confirmingLabel={dict.transactions.deletingBtn}
      />
    </div>
  );
};

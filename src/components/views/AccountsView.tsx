import React, { useEffect, useMemo, useState } from 'react';
import { Lock, Pencil, Plus, ShieldAlert, ShieldCheck, Trash2, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { SUPPORTED_CURRENCIES, convertCurrency } from '../../lib/currency';
import { decryptSensitiveNote, encryptSensitiveNote } from '../../lib/encryption';
import { formatCurrency, formatDateShort, toNumber } from '../../lib/formatters';
import { Account, AccountType, WorkspaceData } from '../../types/finance';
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

interface AccountsViewProps {
  data: WorkspaceData;
  canCreate: boolean;
  canManageShared: boolean;
  onCreateAccount: (payload: {
    name: string;
    institution: string;
    type: AccountType;
    mask: string;
    balance: number;
    currency: string;
    isShared: boolean;
    encryptedNotes: string | null;
  }) => Promise<void>;
  onUpdateAccount: (
    id: number,
    payload: {
      name: string;
      institution: string;
      balance: number;
      isShared: boolean;
      encryptedNotes: string | null;
    }
  ) => Promise<void>;
  onDeleteAccount: (id: number) => Promise<void>;
  onOpenReconciliation?: () => void;
  openAddSignal?: number;
}

export const AccountsView: React.FC<AccountsViewProps> = ({
  data,
  canCreate,
  canManageShared,
  onCreateAccount,
  onUpdateAccount,
  onDeleteAccount,
  onOpenReconciliation,
  openAddSignal = 0,
}) => {
  const { user } = useAuth();
  const { dict, tr, formatLocale } = useLanguage();
  const currency = data.profile.currency || data.household.baseCurrency || 'RWF';
  const locale = formatLocale(data.profile.locale);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Account | null>(null);
  const [decryptedNotes, setDecryptedNotes] = useState<Record<number, string>>({});

  const [name, setName] = useState('');
  const [institution, setInstitution] = useState('');
  const [type, setType] = useState<AccountType>('checking');
  const [mask, setMask] = useState('');
  const [balance, setBalance] = useState('0');
  const [accCurrency, setAccCurrency] = useState(currency);
  const [isShared, setIsShared] = useState(true);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [confirmDeleteAcc, setConfirmDeleteAcc] = useState<Account | null>(null);
  const [deletingAcc, setDeletingAcc] = useState(false);

  const activeAccCurrency = accCurrency || currency;
  const isZeroDecimalAcc = activeAccCurrency === 'RWF' || activeAccCurrency === 'JPY';

  useEffect(() => {
    if (openAddSignal > 0) {
      openCreateModal();
    }
  }, [openAddSignal]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    (async () => {
      const map: Record<number, string> = {};
      for (const acc of data.accounts) {
        if (acc.encryptedNotes) {
          map[acc.id] = await decryptSensitiveNote(user.uid, acc.encryptedNotes);
        }
      }
      if (active) setDecryptedNotes(map);
    })();
    return () => {
      active = false;
    };
  }, [data.accounts, user]);

  const reservedByAccount = useMemo(() => {
    const map = new Map<number, number>();
    for (const r of data.reservations) {
      if (r.status !== 'active') continue;
      map.set(r.accountId, (map.get(r.accountId) ?? 0) + toNumber(r.amount));
    }
    return map;
  }, [data.reservations]);

  const summary = useMemo(() => {
    let assets = 0;
    let debt = 0;
    let reservedTotal = 0;
    for (const acc of data.accounts) {
      const srcCurr = acc.currency || currency;
      const bal = convertCurrency(toNumber(acc.balance), srcCurr, currency);
      if (acc.type === 'credit') {
        debt += bal;
      } else {
        assets += bal;
        reservedTotal += convertCurrency(
          reservedByAccount.get(acc.id) ?? 0,
          srcCurr,
          currency
        );
      }
    }
    return {
      assets,
      debt,
      net: assets - debt,
      reservedTotal,
      availableAssets: assets - reservedTotal,
    };
  }, [data.accounts, reservedByAccount, currency]);

  function openCreateModal() {
    setLocalError(null);
    setEditing(null);
    setName('');
    setInstitution('');
    setType('checking');
    setMask('');
    setBalance(currency === 'RWF' || currency === 'JPY' ? '0' : '0.00');
    setAccCurrency(currency);
    setIsShared(false);
    setNotes('');
    setModalOpen(true);
  }

  function openEditModal(acc: Account) {
    setLocalError(null);
    setEditing(acc);
    setName(acc.name);
    setInstitution(acc.institution);
    setType(acc.type);
    setMask(acc.mask);
    const accCurr = acc.currency || currency;
    const rawNum = toNumber(acc.balance);
    setBalance(
      accCurr === 'RWF' || accCurr === 'JPY'
        ? String(Math.round(rawNum))
        : acc.balance
    );
    setAccCurrency(accCurr);
    setIsShared(acc.isShared);
    setNotes(decryptedNotes[acc.id] || '');
    setModalOpen(true);
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setLocalError(null);
    try {
      const encryptedNotes = notes.trim()
        ? await encryptSensitiveNote(user.uid, notes.trim())
        : null;

      if (editing) {
        await onUpdateAccount(editing.id, {
          name,
          institution,
          balance: Number(balance) || 0,
          isShared,
          encryptedNotes,
        });
      } else {
        await onCreateAccount({
          name,
          institution: institution || dict.accounts.defaultBankFallback,
          type,
          mask: mask || '0000',
          balance: Number(balance) || 0,
          currency: accCurrency || currency,
          isShared,
          encryptedNotes,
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
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label={dict.accounts.actualLiquidAssets}
          value={formatCurrency(summary.assets, currency, locale)}
          detail={dict.accounts.unmodifiedBalances}
          tone="emerald"
        />
        <StatCard
          label={dict.dashboard.availableFunds}
          value={formatCurrency(summary.availableAssets, currency, locale)}
          detail={tr(dict.accounts.activelyReservedDetail, {
            amount: formatCurrency(summary.reservedTotal, currency, locale),
          })}
          tone={summary.availableAssets >= 0 ? 'emerald' : 'amber'}
        />
        <StatCard
          label={dict.accounts.creditLiabilities}
          value={formatCurrency(summary.debt, currency, locale)}
          detail={dict.accounts.outstandingCredit}
          tone={summary.debt > 0 ? 'amber' : 'neutral'}
        />
        <StatCard
          label={dict.accounts.netAccountBalance}
          value={formatCurrency(summary.net, currency, locale)}
          detail={tr(dict.accounts.activeAccountsCount, {
            count: data.accounts.length,
          })}
          tone={summary.net >= 0 ? 'emerald' : 'crimson'}
        />
      </div>

      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {dict.accounts.sectionTitle}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {dict.accounts.isolationSubtitle}
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={openCreateModal}
            className={`${primaryBtnClassName} inline-flex items-center gap-1.5`}
          >
            <Plus className="w-4 h-4" />
            <span>{dict.accounts.addAccount}</span>
          </button>
        )}
      </div>

      {data.accounts.length === 0 ? (
        <EmptyState
          title={dict.accounts.noAccountsTitle}
          description={dict.accounts.noAccountsDesc}
          actionLabel={canCreate ? dict.accounts.addFirstAccountBtn : undefined}
          onAction={canCreate ? openCreateModal : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {data.accounts.map((acc) => {
            const isOwner = acc.ownerUid === user?.uid;
            const canEdit = isOwner || canManageShared;
            const decrypted = decryptedNotes[acc.id];
            const reserved = acc.type === 'credit' ? 0 : (reservedByAccount.get(acc.id) ?? 0);
            const available = toNumber(acc.balance) - reserved;

            return (
              <Panel key={acc.id} className="p-5 flex flex-col justify-between">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {dict.accounts.types[acc.type] || acc.type} · •••• {acc.mask}
                      </div>
                      <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {acc.name}
                      </h3>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {acc.institution}
                      </div>
                    </div>

                    {canEdit && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditModal(acc)}
                          aria-label={tr(dict.accounts.editAria, { name: acc.name })}
                          className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteAcc(acc)}
                          aria-label={tr(dict.accounts.deleteAria, { name: acc.name })}
                          className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="mt-5 text-2xl font-semibold tabular-nums font-mono-num text-slate-900 dark:text-slate-50">
                    {acc.type === 'credit' && toNumber(acc.balance) > 0 ? '-' : ''}
                    {formatCurrency(acc.balance, acc.currency || currency, locale)}
                  </div>
                  {(acc.currency || currency) !== currency && (
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums font-mono-num">
                      {tr(dict.accounts.convertedEquivalent, {
                        amount: formatCurrency(
                          convertCurrency(acc.balance, acc.currency || currency, currency),
                          currency,
                          locale
                        ),
                      })}
                    </div>
                  )}

                  {acc.type !== 'credit' && reserved > 0 && (
                    <div className="mt-2 text-xs tabular-nums text-slate-600 dark:text-slate-400">
                      {dict.accounts.reservedFundsLabel}:{' '}
                      {formatCurrency(reserved, acc.currency || currency, locale)} ·{' '}
                      <span
                        className={
                          available >= 0
                            ? 'font-medium text-emerald-700 dark:text-emerald-400'
                            : 'font-medium text-rose-700 dark:text-rose-400'
                        }
                      >
                        {dict.accounts.availableToSpendLabel}:{' '}
                        {formatCurrency(available, acc.currency || currency, locale)}
                      </span>
                    </div>
                  )}

                  {decrypted && (
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 truncate">
                      {dict.accounts.encryptedNotePrefix} {decrypted}
                    </p>
                  )}
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs text-slate-500 dark:text-slate-400">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5">
                      {acc.isShared ? (
                        <>
                          <Users className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span>{dict.accounts.sharedWithHouseholdBadge}</span>
                        </>
                      ) : (
                        <>
                          <Lock className="w-3.5 h-3.5 text-slate-500" />
                          <span>{dict.accounts.privateToOwnerBadge}</span>
                        </>
                      )}
                    </span>
                    <span>{acc.currency}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    {acc.lastVerifiedAt ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {tr(dict.smartManual.verifiedOnLabel, {
                            date: formatDateShort(acc.lastVerifiedAt.slice(0, 10), locale),
                          })}
                        </span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        <span>{dict.smartManual.unverifiedBadge}</span>
                      </span>
                    )}
                    {onOpenReconciliation && (
                      <button
                        type="button"
                        onClick={onOpenReconciliation}
                        className="font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer shrink-0"
                      >
                        {dict.smartManual.verifyAccountBtn}
                      </button>
                    )}
                  </div>
                </div>
              </Panel>
            );
          })}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? dict.accounts.editModalTitle : dict.accounts.addModalTitle}
        subtitle={dict.accounts.modalNotesSubtitle}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="acc-name">{dict.accounts.accountName}</FieldLabel>
              <input
                id="acc-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={dict.accounts.namePlaceholder}
                className={inputClassName}
              />
            </div>
            <div>
              <FieldLabel htmlFor="acc-inst">{dict.accounts.institution}</FieldLabel>
              <input
                id="acc-inst"
                required
                value={institution}
                onChange={(e) => setInstitution(e.target.value)}
                placeholder={dict.accounts.institutionPlaceholder}
                className={inputClassName}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {!editing && (
              <div>
                <FieldLabel htmlFor="acc-type">{dict.accounts.accountType}</FieldLabel>
                <select
                  id="acc-type"
                  value={type}
                  onChange={(e) => setType(e.target.value as AccountType)}
                  className={inputClassName}
                >
                  <option value="checking">{dict.accounts.types.checking}</option>
                  <option value="savings">{dict.accounts.types.savings}</option>
                  <option value="mobile_money">{dict.accounts.types.mobile_money}</option>
                  <option value="digital_wallet">{dict.accounts.types.digital_wallet}</option>
                  <option value="cash">{dict.accounts.types.cash}</option>
                  <option value="credit">{dict.accounts.types.credit}</option>
                  <option value="investment">{dict.accounts.types.investment}</option>
                </select>
              </div>
            )}

            {!editing && (
              <div>
                <FieldLabel htmlFor="acc-curr">{dict.accounts.currency}</FieldLabel>
                <select
                  id="acc-curr"
                  value={accCurrency}
                  onChange={(e) => setAccCurrency(e.target.value)}
                  className={inputClassName}
                >
                  {SUPPORTED_CURRENCIES.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!editing && (
              <div>
                <FieldLabel htmlFor="acc-mask">{dict.accounts.maskLast4}</FieldLabel>
                <input
                  id="acc-mask"
                  maxLength={4}
                  value={mask}
                  onChange={(e) => setMask(e.target.value.replace(/\D/g, ''))}
                  placeholder={dict.accounts.maskPlaceholder}
                  className={inputClassName}
                />
              </div>
            )}

            <div className={editing ? 'sm:col-span-2' : ''}>
              <FieldLabel htmlFor="acc-balance">
                {type === 'credit'
                  ? dict.accounts.currentBalanceOwed
                  : dict.accounts.currentBalance}{' '}
                ({accCurrency || currency})
              </FieldLabel>
              <input
                id="acc-balance"
                type="number"
                step={isZeroDecimalAcc ? '1' : '0.01'}
                required
                value={balance}
                onChange={(e) => setBalance(e.target.value)}
                placeholder={isZeroDecimalAcc ? '0' : '0.00'}
                className={`${inputClassName} font-mono-num`}
              />
            </div>
          </div>

          <div>
            <FieldLabel htmlFor="acc-notes">
              {dict.accounts.encryptedNoteFieldLabel}
            </FieldLabel>
            <input
              id="acc-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={dict.accounts.encryptedNoteFieldPlaceholder}
              className={inputClassName}
            />
          </div>

          <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={isShared}
              onChange={(e) => setIsShared(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
            />
            <span>{dict.accounts.shareWithHousehold}</span>
          </label>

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
                  ? dict.common.save
                  : dict.accounts.createAccountBtn}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmDeleteAcc !== null}
        onClose={() => !deletingAcc && setConfirmDeleteAcc(null)}
        onConfirm={async () => {
          if (!confirmDeleteAcc) return;
          setDeletingAcc(true);
          try {
            await onDeleteAccount(confirmDeleteAcc.id);
            setConfirmDeleteAcc(null);
          } catch {
            setConfirmDeleteAcc(null);
          } finally {
            setDeletingAcc(false);
          }
        }}
        title={dict.common.confirmDeleteTitle}
        message={
          confirmDeleteAcc
            ? `${confirmDeleteAcc.name} (${formatCurrency(confirmDeleteAcc.balance, confirmDeleteAcc.currency || currency, locale)})`
            : ''
        }
        confirmLabel={dict.common.delete}
        confirmingLabel={dict.common.deleting}
        loading={deletingAcc}
      />
    </div>
  );
};

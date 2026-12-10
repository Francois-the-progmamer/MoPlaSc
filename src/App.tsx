import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { SignInView } from './components/auth/SignInView';
import { SessionCurrencyView } from './components/auth/SessionCurrencyView';
import { VaultLockView } from './components/auth/VaultLockView';
import { AppShell } from './components/layout/AppShell';
import { AddTransactionModal } from './components/modals/AddTransactionModal';
import { BatchTransactionModal } from './components/modals/BatchTransactionModal';
import {
  FieldLabel,
  inputClassName,
  Modal,
  Panel,
  primaryBtnClassName,
  secondaryBtnClassName,
} from './components/ui/Primitives';
import { AccountsView } from './components/views/AccountsView';
import { AnalyticsReportsView } from './components/views/AnalyticsReportsView';
import { AssistantView } from './components/views/AssistantView';
import { BudgetsView } from './components/views/BudgetsView';
import { CalendarView } from './components/views/CalendarView';
import { DashboardView } from './components/views/DashboardView';
import { DebtsContactsView } from './components/views/DebtsContactsView';
import { ForecastingView } from './components/views/ForecastingView';
import { GoalsBillsView } from './components/views/GoalsBillsView';
import { HouseholdView } from './components/views/HouseholdView';
import { ImportsDocumentsView } from './components/views/ImportsDocumentsView';
import { ReconciliationView } from './components/views/ReconciliationView';
import { ReservationsView } from './components/views/ReservationsView';
import { SettingsView } from './components/views/SettingsView';
import { TransactionsView } from './components/views/TransactionsView';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import { useWorkspace } from './hooks/useWorkspace';
import { translateRole } from './i18n';
import { SUPPORTED_CURRENCIES } from './lib/currency';
import { isPassphraseConfigured, lockVaultSession } from './lib/encryption';
import {
  attachNativeAppListeners,
  initNativeChrome,
  isBiometricLockOptedInSync,
  registerAndroidBackHandler,
  syncLocalReminders,
  triggerHaptic,
  updateNativeStatusBar,
} from './lib/mobile';
import { isLikelyOfflineError } from './lib/offline-queue';
import { AppLanguage, NavSection, Transaction } from './types/finance';

const MoPlaScWorkspace: React.FC = () => {
  const {
    user,
    loading: authLoading,
    logout,
    needsSessionCurrency,
    confirmSessionCurrency,
  } = useAuth();
  const { resolvedTheme } = useTheme();
  const { language, dict, tr } = useLanguage();
  const {
    data,
    loading: workspaceLoading,
    error: workspaceError,
    vaultLocked,
    setVaultLocked,
    biometricLocked,
    setBiometricLocked,
    isOnline,
    offlineDrafts,
    syncingOffline,
    syncStatus,
    lastSyncedAt,
    deviceId,
    revokedNotice,
    clearRevokedNotice,
    revokeDevice,
    queueOfflineTransaction,
    discardOfflineDraft,
    clearWorkspaceOfflineQueue,
    syncOfflineDrafts,
    activeHouseholdId,
    setActiveHouseholdId,
    refresh,
    mutate,
  } = useWorkspace();

  const [section, setSection] = useState<NavSection>('dashboard');
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [txModalInitialType, setTxModalInitialType] = useState<'expense' | 'income' | 'transfer'>('expense');
  const [txModalInitialDate, setTxModalInitialDate] = useState<string | undefined>(undefined);
  const [txModalInitialAccountId, setTxModalInitialAccountId] = useState<number | undefined>(undefined);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchInitialDate, setBatchInitialDate] = useState<string | undefined>(undefined);
  const [txStatusFilter, setTxStatusFilter] = useState<'all' | 'cleared' | 'pending'>('all');
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [newWsModalOpen, setNewWsModalOpen] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [newWsCurrency, setNewWsCurrency] = useState('RWF');
  const [newWsTarget, setNewWsTarget] = useState('0');
  const [creatingWs, setCreatingWs] = useState(false);
  const [newWsError, setNewWsError] = useState<string | null>(null);

  const [addAccountSignal, setAddAccountSignal] = useState(0);
  const [addDebtSignal, setAddDebtSignal] = useState(0);
  const [recordRepaymentSignal, setRecordRepaymentSignal] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!actionSuccess) return;
    const timer = window.setTimeout(() => setActionSuccess(null), 3500);
    return () => window.clearTimeout(timer);
  }, [actionSuccess]);

  const navStateRef = useRef({
    section,
    txModalOpen,
    batchModalOpen,
    newWsModalOpen,
  });

  useEffect(() => {
    navStateRef.current = {
      section,
      txModalOpen,
      batchModalOpen,
      newWsModalOpen,
    };
  }, [section, txModalOpen, batchModalOpen, newWsModalOpen]);

  useEffect(() => {
    void initNativeChrome(resolvedTheme === 'dark');
    const detachNative = attachNativeAppListeners((targetSection) => {
      setSection(targetSection);
    });
    const detachBack = registerAndroidBackHandler(() => {
      const state = navStateRef.current;
      if (state.txModalOpen) {
        setTxModalOpen(false);
        setEditingTx(null);
        return true;
      }
      if (state.batchModalOpen) {
        setBatchModalOpen(false);
        return true;
      }
      if (state.newWsModalOpen) {
        setNewWsModalOpen(false);
        return true;
      }
      if (state.section !== 'dashboard') {
        setSection('dashboard');
        return true;
      }
      return false;
    });
    return () => {
      detachNative();
      detachBack();
    };
  }, []);

  useEffect(() => {
    void updateNativeStatusBar(resolvedTheme === 'dark');
  }, [resolvedTheme]);

  useEffect(() => {
    if (!data || vaultLocked || biometricLocked) return;
    const upcomingCommitments: Array<{
      id: number;
      title: string;
      body: string;
      dateIso: string;
      section: NavSection;
    }> = [];

    for (const bill of data.bills) {
      if (!bill.isActive || !bill.nextDueDate) continue;
      upcomingCommitments.push({
        id: bill.id,
        title: bill.title,
        body: `${bill.amount} ${data.profile.currency || data.household.baseCurrency}`,
        dateIso: bill.nextDueDate,
        section: 'calendar',
      });
    }

    for (const debt of data.debts) {
      if (debt.status === 'settled' || !debt.dueDate) continue;
      upcomingCommitments.push({
        id: 10000 + debt.id,
        title: debt.title,
        body: `${debt.remainingAmount} ${debt.currency}`,
        dateIso: debt.dueDate,
        section: 'debts',
      });
    }

    for (const rem of data.reminders) {
      if (rem.status !== 'active' || !rem.reminderDate) continue;
      upcomingCommitments.push({
        id: 20000 + rem.id,
        title: rem.title,
        body: rem.notes || dict.mobile.notificationsNativeDesc,
        dateIso: rem.reminderDate,
        section: 'calendar',
      });
    }

    void syncLocalReminders({
      enabled: data.profile.smartRemindersEnabled !== false,
      dailyCheckinEnabled: data.profile.dailyCheckinEnabled !== false,
      dailyReminderTime: data.profile.dailyReminderTime || '20:00',
      dailyTitle: dict.smartManual.dailyCheckinTitle,
      dailyBody: dict.smartManual.dailyCheckinQuestion,
      upcomingCommitments,
    });
  }, [data, vaultLocked, biometricLocked, dict]);

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 text-sm">
        {dict.common.loadingWorkspace}...
      </div>
    );
  }

  if (!user) {
    return (
      <>
        {revokedNotice && (
          <div
            role="alert"
            className="fixed top-4 left-1/2 -translate-x-1/2 z-50 max-w-md w-[calc(100%-2rem)] flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 text-xs font-medium text-amber-900 dark:text-amber-200 shadow-lg"
          >
            <span>{dict.sync.deviceRevokedNotice}</span>
            <button
              type="button"
              onClick={clearRevokedNotice}
              aria-label={dict.common.dismiss}
              className="p-1 rounded hover:bg-amber-100 dark:hover:bg-amber-900 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        <SignInView />
      </>
    );
  }

  if (vaultLocked || biometricLocked) {
    return (
      <VaultLockView
        requirePassphrase={vaultLocked}
        onUnlocked={() => {
          setVaultLocked(false);
          setBiometricLocked(false);
          refresh();
        }}
      />
    );
  }

  if (workspaceLoading && !data) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 p-6 sm:p-10">
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="space-y-1">
            <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
              {dict.common.loadingWorkspace}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {dict.common.loadingSubtitle}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-28 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse"
              />
            ))}
          </div>
          <div className="h-72 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 dark:bg-slate-950">
        <Panel className="max-w-md w-full p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {dict.common.connectionError}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {workspaceError || dict.errors.generic}
          </p>
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => refresh()} className={primaryBtnClassName}>
              {dict.common.retry}
            </button>
            <button
              type="button"
              onClick={logout}
              className="text-sm text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
            >
              {dict.shell.signOut}
            </button>
          </div>
        </Panel>
      </div>
    );
  }

  if (needsSessionCurrency) {
    return (
      <SessionCurrencyView
        defaultCurrency={data.profile.currency || data.household.baseCurrency || 'RWF'}
        onConfirm={async (chosenCurrency) => {
          await mutate('/api/profile', 'PATCH', {
            currency: chosenCurrency,
            language,
          });
          confirmSessionCurrency(chosenCurrency);
        }}
      />
    );
  }

  const runAction = async (fn: () => Promise<unknown>, successMessage?: string) => {
    setActionError(null);
    try {
      await fn();
      if (successMessage) {
        setActionSuccess(successMessage);
      }
    } catch (err: unknown) {
      setActionError(
        err instanceof Error ? err.message : dict.errors.generic
      );
      throw err;
    }
  };

  const openNewTxModal = (
    type: 'expense' | 'income' | 'transfer' = 'expense',
    options?: { date?: string; accountId?: number }
  ) => {
    setEditingTx(null);
    setTxModalInitialType(type);
    setTxModalInitialDate(options?.date);
    setTxModalInitialAccountId(options?.accountId);
    setTxModalOpen(true);
  };

  const openEditTxModal = (tx: Transaction) => {
    setEditingTx(tx);
    setTxModalInitialType(tx.type);
    setTxModalInitialDate(undefined);
    setTxModalInitialAccountId(undefined);
    setTxModalOpen(true);
  };

  const openBatchModal = (date?: string) => {
    setBatchInitialDate(date);
    setBatchModalOpen(true);
  };

  const permissions = data.policies[data.role]?.permissions ?? [];
  const can = (perm: string) => permissions.includes(perm as never);
  const roleLabel = translateRole(data.role, dict).label;

  const handlePersistLanguage = async (nextLang: AppLanguage) => {
    await runAction(() => mutate('/api/profile', 'PATCH', { language: nextLang }));
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWsName.trim()) return;
    setCreatingWs(true);
    setNewWsError(null);
    try {
      const created = await mutate<{ id: number }>('/api/workspaces', 'POST', {
        name: newWsName,
        baseCurrency: newWsCurrency,
        monthlyIncomeTarget: Number(newWsTarget) || 0,
      });
      setActiveHouseholdId(created.id);
      await refresh(created.id);
      setNewWsModalOpen(false);
      setNewWsName('');
    } catch (err: unknown) {
      setNewWsError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setCreatingWs(false);
    }
  };

  return (
    <AppShell
      activeSection={section}
      onSelectSection={(next) => {
        if (next === 'transactions') setTxStatusFilter('all');
        setSection(next);
      }}
      profile={data.profile}
      householdId={data.household.id}
      householdName={data.household.name}
      workspaces={data.workspaces}
      pendingInviteCount={data.pendingInvitations.length}
      notifications={data.notifications}
      onMarkNotificationRead={async (id, isRead) => {
        await runAction(() => mutate(`/api/notifications/${id}`, 'PATCH', { isRead }));
      }}
      onDismissNotification={async (id) => {
        await runAction(() =>
          mutate(`/api/notifications/${id}`, 'PATCH', { dismissed: true, isRead: true })
        );
      }}
      onMarkAllNotificationsRead={async () => {
        await runAction(() => mutate('/api/notifications/read-all', 'POST'));
      }}
      onSwitchWorkspace={(id) => {
        setActiveHouseholdId(id);
        refresh(id);
      }}
      onOpenNewWorkspace={() => {
        setNewWsError(null);
        setNewWsModalOpen(true);
      }}
      roleLabel={roleLabel}
      canCreateTx={can('transactions:create')}
      canManageDebts={can('debts:manage')}
      onQuickAddTransaction={(type = 'expense') => openNewTxModal(type)}
      onQuickBatchEntry={() => openBatchModal(new Date().toISOString().slice(0, 10))}
      onQuickAddDebt={() => {
        setSection('debts');
        setAddDebtSignal((s) => s + 1);
      }}
      onQuickRecordRepayment={() => {
        setSection('debts');
        setRecordRepaymentSignal((s) => s + 1);
      }}
      isPassphraseProtected={isPassphraseConfigured(user.uid)}
      isLockEnabled={isPassphraseConfigured(user.uid) || isBiometricLockOptedInSync(user.uid)}
      onLockVault={() => {
        if (isPassphraseConfigured(user.uid)) {
          lockVaultSession(user.uid);
          setVaultLocked(true);
        }
        if (isBiometricLockOptedInSync(user.uid)) {
          setBiometricLocked(true);
        }
      }}
      onSignOut={logout}
      onChangeLanguage={handlePersistLanguage}
      isOnline={isOnline}
      offlineDrafts={offlineDrafts}
      syncingOffline={syncingOffline}
      onSyncOfflineDrafts={async () => {
        const res = await syncOfflineDrafts();
        if (res.syncedCount > 0) {
          setActionError(null);
          setActionSuccess(
            tr(dict.mobile.offlineSyncSuccessToast, { count: res.syncedCount })
          );
          void triggerHaptic('success');
        } else if (res.failedCount > 0) {
          setActionError(
            tr(dict.mobile.offlineSyncFailToast, { count: res.failedCount })
          );
        }
      }}
      onDiscardOfflineDraft={discardOfflineDraft}
      syncStatus={syncStatus}
      lastSyncedAt={lastSyncedAt}
    >
      {(actionError || workspaceError) && (
        <div className="mb-5 flex items-center justify-between gap-3 px-4 py-3 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-300 print:hidden">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{actionError || workspaceError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label={dict.common.dismiss}
            className="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-900/40 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {section === 'dashboard' && (
        <DashboardView
          data={data}
          canCreateAccount={can('accounts:create')}
          canCreateTx={can('transactions:create')}
          canManageDebts={can('debts:manage')}
          onNavigate={(next) => {
            if (next === 'transactions') setTxStatusFilter('all');
            setSection(next);
          }}
          onReviewPending={() => {
            setTxStatusFilter('pending');
            setSection('transactions');
          }}
          onOpenAddAccount={() => {
            setSection('accounts');
            setAddAccountSignal((s) => s + 1);
          }}
          onOpenAddTransaction={(type = 'expense') => openNewTxModal(type)}
          onEditTransaction={(tx) => openEditTxModal(tx)}
          onOpenBatchAdd={(date) => openBatchModal(date)}
          onQuickAddDebt={() => {
            setSection('debts');
            setAddDebtSignal((s) => s + 1);
          }}
          onQuickRecordRepayment={() => {
            setSection('debts');
            setRecordRepaymentSignal((s) => s + 1);
          }}
          onDailyCheckin={async (status) => {
            const todayIso = new Date().toISOString().slice(0, 10);
            await runAction(
              () =>
                mutate('/api/checkins/daily', 'POST', {
                  checkinDate: todayIso,
                  status,
                  activityCount: 0,
                }),
              status === 'no_activity'
                ? dict.smartManual.dailyNoActivityToast
                : dict.smartManual.dailySnoozedToast
            );
          }}
          onToggleBillPaid={async (id, monthKey) => {
            await runAction(() =>
              mutate(`/api/bills/${id}/toggle-paid`, 'POST', { monthKey })
            );
          }}
        />
      )}

      {section === 'forecasting' && <ForecastingView data={data} />}

      {section === 'transactions' && (
        <TransactionsView
          data={data}
          canCreate={can('transactions:create')}
          canManageAny={can('transactions:manage_any')}
          currentUid={user.uid}
          initialStatusFilter={txStatusFilter}
          onOpenAdd={() => openNewTxModal('expense')}
          onOpenBatchAdd={() => openBatchModal()}
          onOpenWeeklyReview={() => setSection('reconciliation')}
          onEdit={(tx) => openEditTxModal(tx)}
          onClearTransaction={async (txId) => {
            await runAction(
              () => mutate(`/api/transactions/${txId}/clear`, 'POST'),
              dict.toast.txCleared
            );
          }}
          onDelete={async (txId) => {
            await runAction(
              () => mutate(`/api/transactions/${txId}`, 'DELETE'),
              dict.toast.txDeleted
            );
          }}
        />
      )}

      {section === 'reconciliation' && (
        <ReconciliationView
          data={data}
          canCreateTx={can('transactions:create')}
          onOpenQuickAdd={(accountId, date) =>
            openNewTxModal('expense', { accountId, date })
          }
          onOpenBatchAdd={(date) => openBatchModal(date)}
          onEditTransaction={(tx) => openEditTxModal(tx)}
          onVerifyAccount={async (payload) => {
            await runAction(
              () => mutate('/api/reconciliation/verify-account', 'POST', payload),
              dict.toast.accountSaved
            );
          }}
          onCompleteReview={async (payload) => {
            await runAction(
              () => mutate('/api/reconciliation/complete', 'POST', payload),
              payload.status === 'completed'
                ? dict.smartManual.weeklyCompletedToast
                : dict.smartManual.weeklySkippedToast
            );
          }}
        />
      )}

      {section === 'accounts' && (
        <AccountsView
          data={data}
          canCreate={can('accounts:create')}
          canManageShared={can('accounts:manage_shared')}
          openAddSignal={addAccountSignal}
          onOpenReconciliation={() => setSection('reconciliation')}
          onCreateAccount={async (payload) => {
            await runAction(
              () => mutate('/api/accounts', 'POST', payload),
              dict.toast.accountSaved
            );
          }}
          onUpdateAccount={async (id, payload) => {
            await runAction(
              () => mutate(`/api/accounts/${id}`, 'PATCH', payload),
              dict.toast.accountSaved
            );
          }}
          onDeleteAccount={async (id) => {
            await runAction(
              () => mutate(`/api/accounts/${id}`, 'DELETE'),
              dict.toast.accountDeleted
            );
          }}
        />
      )}

      {section === 'reservations' && (
        <ReservationsView
          data={data}
          canManage={can('reservations:manage')}
          onCreateReservation={async (payload) => {
            await runAction(
              () => mutate('/api/reservations', 'POST', payload),
              dict.toast.reservationSaved
            );
          }}
          onUpdateReservation={async (id, payload) => {
            await runAction(
              () => mutate(`/api/reservations/${id}`, 'PATCH', payload),
              dict.toast.reservationSaved
            );
          }}
          onDeleteReservation={async (id) => {
            await runAction(
              () => mutate(`/api/reservations/${id}`, 'DELETE'),
              dict.toast.reservationDeleted
            );
          }}
        />
      )}

      {section === 'debts' && (
        <DebtsContactsView
          data={data}
          activeHouseholdId={activeHouseholdId}
          canManageContacts={can('contacts:manage')}
          canManageDebts={can('debts:manage')}
          canUseAssistant={can('assistant:use')}
          canManageDocs={can('documents:manage')}
          onCreateContact={async (payload) => {
            await runAction(
              () => mutate('/api/contacts', 'POST', payload),
              dict.toast.contactSaved
            );
          }}
          onUpdateContact={async (id, payload) => {
            await runAction(
              () => mutate(`/api/contacts/${id}`, 'PATCH', payload),
              dict.toast.contactSaved
            );
          }}
          onDeleteContact={async (id) => {
            await runAction(
              () => mutate(`/api/contacts/${id}`, 'DELETE'),
              dict.toast.contactDeleted
            );
          }}
          onCreateDebt={async (payload) => {
            await runAction(
              () => mutate('/api/debts', 'POST', payload),
              dict.toast.debtSaved
            );
          }}
          onUpdateDebt={async (id, payload) => {
            await runAction(
              () => mutate(`/api/debts/${id}`, 'PATCH', payload),
              dict.toast.debtUpdated
            );
          }}
          onDeleteDebt={async (id) => {
            await runAction(
              () => mutate(`/api/debts/${id}`, 'DELETE'),
              dict.toast.debtDeleted
            );
          }}
          onRecordPayment={async (debtId, payload) => {
            await runAction(
              () => mutate(`/api/debts/${debtId}/payments`, 'POST', payload),
              dict.toast.paymentRecorded
            );
          }}
          onDeletePayment={async (debtId, paymentId) => {
            await runAction(
              () => mutate(`/api/debts/${debtId}/payments/${paymentId}`, 'DELETE'),
              dict.toast.paymentDeleted
            );
          }}
          onGenerateRepaymentDraft={async (debtId, payload) => {
            await runAction(() =>
              mutate(`/api/debts/${debtId}/repayment-drafts`, 'POST', {
                ...payload,
                language,
              })
            );
          }}
          onUpdateDraftContent={async (draftId, payload) => {
            await runAction(() => mutate(`/api/repayment-drafts/${draftId}`, 'PATCH', payload));
          }}
          onApproveDraft={async (draftId) => {
            await runAction(() => mutate(`/api/repayment-drafts/${draftId}/approve`, 'POST'));
          }}
          onMarkDraftShared={async (draftId) => {
            await runAction(() => mutate(`/api/repayment-drafts/${draftId}/mark-shared`, 'POST'));
          }}
          onDismissDraft={async (draftId) => {
            await runAction(() => mutate(`/api/repayment-drafts/${draftId}/dismiss`, 'POST'));
          }}
          onCreateReservation={async (payload) => {
            await runAction(
              () => mutate('/api/reservations', 'POST', payload),
              dict.toast.reservationSaved
            );
          }}
          onUploadAttachment={async (payload) => {
            await runAction(() => mutate('/api/documents', 'POST', payload));
          }}
          onDeleteAttachment={async (docId) => {
            await runAction(
              () => mutate(`/api/documents/${docId}`, 'DELETE'),
              dict.toast.documentDeleted
            );
          }}
          openAddDebtSignal={addDebtSignal}
          openRecordRepaymentSignal={recordRepaymentSignal}
          onConsumeQuickSignals={() => {
            setAddDebtSignal(0);
            setRecordRepaymentSignal(0);
          }}
        />
      )}

      {section === 'calendar' && (
        <CalendarView
          data={data}
          canManageBills={can('bills:manage')}
          canManageCalendar={can('calendar:manage')}
          onNavigate={setSection}
          onCreateBill={async (payload) => {
            await runAction(
              () => mutate('/api/bills', 'POST', payload),
              dict.toast.billSaved
            );
          }}
          onUpdateBill={async (id, payload) => {
            await runAction(
              () => mutate(`/api/bills/${id}`, 'PATCH', payload),
              dict.toast.billSaved
            );
          }}
          onToggleBillPaid={async (id, monthKey) => {
            await runAction(() =>
              mutate(`/api/bills/${id}/toggle-paid`, 'POST', { monthKey })
            );
          }}
          onDeleteBill={async (id) => {
            await runAction(
              () => mutate(`/api/bills/${id}`, 'DELETE'),
              dict.toast.billDeleted
            );
          }}
          onCreateReminder={async (payload) => {
            await runAction(
              () => mutate('/api/reminders', 'POST', payload),
              dict.toast.reminderSaved
            );
          }}
          onUpdateReminder={async (id, payload) => {
            await runAction(
              () => mutate(`/api/reminders/${id}`, 'PATCH', payload),
              dict.toast.reminderSaved
            );
          }}
          onDeleteReminder={async (id) => {
            await runAction(
              () => mutate(`/api/reminders/${id}`, 'DELETE'),
              dict.toast.reminderDeleted
            );
          }}
          onMarkNotificationRead={async (id, isRead) => {
            await runAction(() => mutate(`/api/notifications/${id}`, 'PATCH', { isRead }));
          }}
          onDismissNotification={async (id) => {
            await runAction(() =>
              mutate(`/api/notifications/${id}`, 'PATCH', { dismissed: true, isRead: true })
            );
          }}
          onMarkAllNotificationsRead={async () => {
            await runAction(() => mutate('/api/notifications/read-all', 'POST'));
          }}
        />
      )}

      {section === 'budgets' && (
        <BudgetsView
          data={data}
          canManage={can('budgets:manage')}
          onCreateCategory={async (payload) => {
            await runAction(
              () => mutate('/api/categories', 'POST', payload),
              dict.toast.categorySaved
            );
          }}
          onUpdateCategory={async (id, payload) => {
            await runAction(
              () => mutate(`/api/categories/${id}`, 'PATCH', payload),
              dict.toast.categorySaved
            );
          }}
          onDeleteCategory={async (id) => {
            await runAction(
              () => mutate(`/api/categories/${id}`, 'DELETE'),
              dict.toast.categoryDeleted
            );
          }}
        />
      )}

      {section === 'goals' && (
        <GoalsBillsView
          data={data}
          canManageGoals={can('goals:manage')}
          canManageBills={can('bills:manage')}
          onCreateGoal={async (payload) => {
            await runAction(
              () => mutate('/api/goals', 'POST', payload),
              dict.toast.goalSaved
            );
          }}
          onContributeGoal={async (id, amount) => {
            await runAction(
              () => mutate(`/api/goals/${id}/contribute`, 'POST', { amount }),
              dict.toast.goalSaved
            );
          }}
          onDeleteGoal={async (id) => {
            await runAction(
              () => mutate(`/api/goals/${id}`, 'DELETE'),
              dict.toast.goalDeleted
            );
          }}
          onCreateBill={async (payload) => {
            await runAction(
              () => mutate('/api/bills', 'POST', payload),
              dict.toast.billSaved
            );
          }}
          onToggleBillPaid={async (id, monthKey) => {
            await runAction(() =>
              mutate(`/api/bills/${id}/toggle-paid`, 'POST', { monthKey })
            );
          }}
          onDeleteBill={async (id) => {
            await runAction(
              () => mutate(`/api/bills/${id}`, 'DELETE'),
              dict.toast.billDeleted
            );
          }}
        />
      )}

      {section === 'imports' && (
        <ImportsDocumentsView
          data={data}
          activeHouseholdId={activeHouseholdId}
          canImport={can('imports:execute')}
          canManageDocs={can('documents:manage')}
          onCommitImport={async (payload) => {
            await runAction(
              () => mutate('/api/imports/commit', 'POST', payload),
              dict.toast.txSaved
            );
          }}
          onUploadDocument={async (payload) => {
            await runAction(() => mutate('/api/documents', 'POST', payload));
          }}
          onDeleteDocument={async (docId) => {
            await runAction(
              () => mutate(`/api/documents/${docId}`, 'DELETE'),
              dict.toast.documentDeleted
            );
          }}
        />
      )}

      {section === 'analytics' && <AnalyticsReportsView data={data} />}

      {section === 'assistant' && (
        <AssistantView
          data={data}
          canUseAssistant={can('assistant:use')}
          onSendMessage={async (message, replyLanguage) => {
            setActionError(null);
            await mutate('/api/assistant/chat', 'POST', {
              message,
              language: replyLanguage,
              currency: data.profile.currency || data.household.baseCurrency || 'RWF',
            });
          }}
          onConfirmDraft={async (draftId) => {
            await runAction(() =>
              mutate(`/api/assistant/drafts/${draftId}/confirm`, 'POST')
            );
          }}
          onDismissDraft={async (draftId) => {
            await runAction(() =>
              mutate(`/api/assistant/drafts/${draftId}/dismiss`, 'POST')
            );
          }}
          onClearHistory={async () => {
            await runAction(() => mutate('/api/assistant/history', 'DELETE'));
          }}
        />
      )}

      {section === 'household' && (
        <HouseholdView
          data={data}
          onUpdateHousehold={async (payload) => {
            await runAction(() => mutate('/api/household', 'PATCH', payload));
          }}
          onOpenNewWorkspace={() => setNewWsModalOpen(true)}
          onRespondInvitation={async (memberId, accept) => {
            await runAction(() =>
              mutate(`/api/invitations/${memberId}/respond`, 'POST', { accept })
            );
          }}
          onAddMember={async (payload) => {
            await runAction(() =>
              mutate('/api/household/members', 'POST', payload)
            );
          }}
          onUpdateMember={async (id, payload) => {
            await runAction(
              () => mutate(`/api/household/members/${id}`, 'PATCH', payload),
              dict.toast.memberUpdated
            );
          }}
          onDeleteMember={async (id) => {
            await runAction(
              () => mutate(`/api/household/members/${id}`, 'DELETE'),
              dict.toast.memberRemoved
            );
          }}
          onRecordContribution={async (payload) => {
            await runAction(() => mutate('/api/contributions', 'POST', payload));
          }}
        />
      )}

      {section === 'settings' && (
        <SettingsView
          data={data}
          onUpdateProfile={async (payload) => {
            await runAction(async () => {
              await mutate('/api/profile', 'PATCH', payload);
              if (payload.currency) {
                confirmSessionCurrency(payload.currency);
              }
            });
          }}
          onChangeLanguage={handlePersistLanguage}
          onRestoreBackup={async (backupData) => {
            const restored = await mutate<{ id: number }>(
              '/api/workspaces/restore-backup',
              'POST',
              backupData
            );
            setActiveHouseholdId(restored.id);
            await refresh(restored.id);
          }}
          onLockVault={() => {
            if (isPassphraseConfigured(user.uid)) {
              setVaultLocked(true);
            }
            if (isBiometricLockOptedInSync(user.uid)) {
              setBiometricLocked(true);
            }
          }}
          onClearOfflineQueue={clearWorkspaceOfflineQueue}
          currentDeviceId={deviceId}
          onRevokeDevice={async (targetDeviceId) => {
            await runAction(
              () => revokeDevice(targetDeviceId),
              dict.sync.deviceRevokedToast
            );
          }}
        />
      )}

      <AddTransactionModal
        open={txModalOpen}
        onClose={() => {
          setTxModalOpen(false);
          setEditingTx(null);
          setTxModalInitialDate(undefined);
          setTxModalInitialAccountId(undefined);
        }}
        accounts={data.accounts}
        categories={data.categories}
        templates={data.transactionTemplates}
        initialType={txModalInitialType}
        initialDate={txModalInitialDate}
        initialAccountId={txModalInitialAccountId}
        initialTransaction={editingTx}
        allTransactions={data.transactions}
        onVersionConflict={() => refresh(undefined, true)}
        onSubmit={async (payload, editingId) => {
          if (editingId) {
            await runAction(
              () => mutate(`/api/transactions/${editingId}`, 'PATCH', payload),
              dict.toast.txUpdated
            );
            void triggerHaptic('success');
          } else {
            if (!isOnline) {
              await queueOfflineTransaction(payload);
              setActionError(null);
              setActionSuccess(dict.mobile.savedOfflineToast);
              void triggerHaptic('success');
              return;
            }
            try {
              await runAction(
                () => mutate('/api/transactions', 'POST', payload),
                dict.toast.txSaved
              );
              void triggerHaptic('success');
            } catch (err: unknown) {
              if (isLikelyOfflineError(err)) {
                await queueOfflineTransaction(payload);
                setActionError(null);
                setActionSuccess(dict.mobile.savedOfflineToast);
                void triggerHaptic('success');
                return;
              }
              throw err;
            }
          }
        }}
        onSaveTemplate={async (payload) => {
          await runAction(
            () => mutate('/api/templates', 'POST', payload),
            dict.smartManual.templateSavedBadge
          );
        }}
        onUseTemplate={async (templateId) => {
          await mutate(`/api/templates/${templateId}/use`, 'POST');
        }}
        onDeleteTemplate={async (templateId) => {
          await runAction(() => mutate(`/api/templates/${templateId}`, 'DELETE'));
        }}
      />

      <BatchTransactionModal
        open={batchModalOpen}
        onClose={() => {
          setBatchModalOpen(false);
          setBatchInitialDate(undefined);
        }}
        accounts={data.accounts}
        categories={data.categories}
        templates={data.transactionTemplates}
        allTransactions={data.transactions}
        displayCurrency={data.profile.currency || data.household.baseCurrency || 'RWF'}
        initialDate={batchInitialDate}
        markDailyCheckinDate={batchInitialDate}
        onSubmitBatch={async (payload) => {
          const queueBatchRows = async () => {
            for (const row of payload.rows) {
              await queueOfflineTransaction({
                accountId: row.accountId,
                categoryId: row.categoryId,
                type: row.type,
                amount: row.amount,
                merchant: row.merchant,
                date: row.date,
                status: row.status,
                scope: row.scope,
                isRecurring: false,
                notes: '',
                deductFromSummaryId: row.deductFromSummaryId ?? null,
              });
            }
            setActionError(null);
            setActionSuccess(dict.mobile.savedOfflineToast);
            void triggerHaptic('success');
          };

          if (!isOnline) {
            await queueBatchRows();
            return;
          }
          try {
            await runAction(
              () => mutate('/api/transactions/batch', 'POST', payload),
              tr(dict.smartManual.batchSavedToast, { count: payload.rows.length })
            );
            void triggerHaptic('success');
          } catch (err: unknown) {
            if (isLikelyOfflineError(err)) {
              await queueBatchRows();
              return;
            }
            throw err;
          }
        }}
      />

      <Modal
        open={newWsModalOpen}
        onClose={() => {
          setNewWsError(null);
          setNewWsModalOpen(false);
        }}
        title={dict.shell.createWorkspace}
        subtitle={dict.shell.newWorkspaceHint}
      >
        <form onSubmit={handleCreateWorkspace} className="space-y-4">
          <div>
            <FieldLabel htmlFor="nws-name">{dict.household.workspaceName}</FieldLabel>
            <input
              id="nws-name"
              required
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
              placeholder={dict.shell.newWorkspacePlaceholder}
              className={inputClassName}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="nws-curr">{dict.household.baseCurrency}</FieldLabel>
              <select
                id="nws-curr"
                value={newWsCurrency}
                onChange={(e) => setNewWsCurrency(e.target.value)}
                className={inputClassName}
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="nws-target">{dict.household.monthlyIncomeTarget}</FieldLabel>
              <input
                id="nws-target"
                type="number"
                min="0"
                step={newWsCurrency === 'RWF' || newWsCurrency === 'JPY' ? '1000' : '50'}
                value={newWsTarget}
                onChange={(e) => setNewWsTarget(e.target.value)}
                className={`${inputClassName} font-mono-num`}
              />
            </div>
          </div>
          {newWsError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
            >
              {newWsError}
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setNewWsError(null);
                setNewWsModalOpen(false);
              }}
              className={secondaryBtnClassName}
            >
              {dict.common.cancel}
            </button>
            <button type="submit" disabled={creatingWs} className={primaryBtnClassName}>
              {creatingWs ? dict.common.saving : dict.shell.createWorkspace}
            </button>
          </div>
        </form>
      </Modal>

      {actionSuccess && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-4 right-4 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 text-xs font-medium text-emerald-800 dark:text-emerald-300 shadow-lg print:hidden"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>{actionSuccess}</span>
          <button
            type="button"
            onClick={() => setActionSuccess(null)}
            aria-label={dict.common.dismiss}
            className="p-0.5 rounded hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </AppShell>
  );
};

export default function App() {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <AuthProvider>
          <MoPlaScWorkspace />
        </AuthProvider>
      </LanguageProvider>
    </ThemeProvider>
  );
}

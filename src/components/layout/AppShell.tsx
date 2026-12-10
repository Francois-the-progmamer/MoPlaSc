import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Bell,
  BookUser,
  Check,
  ChevronDown,
  Home,
  Layers,
  LayoutGrid,
  Lock,
  LogOut,
  Menu,
  Moon,
  Plus,
  RefreshCw,
  Sun,
  Target,
  Trash2,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import { localizeNotification, translateRole } from '../../i18n';
import { formatCurrency } from '../../lib/formatters';
import type { OfflineTransactionDraft } from '../../lib/offline-queue';
import type { SyncConnectionStatus } from '../../lib/sync-client';
import {
  AppLanguage,
  AppNotification,
  NavSection,
  UserProfile,
  WorkspaceSummary,
} from '../../types/finance';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';
import { Modal, primaryBtnClassName, secondaryBtnClassName } from '../ui/Primitives';

type MainGroupId = 'home' | 'money' | 'plan' | 'debts' | 'more';

interface MainGroupConfig {
  id: MainGroupId;
  defaultSection: NavSection;
  sections: NavSection[];
  icon: React.ComponentType<{ className?: string }>;
}

const MAIN_GROUPS: MainGroupConfig[] = [
  {
    id: 'home',
    defaultSection: 'dashboard',
    sections: ['dashboard'],
    icon: Home,
  },
  {
    id: 'money',
    defaultSection: 'transactions',
    sections: ['transactions', 'accounts', 'reconciliation'],
    icon: Wallet,
  },
  {
    id: 'plan',
    defaultSection: 'budgets',
    sections: ['budgets', 'goals', 'reservations', 'calendar', 'forecasting'],
    icon: Target,
  },
  {
    id: 'debts',
    defaultSection: 'debts',
    sections: ['debts'],
    icon: BookUser,
  },
  {
    id: 'more',
    defaultSection: 'analytics',
    sections: ['analytics', 'imports', 'assistant', 'household', 'settings'],
    icon: LayoutGrid,
  },
];

function getGroupForSection(section: NavSection): MainGroupConfig {
  return MAIN_GROUPS.find((g) => g.sections.includes(section)) ?? MAIN_GROUPS[0];
}

interface AppShellProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  profile: UserProfile;
  householdId: number;
  householdName: string;
  workspaces: WorkspaceSummary[];
  pendingInviteCount: number;
  notifications: AppNotification[];
  onMarkNotificationRead: (id: number, isRead: boolean) => Promise<void>;
  onDismissNotification: (id: number) => Promise<void>;
  onMarkAllNotificationsRead: () => Promise<void>;
  onSwitchWorkspace: (householdId: number) => void;
  onOpenNewWorkspace: () => void;
  roleLabel: string;
  canCreateTx: boolean;
  canManageDebts?: boolean;
  onQuickAddTransaction: (type?: 'expense' | 'income' | 'transfer') => void;
  onQuickBatchEntry?: () => void;
  onQuickAddDebt?: () => void;
  onQuickRecordRepayment?: () => void;
  isPassphraseProtected: boolean;
  isLockEnabled?: boolean;
  onLockVault: () => void;
  onSignOut: () => void;
  onChangeLanguage?: (lang: AppLanguage) => Promise<void> | void;
  isOnline?: boolean;
  offlineDrafts?: OfflineTransactionDraft[];
  syncingOffline?: boolean;
  onSyncOfflineDrafts?: () => Promise<unknown>;
  onDiscardOfflineDraft?: (clientRequestId: string) => Promise<void>;
  syncStatus?: SyncConnectionStatus;
  lastSyncedAt?: string | null;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeSection,
  onSelectSection,
  profile,
  householdId,
  householdName,
  workspaces,
  pendingInviteCount,
  notifications,
  onMarkNotificationRead,
  onDismissNotification,
  onMarkAllNotificationsRead,
  onSwitchWorkspace,
  onOpenNewWorkspace,
  roleLabel,
  canCreateTx,
  canManageDebts = true,
  onQuickAddTransaction,
  onQuickBatchEntry,
  onQuickAddDebt,
  onQuickRecordRepayment,
  isPassphraseProtected,
  isLockEnabled = false,
  onLockVault,
  onSignOut,
  onChangeLanguage,
  isOnline = true,
  offlineDrafts = [],
  syncingOffline = false,
  onSyncOfflineDrafts,
  onDiscardOfflineDraft,
  syncStatus = 'live',
  lastSyncedAt = null,
  children,
}) => {
  const { resolvedTheme, toggleTheme } = useTheme();
  const { dict, tr, formatLocale } = useLanguage();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [draftsModalOpen, setDraftsModalOpen] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);
  const quickAddRef = useRef<HTMLDivElement>(null);

  const locale = formatLocale(profile.locale);
  const currency = profile.currency || 'RWF';
  const activeGroup = getGroupForSection(activeSection);

  const visibleNotifications = notifications.filter((n) => !n.dismissed);
  const unreadCount = visibleNotifications.filter((n) => !n.isRead).length;

  useEffect(() => {
    if (!bellOpen && !quickAddOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (bellOpen && bellRef.current && !bellRef.current.contains(e.target as Node)) {
        setBellOpen(false);
      }
      if (
        quickAddOpen &&
        quickAddRef.current &&
        !quickAddRef.current.contains(e.target as Node)
      ) {
        setQuickAddOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setBellOpen(false);
        setQuickAddOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [bellOpen, quickAddOpen]);

  const currentTitle = dict.nav[activeSection] ?? dict.nav.dashboard;
  const currentSubtitle =
    dict.nav.subtitle[activeSection] ?? dict.nav.subtitle.dashboard;

  const initials = profile.displayName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

  const handleNavClick = (section: NavSection) => {
    onSelectSection(section);
    setMobileOpen(false);
  };

  const getSubTabLabel = (section: NavSection): string => {
    if (section in dict.simplicity.subNav) {
      return dict.simplicity.subNav[section as keyof typeof dict.simplicity.subNav];
    }
    return dict.nav[section] ?? section;
  };

  const sidebarContent = (
    <div className="flex flex-col h-full safe-pt safe-pb">
      <div className="px-4 py-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => handleNavClick('dashboard')}
            className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer hover:opacity-85 transition-opacity"
          >
            {!logoError ? (
              <img
                src="/assets/aistudio/APP_ICON_7ee20eca.png"
                alt={dict.common.appName}
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="w-8 h-8 rounded-lg object-cover shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-lg bg-[#0F2942] dark:bg-emerald-600 text-white font-bold flex items-center justify-center text-xs shrink-0">
                M
              </div>
            )}
            <span className="text-lg font-bold tracking-tight font-display text-[#0F2942] dark:text-white whitespace-nowrap">
              {dict.common.appName}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label={dict.shell.closeNavAria}
            className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            aria-label={dict.shell.activeWorkspaceAria}
            value={householdId}
            onChange={(e) => onSwitchWorkspace(Number(e.target.value))}
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 truncate"
          >
            {workspaces.map((ws) => (
              <option key={ws.householdId} value={ws.householdId}>
                {ws.name} ({translateRole(ws.role, dict).label})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onOpenNewWorkspace}
            title={dict.shell.createWorkspaceAria}
            aria-label={dict.shell.createWorkspaceAria}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 font-mono-num">
          {tr(dict.shell.sessionCurrencyLabel, { currency })}
        </div>
      </div>

      {/* 5 Clean Main Sections */}
      <nav
        className="flex-1 px-3 py-4 space-y-1.5 overflow-y-auto"
        aria-label={dict.shell.primaryNavAria}
      >
        {MAIN_GROUPS.map((group) => {
          const Icon = group.icon;
          const isActive = activeGroup.id === group.id;
          const groupBadge =
            group.id === 'more' && pendingInviteCount > 0
              ? pendingInviteCount
              : group.id === 'plan' && unreadCount > 0
                ? unreadCount
                : 0;

          return (
            <button
              key={group.id}
              type="button"
              onClick={() => handleNavClick(group.defaultSection)}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 min-h-[44px] text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'bg-[#0F2942] text-white dark:bg-emerald-600/20 dark:text-emerald-300'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/70'
              }`}
            >
              <span className="flex items-center gap-3">
                <Icon className="w-4 h-4 shrink-0" />
                <span>{dict.simplicity.mainNav[group.id]}</span>
              </span>
              {groupBadge > 0 && (
                <span
                  className={`text-xs font-semibold tabular-nums ${
                    isActive
                      ? 'text-white/90 dark:text-emerald-300'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {groupBadge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
        <LanguageSwitcher onSelectLanguage={onChangeLanguage} compact fullWidth />

        <button
          type="button"
          onClick={() => handleNavClick('settings')}
          className="w-full flex items-center gap-3 p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors text-left cursor-pointer"
        >
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-semibold text-white shrink-0"
            style={{ backgroundColor: profile.avatarColor || '#0F766E' }}
          >
            {initials || 'MP'}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
              {profile.displayName}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {roleLabel}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={onSignOut}
          className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-rose-700 dark:hover:text-rose-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 rounded-lg transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5 shrink-0" />
          <span>{dict.shell.signOut}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <aside className="hidden lg:block w-64 shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 sticky top-0 h-screen print:hidden">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex print:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-white dark:bg-slate-900 h-full border-r border-slate-200 dark:border-slate-800 z-10">
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 min-h-14 safe-pt px-4 sm:px-8 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label={dict.shell.openNavAria}
              className="lg:hidden min-h-[40px] min-w-[40px] -ml-2 flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              {activeSection !== 'dashboard' && (
                <>
                  <button
                    type="button"
                    onClick={() => onSelectSection('dashboard')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#0F2942] dark:hover:text-emerald-400 px-2 py-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{dict.simplicity.mainNav.home}</span>
                  </button>
                  <span className="text-slate-300 dark:text-slate-700">/</span>
                </>
              )}
              <span className="hidden md:inline text-slate-400 dark:text-slate-500 truncate max-w-[160px]">
                {householdName}
              </span>
              <span className="hidden md:inline text-slate-300 dark:text-slate-700">
                /
              </span>
              <h1 className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activeGroup.id === 'home'
                  ? dict.simplicity.mainNav.home
                  : currentTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(() => {
              const effectiveStatus: SyncConnectionStatus = !isOnline ? 'offline' : syncStatus;
              const statusLabel =
                effectiveStatus === 'live'
                  ? dict.sync.live
                  : effectiveStatus === 'offline'
                    ? dict.sync.offline
                    : effectiveStatus === 'reconnecting'
                      ? dict.sync.reconnecting
                      : dict.sync.syncing;
              const dotClass =
                effectiveStatus === 'live'
                  ? 'bg-emerald-500'
                  : effectiveStatus === 'offline'
                    ? 'bg-slate-400'
                    : 'bg-amber-500 animate-pulse';
              const syncTitle = lastSyncedAt
                ? tr(dict.sync.lastSynced, {
                    time: new Date(lastSyncedAt).toLocaleTimeString(locale, {
                      hour: '2-digit',
                      minute: '2-digit',
                    }),
                  })
                : statusLabel;
              return (
                <div
                  title={syncTitle}
                  className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300"
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />
                  <span>{statusLabel}</span>
                </div>
              );
            })()}
            <div className="hidden md:inline-flex">
              <LanguageSwitcher onSelectLanguage={onChangeLanguage} compact />
            </div>

            <div className="relative" ref={bellRef}>
              <button
                type="button"
                onClick={() => {
                  setQuickAddOpen(false);
                  setBellOpen((o) => !o);
                }}
                aria-label={dict.shell.notificationsAria}
                aria-expanded={bellOpen}
                className="relative min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-amber-600 text-white text-[10px] font-semibold tabular-nums flex items-center justify-center">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {bellOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {dict.shell.notificationsTitle} (
                      {tr(dict.shell.unreadCount, { count: unreadCount })})
                    </span>
                    <div className="flex items-center gap-3">
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void onMarkAllNotificationsRead().catch(() => {})}
                          className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          {dict.shell.markAllRead}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setBellOpen(false);
                          onSelectSection('calendar');
                        }}
                        className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                      >
                        {dict.shell.openAllBtn}
                      </button>
                    </div>
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {visibleNotifications.length === 0 ? (
                      <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                        {dict.shell.noAlertsText}
                      </div>
                    ) : (
                      visibleNotifications.slice(0, 8).map((n) => {
                        const localized = localizeNotification(n, dict, currency, locale);
                        return (
                          <div
                            key={n.id}
                            className={`px-4 py-3 space-y-1 ${n.isRead ? 'opacity-65' : ''}`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  if (!n.isRead) {
                                    void onMarkNotificationRead(n.id, true).catch(() => {});
                                  }
                                  setBellOpen(false);
                                  onSelectSection(n.actionSection);
                                }}
                                className="text-left min-w-0 cursor-pointer"
                              >
                                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                  {localized.title}
                                </div>
                                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                  {localized.message}
                                </div>
                              </button>
                              <div className="flex items-center gap-1 shrink-0">
                                {!n.isRead && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void onMarkNotificationRead(n.id, true).catch(() => {})
                                    }
                                    title={dict.shell.markReadBtn}
                                    aria-label={tr(dict.shell.markItemReadAria, {
                                      title: localized.title,
                                    })}
                                    className="p-1 rounded text-slate-400 hover:text-emerald-600 cursor-pointer"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void onDismissNotification(n.id).catch(() => {})}
                                  title={dict.common.dismiss}
                                  aria-label={tr(dict.shell.dismissItemAria, {
                                    title: localized.title,
                                  })}
                                  className="p-1 rounded text-slate-400 hover:text-rose-600 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {(isPassphraseProtected || isLockEnabled) && (
              <button
                type="button"
                onClick={onLockVault}
                title={dict.shell.lockVaultAria}
                aria-label={dict.shell.lockVaultAria}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={dict.shell.toggleThemeAria}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>

            {(canCreateTx || canManageDebts) && (
              <div className="relative" ref={quickAddRef}>
                <button
                  type="button"
                  onClick={() => {
                    setBellOpen(false);
                    setQuickAddOpen((o) => !o);
                  }}
                  aria-expanded={quickAddOpen}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs sm:text-sm font-medium text-white bg-[#0F2942] hover:bg-[#163A5C] dark:bg-emerald-600 dark:hover:bg-emerald-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>{dict.simplicity.quickAddBtn}</span>
                  <ChevronDown className="w-3.5 h-3.5 opacity-80" />
                </button>

                {quickAddOpen && (
                  <div className="absolute right-0 mt-2 w-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg z-50 overflow-hidden py-1.5">
                    <div className="px-3.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                      {dict.simplicity.quickMenuTitle}
                    </div>
                    {canCreateTx && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setQuickAddOpen(false);
                            onQuickAddTransaction('expense');
                          }}
                          className="w-full px-3.5 py-2.5 min-h-[42px] flex items-center gap-2.5 text-left text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                        >
                          <ArrowUpRight className="w-4 h-4 text-slate-500 shrink-0" />
                          <span>{dict.simplicity.quickAddExpense}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setQuickAddOpen(false);
                            onQuickAddTransaction('income');
                          }}
                          className="w-full px-3.5 py-2.5 min-h-[42px] flex items-center gap-2.5 text-left text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                        >
                          <ArrowDownLeft className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <span>{dict.simplicity.quickAddIncome}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setQuickAddOpen(false);
                            onQuickAddTransaction();
                          }}
                          className="w-full px-3.5 py-2.5 min-h-[42px] flex items-center gap-2.5 text-left text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                        >
                          <ArrowLeftRight className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                          <span>{dict.simplicity.quickRecordTx}</span>
                        </button>
                        {onQuickBatchEntry && (
                          <button
                            type="button"
                            onClick={() => {
                              setQuickAddOpen(false);
                              onQuickBatchEntry();
                            }}
                            className="w-full px-3.5 py-2.5 min-h-[42px] flex items-center gap-2.5 text-left text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                          >
                            <Layers className="w-4 h-4 text-slate-500 shrink-0" />
                            <span>{dict.simplicity.quickBatchEntry}</span>
                          </button>
                        )}
                      </>
                    )}
                    {canManageDebts && (onQuickAddDebt || onQuickRecordRepayment) && (
                      <div className="my-1 border-t border-slate-100 dark:border-slate-800">
                        {onQuickAddDebt && (
                          <button
                            type="button"
                            onClick={() => {
                              setQuickAddOpen(false);
                              onQuickAddDebt();
                            }}
                            className="w-full px-3.5 py-2.5 min-h-[42px] flex items-center gap-2.5 text-left text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                          >
                            <BookUser className="w-4 h-4 text-slate-500 shrink-0" />
                            <span>{dict.simplicity.quickAddDebt}</span>
                          </button>
                        )}
                        {onQuickRecordRepayment && (
                          <button
                            type="button"
                            onClick={() => {
                              setQuickAddOpen(false);
                              onQuickRecordRepayment();
                            }}
                            className="w-full px-3.5 py-2.5 min-h-[42px] flex items-center gap-2.5 text-left text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                          >
                            <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <span>{dict.simplicity.quickRecordRepayment}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-8 pt-6 pb-24 lg:pb-8 max-w-7xl w-full mx-auto">
          <div className="mb-5 print:hidden space-y-3">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                {currentTitle}
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                {currentSubtitle}
              </p>
            </div>

            {activeGroup.sections.length > 1 && (
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
                {activeGroup.sections.map((subId) => {
                  const active = activeSection === subId;
                  return (
                    <button
                      key={subId}
                      type="button"
                      onClick={() => onSelectSection(subId)}
                      aria-current={active ? 'page' : undefined}
                      className={`px-3.5 py-2 min-h-[40px] text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {getSubTabLabel(subId)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          {(!isOnline || offlineDrafts.length > 0) && (
            <div
              role="status"
              className={`mb-5 px-4 py-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-xs print:hidden ${
                !isOnline
                  ? 'border-amber-200 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
                  : offlineDrafts.some((d) => d.status === 'sync_failed')
                    ? 'border-rose-200 dark:border-rose-800 bg-rose-50/90 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200'
                    : 'border-sky-200 dark:border-sky-800 bg-sky-50/90 dark:bg-sky-950/40 text-sky-900 dark:text-sky-200'
              }`}
            >
              <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                <WifiOff className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
                <div className="min-w-0">
                  <div className="font-semibold">
                    {!isOnline
                      ? dict.mobile.offlineModeTitle
                      : offlineDrafts.some((d) => d.status === 'sync_failed')
                        ? tr(dict.mobile.failedDraftsTitle, { count: offlineDrafts.length })
                        : tr(dict.mobile.unsyncedDraftsTitle, { count: offlineDrafts.length })}
                  </div>
                  {!isOnline && (
                    <div className="text-[11px] opacity-85 mt-0.5">
                      {dict.mobile.offlineModeDesc}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {offlineDrafts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDraftsModalOpen(true)}
                    className="px-2.5 py-1.5 rounded-lg border border-current/25 font-medium hover:bg-white/50 dark:hover:bg-slate-900/40 cursor-pointer"
                  >
                    {dict.mobile.reviewDraftsBtn}
                  </button>
                )}
                {isOnline && offlineDrafts.length > 0 && onSyncOfflineDrafts && (
                  <button
                    type="button"
                    disabled={syncingOffline}
                    onClick={() => void onSyncOfflineDrafts()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F2942] dark:bg-emerald-600 text-white font-semibold hover:opacity-90 disabled:opacity-60 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingOffline ? 'animate-spin' : ''}`} />
                    <span>{syncingOffline ? dict.mobile.syncingBtn : dict.mobile.syncNowBtn}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {children}
        </main>
      </div>

      {/* Compact 5-Tab Mobile Bottom Navigation */}
      <nav
        aria-label={dict.shell.primaryNavAria}
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 min-h-16 safe-pb bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center print:hidden"
      >
        {MAIN_GROUPS.map((group) => {
          const Icon = group.icon;
          const active = activeGroup.id === group.id;
          return (
            <button
              key={group.id}
              type="button"
              onClick={() => handleNavClick(group.defaultSection)}
              aria-current={active ? 'page' : undefined}
              className={`h-full min-h-[48px] py-1.5 flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer ${
                active
                  ? 'text-[#0F2942] dark:text-emerald-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-5 h-5 shrink-0" />
              <span className="text-[11px] leading-tight truncate max-w-full">
                {dict.simplicity.mainNav[group.id]}
              </span>
            </button>
          );
        })}
      </nav>

      <Modal
        open={draftsModalOpen}
        onClose={() => setDraftsModalOpen(false)}
        title={dict.mobile.draftQueueModalTitle}
        subtitle={dict.mobile.draftQueueModalSubtitle}
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          {offlineDrafts.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
              {dict.simplicity.noAlertsCalm}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
              {offlineDrafts.map((draft) => (
                <div
                  key={draft.clientRequestId}
                  className="py-3 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {draft.payload.merchant}
                      </span>
                      <span
                        className={`text-[11px] font-medium px-1.5 py-0.5 rounded ${
                          draft.status === 'sync_failed'
                            ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                            : 'bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
                        }`}
                      >
                        {draft.status === 'sync_failed'
                          ? dict.mobile.statusSyncFailed
                          : dict.mobile.statusPendingSync}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono-num">
                      {formatCurrency(draft.payload.amount, currency, locale)} · {draft.payload.date} ·{' '}
                      {dict.transactions[draft.payload.type]}
                    </div>
                    {draft.lastError && (
                      <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                        {draft.lastError}
                      </div>
                    )}
                  </div>
                  {onDiscardOfflineDraft && (
                    <button
                      type="button"
                      onClick={() => void onDiscardOfflineDraft(draft.clientRequestId)}
                      title={dict.mobile.discardDraftBtn}
                      aria-label={dict.mobile.discardDraftBtn}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setDraftsModalOpen(false)}
              className={secondaryBtnClassName}
            >
              {dict.common.close}
            </button>
            {isOnline && offlineDrafts.length > 0 && onSyncOfflineDrafts && (
              <button
                type="button"
                disabled={syncingOffline}
                onClick={async () => {
                  await onSyncOfflineDrafts();
                  setDraftsModalOpen(false);
                }}
                className={primaryBtnClassName}
              >
                {syncingOffline ? dict.mobile.syncingBtn : dict.mobile.retryAllBtn}
              </button>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
};

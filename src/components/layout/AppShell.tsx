import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  BarChart3,
  Bell,
  BookUser,
  Bot,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  FileUp,
  Landmark,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Moon,
  PieChart,
  Plus,
  Settings,
  Shield,
  Sun,
  Target,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import { localizeNotification, translateRole } from '../../i18n';
import {
  AppLanguage,
  AppNotification,
  NavSection,
  UserProfile,
  WorkspaceSummary,
} from '../../types/finance';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';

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
  onQuickAddTransaction: () => void;
  isPassphraseProtected: boolean;
  onLockVault: () => void;
  onSignOut: () => void;
  onChangeLanguage?: (lang: AppLanguage) => Promise<void> | void;
  children: React.ReactNode;
}

interface NavItemConfig {
  id: NavSection;
  icon: React.ComponentType<{ className?: string }>;
}

const PRIMARY_NAV_ITEMS: NavItemConfig[] = [
  { id: 'dashboard', icon: LayoutDashboard },
  { id: 'transactions', icon: ArrowLeftRight },
  { id: 'reconciliation', icon: ClipboardCheck },
  { id: 'accounts', icon: Landmark },
  { id: 'reservations', icon: Shield },
  { id: 'debts', icon: BookUser },
  { id: 'budgets', icon: PieChart },
];

const MORE_NAV_ITEMS: NavItemConfig[] = [
  { id: 'calendar', icon: CalendarDays },
  { id: 'goals', icon: Target },
  { id: 'forecasting', icon: TrendingUp },
  { id: 'analytics', icon: BarChart3 },
  { id: 'imports', icon: FileUp },
  { id: 'assistant', icon: Bot },
  { id: 'household', icon: Users },
  { id: 'settings', icon: Settings },
];

const MORE_NAV_IDS = new Set<NavSection>(MORE_NAV_ITEMS.map((i) => i.id));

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
  onQuickAddTransaction,
  isPassphraseProtected,
  onLockVault,
  onSignOut,
  onChangeLanguage,
  children,
}) => {
  const { resolvedTheme, toggleTheme } = useTheme();
  const { dict, tr, formatLocale } = useLanguage();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(() => MORE_NAV_IDS.has(activeSection));
  const [logoError, setLogoError] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);

  const locale = formatLocale(profile.locale);
  const currency = profile.currency || 'RWF';

  const visibleNotifications = notifications.filter((n) => !n.dismissed);
  const unreadCount = visibleNotifications.filter((n) => !n.isRead).length;

  useEffect(() => {
    if (MORE_NAV_IDS.has(activeSection)) {
      setMoreOpen(true);
    }
  }, [activeSection]);

  useEffect(() => {
    if (!bellOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) {
        setBellOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBellOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [bellOpen]);

  const currentTitle = dict.nav[activeSection] ?? dict.nav.dashboard;
  const currentSubtitle = dict.nav.subtitle[activeSection] ?? dict.nav.subtitle.dashboard;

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

  const renderNavItem = (item: NavItemConfig) => {
    const Icon = item.icon;
    const active = activeSection === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => handleNavClick(item.id)}
        aria-current={active ? 'page' : undefined}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
          active
            ? 'bg-[#0F2942] text-white dark:bg-emerald-600/20 dark:text-emerald-300'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/70'
        }`}
      >
        <span className="flex items-center gap-3">
          <Icon className="w-4 h-4 shrink-0" />
          <span>{dict.nav[item.id]}</span>
        </span>
        {item.id === 'household' && pendingInviteCount > 0 && (
          <span className="text-[11px] font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
            {pendingInviteCount === 1
              ? tr(dict.shell.inviteBadgeSingular, { count: pendingInviteCount })
              : tr(dict.shell.inviteBadgePlural, { count: pendingInviteCount })}
          </span>
        )}
        {item.id === 'calendar' && unreadCount > 0 && (
          <span className="text-[11px] font-semibold tabular-nums text-amber-600 dark:text-amber-400">
            {unreadCount}
          </span>
        )}
      </button>
    );
  };

  const sidebarContent = (
    <div className="flex flex-col h-full">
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
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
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
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 font-mono-num">
          {tr(dict.shell.sessionCurrencyLabel, { currency })}
        </div>
      </div>

      <nav
        className="flex-1 px-3 py-3 space-y-4 overflow-y-auto"
        aria-label={dict.shell.primaryNavAria}
      >
        <div className="space-y-0.5">
          <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {dict.nav.groupDaily}
          </div>
          {PRIMARY_NAV_ITEMS.map(renderNavItem)}
        </div>

        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1">
          <button
            type="button"
            onClick={() => setMoreOpen((open) => !open)}
            aria-expanded={moreOpen}
            className="w-full flex items-center justify-between px-3 py-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
          >
            <span>{dict.nav.moreTools}</span>
            <span className="flex items-center gap-1.5">
              {(unreadCount > 0 || pendingInviteCount > 0) && !moreOpen && (
                <span className="w-2 h-2 rounded-full bg-amber-500" />
              )}
              {moreOpen ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronRight className="w-4 h-4" />
              )}
            </span>
          </button>

          {moreOpen && (
            <div className="space-y-0.5 pt-0.5">
              {MORE_NAV_ITEMS.map(renderNavItem)}
            </div>
          )}
        </div>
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
          className="w-full flex items-center gap-2.5 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-rose-700 dark:hover:text-rose-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 rounded-lg transition-colors cursor-pointer"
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
        <header className="sticky top-0 z-30 h-14 px-4 sm:px-8 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label={dict.shell.openNavAria}
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              {activeSection !== 'dashboard' && (
                <>
                  <button
                    type="button"
                    onClick={() => onSelectSection('dashboard')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#0F2942] dark:hover:text-emerald-400 px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{dict.nav.dashboard}</span>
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
                {currentTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden md:inline-flex">
              <LanguageSwitcher onSelectLanguage={onChangeLanguage} compact />
            </div>

            <div className="relative" ref={bellRef}>
              <button
                type="button"
                onClick={() => setBellOpen((o) => !o)}
                aria-label={dict.shell.notificationsAria}
                aria-expanded={bellOpen}
                className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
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

            {isPassphraseProtected && (
              <button
                type="button"
                onClick={onLockVault}
                title={dict.shell.lockVaultAria}
                aria-label={dict.shell.lockVaultAria}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={dict.shell.toggleThemeAria}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>

            {canCreateTx && (
              <button
                type="button"
                onClick={onQuickAddTransaction}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium text-white bg-[#0F2942] hover:bg-[#163A5C] dark:bg-emerald-600 dark:hover:bg-emerald-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{dict.shell.logTransactionBtn}</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-8 py-6 max-w-7xl w-full mx-auto">
          <div className="mb-5 print:hidden">
            <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {currentTitle}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {currentSubtitle}
            </p>
          </div>
          {children}
        </main>
      </div>
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  HandCoins,
  Mail,
  Plus,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { translateRole } from '../../i18n';
import { SUPPORTED_CURRENCIES } from '../../lib/currency';
import { formatCurrency, formatDateShort, toNumber } from '../../lib/formatters';
import { HouseholdMember, HouseholdRole, WorkspaceData } from '../../types/finance';
import {
  ConfirmDialog,
  FieldLabel,
  inputClassName,
  Modal,
  Panel,
  primaryBtnClassName,
  secondaryBtnClassName,
} from '../ui/Primitives';

interface HouseholdViewProps {
  data: WorkspaceData;
  onUpdateHousehold: (payload: {
    name: string;
    baseCurrency: string;
    monthlyIncomeTarget: number;
  }) => Promise<void>;
  onOpenNewWorkspace: () => void;
  onRespondInvitation: (memberId: number, accept: boolean) => Promise<void>;
  onAddMember: (payload: {
    name: string;
    email: string;
    role: HouseholdRole;
    monthlyAllowance: number;
  }) => Promise<void>;
  onUpdateMember: (
    id: number,
    payload: { role: HouseholdRole; monthlyAllowance: number }
  ) => Promise<void>;
  onDeleteMember: (id: number) => Promise<void>;
  onRecordContribution: (payload: {
    targetType: 'household_pool' | 'shared_goal' | 'shared_expense';
    goalId: number | null;
    accountId: number | null;
    amount: number;
    date: string;
    note: string;
  }) => Promise<void>;
}

export const HouseholdView: React.FC<HouseholdViewProps> = ({
  data,
  onUpdateHousehold,
  onOpenNewWorkspace,
  onRespondInvitation,
  onAddMember,
  onUpdateMember,
  onDeleteMember,
  onRecordContribution,
}) => {
  const { dict, formatLocale, tr } = useLanguage();
  const h = dict.household;
  const c = dict.common;
  const isOwner = data.role === 'owner';
  const canUpdateHousehold = data.role === 'owner' || data.role === 'partner';
  const canContribute = data.role !== 'viewer';
  const currency = data.profile.currency || data.household.baseCurrency || 'RWF';
  const locale = formatLocale(data.profile.locale);
  const isZeroDecimal = currency === 'RWF' || currency === 'JPY';

  const [householdName, setHouseholdName] = useState(data.household.name);
  const [baseCurrency, setBaseCurrency] = useState(data.household.baseCurrency);
  const [incomeTarget, setIncomeTarget] = useState(data.household.monthlyIncomeTarget);
  const [savingHousehold, setSavingHousehold] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [householdError, setHouseholdError] = useState<string | null>(null);

  useEffect(() => {
    setHouseholdName(data.household.name);
    setBaseCurrency(data.household.baseCurrency);
    setIncomeTarget(data.household.monthlyIncomeTarget);
    setSavedNotice(false);
    setHouseholdError(null);
  }, [
    data.household.id,
    data.household.name,
    data.household.baseCurrency,
    data.household.monthlyIncomeTarget,
  ]);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [memberName, setMemberName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<HouseholdRole>('partner');
  const [memberAllowance, setMemberAllowance] = useState('0');
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const [contribOpen, setContribOpen] = useState(false);
  const [contribTarget, setContribTarget] = useState<
    'household_pool' | 'shared_goal' | 'shared_expense'
  >('household_pool');
  const [contribGoalId, setContribGoalId] = useState('');
  const [contribAccountId, setContribAccountId] = useState('');
  const [contribAmount, setContribAmount] = useState('');
  const [contribDate, setContribDate] = useState(new Date().toISOString().slice(0, 10));
  const [contribNote, setContribNote] = useState('');
  const [recordingContrib, setRecordingContrib] = useState(false);
  const [contribError, setContribError] = useState<string | null>(null);
  const [confirmDeleteMember, setConfirmDeleteMember] = useState<HouseholdMember | null>(null);
  const [deletingMember, setDeletingMember] = useState(false);

  const contributionTotals = useMemo(() => {
    const map = new Map<string, number>();
    let grandTotal = 0;
    for (const c of data.contributions) {
      const amt = toNumber(c.amount);
      grandTotal += amt;
      map.set(c.memberName, (map.get(c.memberName) ?? 0) + amt);
    }
    return {
      grandTotal,
      byMember: Array.from(map.entries()).map(([name, total]) => ({ name, total })),
    };
  }, [data.contributions]);

  const handleSaveHousehold = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingHousehold(true);
    setSavedNotice(false);
    setHouseholdError(null);
    try {
      await onUpdateHousehold({
        name: householdName,
        baseCurrency,
        monthlyIncomeTarget: Math.max(0, Number(incomeTarget) || 0),
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } catch (err: unknown) {
      setHouseholdError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setSavingHousehold(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviting(true);
    setInviteError(null);
    try {
      await onAddMember({
        name: memberName,
        email: memberEmail,
        role: memberRole,
        monthlyAllowance: Math.max(0, Number(memberAllowance) || 0),
      });
      setInviteOpen(false);
      setMemberName('');
      setMemberEmail('');
      setMemberAllowance('0');
    } catch (err: unknown) {
      setInviteError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setInviting(false);
    }
  };

  const handleContribSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecordingContrib(true);
    setContribError(null);
    try {
      await onRecordContribution({
        targetType: contribTarget,
        goalId: contribGoalId ? Number(contribGoalId) : null,
        accountId: contribAccountId ? Number(contribAccountId) : null,
        amount: Math.max(0.01, Number(contribAmount) || 0),
        date: contribDate,
        note: contribNote,
      });
      setContribOpen(false);
      setContribAmount('');
      setContribNote('');
    } catch (err: unknown) {
      setContribError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setRecordingContrib(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Pending Invitations */}
      {data.pendingInvitations.length > 0 && (
        <Panel className="p-5 border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20">
          <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 mb-3">
            <Mail className="w-4 h-4" />
            <h2 className="text-sm font-semibold">
              {h.pendingInvitesBanner}
            </h2>
          </div>
          <div className="space-y-3">
            {data.pendingInvitations.map((inv) => (
              <div
                key={inv.memberId}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
              >
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {inv.householdName}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {inv.invitedAsName} · {tr(h.invitedAsRole, { role: translateRole(inv.role, dict).label })}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void onRespondInvitation(inv.memberId, true).catch(() => {})}
                    className={`${primaryBtnClassName} inline-flex items-center gap-1.5 text-xs px-3 py-1.5`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{h.acceptJoinBtn}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onRespondInvitation(inv.memberId, false).catch(() => {})}
                    className={`${secondaryBtnClassName} inline-flex items-center gap-1.5 text-xs px-3 py-1.5`}
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>{dict.shell.declineInvite}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Panel className="lg:col-span-5 p-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {h.activeWorkspaceTitle}
            </h2>
            <button
              type="button"
              onClick={onOpenNewWorkspace}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{h.newWorkspaceLink.replace(/^\+\s*/, '')}</span>
            </button>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {h.privacyDefaultDesc}
          </p>

          <form onSubmit={handleSaveHousehold} className="mt-5 space-y-4">
            <div>
              <FieldLabel htmlFor="hh-name">{h.workspaceName}</FieldLabel>
              <input
                id="hh-name"
                required
                disabled={!canUpdateHousehold}
                value={householdName}
                onChange={(e) => setHouseholdName(e.target.value)}
                className={inputClassName}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <FieldLabel htmlFor="hh-currency">{h.baseCurrency}</FieldLabel>
                <select
                  id="hh-currency"
                  disabled={!canUpdateHousehold}
                  value={baseCurrency}
                  onChange={(e) => setBaseCurrency(e.target.value)}
                  className={inputClassName}
                >
                  {SUPPORTED_CURRENCIES.map((cur) => (
                    <option key={cur} value={cur}>
                      {cur}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <FieldLabel htmlFor="hh-income">{h.monthlyIncomeTarget}</FieldLabel>
                <input
                  id="hh-income"
                  type="number"
                  step={baseCurrency === 'RWF' || baseCurrency === 'JPY' ? '1000' : '10'}
                  min="0"
                  disabled={!canUpdateHousehold}
                  value={incomeTarget}
                  onChange={(e) => setIncomeTarget(e.target.value)}
                  className={`${inputClassName} font-mono-num`}
                />
              </div>
            </div>

            {householdError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
              >
                {householdError}
              </div>
            )}

            {canUpdateHousehold && (
              <div className="flex items-center gap-3 pt-2">
                <button
                  type="submit"
                  disabled={savingHousehold}
                  className={primaryBtnClassName}
                >
                  {savingHousehold ? c.saving : h.saveWorkspaceSettings}
                </button>
                {savedNotice && (
                  <span className="text-xs text-emerald-700 dark:text-emerald-400">
                    {c.saved}
                  </span>
                )}
              </div>
            )}
          </form>
        </Panel>

        <Panel className="lg:col-span-7 p-6">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {h.membersTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {h.inviteHintSub}
              </p>
            </div>
            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  setInviteError(null);
                  setInviteOpen(true);
                }}
                className={`${primaryBtnClassName} inline-flex items-center gap-1.5 text-xs px-3 py-1.5`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{h.inviteMemberBtn}</span>
              </button>
            )}
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.members.map((member) => {
              const statusLabel =
                h.memberStatuses[member.status as keyof typeof h.memberStatuses] ??
                member.status;
              return (
                <div
                  key={member.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {member.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {member.email} · {statusLabel} ·{' '}
                      {tr(h.allowanceLabel, {
                        amount: formatCurrency(member.monthlyAllowance, currency, locale),
                      })}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isOwner && member.role !== 'owner' ? (
                      <select
                        aria-label={`${h.roleLabel}: ${member.name}`}
                        value={member.role}
                        onChange={(e) =>
                          void onUpdateMember(member.id, {
                            role: e.target.value as HouseholdRole,
                            monthlyAllowance: Number(member.monthlyAllowance) || 0,
                          }).catch(() => {})
                        }
                        className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                      >
                        <option value="partner">{translateRole('partner', dict).label}</option>
                        <option value="member">{translateRole('member', dict).label}</option>
                        <option value="viewer">{translateRole('viewer', dict).label}</option>
                      </select>
                    ) : (
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        {translateRole(member.role, dict).label}
                      </span>
                    )}

                    {isOwner && member.role !== 'owner' && (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteMember(member)}
                        aria-label={`${c.delete} ${member.name}`}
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
      </div>

      {/* Household Contributions */}
      <Panel className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <div className="flex items-center gap-2">
              <HandCoins className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {h.sharedContributionsTitle}
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {tr(h.totalPooledLabel, {
                amount: formatCurrency(contributionTotals.grandTotal, currency, locale),
              })}
            </p>
          </div>

          {canContribute && (
            <button
              type="button"
              onClick={() => setContribOpen(true)}
              className={`${secondaryBtnClassName} inline-flex items-center gap-1.5 text-xs px-3 py-1.5`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{h.recordContribution}</span>
            </button>
          )}
        </div>

        {contributionTotals.byMember.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
            {contributionTotals.byMember.map((m) => (
              <div
                key={m.name}
                className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60"
              >
                <div className="text-xs text-slate-500 dark:text-slate-400">{m.name}</div>
                <div className="mt-1 text-base font-semibold font-mono-num tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatCurrency(m.total, currency, locale)}
                </div>
              </div>
            ))}
          </div>
        )}

        {data.contributions.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
            {h.noContributions}
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
            {data.contributions.slice(0, 8).map((contrib) => (
              <div
                key={contrib.id}
                className="py-2.5 flex items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    {contrib.memberName} ·{' '}
                    <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                      {h.targetTypes[contrib.targetType as keyof typeof h.targetTypes] ??
                        contrib.targetType.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {formatDateShort(contrib.date, locale)}
                    {contrib.note ? ` · ${contrib.note}` : ''}
                  </div>
                </div>
                <span className="font-mono-num font-semibold tabular-nums text-emerald-700 dark:text-emerald-400 shrink-0">
                  +{formatCurrency(contrib.amount, currency, locale)}
                </span>
              </div>
            ))}
          </div>
        )}
      </Panel>

      {/* Secure Access Policies Matrix */}
      <Panel className="p-6">
        <div className="flex items-center gap-2 text-[#0F2942] dark:text-emerald-400">
          <ShieldCheck className="w-4 h-4" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {h.rolePoliciesTitle}
          </h2>
        </div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          {h.rolePoliciesDesc}
        </p>

        <div className="mt-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {(['owner', 'partner', 'member', 'viewer'] as HouseholdRole[]).map((roleKey) => {
            const policy = data.policies[roleKey];
            const localizedRole = translateRole(roleKey, dict);
            const isCurrent = data.role === roleKey;
            return (
              <div
                key={roleKey}
                className={`p-4 rounded-lg border ${
                  isCurrent
                    ? 'border-emerald-600 dark:border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/20'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {localizedRole.label}
                  </span>
                  {isCurrent && (
                    <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      {h.yourRoleBadge}
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {localizedRole.description}
                </p>
                <div className="mt-3 pt-2.5 border-t border-slate-200/70 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                  {tr(h.grantedCapabilities, { count: policy.permissions.length })}
                </div>
              </div>
            );
          })}
        </div>
      </Panel>

      {/* Invite Modal */}
      <Modal
        open={inviteOpen}
        onClose={() => {
          setInviteError(null);
          setInviteOpen(false);
        }}
        title={h.inviteModalTitle}
        subtitle={h.inviteModalSubtitle}
      >
        <form onSubmit={handleInvite} className="space-y-4">
          <div>
            <FieldLabel htmlFor="inv-name">{h.fullNameLabel}</FieldLabel>
            <input
              id="inv-name"
              required
              value={memberName}
              onChange={(e) => setMemberName(e.target.value)}
              placeholder={h.memberNamePlaceholder}
              className={inputClassName}
            />
          </div>
          <div>
            <FieldLabel htmlFor="inv-email">{h.googleEmailLabel}</FieldLabel>
            <input
              id="inv-email"
              type="email"
              required
              value={memberEmail}
              onChange={(e) => setMemberEmail(e.target.value)}
              placeholder={h.memberEmailPlaceholder}
              className={inputClassName}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="inv-role">{h.accessPolicyRole}</FieldLabel>
              <select
                id="inv-role"
                value={memberRole}
                onChange={(e) => setMemberRole(e.target.value as HouseholdRole)}
                className={inputClassName}
              >
                <option value="partner">{translateRole('partner', dict).label}</option>
                <option value="member">{translateRole('member', dict).label}</option>
                <option value="viewer">{translateRole('viewer', dict).label}</option>
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="inv-allow">{h.monthlyAllowance}</FieldLabel>
              <input
                id="inv-allow"
                type="number"
                min="0"
                step={isZeroDecimal ? '1000' : '10'}
                value={memberAllowance}
                onChange={(e) => setMemberAllowance(e.target.value)}
                className={`${inputClassName} font-mono-num`}
              />
            </div>
          </div>
          {inviteError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
            >
              {inviteError}
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setInviteError(null);
                setInviteOpen(false);
              }}
              className={secondaryBtnClassName}
            >
              {c.cancel}
            </button>
            <button type="submit" disabled={inviting} className={primaryBtnClassName}>
              {inviting ? h.sendingInviteBtn : h.sendInvitationBtn}
            </button>
          </div>
        </form>
      </Modal>

      {/* Record Contribution Modal */}
      <Modal
        open={contribOpen}
        onClose={() => {
          setContribError(null);
          setContribOpen(false);
        }}
        title={h.recordContribModalTitle}
      >
        <form onSubmit={handleContribSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="c-target">{h.targetType}</FieldLabel>
              <select
                id="c-target"
                value={contribTarget}
                onChange={(e) =>
                  setContribTarget(
                    e.target.value as 'household_pool' | 'shared_goal' | 'shared_expense'
                  )
                }
                className={inputClassName}
              >
                <option value="household_pool">{h.targetTypes.household_pool}</option>
                <option value="shared_goal">{h.targetTypes.shared_goal}</option>
                <option value="shared_expense">{h.targetTypes.shared_expense}</option>
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="c-amount">{c.amount}</FieldLabel>
              <input
                id="c-amount"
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
          </div>

          {contribTarget === 'shared_goal' && (
            <div>
              <FieldLabel htmlFor="c-goal">{h.selectSharedGoalLabel}</FieldLabel>
              <select
                id="c-goal"
                value={contribGoalId}
                onChange={(e) => setContribGoalId(e.target.value)}
                className={inputClassName}
              >
                <option value="">{h.chooseGoalOption}</option>
                {data.goals.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="c-acc">{h.deductAccountLabel}</FieldLabel>
              <select
                id="c-acc"
                value={contribAccountId}
                onChange={(e) => setContribAccountId(e.target.value)}
                className={inputClassName}
              >
                <option value="">{h.doNotDeductOption}</option>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="c-date">{c.date}</FieldLabel>
              <input
                id="c-date"
                type="date"
                required
                value={contribDate}
                onChange={(e) => setContribDate(e.target.value)}
                className={inputClassName}
              />
            </div>
          </div>

          <div>
            <FieldLabel htmlFor="c-note">{c.optionalNotes}</FieldLabel>
            <input
              id="c-note"
              value={contribNote}
              onChange={(e) => setContribNote(e.target.value)}
              placeholder={h.notePlaceholder}
              className={inputClassName}
            />
          </div>

          {contribError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
            >
              {contribError}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setContribError(null);
                setContribOpen(false);
              }}
              className={secondaryBtnClassName}
            >
              {c.cancel}
            </button>
            <button
              type="submit"
              disabled={recordingContrib}
              className={primaryBtnClassName}
            >
              {recordingContrib ? c.saving : h.recordContribution}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmDeleteMember !== null}
        onClose={() => !deletingMember && setConfirmDeleteMember(null)}
        onConfirm={async () => {
          if (!confirmDeleteMember) return;
          setDeletingMember(true);
          try {
            await onDeleteMember(confirmDeleteMember.id);
            setConfirmDeleteMember(null);
          } catch {
            setConfirmDeleteMember(null);
          } finally {
            setDeletingMember(false);
          }
        }}
        title={c.confirmDeleteTitle}
        message={
          confirmDeleteMember
            ? `${confirmDeleteMember.name} (${confirmDeleteMember.email})`
            : ''
        }
        confirmLabel={c.delete}
        confirmingLabel={c.deleting}
        loading={deletingMember}
      />
    </div>
  );
};

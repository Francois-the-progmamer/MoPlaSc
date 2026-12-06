export type HouseholdRole = 'owner' | 'partner' | 'member' | 'viewer';

export type PolicyAction =
  | 'household:read'
  | 'household:update'
  | 'members:manage'
  | 'accounts:create'
  | 'accounts:manage_shared'
  | 'transactions:create'
  | 'transactions:manage_any'
  | 'budgets:manage'
  | 'goals:manage'
  | 'bills:manage'
  | 'contributions:record'
  | 'contacts:manage'
  | 'debts:manage'
  | 'reservations:manage'
  | 'calendar:manage'
  | 'imports:execute'
  | 'documents:manage'
  | 'assistant:use';

export interface RolePolicy {
  role: HouseholdRole;
  label: string;
  description: string;
  permissions: PolicyAction[];
}

export const ROLE_POLICIES: Record<HouseholdRole, RolePolicy> = {
  owner: {
    role: 'owner',
    label: 'Household Owner',
    description:
      'Full administrative control over workspace settings, member invitations, policies, shared accounts, debts, reservations, calendar, and documents.',
    permissions: [
      'household:read',
      'household:update',
      'members:manage',
      'accounts:create',
      'accounts:manage_shared',
      'transactions:create',
      'transactions:manage_any',
      'budgets:manage',
      'goals:manage',
      'bills:manage',
      'contributions:record',
      'contacts:manage',
      'debts:manage',
      'reservations:manage',
      'calendar:manage',
      'imports:execute',
      'documents:manage',
      'assistant:use',
    ],
  },
  partner: {
    role: 'partner',
    label: 'Co-Manager / Partner',
    description:
      'Manage shared accounts, shared budgets, bills, subscriptions, debts, reservations, savings goals, contributions, imports, and AI drafts.',
    permissions: [
      'household:read',
      'household:update',
      'accounts:create',
      'accounts:manage_shared',
      'transactions:create',
      'transactions:manage_any',
      'budgets:manage',
      'goals:manage',
      'bills:manage',
      'contributions:record',
      'contacts:manage',
      'debts:manage',
      'reservations:manage',
      'calendar:manage',
      'imports:execute',
      'documents:manage',
      'assistant:use',
    ],
  },
  member: {
    role: 'member',
    label: 'Household Member',
    description:
      'View shared household spaces, record contributions, import personal records, and manage own private accounts, debts, reservations, and goals.',
    permissions: [
      'household:read',
      'accounts:create',
      'transactions:create',
      'budgets:manage',
      'goals:manage',
      'bills:manage',
      'contributions:record',
      'contacts:manage',
      'debts:manage',
      'reservations:manage',
      'calendar:manage',
      'imports:execute',
      'documents:manage',
      'assistant:use',
    ],
  },
  viewer: {
    role: 'viewer',
    label: 'Read-Only Viewer',
    description:
      'Inspect shared household balances, forecasts, analytics, and shared reports without modifying records.',
    permissions: ['household:read'],
  },
};

export function hasPermission(role: HouseholdRole, action: PolicyAction): boolean {
  const policy = ROLE_POLICIES[role];
  if (!policy) return false;
  return policy.permissions.includes(action);
}

export function canAccessAccount(
  account: { isShared: boolean; ownerUid: string },
  uid: string
): boolean {
  return account.isShared || account.ownerUid === uid;
}

export function canAccessScopedRecord(
  record: { scope?: string | null; ownerUid?: string | null; createdByUid?: string | null },
  uid: string
): boolean {
  if (record.scope === 'shared') return true;
  const owner = record.ownerUid ?? record.createdByUid;
  return owner === uid;
}

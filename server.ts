import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { type AuthRequest, requireAuth } from './src/middleware/auth.ts';
import type { HouseholdRole } from './src/middleware/policies.ts';
import {
  AiServiceError,
  parsePdfStatementWithGemini,
  type SupportedAiLanguage,
} from './src/lib/gemini-assistant.ts';
import {
  addHouseholdMember,
  clearAiHistory,
  clearPendingTransaction,
  commitImportBatch,
  confirmAiDraft,
  contributeToGoal,
  createAccount,
  createBill,
  createCategory,
  createGoal,
  createSharedWorkspace,
  createTransaction,
  deleteAccount,
  deleteBill,
  deleteCategory,
  deleteDocument,
  deleteGoal,
  deleteHouseholdMember,
  deleteTransaction,
  dismissAiDraft,
  getDocumentDownload,
  getWorkspaceData,
  markBillPaid,
  PolicyError,
  recordContribution,
  respondToInvitation,
  restoreEncryptedBackupWorkspace,
  runAiAssistantChat,
  saveDocument,
  updateAccount,
  updateCategory,
  updateHouseholdMember,
  updateHouseholdSettings,
  updateTransaction,
  updateUserProfile,
} from './src/db/repository.ts';
import {
  approveRepaymentDraft,
  createAiRepaymentDraft,
  createContact,
  createDebt,
  createReminder,
  createReservation,
  deleteContact,
  deleteDebt,
  deleteDebtPayment,
  deleteReminder,
  deleteReservation,
  dismissRepaymentDraft,
  markAllNotificationsRead,
  markRepaymentDraftShared,
  recordDebtPayment,
  updateBill,
  updateContact,
  updateDebt,
  updateNotification,
  updateReminder,
  updateRepaymentDraftContent,
  updateReservation,
} from './src/db/modules-repository.ts';
import {
  bumpTemplateUsage,
  completeWeeklyReconciliation,
  createTransactionBatch,
  createTransactionTemplate,
  deleteTransactionTemplate,
  recordDailyCheckin,
  verifyAccountBalanceWithAdjustment,
  type BatchTransactionItemInput,
} from './src/db/smart-manual-repository.ts';

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '8mb' }));

function handleError(res: Response, error: unknown, fallbackMessage: string) {
  if (error instanceof PolicyError) {
    return res.status(error.status).json({ error: error.message });
  }
  console.error(fallbackMessage, error);
  return res.status(500).json({ error: fallbackMessage });
}

function parsePositiveInt(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') {
    return null;
  }
  const num = typeof raw === 'string' && !raw.trim() ? NaN : Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function getIdentity(req: AuthRequest) {
  const uid = req.user?.uid;
  const email = req.user?.email || `${uid}@moplasc.local`;
  const name = req.user?.name;
  if (!uid) {
    throw new PolicyError('Authenticated user identity missing.', 401);
  }
  const rawHouseholdId = req.headers['x-household-id'] ?? req.query.householdId;
  const householdId = parsePositiveInt(rawHouseholdId) ?? undefined;
  return { uid, email, name, householdId };
}

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', service: 'moplasc' });
});

app.get('/api/workspace', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, name, householdId } = getIdentity(req);
    const data = await getWorkspaceData(uid, email, name, householdId);
    res.json(data);
  } catch (error) {
    handleError(res, error, 'Unable to load workspace data.');
  }
});

app.post('/api/workspaces', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, name } = getIdentity(req);
    const { name: wsName, baseCurrency, monthlyIncomeTarget } = req.body ?? {};
    if (typeof wsName !== 'string' || !wsName.trim()) {
      return res.status(400).json({ error: 'Workspace name is required.' });
    }
    const created = await createSharedWorkspace(uid, email, name, {
      name: wsName.slice(0, 80),
      baseCurrency: typeof baseCurrency === 'string' ? baseCurrency.slice(0, 6) : 'RWF',
      monthlyIncomeTarget: Math.max(0, Number(monthlyIncomeTarget) || 0),
    });
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Failed to create shared workspace.');
  }
});

app.post('/api/workspaces/restore-backup', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, name } = getIdentity(req);
    const payload = req.body;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return res.status(400).json({ error: 'Valid decrypted backup payload is required.' });
    }
    const restored = await restoreEncryptedBackupWorkspace(uid, email, name, payload);
    res.status(201).json(restored);
  } catch (error) {
    handleError(res, error, 'Failed to restore encrypted backup workspace.');
  }
});

app.post('/api/invitations/:memberId/respond', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email } = getIdentity(req);
    const memberId = parsePositiveInt(req.params.memberId);
    const accept = Boolean(req.body?.accept);
    if (!memberId) {
      return res.status(400).json({ error: 'Invalid invitation ID.' });
    }
    const result = await respondToInvitation(uid, email, memberId, accept);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to respond to household invitation.');
  }
});

app.patch('/api/profile', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid } = getIdentity(req);
    const {
      displayName,
      avatarColor,
      currency,
      locale,
      language,
      themePreference,
      vaultEncryptionEnabled,
      budgetAlertThreshold,
      weeklyDigestEnabled,
      dailyCheckinEnabled,
      dailyReminderTime,
      weeklyReviewFrequency,
      weeklyReviewDay,
      smartRemindersEnabled,
    } = req.body ?? {};

    const updated = await updateUserProfile(uid, {
      ...(typeof displayName === 'string' && displayName.trim()
        ? { displayName: displayName.trim().slice(0, 60) }
        : {}),
      ...(typeof avatarColor === 'string' ? { avatarColor: avatarColor.slice(0, 20) } : {}),
      ...(typeof currency === 'string' ? { currency: currency.slice(0, 6) } : {}),
      ...(typeof locale === 'string' ? { locale: locale.slice(0, 15) } : {}),
      ...(typeof language === 'string' && ['en', 'rw', 'fr'].includes(language)
        ? { language: language as 'en' | 'rw' | 'fr' }
        : {}),
      ...(typeof themePreference === 'string' &&
      ['light', 'dark', 'system'].includes(themePreference)
        ? { themePreference }
        : {}),
      ...(typeof vaultEncryptionEnabled === 'boolean' ? { vaultEncryptionEnabled } : {}),
      ...(typeof budgetAlertThreshold === 'number' &&
      budgetAlertThreshold >= 10 &&
      budgetAlertThreshold <= 100
        ? { budgetAlertThreshold: Math.round(budgetAlertThreshold) }
        : {}),
      ...(typeof weeklyDigestEnabled === 'boolean' ? { weeklyDigestEnabled } : {}),
      ...(typeof dailyCheckinEnabled === 'boolean' ? { dailyCheckinEnabled } : {}),
      ...(typeof dailyReminderTime === 'string' && /^\d{2}:\d{2}$/.test(dailyReminderTime)
        ? { dailyReminderTime }
        : {}),
      ...(typeof weeklyReviewFrequency === 'string' &&
      ['weekly', 'biweekly', 'off'].includes(weeklyReviewFrequency)
        ? { weeklyReviewFrequency: weeklyReviewFrequency as 'weekly' | 'biweekly' | 'off' }
        : {}),
      ...(typeof weeklyReviewDay === 'number' &&
      Number.isInteger(weeklyReviewDay) &&
      weeklyReviewDay >= 0 &&
      weeklyReviewDay <= 6
        ? { weeklyReviewDay }
        : {}),
      ...(typeof smartRemindersEnabled === 'boolean' ? { smartRemindersEnabled } : {}),
    });

    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update user profile.');
  }
});

app.patch('/api/household', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const { name, baseCurrency, monthlyIncomeTarget } = req.body ?? {};
    const updated = await updateHouseholdSettings(uid, email, householdId, {
      ...(typeof name === 'string' && name.trim() ? { name: name.trim().slice(0, 80) } : {}),
      ...(typeof baseCurrency === 'string' ? { baseCurrency: baseCurrency.slice(0, 6) } : {}),
      ...(typeof monthlyIncomeTarget === 'number' && Number.isFinite(monthlyIncomeTarget)
        ? { monthlyIncomeTarget: Math.max(0, monthlyIncomeTarget) }
        : {}),
    });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update household settings.');
  }
});

app.post('/api/household/members', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const { name, email: memberEmail, role, monthlyAllowance } = req.body ?? {};
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      typeof memberEmail !== 'string' ||
      !memberEmail.includes('@')
    ) {
      return res.status(400).json({ error: 'Valid name and email are required.' });
    }
    const validRoles: HouseholdRole[] = ['partner', 'member', 'viewer'];
    const safeRole: HouseholdRole = validRoles.includes(role) ? role : 'member';

    const created = await addHouseholdMember(uid, email, householdId, {
      name: name.slice(0, 60),
      email: memberEmail.slice(0, 120),
      role: safeRole,
      monthlyAllowance: Math.max(0, Number(monthlyAllowance) || 0),
    });
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Failed to invite household member.');
  }
});

app.patch('/api/household/members/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const memberId = parsePositiveInt(req.params.id);
    if (!memberId) {
      return res.status(400).json({ error: 'Invalid member ID.' });
    }
    const { role, monthlyAllowance, name } = req.body ?? {};
    const validRoles: HouseholdRole[] = ['partner', 'member', 'viewer'];
    const updated = await updateHouseholdMember(uid, email, householdId, memberId, {
      ...(validRoles.includes(role) ? { role } : {}),
      ...(typeof name === 'string' && name.trim() ? { name: name.slice(0, 60) } : {}),
      ...(monthlyAllowance !== undefined
        ? { monthlyAllowance: Math.max(0, Number(monthlyAllowance) || 0) }
        : {}),
    });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update household member.');
  }
});

app.delete('/api/household/members/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const memberId = parsePositiveInt(req.params.id);
    if (!memberId) {
      return res.status(400).json({ error: 'Invalid member ID.' });
    }
    const result = await deleteHouseholdMember(uid, email, householdId, memberId);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to remove household member.');
  }
});

app.post('/api/contributions', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const { targetType, goalId, accountId, amount, date, note } = req.body ?? {};
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      return res.status(400).json({ error: 'Positive contribution amount is required.' });
    }
    const safeTarget =
      targetType === 'shared_goal' || targetType === 'shared_expense'
        ? targetType
        : 'household_pool';
    const created = await recordContribution(uid, email, householdId, {
      targetType: safeTarget,
      goalId: parsePositiveInt(goalId),
      accountId: parsePositiveInt(accountId),
      amount: numAmount,
      date:
        typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
          ? date
          : new Date().toISOString().slice(0, 10),
      note: typeof note === 'string' ? note.slice(0, 300) : undefined,
    });
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Failed to record contribution.');
  }
});

app.post('/api/accounts', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const { name, institution, type, mask, balance, currency, isShared, encryptedNotes } =
      req.body ?? {};
    if (typeof name !== 'string' || !name.trim() || typeof institution !== 'string') {
      return res.status(400).json({ error: 'Account name and institution are required.' });
    }
    const allowedTypes = [
      'checking',
      'savings',
      'mobile_money',
      'digital_wallet',
      'cash',
      'credit',
      'investment',
    ];
    const safeType = allowedTypes.includes(type) ? type : 'checking';

    const created = await createAccount(uid, email, householdId, {
      name: name.slice(0, 80),
      institution: institution.trim().slice(0, 80) || 'Personal Bank',
      type: safeType,
      mask: typeof mask === 'string' ? mask.replace(/\D/g, '') : '0000',
      balance: Number.isFinite(Number(balance)) ? Number(balance) : 0,
      currency: typeof currency === 'string' ? currency.slice(0, 6) : 'RWF',
      isShared: typeof isShared === 'boolean' ? isShared : false,
      encryptedNotes: typeof encryptedNotes === 'string' ? encryptedNotes : null,
    });
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Failed to create financial account.');
  }
});

app.patch('/api/accounts/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const accountId = parsePositiveInt(req.params.id);
    if (!accountId) {
      return res.status(400).json({ error: 'Invalid account ID.' });
    }
    const { name, institution, balance, isShared, encryptedNotes } = req.body ?? {};
    const updated = await updateAccount(uid, email, householdId, accountId, {
      ...(typeof name === 'string' && name.trim() ? { name: name.slice(0, 80) } : {}),
      ...(typeof institution === 'string' && institution.trim()
        ? { institution: institution.slice(0, 80) }
        : {}),
      ...(balance !== undefined && Number.isFinite(Number(balance))
        ? { balance: Number(balance) }
        : {}),
      ...(typeof isShared === 'boolean' ? { isShared } : {}),
      ...(encryptedNotes !== undefined ? { encryptedNotes } : {}),
    });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update account.');
  }
});

app.delete('/api/accounts/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const accountId = parsePositiveInt(req.params.id);
    if (!accountId) {
      return res.status(400).json({ error: 'Invalid account ID.' });
    }
    const result = await deleteAccount(uid, email, householdId, accountId);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to delete account.');
  }
});

app.post('/api/categories', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const { name, type, color, monthlyLimit, scope } = req.body ?? {};
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Category name is required.' });
    }
    const created = await createCategory(uid, email, householdId, {
      name: name.slice(0, 50),
      type: type === 'income' ? 'income' : 'expense',
      color: typeof color === 'string' ? color.slice(0, 20) : '#059669',
      monthlyLimit: Math.max(0, Number(monthlyLimit) || 0),
      scope: scope === 'shared' ? 'shared' : 'personal',
    });
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Failed to create budget category.');
  }
});

app.patch('/api/categories/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const categoryId = parsePositiveInt(req.params.id);
    if (!categoryId) {
      return res.status(400).json({ error: 'Invalid category ID.' });
    }
    const { name, color, monthlyLimit, scope } = req.body ?? {};
    const updated = await updateCategory(uid, email, householdId, categoryId, {
      ...(typeof name === 'string' && name.trim() ? { name: name.slice(0, 50) } : {}),
      ...(typeof color === 'string' ? { color: color.slice(0, 20) } : {}),
      ...(monthlyLimit !== undefined
        ? { monthlyLimit: Math.max(0, Number(monthlyLimit) || 0) }
        : {}),
      ...(scope === 'personal' || scope === 'shared' ? { scope } : {}),
    });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update category.');
  }
});

app.delete('/api/categories/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const categoryId = parsePositiveInt(req.params.id);
    if (!categoryId) {
      return res.status(400).json({ error: 'Invalid category ID.' });
    }
    const result = await deleteCategory(uid, email, householdId, categoryId);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to delete category.');
  }
});

app.post('/api/transactions', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const {
      accountId,
      toAccountId,
      categoryId,
      type,
      amount,
      merchant,
      date,
      status,
      scope,
      isRecurring,
      recurrenceInterval,
      notes,
      isSummarized,
      summaryStartDate,
      summaryEndDate,
      deductFromSummaryId,
    } = req.body ?? {};

    const numAccountId = parsePositiveInt(accountId);
    const numToAccountId = parsePositiveInt(toAccountId);
    const numAmount = Number(amount);
    if (!numAccountId || !Number.isFinite(numAmount) || numAmount <= 0) {
      return res.status(400).json({ error: 'Valid account and positive amount are required.' });
    }
    if (typeof merchant !== 'string' || !merchant.trim()) {
      return res.status(400).json({ error: 'Merchant or description is required.' });
    }

    const safeType = ['expense', 'income', 'transfer'].includes(type) ? type : 'expense';
    if (safeType === 'transfer' && numToAccountId && numToAccountId === numAccountId) {
      return res.status(400).json({ error: 'Source and destination accounts must be different.' });
    }
    const safeDate =
      typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? date
        : new Date().toISOString().slice(0, 10);

    const created = await createTransaction(uid, email, householdId, {
      accountId: numAccountId,
      toAccountId: safeType === 'transfer' && numToAccountId ? numToAccountId : null,
      categoryId: parsePositiveInt(categoryId),
      type: safeType,
      amount: numAmount,
      merchant: merchant.slice(0, 100),
      date: safeDate,
      status: status === 'pending' ? 'pending' : 'cleared',
      scope: scope === 'shared' ? 'shared' : 'personal',
      isRecurring: Boolean(isRecurring),
      recurrenceInterval: typeof recurrenceInterval === 'string' ? recurrenceInterval : null,
      notes: typeof notes === 'string' ? notes.slice(0, 1000) : null,
      isSummarized: Boolean(isSummarized) && safeType === 'expense',
      summaryStartDate:
        typeof summaryStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(summaryStartDate)
          ? summaryStartDate
          : null,
      summaryEndDate:
        typeof summaryEndDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(summaryEndDate)
          ? summaryEndDate
          : null,
      deductFromSummaryId: parsePositiveInt(deductFromSummaryId),
    });
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Failed to record transaction.');
  }
});

app.post('/api/transactions/batch', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const { rows, markDailyCheckinDate } = req.body ?? {};
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'At least one transaction row is required.' });
    }
    const sanitized: BatchTransactionItemInput[] = [];
    for (const raw of rows.slice(0, 50)) {
      if (!raw || typeof raw !== 'object') continue;
      const numAccId = parsePositiveInt(raw.accountId);
      const numAmt = Number(raw.amount);
      const merchant = typeof raw.merchant === 'string' ? raw.merchant.trim().slice(0, 100) : '';
      const safeType =
        raw.type === 'income' || raw.type === 'transfer' ? raw.type : 'expense';
      const safeDate =
        typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date)
          ? raw.date
          : new Date().toISOString().slice(0, 10);
      if (!numAccId || !Number.isFinite(numAmt) || numAmt <= 0 || !merchant) {
        return res.status(400).json({
          error: 'Each row must include a valid account, positive amount, and description.',
        });
      }
      sanitized.push({
        accountId: numAccId,
        toAccountId: safeType === 'transfer' ? parsePositiveInt(raw.toAccountId) : null,
        categoryId: parsePositiveInt(raw.categoryId),
        type: safeType,
        amount: numAmt,
        merchant,
        date: safeDate,
        status: raw.status === 'pending' ? 'pending' : 'cleared',
        scope: raw.scope === 'shared' ? 'shared' : 'personal',
        notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 500) : null,
        deductFromSummaryId: parsePositiveInt(raw.deductFromSummaryId),
      });
    }
    const result = await createTransactionBatch(uid, email, householdId, sanitized, {
      markDailyCheckinDate:
        typeof markDailyCheckinDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(markDailyCheckinDate)
          ? markDailyCheckinDate
          : undefined,
    });
    res.status(201).json(result);
  } catch (error) {
    handleError(res, error, 'Failed to record batch transactions.');
  }
});

app.post('/api/templates', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const { name, type, accountId, toAccountId, categoryId, amount, merchant, notes, scope } =
      req.body ?? {};
    if (typeof name !== 'string' || !name.trim() || typeof merchant !== 'string' || !merchant.trim()) {
      return res.status(400).json({ error: 'Template name and description are required.' });
    }
    const safeType = type === 'income' || type === 'transfer' ? type : 'expense';
    const numAmt = Number(amount);
    const created = await createTransactionTemplate(uid, email, householdId, {
      name: name.slice(0, 60),
      type: safeType,
      accountId: parsePositiveInt(accountId),
      toAccountId: parsePositiveInt(toAccountId),
      categoryId: parsePositiveInt(categoryId),
      amount: Number.isFinite(numAmt) && numAmt > 0 ? numAmt : null,
      merchant: merchant.slice(0, 100),
      notes: typeof notes === 'string' ? notes.slice(0, 500) : null,
      scope: scope === 'shared' ? 'shared' : 'personal',
    });
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Failed to save transaction template.');
  }
});

app.post('/api/templates/:id/use', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const templateId = parsePositiveInt(req.params.id);
    if (!templateId) {
      return res.status(400).json({ error: 'Invalid template ID.' });
    }
    const updated = await bumpTemplateUsage(uid, email, householdId, templateId);
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update template usage.');
  }
});

app.delete('/api/templates/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const templateId = parsePositiveInt(req.params.id);
    if (!templateId) {
      return res.status(400).json({ error: 'Invalid template ID.' });
    }
    const result = await deleteTransactionTemplate(uid, email, householdId, templateId);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to delete transaction template.');
  }
});

app.post('/api/checkins/daily', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const { checkinDate, status, activityCount } = req.body ?? {};
    const safeDate =
      typeof checkinDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(checkinDate)
        ? checkinDate
        : new Date().toISOString().slice(0, 10);
    const safeStatus =
      status === 'recorded' || status === 'no_activity' || status === 'snoozed' || status === 'skipped'
        ? status
        : 'no_activity';
    const result = await recordDailyCheckin(uid, email, householdId, {
      checkinDate: safeDate,
      status: safeStatus,
      activityCount: typeof activityCount === 'number' && Number.isFinite(activityCount) ? activityCount : 0,
    });
    res.status(201).json(result);
  } catch (error) {
    handleError(res, error, 'Failed to save daily check-in.');
  }
});

app.post('/api/reconciliation/verify-account', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const {
      accountId,
      actualBalance,
      resolution,
      summaryStartDate,
      summaryEndDate,
      categoryId,
      merchant,
      notes,
    } = req.body ?? {};
    const numAccountId = parsePositiveInt(accountId);
    const numActual = Number(actualBalance);
    if (!numAccountId || !Number.isFinite(numActual)) {
      return res.status(400).json({ error: 'Valid account and actual balance are required.' });
    }
    const safeResolution =
      resolution === 'balance_adjustment' || resolution === 'summarized_expense'
        ? resolution
        : 'verify_only';
    const result = await verifyAccountBalanceWithAdjustment(uid, email, householdId, {
      accountId: numAccountId,
      actualBalance: numActual,
      resolution: safeResolution,
      summaryStartDate:
        typeof summaryStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(summaryStartDate)
          ? summaryStartDate
          : undefined,
      summaryEndDate:
        typeof summaryEndDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(summaryEndDate)
          ? summaryEndDate
          : undefined,
      categoryId: parsePositiveInt(categoryId),
      merchant: typeof merchant === 'string' ? merchant.slice(0, 100) : undefined,
      notes: typeof notes === 'string' ? notes.slice(0, 500) : null,
    });
    res.status(201).json(result);
  } catch (error) {
    handleError(res, error, 'Failed to verify account balance.');
  }
});

app.post('/api/reconciliation/complete', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const {
      weekStart,
      weekEnd,
      status,
      recordedIncomeTotal,
      recordedExpenseTotal,
      accountChecks,
      differenceTotal,
      notes,
    } = req.body ?? {};
    const todayIso = new Date().toISOString().slice(0, 10);
    const safeWeekStart =
      typeof weekStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(weekStart) ? weekStart : todayIso;
    const safeWeekEnd =
      typeof weekEnd === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(weekEnd) ? weekEnd : todayIso;
    const safeStatus = status === 'skipped' ? 'skipped' : 'completed';
    const result = await completeWeeklyReconciliation(uid, email, householdId, {
      weekStart: safeWeekStart,
      weekEnd: safeWeekEnd,
      status: safeStatus,
      recordedIncomeTotal: Number(recordedIncomeTotal) || 0,
      recordedExpenseTotal: Number(recordedExpenseTotal) || 0,
      accountChecks: Array.isArray(accountChecks) ? accountChecks.slice(0, 50) : [],
      differenceTotal: Number(differenceTotal) || 0,
      notes: typeof notes === 'string' ? notes.slice(0, 500) : null,
    });
    res.status(201).json(result);
  } catch (error) {
    handleError(res, error, 'Failed to save weekly review.');
  }
});

app.patch('/api/transactions/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const txId = parsePositiveInt(req.params.id);
    if (!txId) {
      return res.status(400).json({ error: 'Invalid transaction ID.' });
    }
    const {
      accountId,
      toAccountId,
      categoryId,
      type,
      amount,
      merchant,
      date,
      status,
      scope,
      isRecurring,
      recurrenceInterval,
      notes,
    } = req.body ?? {};

    const numAccountId = parsePositiveInt(accountId);
    const numToAccountId = parsePositiveInt(toAccountId);
    const numAmount = Number(amount);
    if (!numAccountId || !Number.isFinite(numAmount) || numAmount <= 0) {
      return res.status(400).json({ error: 'Valid account and positive amount are required.' });
    }
    if (typeof merchant !== 'string' || !merchant.trim()) {
      return res.status(400).json({ error: 'Merchant or description is required.' });
    }
    const safeType = ['expense', 'income', 'transfer'].includes(type) ? type : 'expense';
    if (safeType === 'transfer' && numToAccountId && numToAccountId === numAccountId) {
      return res.status(400).json({ error: 'Source and destination accounts must be different.' });
    }
    const safeDate =
      typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? date
        : new Date().toISOString().slice(0, 10);

    const updated = await updateTransaction(uid, email, householdId, txId, {
      accountId: numAccountId,
      toAccountId: safeType === 'transfer' && numToAccountId ? numToAccountId : null,
      categoryId: parsePositiveInt(categoryId),
      type: safeType,
      amount: numAmount,
      merchant: merchant.slice(0, 100),
      date: safeDate,
      status: status === 'pending' ? 'pending' : 'cleared',
      scope: scope === 'shared' ? 'shared' : 'personal',
      isRecurring: Boolean(isRecurring),
      recurrenceInterval: typeof recurrenceInterval === 'string' ? recurrenceInterval : null,
      notes: typeof notes === 'string' ? notes.slice(0, 1000) : null,
    });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update transaction.');
  }
});

app.post('/api/transactions/:id/clear', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const txId = parsePositiveInt(req.params.id);
    if (!txId) {
      return res.status(400).json({ error: 'Invalid transaction ID.' });
    }
    const updated = await clearPendingTransaction(uid, email, householdId, txId);
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to mark transaction as cleared.');
  }
});

app.delete('/api/transactions/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const txId = parsePositiveInt(req.params.id);
    if (!txId) {
      return res.status(400).json({ error: 'Invalid transaction ID.' });
    }
    const result = await deleteTransaction(uid, email, householdId, txId);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to delete transaction.');
  }
});

app.post('/api/goals', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const { title, targetAmount, currentAmount, targetDate, priority, scope, linkedAccountId } =
      req.body ?? {};
    if (typeof title !== 'string' || !title.trim() || !(Number(targetAmount) > 0)) {
      return res.status(400).json({ error: 'Goal title and positive target amount required.' });
    }
    const created = await createGoal(uid, email, householdId, {
      title: title.slice(0, 80),
      targetAmount: Number(targetAmount),
      currentAmount: Math.max(0, Number(currentAmount) || 0),
      targetDate:
        typeof targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(targetDate)
          ? targetDate
          : new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10),
      priority: ['high', 'medium', 'low'].includes(priority) ? priority : 'medium',
      scope: scope === 'shared' ? 'shared' : 'personal',
      linkedAccountId: parsePositiveInt(linkedAccountId),
    });
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Failed to create savings goal.');
  }
});

app.post('/api/goals/:id/contribute', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const goalId = parsePositiveInt(req.params.id);
    const amount = Number(req.body?.amount);
    if (!goalId || !Number.isFinite(amount) || amount === 0) {
      return res.status(400).json({ error: 'Valid goal ID and non-zero amount required.' });
    }
    const updated = await contributeToGoal(uid, email, householdId, goalId, amount);
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update savings goal.');
  }
});

app.delete('/api/goals/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const goalId = parsePositiveInt(req.params.id);
    if (!goalId) {
      return res.status(400).json({ error: 'Invalid goal ID.' });
    }
    const result = await deleteGoal(uid, email, householdId, goalId);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to delete savings goal.');
  }
});

app.post('/api/bills', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const {
      title,
      kind,
      frequency,
      vendor,
      amount,
      dueDay,
      nextDueDate,
      reminderDaysBefore,
      categoryId,
      accountId,
      autopay,
      scope,
    } = req.body ?? {};
    if (typeof title !== 'string' || !title.trim() || !(Number(amount) > 0)) {
      return res.status(400).json({ error: 'Bill title and positive amount required.' });
    }
    const allowedFreq = ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'];
    const created = await createBill(uid, email, householdId, {
      title: title.slice(0, 80),
      kind: kind === 'subscription' ? 'subscription' : 'bill',
      frequency: allowedFreq.includes(frequency) ? frequency : 'monthly',
      vendor: typeof vendor === 'string' ? vendor.slice(0, 80) : null,
      amount: Number(amount),
      dueDay: Number(dueDay) || 1,
      nextDueDate:
        typeof nextDueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(nextDueDate)
          ? nextDueDate
          : null,
      reminderDaysBefore:
        reminderDaysBefore !== undefined ? Number(reminderDaysBefore) : 3,
      categoryId: parsePositiveInt(categoryId),
      accountId: parsePositiveInt(accountId),
      autopay: Boolean(autopay),
      scope: scope === 'shared' ? 'shared' : 'personal',
    });
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Failed to create recurring bill.');
  }
});

app.patch('/api/bills/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const billId = parsePositiveInt(req.params.id);
    if (!billId) {
      return res.status(400).json({ error: 'Invalid bill ID.' });
    }
    const {
      title,
      kind,
      frequency,
      vendor,
      amount,
      dueDay,
      nextDueDate,
      reminderDaysBefore,
      categoryId,
      accountId,
      isActive,
      autopay,
      scope,
    } = req.body ?? {};
    const allowedFreq = ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'];
    const updated = await updateBill(uid, email, householdId, billId, {
      ...(typeof title === 'string' && title.trim() ? { title: title.slice(0, 80) } : {}),
      ...(kind === 'bill' || kind === 'subscription' ? { kind } : {}),
      ...(allowedFreq.includes(frequency) ? { frequency } : {}),
      ...(vendor !== undefined ? { vendor: typeof vendor === 'string' ? vendor.slice(0, 80) : null } : {}),
      ...(amount !== undefined && Number(amount) > 0 ? { amount: Number(amount) } : {}),
      ...(dueDay !== undefined ? { dueDay: Number(dueDay) } : {}),
      ...(nextDueDate !== undefined
        ? {
            nextDueDate:
              typeof nextDueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(nextDueDate)
                ? nextDueDate
                : null,
          }
        : {}),
      ...(reminderDaysBefore !== undefined ? { reminderDaysBefore: Number(reminderDaysBefore) } : {}),
      ...(categoryId !== undefined ? { categoryId: parsePositiveInt(categoryId) } : {}),
      ...(accountId !== undefined ? { accountId: parsePositiveInt(accountId) } : {}),
      ...(typeof isActive === 'boolean' ? { isActive } : {}),
      ...(typeof autopay === 'boolean' ? { autopay } : {}),
      ...(scope === 'personal' || scope === 'shared' ? { scope } : {}),
    });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update recurring bill or subscription.');
  }
});

app.post('/api/bills/:id/toggle-paid', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const billId = parsePositiveInt(req.params.id);
    const monthKey =
      typeof req.body?.monthKey === 'string' && /^\d{4}-\d{2}$/.test(req.body.monthKey)
        ? req.body.monthKey
        : new Date().toISOString().slice(0, 7);
    if (!billId) {
      return res.status(400).json({ error: 'Invalid bill ID.' });
    }
    const updated = await markBillPaid(uid, email, householdId, billId, monthKey);
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update bill payment status.');
  }
});

app.delete('/api/bills/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const billId = parsePositiveInt(req.params.id);
    if (!billId) {
      return res.status(400).json({ error: 'Invalid bill ID.' });
    }
    const result = await deleteBill(uid, email, householdId, billId);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to delete bill.');
  }
});

// Contacts Management
app.post('/api/contacts', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const { name, email: cEmail, phone, whatsapp, relationship, preferredChannel, scope, notes } =
      req.body ?? {};
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Contact name is required.' });
    }
    const created = await createContact(uid, email, householdId, {
      name: name.slice(0, 80),
      email: typeof cEmail === 'string' ? cEmail.slice(0, 120) : null,
      phone: typeof phone === 'string' ? phone.slice(0, 40) : null,
      whatsapp: typeof whatsapp === 'string' ? whatsapp.slice(0, 40) : null,
      relationship: typeof relationship === 'string' ? relationship.slice(0, 30) : 'friend',
      preferredChannel: ['whatsapp', 'sms', 'email'].includes(preferredChannel)
        ? preferredChannel
        : 'whatsapp',
      scope: scope === 'shared' ? 'shared' : 'personal',
      notes: typeof notes === 'string' ? notes.slice(0, 500) : null,
    });
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Failed to create contact.');
  }
});

app.patch('/api/contacts/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const contactId = parsePositiveInt(req.params.id);
    if (!contactId) {
      return res.status(400).json({ error: 'Invalid contact ID.' });
    }
    const { name, email: cEmail, phone, whatsapp, relationship, preferredChannel, scope, notes } =
      req.body ?? {};
    const updated = await updateContact(uid, email, householdId, contactId, {
      ...(typeof name === 'string' && name.trim() ? { name: name.slice(0, 80) } : {}),
      ...(cEmail !== undefined ? { email: typeof cEmail === 'string' ? cEmail.slice(0, 120) : null } : {}),
      ...(phone !== undefined ? { phone: typeof phone === 'string' ? phone.slice(0, 40) : null } : {}),
      ...(whatsapp !== undefined
        ? { whatsapp: typeof whatsapp === 'string' ? whatsapp.slice(0, 40) : null }
        : {}),
      ...(typeof relationship === 'string' ? { relationship: relationship.slice(0, 30) } : {}),
      ...(preferredChannel && ['whatsapp', 'sms', 'email'].includes(preferredChannel)
        ? { preferredChannel }
        : {}),
      ...(scope === 'personal' || scope === 'shared' ? { scope } : {}),
      ...(notes !== undefined ? { notes: typeof notes === 'string' ? notes.slice(0, 500) : null } : {}),
    });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update contact.');
  }
});

app.delete('/api/contacts/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const contactId = parsePositiveInt(req.params.id);
    if (!contactId) {
      return res.status(400).json({ error: 'Invalid contact ID.' });
    }
    const result = await deleteContact(uid, email, householdId, contactId);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to delete contact.');
  }
});

// Debts, Agreements, Installments & Repayments
app.post('/api/debts', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const {
      contactId,
      title,
      direction,
      principalAmount,
      currency,
      interestRatePct,
      agreementTerms,
      agreementDate,
      dueDate,
      installmentCount,
      installmentFrequency,
      linkedAccountId,
      scope,
      notes,
    } = req.body ?? {};
    const numContactId = parsePositiveInt(contactId);
    const numPrincipal = Number(principalAmount);
    if (
      !numContactId ||
      typeof title !== 'string' ||
      !title.trim() ||
      !Number.isFinite(numPrincipal) ||
      numPrincipal <= 0
    ) {
      return res.status(400).json({ error: 'Contact, title, and positive principal amount are required.' });
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    const allowedFreq = ['one_time', 'weekly', 'biweekly', 'monthly', 'custom'];
    const created = await createDebt(uid, email, householdId, {
      contactId: numContactId,
      title: title.slice(0, 100),
      direction: direction === 'owed_to_me' ? 'owed_to_me' : 'owed_by_me',
      principalAmount: numPrincipal,
      currency: typeof currency === 'string' ? currency.slice(0, 6) : 'RWF',
      interestRatePct: Number(interestRatePct) || 0,
      agreementTerms: typeof agreementTerms === 'string' ? agreementTerms.slice(0, 2000) : null,
      agreementDate:
        typeof agreementDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(agreementDate)
          ? agreementDate
          : todayIso,
      dueDate:
        typeof dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dueDate)
          ? dueDate
          : todayIso,
      installmentCount: Number(installmentCount) || 1,
      installmentFrequency: allowedFreq.includes(installmentFrequency)
        ? installmentFrequency
        : 'one_time',
      linkedAccountId: parsePositiveInt(linkedAccountId),
      scope: scope === 'shared' ? 'shared' : 'personal',
      notes: typeof notes === 'string' ? notes.slice(0, 1000) : null,
    });
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Failed to create debt agreement.');
  }
});

app.patch('/api/debts/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const debtId = parsePositiveInt(req.params.id);
    if (!debtId) {
      return res.status(400).json({ error: 'Invalid debt ID.' });
    }
    const {
      contactId,
      title,
      direction,
      principalAmount,
      currency,
      agreementDate,
      agreementTerms,
      dueDate,
      interestRatePct,
      linkedAccountId,
      scope,
      notes,
      status,
    } = req.body ?? {};
    if (
      status !== undefined &&
      !['active', 'partially_paid', 'settled', 'overdue'].includes(String(status))
    ) {
      return res.status(400).json({ error: 'Invalid debt status.' });
    }
    const parsedContactId = parsePositiveInt(contactId);
    const updated = await updateDebt(uid, email, householdId, debtId, {
      ...(parsedContactId ? { contactId: parsedContactId } : {}),
      ...(typeof title === 'string' && title.trim() ? { title: title.slice(0, 100) } : {}),
      ...(direction === 'owed_by_me' || direction === 'owed_to_me' ? { direction } : {}),
      ...(principalAmount !== undefined && Number(principalAmount) > 0
        ? { principalAmount: Number(principalAmount) }
        : {}),
      ...(typeof currency === 'string' && currency.trim()
        ? { currency: currency.slice(0, 6) }
        : {}),
      ...(typeof agreementDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(agreementDate)
        ? { agreementDate }
        : {}),
      ...(agreementTerms !== undefined
        ? { agreementTerms: typeof agreementTerms === 'string' ? agreementTerms.slice(0, 2000) : null }
        : {}),
      ...(typeof dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? { dueDate } : {}),
      ...(interestRatePct !== undefined ? { interestRatePct: Number(interestRatePct) || 0 } : {}),
      ...(linkedAccountId !== undefined
        ? { linkedAccountId: parsePositiveInt(linkedAccountId) }
        : {}),
      ...(scope === 'personal' || scope === 'shared' ? { scope } : {}),
      ...(notes !== undefined ? { notes: typeof notes === 'string' ? notes.slice(0, 1000) : null } : {}),
      ...(typeof status === 'string' ? { status } : {}),
    });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update debt agreement.');
  }
});

app.delete('/api/debts/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const debtId = parsePositiveInt(req.params.id);
    if (!debtId) {
      return res.status(400).json({ error: 'Invalid debt ID.' });
    }
    const result = await deleteDebt(uid, email, householdId, debtId);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to delete debt record.');
  }
});

app.post('/api/debts/:id/payments', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const debtId = parsePositiveInt(req.params.id);
    const { amount, paymentDate, method, installmentId, accountId, notes, recordLedgerTransaction } =
      req.body ?? {};
    const numAmount = Number(amount);
    if (!debtId || !Number.isFinite(numAmount) || numAmount <= 0) {
      return res.status(400).json({ error: 'Valid debt ID and positive repayment amount required.' });
    }
    const created = await recordDebtPayment(uid, email, householdId, debtId, {
      amount: numAmount,
      paymentDate:
        typeof paymentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(paymentDate)
          ? paymentDate
          : new Date().toISOString().slice(0, 10),
      method: typeof method === 'string' ? method.slice(0, 30) : 'bank_transfer',
      installmentId: parsePositiveInt(installmentId),
      accountId: parsePositiveInt(accountId),
      notes: typeof notes === 'string' ? notes.slice(0, 500) : null,
      recordLedgerTransaction: recordLedgerTransaction !== false,
    });
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Failed to record debt repayment.');
  }
});

app.delete('/api/debts/:id/payments/:paymentId', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const debtId = parsePositiveInt(req.params.id);
    const paymentId = parsePositiveInt(req.params.paymentId);
    if (!debtId || !paymentId) {
      return res.status(400).json({ error: 'Invalid debt or payment ID.' });
    }
    const result = await deleteDebtPayment(uid, email, householdId, debtId, paymentId);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to delete debt repayment.');
  }
});

// AI Repayment Message Drafts (WhatsApp, SMS, Email — Approval Required)
app.post('/api/debts/:id/repayment-drafts', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const debtId = parsePositiveInt(req.params.id);
    if (!debtId) {
      return res.status(400).json({ error: 'Invalid debt ID.' });
    }
    const { channel, tone, customContext, language } = req.body ?? {};
    const safeChannel = channel === 'sms' || channel === 'email' ? channel : 'whatsapp';
    const safeTone = ['friendly', 'neutral', 'firm', 'thank_you'].includes(tone) ? tone : 'friendly';
    const safeLang: SupportedAiLanguage | undefined =
      language === 'en' || language === 'rw' || language === 'fr' ? language : undefined;
    const draft = await createAiRepaymentDraft(uid, email, householdId, debtId, {
      channel: safeChannel,
      tone: safeTone,
      customContext: typeof customContext === 'string' ? customContext.slice(0, 400) : undefined,
      language: safeLang,
    });
    res.status(201).json(draft);
  } catch (error) {
    handleError(res, error, 'Failed to draft AI repayment message.');
  }
});

app.patch('/api/repayment-drafts/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const draftId = parsePositiveInt(req.params.id);
    if (!draftId) {
      return res.status(400).json({ error: 'Invalid message draft ID.' });
    }
    const { subject, messageBody } = req.body ?? {};
    const updated = await updateRepaymentDraftContent(uid, email, householdId, draftId, {
      ...(subject !== undefined ? { subject: typeof subject === 'string' ? subject.slice(0, 150) : null } : {}),
      ...(typeof messageBody === 'string' && messageBody.trim()
        ? { messageBody: messageBody.slice(0, 3000) }
        : {}),
    });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update message draft.');
  }
});

app.post('/api/repayment-drafts/:id/approve', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const draftId = parsePositiveInt(req.params.id);
    if (!draftId) {
      return res.status(400).json({ error: 'Invalid message draft ID.' });
    }
    const updated = await approveRepaymentDraft(uid, email, householdId, draftId);
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to approve message draft.');
  }
});

app.post('/api/repayment-drafts/:id/mark-shared', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const draftId = parsePositiveInt(req.params.id);
    if (!draftId) {
      return res.status(400).json({ error: 'Invalid message draft ID.' });
    }
    const updated = await markRepaymentDraftShared(uid, email, householdId, draftId);
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to mark message draft as shared.');
  }
});

app.post('/api/repayment-drafts/:id/dismiss', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const draftId = parsePositiveInt(req.params.id);
    if (!draftId) {
      return res.status(400).json({ error: 'Invalid message draft ID.' });
    }
    const updated = await dismissRepaymentDraft(uid, email, householdId, draftId);
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to dismiss message draft.');
  }
});

// Money Reservations (reduce available funds, never actual account balances)
app.post('/api/reservations', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const {
      accountId,
      title,
      purpose,
      amount,
      dueDate,
      linkedDebtId,
      linkedGoalId,
      linkedBillId,
      scope,
      notes,
    } = req.body ?? {};
    const numAccId = parsePositiveInt(accountId);
    const numAmt = Number(amount);
    if (
      !numAccId ||
      typeof title !== 'string' ||
      !title.trim() ||
      !Number.isFinite(numAmt) ||
      numAmt <= 0
    ) {
      return res.status(400).json({ error: 'Account, title, and positive reservation amount required.' });
    }
    const allowedPurpose = ['rent', 'fees', 'repayment', 'goal', 'taxes', 'other'];
    const created = await createReservation(uid, email, householdId, {
      accountId: numAccId,
      title: title.slice(0, 100),
      purpose: allowedPurpose.includes(purpose) ? purpose : 'other',
      amount: numAmt,
      dueDate:
        typeof dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : null,
      linkedDebtId: parsePositiveInt(linkedDebtId),
      linkedGoalId: parsePositiveInt(linkedGoalId),
      linkedBillId: parsePositiveInt(linkedBillId),
      scope: scope === 'shared' ? 'shared' : 'personal',
      notes: typeof notes === 'string' ? notes.slice(0, 500) : null,
    });
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Failed to create money reservation.');
  }
});

app.patch('/api/reservations/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const resId = parsePositiveInt(req.params.id);
    if (!resId) {
      return res.status(400).json({ error: 'Invalid reservation ID.' });
    }
    const { title, purpose, amount, dueDate, status, notes, recordPaymentTransaction } =
      req.body ?? {};
    if (
      purpose !== undefined &&
      !['rent', 'fees', 'repayment', 'goal', 'taxes', 'other'].includes(String(purpose))
    ) {
      return res.status(400).json({ error: 'Invalid reservation purpose.' });
    }
    const updated = await updateReservation(uid, email, householdId, resId, {
      ...(typeof title === 'string' && title.trim() ? { title: title.slice(0, 100) } : {}),
      ...(typeof purpose === 'string' ? { purpose } : {}),
      ...(amount !== undefined && Number(amount) > 0 ? { amount: Number(amount) } : {}),
      ...(dueDate !== undefined
        ? { dueDate: typeof dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : null }
        : {}),
      ...(status && ['active', 'released', 'fulfilled'].includes(status) ? { status } : {}),
      ...(notes !== undefined ? { notes: typeof notes === 'string' ? notes.slice(0, 500) : null } : {}),
      recordPaymentTransaction: Boolean(recordPaymentTransaction),
    });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update reservation.');
  }
});

app.delete('/api/reservations/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const resId = parsePositiveInt(req.params.id);
    if (!resId) {
      return res.status(400).json({ error: 'Invalid reservation ID.' });
    }
    const result = await deleteReservation(uid, email, householdId, resId);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to delete reservation.');
  }
});

// Reminders & Notifications
app.post('/api/reminders', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const {
      title,
      dueDate,
      reminderDate,
      category,
      amount,
      linkedBillId,
      linkedDebtId,
      linkedReservationId,
      scope,
      notes,
    } = req.body ?? {};
    if (typeof title !== 'string' || !title.trim() || typeof dueDate !== 'string') {
      return res.status(400).json({ error: 'Reminder title and due date are required.' });
    }
    const created = await createReminder(uid, email, householdId, {
      title: title.slice(0, 100),
      dueDate: /^\d{4}-\d{2}-\d{2}$/.test(dueDate)
        ? dueDate
        : new Date().toISOString().slice(0, 10),
      reminderDate:
        typeof reminderDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(reminderDate)
          ? reminderDate
          : dueDate,
      category: typeof category === 'string' ? category.slice(0, 30) : 'custom',
      amount: amount ? Number(amount) : null,
      linkedBillId: parsePositiveInt(linkedBillId),
      linkedDebtId: parsePositiveInt(linkedDebtId),
      linkedReservationId: parsePositiveInt(linkedReservationId),
      scope: scope === 'shared' ? 'shared' : 'personal',
      notes: typeof notes === 'string' ? notes.slice(0, 500) : null,
    });
    res.status(201).json(created);
  } catch (error) {
    handleError(res, error, 'Failed to create reminder.');
  }
});

app.patch('/api/reminders/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const remId = parsePositiveInt(req.params.id);
    if (!remId) {
      return res.status(400).json({ error: 'Invalid reminder ID.' });
    }
    const { status, reminderDate, dueDate, title } = req.body ?? {};
    if (
      status !== undefined &&
      !['active', 'snoozed', 'completed', 'dismissed'].includes(String(status))
    ) {
      return res.status(400).json({ error: 'Invalid reminder status.' });
    }
    const updated = await updateReminder(uid, email, householdId, remId, {
      ...(typeof status === 'string' ? { status } : {}),
      ...(typeof reminderDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(reminderDate)
        ? { reminderDate }
        : {}),
      ...(typeof dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? { dueDate } : {}),
      ...(typeof title === 'string' && title.trim() ? { title: title.slice(0, 100) } : {}),
    });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update reminder.');
  }
});

app.delete('/api/reminders/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const remId = parsePositiveInt(req.params.id);
    if (!remId) {
      return res.status(400).json({ error: 'Invalid reminder ID.' });
    }
    const result = await deleteReminder(uid, email, householdId, remId);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to delete reminder.');
  }
});

app.patch('/api/notifications/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const notifId = parsePositiveInt(req.params.id);
    if (!notifId) {
      return res.status(400).json({ error: 'Invalid notification ID.' });
    }
    const { isRead, dismissed } = req.body ?? {};
    const updated = await updateNotification(uid, email, householdId, notifId, {
      ...(typeof isRead === 'boolean' ? { isRead } : {}),
      ...(typeof dismissed === 'boolean' ? { dismissed } : {}),
    });
    res.json(updated);
  } catch (error) {
    handleError(res, error, 'Failed to update notification.');
  }
});

app.post('/api/notifications/read-all', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const result = await markAllNotificationsRead(uid, email, householdId);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to mark notifications as read.');
  }
});

// Imports & Document Storage
app.post('/api/imports/parse-pdf', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { base64Pdf, fileName } = req.body ?? {};
    if (typeof base64Pdf !== 'string' || !base64Pdf) {
      return res.status(400).json({ error: 'PDF content is required.' });
    }
    if (base64Pdf.length > 6 * 1024 * 1024) {
      return res.status(400).json({ error: 'PDF exceeds 4.5MB upload limit.' });
    }
    const rows = await parsePdfStatementWithGemini(
      base64Pdf,
      typeof fileName === 'string' ? fileName.slice(0, 120) : 'statement.pdf'
    );
    res.json({ rows });
  } catch (error) {
    console.error('PDF parsing error:', error);
    const status = error instanceof AiServiceError ? error.status : 502;
    const msg =
      error instanceof Error
        ? error.message
        : 'Unable to extract transactions from this PDF statement.';
    res.status(status).json({ error: msg });
  }
});

app.post('/api/imports/commit', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const { fileName, format, accountId, scope, allowDuplicates, rows } = req.body ?? {};
    const parsedAccountId = parsePositiveInt(accountId);
    if (!parsedAccountId || !Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'Target account and non-empty rows required.' });
    }
    if (rows.length > 2000) {
      return res.status(400).json({ error: 'Import batch cannot exceed 2,000 rows.' });
    }
    const sanitizedRows: {
      date: string;
      merchant: string;
      amount: number;
      type: 'expense' | 'income' | 'transfer';
      categoryId?: number | null;
      notes?: string;
    }[] = [];
    for (const rawRow of rows) {
      if (!rawRow || typeof rawRow !== 'object' || Array.isArray(rawRow)) {
        return res.status(400).json({ error: 'Each imported row must be a valid transaction object.' });
      }
      const r = rawRow as Record<string, unknown>;
      const numAmt = Number(r.amount);
      if (
        typeof r.date !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(r.date) ||
        typeof r.merchant !== 'string' ||
        !r.merchant.trim() ||
        !Number.isFinite(numAmt) ||
        numAmt <= 0 ||
        (r.type !== 'expense' && r.type !== 'income' && r.type !== 'transfer')
      ) {
        return res.status(400).json({
          error: 'Each imported row must include a valid YYYY-MM-DD date, type, description, and positive amount.',
        });
      }
      sanitizedRows.push({
        date: r.date,
        merchant: r.merchant.trim().slice(0, 100),
        amount: Math.abs(numAmt),
        type: r.type,
        categoryId: parsePositiveInt(r.categoryId),
        notes: typeof r.notes === 'string' ? r.notes.slice(0, 500) : undefined,
      });
    }
    const batch = await commitImportBatch(uid, email, householdId, {
      fileName: typeof fileName === 'string' ? fileName : 'import',
      format: format === 'excel' || format === 'pdf' ? format : 'csv',
      accountId: parsedAccountId,
      scope: scope === 'shared' ? 'shared' : 'personal',
      allowDuplicates: Boolean(allowDuplicates),
      rows: sanitizedRows,
    });
    res.status(201).json(batch);
  } catch (error) {
    handleError(res, error, 'Failed to commit imported transactions.');
  }
});

const ALLOWED_DOCUMENT_MIME_TYPES = new Set([
  'application/pdf',
  'text/csv',
  'text/plain',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/json',
  'application/octet-stream',
]);

app.post('/api/documents', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const {
      title,
      fileName,
      mimeType,
      sizeBytes,
      docType,
      scope,
      contentBase64,
      linkedTransactionId,
      linkedDebtId,
    } = req.body ?? {};
    if (typeof fileName !== 'string' || typeof contentBase64 !== 'string' || !contentBase64) {
      return res.status(400).json({ error: 'File name and document content are required.' });
    }
    if (contentBase64.length > 6 * 1024 * 1024) {
      return res.status(400).json({ error: 'Document size exceeds 4.5MB limit.' });
    }
    const safeMimeType =
      typeof mimeType === 'string' && ALLOWED_DOCUMENT_MIME_TYPES.has(mimeType.toLowerCase())
        ? mimeType.toLowerCase()
        : 'application/octet-stream';
    const doc = await saveDocument(uid, email, householdId, {
      title: typeof title === 'string' && title.trim() ? title : fileName,
      fileName: fileName.replace(/[/\\]/g, '_'),
      mimeType: safeMimeType,
      sizeBytes: Number(sizeBytes) || 0,
      docType: typeof docType === 'string' ? docType : 'statement',
      scope: scope === 'shared' ? 'shared' : 'personal',
      contentBase64,
      linkedTransactionId: parsePositiveInt(linkedTransactionId),
      linkedDebtId: parsePositiveInt(linkedDebtId),
    });
    res.status(201).json(doc);
  } catch (error) {
    handleError(res, error, 'Failed to store document.');
  }
});

app.get('/api/documents/:id/download', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const docId = parsePositiveInt(req.params.id);
    if (!docId) {
      return res.status(400).json({ error: 'Invalid document ID.' });
    }
    const doc = await getDocumentDownload(uid, email, householdId, docId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.json(doc);
  } catch (error) {
    handleError(res, error, 'Failed to download document.');
  }
});

app.delete('/api/documents/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const docId = parsePositiveInt(req.params.id);
    if (!docId) {
      return res.status(400).json({ error: 'Invalid document ID.' });
    }
    const result = await deleteDocument(uid, email, householdId, docId);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to delete document.');
  }
});

// AI Financial Assistant & Action Drafts
app.post('/api/assistant/chat', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const { message, language, currency } = req.body ?? {};
    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'Please enter a financial question.' });
    }
    const safeLang: SupportedAiLanguage | undefined =
      language === 'en' || language === 'rw' || language === 'fr' ? language : undefined;
    const safeCurrency: string | undefined =
      typeof currency === 'string' && currency.trim()
        ? currency.trim().toUpperCase().slice(0, 6)
        : undefined;
    const result = await runAiAssistantChat(
      uid,
      email,
      householdId,
      message.slice(0, 2000),
      safeLang,
      safeCurrency
    );
    res.json(result);
  } catch (error) {
    handleError(res, error, 'AI assistant could not process your request.');
  }
});

app.post('/api/assistant/drafts/:id/confirm', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const draftId = parsePositiveInt(req.params.id);
    if (!draftId) {
      return res.status(400).json({ error: 'Invalid draft ID.' });
    }
    const resolved = await confirmAiDraft(uid, email, householdId, draftId);
    res.json(resolved);
  } catch (error) {
    handleError(res, error, 'Failed to confirm action draft.');
  }
});

app.post('/api/assistant/drafts/:id/dismiss', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const draftId = parsePositiveInt(req.params.id);
    if (!draftId) {
      return res.status(400).json({ error: 'Invalid draft ID.' });
    }
    const resolved = await dismissAiDraft(uid, email, householdId, draftId);
    res.json(resolved);
  } catch (error) {
    handleError(res, error, 'Failed to dismiss action draft.');
  }
});

app.delete('/api/assistant/history', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uid, email, householdId } = getIdentity(req);
    const result = await clearAiHistory(uid, email, householdId);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Failed to clear assistant history.');
  }
});

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MoPlaSc server listening on port ${PORT}`);
  });
}

startServer();

import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  accounts,
  bills,
  categories,
  contacts,
  debtInstallments,
  debtPayments,
  debts,
  notifications,
  reminders,
  repaymentMessageDrafts,
  reservations,
  savingsGoals,
  transactions,
} from './schema.ts';
import {
  canAccessAccount,
  canAccessScopedRecord,
  hasPermission,
} from '../middleware/policies.ts';
import {
  AiServiceError,
  generateRepaymentMessageDraft,
  type SupportedAiLanguage,
} from '../lib/gemini-assistant.ts';
import { convertCurrency } from '../lib/currency.ts';
import { getOrCreateUserAndWorkspace, PolicyError } from './repository.ts';
import {
  type AuditContext,
  bumpHouseholdSyncVersion,
  recordAuditLog,
} from './sync-repository.ts';
import type { InstallmentFrequency } from '../types/finance.ts';

function toMoneyString(value: number): string {
  return value.toFixed(2);
}

function parseMoney(value: string | number | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function computeBalanceDelta(accountType: string, txType: string, amount: number): number {
  if (accountType === 'credit') {
    if (txType === 'expense') return amount;
    if (txType === 'income') return -amount;
    return 0;
  }
  if (txType === 'income') return amount;
  if (txType === 'expense') return -amount;
  return 0;
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addMonthsIso(isoDate: string, months: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months);
  if (d.getUTCDate() < day) {
    d.setUTCDate(0);
  }
  return d.toISOString().slice(0, 10);
}

export function buildInstallmentSchedule(
  principalAmount: number,
  agreementDate: string,
  dueDate: string,
  count: number,
  frequency: 'one_time' | 'weekly' | 'biweekly' | 'monthly' | 'custom'
): { installmentNumber: number; dueDate: string; amountDue: string }[] {
  const safeCount = frequency === 'one_time' ? 1 : Math.min(120, Math.max(1, Math.round(count)));
  const totalCents = Math.round(principalAmount * 100);
  const baseCents = Math.floor(totalCents / safeCount);
  const remainderCents = totalCents - baseCents * safeCount;

  const schedule: { installmentNumber: number; dueDate: string; amountDue: string }[] = [];
  const startBase = dueDate || agreementDate;

  for (let i = 0; i < safeCount; i++) {
    let itemDate = startBase;
    if (safeCount > 1) {
      if (frequency === 'weekly') {
        itemDate = addDaysIso(startBase, i * 7);
      } else if (frequency === 'biweekly') {
        itemDate = addDaysIso(startBase, i * 14);
      } else {
        // monthly or custom default monthly intervals from first installment due date
        itemDate = addMonthsIso(startBase, i);
      }
    }
    const cents = i === safeCount - 1 ? baseCents + remainderCents : baseCents;
    schedule.push({
      installmentNumber: i + 1,
      dueDate: itemDate,
      amountDue: (cents / 100).toFixed(2),
    });
  }
  return schedule;
}

// ---------------- CONTACTS ----------------

export async function createContact(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    name: string;
    email?: string | null;
    phone?: string | null;
    whatsapp?: string | null;
    relationship?: string;
    preferredChannel?: string;
    scope?: string;
    notes?: string | null;
  }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'contacts:manage')) {
    throw new PolicyError('Your role does not permit creating contacts.');
  }

  const [created] = await db
    .insert(contacts)
    .values({
      householdId: ctx.householdId,
      ownerUid: uid,
      scope: input.scope === 'shared' ? 'shared' : 'personal',
      name: input.name.trim(),
      email: input.email?.trim() || null,
      phone: input.phone?.trim() || null,
      whatsapp: input.whatsapp?.trim() || null,
      relationship: input.relationship || 'friend',
      preferredChannel: input.preferredChannel || 'whatsapp',
      notes: input.notes?.trim() || null,
    })
    .returning();

  return created;
}

export async function updateContact(
  uid: string,
  email: string,
  householdId: number | undefined,
  contactId: number,
  updates: {
    name?: string;
    email?: string | null;
    phone?: string | null;
    whatsapp?: string | null;
    relationship?: string;
    preferredChannel?: string;
    scope?: string;
    notes?: string | null;
  }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'contacts:manage')) {
    throw new PolicyError('Your role does not permit editing contacts.');
  }

  const [existing] = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.id, contactId), eq(contacts.householdId, ctx.householdId)))
    .limit(1);

  if (!existing || !canAccessScopedRecord(existing, uid)) {
    throw new PolicyError('Contact not found or private to another member.', 404);
  }

  const setValues: Partial<typeof contacts.$inferInsert> = { updatedAt: new Date() };
  if (updates.name !== undefined) setValues.name = updates.name.trim();
  if (updates.email !== undefined) setValues.email = updates.email?.trim() || null;
  if (updates.phone !== undefined) setValues.phone = updates.phone?.trim() || null;
  if (updates.whatsapp !== undefined) setValues.whatsapp = updates.whatsapp?.trim() || null;
  if (updates.relationship !== undefined) setValues.relationship = updates.relationship;
  if (updates.preferredChannel !== undefined) setValues.preferredChannel = updates.preferredChannel;
  if (updates.scope === 'personal' || updates.scope === 'shared') setValues.scope = updates.scope;
  if (updates.notes !== undefined) setValues.notes = updates.notes?.trim() || null;

  const [updated] = await db
    .update(contacts)
    .set(setValues)
    .where(eq(contacts.id, contactId))
    .returning();

  return updated;
}

export async function deleteContact(
  uid: string,
  email: string,
  householdId: number | undefined,
  contactId: number
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'contacts:manage')) {
    throw new PolicyError('Your role does not permit deleting contacts.');
  }

  const [existing] = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.id, contactId), eq(contacts.householdId, ctx.householdId)))
    .limit(1);

  if (!existing || !canAccessScopedRecord(existing, uid)) {
    throw new PolicyError('Contact not found.', 404);
  }

  await db.delete(contacts).where(eq(contacts.id, contactId));
  return { deleted: true };
}

// ---------------- DEBTS, AGREEMENTS & INSTALLMENTS ----------------

export async function createDebt(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    contactId: number;
    title: string;
    direction: 'owed_by_me' | 'owed_to_me';
    principalAmount: number;
    currency: string;
    interestRatePct?: number;
    agreementTerms?: string | null;
    agreementDate: string;
    dueDate: string;
    installmentCount?: number;
    installmentFrequency?: 'one_time' | 'weekly' | 'biweekly' | 'monthly' | 'custom';
    linkedAccountId?: number | null;
    scope?: string;
    notes?: string | null;
  }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'debts:manage')) {
    throw new PolicyError('Your role does not permit creating debt records.');
  }

  return await db.transaction(async (tx) => {
    const [contact] = await tx
      .select()
      .from(contacts)
      .where(
        and(eq(contacts.id, input.contactId), eq(contacts.householdId, ctx.householdId))
      )
      .limit(1);

    if (!contact || !canAccessScopedRecord(contact, uid)) {
      throw new PolicyError('Contact not found or inaccessible.', 404);
    }

    if (input.linkedAccountId) {
      const [acc] = await tx
        .select()
        .from(accounts)
        .where(
          and(eq(accounts.id, input.linkedAccountId), eq(accounts.householdId, ctx.householdId))
        )
        .limit(1);
      if (!acc || !canAccessAccount(acc, uid)) {
        throw new PolicyError('Linked account not accessible.', 404);
      }
    }

    const freq = input.installmentFrequency || 'one_time';
    const count = freq === 'one_time' ? 1 : Math.min(120, Math.max(1, input.installmentCount || 1));
    const principal = Math.max(0.01, input.principalAmount);

    const schedule = buildInstallmentSchedule(
      principal,
      input.agreementDate,
      input.dueDate,
      count,
      freq
    );
    const finalDueDate = schedule[schedule.length - 1]?.dueDate || input.dueDate;
    const todayIso = new Date().toISOString().slice(0, 10);
    const initialStatus = finalDueDate < todayIso ? 'overdue' : 'active';

    const [createdDebt] = await tx
      .insert(debts)
      .values({
        householdId: ctx.householdId,
        ownerUid: uid,
        scope: input.scope === 'shared' ? 'shared' : 'personal',
        contactId: contact.id,
        title: input.title.trim(),
        direction: input.direction,
        principalAmount: toMoneyString(principal),
        remainingAmount: toMoneyString(principal),
        currency: input.currency || ctx.user.currency || 'RWF',
        interestRatePct: toMoneyString(Math.max(0, input.interestRatePct || 0)),
        agreementTerms: input.agreementTerms?.trim() || null,
        agreementDate: input.agreementDate,
        dueDate: finalDueDate,
        installmentCount: count,
        installmentFrequency: freq,
        status: initialStatus,
        linkedAccountId: input.linkedAccountId ?? null,
        notes: input.notes?.trim() || null,
      })
      .returning();

    if (schedule.length > 0) {
      await tx.insert(debtInstallments).values(
        schedule.map((item) => ({
          householdId: ctx.householdId,
          debtId: createdDebt.id,
          installmentNumber: item.installmentNumber,
          dueDate: item.dueDate,
          amountDue: item.amountDue,
          amountPaid: '0.00',
          status: item.dueDate < todayIso ? 'overdue' : 'pending',
        }))
      );
    }

    await bumpHouseholdSyncVersion(tx, ctx.householdId);
    await recordAuditLog(tx, {
      householdId: ctx.householdId,
      actorUid: uid,
      entityType: 'debt',
      entityId: createdDebt.id,
      action: 'create',
      summary: `Created debt "${createdDebt.title}" (${createdDebt.currency} ${createdDebt.principalAmount})`,
      after: { id: createdDebt.id, title: createdDebt.title, remainingAmount: createdDebt.remainingAmount },
    });

    return createdDebt;
  });
}

export async function updateDebt(
  uid: string,
  email: string,
  householdId: number | undefined,
  debtId: number,
  updates: {
    contactId?: number;
    title?: string;
    direction?: 'owed_by_me' | 'owed_to_me';
    principalAmount?: number;
    currency?: string;
    agreementDate?: string;
    agreementTerms?: string | null;
    dueDate?: string;
    interestRatePct?: number;
    linkedAccountId?: number | null;
    scope?: string;
    notes?: string | null;
    status?: string;
  }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'debts:manage')) {
    throw new PolicyError('Your role does not permit updating debt records.');
  }

  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(debts)
      .where(and(eq(debts.id, debtId), eq(debts.householdId, ctx.householdId)))
      .limit(1);

    if (!existing || !canAccessScopedRecord(existing, uid)) {
      throw new PolicyError('Debt agreement not found.', 404);
    }

    const setValues: Partial<typeof debts.$inferInsert> = { updatedAt: new Date() };
    if (updates.contactId !== undefined) {
      const [ct] = await tx
        .select()
        .from(contacts)
        .where(and(eq(contacts.id, updates.contactId), eq(contacts.householdId, ctx.householdId)))
        .limit(1);
      if (!ct || !canAccessScopedRecord(ct, uid)) {
        throw new PolicyError('Selected contact not found or inaccessible.', 404);
      }
      setValues.contactId = ct.id;
    }
    if (updates.title !== undefined) setValues.title = updates.title.trim();
    if (updates.direction === 'owed_by_me' || updates.direction === 'owed_to_me') {
      setValues.direction = updates.direction;
    }
    if (updates.currency !== undefined && updates.currency.trim()) {
      setValues.currency = updates.currency.trim().toUpperCase().slice(0, 6);
    }
    if (updates.agreementDate !== undefined) setValues.agreementDate = updates.agreementDate;
    if (updates.agreementTerms !== undefined) {
      setValues.agreementTerms = updates.agreementTerms?.trim() || null;
    }
    if (updates.dueDate !== undefined) setValues.dueDate = updates.dueDate;
    if (updates.interestRatePct !== undefined) {
      setValues.interestRatePct = toMoneyString(Math.max(0, updates.interestRatePct));
    }
    if (updates.linkedAccountId !== undefined) {
      if (updates.linkedAccountId) {
        const [acc] = await tx
          .select()
          .from(accounts)
          .where(
            and(
              eq(accounts.id, updates.linkedAccountId),
              eq(accounts.householdId, ctx.householdId)
            )
          )
          .limit(1);
        if (!acc || !canAccessAccount(acc, uid)) {
          throw new PolicyError('Linked account not accessible.', 404);
        }
        setValues.linkedAccountId = acc.id;
      } else {
        setValues.linkedAccountId = null;
      }
    }
    if (updates.scope === 'personal' || updates.scope === 'shared') setValues.scope = updates.scope;
    if (updates.notes !== undefined) setValues.notes = updates.notes?.trim() || null;

    if (updates.principalAmount !== undefined && updates.principalAmount > 0) {
      const nextPrincipal = Math.max(0.01, updates.principalAmount);
      const oldPrincipal = parseMoney(existing.principalAmount);
      const oldRemaining = parseMoney(existing.remainingAmount);
      const alreadyPaid = Math.max(0, oldPrincipal - oldRemaining);
      const nextRemaining = Math.max(0, nextPrincipal - alreadyPaid);
      const effectiveDueDate = updates.dueDate ?? existing.dueDate;
      const todayIso = new Date().toISOString().slice(0, 10);

      setValues.principalAmount = toMoneyString(nextPrincipal);
      setValues.remainingAmount = toMoneyString(nextRemaining);
      if (nextRemaining <= 0.009) {
        setValues.status = 'settled';
      } else if (alreadyPaid > 0.009) {
        setValues.status = effectiveDueDate < todayIso ? 'overdue' : 'partially_paid';
      } else {
        setValues.status = effectiveDueDate < todayIso ? 'overdue' : 'active';
      }

      if (alreadyPaid <= 0.009) {
        const freq = (existing.installmentFrequency || 'one_time') as InstallmentFrequency;
        const count = Math.max(1, existing.installmentCount || 1);
        const schedule = buildInstallmentSchedule(
          nextPrincipal,
          updates.agreementDate ?? existing.agreementDate,
          effectiveDueDate,
          count,
          freq
        );
        await tx.delete(debtInstallments).where(eq(debtInstallments.debtId, debtId));
        if (schedule.length > 0) {
          await tx.insert(debtInstallments).values(
            schedule.map((item) => ({
              householdId: ctx.householdId,
              debtId,
              installmentNumber: item.installmentNumber,
              dueDate: item.dueDate,
              amountDue: item.amountDue,
              amountPaid: '0.00',
              status: item.dueDate < todayIso ? 'overdue' : 'pending',
            }))
          );
        }
      }
    }

    if (
      updates.status &&
      ['active', 'partially_paid', 'settled', 'overdue'].includes(updates.status)
    ) {
      setValues.status = updates.status;
    }

    const [updated] = await tx
      .update(debts)
      .set(setValues)
      .where(eq(debts.id, debtId))
      .returning();

    return updated;
  });
}

export async function deleteDebt(
  uid: string,
  email: string,
  householdId: number | undefined,
  debtId: number
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'debts:manage')) {
    throw new PolicyError('Your role does not permit deleting debt records.');
  }

  const [existing] = await db
    .select()
    .from(debts)
    .where(and(eq(debts.id, debtId), eq(debts.householdId, ctx.householdId)))
    .limit(1);

  if (!existing || !canAccessScopedRecord(existing, uid)) {
    throw new PolicyError('Debt agreement not found.', 404);
  }

  await db.delete(debts).where(eq(debts.id, debtId));
  return { deleted: true };
}

export async function recordDebtPayment(
  uid: string,
  email: string,
  householdId: number | undefined,
  debtId: number,
  input: {
    amount: number;
    paymentDate: string;
    method: string;
    installmentId?: number | null;
    accountId?: number | null;
    notes?: string | null;
    recordLedgerTransaction?: boolean;
  },
  audit?: AuditContext
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'debts:manage')) {
    throw new PolicyError('Your role does not permit recording repayments.');
  }

  return await db.transaction(async (tx) => {
    const [debt] = await tx
      .select()
      .from(debts)
      .where(and(eq(debts.id, debtId), eq(debts.householdId, ctx.householdId)))
      .limit(1);

    if (!debt || !canAccessScopedRecord(debt, uid)) {
      throw new PolicyError('Debt record not found.', 404);
    }

    const [contact] = await tx
      .select()
      .from(contacts)
      .where(eq(contacts.id, debt.contactId))
      .limit(1);

    const currentRemaining = parseMoney(debt.remainingAmount);
    if (debt.status === 'settled' || currentRemaining <= 0.009) {
      throw new PolicyError('This debt agreement is already settled.', 400);
    }
    const paymentAmt = Math.max(0.01, input.amount);
    if (paymentAmt > currentRemaining + 0.01) {
      throw new PolicyError(
        `Repayment amount exceeds remaining debt balance (${currentRemaining.toFixed(2)} ${debt.currency}).`,
        400
      );
    }
    const nextRemaining = Math.max(0, currentRemaining - paymentAmt);
    const todayIso = new Date().toISOString().slice(0, 10);

    let nextStatus: string = debt.status;
    if (nextRemaining <= 0.009) {
      nextStatus = 'settled';
    } else if (nextRemaining < parseMoney(debt.principalAmount)) {
      nextStatus = debt.dueDate < todayIso ? 'overdue' : 'partially_paid';
    }

    await tx
      .update(debts)
      .set({
        remainingAmount: toMoneyString(nextRemaining),
        status: nextStatus,
        version: sql`${debts.version} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(debts.id, debt.id));

    // Apply payment across pending/partial installments
    const instRows = await tx
      .select()
      .from(debtInstallments)
      .where(eq(debtInstallments.debtId, debt.id));

    const sortedInst = [...instRows].sort(
      (a, b) => a.installmentNumber - b.installmentNumber
    );

    let unallocated = paymentAmt;
    // Prioritize targeted installment first if specified
    if (input.installmentId) {
      const target = sortedInst.find((i) => i.id === input.installmentId);
      if (target && target.status !== 'paid') {
        const dueLeft = Math.max(0, parseMoney(target.amountDue) - parseMoney(target.amountPaid));
        const applied = Math.min(unallocated, dueLeft);
        if (applied > 0) {
          const newPaid = parseMoney(target.amountPaid) + applied;
          const isPaid = newPaid >= parseMoney(target.amountDue) - 0.009;
          await tx
            .update(debtInstallments)
            .set({
              amountPaid: toMoneyString(newPaid),
              status: isPaid ? 'paid' : 'partial',
              paidDate: isPaid ? input.paymentDate : target.paidDate,
            })
            .where(eq(debtInstallments.id, target.id));
          unallocated -= applied;
        }
      }
    }

    for (const inst of sortedInst) {
      if (unallocated <= 0.001) break;
      if (inst.id === input.installmentId || inst.status === 'paid') continue;
      const dueLeft = Math.max(0, parseMoney(inst.amountDue) - parseMoney(inst.amountPaid));
      if (dueLeft <= 0) continue;
      const applied = Math.min(unallocated, dueLeft);
      const newPaid = parseMoney(inst.amountPaid) + applied;
      const isPaid = newPaid >= parseMoney(inst.amountDue) - 0.009;
      await tx
        .update(debtInstallments)
        .set({
          amountPaid: toMoneyString(newPaid),
          status: isPaid ? 'paid' : 'partial',
          paidDate: isPaid ? input.paymentDate : inst.paidDate,
        })
        .where(eq(debtInstallments.id, inst.id));
      unallocated -= applied;
    }

    // Update account balance & ledger transaction if an account is linked/chosen
    if (input.accountId && input.recordLedgerTransaction !== false) {
      const [acc] = await tx
        .select()
        .from(accounts)
        .where(
          and(eq(accounts.id, input.accountId), eq(accounts.householdId, ctx.householdId))
        )
        .limit(1);

      if (!acc || !canAccessAccount(acc, uid)) {
        throw new PolicyError('Selected payment account not found or inaccessible.', 404);
      }

      const ledgerType = debt.direction === 'owed_to_me' ? 'income' : 'expense';
      const accountAmt = convertCurrency(paymentAmt, debt.currency, acc.currency);
      const delta = computeBalanceDelta(acc.type, ledgerType, accountAmt);
      await tx
        .update(accounts)
        .set({
          balance: toMoneyString(parseMoney(acc.balance) + delta),
          version: sql`${accounts.version} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(accounts.id, acc.id));

      const fxSuffix =
        debt.currency !== acc.currency
          ? ` (${paymentAmt.toFixed(2)} ${debt.currency})`
          : '';
      await tx.insert(transactions).values({
        householdId: ctx.householdId,
        accountId: acc.id,
        categoryId: null,
        createdByUid: uid,
        memberName: ctx.user.displayName,
        scope: debt.scope === 'shared' && acc.isShared ? 'shared' : 'personal',
        source: 'debt_repayment',
        type: ledgerType,
        amount: toMoneyString(accountAmt),
        merchant: `${debt.direction === 'owed_to_me' ? 'Repayment from' : 'Repayment to'} ${
          contact?.name || debt.title
        }`,
        date: input.paymentDate,
        status: 'cleared',
        isRecurring: false,
        notes: `${debt.title}${fxSuffix}${input.notes ? ` · ${input.notes}` : ''}`,
      });
    }

    // If settled, fulfill any active reservations specifically linked to this debt
    if (nextRemaining <= 0.009) {
      await tx
        .update(reservations)
        .set({ status: 'fulfilled', updatedAt: new Date() })
        .where(
          and(
            eq(reservations.householdId, ctx.householdId),
            eq(reservations.linkedDebtId, debt.id),
            eq(reservations.status, 'active')
          )
        );
    }

    const [createdPayment] = await tx
      .insert(debtPayments)
      .values({
        householdId: ctx.householdId,
        debtId: debt.id,
        installmentId: input.installmentId ?? null,
        accountId: input.accountId ?? null,
        recordedByUid: uid,
        amount: toMoneyString(paymentAmt),
        paymentDate: input.paymentDate,
        method: input.method || 'bank_transfer',
        notes: input.notes?.trim() || null,
      })
      .returning();

    await bumpHouseholdSyncVersion(tx, ctx.householdId);
    await recordAuditLog(tx, {
      householdId: ctx.householdId,
      actorUid: uid,
      deviceId: audit?.deviceId,
      platform: audit?.platform,
      entityType: 'debt_payment',
      entityId: createdPayment.id,
      action: 'create',
      summary: `Recorded repayment ${debt.currency} ${createdPayment.amount} for "${debt.title}"`,
      before: { remainingAmount: debt.remainingAmount },
      after: { remainingAmount: toMoneyString(nextRemaining), status: nextStatus },
    });

    return createdPayment;
  });
}

export async function deleteDebtPayment(
  uid: string,
  email: string,
  householdId: number | undefined,
  debtId: number,
  paymentId: number
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'debts:manage')) {
    throw new PolicyError('Your role does not permit deleting repayments.');
  }

  return await db.transaction(async (tx) => {
    const [debt] = await tx
      .select()
      .from(debts)
      .where(and(eq(debts.id, debtId), eq(debts.householdId, ctx.householdId)))
      .limit(1);

    if (!debt || !canAccessScopedRecord(debt, uid)) {
      throw new PolicyError('Debt agreement not found.', 404);
    }

    const [payment] = await tx
      .select()
      .from(debtPayments)
      .where(
        and(
          eq(debtPayments.id, paymentId),
          eq(debtPayments.debtId, debt.id),
          eq(debtPayments.householdId, ctx.householdId)
        )
      )
      .limit(1);

    if (!payment) {
      throw new PolicyError('Repayment record not found.', 404);
    }

    const paymentAmt = parseMoney(payment.amount);
    const principal = parseMoney(debt.principalAmount);
    const nextRemaining = Math.min(principal, parseMoney(debt.remainingAmount) + paymentAmt);
    const todayIso = new Date().toISOString().slice(0, 10);

    let nextStatus = 'active';
    if (nextRemaining <= 0.009) {
      nextStatus = 'settled';
    } else if (nextRemaining < principal - 0.009) {
      nextStatus = debt.dueDate < todayIso ? 'overdue' : 'partially_paid';
    } else {
      nextStatus = debt.dueDate < todayIso ? 'overdue' : 'active';
    }

    await tx
      .update(debts)
      .set({
        remainingAmount: toMoneyString(nextRemaining),
        status: nextStatus,
        updatedAt: new Date(),
      })
      .where(eq(debts.id, debt.id));

    // Roll back installment allocations in reverse order
    const instRows = await tx
      .select()
      .from(debtInstallments)
      .where(eq(debtInstallments.debtId, debt.id));
    const descInst = [...instRows].sort(
      (a, b) => b.installmentNumber - a.installmentNumber
    );
    let toReverse = paymentAmt;

    const reverseInstallment = async (inst: typeof debtInstallments.$inferSelect) => {
      if (toReverse <= 0.001) return;
      const paidVal = parseMoney(inst.amountPaid);
      if (paidVal <= 0.001) return;
      const take = Math.min(toReverse, paidVal);
      const nextPaid = Math.max(0, paidVal - take);
      const dueVal = parseMoney(inst.amountDue);
      const nextInstStatus =
        nextPaid >= dueVal - 0.009
          ? 'paid'
          : nextPaid > 0.009
            ? 'partial'
            : inst.dueDate < todayIso
              ? 'overdue'
              : 'pending';
      await tx
        .update(debtInstallments)
        .set({
          amountPaid: toMoneyString(nextPaid),
          status: nextInstStatus,
          paidDate: nextInstStatus === 'paid' ? inst.paidDate : null,
        })
        .where(eq(debtInstallments.id, inst.id));
      toReverse -= take;
    };

    if (payment.installmentId) {
      const target = descInst.find((i) => i.id === payment.installmentId);
      if (target) await reverseInstallment(target);
    }
    for (const inst of descInst) {
      if (toReverse <= 0.001) break;
      if (inst.id === payment.installmentId) continue;
      await reverseInstallment(inst);
    }

    // Reverse matching auto-synced ledger entry & account balance if one was recorded
    if (payment.accountId) {
      const [acc] = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, payment.accountId), eq(accounts.householdId, ctx.householdId)))
        .limit(1);
      if (acc) {
        const expectedAmt = convertCurrency(paymentAmt, debt.currency, acc.currency);
        const ledgerType = debt.direction === 'owed_to_me' ? 'income' : 'expense';
        const candidateTxs = await tx
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.householdId, ctx.householdId),
              eq(transactions.accountId, acc.id),
              eq(transactions.source, 'debt_repayment'),
              eq(transactions.date, payment.paymentDate),
              eq(transactions.type, ledgerType)
            )
          );
        const matchedTx = candidateTxs.find(
          (row) =>
            Math.abs(parseMoney(row.amount) - expectedAmt) <= 0.05 &&
            (row.notes || '').startsWith(debt.title)
        );
        if (matchedTx) {
          const reverseDelta = -computeBalanceDelta(
            acc.type,
            matchedTx.type,
            parseMoney(matchedTx.amount)
          );
          await tx
            .update(accounts)
            .set({
              balance: toMoneyString(parseMoney(acc.balance) + reverseDelta),
              updatedAt: new Date(),
            })
            .where(eq(accounts.id, acc.id));
          await tx.delete(transactions).where(eq(transactions.id, matchedTx.id));
        }
      }
    }

    await tx.delete(debtPayments).where(eq(debtPayments.id, payment.id));
    return { deleted: true };
  });
}

// ---------------- AI REPAYMENT MESSAGE DRAFTS (APPROVAL REQUIRED) ----------------

export async function createAiRepaymentDraft(
  uid: string,
  email: string,
  householdId: number | undefined,
  debtId: number,
  input: {
    channel: 'whatsapp' | 'sms' | 'email';
    tone: 'friendly' | 'neutral' | 'firm' | 'thank_you';
    customContext?: string;
    language?: SupportedAiLanguage;
  }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'assistant:use') || !hasPermission(ctx.role, 'debts:manage')) {
    throw new PolicyError('Your role does not permit drafting repayment messages.');
  }

  const [debt] = await db
    .select()
    .from(debts)
    .where(and(eq(debts.id, debtId), eq(debts.householdId, ctx.householdId)))
    .limit(1);

  if (!debt || !canAccessScopedRecord(debt, uid)) {
    throw new PolicyError('Debt agreement not found.', 404);
  }

  const [contact] = await db
    .select()
    .from(contacts)
    .where(eq(contacts.id, debt.contactId))
    .limit(1);

  if (!contact) {
    throw new PolicyError('Associated contact not found.', 404);
  }

  const instRows = await db
    .select()
    .from(debtInstallments)
    .where(eq(debtInstallments.debtId, debt.id));

  const nextInst =
    instRows
      .filter((i) => i.status !== 'paid')
      .sort((a, b) => a.installmentNumber - b.installmentNumber)[0] ?? null;

  const targetLang: SupportedAiLanguage =
    input.language === 'rw' || input.language === 'fr' || input.language === 'en'
      ? input.language
      : ctx.user.language === 'rw' || ctx.user.language === 'fr'
        ? ctx.user.language
        : 'en';

  let generated: { subject: string | null; messageBody: string };
  try {
    generated = await generateRepaymentMessageDraft({
      language: targetLang,
      senderName: ctx.user.displayName,
      contactName: contact.name,
      relationship: contact.relationship,
      debtTitle: debt.title,
      direction: debt.direction === 'owed_to_me' ? 'owed_to_me' : 'owed_by_me',
      currency: debt.currency,
      principalAmount: debt.principalAmount,
      remainingAmount: debt.remainingAmount,
      dueDate: debt.dueDate,
      agreementTerms: debt.agreementTerms,
      nextInstallment: nextInst
        ? {
            installmentNumber: nextInst.installmentNumber,
            dueDate: nextInst.dueDate,
            amountDue: nextInst.amountDue,
            amountPaid: nextInst.amountPaid,
          }
        : null,
      channel: input.channel,
      tone: input.tone,
      customContext: input.customContext,
    });
  } catch (err) {
    if (err instanceof AiServiceError) {
      throw new PolicyError(err.message, err.status);
    }
    throw new PolicyError(
      err instanceof Error ? err.message : 'Unable to generate AI repayment message.',
      502
    );
  }

  const [draft] = await db
    .insert(repaymentMessageDrafts)
    .values({
      householdId: ctx.householdId,
      ownerUid: uid,
      debtId: debt.id,
      contactId: contact.id,
      channel: input.channel,
      tone: input.tone,
      subject: generated.subject,
      messageBody: generated.messageBody,
      status: 'pending_approval',
    })
    .returning();

  return draft;
}

export async function updateRepaymentDraftContent(
  uid: string,
  email: string,
  householdId: number | undefined,
  draftId: number,
  updates: { subject?: string | null; messageBody?: string }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  const [existing] = await db
    .select()
    .from(repaymentMessageDrafts)
    .where(
      and(
        eq(repaymentMessageDrafts.id, draftId),
        eq(repaymentMessageDrafts.householdId, ctx.householdId),
        eq(repaymentMessageDrafts.ownerUid, uid)
      )
    )
    .limit(1);

  if (!existing) {
    throw new PolicyError('Message draft not found.', 404);
  }

  const [updated] = await db
    .update(repaymentMessageDrafts)
    .set({
      ...(updates.subject !== undefined ? { subject: updates.subject?.trim() || null } : {}),
      ...(updates.messageBody !== undefined && updates.messageBody.trim()
        ? { messageBody: updates.messageBody.trim() }
        : {}),
      // Editing resets status to pending_approval so user approves exact final wording before sharing
      status: 'pending_approval',
      approvedAt: null,
    })
    .where(eq(repaymentMessageDrafts.id, draftId))
    .returning();

  return updated;
}

export async function approveRepaymentDraft(
  uid: string,
  email: string,
  householdId: number | undefined,
  draftId: number
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  const [updated] = await db
    .update(repaymentMessageDrafts)
    .set({
      status: 'approved',
      approvedAt: new Date(),
    })
    .where(
      and(
        eq(repaymentMessageDrafts.id, draftId),
        eq(repaymentMessageDrafts.householdId, ctx.householdId),
        eq(repaymentMessageDrafts.ownerUid, uid)
      )
    )
    .returning();

  if (!updated) {
    throw new PolicyError('Message draft not found.', 404);
  }
  return updated;
}

export async function markRepaymentDraftShared(
  uid: string,
  email: string,
  householdId: number | undefined,
  draftId: number
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  const [existing] = await db
    .select()
    .from(repaymentMessageDrafts)
    .where(
      and(
        eq(repaymentMessageDrafts.id, draftId),
        eq(repaymentMessageDrafts.householdId, ctx.householdId),
        eq(repaymentMessageDrafts.ownerUid, uid)
      )
    )
    .limit(1);

  if (!existing) {
    throw new PolicyError('Message draft not found.', 404);
  }
  if (existing.status !== 'approved' && existing.status !== 'shared') {
    throw new PolicyError('Message draft must be explicitly approved before sharing.', 400);
  }

  const [updated] = await db
    .update(repaymentMessageDrafts)
    .set({
      status: 'shared',
      sharedAt: new Date(),
    })
    .where(eq(repaymentMessageDrafts.id, draftId))
    .returning();

  return updated;
}

export async function dismissRepaymentDraft(
  uid: string,
  email: string,
  householdId: number | undefined,
  draftId: number
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  const [updated] = await db
    .update(repaymentMessageDrafts)
    .set({ status: 'dismissed' })
    .where(
      and(
        eq(repaymentMessageDrafts.id, draftId),
        eq(repaymentMessageDrafts.householdId, ctx.householdId),
        eq(repaymentMessageDrafts.ownerUid, uid)
      )
    )
    .returning();

  if (!updated) {
    throw new PolicyError('Message draft not found.', 404);
  }
  return updated;
}

// ---------------- RESERVATIONS (REDUCE AVAILABLE FUNDS, NEVER ACTUAL BALANCE) ----------------

export async function createReservation(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    accountId: number;
    title: string;
    purpose: string;
    amount: number;
    dueDate?: string | null;
    linkedDebtId?: number | null;
    linkedGoalId?: number | null;
    linkedBillId?: number | null;
    scope?: string;
    notes?: string | null;
  }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'reservations:manage')) {
    throw new PolicyError('Your role does not permit creating money reservations.');
  }

  const [acc] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, input.accountId), eq(accounts.householdId, ctx.householdId)))
    .limit(1);

  if (!acc || !canAccessAccount(acc, uid)) {
    throw new PolicyError('Target account not found or inaccessible.', 404);
  }
  if (acc.type === 'credit') {
    throw new PolicyError(
      'Money reservations must target a checking, savings, cash, or investment account.',
      400
    );
  }

  let safeDebtId: number | null = null;
  if (input.linkedDebtId) {
    const [d] = await db
      .select()
      .from(debts)
      .where(and(eq(debts.id, input.linkedDebtId), eq(debts.householdId, ctx.householdId)))
      .limit(1);
    if (!d || !canAccessScopedRecord(d, uid)) {
      throw new PolicyError('Linked debt record not found or inaccessible.', 404);
    }
    safeDebtId = d.id;
  }

  let safeGoalId: number | null = null;
  if (input.linkedGoalId) {
    const [g] = await db
      .select()
      .from(savingsGoals)
      .where(
        and(eq(savingsGoals.id, input.linkedGoalId), eq(savingsGoals.householdId, ctx.householdId))
      )
      .limit(1);
    if (!g || !canAccessScopedRecord(g, uid)) {
      throw new PolicyError('Linked savings goal not found or inaccessible.', 404);
    }
    safeGoalId = g.id;
  }

  let safeBillId: number | null = null;
  if (input.linkedBillId) {
    const [b] = await db
      .select()
      .from(bills)
      .where(and(eq(bills.id, input.linkedBillId), eq(bills.householdId, ctx.householdId)))
      .limit(1);
    if (!b || !canAccessScopedRecord(b, uid)) {
      throw new PolicyError('Linked bill not found or inaccessible.', 404);
    }
    safeBillId = b.id;
  }

  // Note: Reservations NEVER alter accounts.balance
  const [created] = await db
    .insert(reservations)
    .values({
      householdId: ctx.householdId,
      ownerUid: uid,
      scope: input.scope === 'shared' && acc.isShared ? 'shared' : 'personal',
      accountId: acc.id,
      title: input.title.trim(),
      purpose: input.purpose || 'rent',
      amount: toMoneyString(Math.max(0.01, input.amount)),
      dueDate: input.dueDate || null,
      linkedDebtId: safeDebtId,
      linkedGoalId: safeGoalId,
      linkedBillId: safeBillId,
      status: 'active',
      notes: input.notes?.trim() || null,
    })
    .returning();

  return created;
}

export async function updateReservation(
  uid: string,
  email: string,
  householdId: number | undefined,
  reservationId: number,
  updates: {
    title?: string;
    purpose?: string;
    amount?: number;
    dueDate?: string | null;
    status?: 'active' | 'released' | 'fulfilled';
    notes?: string | null;
    recordPaymentTransaction?: boolean;
  }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'reservations:manage')) {
    throw new PolicyError('Your role does not permit updating reservations.');
  }

  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(reservations)
      .where(
        and(eq(reservations.id, reservationId), eq(reservations.householdId, ctx.householdId))
      )
      .limit(1);

    if (!existing || !canAccessScopedRecord(existing, uid)) {
      throw new PolicyError('Reservation not found.', 404);
    }

    const setValues: Partial<typeof reservations.$inferInsert> = { updatedAt: new Date() };
    if (updates.title !== undefined) setValues.title = updates.title.trim();
    if (updates.purpose !== undefined) setValues.purpose = updates.purpose;
    if (updates.amount !== undefined) setValues.amount = toMoneyString(Math.max(0.01, updates.amount));
    if (updates.dueDate !== undefined) setValues.dueDate = updates.dueDate || null;
    if (updates.status !== undefined) setValues.status = updates.status;
    if (updates.notes !== undefined) setValues.notes = updates.notes?.trim() || null;

    const [updated] = await tx
      .update(reservations)
      .set(setValues)
      .where(eq(reservations.id, reservationId))
      .returning();

    // Only if the user explicitly fulfills AND requests logging the actual outflow/goal transfer
    if (
      updates.status === 'fulfilled' &&
      existing.status === 'active' &&
      updates.recordPaymentTransaction
    ) {
      const amt = parseMoney(updated.amount);
      const [acc] = await tx
        .select()
        .from(accounts)
        .where(eq(accounts.id, existing.accountId))
        .limit(1);

      if (acc && canAccessAccount(acc, uid)) {
        const delta = computeBalanceDelta(acc.type, 'expense', amt);
        await tx
          .update(accounts)
          .set({
            balance: toMoneyString(parseMoney(acc.balance) + delta),
            version: sql`${accounts.version} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(accounts.id, acc.id));

        await tx.insert(transactions).values({
          householdId: ctx.householdId,
          accountId: acc.id,
          categoryId: null,
          createdByUid: uid,
          memberName: ctx.user.displayName,
          scope: existing.scope === 'shared' && acc.isShared ? 'shared' : 'personal',
          source: 'reservation_fulfillment',
          type: 'expense',
          amount: toMoneyString(amt),
          merchant: existing.title,
          date: new Date().toISOString().slice(0, 10),
          status: 'cleared',
          isRecurring: false,
          notes: `Fulfilled ${existing.purpose} reservation`,
        });
      }

      if (existing.linkedGoalId) {
        const [goal] = await tx
          .select()
          .from(savingsGoals)
          .where(eq(savingsGoals.id, existing.linkedGoalId))
          .limit(1);
        if (goal && canAccessScopedRecord(goal, uid)) {
          await tx
            .update(savingsGoals)
            .set({
              currentAmount: toMoneyString(parseMoney(goal.currentAmount) + amt),
              version: sql`${savingsGoals.version} + 1`,
              updatedAt: new Date(),
            })
            .where(eq(savingsGoals.id, goal.id));
        }
      }
    }

    await bumpHouseholdSyncVersion(tx, ctx.householdId);
    return updated;
  });
}

export async function deleteReservation(
  uid: string,
  email: string,
  householdId: number | undefined,
  reservationId: number
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'reservations:manage')) {
    throw new PolicyError('Your role does not permit deleting reservations.');
  }

  const [existing] = await db
    .select()
    .from(reservations)
    .where(
      and(eq(reservations.id, reservationId), eq(reservations.householdId, ctx.householdId))
    )
    .limit(1);

  if (!existing || !canAccessScopedRecord(existing, uid)) {
    throw new PolicyError('Reservation not found.', 404);
  }

  await db.delete(reservations).where(eq(reservations.id, reservationId));
  return { deleted: true };
}

// ---------------- BILLS / SUBSCRIPTIONS EXTENSIONS ----------------

export async function updateBill(
  uid: string,
  email: string,
  householdId: number | undefined,
  billId: number,
  updates: {
    title?: string;
    kind?: 'bill' | 'subscription';
    frequency?: 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly';
    vendor?: string | null;
    amount?: number;
    dueDay?: number;
    nextDueDate?: string | null;
    reminderDaysBefore?: number;
    categoryId?: number | null;
    accountId?: number | null;
    isActive?: boolean;
    autopay?: boolean;
    scope?: string;
  }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'bills:manage')) {
    throw new PolicyError('Your role does not permit updating recurring bills or subscriptions.');
  }

  const [existing] = await db
    .select()
    .from(bills)
    .where(and(eq(bills.id, billId), eq(bills.householdId, ctx.householdId)))
    .limit(1);

  if (!existing || !canAccessScopedRecord(existing, uid)) {
    throw new PolicyError('Bill or subscription not found.', 404);
  }

  const setValues: Partial<typeof bills.$inferInsert> = {};
  if (updates.title !== undefined) setValues.title = updates.title.trim();
  if (updates.kind !== undefined) setValues.kind = updates.kind;
  if (updates.frequency !== undefined) setValues.frequency = updates.frequency;
  if (updates.vendor !== undefined) setValues.vendor = updates.vendor?.trim() || null;
  if (updates.amount !== undefined) setValues.amount = toMoneyString(Math.max(0.01, updates.amount));
  if (updates.dueDay !== undefined) {
    setValues.dueDay = Math.min(31, Math.max(1, Math.round(updates.dueDay)));
  }
  if (updates.nextDueDate !== undefined) setValues.nextDueDate = updates.nextDueDate || null;
  if (updates.reminderDaysBefore !== undefined) {
    setValues.reminderDaysBefore = Math.min(30, Math.max(0, Math.round(updates.reminderDaysBefore)));
  }
  if (updates.categoryId !== undefined) {
    if (updates.categoryId) {
      const [cat] = await db
        .select()
        .from(categories)
        .where(
          and(eq(categories.id, updates.categoryId), eq(categories.householdId, ctx.householdId))
        )
        .limit(1);
      if (!cat || !canAccessScopedRecord(cat, uid)) {
        throw new PolicyError('Selected category not found or inaccessible.', 404);
      }
      setValues.categoryId = cat.id;
    } else {
      setValues.categoryId = null;
    }
  }
  if (updates.accountId !== undefined) {
    if (updates.accountId) {
      const [acc] = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, updates.accountId), eq(accounts.householdId, ctx.householdId)))
        .limit(1);
      if (!acc || !canAccessAccount(acc, uid)) {
        throw new PolicyError('Selected payment account not found or inaccessible.', 404);
      }
      setValues.accountId = acc.id;
    } else {
      setValues.accountId = null;
    }
  }
  if (updates.isActive !== undefined) setValues.isActive = updates.isActive;
  if (updates.autopay !== undefined) setValues.autopay = updates.autopay;
  if (updates.scope === 'personal' || updates.scope === 'shared') setValues.scope = updates.scope;

  const [updated] = await db
    .update(bills)
    .set(setValues)
    .where(eq(bills.id, billId))
    .returning();

  return updated;
}

// ---------------- REMINDERS & NOTIFICATIONS ----------------

export async function createReminder(
  uid: string,
  email: string,
  householdId: number | undefined,
  input: {
    title: string;
    dueDate: string;
    reminderDate: string;
    category: string;
    amount?: number | null;
    linkedBillId?: number | null;
    linkedDebtId?: number | null;
    linkedReservationId?: number | null;
    scope?: string;
    notes?: string | null;
  }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'calendar:manage')) {
    throw new PolicyError('Your role does not permit creating reminders.');
  }

  let safeBillId: number | null = null;
  if (input.linkedBillId) {
    const [b] = await db
      .select()
      .from(bills)
      .where(and(eq(bills.id, input.linkedBillId), eq(bills.householdId, ctx.householdId)))
      .limit(1);
    if (!b || !canAccessScopedRecord(b, uid)) {
      throw new PolicyError('Linked bill not found or inaccessible.', 404);
    }
    safeBillId = b.id;
  }

  let safeDebtId: number | null = null;
  if (input.linkedDebtId) {
    const [d] = await db
      .select()
      .from(debts)
      .where(and(eq(debts.id, input.linkedDebtId), eq(debts.householdId, ctx.householdId)))
      .limit(1);
    if (!d || !canAccessScopedRecord(d, uid)) {
      throw new PolicyError('Linked debt not found or inaccessible.', 404);
    }
    safeDebtId = d.id;
  }

  let safeResId: number | null = null;
  if (input.linkedReservationId) {
    const [r] = await db
      .select()
      .from(reservations)
      .where(
        and(eq(reservations.id, input.linkedReservationId), eq(reservations.householdId, ctx.householdId))
      )
      .limit(1);
    if (!r || !canAccessScopedRecord(r, uid)) {
      throw new PolicyError('Linked reservation not found or inaccessible.', 404);
    }
    safeResId = r.id;
  }

  const [created] = await db
    .insert(reminders)
    .values({
      householdId: ctx.householdId,
      ownerUid: uid,
      scope: input.scope === 'shared' ? 'shared' : 'personal',
      title: input.title.trim(),
      dueDate: input.dueDate,
      reminderDate: input.reminderDate || input.dueDate,
      category: input.category || 'custom',
      amount: input.amount && input.amount > 0 ? toMoneyString(input.amount) : null,
      linkedBillId: safeBillId,
      linkedDebtId: safeDebtId,
      linkedReservationId: safeResId,
      status: 'active',
      notes: input.notes?.trim() || null,
    })
    .returning();

  return created;
}

export async function updateReminder(
  uid: string,
  email: string,
  householdId: number | undefined,
  reminderId: number,
  updates: {
    status?: string;
    reminderDate?: string;
    dueDate?: string;
    title?: string;
    notes?: string | null;
  }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'calendar:manage')) {
    throw new PolicyError('Your role does not permit updating reminders.');
  }

  const [existing] = await db
    .select()
    .from(reminders)
    .where(and(eq(reminders.id, reminderId), eq(reminders.householdId, ctx.householdId)))
    .limit(1);

  if (!existing || !canAccessScopedRecord(existing, uid)) {
    throw new PolicyError('Reminder not found.', 404);
  }

  const setValues: Partial<typeof reminders.$inferInsert> = {};
  if (updates.status && ['active', 'snoozed', 'completed', 'dismissed'].includes(updates.status)) {
    setValues.status = updates.status;
  }
  if (updates.reminderDate) setValues.reminderDate = updates.reminderDate;
  if (updates.dueDate) setValues.dueDate = updates.dueDate;
  if (updates.title) setValues.title = updates.title.trim();
  if (updates.notes !== undefined) setValues.notes = updates.notes?.trim() || null;

  const [updated] = await db
    .update(reminders)
    .set(setValues)
    .where(eq(reminders.id, reminderId))
    .returning();

  return updated;
}

export async function deleteReminder(
  uid: string,
  email: string,
  householdId: number | undefined,
  reminderId: number
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  if (!hasPermission(ctx.role, 'calendar:manage')) {
    throw new PolicyError('Your role does not permit deleting reminders.');
  }

  const [existing] = await db
    .select()
    .from(reminders)
    .where(and(eq(reminders.id, reminderId), eq(reminders.householdId, ctx.householdId)))
    .limit(1);

  if (!existing || !canAccessScopedRecord(existing, uid)) {
    throw new PolicyError('Reminder not found.', 404);
  }

  await db.delete(reminders).where(eq(reminders.id, reminderId));
  return { deleted: true };
}

export async function updateNotification(
  uid: string,
  email: string,
  householdId: number | undefined,
  notificationId: number,
  updates: { isRead?: boolean; dismissed?: boolean }
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  const [updated] = await db
    .update(notifications)
    .set({
      ...(updates.isRead !== undefined ? { isRead: updates.isRead } : {}),
      ...(updates.dismissed !== undefined ? { dismissed: updates.dismissed } : {}),
    })
    .where(
      and(
        eq(notifications.id, notificationId),
        eq(notifications.householdId, ctx.householdId),
        eq(notifications.userUid, uid)
      )
    )
    .returning();

  if (!updated) {
    throw new PolicyError('Notification not found.', 404);
  }
  return updated;
}

export async function markAllNotificationsRead(
  uid: string,
  email: string,
  householdId: number | undefined
) {
  const ctx = await getOrCreateUserAndWorkspace(uid, email, undefined, householdId);
  await db
    .update(notifications)
    .set({ isRead: true })
    .where(
      and(
        eq(notifications.householdId, ctx.householdId),
        eq(notifications.userUid, uid),
        eq(notifications.isRead, false)
      )
    );
  return { updated: true };
}


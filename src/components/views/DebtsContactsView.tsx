import React, { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Mail,
  MessageSquare,
  Paperclip,
  Pencil,
  Phone,
  Plus,
  Send,
  Share2,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { apiRequest } from '../../lib/api';
import { SUPPORTED_CURRENCIES, convertCurrency } from '../../lib/currency';
import { formatCurrency, formatDateShort, toNumber } from '../../lib/formatters';
import { isNativeApp, shareMessageNatively } from '../../lib/mobile';
import {
  Contact,
  ContactRelationship,
  Debt,
  DebtDirection,
  DebtPayment,
  InstallmentFrequency,
  MessageChannel,
  RecordScope,
  RepaymentMessageDraft,
  StoredDocument,
  WorkspaceData,
} from '../../types/finance';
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

interface DebtsContactsViewProps {
  data: WorkspaceData;
  activeHouseholdId: number | null;
  canManageContacts: boolean;
  canManageDebts: boolean;
  canUseAssistant: boolean;
  canManageDocs: boolean;
  onCreateContact: (payload: {
    name: string;
    email: string | null;
    phone: string | null;
    whatsapp: string | null;
    relationship: ContactRelationship;
    preferredChannel: MessageChannel;
    scope: RecordScope;
    notes: string | null;
  }) => Promise<void>;
  onUpdateContact: (
    id: number,
    payload: {
      name: string;
      email: string | null;
      phone: string | null;
      whatsapp: string | null;
      relationship: ContactRelationship;
      preferredChannel: MessageChannel;
      scope: RecordScope;
      notes: string | null;
    }
  ) => Promise<void>;
  onDeleteContact: (id: number) => Promise<void>;
  onCreateDebt: (payload: {
    contactId: number;
    title: string;
    direction: DebtDirection;
    principalAmount: number;
    currency: string;
    interestRatePct: number;
    agreementTerms: string | null;
    agreementDate: string;
    dueDate: string;
    installmentCount: number;
    installmentFrequency: InstallmentFrequency;
    linkedAccountId: number | null;
    scope: RecordScope;
    notes: string | null;
  }) => Promise<void>;
  onUpdateDebt: (
    id: number,
    payload: {
      contactId?: number;
      title?: string;
      direction?: DebtDirection;
      principalAmount?: number;
      currency?: string;
      agreementDate?: string;
      dueDate?: string;
      interestRatePct?: number;
      agreementTerms?: string | null;
      linkedAccountId?: number | null;
      scope?: RecordScope;
      notes?: string | null;
      status?: string;
    }
  ) => Promise<void>;
  onDeleteDebt: (id: number) => Promise<void>;
  onRecordPayment: (
    debtId: number,
    payload: {
      amount: number;
      paymentDate: string;
      method: string;
      installmentId: number | null;
      accountId: number | null;
      notes: string | null;
      recordLedgerTransaction: boolean;
    }
  ) => Promise<void>;
  onDeletePayment: (debtId: number, paymentId: number) => Promise<void>;
  onGenerateRepaymentDraft: (
    debtId: number,
    payload: {
      channel: MessageChannel;
      tone: 'friendly' | 'neutral' | 'firm' | 'thank_you';
      customContext?: string;
    }
  ) => Promise<void>;
  onUpdateDraftContent: (
    draftId: number,
    payload: { subject?: string | null; messageBody: string }
  ) => Promise<void>;
  onApproveDraft: (draftId: number) => Promise<void>;
  onMarkDraftShared: (draftId: number) => Promise<void>;
  onDismissDraft: (draftId: number) => Promise<void>;
  onCreateReservation: (payload: {
    accountId: number;
    title: string;
    purpose: 'repayment';
    amount: number;
    dueDate: string | null;
    linkedDebtId: number;
    scope: RecordScope;
    notes: string | null;
  }) => Promise<void>;
  onUploadAttachment: (payload: {
    title: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    docType: string;
    scope: RecordScope;
    contentBase64: string;
    linkedDebtId: number;
  }) => Promise<void>;
  onDeleteAttachment: (docId: number) => Promise<void>;
  openAddDebtSignal?: number;
  openRecordRepaymentSignal?: number;
  onConsumeQuickSignals?: () => void;
}

function sanitizePhoneDigits(raw: string | null | undefined): string {
  return String(raw || '').replace(/[^\d]/g, '');
}

function buildShareHref(
  channel: MessageChannel,
  contact: Contact | undefined,
  subject: string | null,
  body: string,
  fallbackSubject = 'Repayment Reminder'
): string | null {
  if (channel === 'whatsapp') {
    const digits = sanitizePhoneDigits(contact?.whatsapp || contact?.phone);
    if (!digits) {
      return `https://wa.me/?text=${encodeURIComponent(body)}`;
    }
    return `https://wa.me/${digits}?text=${encodeURIComponent(body)}`;
  }
  if (channel === 'sms') {
    const phone = (contact?.phone || contact?.whatsapp || '').replace(/[^\d+]/g, '');
    return `sms:${phone}?body=${encodeURIComponent(body)}`;
  }
  if (channel === 'email') {
    const email = contact?.email || '';
    const sub = subject || fallbackSubject;
    return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(sub)}&body=${encodeURIComponent(body)}`;
  }
  return null;
}

export const DebtsContactsView: React.FC<DebtsContactsViewProps> = ({
  data,
  activeHouseholdId,
  canManageContacts,
  canManageDebts,
  canUseAssistant,
  canManageDocs,
  onCreateContact,
  onUpdateContact,
  onDeleteContact,
  onCreateDebt,
  onUpdateDebt,
  onDeleteDebt,
  onRecordPayment,
  onDeletePayment,
  onGenerateRepaymentDraft,
  onUpdateDraftContent,
  onApproveDraft,
  onMarkDraftShared,
  onDismissDraft,
  onCreateReservation,
  onUploadAttachment,
  onDeleteAttachment,
  openAddDebtSignal = 0,
  openRecordRepaymentSignal = 0,
  onConsumeQuickSignals,
}) => {
  const { getIdToken } = useAuth();
  const { dict, formatLocale, tr } = useLanguage();
  const d = dict.debts;
  const tc = dict.common;
  const currency = data.profile.currency || data.household.baseCurrency || 'RWF';
  const locale = formatLocale(data.profile.locale);
  const todayIso = new Date().toISOString().slice(0, 10);

  const [activeTab, setActiveTab] = useState<'debts' | 'contacts' | 'history' | 'drafts'>('debts');
  const [directionFilter, setDirectionFilter] = useState<'all' | 'owed_to_me' | 'owed_by_me' | 'settled'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDebtId, setSelectedDebtId] = useState<number | null>(data.debts[0]?.id ?? null);

  // Contact Modal State
  const [contactModalOpen, setContactModalOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<Contact | null>(null);
  const [cName, setCName] = useState('');
  const [cEmail, setCEmail] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cWhatsapp, setCWhatsapp] = useState('');
  const [cRelationship, setCRelationship] = useState<ContactRelationship>('friend');
  const [cChannel, setCChannel] = useState<MessageChannel>('whatsapp');
  const [cScope, setCScope] = useState<RecordScope>('personal');
  const [cNotes, setCNotes] = useState('');

  // Debt Modal State
  const [debtModalOpen, setDebtModalOpen] = useState(false);
  const [editingDebt, setEditingDebt] = useState<Debt | null>(null);
  const [dContactId, setDContactId] = useState<string>(data.contacts[0] ? String(data.contacts[0].id) : '');
  const [dTitle, setDTitle] = useState('');
  const [dDirection, setDDirection] = useState<DebtDirection>('owed_to_me');
  const [dPrincipal, setDPrincipal] = useState('');
  const [dCurrency, setDCurrency] = useState(currency);
  const [dInterest, setDInterest] = useState('0');
  const [dAgreementDate, setDAgreementDate] = useState(todayIso);
  const [dDueDate, setDDueDate] = useState(
    new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
  );
  const [dInstallments, setDInstallments] = useState('1');
  const [dFrequency, setDFrequency] = useState<InstallmentFrequency>('one_time');
  const [dTerms, setDTerms] = useState('');
  const [dAccountId, setDAccountId] = useState<string>('');
  const [dScope, setDScope] = useState<RecordScope>('personal');
  const [dNotes, setDNotes] = useState('');

  // Payment Modal State
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payTargetDebt, setPayTargetDebt] = useState<Debt | null>(null);
  const [payInstallmentId, setPayInstallmentId] = useState<number | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(todayIso);
  const [payMethod, setPayMethod] = useState('bank_transfer');
  const [payAccountId, setPayAccountId] = useState<string>(
    data.accounts[0] ? String(data.accounts[0].id) : ''
  );
  const [paySyncLedger, setPaySyncLedger] = useState(true);
  const [payNotes, setPayNotes] = useState('');

  // AI Draft Modal State
  const [draftModalOpen, setDraftModalOpen] = useState(false);
  const [draftChannel, setDraftChannel] = useState<MessageChannel>('whatsapp');
  const [draftTone, setDraftTone] = useState<'friendly' | 'neutral' | 'firm' | 'thank_you'>('friendly');
  const [draftContext, setDraftContext] = useState('');
  const [generatingDraft, setGeneratingDraft] = useState(false);

  // Inline editing for message drafts
  const [editingDraftId, setEditingDraftId] = useState<number | null>(null);
  const [editDraftSubject, setEditDraftSubject] = useState('');
  const [editDraftBody, setEditDraftBody] = useState('');
  const [copiedId, setCopiedId] = useState<number | null>(null);

  // Reserve for debt modal
  const [reserveModalOpen, setReserveModalOpen] = useState(false);
  const [resAccountId, setResAccountId] = useState<string>(
    data.accounts.find((a) => a.type !== 'credit')
      ? String(data.accounts.find((a) => a.type !== 'credit')!.id)
      : ''
  );
  const [resAmount, setResAmount] = useState('');

  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const [confirmDeleteDebt, setConfirmDeleteDebt] = useState<Debt | null>(null);
  const [confirmDeleteContact, setConfirmDeleteContact] = useState<Contact | null>(null);
  const [confirmDeleteAttachment, setConfirmDeleteAttachment] = useState<StoredDocument | null>(
    null
  );
  const [confirmDeletePayment, setConfirmDeletePayment] = useState<{
    payment: DebtPayment;
    debtTitle: string;
    debtCurrency: string;
  } | null>(null);
  const [deletingTarget, setDeletingTarget] = useState(false);
  const [openDebtAfterContact, setOpenDebtAfterContact] = useState(false);

  useEffect(() => {
    if (openAddDebtSignal <= 0) return;
    if (canManageDebts) {
      if (data.contacts.length > 0) {
        openNewDebtModal();
      } else if (canManageContacts) {
        setOpenDebtAfterContact(true);
        openNewContactModal();
      }
    }
    onConsumeQuickSignals?.();
  }, [openAddDebtSignal]);

  useEffect(() => {
    if (openRecordRepaymentSignal <= 0) return;
    if (canManageDebts) {
      const openDebts = data.debts.filter(
        (debt) => debt.status !== 'settled' && toNumber(debt.remainingAmount) > 0.01
      );
      const preferredDebt =
        (activeDebt && activeDebt.status !== 'settled' && toNumber(activeDebt.remainingAmount) > 0.01
          ? activeDebt
          : openDebts[0]) ?? null;
      if (preferredDebt) {
        openPayModal(preferredDebt, null, toNumber(preferredDebt.remainingAmount));
      } else if (data.contacts.length > 0) {
        openNewDebtModal();
      } else if (canManageContacts) {
        setOpenDebtAfterContact(true);
        openNewContactModal();
      }
    }
    onConsumeQuickSignals?.();
  }, [openRecordRepaymentSignal]);

  useEffect(() => {
    if (!data.debts.length) {
      if (selectedDebtId !== null) setSelectedDebtId(null);
    } else if (selectedDebtId === null || !data.debts.some((d) => d.id === selectedDebtId)) {
      setSelectedDebtId(data.debts[0].id);
    }
  }, [data.debts, selectedDebtId]);

  useEffect(() => {
    if (!data.contacts.length) {
      if (dContactId !== '') setDContactId('');
    } else if (!data.contacts.some((c) => String(c.id) === dContactId)) {
      setDContactId(String(data.contacts[0].id));
    }
  }, [data.contacts, dContactId]);

  useEffect(() => {
    if (!data.accounts.length) {
      if (payAccountId !== '') setPayAccountId('');
    } else if (!data.accounts.some((a) => String(a.id) === payAccountId)) {
      setPayAccountId(String(data.accounts[0].id));
    }

    const liquidAccounts = data.accounts.filter((a) => a.type !== 'credit');
    if (!liquidAccounts.length) {
      if (resAccountId !== '') setResAccountId('');
    } else if (!liquidAccounts.some((a) => String(a.id) === resAccountId)) {
      setResAccountId(String(liquidAccounts[0].id));
    }
  }, [data.accounts, payAccountId, resAccountId]);

  const contactMap = useMemo(
    () => new Map(data.contacts.map((c) => [c.id, c])),
    [data.contacts]
  );

  const accountMap = useMemo(
    () => new Map(data.accounts.map((a) => [a.id, a])),
    [data.accounts]
  );

  const summary = useMemo(() => {
    let owedToMe = 0;
    let owedByMe = 0;
    let receivablesCount = 0;
    let payablesCount = 0;
    let overdueCount = 0;

    for (const d of data.debts) {
      const rawRem = toNumber(d.remainingAmount);
      if (d.status === 'settled' || rawRem <= 0.01) continue;
      const rem = convertCurrency(rawRem, d.currency || currency, currency);
      if (d.dueDate < todayIso) overdueCount++;
      if (d.direction === 'owed_to_me') {
        owedToMe += rem;
        receivablesCount++;
      } else {
        owedByMe += rem;
        payablesCount++;
      }
    }

    return {
      owedToMe,
      owedByMe,
      netPosition: owedToMe - owedByMe,
      receivablesCount,
      payablesCount,
      overdueCount,
    };
  }, [data.debts, todayIso, currency]);

  const filteredDebts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.debts.filter((d) => {
      if (directionFilter === 'owed_to_me' && (d.direction !== 'owed_to_me' || d.status === 'settled')) {
        return false;
      }
      if (directionFilter === 'owed_by_me' && (d.direction !== 'owed_by_me' || d.status === 'settled')) {
        return false;
      }
      if (directionFilter === 'settled' && d.status !== 'settled') {
        return false;
      }
      if (q) {
        const contactName = contactMap.get(d.contactId)?.name.toLowerCase() || '';
        return d.title.toLowerCase().includes(q) || contactName.includes(q);
      }
      return true;
    });
  }, [data.debts, directionFilter, searchQuery, contactMap]);

  const activeDebt = useMemo(() => {
    return (
      filteredDebts.find((d) => d.id === selectedDebtId) ??
      filteredDebts[0] ??
      null
    );
  }, [filteredDebts, selectedDebtId]);

  const activeDebtContact = activeDebt ? contactMap.get(activeDebt.contactId) : undefined;
  const activeDebtInstallments = useMemo(
    () =>
      activeDebt
        ? data.debtInstallments.filter((i) => i.debtId === activeDebt.id)
        : [],
    [data.debtInstallments, activeDebt]
  );
  const activeDebtPayments = useMemo(
    () =>
      activeDebt
        ? data.debtPayments.filter((p) => p.debtId === activeDebt.id)
        : [],
    [data.debtPayments, activeDebt]
  );
  const activeDebtAttachments = useMemo(
    () =>
      activeDebt
        ? data.documents.filter((doc) => doc.linkedDebtId === activeDebt.id)
        : [],
    [data.documents, activeDebt]
  );
  const activeDebtDrafts = useMemo(
    () =>
      activeDebt
        ? data.repaymentDrafts.filter(
            (dr) => dr.debtId === activeDebt.id && dr.status !== 'dismissed'
          )
        : [],
    [data.repaymentDrafts, activeDebt]
  );

  const openNewContactModal = () => {
    setModalError(null);
    setEditingContact(null);
    setCName('');
    setCEmail('');
    setCPhone('');
    setCWhatsapp('');
    setCRelationship('friend');
    setCChannel('whatsapp');
    setCScope('personal');
    setCNotes('');
    setContactModalOpen(true);
  };

  const openEditContactModal = (contact: Contact) => {
    setModalError(null);
    setEditingContact(contact);
    setCName(contact.name);
    setCEmail(contact.email || '');
    setCPhone(contact.phone || '');
    setCWhatsapp(contact.whatsapp || '');
    setCRelationship(contact.relationship);
    setCChannel(contact.preferredChannel);
    setCScope(contact.scope);
    setCNotes(contact.notes || '');
    setContactModalOpen(true);
  };

  const openNewDebtModal = (presetContactId?: number) => {
    setModalError(null);
    setEditingDebt(null);
    setDContactId(
      presetContactId
        ? String(presetContactId)
        : data.contacts[0]
          ? String(data.contacts[0].id)
          : ''
    );
    setDTitle('');
    setDDirection('owed_to_me');
    setDPrincipal('');
    setDCurrency(currency);
    setDInterest('0');
    setDAgreementDate(todayIso);
    setDDueDate(new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
    setDInstallments('1');
    setDFrequency('one_time');
    setDTerms('');
    setDAccountId(data.accounts[0] ? String(data.accounts[0].id) : '');
    setDScope('personal');
    setDNotes('');
    setDebtModalOpen(true);
  };

  const openEditDebtModal = (debt: Debt) => {
    setModalError(null);
    const debtCurr = debt.currency || currency;
    const isZero = debtCurr === 'RWF' || debtCurr === 'JPY';
    setEditingDebt(debt);
    setDContactId(String(debt.contactId));
    setDTitle(debt.title);
    setDDirection(debt.direction);
    setDPrincipal(
      isZero ? String(Math.round(toNumber(debt.principalAmount))) : debt.principalAmount
    );
    setDCurrency(debtCurr);
    setDInterest(debt.interestRatePct || '0');
    setDAgreementDate(debt.agreementDate);
    setDDueDate(debt.dueDate);
    setDInstallments(String(debt.installmentCount || 1));
    setDFrequency(debt.installmentFrequency);
    setDTerms(debt.agreementTerms || '');
    setDAccountId(debt.linkedAccountId ? String(debt.linkedAccountId) : '');
    setDScope(debt.scope);
    setDNotes(debt.notes || '');
    setDebtModalOpen(true);
  };

  const openPayModal = (debt: Debt, instId: number | null, defaultAmount: number) => {
    setModalError(null);
    const debtCurr = debt.currency || currency;
    const isZero = debtCurr === 'RWF' || debtCurr === 'JPY';
    setPayTargetDebt(debt);
    setPayInstallmentId(instId);
    setPayAmount(isZero ? String(Math.round(defaultAmount)) : defaultAmount.toFixed(2));
    setPayDate(todayIso);
    setPayMethod('bank_transfer');
    setPayAccountId(
      debt.linkedAccountId
        ? String(debt.linkedAccountId)
        : data.accounts[0]
          ? String(data.accounts[0].id)
          : ''
    );
    setPaySyncLedger(true);
    setPayNotes('');
    setPayModalOpen(true);
  };

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setModalError(null);
    try {
      const payload = {
        name: cName,
        email: cEmail.trim() || null,
        phone: cPhone.trim() || null,
        whatsapp: cWhatsapp.trim() || null,
        relationship: cRelationship,
        preferredChannel: cChannel,
        scope: cScope,
        notes: cNotes.trim() || null,
      };
      if (editingContact) {
        await onUpdateContact(editingContact.id, payload);
      } else {
        await onCreateContact(payload);
      }
      setContactModalOpen(false);
      if (!editingContact && openDebtAfterContact) {
        setOpenDebtAfterContact(false);
        openNewDebtModal();
      }
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : d.errorSaveContact);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dContactId) return;
    setSaving(true);
    setModalError(null);
    try {
      if (editingDebt) {
        await onUpdateDebt(editingDebt.id, {
          contactId: Number(dContactId),
          title: dTitle,
          direction: dDirection,
          principalAmount: Number(dPrincipal) || 0,
          currency: dCurrency || currency,
          interestRatePct: Number(dInterest) || 0,
          agreementTerms: dTerms.trim() || null,
          agreementDate: dAgreementDate,
          dueDate: dDueDate,
          linkedAccountId: dAccountId ? Number(dAccountId) : null,
          scope: dScope,
          notes: dNotes.trim() || null,
        });
      } else {
        await onCreateDebt({
          contactId: Number(dContactId),
          title: dTitle,
          direction: dDirection,
          principalAmount: Number(dPrincipal) || 0,
          currency: dCurrency || currency,
          interestRatePct: Number(dInterest) || 0,
          agreementTerms: dTerms.trim() || null,
          agreementDate: dAgreementDate,
          dueDate: dDueDate,
          installmentCount: dFrequency === 'one_time' ? 1 : Math.max(1, Number(dInstallments) || 1),
          installmentFrequency: dFrequency,
          linkedAccountId: dAccountId ? Number(dAccountId) : null,
          scope: dScope,
          notes: dNotes.trim() || null,
        });
      }
      setDebtModalOpen(false);
      setEditingDebt(null);
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : d.errorSaveDebt);
    } finally {
      setSaving(false);
    }
  };

  const handleSavePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTargetDebt) return;
    const amt = Number(payAmount) || 0;
    const remaining = toNumber(payTargetDebt.remainingAmount);
    if (amt <= 0) return;
    if (amt > remaining + 0.01) {
      setModalError(
        tr(d.overpaymentErr, {
          remaining: formatCurrency(remaining, payTargetDebt.currency || currency, locale),
        })
      );
      return;
    }
    setSaving(true);
    setModalError(null);
    try {
      await onRecordPayment(payTargetDebt.id, {
        amount: amt,
        paymentDate: payDate,
        method: payMethod,
        installmentId: payInstallmentId,
        accountId: payAccountId ? Number(payAccountId) : null,
        notes: payNotes.trim() || null,
        recordLedgerTransaction: paySyncLedger,
      });
      setPayModalOpen(false);
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : d.errorRecordPayment);
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDebt) return;
    setGeneratingDraft(true);
    setModalError(null);
    try {
      await onGenerateRepaymentDraft(activeDebt.id, {
        channel: draftChannel,
        tone: draftTone,
        customContext: draftContext.trim() || undefined,
      });
      setDraftModalOpen(false);
      setDraftContext('');
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : d.errorGenerateDraft);
    } finally {
      setGeneratingDraft(false);
    }
  };

  const handleAttachFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeDebt) return;
    setLocalError(null);
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      await onUploadAttachment({
        title: `${activeDebt.title} · ${file.name}`,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        docType: 'agreement',
        scope: activeDebt.scope,
        contentBase64: btoa(binary),
        linkedDebtId: activeDebt.id,
      });
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : d.errorUploadAttachment);
    } finally {
      e.target.value = '';
    }
  };

  const handleDownloadAttachment = async (docId: number) => {
    setLocalError(null);
    try {
      const doc = await apiRequest<{ fileName: string; mimeType: string; contentBase64: string }>(
        `/api/documents/${docId}/download`,
        getIdToken,
        {},
        activeHouseholdId
      );
      const safeMimes = new Set([
        'application/pdf',
        'image/png',
        'image/jpeg',
        'image/webp',
        'text/csv',
        'text/plain',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ]);
      const safeMime = safeMimes.has(doc.mimeType)
        ? doc.mimeType
        : 'application/octet-stream';
      const bin = atob(doc.contentBase64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const blob = new Blob([arr], { type: safeMime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.fileName;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : dict.errors.generic);
    }
  };

  const handleCreateDebtReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDebt || !resAccountId) return;
    setSaving(true);
    setModalError(null);
    try {
      await onCreateReservation({
        accountId: Number(resAccountId),
        title: `${d.reserveTitlePrefix} ${activeDebt.title}`,
        purpose: 'repayment',
        amount: Number(resAmount) || toNumber(activeDebt.remainingAmount),
        dueDate: activeDebt.dueDate,
        linkedDebtId: activeDebt.id,
        scope: activeDebt.scope,
        notes: `${d.reserveNotePrefix} ${activeDebtContact?.name || d.contactLabel}`,
      });
      setReserveModalOpen(false);
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setSaving(false);
    }
  };

  const handleCopyDraft = async (draft: RepaymentMessageDraft) => {
    if (draft.status !== 'approved' && draft.status !== 'shared') return;
    const text = draft.subject ? `${draft.subject}\n\n${draft.messageBody}` : draft.messageBody;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(draft.id);
      setTimeout(() => setCopiedId(null), 1800);
      await onMarkDraftShared(draft.id);
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : dict.errors.generic);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label={d.totalOwedToMe}
          value={formatCurrency(summary.owedToMe, currency, locale)}
          detail={tr(d.openReceivables, { count: summary.receivablesCount })}
          tone="emerald"
        />
        <StatCard
          label={d.totalOwedByMe}
          value={formatCurrency(summary.owedByMe, currency, locale)}
          detail={tr(d.openPayables, { count: summary.payablesCount })}
          tone={summary.owedByMe > 0 ? 'amber' : 'neutral'}
        />
        <StatCard
          label={d.netDebtPosition}
          value={formatCurrency(summary.netPosition, currency, locale)}
          detail={
            summary.overdueCount > 0
              ? tr(d.overdueAgreements, { count: summary.overdueCount })
              : d.allDueDatesCurrent
          }
          tone={
            summary.overdueCount > 0
              ? 'crimson'
              : summary.netPosition >= 0
                ? 'emerald'
                : 'amber'
          }
        />
        <StatCard
          label={d.contactsDirectoryCard}
          value={String(data.contacts.length)}
          detail={tr(d.draftsAwaitingCount, {
            count: data.repaymentDrafts.filter((dr) => dr.status === 'pending_approval').length,
          })}
          tone="neutral"
        />
      </div>

      {localError && (
        <div className="px-4 py-3 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-300">
          {localError}
        </div>
      )}

      {/* Navigation Tabs + Primary Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {(
            [
              ['debts', d.tabDebts],
              ['contacts', d.tabContacts],
              ['history', d.tabHistory],
              ['drafts', d.tabDrafts],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {canManageContacts && (
            <button
              type="button"
              onClick={openNewContactModal}
              className={`${secondaryBtnClassName} inline-flex items-center gap-1.5`}
            >
              <UserPlus className="w-4 h-4" />
              <span>{d.newContact}</span>
            </button>
          )}
          {canManageDebts && (
            <button
              type="button"
              onClick={() => {
                if (data.contacts.length === 0) {
                  openNewContactModal();
                } else {
                  openNewDebtModal();
                }
              }}
              className={`${primaryBtnClassName} inline-flex items-center gap-1.5`}
            >
              <Plus className="w-4 h-4" />
              <span>{data.contacts.length === 0 ? d.addContactFirstBtn : d.newDebt}</span>
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: DEBTS & AGREEMENTS */}
      {activeTab === 'debts' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              {(
                [
                  ['all', d.filterAllStatus],
                  ['owed_to_me', d.owedToMe],
                  ['owed_by_me', d.owedByMe],
                  ['settled', tc.settled],
                ] as const
              ).map(([f, lbl]) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setDirectionFilter(f)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                    directionFilter === f
                      ? 'bg-[#0F2942] text-white border-[#0F2942] dark:bg-emerald-600 dark:border-emerald-600'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={d.searchPlaceholder}
              className="w-full sm:w-64 px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>

          {filteredDebts.length === 0 ? (
            <EmptyState
              title={d.noDebtsTitle}
              description={d.noDebtsDesc}
              actionLabel={
                canManageDebts
                  ? data.contacts.length === 0
                    ? d.addFirstContactBtn
                    : d.createAgreementBtn
                  : undefined
              }
              onAction={() => {
                if (data.contacts.length === 0) openNewContactModal();
                else openNewDebtModal();
              }}
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left List */}
              <Panel className="lg:col-span-5 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
                {filteredDebts.map((debt) => {
                  const contact = contactMap.get(debt.contactId);
                  const principal = toNumber(debt.principalAmount);
                  const remaining = toNumber(debt.remainingAmount);
                  const paidPct =
                    principal > 0
                      ? Math.min(100, Math.round(((principal - remaining) / principal) * 100))
                      : 0;
                  const isSelected = activeDebt?.id === debt.id;
                  const isOverdue = debt.status !== 'settled' && debt.dueDate < todayIso;

                  return (
                    <button
                      key={debt.id}
                      type="button"
                      onClick={() => setSelectedDebtId(debt.id)}
                      className={`w-full text-left p-4 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-slate-50 dark:bg-slate-800/70'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {debt.direction === 'owed_to_me' ? d.owedToMe : d.owedByMe}
                            {' · '}
                            {contact?.name || d.contactLabel}
                            {debt.scope === 'shared' ? ` · ${tc.shared}` : ''}
                          </div>
                          <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {debt.title}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div
                            className={`text-sm font-semibold tabular-nums font-mono-num ${
                              debt.status === 'settled'
                                ? 'text-slate-400 line-through'
                                : debt.direction === 'owed_to_me'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {formatCurrency(remaining, debt.currency || currency, locale)}
                          </div>
                          <div className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                            {tr(d.ofPrincipal, {
                              amount: formatCurrency(principal, debt.currency || currency, locale),
                            })}
                          </div>
                        </div>
                      </div>

                      <div className="mt-2.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            debt.direction === 'owed_to_me'
                              ? 'bg-emerald-600 dark:bg-emerald-500'
                              : 'bg-[#0F2942] dark:bg-amber-500'
                          }`}
                          style={{ width: `${paidPct}%` }}
                        />
                      </div>

                      <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          {debt.status === 'settled'
                            ? d.settledInFull
                            : isOverdue
                              ? tr(d.overdueSince, { date: formatDateShort(debt.dueDate, locale) })
                              : tr(d.dueDatePrefix, { date: formatDateShort(debt.dueDate, locale) })}
                        </span>
                        <span className="tabular-nums">{tr(d.pctRepaid, { pct: paidPct })}</span>
                      </div>
                    </button>
                  );
                })}
              </Panel>

              {/* Right Detail Workbench */}
              {activeDebt && (
                <div className="lg:col-span-7 space-y-6">
                  <Panel className="p-6 space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {activeDebt.direction === 'owed_to_me'
                            ? tr(d.receivableFrom, { name: activeDebtContact?.name || d.contactLabel })
                            : tr(d.payableTo, { name: activeDebtContact?.name || d.contactLabel })}
                          {tr(d.agreedDatePrefix, {
                            date: formatDateShort(activeDebt.agreementDate, locale),
                          })}
                          {' · '}
                          {tr(d.dueDatePrefix, { date: formatDateShort(activeDebt.dueDate, locale) })}
                        </div>
                        <h3 className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-100">
                          {activeDebt.title}
                        </h3>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {canManageDebts && activeDebt.status !== 'settled' && (
                          <button
                            type="button"
                            onClick={() =>
                              openPayModal(
                                activeDebt,
                                null,
                                toNumber(activeDebt.remainingAmount)
                              )
                            }
                            className={primaryBtnClassName}
                          >
                            {d.recordRepayment}
                          </button>
                        )}
                        {canUseAssistant && canManageDebts && (
                          <button
                            type="button"
                            onClick={() => {
                              setModalError(null);
                              setDraftChannel(activeDebtContact?.preferredChannel || 'whatsapp');
                              setDraftTone(
                                activeDebt.dueDate < todayIso ? 'firm' : 'friendly'
                              );
                              setDraftModalOpen(true);
                            }}
                            className={`${secondaryBtnClassName} inline-flex items-center gap-1.5`}
                          >
                            <Bot className="w-4 h-4" />
                            <span>{d.draftAiMessage}</span>
                          </button>
                        )}
                        {activeDebt.direction === 'owed_by_me' &&
                          activeDebt.status !== 'settled' &&
                          data.accounts.some((a) => a.type !== 'credit') && (
                            <button
                              type="button"
                              onClick={() => {
                                setModalError(null);
                                const dCurr = activeDebt.currency || currency;
                                const isZero = dCurr === 'RWF' || dCurr === 'JPY';
                                setResAmount(
                                  isZero
                                    ? String(Math.round(toNumber(activeDebt.remainingAmount)))
                                    : activeDebt.remainingAmount
                                );
                                setReserveModalOpen(true);
                              }}
                              className={secondaryBtnClassName}
                            >
                              {d.reserveFundsBtn}
                            </button>
                          )}
                        {canManageDebts && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditDebtModal(activeDebt)}
                              aria-label={tr(d.editAgreementAria, { name: activeDebt.title })}
                              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-100 cursor-pointer"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteDebt(activeDebt)}
                              aria-label={tr(d.deleteAria, { name: activeDebt.title })}
                              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-y border-slate-100 dark:border-slate-800">
                      <div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {d.outstandingLabel}
                        </div>
                        <div className="mt-1 text-base font-semibold tabular-nums font-mono-num text-slate-900 dark:text-slate-100">
                          {formatCurrency(
                            activeDebt.remainingAmount,
                            activeDebt.currency || currency,
                            locale
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {d.principalLabel}
                        </div>
                        <div className="mt-1 text-base font-semibold tabular-nums font-mono-num text-slate-900 dark:text-slate-100">
                          {formatCurrency(
                            activeDebt.principalAmount,
                            activeDebt.currency || currency,
                            locale
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {d.scheduleLabel}
                        </div>
                        <div className="mt-1 text-sm font-medium text-slate-800 dark:text-slate-200">
                          {activeDebt.installmentCount} ×{' '}
                          {d.frequencies[activeDebt.installmentFrequency] ??
                            activeDebt.installmentFrequency.replace('_', ' ')}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {d.interestRate}
                        </div>
                        <div className="mt-1 text-sm font-medium tabular-nums text-slate-800 dark:text-slate-200">
                          {tr(d.aprSuffix, { rate: toNumber(activeDebt.interestRatePct) }).replace(
                            /^\s*·\s*/,
                            ''
                          )}
                        </div>
                      </div>
                    </div>

                    {activeDebt.agreementTerms && (
                      <div>
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {d.writtenTermsLabel}
                        </div>
                        <p className="mt-1 text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                          {activeDebt.agreementTerms}
                        </p>
                      </div>
                    )}

                    {/* Installment Schedule */}
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
                        {tr(d.installmentScheduleCount, { count: activeDebtInstallments.length })}
                      </h4>
                      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="bg-slate-50 dark:bg-slate-800/60 text-left text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                              <th className="py-2 px-3 font-medium">#</th>
                              <th className="py-2 px-3 font-medium">{d.colDueDate}</th>
                              <th className="py-2 px-3 font-medium text-right">{d.colDue}</th>
                              <th className="py-2 px-3 font-medium text-right">{d.colPaid}</th>
                              <th className="py-2 px-3 font-medium">{d.colStatus}</th>
                              <th className="py-2 px-3 text-right">{d.colAction}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {activeDebtInstallments.map((inst) => {
                              const left = Math.max(
                                0,
                                toNumber(inst.amountDue) - toNumber(inst.amountPaid)
                              );
                              const overdue = inst.status !== 'paid' && inst.dueDate < todayIso;
                              return (
                                <tr key={inst.id}>
                                  <td className="py-2 px-3 tabular-nums">
                                    #{inst.installmentNumber}
                                  </td>
                                  <td className="py-2 px-3 tabular-nums">
                                    {formatDateShort(inst.dueDate, locale)}
                                  </td>
                                  <td className="py-2 px-3 text-right tabular-nums font-mono-num">
                                    {formatCurrency(inst.amountDue, activeDebt.currency || currency, locale)}
                                  </td>
                                  <td className="py-2 px-3 text-right tabular-nums font-mono-num">
                                    {formatCurrency(inst.amountPaid, activeDebt.currency || currency, locale)}
                                  </td>
                                  <td className="py-2 px-3">
                                    <span
                                      className={
                                        inst.status === 'paid'
                                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                          : overdue
                                            ? 'text-rose-700 dark:text-rose-400 font-medium'
                                            : 'text-slate-600 dark:text-slate-300'
                                      }
                                    >
                                      {inst.status === 'paid'
                                        ? inst.paidDate
                                          ? tr(d.paidDatePrefix, {
                                              date: formatDateShort(inst.paidDate, locale),
                                            })
                                          : tc.paid
                                        : overdue
                                          ? tc.overdue
                                          : inst.status === 'partial'
                                            ? tc.partial
                                            : d.scheduledStatus}
                                    </span>
                                  </td>
                                  <td className="py-2 px-3 text-right">
                                    {inst.status !== 'paid' && canManageDebts && (
                                      <button
                                        type="button"
                                        onClick={() => openPayModal(activeDebt, inst.id, left)}
                                        className="text-emerald-700 dark:text-emerald-400 font-medium hover:underline cursor-pointer"
                                      >
                                        {d.payAction}
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* AI Repayment Message Drafts (Approval Gate) */}
                    {activeDebtDrafts.length > 0 && (
                      <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {tr(d.draftsApprovalHeader, { count: activeDebtDrafts.length })}
                        </h4>
                        <div className="space-y-3">
                          {activeDebtDrafts.map((draft) => {
                            const approvedOrShared =
                              draft.status === 'approved' || draft.status === 'shared';
                            const shareHref = approvedOrShared
                              ? buildShareHref(
                                  draft.channel,
                                  activeDebtContact,
                                  draft.subject,
                                  draft.messageBody,
                                  tr(d.defaultEmailSubject, { title: activeDebt.title })
                                )
                              : null;
                            const isEditingThis = editingDraftId === draft.id;
                            const channelLabel = d.channels[draft.channel] ?? draft.channel.toUpperCase();
                            const toneLabel =
                              d.tones[draft.tone as keyof typeof d.tones] ??
                              draft.tone.replace('_', ' ');

                            return (
                              <div
                                key={draft.id}
                                className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 space-y-2.5"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <span className="font-medium text-slate-800 dark:text-slate-200">
                                    {tr(d.channelToneMeta, {
                                      channel: channelLabel,
                                      tone: toneLabel,
                                    })}
                                  </span>
                                  <span
                                    className={
                                      draft.status === 'pending_approval'
                                        ? 'text-amber-700 dark:text-amber-400 font-medium'
                                        : 'text-emerald-700 dark:text-emerald-400 font-medium'
                                    }
                                  >
                                    {draft.status === 'pending_approval'
                                      ? d.awaitingApprovalBadge
                                      : draft.status === 'approved'
                                        ? d.approvedForSharingBadge
                                        : d.sharedBadge}
                                  </span>
                                </div>

                                {isEditingThis ? (
                                  <div className="space-y-2">
                                    {draft.channel === 'email' && (
                                      <input
                                        value={editDraftSubject}
                                        onChange={(e) => setEditDraftSubject(e.target.value)}
                                        placeholder={d.editSubject}
                                        className={inputClassName}
                                      />
                                    )}
                                    <textarea
                                      rows={4}
                                      value={editDraftBody}
                                      onChange={(e) => setEditDraftBody(e.target.value)}
                                      className={inputClassName}
                                    />
                                    <div className="flex justify-end gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setEditingDraftId(null)}
                                        className={secondaryBtnClassName}
                                      >
                                        {tc.cancel}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          try {
                                            await onUpdateDraftContent(draft.id, {
                                              subject:
                                                draft.channel === 'email'
                                                  ? editDraftSubject
                                                  : null,
                                              messageBody: editDraftBody,
                                            });
                                            setEditingDraftId(null);
                                          } catch {
                                            // Surfaced via top banner
                                          }
                                        }}
                                        className={primaryBtnClassName}
                                      >
                                        {d.saveEditBtn}
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <>
                                    {draft.subject && (
                                      <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                                        {d.subjectPrefix} {draft.subject}
                                      </div>
                                    )}
                                    <p className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                                      {draft.messageBody}
                                    </p>
                                  </>
                                )}

                                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                                  <div className="flex items-center gap-2">
                                    {!isEditingThis && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingDraftId(draft.id);
                                          setEditDraftSubject(draft.subject || '');
                                          setEditDraftBody(draft.messageBody);
                                        }}
                                        className="text-xs text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                                      >
                                        {d.editWordingBtn}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => void onDismissDraft(draft.id).catch(() => {})}
                                      className="text-xs text-slate-500 hover:text-rose-600 cursor-pointer"
                                    >
                                      {tc.dismiss}
                                    </button>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2">
                                    {draft.status === 'pending_approval' ? (
                                      <button
                                        type="button"
                                        onClick={() => void onApproveDraft(draft.id).catch(() => {})}
                                        className={`${primaryBtnClassName} inline-flex items-center gap-1.5 text-xs py-1.5 px-3`}
                                      >
                                        <ShieldCheck className="w-3.5 h-3.5" />
                                        <span>{d.approveForSharingBtn}</span>
                                      </button>
                                    ) : (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => void handleCopyDraft(draft)}
                                          className={`${secondaryBtnClassName} inline-flex items-center gap-1.5 text-xs py-1.5 px-3`}
                                        >
                                          {copiedId === draft.id ? (
                                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                                          ) : (
                                            <Copy className="w-3.5 h-3.5" />
                                          )}
                                          <span>{copiedId === draft.id ? d.copied : d.copyBtn}</span>
                                        </button>
                                        {shareHref && (
                                          <a
                                            href={shareHref}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            onClick={() =>
                                              void onMarkDraftShared(draft.id).catch(() => {})
                                            }
                                            className={`${primaryBtnClassName} inline-flex items-center gap-1.5 text-xs py-1.5 px-3`}
                                          >
                                            <Send className="w-3.5 h-3.5" />
                                            <span>
                                              {tr(d.openChannelBtn, { channel: channelLabel })}
                                            </span>
                                          </a>
                                        )}
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Payment History & Attachments */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div>
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2">
                          {tr(d.paymentHistoryCount, { count: activeDebtPayments.length })}
                        </h4>
                        {activeDebtPayments.length === 0 ? (
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {d.noPayments}
                          </p>
                        ) : (
                          <div className="divide-y divide-slate-100 dark:divide-slate-800">
                            {activeDebtPayments.map((p) => (
                              <div key={p.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                                <div className="min-w-0">
                                  <div className="font-medium text-slate-800 dark:text-slate-200">
                                    {formatDateShort(p.paymentDate, locale)} ·{' '}
                                    {d.methods[p.method as keyof typeof d.methods] ??
                                      p.method.replace('_', ' ')}
                                  </div>
                                  {p.notes && (
                                    <div className="text-slate-500 dark:text-slate-400 truncate">{p.notes}</div>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="font-semibold tabular-nums font-mono-num text-emerald-700 dark:text-emerald-400">
                                    {formatCurrency(p.amount, activeDebt.currency || currency, locale)}
                                  </span>
                                  {canManageDebts && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmDeletePayment({
                                          payment: p,
                                          debtTitle: activeDebt.title,
                                          debtCurrency: activeDebt.currency || currency,
                                        })
                                      }
                                      aria-label={tr(d.deletePaymentAria, {
                                        amount: formatCurrency(
                                          p.amount,
                                          activeDebt.currency || currency,
                                          locale
                                        ),
                                      })}
                                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {tr(d.agreementsReceiptsCount, { count: activeDebtAttachments.length })}
                          </h4>
                          {canManageDocs && (
                            <label className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer">
                              <Upload className="w-3.5 h-3.5" />
                              <span>{d.attachFileBtn}</span>
                              <input
                                type="file"
                                onChange={handleAttachFile}
                                className="hidden"
                              />
                            </label>
                          )}
                        </div>
                        {activeDebtAttachments.length === 0 ? (
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {d.attachHint}
                          </p>
                        ) : (
                          <div className="divide-y divide-slate-100 dark:divide-slate-800">
                            {activeDebtAttachments.map((doc) => (
                              <div
                                key={doc.id}
                                className="py-2 flex items-center justify-between gap-2 text-xs"
                              >
                                <span className="inline-flex items-center gap-1.5 truncate text-slate-700 dark:text-slate-300">
                                  <Paperclip className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                                  <span className="truncate">{doc.fileName}</span>
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleDownloadAttachment(doc.id)}
                                    aria-label={tr(d.downloadAria, { name: doc.fileName })}
                                    className="p-1 text-slate-500 hover:text-emerald-600 cursor-pointer"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </button>
                                  {canManageDocs && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteAttachment(doc)}
                                      aria-label={tr(d.deleteAria, { name: doc.fileName })}
                                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </Panel>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CONTACTS DIRECTORY */}
      {activeTab === 'contacts' && (
        <>
          {data.contacts.length === 0 ? (
            <EmptyState
              title={d.noContactsTitle}
              description={d.noContactsDesc}
              actionLabel={canManageContacts ? d.addFirstContactBtn : undefined}
              onAction={canManageContacts ? openNewContactModal : undefined}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {data.contacts.map((contact) => {
                const contactDebts = data.debts.filter(
                  (debtItem) => debtItem.contactId === contact.id && debtItem.status !== 'settled'
                );
                const toMe = contactDebts
                  .filter((debtItem) => debtItem.direction === 'owed_to_me')
                  .reduce(
                    (s, debtItem) =>
                      s +
                      convertCurrency(
                        toNumber(debtItem.remainingAmount),
                        debtItem.currency || currency,
                        currency
                      ),
                    0
                  );
                const byMe = contactDebts
                  .filter((debtItem) => debtItem.direction === 'owed_by_me')
                  .reduce(
                    (s, debtItem) =>
                      s +
                      convertCurrency(
                        toNumber(debtItem.remainingAmount),
                        debtItem.currency || currency,
                        currency
                      ),
                    0
                  );

                return (
                  <Panel key={contact.id} className="p-5 flex flex-col justify-between space-y-4">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {d.relationships[contact.relationship] ?? contact.relationship} ·{' '}
                            {contact.scope === 'shared' ? tc.shared : tc.personal}
                          </div>
                          <h3 className="mt-0.5 text-base font-semibold text-slate-900 dark:text-slate-100">
                            {contact.name}
                          </h3>
                        </div>
                        {canManageContacts && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditContactModal(contact)}
                              aria-label={tr(d.editAria, { name: contact.name })}
                              className="p-1.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteContact(contact)}
                              aria-label={tr(d.deleteAria, { name: contact.name })}
                              className="p-1.5 rounded text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="mt-3 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                        {contact.whatsapp && (
                          <div className="flex items-center gap-1.5">
                            <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
                            <span>
                              {d.whatsappPrefix} {contact.whatsapp}
                            </span>
                          </div>
                        )}
                        {contact.phone && (
                          <div className="flex items-center gap-1.5">
                            <Phone className="w-3.5 h-3.5 text-slate-400" />
                            <span>
                              {d.phonePrefix} {contact.phone}
                            </span>
                          </div>
                        )}
                        {contact.email && (
                          <div className="flex items-center gap-1.5">
                            <Mail className="w-3.5 h-3.5 text-slate-400" />
                            <span className="truncate">{contact.email}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                      <div className="tabular-nums font-mono-num">
                        {toMe > 0 && (
                          <span className="text-emerald-700 dark:text-emerald-400 mr-2">
                            {d.owedToMeInline} {formatCurrency(toMe, currency, locale)}
                          </span>
                        )}
                        {byMe > 0 && (
                          <span className="text-amber-700 dark:text-amber-400">
                            {d.iOweInline} {formatCurrency(byMe, currency, locale)}
                          </span>
                        )}
                        {toMe === 0 && byMe === 0 && (
                          <span className="text-slate-400">{d.settledNoBalance}</span>
                        )}
                      </div>
                      {canManageDebts && (
                        <button
                          type="button"
                          onClick={() => openNewDebtModal(contact.id)}
                          className="text-emerald-700 dark:text-emerald-400 font-medium hover:underline cursor-pointer shrink-0"
                        >
                          + {d.addAgreementBtn}
                        </button>
                      )}
                    </div>
                  </Panel>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* TAB 3: PAYMENT HISTORY */}
      {activeTab === 'history' && (
        <Panel className="overflow-x-auto">
          {data.debtPayments.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              {d.historyEmpty}
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">{tc.date}</th>
                  <th className="py-3 px-4">{d.colAgreement}</th>
                  <th className="py-3 px-4">{d.contactLabel}</th>
                  <th className="py-3 px-4">{d.colMethodAccount}</th>
                  <th className="py-3 px-4 text-right">{tc.amount}</th>
                  {canManageDebts && <th className="py-3 px-4 text-right">{tc.actions}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.debtPayments.map((p) => {
                  const debt = data.debts.find((debtItem) => debtItem.id === p.debtId);
                  const contact = debt ? contactMap.get(debt.contactId) : undefined;
                  const acc = p.accountId ? accountMap.get(p.accountId) : undefined;
                  const payCurr = debt?.currency || currency;
                  return (
                    <tr key={p.id}>
                      <td className="py-3 px-4 text-xs tabular-nums">
                        {formatDateShort(p.paymentDate, locale)}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                        {debt?.title || d.colAgreement}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400">
                        {contact?.name || d.contactLabel}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400">
                        {d.methods[p.method as keyof typeof d.methods] ?? p.method.replace('_', ' ')}
                        {acc ? ` · ${acc.name}` : ''}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold tabular-nums font-mono-num text-emerald-700 dark:text-emerald-400">
                        {formatCurrency(p.amount, payCurr, locale)}
                      </td>
                      {canManageDebts && (
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDeletePayment({
                                payment: p,
                                debtTitle: debt?.title || d.colAgreement,
                                debtCurrency: payCurr,
                              })
                            }
                            aria-label={tr(d.deletePaymentAria, {
                              amount: formatCurrency(p.amount, payCurr, locale),
                            })}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Panel>
      )}

      {/* TAB 4: AI REPAYMENT MESSAGE DRAFTS */}
      {activeTab === 'drafts' && (
        <div className="space-y-4">
          {data.repaymentDrafts.filter((dr) => dr.status !== 'dismissed').length === 0 ? (
            <EmptyState
              title={d.noDraftsTitle}
              description={d.noDraftsDesc}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {data.repaymentDrafts
                .filter((dr) => dr.status !== 'dismissed')
                .map((draft) => {
                  const debt = data.debts.find((x) => x.id === draft.debtId);
                  const contact = contactMap.get(draft.contactId);
                  const approvedOrShared =
                    draft.status === 'approved' || draft.status === 'shared';
                  const shareHref = approvedOrShared
                    ? buildShareHref(
                        draft.channel,
                        contact,
                        draft.subject,
                        draft.messageBody,
                        tr(d.defaultEmailSubject, { title: debt?.title || tc.appName })
                      )
                    : null;
                  const channelLabel = d.channels[draft.channel] ?? draft.channel.toUpperCase();
                  const toneLabel =
                    d.tones[draft.tone as keyof typeof d.tones] ?? draft.tone;

                  return (
                    <Panel key={draft.id} className="p-5 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {contact?.name || d.contactLabel} · {channelLabel} · {toneLabel}
                          </div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {debt?.title || d.colAgreement}
                          </div>
                        </div>
                        <span
                          className={`text-xs font-medium ${
                            draft.status === 'pending_approval'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {draft.status === 'pending_approval'
                            ? d.needsApprovalShort
                            : draft.status === 'approved'
                              ? tc.approved
                              : d.sharedBadge}
                        </span>
                      </div>
                      {draft.subject && (
                        <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          {d.subjectPrefix} {draft.subject}
                        </div>
                      )}
                      <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                        {draft.messageBody}
                      </p>
                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => void onDismissDraft(draft.id).catch(() => {})}
                          className="text-xs text-slate-500 hover:text-rose-600 cursor-pointer"
                        >
                          {tc.dismiss}
                        </button>
                        <div className="flex items-center gap-2">
                          {!approvedOrShared ? (
                            <button
                              type="button"
                              onClick={() => void onApproveDraft(draft.id).catch(() => {})}
                              className={`${primaryBtnClassName} text-xs py-1.5 px-3`}
                            >
                              {d.approveForSharingBtn}
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleCopyDraft(draft)}
                                className={`${secondaryBtnClassName} text-xs py-1.5 px-3`}
                              >
                                {copiedId === draft.id ? d.copied : d.copyBtn}
                              </button>
                              {(isNativeApp() || typeof navigator.share === 'function') && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const shared = await shareMessageNatively({
                                      title:
                                        draft.subject ||
                                        tr(d.defaultEmailSubject, { title: debt?.title || tc.appName }),
                                      text: draft.messageBody,
                                      dialogTitle: tc.appName,
                                    });
                                    if (shared) {
                                      void onMarkDraftShared(draft.id).catch(() => {});
                                    }
                                  }}
                                  className={`${secondaryBtnClassName} inline-flex items-center gap-1.5 text-xs py-1.5 px-3`}
                                >
                                  <Share2 className="w-3.5 h-3.5" />
                                  <span>{dict.mobile.nativeShareBtn}</span>
                                </button>
                              )}
                              {shareHref && (
                                <a
                                  href={shareHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => void onMarkDraftShared(draft.id).catch(() => {})}
                                  className={`${primaryBtnClassName} text-xs py-1.5 px-3`}
                                >
                                  {tr(d.openChannelBtn, { channel: channelLabel })}
                                </a>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </Panel>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* Contact Modal */}
      <Modal
        open={contactModalOpen}
        onClose={() => {
          setModalError(null);
          setContactModalOpen(false);
        }}
        title={editingContact ? d.editContactTitle : d.addContactTitle}
      >
        <form onSubmit={handleSaveContact} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="ct-name">{d.fullNameLabel}</FieldLabel>
              <input
                id="ct-name"
                required
                value={cName}
                onChange={(e) => setCName(e.target.value)}
                placeholder={d.fullNamePlaceholder}
                className={inputClassName}
              />
            </div>
            <div>
              <FieldLabel htmlFor="ct-rel">{d.relationshipLabel}</FieldLabel>
              <select
                id="ct-rel"
                value={cRelationship}
                onChange={(e) => setCRelationship(e.target.value as ContactRelationship)}
                className={inputClassName}
              >
                <option value="friend">{d.relationships.friend}</option>
                <option value="family">{d.relationships.family}</option>
                <option value="landlord">{d.relationships.landlord}</option>
                <option value="lender">{d.relationships.lender}</option>
                <option value="colleague">{d.relationships.colleague}</option>
                <option value="other">{d.relationships.other}</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="ct-wa">{d.whatsappNumber}</FieldLabel>
              <input
                id="ct-wa"
                value={cWhatsapp}
                onChange={(e) => setCWhatsapp(e.target.value)}
                placeholder="+250 788 000 000"
                className={inputClassName}
              />
            </div>
            <div>
              <FieldLabel htmlFor="ct-phone">{d.smsPhoneLabel}</FieldLabel>
              <input
                id="ct-phone"
                value={cPhone}
                onChange={(e) => setCPhone(e.target.value)}
                placeholder="+250 788 000 000"
                className={inputClassName}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-1">
              <FieldLabel htmlFor="ct-email">{tc.email}</FieldLabel>
              <input
                id="ct-email"
                type="email"
                value={cEmail}
                onChange={(e) => setCEmail(e.target.value)}
                placeholder="name@example.com"
                className={inputClassName}
              />
            </div>
            <div>
              <FieldLabel htmlFor="ct-chan">{d.preferredChannel}</FieldLabel>
              <select
                id="ct-chan"
                value={cChannel}
                onChange={(e) => setCChannel(e.target.value as MessageChannel)}
                className={inputClassName}
              >
                <option value="whatsapp">{d.channels.whatsapp}</option>
                <option value="sms">{d.channels.sms}</option>
                <option value="email">{d.channels.email}</option>
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="ct-scope">{tc.scope}</FieldLabel>
              <select
                id="ct-scope"
                value={cScope}
                onChange={(e) => setCScope(e.target.value as RecordScope)}
                className={inputClassName}
              >
                <option value="personal">{tc.personal}</option>
                <option value="shared">{tc.shared}</option>
              </select>
            </div>
          </div>
          <div>
            <FieldLabel htmlFor="ct-notes">{tc.notes}</FieldLabel>
            <input
              id="ct-notes"
              value={cNotes}
              onChange={(e) => setCNotes(e.target.value)}
              placeholder={d.contactNotesPlaceholder}
              className={inputClassName}
            />
          </div>
          {modalError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
            >
              {modalError}
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setModalError(null);
                setContactModalOpen(false);
              }}
              className={secondaryBtnClassName}
            >
              {tc.cancel}
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClassName}>
              {saving ? tc.saving : editingContact ? d.saveContactBtn : d.createContactBtn}
            </button>
          </div>
        </form>
      </Modal>

      {/* Create / Edit Debt Agreement Modal */}
      <Modal
        open={debtModalOpen}
        onClose={() => {
          setModalError(null);
          setDebtModalOpen(false);
          setEditingDebt(null);
        }}
        title={editingDebt ? d.editDebtTitle : d.newDebt}
        subtitle={editingDebt ? d.editDebtSubtitle : d.newDebtSubtitle}
      >
        <form onSubmit={handleSaveDebt} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="db-dir">{d.directionLabel}</FieldLabel>
              <select
                id="db-dir"
                value={dDirection}
                onChange={(e) => setDDirection(e.target.value as DebtDirection)}
                className={inputClassName}
              >
                <option value="owed_to_me">{d.directionOwedToMe}</option>
                <option value="owed_by_me">{d.directionOwedByMe}</option>
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="db-ct">{d.contactLabel}</FieldLabel>
              <select
                id="db-ct"
                required
                value={dContactId}
                onChange={(e) => setDContactId(e.target.value)}
                className={inputClassName}
              >
                {data.contacts.map((ct) => (
                  <option key={ct.id} value={ct.id}>
                    {ct.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <FieldLabel htmlFor="db-title">{d.agreementTitleLabel}</FieldLabel>
            <input
              id="db-title"
              required
              value={dTitle}
              onChange={(e) => setDTitle(e.target.value)}
              placeholder={d.agreementTitlePlaceholder}
              className={inputClassName}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <FieldLabel htmlFor="db-amt">{d.principalShort}</FieldLabel>
              <input
                id="db-amt"
                type="number"
                step={dCurrency === 'RWF' || dCurrency === 'JPY' ? '1' : '0.01'}
                min={dCurrency === 'RWF' || dCurrency === 'JPY' ? '1' : '0.01'}
                required
                value={dPrincipal}
                onChange={(e) => setDPrincipal(e.target.value)}
                placeholder={dCurrency === 'RWF' || dCurrency === 'JPY' ? '0' : '0.00'}
                className={`${inputClassName} font-mono-num`}
              />
            </div>
            <div>
              <FieldLabel htmlFor="db-curr">{d.currencyLabel}</FieldLabel>
              <select
                id="db-curr"
                value={dCurrency}
                onChange={(e) => setDCurrency(e.target.value)}
                className={inputClassName}
              >
                {SUPPORTED_CURRENCIES.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="db-int">{d.aprLabel}</FieldLabel>
              <input
                id="db-int"
                type="number"
                step="0.1"
                min="0"
                value={dInterest}
                onChange={(e) => setDInterest(e.target.value)}
                className={`${inputClassName} font-mono-num`}
              />
            </div>
            <div>
              <FieldLabel htmlFor="db-scope">{tc.scope}</FieldLabel>
              <select
                id="db-scope"
                value={dScope}
                onChange={(e) => setDScope(e.target.value as RecordScope)}
                className={inputClassName}
              >
                <option value="personal">{tc.personal}</option>
                <option value="shared">{tc.shared}</option>
              </select>
            </div>
          </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <FieldLabel htmlFor="db-agdate">{d.agreementDate}</FieldLabel>
                <input
                  id="db-agdate"
                  type="date"
                  required
                  value={dAgreementDate}
                  onChange={(e) => setDAgreementDate(e.target.value)}
                  className={inputClassName}
                />
              </div>
              <div>
                <FieldLabel htmlFor="db-duedate">{d.firstFinalDueLabel}</FieldLabel>
                <input
                  id="db-duedate"
                  type="date"
                  required
                  value={dDueDate}
                  onChange={(e) => setDDueDate(e.target.value)}
                  className={inputClassName}
                />
              </div>
              {!editingDebt && (
                <>
                  <div>
                    <FieldLabel htmlFor="db-freq">{d.repaymentPlanLabel}</FieldLabel>
                    <select
                      id="db-freq"
                      value={dFrequency}
                      onChange={(e) => setDFrequency(e.target.value as InstallmentFrequency)}
                      className={inputClassName}
                    >
                      <option value="one_time">{d.frequencies.one_time}</option>
                      <option value="weekly">{d.frequencies.weekly}</option>
                      <option value="biweekly">{d.frequencies.biweekly}</option>
                      <option value="monthly">{d.frequencies.monthly}</option>
                    </select>
                  </div>
                  <div>
                    <FieldLabel htmlFor="db-inst">{d.installmentCount}</FieldLabel>
                    <input
                      id="db-inst"
                      type="number"
                      min="1"
                      max="120"
                      disabled={dFrequency === 'one_time'}
                      value={dFrequency === 'one_time' ? '1' : dInstallments}
                      onChange={(e) => setDInstallments(e.target.value)}
                      className={`${inputClassName} font-mono-num`}
                    />
                  </div>
                </>
              )}
            </div>

          <div>
            <FieldLabel htmlFor="db-terms">{d.agreementTerms}</FieldLabel>
            <textarea
              id="db-terms"
              rows={2}
              value={dTerms}
              onChange={(e) => setDTerms(e.target.value)}
              placeholder={d.termsPlaceholder}
              className={inputClassName}
            />
          </div>

          {modalError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
            >
              {modalError}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setModalError(null);
                setDebtModalOpen(false);
                setEditingDebt(null);
              }}
              className={secondaryBtnClassName}
            >
              {tc.cancel}
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClassName}>
              {saving
                ? tc.saving
                : editingDebt
                  ? d.updateAgreementBtn
                  : d.saveAgreementBtn}
            </button>
          </div>
        </form>
      </Modal>

      {/* Record Repayment Modal */}
      <Modal
        open={payModalOpen}
        onClose={() => {
          setModalError(null);
          setPayModalOpen(false);
        }}
        title={d.recordPaymentModalTitle}
      >
        <form onSubmit={handleSavePayment} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="pay-amt">
                {d.repaymentAmount}
                {payTargetDebt?.currency ? ` (${payTargetDebt.currency})` : ''}
              </FieldLabel>
              <input
                id="pay-amt"
                type="number"
                step={
                  (payTargetDebt?.currency || currency) === 'RWF' ||
                  (payTargetDebt?.currency || currency) === 'JPY'
                    ? '1'
                    : '0.01'
                }
                min={
                  (payTargetDebt?.currency || currency) === 'RWF' ||
                  (payTargetDebt?.currency || currency) === 'JPY'
                    ? '1'
                    : '0.01'
                }
                max={payTargetDebt ? toNumber(payTargetDebt.remainingAmount) : undefined}
                required
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                placeholder={
                  (payTargetDebt?.currency || currency) === 'RWF' ||
                  (payTargetDebt?.currency || currency) === 'JPY'
                    ? '0'
                    : '0.00'
                }
                className={`${inputClassName} font-mono-num`}
              />
              {payTargetDebt && (
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {tr(d.maxRemainingHint, {
                    amount: formatCurrency(
                      payTargetDebt.remainingAmount,
                      payTargetDebt.currency || currency,
                      locale
                    ),
                  })}
                </p>
              )}
            </div>
            <div>
              <FieldLabel htmlFor="pay-date">{d.paymentDate}</FieldLabel>
              <input
                id="pay-date"
                type="date"
                required
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className={inputClassName}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="pay-method">{d.paymentMethod}</FieldLabel>
              <select
                id="pay-method"
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
                className={inputClassName}
              >
                <option value="bank_transfer">{d.methods.bank_transfer}</option>
                <option value="cash">{d.methods.cash}</option>
                <option value="digital_wallet">{d.methods.digital_wallet}</option>
                <option value="card">{d.methods.card}</option>
                <option value="other">{d.methods.other}</option>
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="pay-acc">{tc.account}</FieldLabel>
              <select
                id="pay-acc"
                value={payAccountId}
                onChange={(e) => setPayAccountId(e.target.value)}
                className={inputClassName}
              >
                <option value="">{d.offLedgerOption}</option>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.currency || currency})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {payAccountId && (
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={paySyncLedger}
                onChange={(e) => setPaySyncLedger(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span>{d.syncLedgerCheckbox}</span>
            </label>
          )}

          <div>
            <FieldLabel htmlFor="pay-notes">{d.paymentRefLabel}</FieldLabel>
            <input
              id="pay-notes"
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              placeholder={d.paymentRefPlaceholder}
              className={inputClassName}
            />
          </div>

          {modalError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
            >
              {modalError}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setModalError(null);
                setPayModalOpen(false);
              }}
              className={secondaryBtnClassName}
            >
              {tc.cancel}
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClassName}>
              {saving ? tc.saving : d.confirmRepaymentBtn}
            </button>
          </div>
        </form>
      </Modal>

      {/* AI Draft Message Generator Modal */}
      <Modal
        open={draftModalOpen}
        onClose={() => {
          setModalError(null);
          setDraftModalOpen(false);
        }}
        title={d.draftModalTitle}
        subtitle={d.draftModalSubtitle2}
      >
        <form onSubmit={handleGenerateDraft} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="dr-chan">{d.channelLabel}</FieldLabel>
              <select
                id="dr-chan"
                value={draftChannel}
                onChange={(e) => setDraftChannel(e.target.value as MessageChannel)}
                className={inputClassName}
              >
                <option value="whatsapp">{d.channels.whatsapp}</option>
                <option value="sms">{d.channels.sms}</option>
                <option value="email">{d.channels.email}</option>
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="dr-tone">{d.toneLabel}</FieldLabel>
              <select
                id="dr-tone"
                value={draftTone}
                onChange={(e) =>
                  setDraftTone(e.target.value as 'friendly' | 'neutral' | 'firm' | 'thank_you')
                }
                className={inputClassName}
              >
                <option value="friendly">{d.tones.friendly}</option>
                <option value="neutral">{d.tones.neutral}</option>
                <option value="firm">{d.tones.firm}</option>
                <option value="thank_you">{d.tones.thank_you}</option>
              </select>
            </div>
          </div>

          <div>
            <FieldLabel htmlFor="dr-ctx">{d.extraContextLabel}</FieldLabel>
            <textarea
              id="dr-ctx"
              rows={2}
              value={draftContext}
              onChange={(e) => setDraftContext(e.target.value)}
              placeholder={d.extraContextPlaceholder}
              className={inputClassName}
            />
          </div>

          {modalError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
            >
              {modalError}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setModalError(null);
                setDraftModalOpen(false);
              }}
              className={secondaryBtnClassName}
            >
              {tc.cancel}
            </button>
            <button type="submit" disabled={generatingDraft} className={primaryBtnClassName}>
              {generatingDraft ? d.generatingDraft : d.generateDraftBtn}
            </button>
          </div>
        </form>
      </Modal>

      {/* Reserve Funds for Debt Repayment Modal */}
      <Modal
        open={reserveModalOpen}
        onClose={() => {
          setModalError(null);
          setReserveModalOpen(false);
        }}
        title={d.reserveModalTitle}
        subtitle={d.reserveModalSubtitle}
      >
        <form onSubmit={handleCreateDebtReservation} className="space-y-4">
          <div>
            <FieldLabel htmlFor="dr-acc">{d.linkedAccount}</FieldLabel>
            <select
              id="dr-acc"
              required
              value={resAccountId}
              onChange={(e) => setResAccountId(e.target.value)}
              className={inputClassName}
            >
              {data.accounts
                .filter((a) => a.type !== 'credit')
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatCurrency(a.balance, a.currency || currency, locale)})
                  </option>
                ))}
            </select>
          </div>
          <div>
            <FieldLabel htmlFor="dr-res-amt">{d.amountToReserveLabel}</FieldLabel>
            <input
              id="dr-res-amt"
              type="number"
              step={
                (accountMap.get(Number(resAccountId))?.currency || currency) === 'RWF' ||
                (accountMap.get(Number(resAccountId))?.currency || currency) === 'JPY'
                  ? '1'
                  : '0.01'
              }
              min={
                (accountMap.get(Number(resAccountId))?.currency || currency) === 'RWF' ||
                (accountMap.get(Number(resAccountId))?.currency || currency) === 'JPY'
                  ? '1'
                  : '0.01'
              }
              required
              value={resAmount}
              onChange={(e) => setResAmount(e.target.value)}
              placeholder={
                (accountMap.get(Number(resAccountId))?.currency || currency) === 'RWF' ||
                (accountMap.get(Number(resAccountId))?.currency || currency) === 'JPY'
                  ? '0'
                  : '0.00'
              }
              className={`${inputClassName} font-mono-num`}
            />
          </div>
          {modalError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
            >
              {modalError}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setModalError(null);
                setReserveModalOpen(false);
              }}
              className={secondaryBtnClassName}
            >
              {tc.cancel}
            </button>
            <button type="submit" disabled={saving} className={primaryBtnClassName}>
              {saving ? d.reservingBtn : d.createReservationBtn}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmDeleteDebt !== null}
        onClose={() => !deletingTarget && setConfirmDeleteDebt(null)}
        onConfirm={async () => {
          if (!confirmDeleteDebt) return;
          setDeletingTarget(true);
          try {
            await onDeleteDebt(confirmDeleteDebt.id);
            setConfirmDeleteDebt(null);
          } catch {
            setConfirmDeleteDebt(null);
          } finally {
            setDeletingTarget(false);
          }
        }}
        title={tc.confirmDeleteTitle}
        message={
          confirmDeleteDebt
            ? `${confirmDeleteDebt.title} (${formatCurrency(
                confirmDeleteDebt.remainingAmount,
                confirmDeleteDebt.currency || currency,
                locale
              )})`
            : ''
        }
        confirmLabel={tc.delete}
        confirmingLabel={tc.deleting}
        loading={deletingTarget}
      />

      <ConfirmDialog
        open={confirmDeleteContact !== null}
        onClose={() => !deletingTarget && setConfirmDeleteContact(null)}
        onConfirm={async () => {
          if (!confirmDeleteContact) return;
          setDeletingTarget(true);
          try {
            await onDeleteContact(confirmDeleteContact.id);
            setConfirmDeleteContact(null);
          } catch {
            setConfirmDeleteContact(null);
          } finally {
            setDeletingTarget(false);
          }
        }}
        title={tc.confirmDeleteTitle}
        message={confirmDeleteContact ? confirmDeleteContact.name : ''}
        confirmLabel={tc.delete}
        confirmingLabel={tc.deleting}
        loading={deletingTarget}
      />

      <ConfirmDialog
        open={confirmDeleteAttachment !== null}
        onClose={() => !deletingTarget && setConfirmDeleteAttachment(null)}
        onConfirm={async () => {
          if (!confirmDeleteAttachment) return;
          setDeletingTarget(true);
          try {
            await onDeleteAttachment(confirmDeleteAttachment.id);
            setConfirmDeleteAttachment(null);
          } catch {
            setConfirmDeleteAttachment(null);
          } finally {
            setDeletingTarget(false);
          }
        }}
        title={tc.confirmDeleteTitle}
        message={confirmDeleteAttachment ? confirmDeleteAttachment.fileName : ''}
        confirmLabel={tc.delete}
        confirmingLabel={tc.deleting}
        loading={deletingTarget}
      />

      <ConfirmDialog
        open={confirmDeletePayment !== null}
        onClose={() => !deletingTarget && setConfirmDeletePayment(null)}
        onConfirm={async () => {
          if (!confirmDeletePayment) return;
          setDeletingTarget(true);
          try {
            await onDeletePayment(
              confirmDeletePayment.payment.debtId,
              confirmDeletePayment.payment.id
            );
            setConfirmDeletePayment(null);
          } catch {
            setConfirmDeletePayment(null);
          } finally {
            setDeletingTarget(false);
          }
        }}
        title={d.deletePaymentTitle}
        message={
          confirmDeletePayment
            ? tr(d.deletePaymentConfirm, {
                amount: formatCurrency(
                  confirmDeletePayment.payment.amount,
                  confirmDeletePayment.debtCurrency,
                  locale
                ),
                title: confirmDeletePayment.debtTitle,
              })
            : ''
        }
        confirmLabel={tc.delete}
        confirmingLabel={tc.deleting}
        loading={deletingTarget}
      />
    </div>
  );
};

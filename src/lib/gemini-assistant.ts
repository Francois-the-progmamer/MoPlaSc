import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export type SupportedAiLanguage = 'en' | 'rw' | 'fr';

const LANGUAGE_NAMES: Record<SupportedAiLanguage, string> = {
  en: 'English',
  rw: 'Kinyarwanda (natural, idiomatic native Rwandan financial phrasing)',
  fr: 'French (fluent, professional personal-finance French)',
};

export class AiServiceError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = 'AiServiceError';
    this.status = status;
  }
}

function getConfiguredApiKey(): string {
  const raw =
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_API_KEY?.trim() ||
    '';
  if (!raw || raw === 'MY_GEMINI_API_KEY') {
    throw new AiServiceError(
      'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
      503
    );
  }
  return raw;
}

function getAiClient(): GoogleGenAI {
  const apiKey = getConfiguredApiKey();
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeGeminiError(error: unknown): AiServiceError {
  if (error instanceof AiServiceError) return error;

  const rawMsg = error instanceof Error ? error.message : String(error ?? 'Unknown AI error');
  const lower = rawMsg.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('api key not valid')) {
    return new AiServiceError(
      'The configured Gemini API key is invalid. Please update GEMINI_API_KEY in Settings > Secrets.',
      400
    );
  }
  if (lower.includes('permission_denied') || lower.includes('403')) {
    return new AiServiceError(
      'Gemini API access was denied for this key or project. Verify permissions in Settings > Secrets.',
      403
    );
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return new AiServiceError(
      'Gemini API rate limit or quota reached. Please wait a moment and try again.',
      429
    );
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return new AiServiceError(
      'The configured Gemini model could not be found or is unavailable right now.',
      404
    );
  }
  if (lower.includes('timed out') || lower.includes('timeout') || lower.includes('abort')) {
    return new AiServiceError(
      'The AI assistant request timed out. Please retry in a few seconds.',
      504
    );
  }

  return new AiServiceError(
    rawMsg || 'AI assistant request failed. Please verify your Gemini API configuration and try again.',
    502
  );
}

function isRetryableError(err: AiServiceError): boolean {
  if (err.status === 429 || err.status === 503 || err.status === 500) return true;
  const msg = err.message.toLowerCase();
  return msg.includes('fetch failed') || msg.includes('econnreset') || msg.includes('unavailable');
}

async function withTimeoutAndRetry<T>(
  operation: () => Promise<T>,
  timeoutMs = 45000,
  maxRetries = 2
): Promise<T> {
  let lastErr: AiServiceError | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await Promise.race<T>([
        operation(),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new AiServiceError('AI request timed out after 45 seconds.', 504)),
            timeoutMs
          )
        ),
      ]);
      return result;
    } catch (err) {
      const normalized = normalizeGeminiError(err);
      lastErr = normalized;
      if (attempt < maxRetries && isRetryableError(normalized)) {
        const delayMs = 600 * Math.pow(2, attempt);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw normalized;
    }
  }

  throw lastErr ?? new AiServiceError('AI assistant request failed.', 502);
}

export function extractJsonFromModelText(raw: string): string {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fencedMatch && fencedMatch[1]) {
    return fencedMatch[1].trim();
  }
  return trimmed;
}

export interface AssistantDraftProposal {
  title: string;
  summary: string;
  actionType:
    | 'create_transaction'
    | 'create_budget'
    | 'update_budget'
    | 'create_goal'
    | 'contribute_goal'
    | 'record_contribution'
    | 'create_bill'
    | 'create_reservation'
    | 'create_reminder';
  payload: {
    accountId?: number;
    categoryId?: number;
    goalId?: number;
    type?: string;
    amount?: number;
    merchant?: string;
    date?: string;
    status?: 'cleared' | 'pending';
    scope?: 'personal' | 'shared';
    name?: string;
    monthlyLimit?: number;
    title?: string;
    targetAmount?: number;
    targetDate?: string;
    priority?: string;
    dueDay?: number;
    autopay?: boolean;
    targetType?: string;
    purpose?: string;
    dueDate?: string;
    reminderDate?: string;
    note?: string;
  };
}

export interface AssistantReply {
  answer: string;
  actionDrafts: AssistantDraftProposal[];
}

export interface AuthorizedFinanceSnapshot {
  language: SupportedAiLanguage;
  workspaceName: string;
  userRole: string;
  currency: string;
  currentDate: string;
  accounts: {
    id: number;
    name: string;
    type: string;
    currency: string;
    balance: string;
    reservedAmount: number;
    availableBalance: number;
    isShared: boolean;
  }[];
  categories: {
    id: number;
    name: string;
    type: string;
    monthlyLimit: string;
    scope: string;
    currentMonthSpend: number;
  }[];
  goals: {
    id: number;
    title: string;
    currentAmount: string;
    targetAmount: string;
    remainingAmount: number;
    targetDate: string;
    scope: string;
  }[];
  bills: {
    id: number;
    title: string;
    kind: string;
    frequency: string;
    amount: string;
    dueDay: number;
    nextDueDate: string | null;
    lastPaidMonth: string | null;
    isActive: boolean;
    scope: string;
  }[];
  debts: {
    id: number;
    title: string;
    contactName: string;
    direction: string;
    currency: string;
    principalAmount: string;
    remainingAmount: string;
    dueDate: string;
    status: string;
    installmentCount: number;
    scope: string;
  }[];
  reservations: {
    id: number;
    title: string;
    purpose: string;
    amount: string;
    accountName: string;
    dueDate: string | null;
    scope: string;
  }[];
  reminders: {
    id: number;
    title: string;
    dueDate: string;
    reminderDate: string;
    category: string;
    amount: string | null;
    status: string;
  }[];
  recentTransactions: {
    id: number;
    date: string;
    merchant: string;
    amount: string;
    currency: string;
    type: string;
    status: 'cleared' | 'pending';
    categoryName: string;
    accountName: string;
    scope: string;
  }[];
  pendingTransactions: {
    id: number;
    date: string;
    merchant: string;
    amount: string;
    currency: string;
    type: string;
    accountName: string;
  }[];
  pendingSummary: {
    pendingIncome: number;
    pendingExpenses: number;
    pendingCount: number;
  };
  monthlySummary: {
    income: number;
    expenses: number;
    netCashflow: number;
    totalAssets: number;
    totalReserved: number;
    availableLiquidFunds: number;
    totalCreditDebt: number;
    owedByMeTotal: number;
    owedToMeTotal: number;
    netWorth: number;
  };
  baselineRunRate: {
    monthlyIncome: number;
    monthlyExpenses: number;
    monthlyBills: number;
    monthlyNet: number;
    startingNetWorth: number;
  };
  forecastHorizons: {
    horizon: '30d' | '90d' | '6m' | '1y' | '3y' | '5y';
    endDate: string;
    conservativeNetWorth: number;
    expectedNetWorth: number;
    optimisticNetWorth: number;
  }[];
  upcomingNext30Days: {
    kind: 'bill' | 'debt' | 'reservation' | 'reminder';
    title: string;
    date: string;
    amount: string | null;
  }[];
}

export async function askFinancialAssistant(
  snapshot: AuthorizedFinanceSnapshot,
  question: string,
  history: { role: string; content: string }[]
): Promise<AssistantReply> {
  const ai = getAiClient();
  const targetLang = LANGUAGE_NAMES[snapshot.language] ?? LANGUAGE_NAMES.en;

  const recentTurns = history
    .slice(-12)
    .filter((m) => m.content && m.content.trim())
    .map((m) => ({
      role: m.role === 'user' ? ('user' as const) : ('model' as const),
      parts: [{ text: m.content.trim() }],
    }));

  const currentUserTurn = {
    role: 'user' as const,
    parts: [
      {
        text: [
          `ACTIVE USER LANGUAGE: ${targetLang} (${snapshot.language})`,
          'AUTHORIZED HOUSEHOLD FINANCIAL SNAPSHOT (strictly scoped to this user):',
          JSON.stringify(snapshot, null, 2),
          `\nUSER MESSAGE:\n${question}`,
        ].join('\n'),
      },
    ],
  };

  const response = await withTimeoutAndRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: [...recentTurns, currentUserTurn],
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'You are the MoPlaSc AI Financial Assistant for personal and household money management. ' +
          'STRICT RESPONSE RULE: Answer ONLY the exact question the user asked. Do NOT volunteer unrequested breakdowns, extra categories, forecasts, advice, disclaimers, introductions, or closing summaries. ' +
          'MATCH USER BREVITY: If the user asks in a few words or asks a single direct question, give the direct answer in 1-2 short, plain sentences (or a single concise line). Only provide a detailed list or breakdown when the user explicitly asks for details, a list, or a breakdown. ' +
          'Use simple, everyday words anyone without financial literacy can easily understand. ' +
          `Respond in ${targetLang} by default, unless the user explicitly asks in their message to answer in English, Kinyarwanda, or French. ` +
          'When replying in Kinyarwanda or French, use natural, fluent, grammatically authentic phrasing. ' +
          'NEVER translate user-entered personal names, contact names, account names, merchant descriptions, dates, or currency codes, and NEVER alter any numeric values. ' +
          'Individual accounts, debts, and recentTransactions list their native currency code (`currency`), whereas `monthlySummary`, `baselineRunRate`, and `forecastHorizons` are already converted into `snapshot.currency`. Never invent exchange rates or figures beyond the snapshot. ' +
          'Use ONLY the authorized real user data and pre-computed forecasts provided in the snapshot. Do NOT invent balances, transactions, or estimates. ' +
          'CRITICAL RULE: Pending transactions (`status: "pending"`, listed in `pendingTransactions` and `pendingSummary`) have NOT happened yet. They are NEVER included in account balances, `availableLiquidFunds` (Safe to Spend), or `monthlySummary` income/expenses. Never treat expected pending income as cash available to spend today. ' +
          'Distinguish total account balance from money left after set-aside holds (`availableLiquidFunds`) only when relevant to the question. ' +
          'If needed records are missing or empty, state that briefly in one sentence. ' +
          'Return `actionDrafts` ONLY when the user asks to record, create, or change something, using exact snapshot IDs (`accountId`, `categoryId`, `goalId`) and writing `title` and `summary` in the reply language; when `actionDrafts` is non-empty, add one short sentence noting confirmation is required. If `actionDrafts` is empty, do NOT mention drafts or confirmation.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            answer: {
              type: Type.STRING,
              description:
                'Direct, concise answer addressing only what the user asked and matching the user’s brevity (1-2 short sentences unless details were requested).',
            },
            actionDrafts: {
              type: Type.ARRAY,
              description: 'Optional list of proposed actions requiring user confirmation.',
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  summary: { type: Type.STRING },
                  actionType: {
                    type: Type.STRING,
                    description:
                      'One of: create_transaction, create_budget, update_budget, create_goal, contribute_goal, record_contribution, create_bill, create_reservation, create_reminder',
                  },
                  payload: {
                    type: Type.OBJECT,
                    properties: {
                      accountId: { type: Type.INTEGER },
                      categoryId: { type: Type.INTEGER },
                      goalId: { type: Type.INTEGER },
                      type: { type: Type.STRING },
                      amount: { type: Type.NUMBER },
                      merchant: { type: Type.STRING },
                      date: { type: Type.STRING },
                      status: { type: Type.STRING },
                      scope: { type: Type.STRING },
                      name: { type: Type.STRING },
                      monthlyLimit: { type: Type.NUMBER },
                      title: { type: Type.STRING },
                      targetAmount: { type: Type.NUMBER },
                      targetDate: { type: Type.STRING },
                      priority: { type: Type.STRING },
                      dueDay: { type: Type.INTEGER },
                      autopay: { type: Type.BOOLEAN },
                      targetType: { type: Type.STRING },
                      purpose: { type: Type.STRING },
                      dueDate: { type: Type.STRING },
                      reminderDate: { type: Type.STRING },
                      note: { type: Type.STRING },
                    },
                  },
                },
                required: ['title', 'summary', 'actionType', 'payload'],
              },
            },
          },
          required: ['answer', 'actionDrafts'],
        },
      },
    })
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new AiServiceError('Empty response received from AI financial assistant.', 502);
  }

  let parsed: AssistantReply;
  try {
    parsed = JSON.parse(extractJsonFromModelText(rawText)) as AssistantReply;
  } catch {
    return {
      answer: rawText,
      actionDrafts: [],
    };
  }

  return {
    answer: parsed.answer?.trim() || 'No analysis generated.',
    actionDrafts: Array.isArray(parsed.actionDrafts) ? parsed.actionDrafts : [],
  };
}

export interface RepaymentMessageContext {
  language?: SupportedAiLanguage;
  senderName: string;
  contactName: string;
  relationship: string;
  debtTitle: string;
  direction: 'owed_by_me' | 'owed_to_me';
  currency: string;
  principalAmount: string;
  remainingAmount: string;
  dueDate: string;
  agreementTerms: string | null;
  nextInstallment: {
    installmentNumber: number;
    dueDate: string;
    amountDue: string;
    amountPaid: string;
  } | null;
  channel: 'whatsapp' | 'sms' | 'email';
  tone: 'friendly' | 'neutral' | 'firm' | 'thank_you';
  customContext?: string;
}

export async function generateRepaymentMessageDraft(
  ctx: RepaymentMessageContext
): Promise<{ subject: string | null; messageBody: string }> {
  const ai = getAiClient();
  const langKey: SupportedAiLanguage = ctx.language ?? 'en';
  const targetLang = LANGUAGE_NAMES[langKey];

  const channelGuidance =
    ctx.channel === 'sms'
      ? 'Keep the SMS concise, plain text, clear, and ideally under 300 characters with no markdown.'
      : ctx.channel === 'whatsapp'
        ? 'Format naturally for WhatsApp: concise, warm, clear numeric figures, no markdown headings.'
        : 'Format as a clear professional personal Email with an informative subject line and polite sign-off.';

  const directionGuidance =
    ctx.direction === 'owed_to_me'
      ? `The sender (${ctx.senderName}) lent money or is owed money by ${ctx.contactName}. Draft a message to ${ctx.contactName} following up or confirming repayment details.`
      : `The sender (${ctx.senderName}) owes money to ${ctx.contactName}. Draft a proactive message from ${ctx.senderName} to ${ctx.contactName} updating on repayment or confirming payment timing.`;

  const prompt = [
    `TARGET MESSAGE LANGUAGE: ${targetLang} (${langKey}) — unless customContext explicitly requests another language.`,
    'AUTHORIZED DEBT & AGREEMENT RECORD:',
    JSON.stringify(ctx, null, 2),
    `INSTRUCTION: ${directionGuidance} Tone: ${ctx.tone}. Channel: ${ctx.channel}. ${channelGuidance}`,
  ].join('\n\n');

  const response = await withTimeoutAndRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction:
          'You draft polite, accurate personal repayment messages for WhatsApp, SMS, or Email based strictly on the provided debt record. ' +
          `Write the message in ${targetLang} unless the user explicitly requested a different language in customContext. ` +
          'Preserve personal names, debt dates, currency codes, and exact numeric amounts untouched. Never invent terms or threaten legal action. ' +
          'Return structured JSON with `subject` (populated for email, empty string for whatsapp/sms) and `messageBody`.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            subject: {
              type: Type.STRING,
              description: 'Email subject line (empty string for WhatsApp or SMS).',
            },
            messageBody: {
              type: Type.STRING,
              description: 'Ready-to-review message body.',
            },
          },
          required: ['subject', 'messageBody'],
        },
      },
    })
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new AiServiceError('Empty draft returned by Gemini.', 502);
  }
  const parsed = JSON.parse(extractJsonFromModelText(rawText)) as {
    subject?: string;
    messageBody?: string;
  };
  if (!parsed.messageBody?.trim()) {
    throw new AiServiceError('AI draft message was empty.', 502);
  }
  return {
    subject:
      ctx.channel === 'email'
        ? parsed.subject?.trim() || ctx.debtTitle
        : null,
    messageBody: parsed.messageBody.trim(),
  };
}

export interface ParsedStatementRow {
  date: string;
  merchant: string;
  amount: number;
  type: 'expense' | 'income';
  suggestedCategory: string;
  notes: string;
}

export async function parsePdfStatementWithGemini(
  base64Pdf: string,
  fileName: string
): Promise<ParsedStatementRow[]> {
  const ai = getAiClient();

  const response = await withTimeoutAndRetry(
    () =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: base64Pdf,
              },
            },
            {
              text:
                `Extract every individual financial transaction line item from this PDF statement (${fileName}). ` +
                'Ignore summary totals, opening/closing balance lines, and legal footers. ' +
                'Return positive numbers for amount, format date strictly as YYYY-MM-DD, classify type as "income" for deposits/credits/payroll and "expense" for purchases/debits/withdrawals/fees, and suggest a concise personal finance category name.',
            },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                date: { type: Type.STRING },
                merchant: { type: Type.STRING },
                amount: { type: Type.NUMBER },
                type: { type: Type.STRING },
                suggestedCategory: { type: Type.STRING },
                notes: { type: Type.STRING },
              },
              required: ['date', 'merchant', 'amount', 'type'],
            },
          },
        },
      }),
    60000,
    1
  );

  const text = extractJsonFromModelText(response.text ?? '[]') || '[]';
  const rows = JSON.parse(text) as Partial<ParsedStatementRow>[];
  return rows
    .filter((r) => r.merchant && Number(r.amount) > 0)
    .map((r) => ({
      date:
        typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date)
          ? r.date
          : new Date().toISOString().slice(0, 10),
      merchant: String(r.merchant).slice(0, 100),
      amount: Math.abs(Number(r.amount)),
      type: r.type === 'income' ? 'income' : 'expense',
      suggestedCategory: String(r.suggestedCategory || ''),
      notes: String(r.notes || ''),
    }));
}

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  Globe,
  RotateCcw,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { SUPPORTED_LANGUAGES } from '../../i18n';
import { AppLanguage, WorkspaceData } from '../../types/finance';
import {
  inputClassName,
  Panel,
  primaryBtnClassName,
  secondaryBtnClassName,
} from '../ui/Primitives';

interface AssistantViewProps {
  data: WorkspaceData;
  canUseAssistant: boolean;
  onSendMessage: (message: string, replyLanguage: AppLanguage) => Promise<void>;
  onConfirmDraft: (draftId: number) => Promise<void>;
  onDismissDraft: (draftId: number) => Promise<void>;
  onClearHistory: () => Promise<void>;
}

export const AssistantView: React.FC<AssistantViewProps> = ({
  data,
  canUseAssistant,
  onSendMessage,
  onConfirmDraft,
  onDismissDraft,
  onClearHistory,
}) => {
  const { language, dict, tr } = useLanguage();
  const a = dict.assistant;
  const c = dict.common;

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [replyLangOverride, setReplyLangOverride] = useState<AppLanguage | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [pendingPromptText, setPendingPromptText] = useState<string | null>(null);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [busyDraftId, setBusyDraftId] = useState<number | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  const effectiveReplyLang: AppLanguage = replyLangOverride ?? language;
  const pendingDrafts = data.aiDrafts.filter((d) => d.status === 'pending');
  const resolvedDrafts = data.aiDrafts.filter((d) => d.status !== 'pending').slice(0, 5);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [data.aiMessages.length, sending, chatError]);

  const handleSend = async (explicitText?: string) => {
    const msg = (explicitText ?? input).trim();
    if (!msg || !canUseAssistant || sending) return;

    setChatError(null);
    setLastFailedPrompt(null);
    setPendingPromptText(msg);
    setSending(true);

    try {
      await onSendMessage(msg, effectiveReplyLang);
      if (!explicitText) {
        setInput('');
      }
      setPendingPromptText(null);
    } catch (err: unknown) {
      const errMsg =
        err instanceof Error && err.message.trim()
          ? err.message
          : dict.errors.generic;
      setChatError(errMsg);
      setLastFailedPrompt(msg);
    } finally {
      setSending(false);
    }
  };

  const handleDraftAction = async (
    draftId: number,
    action: 'confirm' | 'dismiss'
  ) => {
    setBusyDraftId(draftId);
    setChatError(null);
    try {
      if (action === 'confirm') await onConfirmDraft(draftId);
      else await onDismissDraft(draftId);
    } catch (err: unknown) {
      setChatError(
        err instanceof Error && err.message.trim()
          ? err.message
          : dict.errors.generic
      );
    } finally {
      setBusyDraftId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Chat Panel */}
      <Panel className="lg:col-span-7 flex flex-col min-h-[540px] h-[680px] max-h-[82vh] overflow-hidden">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/70 flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {a.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {data.household.name} · {a.privacyBadge}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 text-xs">
              <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <label htmlFor="ai-reply-lang" className="sr-only">
                {a.responseLanguageLabel}
              </label>
              <select
                id="ai-reply-lang"
                value={replyLangOverride ?? 'auto'}
                onChange={(e) => {
                  const val = e.target.value;
                  setReplyLangOverride(val === 'auto' ? null : (val as AppLanguage));
                }}
                className="bg-transparent text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
              >
                <option value="auto">
                  {tr(a.followInterfaceLang, { lang: dict.languages[language] })}
                </option>
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {dict.languages[lang]}
                  </option>
                ))}
              </select>
            </div>

            {data.aiMessages.length > 0 && !confirmingClear && (
              <button
                type="button"
                onClick={() => setConfirmingClear(true)}
                aria-label={a.clearHistoryBtn}
                title={a.clearHistoryBtn}
                className="p-2 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {confirmingClear && (
          <div className="px-5 py-2.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800/70 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-amber-900 dark:text-amber-200 font-medium">
              {a.clearHistoryConfirm}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  setConfirmingClear(false);
                  try {
                    await onClearHistory();
                  } catch (err: unknown) {
                    setChatError(
                      err instanceof Error && err.message.trim()
                        ? err.message
                        : dict.errors.generic
                    );
                  }
                }}
                className="px-2.5 py-1 rounded bg-rose-600 text-white font-medium hover:bg-rose-700 cursor-pointer"
              >
                {c.confirm}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingClear(false)}
                className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                {c.cancel}
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
          {data.aiMessages.length === 0 && !sending ? (
            <div className="space-y-4 py-2">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {a.emptyTitle}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {a.emptySubtitle}
                </p>
              </div>
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {a.suggestedTitle}
                </p>
                <div className="grid grid-cols-1 gap-2">
                  {a.suggestedPrompts.map((prompt, idx) => (
                    <button
                      key={idx}
                      type="button"
                      disabled={!canUseAssistant || sending}
                      onClick={() => handleSend(prompt)}
                      className="text-left px-3.5 py-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 hover:border-emerald-600 dark:hover:border-emerald-500 text-slate-700 dark:text-slate-300 bg-slate-50/70 dark:bg-slate-950/50 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            data.aiMessages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.role === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 mb-1 px-1">
                  {msg.role === 'user' ? a.youLabel : a.assistantLabel}
                </span>
                <div
                  className={`max-w-[88%] rounded-xl px-4 py-3 text-sm whitespace-pre-wrap leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-[#0F2942] text-white dark:bg-emerald-700'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {msg.content}
                </div>
              </div>
            ))
          )}

          {sending && pendingPromptText && (
            <>
              <div className="flex flex-col items-end">
                <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 mb-1 px-1">
                  {a.youLabel}
                </span>
                <div className="max-w-[88%] rounded-xl px-4 py-3 text-sm bg-[#0F2942]/85 text-white dark:bg-emerald-700/85">
                  {pendingPromptText}
                </div>
              </div>
              <div className="flex justify-start">
                <div className="rounded-xl px-4 py-3 text-xs bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  <span>{a.thinkingMessage}</span>
                </div>
              </div>
            </>
          )}

          {chatError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 dark:border-rose-800/80 bg-rose-50 dark:bg-rose-950/40 p-4 text-xs text-rose-800 dark:text-rose-200 space-y-2.5"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <div className="space-y-1">
                  <div className="font-semibold">{a.errorBannerTitle}</div>
                  <p className="leading-relaxed">{chatError}</p>
                </div>
              </div>
              {lastFailedPrompt && (
                <div className="flex items-center gap-2 pl-6">
                  <button
                    type="button"
                    onClick={() => handleSend(lastFailedPrompt)}
                    disabled={sending}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-medium cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{a.retryLastBtn}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setChatError(null);
                      setLastFailedPrompt(null);
                    }}
                    className="px-2.5 py-1.5 rounded-lg text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/40 cursor-pointer"
                  >
                    {c.dismiss}
                  </button>
                </div>
              )}
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2.5"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={!canUseAssistant || sending}
            placeholder={canUseAssistant ? a.inputPlaceholder : a.viewerBlockedNote}
            className={inputClassName}
          />
          <button
            type="submit"
            disabled={!canUseAssistant || sending || !input.trim()}
            className={`${primaryBtnClassName} inline-flex items-center gap-1.5 shrink-0`}
          >
            <Send className="w-4 h-4" />
            <span>{sending ? a.sendingBtn : a.sendBtn}</span>
          </button>
        </form>
      </Panel>

      {/* Action Drafts Requiring Confirmation */}
      <div className="lg:col-span-5 space-y-6">
        <Panel className="p-6">
          <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {a.draftsTitle}
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {a.draftsSubtitle}
          </p>

          {pendingDrafts.length === 0 ? (
            <div className="mt-5 py-8 px-4 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              {a.noDrafts}
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {pendingDrafts.map((draft) => {
                let parsedPayload: Record<string, unknown> = {};
                try {
                  parsedPayload = JSON.parse(draft.payloadJson);
                } catch {
                  parsedPayload = {};
                }
                const isBusy = busyDraftId === draft.id;
                const actionLabel =
                  a.actionTypes[draft.actionType] ?? draft.actionType.replace(/_/g, ' ');

                return (
                  <div
                    key={draft.id}
                    className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                          {actionLabel}
                        </div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {draft.title}
                        </h3>
                      </div>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {draft.summary}
                    </p>

                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-1">
                      {Object.entries(parsedPayload)
                        .filter(([, v]) => v !== null && v !== undefined && v !== '')
                        .map(([k, v]) => (
                          <span key={k}>
                            {k}: <strong className="text-slate-700 dark:text-slate-300">{String(v)}</strong>
                          </span>
                        ))}
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDraftAction(draft.id, 'confirm')}
                        className={`${primaryBtnClassName} inline-flex items-center gap-1.5 text-xs px-3 py-1.5`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{isBusy ? a.confirming : a.confirmExecuteBtn}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDraftAction(draft.id, 'dismiss')}
                        className={`${secondaryBtnClassName} inline-flex items-center gap-1.5 text-xs px-3 py-1.5`}
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>{a.dismissDraftBtn}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        {resolvedDrafts.length > 0 && (
          <Panel className="p-6">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
              {c.status}
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {resolvedDrafts.map((d) => (
                <div key={d.id} className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-700 dark:text-slate-300 truncate">
                    {d.title}
                  </span>
                  <span
                    className={`shrink-0 ${
                      d.status === 'confirmed'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {d.status === 'confirmed' ? c.confirmed : c.dismissed}
                  </span>
                </div>
              ))}
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
};

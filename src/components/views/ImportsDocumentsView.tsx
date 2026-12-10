import React, { useEffect, useMemo, useState } from 'react';
import { readSheet } from 'read-excel-file/browser';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { translateCategoryName } from '../../i18n';
import { apiRequest } from '../../lib/api';
import { formatCurrency, formatDateShort, toNumber } from '../../lib/formatters';
import { captureReceiptDocument } from '../../lib/mobile';
import { RecordScope, StoredDocument, WorkspaceData } from '../../types/finance';
import {
  ConfirmDialog,
  EmptyState,
  FieldLabel,
  inputClassName,
  Panel,
  primaryBtnClassName,
  secondaryBtnClassName,
} from '../ui/Primitives';

const MAX_IMPORT_FILE_BYTES = Math.floor(4.5 * 1024 * 1024);

interface ParsedImportRow {
  id: string;
  date: string;
  merchant: string;
  amount: number;
  type: 'expense' | 'income' | 'transfer';
  categoryId: number | null;
  notes: string;
  isDuplicate: boolean;
  duplicateReason?: string;
  selected: boolean;
}

interface ImportsDocumentsViewProps {
  data: WorkspaceData;
  activeHouseholdId: number | null;
  canImport: boolean;
  canManageDocs: boolean;
  onCommitImport: (payload: {
    fileName: string;
    format: 'csv' | 'excel' | 'pdf';
    accountId: number;
    scope: RecordScope;
    allowDuplicates: boolean;
    rows: {
      date: string;
      merchant: string;
      amount: number;
      type: 'expense' | 'income' | 'transfer';
      categoryId: number | null;
      notes: string;
    }[];
  }) => Promise<void>;
  onUploadDocument: (payload: {
    title: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    docType: string;
    scope: RecordScope;
    contentBase64: string;
  }) => Promise<void>;
  onDeleteDocument: (docId: number) => Promise<void>;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function sheetRowsToRecords(rows: unknown[][]): Record<string, unknown>[] {
  if (rows.length < 2) return [];
  const headerIdx = rows.findIndex((r) => r.some((cell) => String(cell ?? '').trim().length > 0));
  if (headerIdx === -1 || headerIdx >= rows.length - 1) return [];
  const headers = rows[headerIdx].map((h, i) => String(h ?? '').trim() || `column_${i}`);
  const out: Record<string, unknown>[] = [];
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((cell) => cell === null || cell === undefined || String(cell).trim() === '')) {
      continue;
    }
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = row[c] ?? '';
    }
    out.push(obj);
  }
  return out;
}

function normalizeDate(raw: unknown): string {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const d = new Date(Math.round((raw - 25569) * 86400 * 1000));
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }
  const str = String(raw ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const d = new Date(str);
  if (!Number.isNaN(d.getTime())) {
    return d.toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function parseAmountValue(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  const cleaned = String(raw ?? '')
    .replace(/RWF|FRw|[$€£,\s]/gi, '')
    .replace(/\((.*)\)/, '-$1');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

export const ImportsDocumentsView: React.FC<ImportsDocumentsViewProps> = ({
  data,
  activeHouseholdId,
  canImport,
  canManageDocs,
  onCommitImport,
  onUploadDocument,
  onDeleteDocument,
}) => {
  const { getIdToken } = useAuth();
  const { dict, formatLocale, tr } = useLanguage();
  const imp = dict.imports;
  const c = dict.common;
  const currency = data.profile.currency || data.household.baseCurrency || 'RWF';
  const locale = formatLocale(data.profile.locale);

  const [targetAccountId, setTargetAccountId] = useState<string>(
    data.accounts[0] ? String(data.accounts[0].id) : ''
  );
  const [importScope, setImportScope] = useState<RecordScope>('personal');
  const [allowDuplicates, setAllowDuplicates] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const [parsedFileName, setParsedFileName] = useState('');
  const [parsedFormat, setParsedFormat] = useState<'csv' | 'excel' | 'pdf'>('csv');
  const [parsedRows, setParsedRows] = useState<ParsedImportRow[]>([]);
  const [sourceFileBase64, setSourceFileBase64] = useState<{
    mimeType: string;
    sizeBytes: number;
    base64: string;
  } | null>(null);
  const [archiveSourceDoc, setArchiveSourceDoc] = useState(true);

  // Document Vault state
  const [docTitle, setDocTitle] = useState('');
  const [docType, setDocType] = useState('statement');
  const [docScope, setDocScope] = useState<RecordScope>('personal');
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [capturingPhoto, setCapturingPhoto] = useState(false);
  const [confirmDeleteDoc, setConfirmDeleteDoc] = useState<StoredDocument | null>(null);
  const [deletingDoc, setDeletingDoc] = useState(false);

  // Sync targetAccountId when switching workspaces
  useEffect(() => {
    if (data.accounts.length === 0) {
      setTargetAccountId('');
    } else if (!data.accounts.some((a) => String(a.id) === targetAccountId)) {
      setTargetAccountId(String(data.accounts[0].id));
    }
  }, [data.accounts, targetAccountId]);

  const existingFingerprints = useMemo(() => {
    const map = new Map<string, string>();
    for (const tx of data.transactions) {
      if (targetAccountId && String(tx.accountId) !== targetAccountId) continue;
      const amt = toNumber(tx.amount).toFixed(2);
      const merch = tx.merchant.trim().toLowerCase().replace(/\s+/g, ' ');
      map.set(`${tx.date}|${amt}|${merch}`, `${tx.date} (${tx.merchant})`);
    }
    return map;
  }, [data.transactions, targetAccountId]);

  // Recompute duplicate status whenever destination account or ledger changes
  useEffect(() => {
    setParsedRows((prev) => {
      if (prev.length === 0) return prev;
      const seenInFile = new Set<string>();
      return prev.map((row) => {
        const fp = `${row.date}|${row.amount.toFixed(2)}|${row.merchant
          .trim()
          .toLowerCase()
          .replace(/\s+/g, ' ')}`;
        const existingMatch = existingFingerprints.get(fp);
        const inFileDup = seenInFile.has(fp);
        seenInFile.add(fp);
        const isDuplicate = Boolean(existingMatch || inFileDup);
        return {
          ...row,
          isDuplicate,
          duplicateReason: existingMatch
            ? `${imp.matchesLedgerReason} (${existingMatch})`
            : inFileDup
              ? imp.inFileDupReason
              : undefined,
          selected: isDuplicate ? false : row.selected,
        };
      });
    });
  }, [existingFingerprints, imp.matchesLedgerReason, imp.inFileDupReason]);

  const matchCategory = (hint: string, type: 'expense' | 'income'): number | null => {
    const lower = hint.toLowerCase();
    const found = data.categories.find(
      (cat) =>
        cat.type === type &&
        (cat.name.toLowerCase().includes(lower) || lower.includes(cat.name.toLowerCase()))
    );
    return found ? found.id : null;
  };

  const annotateDuplicates = (
    rawRows: Omit<ParsedImportRow, 'isDuplicate' | 'duplicateReason' | 'selected'>[]
  ): ParsedImportRow[] => {
    const seenInFile = new Set<string>();
    return rawRows.map((row) => {
      const fp = `${row.date}|${row.amount.toFixed(2)}|${row.merchant
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ')}`;
      const existingMatch = existingFingerprints.get(fp);
      const inFileDup = seenInFile.has(fp);
      seenInFile.add(fp);

      const isDuplicate = Boolean(existingMatch || inFileDup);
      return {
        ...row,
        isDuplicate,
        duplicateReason: existingMatch
          ? `${imp.matchesLedgerReason} (${existingMatch})`
          : inFileDup
            ? imp.inFileDupReason
            : undefined,
        selected: !isDuplicate,
      };
    });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportStatus(null);

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setImportError(imp.fileLimitImportErr);
      e.target.value = '';
      return;
    }

    setParsing(true);

    try {
      const lower = file.name.toLowerCase();
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64 = btoa(binary);

      setSourceFileBase64({
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        base64,
      });
      setParsedFileName(file.name);

      if (lower.endsWith('.pdf')) {
        setParsedFormat('pdf');
        const res = await apiRequest<{
          rows: {
            date: string;
            merchant: string;
            amount: number;
            type: 'expense' | 'income';
            suggestedCategory: string;
            notes: string;
          }[];
        }>(
          '/api/imports/parse-pdf',
          getIdToken,
          {
            method: 'POST',
            body: JSON.stringify({ base64Pdf: base64, fileName: file.name }),
          },
          activeHouseholdId
        );

        const mapped = res.rows.map((r, idx) => ({
          id: `pdf-${idx}`,
          date: r.date,
          merchant: r.merchant,
          amount: r.amount,
          type: r.type,
          categoryId: matchCategory(r.suggestedCategory, r.type),
          notes: r.notes || '',
        }));
        setParsedRows(annotateDuplicates(mapped));
      } else {
        const isCsv = lower.endsWith('.csv');
        if (!isCsv && !lower.endsWith('.xlsx')) {
          throw new Error(imp.unsupportedFormatErr);
        }
        setParsedFormat(isCsv ? 'csv' : 'excel');
        let jsonRows: Record<string, unknown>[] = [];
        if (isCsv) {
          const csvText = new TextDecoder('utf-8').decode(bytes);
          jsonRows = sheetRowsToRecords(parseCsvRows(csvText));
        } else {
          const sheetRows = await readSheet(file);
          jsonRows = sheetRowsToRecords(sheetRows);
        }

        const mapped = jsonRows
          .map((obj, idx) => {
            const keys = Object.keys(obj);
            const findVal = (patterns: RegExp[]) => {
              const key = keys.find((k) => patterns.some((p) => p.test(k.toLowerCase())));
              return key ? obj[key] : undefined;
            };

            const rawDate = findVal([/date/, /posted/, /time/]);
            const rawDesc = findVal([/merchant/, /description/, /payee/, /memo/, /name/, /details/]);
            const rawAmt = findVal([/amount/, /total/, /value/]);
            const rawDebit = findVal([/debit/, /withdrawal/, /outflow/]);
            const rawCredit = findVal([/credit/, /deposit/, /inflow/]);
            const rawType = String(findVal([/type/, /direction/]) ?? '').toLowerCase();
            const rawCat = String(findVal([/category/, /group/]) ?? '');

            let signedAmount = parseAmountValue(rawAmt);
            if (signedAmount === 0 && (rawDebit || rawCredit)) {
              const deb = Math.abs(parseAmountValue(rawDebit));
              const cred = Math.abs(parseAmountValue(rawCredit));
              signedAmount = cred > 0 ? cred : -deb;
            }

            const type: 'expense' | 'income' =
              rawType.includes('income') ||
              rawType.includes('credit') ||
              rawType.includes('deposit') ||
              signedAmount > 0
                ? rawType.includes('expense') || rawType.includes('debit')
                  ? 'expense'
                  : signedAmount > 0 && !rawType.includes('expense')
                    ? 'income'
                    : 'expense'
                : 'expense';

            const absAmt = Math.abs(signedAmount);
            const merchant = String(rawDesc ?? '').trim();
            if (!merchant || absAmt <= 0) return null;

            return {
              id: `row-${idx}`,
              date: normalizeDate(rawDate),
              merchant: merchant.slice(0, 100),
              amount: absAmt,
              type,
              categoryId: matchCategory(rawCat, type),
              notes: '',
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);

        if (mapped.length === 0) {
          setImportError(imp.missingColsErr);
        }
        setParsedRows(annotateDuplicates(mapped));
      }
    } catch (err: unknown) {
      setImportError(
        err instanceof Error ? err.message : imp.parseError
      );
    } finally {
      setParsing(false);
      e.target.value = '';
    }
  };

  const handleCommit = async () => {
    const selectedRows = parsedRows.filter((r) => r.selected);
    if (!targetAccountId || selectedRows.length === 0) return;

    setCommitting(true);
    setImportError(null);
    try {
      await onCommitImport({
        fileName: parsedFileName,
        format: parsedFormat,
        accountId: Number(targetAccountId),
        scope: importScope,
        allowDuplicates,
        rows: selectedRows.map((r) => ({
          date: r.date,
          merchant: r.merchant,
          amount: r.amount,
          type: r.type,
          categoryId: r.categoryId,
          notes: r.notes,
        })),
      });

      if (archiveSourceDoc && sourceFileBase64 && canManageDocs) {
        await onUploadDocument({
          title: `Import: ${parsedFileName}`,
          fileName: parsedFileName,
          mimeType: sourceFileBase64.mimeType,
          sizeBytes: sourceFileBase64.sizeBytes,
          docType: parsedFormat === 'pdf' ? 'statement' : 'spreadsheet',
          scope: importScope,
          contentBase64: sourceFileBase64.base64,
        });
      }

      setImportStatus(
        tr(imp.importStatusMsg, {
          imported: selectedRows.length,
          file: parsedFileName,
          skipped: parsedRows.filter((r) => r.isDuplicate && !r.selected).length,
        })
      );
      setParsedRows([]);
      setSourceFileBase64(null);
    } catch (err: unknown) {
      setImportError(
        err instanceof Error ? err.message : imp.commitFailErr
      );
    } finally {
      setCommitting(false);
    }
  };

  const handleUploadStandaloneDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setImportError(imp.uploadDocLimitErr);
      e.target.value = '';
      return;
    }
    setUploadingDoc(true);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      await onUploadDocument({
        title: docTitle.trim() || file.name,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        docType: docType,
        scope: docScope,
        contentBase64: btoa(binary),
      });
      setDocTitle('');
    } catch (err: unknown) {
      setImportError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setUploadingDoc(false);
      e.target.value = '';
    }
  };

  const handleCaptureReceiptPhoto = async () => {
    setImportError(null);
    setCapturingPhoto(true);
    try {
      const captured = await captureReceiptDocument();
      if (!captured) return;
      setUploadingDoc(true);
      await onUploadDocument({
        title: docTitle.trim() || captured.fileName,
        fileName: captured.fileName,
        mimeType: captured.mimeType,
        sizeBytes: captured.sizeBytes,
        docType: 'receipt',
        scope: docScope,
        contentBase64: captured.base64,
      });
      setDocTitle('');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (!/cancel/i.test(msg)) {
        setImportError(msg || dict.mobile.cameraErrorMsg);
      }
    } finally {
      setCapturingPhoto(false);
      setUploadingDoc(false);
    }
  };

  const handleDownloadDoc = async (docId: number) => {
    setImportError(null);
    try {
      const res = await apiRequest<{
        fileName: string;
        mimeType: string;
        contentBase64: string;
      }>(`/api/documents/${docId}/download`, getIdToken, {}, activeHouseholdId);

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
      const safeMime = safeMimes.has(res.mimeType)
        ? res.mimeType
        : 'application/octet-stream';

      const binary = atob(res.contentBase64);
      const arr = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        arr[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([arr], { type: safeMime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.fileName;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setImportError(err instanceof Error ? err.message : dict.errors.generic);
    }
  };

  const duplicateCount = parsedRows.filter((r) => r.isDuplicate).length;
  const selectedCount = parsedRows.filter((r) => r.selected).length;

  return (
    <div className="space-y-6">
      {/* Multi-Format Importer */}
      <Panel className="p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {imp.step1Title}
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {imp.step1Subtitle}
            </p>
          </div>
          {canImport && data.accounts.length > 0 && (
            <label
              className={`${primaryBtnClassName} inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0`}
            >
              <Upload className="w-4 h-4" />
              <span>{parsing ? imp.parsingFile : imp.selectAcceptLabel}</span>
              <input
                type="file"
                accept=".csv,.xlsx,.pdf"
                disabled={parsing}
                onChange={handleImportFile}
                className="hidden"
              />
            </label>
          )}
        </div>

        {data.accounts.length === 0 && (
          <p className="mt-4 text-xs text-amber-700 dark:text-amber-400">
            {imp.createAccountPrompt}
          </p>
        )}

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <FieldLabel htmlFor="imp-acc">{imp.targetAccount}</FieldLabel>
            <select
              id="imp-acc"
              value={targetAccountId}
              onChange={(e) => setTargetAccountId(e.target.value)}
              className={inputClassName}
            >
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} (•••• {a.mask})
                </option>
              ))}
            </select>
          </div>

          <div>
            <FieldLabel htmlFor="imp-scope">{imp.importScope}</FieldLabel>
            <select
              id="imp-scope"
              value={importScope}
              onChange={(e) => setImportScope(e.target.value as RecordScope)}
              className={inputClassName}
            >
              <option value="personal">{c.privatePersonal}</option>
              <option value="shared">{c.sharedHousehold}</option>
            </select>
          </div>

          <div className="flex flex-col justify-end gap-2 pb-1">
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={archiveSourceDoc}
                onChange={(e) => setArchiveSourceDoc(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600"
              />
              <span>{imp.archiveSourceDoc}</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={allowDuplicates}
                onChange={(e) => setAllowDuplicates(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600"
              />
              <span>{imp.allowDuplicates}</span>
            </label>
          </div>
        </div>

        {importError && (
          <div className="mt-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
            {importError}
          </div>
        )}

        {importStatus && (
          <div className="mt-4 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{importStatus}</span>
          </div>
        )}

        {parsedRows.length > 0 && (
          <div className="mt-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-600 dark:text-slate-400">
                {tr(imp.previewSummaryCounts, {
                  rows: parsedRows.length,
                  selected: selectedCount,
                  dups: duplicateCount,
                })}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setParsedRows([])}
                  className={`${secondaryBtnClassName} text-xs px-3 py-1.5`}
                >
                  {imp.clearPreview}
                </button>
                <button
                  type="button"
                  disabled={committing || selectedCount === 0}
                  onClick={handleCommit}
                  className={`${primaryBtnClassName} text-xs px-3.5 py-1.5`}
                >
                  {committing
                    ? imp.committing
                    : tr(imp.commitSelectedBtn, { count: selectedCount })}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto max-h-80 border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 sticky top-0 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-2.5 px-3">{imp.colImport}</th>
                    <th className="py-2.5 px-3">{c.date}</th>
                    <th className="py-2.5 px-3">{dict.transactions.merchantOrNote}</th>
                    <th className="py-2.5 px-3">{dict.modals.txType}</th>
                    <th className="py-2.5 px-3">{c.category}</th>
                    <th className="py-2.5 px-3 text-right">{c.amount}</th>
                    <th className="py-2.5 px-3">{imp.colDuplicateCheck}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {parsedRows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2 px-3">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={(e) =>
                            setParsedRows((prev) =>
                              prev.map((r) =>
                                r.id === row.id ? { ...r, selected: e.target.checked } : r
                              )
                            )
                          }
                          className="rounded border-slate-300 text-emerald-600"
                        />
                      </td>
                      <td className="py-2 px-3 tabular-nums whitespace-nowrap">{row.date}</td>
                      <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">
                        {row.merchant}
                      </td>
                      <td className="py-2 px-3">
                        <select
                          aria-label={`${dict.modals.txType}: ${row.merchant}`}
                          value={row.type}
                          onChange={(e) => {
                            const nextType = e.target.value as 'expense' | 'income' | 'transfer';
                            setParsedRows((prev) =>
                              prev.map((r) =>
                                r.id === row.id ? { ...r, type: nextType } : r
                              )
                            );
                          }}
                          className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                        >
                          <option value="expense">{dict.transactions.expense}</option>
                          <option value="income">{dict.transactions.income}</option>
                          <option value="transfer">{dict.transactions.transfer}</option>
                        </select>
                      </td>
                      <td className="py-2 px-3">
                        <select
                          aria-label={`${c.category}: ${row.merchant}`}
                          value={row.categoryId ?? ''}
                          onChange={(e) => {
                            const nextCat = e.target.value ? Number(e.target.value) : null;
                            setParsedRows((prev) =>
                              prev.map((r) =>
                                r.id === row.id ? { ...r, categoryId: nextCat } : r
                              )
                            );
                          }}
                          className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 max-w-[140px]"
                        >
                          <option value="">{c.uncategorized}</option>
                          {data.categories.map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {translateCategoryName(cat.name, dict)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-3 text-right font-mono-num tabular-nums">
                        {formatCurrency(row.amount, currency, locale)}
                      </td>
                      <td className="py-2 px-3">
                        {row.isDuplicate ? (
                          <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>{row.duplicateReason}</span>
                          </span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400">
                            {imp.newEntryBadge}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Panel>

      {/* Document Storage & Import History */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Panel className="lg:col-span-7 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {imp.docVaultTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {imp.docVaultSub}
              </p>
            </div>
          </div>

          {canManageDocs && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 mb-5 p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <input
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                placeholder={imp.docTitlePlaceholder}
                className={`${inputClassName} text-xs py-1.5`}
              />
              <select
                aria-label={imp.documentTypeLabel}
                value={docType}
                onChange={(e) => setDocType(e.target.value)}
                className={`${inputClassName} text-xs py-1.5`}
              >
                <option value="statement">{imp.docTypes.statement}</option>
                <option value="receipt">{imp.docTypes.receipt}</option>
                <option value="tax">{imp.docTypes.tax}</option>
                <option value="spreadsheet">{imp.docTypes.spreadsheet}</option>
                <option value="other">{imp.docTypes.other}</option>
              </select>
              <select
                aria-label={c.scope}
                value={docScope}
                onChange={(e) => setDocScope(e.target.value as RecordScope)}
                className={`${inputClassName} text-xs py-1.5`}
              >
                <option value="personal">{c.privatePersonal}</option>
                <option value="shared">{c.sharedHousehold}</option>
              </select>
              <label className={`${secondaryBtnClassName} text-xs py-1.5 px-3 text-center cursor-pointer inline-flex items-center justify-center gap-1.5`}>
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span>{uploadingDoc && !capturingPhoto ? imp.uploadingDoc : imp.uploadFileBtn}</span>
                <input
                  type="file"
                  disabled={uploadingDoc || capturingPhoto}
                  onChange={handleUploadStandaloneDoc}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={handleCaptureReceiptPhoto}
                disabled={uploadingDoc || capturingPhoto}
                className={`${secondaryBtnClassName} text-xs py-1.5 px-3 inline-flex items-center justify-center gap-1.5`}
              >
                <Camera className="w-3.5 h-3.5 shrink-0" />
                <span>{capturingPhoto ? dict.mobile.capturingPhotoBtn : dict.mobile.cameraSnapBtn}</span>
              </button>
            </div>
          )}

          {data.documents.length === 0 ? (
            <EmptyState
              title={imp.noStoredDocsTitle}
              description={imp.noStoredDocsDesc}
            />
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.documents.map((doc) => (
                <div
                  key={doc.id}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {doc.docType === 'spreadsheet' ? (
                      <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 text-[#0F2942] dark:text-slate-300 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {doc.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {doc.fileName} · {(doc.sizeBytes / 1024).toFixed(1)} KB ·{' '}
                        {doc.scope === 'shared' ? c.shared : c.personal}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleDownloadDoc(doc.id)}
                      aria-label={`${c.download} ${doc.title}`}
                      className="p-1.5 rounded-md text-slate-500 hover:text-emerald-700 dark:hover:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    {canManageDocs && (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteDoc(doc)}
                        aria-label={`${c.delete} ${doc.title}`}
                        className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel className="lg:col-span-5 p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-1">
            {imp.historyTitle}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            {imp.auditTrailSub}
          </p>
          {data.importBatches.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
              {imp.noHistory}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {data.importBatches.map((b) => (
                <div key={b.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {b.fileName}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      {b.format.toUpperCase()} · {formatDateShort(b.createdAt.slice(0, 10), locale)}
                    </div>
                  </div>
                  <div className="text-right tabular-nums shrink-0">
                    <div className="font-medium text-emerald-700 dark:text-emerald-400">
                      +{tr(imp.importedCountBadge, { count: b.importedCount })}
                    </div>
                    {b.skippedDuplicates > 0 && (
                      <div className="text-amber-700 dark:text-amber-400">
                        {tr(imp.skippedCountBadge, { count: b.skippedDuplicates })}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <ConfirmDialog
        open={confirmDeleteDoc !== null}
        onClose={() => !deletingDoc && setConfirmDeleteDoc(null)}
        onConfirm={async () => {
          if (!confirmDeleteDoc) return;
          setDeletingDoc(true);
          try {
            await onDeleteDocument(confirmDeleteDoc.id);
            setConfirmDeleteDoc(null);
          } catch {
            setConfirmDeleteDoc(null);
          } finally {
            setDeletingDoc(false);
          }
        }}
        title={c.confirmDeleteTitle}
        message={
          confirmDeleteDoc
            ? `${confirmDeleteDoc.title} (${confirmDeleteDoc.fileName})`
            : ''
        }
        confirmLabel={c.delete}
        confirmingLabel={c.deleting}
        loading={deletingDoc}
      />
    </div>
  );
};

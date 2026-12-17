'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, FileSpreadsheet, FileText, ImagePlus } from 'lucide-react';
import Link from '../app/Go';
import type { PaperFile } from '../lib/paperfiles';
import { type ActiveEditorBridge, activeEditor, onActiveEditor } from '../lib/workspace-bus';
import { Notice } from './notice';
import { Badge } from './ui/badge';
import { Button, buttonVariants } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';

type ImagePreview = {
  id: string;
  path: string;
  size: number;
  readonly: boolean;
  kind: 'image';
  rawUrl: string;
};

type PdfPreview = {
  id: string;
  path: string;
  size: number;
  readonly: boolean;
  kind: 'pdf';
  rawUrl: string;
};

type CsvPreview = {
  id: string;
  path: string;
  size: number;
  readonly: boolean;
  kind: 'csv';
  headers: string[];
  rows: string[][];
  totalRows: number;
  parseError?: string;
};

type BinaryPreview = {
  id: string;
  path: string;
  size: number;
  readonly: boolean;
  kind: 'binary' | 'text';
};

export type FilePreviewData = ImagePreview | PdfPreview | CsvPreview | BinaryPreview;

export type FilePreviewProps = {
  projectId: string;
  file: (Pick<PaperFile, 'id' | 'path'> & { readonly?: string | null }) | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInserted?: () => void;
};

const KIND_LABEL: Record<FilePreviewData['kind'], string> = {
  image: 'Image',
  pdf: 'PDF',
  csv: 'CSV',
  binary: 'File',
  text: 'Text',
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileNameOf(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 1] || path;
}

function PdfFirstPageCanvas({ url, path }: { url: string; path: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [pageCount, setPageCount] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | null = null;
    setStatus('loading');
    setPageCount(null);

    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url,
        ).toString();
        const task = pdfjs.getDocument({ url });
        destroy = () => void task.destroy();
        const doc = await task.promise;
        if (cancelled) return;
        setPageCount(doc.numPages);
        const page = await doc.getPage(1);
        if (cancelled) return;
        const canvas = canvasRef.current;
        const wrap = wrapRef.current;
        if (!canvas || !wrap) return;
        const natural = page.getViewport({ scale: 1 });
        const targetWidth = Math.max(240, Math.min(560, wrap.clientWidth || 480));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const scale = (targetWidth / natural.width) * dpr;
        const viewport = page.getViewport({ scale });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.style.width = `${Math.ceil(viewport.width / dpr)}px`;
        canvas.style.height = `${Math.ceil(viewport.height / dpr)}px`;
        await page.render({ canvas, viewport }).promise;
        page.cleanup();
        if (!cancelled) setStatus('ready');
      } catch {
        if (!cancelled) setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [url]);

  return (
    <div ref={wrapRef} className="flex flex-col items-center gap-2 rounded-lg border bg-desk p-3">
      {status === 'loading' && (
        <p className="text-xs text-muted-foreground" role="status">
          Loading PDF preview…
        </p>
      )}
      {status === 'error' && (
        <p className="text-xs text-muted-foreground">
          Cannot show preview here. Use &ldquo;Open PDF&rdquo; below to view it in a new tab.
        </p>
      )}
      <canvas
        ref={canvasRef}
        aria-label={`First page preview of ${path}`}
        className={status === 'ready' ? 'max-w-full rounded bg-white shadow-rest' : 'hidden'}
      />
      {pageCount !== null && <p className="text-xs text-muted-foreground">Page 1 of {pageCount}</p>}
    </div>
  );
}

/**
 * Modal preview for images, PDFs, CSV/TSV datasets, and binary files in the project sidebar.
 */
export function FilePreview({ projectId, file, open, onOpenChange, onInserted }: FilePreviewProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<FilePreviewData | null>(null);
  const [editor, setEditor] = useState<ActiveEditorBridge | null>(() => activeEditor());
  const [insertError, setInsertError] = useState<string | null>(null);

  useEffect(() => onActiveEditor(setEditor), []);

  useEffect(() => {
    if (!open || !file) {
      setData(null);
      setError(null);
      setInsertError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setInsertError(null);
    setData(null);

    void (async () => {
      try {
        const res = await fetch(
          `/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(file.id)}/item`,
          {
            headers: { accept: 'application/json' },
            signal: controller.signal,
          },
        );
        const body = (await res.json().catch(() => null)) as
          (FilePreviewData & { error?: string }) | { error?: string } | null;
        if (controller.signal.aborted) return;
        if (!res.ok || !body || !('kind' in body)) {
          setError(body?.error ?? 'Could not load file preview. Close and open it again.');
          return;
        }
        setData(body);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Could not load file preview. Close and open it again.',
        );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [open, projectId, file]);

  const handleInsertIncludegraphics = () => {
    if (!data || (data.kind !== 'image' && data.kind !== 'pdf')) return;
    const bridge = activeEditor();
    if (!bridge) return;
    if (/[%#"{}]/.test(data.path)) {
      setInsertError('LaTeX cannot use this file name (% # " { or }). Rename it first.');
      return;
    }
    bridge.insertAtCursor(`\\includegraphics[width=\\linewidth]{${data.path}}`);
    onOpenChange(false);
    onInserted?.();
  };

  const canInsertGraphic =
    Boolean(editor) && Boolean(data && (data.kind === 'image' || data.kind === 'pdf'));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-mono text-base break-all">
            {file?.path ?? 'File preview'}
          </DialogTitle>
          <DialogDescription>
            {data
              ? `${KIND_LABEL[data.kind]} · ${formatBytes(data.size)}`
              : loading
                ? 'Loading preview…'
                : 'File details'}
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="py-6 text-center text-sm text-muted-foreground" role="status">
            Loading preview…
          </div>
        )}

        {error && <Notice kind="error">{error}</Notice>}
        {insertError && <Notice kind="error">{insertError}</Notice>}

        {data?.kind === 'image' && (
          <div className="flex flex-col items-center gap-3">
            <div className="flex max-h-[55dvh] w-full items-center justify-center overflow-auto rounded-lg border bg-desk p-3">
              <img
                src={data.rawUrl}
                alt={data.path}
                className="max-h-[48dvh] w-auto max-w-full rounded object-contain"
              />
            </div>
          </div>
        )}

        {data?.kind === 'pdf' && <PdfFirstPageCanvas url={data.rawUrl} path={data.path} />}

        {data?.kind === 'csv' && (
          <div className="flex flex-col gap-3">
            {data.parseError ? (
              <Notice kind="warning">Could not read this CSV file: {data.parseError}</Notice>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    Showing {data.rows.length} of {data.totalRows}{' '}
                    {data.totalRows === 1 ? 'row' : 'rows'} ({data.headers.length}{' '}
                    {data.headers.length === 1 ? 'column' : 'columns'})
                  </span>
                  {data.totalRows > data.rows.length && (
                    <Badge variant="outline">First {data.rows.length} rows</Badge>
                  )}
                </div>
                <div className="max-h-[45dvh] overflow-auto rounded-lg border bg-card">
                  <table className="w-full border-collapse text-left font-mono text-xs">
                    <thead className="sticky top-0 bg-muted">
                      <tr>
                        {data.headers.map((header, idx) => (
                          <th
                            key={`${idx}-${header}`}
                            scope="col"
                            className="border-b px-2.5 py-1.5 font-semibold whitespace-nowrap text-foreground"
                          >
                            {header || `Column ${idx + 1}`}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.rows.map((row, rIdx) => (
                        <tr key={rIdx} className="border-b last:border-b-0 hover:bg-muted/40">
                          {data.headers.map((_, cIdx) => (
                            <td
                              key={cIdx}
                              className="max-w-48 min-w-0 px-2.5 py-1 whitespace-normal [overflow-wrap:anywhere] text-foreground"
                              title={row[cIdx] ?? ''}
                            >
                              {row[cIdx] ?? ''}
                            </td>
                          ))}
                        </tr>
                      ))}
                      {data.rows.length === 0 && (
                        <tr>
                          <td
                            colSpan={Math.max(1, data.headers.length)}
                            className="px-3 py-4 text-center text-muted-foreground"
                          >
                            No data rows found.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}

        {(data?.kind === 'binary' || data?.kind === 'text') && (
          <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
            <div className="flex items-center gap-2 font-medium text-foreground">
              <FileText className="size-4 shrink-0" aria-hidden="true" />
              <span>
                {data.kind === 'binary'
                  ? 'This file cannot be edited as text.'
                  : 'Text file preview.'}
              </span>
            </div>
            <p className="text-xs">Size: {formatBytes(data.size)}</p>
          </div>
        )}

        <DialogFooter className="flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {canInsertGraphic && (
              <Button type="button" size="sm" onClick={handleInsertIncludegraphics}>
                <ImagePlus className="size-3.5" aria-hidden="true" />
                Insert \includegraphics
              </Button>
            )}
            {data?.kind === 'csv' && (
              <>
                <Link
                  prefetch={false}
                  href={`/projects/${encodeURIComponent(projectId)}/data/${encodeURIComponent(data.id)}`}
                  className={buttonVariants({ size: 'sm' })}
                  onClick={() => onOpenChange(false)}
                >
                  <FileSpreadsheet className="size-3.5" aria-hidden="true" />
                  Open in Data &amp; Charts
                </Link>
                {!data.readonly && (
                  <Link
                    prefetch={false}
                    href={`/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(data.id)}`}
                    className={buttonVariants({ variant: 'outline', size: 'sm' })}
                    onClick={() => onOpenChange(false)}
                  >
                    Edit as text
                  </Link>
                )}
              </>
            )}
            {(data?.kind === 'image' || data?.kind === 'pdf') && (
              <>
                <a
                  href={data.rawUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                >
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                  {data.kind === 'pdf' ? 'Open PDF' : 'Open image'}
                </a>
                <a
                  href={data.rawUrl}
                  download={fileNameOf(data.path)}
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                >
                  <Download className="size-3.5" aria-hidden="true" />
                  Download
                </a>
              </>
            )}
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

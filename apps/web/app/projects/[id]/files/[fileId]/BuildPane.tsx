'use client';

import { nearFile } from '@paperweave/latex';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { PdfToolbar } from '../../../../../components/pdf-toolbar';
import { autobuild, type Builds } from '../../../../../lib/autobuild';
import { setMarks } from '../../../../../lib/builds';
import { heardBuilds } from '../../../../../lib/pages/settle';
import { type Numbers, setNumbers } from '../../../../../lib/numbers';
import { onShow, showInEditor } from '../../../../../lib/pdfsync';
import { onTyping } from '../../../../../lib/typing';
import type { PaperFile } from '../../../../../lib/paperfiles';
import {
  onCompileRequested,
  openDrawer,
  publishDiagnostics,
  type WorkspaceDiagnostic,
} from '../../../../../lib/workspace-bus';
import { useFiles } from './Files';
import { PDF_EDIT, usePdfEdit } from './PdfEdit';
import PdfView, { type Mark, usePdfZoom } from './PdfView';

/** A build takes a minute at most once it starts. Waiting twice that, it has not started. */
const STUCK_AFTER_MS = 120_000;

/** Said after a place that is the nearest one, because the PDF is of text since edited. */
const NEAREST = ' The PDF is from before your latest edits, so this is the nearest place.';
const GONE = /no longer in the paper/;
const refusal = (res: Response) =>
  res
    .json()
    .then((b: { error?: string }) => b.error ?? '')
    .catch(() => '');

/** The name a build error says it could not find, if it says one. */
const NOT_FOUND = [
  /[`'](.+?)' not found/,
  /could not find the bibliography file (.+?)\.$/,
  /^Bibliography not made: (.+?) is not among/,
];

/** No files given: the pane follows the paper's list as it is heard. Kept the same between draws. */
const NO_FILES: PaperFile[] = [];

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export default function BuildPane({
  projectId,
  canBuild,
  canReview,
  rootDir = '',
  files: madeFiles = NO_FILES,
}: {
  projectId: string;
  canBuild: boolean;
  /**
   * Whether `Fix with AI` is offered on a build error (it opens the Assistant). Defaults to
   * `canBuild`. The pane is the same for every file of the paper, so it needs no file of its own:
   * the editor says which line to show (lib/pdfsync.ts).
   */
  canReview?: boolean;
  /** Every file of the paper when the page was made. The pane follows the list from there. */
  files?: PaperFile[];
  /** The root file's folder with its trailing slash, or ''. */
  rootDir?: string;
}) {
  const all = useFiles(projectId, madeFiles);
  // The files that can be opened in the editor, and every path in the paper, binary files too.
  const files = all.filter((f) => !f.readonly);
  const paths = all.map((f) => f.path);
  const [builds, setBuilds] = useState<Builds | null>(null);
  const [auto, setAuto] = useState(true);
  const [problem, setProblem] = useState('');
  // Why the server last refused an automatic build, said in the status until one is made.
  const [paused, setPaused] = useState('');
  const url = `/projects/${projectId}/builds`;
  // The asking, by the clock and by itself: lib/autobuild.ts.
  const pane = useRef<ReturnType<typeof autobuild> | null>(null);
  useEffect(() => {
    const made = autobuild({
      url,
      canBuild,
      heard: (next) => {
        setBuilds(next);
        setMarks({ edits: next.edits, review: next.review });
        // Pages settles on each build's lines (lib/pages/settle.ts).
        heardBuilds({ url, latest: next.latest, lastGood: next.lastGood });
      },
      problem: setProblem,
      paused: setPaused,
    });
    pane.current = made;
    const off = onTyping(made.typed);
    return () => {
      off();
      made.stop();
      pane.current = null;
      heardBuilds(null);
    };
  }, [url, canBuild]);
  // After the one above, so also for a pane just made.
  useEffect(() => pane.current?.setAuto(auto), [auto, url, canBuild]);
  const compile = () => void pane.current?.compile();
  const zoom = usePdfZoom();

  const { latest, lastGood } = builds ?? { latest: null, lastGood: null };
  // The visual editor shows, beside each reference, the number its label has in this PDF.
  const pdf = lastGood?.id;
  // Editing in the PDF (PdfEdit.tsx), behind its flag: only on a PDF that was built.
  const edit = usePdfEdit(projectId, pdf ?? null);
  const editable = PDF_EDIT && lastGood?.status === 'succeeded';
  const behind = !!lastGood && (lastGood.id !== latest?.id || lastGood.stale);
  const [found, setFound] = useState<{ pdf: string; labels: Numbers['labels'] } | null>(null);
  useEffect(() => {
    if (!pdf) return;
    let stop = false;
    void fetch(`${url}/${pdf}/labels`)
      .then((res) => (res.ok ? res.json() : {}))
      .then((labels: Numbers['labels']) => !stop && setFound({ pdf, labels }))
      .catch(() => {});
    return () => void (stop = true);
  }, [url, pdf]);
  useEffect(() => {
    if (found && found.pdf === pdf)
      setNumbers({ labels: found.labels, known: true, stale: behind });
  }, [found, pdf, behind]);
  useEffect(() => () => setNumbers({ labels: {}, known: false, stale: false }), []);
  useEffect(() => () => setMarks(null), []);
  // The editor asks for a line to be shown in this PDF; a double-click on a page asks the
  // editor for the line that made what is there.
  const [mark, setMark] = useState<(Mark & { pdf: string }) | null>(null);
  const [said, setSaid] = useState('');
  const middle = useRef(() => {});
  const ask = useCallback(
    async (query: string) => {
      const res = await fetch(`${url}/${pdf}/sync?${query}`).catch(() => null);
      // A refusal says why in a sentence of its own, which is shown when it is the file's going.
      return res?.ok ? res.json() : res?.status === 404 ? { error: await refusal(res) } : null;
    },
    [url, pdf],
  );
  useEffect(() => {
    if (!pdf) return;
    return onShow('pdf', async ({ fileId, line, share }) => {
      const along = share === undefined ? '' : `&share=${share.toFixed(4)}`;
      const place: (Mark & { moved?: boolean; error?: string }) | null = await ask(
        `file=${fileId}&line=${line}${along}`,
      );
      if (!place || place.error) return setSaid('The PDF does not say where that line is.');
      setMark({ ...place, pdf });
      setSaid(`Shown on page ${place.page} of the PDF.${place.moved ? NEAREST : ''}`);
    });
  }, [pdf, ask]);
  // The clicked word is looked for in the text by the editor, here in the browser: it is not
  // part of what is asked of the server.
  const pick = async (page: number, x: number, y: number, nearest = false, word?: string) => {
    const place = await ask(
      `page=${page}&x=${x.toFixed(2)}&y=${y.toFixed(2)}${nearest ? '&nearest=1' : ''}`,
    );
    if (place?.error && GONE.test(place.error)) return setSaid(place.error);
    if (!place || place.error) return setSaid('The PDF does not say where that came from.');
    const used = showInEditor({ ...place, word });
    setSaid(`That is line ${used ?? place.line} of ${place.path}.${place.moved ? NEAREST : ''}`);
  };
  const building = latest?.status === 'queued';
  // Mod-s / Mod-Enter in the editor (cm-latex.ts, visual.ts) ask for a build through the bus.
  const busy = useRef(building);
  busy.current = building;
  useEffect(() => {
    if (!canBuild) return;
    return onCompileRequested(() => {
      if (!busy.current) void pane.current?.compile();
    });
  }, [canBuild]);
  // A build that has waited this long is not being built: the worker that builds is busy with
  // a long queue, or is not running. "Compiling" for ever would say nothing was wrong.
  const stuck = building && Date.now() - Date.parse(latest.createdAt) > STUCK_AFTER_MS;
  const status = !builds
    ? 'Checking for a PDF…'
    : building
      ? stuck
        ? 'Still waiting to compile after two minutes. The build service may be busy or not running.'
        : 'Compiling…'
      : !latest
        ? 'Not compiled yet.'
        : latest.status === 'failed'
          ? latest.timedOut
            ? 'The latest build ran out of time.'
            : 'The latest build failed.'
          : latest.stale
            ? 'The PDF is behind the text.'
            : 'The PDF is up to date.';
  // What kind of thing the status says, for the new look to draw (a sign and a colour; the words
  // are the status).
  const kind =
    builds && !building && latest
      ? latest.status === 'failed'
        ? 'failed'
        : latest.stale
          ? 'behind'
          : 'ok'
      : stuck
        ? 'failed'
        : 'busy';
  // The PDF shown is an older one when the latest build failed: said in words beside the status
  // (and read out), because the pages themselves look the same either way.
  const older =
    !!lastGood && !building && latest?.status === 'failed'
      ? `Showing the PDF built at ${time(lastGood.createdAt)}, before your latest edits.`
      : '';
  // In the status itself, so it is read out, and in words, not only a colour.
  const state =
    paused && !building && auto ? `${status} Automatic compiling is paused: ${paused}` : status;
  // A file the build could not find that the paper has under another capitalisation.
  const hint = (message: string) => {
    const name = NOT_FOUND.map((re) => re.exec(message)?.[1]).find(Boolean);
    const near = name ? nearFile(name, paths, rootDir) : undefined;
    return near ? (
      <>
        {' '}
        The paper has <code>{near}</code>: only the capital letters differ, and they count here.
      </>
    ) : null;
  };
  const errors =
    latest?.status === 'failed' ? latest.diagnostics.filter((d) => d.severity === 'error') : [];
  // A build that worked but left ?? in the PDF: a citation or reference to nothing.
  const loose =
    latest && latest.status !== 'failed' && latest.status !== 'queued'
      ? latest.diagnostics.filter(
          (d) =>
            d.severity === 'warning' &&
            /^(Citation|Reference|Hyper reference) .+ undefined|^Label .+ multiply defined/.test(
              d.message,
            ),
        )
      : [];
  // A build that worked but left something out of the PDF: a box with a name where an EPS
  // picture should be, characters the font has no glyph for, or a field an undefined abbreviation dropped.
  const notShown =
    latest && latest.status !== 'failed' && latest.status !== 'queued'
      ? latest.diagnostics.filter(
          (d) =>
            d.severity === 'warning' &&
            /^(?:Picture|Characters) not shown: |^Abbreviation not defined: |^Bibliography not made: /.test(
              d.message,
            ),
        )
      : [];
  // A build that worked but left a brace, a group or a conditional open: the rest of the paper is
  // in whatever it changed.
  const open =
    latest && latest.status !== 'failed' && latest.status !== 'queued'
      ? latest.diagnostics.filter(
          (d) => d.severity === 'warning' && /^Never closed: /.test(d.message),
        )
      : [];
  const place = (d: { file?: string; line?: number }) => {
    const text = (
      <code>
        {d.file}
        {d.line ? `:${d.line}` : ''}
      </code>
    );
    const target = d.file ? files.find((f) => f.path === d.file) : undefined;
    // A file the editor knows is a way to it, at the line.
    return target ? (
      <button
        type="button"
        className="place"
        title="Show this in the editor"
        onClick={() => showInEditor({ fileId: target.id, path: target.path, line: d.line ?? 1 })}
      >
        {text}
      </button>
    ) : (
      text
    );
  };
  // What the build said, for the editor's markers and the Assistant: the errors of a failed
  // build, and the warnings the lists below show. Published again only when it changes.
  const published: WorkspaceDiagnostic[] = [
    ...(latest?.status === 'failed'
      ? errors.length > 0
        ? errors
        : [
            {
              message: latest.timedOut
                ? 'The latest build ran out of time.'
                : 'The build failed without saying where. The build log has the details.',
            },
          ]
      : []
    ).map((d) => ({ ...d, severity: 'error' as const, source: 'build' })),
    ...[...loose, ...notShown, ...open].map((d) => ({
      ...d,
      severity: 'warning' as const,
      source: 'build',
    })),
  ];
  // While a build is under way the last build's diagnostics stay; a poll that changes nothing
  // publishes nothing.
  const publishedKey = JSON.stringify(published);
  const settled = !!builds && !building;
  useEffect(() => {
    if (settled) publishDiagnostics(JSON.parse(publishedKey) as WorkspaceDiagnostic[]);
  }, [settled, publishedKey]);
  useEffect(() => () => publishDiagnostics([]), []);
  const errorCount = published.filter((d) => d.severity === 'error').length;
  const warningCount = published.length - errorCount;

  // The drawer under the toolbar with what the build said. It opens by itself when a new build
  // fails, and otherwise by the badge in the toolbar.
  const diagnosticsId = useId();
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const failedId = latest?.status === 'failed' ? latest.id : null;
  useEffect(() => {
    if (failedId) setDiagnosticsOpen(true);
  }, [failedId]);
  const fixable = canReview ?? canBuild;
  const fix = (d: WorkspaceDiagnostic) =>
    fixable && (
      <button
        type="button"
        className="fix-with-ai"
        onClick={() =>
          openDrawer({
            mode: 'assistant',
            action: 'fix',
            diagnostic: { ...d, severity: 'error', source: 'build' },
          })
        }
      >
        Fix with AI
      </button>
    );
  return (
    <section className="build" aria-label="Compiled PDF">
      <PdfToolbar
        canBuild={canBuild}
        compiling={building}
        onCompile={compile}
        autoBuild={auto}
        onToggleAutoBuild={setAuto}
        latestBuildId={latest && latest.status !== 'queued' ? latest.id : null}
        logUrl={latest && latest.status !== 'queued' ? `${url}/${latest.id}/log` : null}
        pdfUrl={lastGood ? `${url}/${lastGood.id}/pdf` : null}
        errorCount={errorCount}
        warningCount={warningCount}
        diagnosticsOpen={diagnosticsOpen}
        onToggleDiagnostics={() => setDiagnosticsOpen((o) => !o)}
        diagnosticsId={diagnosticsId}
        lastBuiltAt={lastGood?.createdAt ?? null}
        stale={behind}
        zoomLabel={zoom.zoomLabel}
        onZoomOut={zoom.onZoomOut}
        onZoomIn={zoom.onZoomIn}
        onFitWidth={zoom.onFitWidth}
        canZoomOut={zoom.canZoomOut}
        canZoomIn={zoom.canZoomIn}
        isFitWidth={zoom.isFitWidth}
        onSyncToSource={() => middle.current()}
        canSyncToSource={!!lastGood}
      />
      <div className="editor-bar">
        <span role="status" aria-live="polite" data-kind={kind}>
          {state}
        </span>{' '}
        <span aria-live="polite" className="pdf-older">
          {older}
        </span>{' '}
        <span aria-live="polite" className="pdf-said">
          {said}
        </span>
      </div>
      {problem && <p role="alert">{problem}</p>}
      <div
        id={diagnosticsId}
        className="build-diagnostics"
        role="region"
        aria-label="Build diagnostics"
        hidden={!diagnosticsOpen}
      >
        {errors.length > 0 && (
          <ul className="diagnostics" aria-label="Build errors">
            {errors.map((d, i) => (
              <li key={i}>
                {place(d)} {d.message}
                {hint(d.message)} {fix(d)}
              </li>
            ))}
          </ul>
        )}
        {latest?.status === 'failed' && errors.length === 0 && (
          <p role="alert">
            {latest.timedOut
              ? 'The latest build ran out of time.'
              : 'The build failed without saying where. The build log has the details.'}
          </p>
        )}
        {loose.length > 0 && (
          <>
            <p>Built, but the PDF shows ?? for:</p>
            <ul className="diagnostics" aria-label="Build warnings">
              {loose.slice(0, 10).map((d, i) => (
                <li key={i}>
                  {place(d)} {d.message}
                </li>
              ))}
            </ul>
            {loose.length > 10 && <p>and {loose.length - 10} more: see the paper&apos;s page.</p>}
          </>
        )}
        {notShown.length > 0 && (
          <>
            <p>Built, but some things are not in the PDF:</p>
            <ul className="diagnostics" aria-label="Not in the PDF">
              {notShown.slice(0, 10).map((d, i) => (
                <li key={i}>
                  {/^(?:Characters|Abbreviation)/.test(d.message) && d.file && <>{place(d)} </>}
                  {d.message.replace(/^Picture not shown: /, '')}
                  {d.message.startsWith('Bibliography not made: ') && hint(d.message)}
                </li>
              ))}
            </ul>
            {notShown.length > 10 && (
              <p>and {notShown.length - 10} more: see the paper&apos;s page.</p>
            )}
          </>
        )}
        {open.length > 0 && (
          <>
            <p>Built, but something is left open:</p>
            <ul className="diagnostics" aria-label="Left open">
              {open.slice(0, 10).map((d, i) => (
                <li key={i}>
                  {d.file && <>{place(d)} </>}
                  {d.message.replace(/^Never closed: /, '')}
                </li>
              ))}
            </ul>
            {open.length > 10 && <p>and {open.length - 10} more: see the paper&apos;s page.</p>}
          </>
        )}
        {published.length === 0 && <p>The latest build said nothing to fix.</p>}
      </div>
      {PDF_EDIT && edit.view}
      {lastGood ? (
        <PdfView
          src={`${url}/${lastGood.id}/pdf`}
          mark={mark && mark.pdf === lastGood.id ? mark : null}
          onPick={pick}
          middle={middle}
          zoom={zoom.zoom}
          {...(editable
            ? {
                onEditAt: edit.onEditAt,
                // If the edit broke the build no new PDF comes: stop marking the place then.
                pending: latest?.status === 'failed' ? null : edit.pending,
              }
            : {})}
        />
      ) : (
        builds && !building && <p className="build-links">There is no PDF to show yet.</p>
      )}
    </section>
  );
}

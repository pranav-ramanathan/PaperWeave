'use client';

import { Settings } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from '../app/Go';
import { SettingsModels } from './settings-models';
import { Button } from './ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './ui/dialog';
import { NativeSelect } from './ui/native-select';

export type SettingsFile = {
  id: string;
  path: string;
  readonly: boolean | string | null;
};

export type SettingsModalProps = {
  projectId: string;
  compiler: string;
  rootFileId?: string | null;
  root?: string | null;
  language?: string;
  allowModel: boolean;
  files: SettingsFile[];
  isOwner: boolean;
  /** Whether the user may edit compiler, root file, and language (owner or editor). Defaults to true. */
  canWrite?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Optional trigger element; pass `null` to omit a trigger button. */
  trigger?: ReactNode | null;
  onSaved?: (updated: {
    compiler?: string;
    rootFileId?: string;
    language?: string;
    allowModel?: boolean;
  }) => void;
};

const COMPILER_OPTIONS = [
  { value: 'pdflatex', label: 'pdfLaTeX' },
  { value: 'xelatex', label: 'XeLaTeX' },
  { value: 'lualatex', label: 'LuaLaTeX' },
] as const;

const LANGUAGE_OPTIONS = [
  { value: 'en-GB', label: 'British English (en-GB)' },
  { value: 'en-US', label: 'American English (en-US)' },
] as const;

// The sections of the sheet, in order; `id` is the end of each heading's id.
const SECTIONS = [
  { id: 'typesetting', label: 'Typesetting' },
  { id: 'language', label: 'Language' },
  { id: 'assistance', label: 'Assistance' },
  { id: 'models', label: 'Models' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

// A group of settings: a heading and its sentences, with space (not a box) round it.
const GROUP = 'grid scroll-mt-12 gap-3 sm:scroll-mt-2';
const HEAD = 'sheet-subsection outline-none';
// A setting, written as a sentence with a choice in it.
/** A blank and the words that introduce it: they wrap together, never apart. */
const KEPT = 'inline-flex max-w-full min-w-0 items-baseline gap-x-2.5 whitespace-nowrap';
const SAID =
  'flex flex-wrap items-baseline gap-x-2.5 gap-y-1.5 font-roman text-[1.1875rem] leading-8 [&_select]:font-sans';

/**
 * In-editor Project Settings modal (`Dialog` mounted in `OverlayRoot`), a small sheet: a contents
 * list of its sections, and each setting written as a sentence with a choice in it.
 * Listens for `window` `'paperweave:open-settings'` custom event (used by `AssistantPanel`
 * "Enable in Settings" and `ExportMenu` "Settings"), while supporting controlled `open` +
 * `onOpenChange` props. Saves via `PATCH /projects/[id]/settings` and calls `router.refresh()`.
 */
export function SettingsModal({
  projectId,
  compiler,
  rootFileId,
  root,
  language = 'en-GB',
  allowModel,
  files,
  isOwner,
  canWrite = true,
  open,
  onOpenChange,
  trigger,
  onSaved,
}: SettingsModalProps) {
  const router = useRouter();
  const compilerFieldId = useId();
  const rootFieldId = useId();
  const languageFieldId = useId();
  const aiFieldId = useId();

  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = open !== undefined ? open : internalOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (open === undefined) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [open, onOpenChange],
  );

  useEffect(() => {
    const handleOpenEvent = () => setOpen(true);
    window.addEventListener('paperweave:open-settings', handleOpenEvent);
    return () => window.removeEventListener('paperweave:open-settings', handleOpenEvent);
  }, [setOpen]);

  const texFiles = useMemo(
    () => files.filter((f) => !f.readonly && /\.(tex|ltx)$/i.test(f.path)),
    [files],
  );

  const initialRootId = useMemo(
    () =>
      rootFileId ??
      (root ? texFiles.find((f) => f.path === root)?.id : undefined) ??
      texFiles[0]?.id ??
      '',
    [rootFileId, root, texFiles],
  );

  const [compilerDraft, setCompilerDraft] = useState(compiler);
  const [rootDraft, setRootDraft] = useState(initialRootId);
  const [languageDraft, setLanguageDraft] = useState(language);
  const [allowModelDraft, setAllowModelDraft] = useState(allowModel);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [errorNotice, setErrorNotice] = useState('');

  // The contents list: which section is being read, and going to one.
  const sectionId = useId();
  const sections = useRef<HTMLFormElement>(null);
  const [current, setCurrent] = useState<SectionId>('typesetting');
  const heads = () => [
    ...(sections.current?.querySelectorAll<HTMLElement>(':scope > section') ?? []),
  ];
  const goTo = (id: SectionId) => {
    const section = heads()[SECTIONS.findIndex((sec) => sec.id === id)];
    if (!section) return;
    setCurrent(id);
    section.scrollIntoView({ block: 'start' });
    section.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
  };
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const box = e.currentTarget;
    const top = box.getBoundingClientRect().top;
    // The last one is being read once the sheet is scrolled to its foot.
    const atFoot = box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
    let at = atFoot ? heads().length - 1 : 0;
    if (!atFoot)
      heads().forEach((section, i) => {
        if (section.getBoundingClientRect().top - top <= 96) at = i;
      });
    const next = SECTIONS[at]?.id;
    if (next && next !== current) setCurrent(next);
  };

  useEffect(() => {
    if (!isOpen) return;
    setCompilerDraft(compiler);
    setRootDraft(initialRootId);
    setLanguageDraft(language);
    setAllowModelDraft(allowModel);
    setSavedNotice('');
    setErrorNotice('');
    setCurrent('typesetting');
  }, [isOpen, compiler, initialRootId, language, allowModel]);

  const writable = isOwner || canWrite;

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!writable || saving) return;

    const payload: {
      compiler?: string;
      rootFileId?: string;
      language?: string;
      allowModel?: boolean;
    } = {};
    if (writable) {
      payload.compiler = compilerDraft;
      if (rootDraft) payload.rootFileId = rootDraft;
      payload.language = languageDraft;
    }
    if (isOwner) {
      payload.allowModel = allowModelDraft;
    }

    setSaving(true);
    setSavedNotice('');
    setErrorNotice('');
    try {
      const res = await fetch(`/projects/${encodeURIComponent(projectId)}/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setErrorNotice(body?.error ?? 'Could not save settings.');
        return;
      }
      setSavedNotice('Settings saved.');
      onSaved?.(payload);
      router.refresh();
    } catch {
      setErrorNotice('Could not save settings. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const defaultTrigger =
    open === undefined && trigger === undefined ? (
      <Button type="button" variant="outline" size="sm">
        <Settings aria-hidden="true" />
        <span>Settings</span>
      </Button>
    ) : null;

  const renderedTrigger = trigger === null ? null : (trigger ?? defaultTrigger);

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      {renderedTrigger && <DialogTrigger asChild>{renderedTrigger}</DialogTrigger>}
      <DialogContent
        className="gap-6 sm:max-w-[46rem]"
        onScroll={handleScroll}
        onOpenAutoFocus={(e) => {
          // The first setting has the keyboard, as it had before the contents list stood first.
          e.preventDefault();
          document.getElementById(compilerFieldId)?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Project settings</DialogTitle>
          <DialogDescription>
            Configure the LaTeX compiler, main document, language checking, and AI assistance.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-x-10 gap-y-5 sm:grid-cols-[9.5rem_minmax(0,1fr)]">
          {/* The contents: the sections of this sheet. The one being read is ink, ruled under. */}
          <nav
            aria-label="Sections"
            className="sticky top-0 z-10 flex flex-wrap gap-x-4 gap-y-1 self-start border-b border-border bg-sheet max-sm:-mt-2 sm:grid sm:gap-1 sm:border-0"
          >
            {SECTIONS.map((sec) => (
              <button
                key={sec.id}
                type="button"
                aria-current={current === sec.id ? 'true' : undefined}
                onClick={() => goTo(sec.id)}
                className="-mb-px min-h-8 rounded-none border-b-[1.5px] border-transparent text-left text-[0.8125rem] font-medium text-muted-foreground transition-colors duration-(--pw-fast) hover:text-foreground aria-[current=true]:border-ink aria-[current=true]:font-semibold aria-[current=true]:text-ink sm:mb-0 sm:justify-self-start [@media(pointer:coarse)]:min-h-10"
              >
                {sec.label}
              </button>
            ))}
          </nav>

          <form onSubmit={handleSubmit} className="grid min-w-0 gap-10" ref={sections}>
            <section aria-labelledby={`${sectionId}-typesetting`} className={GROUP}>
              <h3 id={`${sectionId}-typesetting`} tabIndex={-1} className={HEAD}>
                Typesetting
              </h3>
              <div className={SAID}>
                <span className={KEPT}>
                  <span>Typeset this paper with</span>
                  <NativeSelect
                    id={compilerFieldId}
                    name="compiler"
                    aria-label="Compiler"
                    className="pr-7!"
                    value={compilerDraft}
                    onChange={(e) => {
                      setCompilerDraft(e.target.value);
                      setSavedNotice('');
                    }}
                    disabled={!writable || saving}
                  >
                    {COMPILER_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </NativeSelect>
                </span>
                <span className={KEPT}>
                  <span>starting from</span>
                  <NativeSelect
                    id={rootFieldId}
                    name="rootFileId"
                    aria-label="Root file"
                    value={rootDraft}
                    onChange={(e) => {
                      setRootDraft(e.target.value);
                      setSavedNotice('');
                    }}
                    disabled={!writable || saving || texFiles.length === 0}
                    wrapperClassName="min-w-0 max-w-full"
                    className="pr-7! font-mono text-[0.8125rem]!"
                  >
                    {texFiles.length === 0 ? (
                      <option value="">No editable .tex or .ltx files</option>
                    ) : (
                      texFiles.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.path}
                        </option>
                      ))
                    )}
                  </NativeSelect>
                </span>
              </div>
            </section>

            <section aria-labelledby={`${sectionId}-language`} className={GROUP}>
              <h3 id={`${sectionId}-language`} tabIndex={-1} className={HEAD}>
                Language
              </h3>
              <div className={SAID}>
                <span>Check spelling and grammar as</span>
                <NativeSelect
                  id={languageFieldId}
                  name="language"
                  aria-label="Language"
                  className="pr-7!"
                  value={languageDraft}
                  onChange={(e) => {
                    setLanguageDraft(e.target.value);
                    setSavedNotice('');
                  }}
                  disabled={!writable || saving}
                >
                  {LANGUAGE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </section>

            <section aria-labelledby={`${sectionId}-assistance`} className={GROUP}>
              <h3 id={`${sectionId}-assistance`} tabIndex={-1} className={HEAD}>
                AI writing assistance
              </h3>
              <label htmlFor={aiFieldId} className="flex items-start gap-3 text-sm leading-normal">
                <input
                  id={aiFieldId}
                  type="checkbox"
                  name="allowModel"
                  checked={allowModelDraft}
                  onChange={(e) => {
                    setAllowModelDraft(e.target.checked);
                    setSavedNotice('');
                  }}
                  disabled={!isOwner || saving}
                  className="mt-1 size-4 shrink-0 accent-ink"
                />
                <span className="max-w-[34rem] text-foreground">
                  Allow passages of this paper, including the open file, its outline, file names and
                  bibliography, to be sent to Anthropic for AI assistance. If the person asking has
                  connected their own AI account, we send the text there instead. Spelling and
                  grammar checking stays local to this service.
                </span>
              </label>
              {!isOwner && (
                <p className="sheet-note">
                  Only the paper owner can change AI assistance opt-in (currently{' '}
                  {allowModel ? 'enabled' : 'disabled'}).
                </p>
              )}
            </section>

            <SettingsModels />

            {errorNotice && (
              <p
                role="alert"
                className="border-l-2 border-destructive pl-3 text-sm text-destructive"
              >
                {errorNotice}
              </p>
            )}
            {savedNotice && (
              <p role="status" className="text-sm text-foreground">
                {savedNotice}
              </p>
            )}

            <DialogFooter className="sm:justify-between">
              <Link
                prefetch={false}
                href={`/projects/${encodeURIComponent(projectId)}/overview`}
                className="mr-auto sheet-link text-sm max-sm:py-2"
              >
                More in Paper Overview
              </Link>
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:gap-3">
                <DialogClose asChild>
                  <Button type="button" variant="outline">
                    Close
                  </Button>
                </DialogClose>
                {writable && (
                  <Button type="submit" disabled={saving}>
                    {saving ? 'Saving…' : 'Save settings'}
                  </Button>
                )}
              </div>
            </DialogFooter>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default SettingsModal;

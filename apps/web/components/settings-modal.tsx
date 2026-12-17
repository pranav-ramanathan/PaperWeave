'use client';

import { Settings } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useId, useMemo, useState } from 'react';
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
import { Label } from './ui/label';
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

/**
 * In-editor Project Settings modal (`Dialog` mounted in `OverlayRoot`).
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

  useEffect(() => {
    if (!isOpen) return;
    setCompilerDraft(compiler);
    setRootDraft(initialRootId);
    setLanguageDraft(language);
    setAllowModelDraft(allowModel);
    setSavedNotice('');
    setErrorNotice('');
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
      <DialogContent className="sm:max-w-[32rem]">
        <DialogHeader>
          <DialogTitle>Project settings</DialogTitle>
          <DialogDescription>
            Configure the LaTeX compiler, main document, language checking, and AI assistance.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor={compilerFieldId}>Compiler</Label>
            <NativeSelect
              id={compilerFieldId}
              name="compiler"
              value={compilerDraft}
              onChange={(e) => {
                setCompilerDraft(e.target.value);
                setSavedNotice('');
              }}
              disabled={!writable || saving}
              wrapperClassName="w-full"
            >
              {COMPILER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </NativeSelect>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={rootFieldId}>Root file</Label>
            <NativeSelect
              id={rootFieldId}
              name="rootFileId"
              value={rootDraft}
              onChange={(e) => {
                setRootDraft(e.target.value);
                setSavedNotice('');
              }}
              disabled={!writable || saving || texFiles.length === 0}
              wrapperClassName="w-full"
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
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={languageFieldId}>Language</Label>
            <NativeSelect
              id={languageFieldId}
              name="language"
              value={languageDraft}
              onChange={(e) => {
                setLanguageDraft(e.target.value);
                setSavedNotice('');
              }}
              disabled={!writable || saving}
              wrapperClassName="w-full"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </NativeSelect>
          </div>

          <div className="grid gap-2 rounded-lg border bg-muted/30 p-3">
            <label htmlFor={aiFieldId} className="flex items-start gap-2.5 text-sm leading-snug">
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
                className="mt-0.5 size-4 shrink-0 rounded border-input accent-primary"
              />
              <span>
                <span className="font-[550] text-foreground">AI writing assistance</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  Allow passages of this paper, including the open file, its outline, file names and
                  bibliography, to be sent to Anthropic for AI assistance. If the person asking has
                  connected their own AI account, we send the text there instead. Spelling and
                  grammar checking stays local to this service.
                </span>
              </span>
            </label>
            {!isOwner && (
              <p className="text-xs text-muted-foreground">
                Only the paper owner can change AI assistance opt-in (currently{' '}
                {allowModel ? 'enabled' : 'disabled'}).
              </p>
            )}
          </div>

          <SettingsModels />

          {errorNotice && (
            <p
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {errorNotice}
            </p>
          )}
          {savedNotice && (
            <p
              role="status"
              className="rounded-md border border-ok-line/40 bg-ok-wash px-3 py-2 text-sm text-ok"
            >
              {savedNotice}
            </p>
          )}

          <DialogFooter className="sm:items-center sm:justify-between">
            <Link
              prefetch={false}
              href={`/projects/${encodeURIComponent(projectId)}/overview`}
              className="mr-auto text-xs text-muted-foreground underline-offset-4 hover:underline"
            >
              More in Paper Overview
            </Link>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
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
      </DialogContent>
    </Dialog>
  );
}

export default SettingsModal;

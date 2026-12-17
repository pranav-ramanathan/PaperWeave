'use client';

import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Ellipsis,
  FileCode2,
  FileImage,
  FilePlus,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  ListTree,
  Pencil,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import {
  type DragEvent,
  type FormEvent,
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Link from '../app/Go';
import { onFiles, type PaperFile, refreshFiles } from '../lib/paperfiles';
import { cn } from '../lib/utils';
import {
  activeEditor,
  getOutline,
  onOutline,
  type WorkspaceOutlineItem,
} from '../lib/workspace-bus';
import { FilePreview } from './file-preview';
import { Notice } from './notice';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Input } from './ui/input';
import { Label } from './ui/label';

const DIRECT_ABOVE = 4_000_000;
const ASK_TIMEOUT = 15_000;
const STALL_TIMEOUT = 30_000;

const TEX_EXT = /\.(tex|ltx)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|svg|webp)$/i;
const DATA_EXT = /\.(csv|tsv)$/i;
const PREVIEW_EXT = /\.(png|jpe?g|gif|svg|webp|pdf|csv|tsv)$/i;

type RenameChange = {
  fileId: string;
  path: string;
  line: number;
  before: string;
  after: string;
};

type RenameProposal = {
  from: string;
  to: string;
  changes: RenameChange[];
  digest: string;
};

type DeleteConflict = {
  file: PaperFile;
  path: string;
  lines: { path: string; line: number; text: string }[];
};

type UploadConflict = {
  file: File;
  path: string;
  message: string;
};

type FolderNode = {
  name: string;
  fullPath: string;
  files: PaperFile[];
  folders: Map<string, FolderNode>;
};

export type FileSidebarProps = {
  projectId: string;
  fileId?: string;
  files: PaperFile[];
  root?: string;
  canWrite?: boolean;
  userEmail?: string;
  onSelectHeading?: (item: WorkspaceOutlineItem) => void;
};

export function useFiles(projectId: string, made: PaperFile[]) {
  const [got, setGot] = useState<{ made: PaperFile[]; files: PaperFile[] } | null>(null);
  useEffect(() => onFiles(projectId, (files) => setGot({ made, files })), [projectId, made]);
  return got?.made === made ? got.files : made;
}

function isPreviewableFile(f: PaperFile): boolean {
  return Boolean(f.readonly) || PREVIEW_EXT.test(f.path);
}

function fileIcon(path: string) {
  if (IMAGE_EXT.test(path)) return FileImage;
  if (DATA_EXT.test(path)) return FileSpreadsheet;
  if (TEX_EXT.test(path)) return FileCode2;
  return FileText;
}

function buildTree(
  files: PaperFile[],
  rootPath?: string,
): { root: FolderNode; folderPaths: string[] } {
  const root: FolderNode = { name: '', fullPath: '', files: [], folders: new Map() };
  const folderPaths: string[] = [];

  for (const file of files) {
    const parts = file.path.split('/').filter(Boolean);
    if (parts.length <= 1) {
      root.files.push(file);
      continue;
    }
    let current = root;
    const prefix: string[] = [];
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      prefix.push(seg);
      const fullPath = prefix.join('/');
      let child = current.folders.get(seg);
      if (!child) {
        child = { name: seg, fullPath, files: [], folders: new Map() };
        current.folders.set(seg, child);
        folderPaths.push(fullPath);
      }
      current = child;
    }
    current.files.push(file);
  }

  const sortNode = (node: FolderNode, isTop: boolean) => {
    node.files.sort((a, b) => {
      if (isTop && rootPath) {
        if (a.path === rootPath && b.path !== rootPath) return -1;
        if (b.path === rootPath && a.path !== rootPath) return 1;
      }
      return a.path.localeCompare(b.path, undefined, { sensitivity: 'base' });
    });
    const sortedFolders = [...node.folders.entries()].sort((a, b) =>
      a[0].localeCompare(b[0], undefined, { sensitivity: 'base' }),
    );
    node.folders = new Map(sortedFolders);
    for (const child of node.folders.values()) sortNode(child, false);
  };

  sortNode(root, true);
  return { root, folderPaths };
}

function putToPresignedUrl(
  url: string,
  file: File,
  onProgress: (loaded: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const fail = () =>
      reject(new Error('Could not upload the file. Check your connection and try again.'));
    let timer = setTimeout(() => xhr.abort(), STALL_TIMEOUT);
    const settle = (done: () => void) => {
      clearTimeout(timer);
      done();
    };
    xhr.upload.onprogress = (event) => {
      clearTimeout(timer);
      timer = setTimeout(() => xhr.abort(), STALL_TIMEOUT);
      onProgress(event.loaded);
    };
    xhr.onload = () => settle(xhr.status >= 200 && xhr.status < 300 ? resolve : fail);
    xhr.onerror = () => settle(fail);
    xhr.onabort = () => settle(fail);
    xhr.open('PUT', url);
    xhr.send(file);
  });
}

export function FileSidebar({
  projectId,
  fileId,
  files: initialFiles,
  root,
  canWrite = true,
  userEmail,
  onSelectHeading,
}: FileSidebarProps) {
  const router = useRouter();
  const routeParams = useParams<{ fileId?: string }>();
  const currentFileId =
    fileId ?? (typeof routeParams?.fileId === 'string' ? routeParams.fileId : '');

  const busFiles = useFiles(projectId, initialFiles);
  const [localOverride, setLocalOverride] = useState<{
    base: PaperFile[];
    files: PaperFile[];
  } | null>(null);
  const files = localOverride && localOverride.base === busFiles ? localOverride.files : busFiles;

  const [optimisticRoot, setOptimisticRoot] = useState<{ base?: string; value: string } | null>(
    null,
  );
  const activeRoot = optimisticRoot && optimisticRoot.base === root ? optimisticRoot.value : root;

  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [outlineOpen, setOutlineOpen] = useState(true);
  const [outline, setOutline] = useState<WorkspaceOutlineItem[]>(() => getOutline());

  // New file inline input state
  const [creatingFile, setCreatingFile] = useState(false);
  const [newFilePath, setNewFilePath] = useState('');
  const [createBusy, setCreateBusy] = useState(false);
  const newFileInputRef = useRef<HTMLInputElement>(null);

  // Upload state
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    name: string;
    done: number;
    total: number;
  } | null>(null);
  const [uploadConflict, setUploadConflict] = useState<UploadConflict | null>(null);

  // Drag & drop state
  const dragDepthRef = useRef(0);
  const [dragActive, setDragActive] = useState(false);

  // Feedback banner
  const [error, setError] = useState<string | null>(null);

  // Preview dialog state
  const [previewFile, setPreviewFile] = useState<PaperFile | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  // Rename dialog state
  const [renameTarget, setRenameTarget] = useState<PaperFile | null>(null);
  const [renamePath, setRenamePath] = useState('');
  const [renameProposal, setRenameProposal] = useState<RenameProposal | null>(null);
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  // Delete confirmation dialog state (409 confirmRequired)
  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConflict | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const resolvedUserRef = useRef<string | undefined>(userEmail);
  useEffect(() => {
    resolvedUserRef.current = userEmail;
  }, [userEmail]);

  useEffect(() => {
    setOutline(getOutline());
    return onOutline(setOutline);
  }, []);

  useEffect(() => {
    if (creatingFile) {
      newFileInputRef.current?.focus();
    }
  }, [creatingFile]);

  const syncFileList = useCallback(async (): Promise<PaperFile[] | null> => {
    if (resolvedUserRef.current) {
      const listing = await refreshFiles(projectId, resolvedUserRef.current);
      if (listing?.files) {
        setLocalOverride({ base: busFiles, files: listing.files });
        router.refresh();
        return listing.files;
      }
    }
    const res = await fetch(`/projects/${encodeURIComponent(projectId)}/files`, {
      cache: 'no-store',
    }).catch(() => null);
    if (res?.ok) {
      const data = (await res.json().catch(() => null)) as {
        user?: string;
        files?: PaperFile[];
      } | null;
      if (data?.user) resolvedUserRef.current = data.user;
      if (Array.isArray(data?.files)) {
        setLocalOverride({ base: busFiles, files: data.files });
        if (data.user) void refreshFiles(projectId, data.user);
        router.refresh();
        return data.files;
      }
    }
    router.refresh();
    return null;
  }, [projectId, busFiles, router]);

  const { root: treeRoot, folderPaths } = useMemo(
    () => buildTree(files, activeRoot),
    [files, activeRoot],
  );

  const allFoldersCollapsed =
    folderPaths.length > 0 && folderPaths.every((path) => collapsedFolders.has(path));

  const toggleFolder = (folderPath: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const toggleAllFolders = () => {
    if (allFoldersCollapsed) {
      setCollapsedFolders(new Set());
    } else {
      setCollapsedFolders(new Set(folderPaths));
    }
  };

  const handleCreateFile = async (event: FormEvent) => {
    event.preventDefault();
    const path = newFilePath.trim();
    if (!path) {
      setError('Enter a file name, such as sections/intro.tex.');
      return;
    }
    setCreateBusy(true);
    setError(null);
    try {
      const res = await fetch(`/projects/${encodeURIComponent(projectId)}/files`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({ path }),
      });
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        file?: { id: string; path: string; readonly: boolean };
      } | null;
      if (!res.ok || !body?.file) {
        setError(body?.error ?? 'Could not create file. Check the name and try again.');
        return;
      }
      setCreatingFile(false);
      setNewFilePath('');
      await syncFileList();
      if (!body.file.readonly && !PREVIEW_EXT.test(body.file.path)) {
        router.push(`/projects/${encodeURIComponent(projectId)}/files/${body.file.id}`);
      } else {
        setPreviewFile({
          id: body.file.id,
          path: body.file.path,
          readonly: body.file.readonly ? 'binary' : null,
        });
        setPreviewOpen(true);
      }
    } catch {
      setError('Could not create file. Check your connection and try again.');
    } finally {
      setCreateBusy(false);
    }
  };

  const uploadSingleFile = async (
    file: File,
    targetPath: string,
    replace = false,
  ): Promise<{ ok: boolean; conflict?: UploadConflict; error?: string }> => {
    try {
      let form: FormData;
      if (file.size > DIRECT_ABOVE) {
        setUploadProgress({ name: targetPath, done: 0, total: file.size });
        const ask = await fetch('/api/uploads', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ kind: 'file', projectId, size: file.size }),
          signal: AbortSignal.timeout(ASK_TIMEOUT),
        }).catch(() => null);
        if (!ask) {
          return {
            ok: false,
            error: 'Could not reach the server, so nothing was uploaded. Try again.',
          };
        }
        if (!ask.ok) {
          const errBody = (await ask.json().catch(() => null)) as { error?: string } | null;
          return { ok: false, error: errBody?.error ?? 'Could not start the upload. Try again.' };
        }
        const { key, url } = (await ask.json()) as { key: string; url: string };
        await putToPresignedUrl(url, file, (done) => {
          setUploadProgress({ name: targetPath, done, total: file.size });
        });
        setUploadProgress({ name: targetPath, done: file.size, total: file.size });
        form = new FormData();
        form.set('key', key);
        form.set('name', targetPath);
        form.set('path', targetPath);
        if (replace) form.set('replace', 'on');
      } else {
        form = new FormData();
        form.set('path', targetPath);
        if (file.size > 0) form.set('file', file);
        if (replace) form.set('replace', 'on');
      }

      const res = await fetch(`/projects/${encodeURIComponent(projectId)}/files`, {
        method: 'POST',
        headers: { accept: 'application/json' },
        body: form,
      });
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        code?: string;
      } | null;
      if (!res.ok) {
        if (res.status === 409 || body?.code === 'conflict') {
          return {
            ok: false,
            conflict: {
              file,
              path: targetPath,
              message: body?.error ?? `${targetPath} already exists.`,
            },
          };
        }
        return { ok: false, error: body?.error ?? `Could not upload ${targetPath}. Try again.` };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : `Could not upload ${targetPath}. Try again.`,
      };
    } finally {
      setUploadProgress(null);
    }
  };

  const handleUploadFiles = async (incoming: File[]) => {
    if (!canWrite || incoming.length === 0) return;
    setUploadBusy(true);
    setError(null);
    setUploadConflict(null);
    let anySucceeded = false;

    try {
      for (const file of incoming) {
        const targetPath = file.webkitRelativePath?.trim() || file.name;
        const result = await uploadSingleFile(file, targetPath, false);
        if (result.ok) {
          anySucceeded = true;
        } else if (result.conflict) {
          setUploadConflict(result.conflict);
          break;
        } else if (result.error) {
          setError(result.error);
          break;
        }
      }
      if (anySucceeded) {
        await syncFileList();
      }
    } finally {
      setUploadBusy(false);
    }
  };

  const handleReplaceConflict = async () => {
    if (!uploadConflict) return;
    const { file, path } = uploadConflict;
    setUploadBusy(true);
    setUploadConflict(null);
    setError(null);
    try {
      const result = await uploadSingleFile(file, path, true);
      if (result.ok) {
        await syncFileList();
      } else if (result.error) {
        setError(result.error);
      }
    } finally {
      setUploadBusy(false);
    }
  };

  const handleDragEnter = (event: DragEvent<HTMLElement>) => {
    if (!canWrite || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    if (!canWrite || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!canWrite) return;
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      dragDepthRef.current = 0;
      setDragActive(false);
    } else {
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDragActive(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    if (!canWrite) return;
    dragDepthRef.current = 0;
    setDragActive(false);
    if (!event.dataTransfer.files || event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    void handleUploadFiles(Array.from(event.dataTransfer.files));
  };

  const openRenameDialog = (target: PaperFile) => {
    setRenameTarget(target);
    setRenamePath(target.path);
    setRenameProposal(null);
    setRenameError(null);
  };

  const handlePreviewRename = async (event: FormEvent) => {
    event.preventDefault();
    if (!renameTarget) return;
    const nextPath = renamePath.trim();
    if (!nextPath) {
      setRenameError('Enter a new file path.');
      return;
    }
    setRenameBusy(true);
    setRenameError(null);
    try {
      const res = await fetch(
        `/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(renameTarget.id)}/item`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'preview-rename', path: nextPath }),
        },
      );
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        proposal?: RenameProposal;
      } | null;
      if (!res.ok || !body?.proposal) {
        setRenameError(body?.error ?? 'Could not preview rename. Try again.');
        return;
      }
      setRenameProposal(body.proposal);
    } catch {
      setRenameError('Could not preview rename. Try again.');
    } finally {
      setRenameBusy(false);
    }
  };

  const handleConfirmRename = async () => {
    if (!renameTarget || !renameProposal) return;
    setRenameBusy(true);
    setRenameError(null);
    try {
      const res = await fetch(
        `/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(renameTarget.id)}/item`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path: renameProposal.to, digest: renameProposal.digest }),
        },
      );
      const body = (await res.json().catch(() => null)) as { error?: string; path?: string } | null;
      if (!res.ok) {
        setRenameError(body?.error ?? 'Could not rename file. Check the name and try again.');
        return;
      }
      if (renameTarget.path === activeRoot && body?.path) {
        setOptimisticRoot({ base: root, value: body.path });
      }
      setRenameTarget(null);
      setRenameProposal(null);
      await syncFileList();
    } catch {
      setRenameError('Could not rename file. Try again.');
    } finally {
      setRenameBusy(false);
    }
  };

  const handleSetRoot = async (target: PaperFile) => {
    setError(null);
    try {
      const res = await fetch(
        `/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(target.id)}/item`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'set-root' }),
        },
      );
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(body?.error ?? 'Could not change root file. Try again.');
        return;
      }
      setOptimisticRoot({ base: root, value: target.path });
      await syncFileList();
    } catch {
      setError('Could not change root file. Try again.');
    }
  };

  const navigateAfterDeletingCurrent = (deletedId: string, updatedList: PaperFile[] | null) => {
    if (deletedId !== currentFileId) return;
    const remaining = (updatedList ?? files).filter((item) => item.id !== deletedId);
    const next =
      remaining.find((item) => item.path === activeRoot && !isPreviewableFile(item)) ??
      remaining.find((item) => !isPreviewableFile(item));
    if (next) {
      router.push(`/projects/${encodeURIComponent(projectId)}/files/${next.id}`);
    } else {
      router.push(`/projects/${encodeURIComponent(projectId)}`);
    }
  };

  const handleDeleteFile = async (target: PaperFile, confirmed = false) => {
    setError(null);
    if (confirmed) setDeleteBusy(true);
    try {
      const url = `/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(target.id)}/item${confirmed ? '?confirm=1' : ''}`;
      const res = await fetch(url, { method: 'DELETE' });
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        confirmRequired?: boolean;
        path?: string;
        lines?: { path: string; line: number; text: string }[];
      } | null;

      if (res.status === 409 && body?.confirmRequired) {
        setDeleteConfirm({
          file: target,
          path: body.path ?? target.path,
          lines: Array.isArray(body.lines) ? body.lines : [],
        });
        return;
      }

      if (!res.ok) {
        setError(body?.error ?? `Could not delete ${target.path}. Try again.`);
        return;
      }

      setDeleteConfirm(null);
      const updated = await syncFileList();
      navigateAfterDeletingCurrent(target.id, updated);
    } catch {
      setError(`Could not delete ${target.path}. Try again.`);
    } finally {
      if (confirmed) setDeleteBusy(false);
    }
  };

  const renderFileRow = (f: PaperFile, depth: number) => {
    const parts = f.path.split('/');
    const name = parts[parts.length - 1] ?? f.path;
    const isRoot = activeRoot === f.path;
    const isCurrent = f.id === currentFileId;
    const previewable = isPreviewableFile(f);
    const EntryIcon = fileIcon(f.path);
    const canMakeRoot = canWrite && !f.readonly && TEX_EXT.test(f.path) && !isRoot;

    const nameParts = name.split(/(?<=[_./-])/);
    const entryContent = (
      <>
        <EntryIcon aria-hidden="true" className="files-icon" />
        <span className="files-name min-w-0 flex-1 whitespace-normal [overflow-wrap:break-word]">
          {nameParts.map((part, i) => (
            <span key={i}>
              {part}
              {i < nameParts.length - 1 ? <wbr /> : null}
            </span>
          ))}
        </span>
      </>
    );

    return (
      <li
        key={f.id}
        className="files-file group/row flex items-center gap-1"
        style={{ paddingInlineStart: `${depth * 0.75}rem` }}
      >
        {previewable ? (
          <button
            type="button"
            onClick={() => {
              setPreviewFile(f);
              setPreviewOpen(true);
            }}
            aria-label={f.path}
            title={f.path}
            className="files-entry min-w-0 flex-1 cursor-pointer text-left hover:bg-secondary"
          >
            {entryContent}
          </button>
        ) : (
          <Link
            prefetch={false}
            href={`/projects/${encodeURIComponent(projectId)}/files/${f.id}`}
            aria-current={isCurrent ? 'page' : undefined}
            aria-label={f.path}
            title={f.path}
            className="files-entry min-w-0 flex-1"
          >
            {entryContent}
          </Link>
        )}

        {isRoot && (
          <Badge variant="secondary" className="shrink-0 px-1.5 py-0 font-sans text-[0.6875rem]">
            Root
          </Badge>
        )}

        {canWrite && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Actions for ${f.path}`}
                className="shrink-0 opacity-70 hover:opacity-100 focus-visible:opacity-100"
              >
                <Ellipsis className="size-3.5" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => openRenameDialog(f)}>
                <Pencil aria-hidden="true" />
                Rename
              </DropdownMenuItem>
              {canMakeRoot && (
                <DropdownMenuItem onSelect={() => void handleSetRoot(f)}>
                  <Star aria-hidden="true" />
                  Make root
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                disabled={isRoot}
                onSelect={() => {
                  if (!isRoot) void handleDeleteFile(f, false);
                }}
              >
                <Trash2 aria-hidden="true" />
                {isRoot ? 'Delete (root file)' : 'Delete'}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </li>
    );
  };

  const renderFolderNode = (node: FolderNode, depth: number): React.ReactNode => {
    return (
      <Fragment key={node.fullPath || 'root'}>
        {node.files.map((f) => renderFileRow(f, depth))}
        {[...node.folders.values()].map((folder) => {
          const isCollapsed = collapsedFolders.has(folder.fullPath);
          return (
            <Fragment key={folder.fullPath}>
              <li className="files-folder p-0" style={{ paddingInlineStart: `${depth * 0.75}rem` }}>
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleFolder(folder.fullPath)}
                  className="flex min-h-7 w-full items-center gap-1.5 rounded-md px-2 py-0.5 text-left font-mono text-[0.8125rem] text-muted-foreground hover:bg-secondary hover:text-foreground"
                >
                  {isCollapsed ? (
                    <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
                  )}
                  {isCollapsed ? (
                    <Folder className="size-3.5 shrink-0 opacity-75" aria-hidden="true" />
                  ) : (
                    <FolderOpen className="size-3.5 shrink-0 opacity-75" aria-hidden="true" />
                  )}
                  <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
                    {folder.name}
                  </span>
                </button>
              </li>
              {!isCollapsed && renderFolderNode(folder, depth + 1)}
            </Fragment>
          );
        })}
      </Fragment>
    );
  };

  return (
    <nav
      aria-label="Files"
      className={cn(
        'files-tree relative flex h-full min-h-0 flex-col transition-colors',
        dragActive && 'bg-accent/40 ring-2 ring-primary ring-inset',
      )}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-1 pb-1.5">
        <h2 className="m-0 p-0">Files</h2>
        <div className="flex items-center gap-0.5">
          {canWrite && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="New file"
                title="New file"
                onClick={() => {
                  setCreatingFile((prev) => !prev);
                  setError(null);
                }}
              >
                <FilePlus className="size-3.5" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Upload files"
                title="Upload files"
                disabled={uploadBusy}
                onClick={() => uploadInputRef.current?.click()}
              >
                <Upload className="size-3.5" aria-hidden="true" />
              </Button>
              <input
                ref={uploadInputRef}
                type="file"
                multiple
                className="sr-only"
                aria-label="Choose files to upload"
                onChange={(event) => {
                  const chosen = event.target.files ? Array.from(event.target.files) : [];
                  event.target.value = '';
                  void handleUploadFiles(chosen);
                }}
              />
            </>
          )}
          {folderPaths.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={allFoldersCollapsed ? 'Expand all folders' : 'Collapse all folders'}
              title={allFoldersCollapsed ? 'Expand all folders' : 'Collapse all folders'}
              onClick={toggleAllFolders}
            >
              {allFoldersCollapsed ? (
                <ChevronsUpDown className="size-3.5" aria-hidden="true" />
              ) : (
                <ChevronsDownUp className="size-3.5" aria-hidden="true" />
              )}
            </Button>
          )}
        </div>
      </div>

      {/* Inline New File form */}
      {creatingFile && canWrite && (
        <form
          onSubmit={handleCreateFile}
          className="mb-2 flex flex-col gap-1.5 rounded-md border bg-card p-2"
        >
          <Label htmlFor={`new-file-${projectId}`} className="text-xs">
            File name
          </Label>
          <Input
            ref={newFileInputRef}
            id={`new-file-${projectId}`}
            value={newFilePath}
            onChange={(e) => setNewFilePath(e.target.value)}
            placeholder="sections/intro.tex"
            maxLength={255}
            disabled={createBusy}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setCreatingFile(false);
                setNewFilePath('');
              }
            }}
            className="h-7 min-h-7 px-2 font-mono text-xs"
          />
          <div className="flex items-center justify-end gap-1">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={createBusy}
              onClick={() => {
                setCreatingFile(false);
                setNewFilePath('');
              }}
            >
              Cancel
            </Button>
            <Button type="submit" size="xs" disabled={createBusy}>
              {createBusy ? 'Creating…' : 'Create'}
            </Button>
          </div>
        </form>
      )}

      {/* Drag & drop overlay cue */}
      {dragActive && canWrite && (
        <div
          aria-live="polite"
          className="mb-2 rounded-md border border-dashed border-primary bg-accent/60 px-2 py-1.5 text-center text-xs font-medium text-accent-foreground"
        >
          Drop files to upload
        </div>
      )}

      {/* Upload progress */}
      {uploadProgress && (
        <div className="mb-2 flex flex-col gap-1 rounded-md border bg-card p-2 text-xs">
          <p
            aria-live="polite"
            className="min-w-0 whitespace-normal [overflow-wrap:anywhere] text-muted-foreground"
          >
            Uploading {uploadProgress.name}…
          </p>
          <progress
            aria-label="Uploaded so far"
            max={uploadProgress.total}
            value={uploadProgress.done}
            className="h-1.5 w-full"
          />
        </div>
      )}

      {/* Upload conflict prompt */}
      {uploadConflict && (
        <Notice
          kind="warning"
          className="mb-2 p-2 text-xs"
          actions={
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="xs"
                disabled={uploadBusy}
                onClick={() => void handleReplaceConflict()}
              >
                Replace
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setUploadConflict(null)}
              >
                Cancel
              </Button>
            </div>
          }
        >
          {uploadConflict.message}
        </Notice>
      )}

      {/* Error banner */}
      {error && (
        <Notice
          kind="error"
          className="mb-2 p-2 text-xs"
          actions={
            <Button type="button" variant="ghost" size="xs" onClick={() => setError(null)}>
              Dismiss
            </Button>
          }
        >
          {error}
        </Notice>
      )}

      {/* Scrollable file tree */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {files.length === 0 ? (
          <p className="px-2 py-3 text-xs text-muted-foreground">No files yet.</p>
        ) : (
          <ul>{renderFolderNode(treeRoot, 0)}</ul>
        )}
      </div>

      {/* Collapsible File Outline pinned at bottom */}
      <section aria-label="Document outline" className="mt-2 shrink-0 border-t pt-2">
        <button
          type="button"
          aria-expanded={outlineOpen}
          onClick={() => setOutlineOpen((open) => !open)}
          className="flex min-h-7 w-full items-center justify-between gap-1.5 rounded-md px-1.5 py-1 text-left text-xs font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <span className="flex items-center gap-1.5">
            {outlineOpen ? (
              <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            <ListTree className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Outline</span>
          </span>
          {outline.length > 0 && (
            <span className="rounded-full bg-muted px-1.5 py-0 text-[0.6875rem] font-medium text-muted-foreground">
              {outline.length}
            </span>
          )}
        </button>

        {outlineOpen && (
          <div className="mt-1 max-h-48 overflow-y-auto">
            {outline.length === 0 ? (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">No headings in this file.</p>
            ) : (
              <ul className="font-sans! text-xs!">
                {outline.map((item, idx) => (
                  <li key={`${item.line}-${item.from}-${idx}`}>
                    <button
                      type="button"
                      onClick={() => {
                        if (onSelectHeading) onSelectHeading(item);
                        else activeEditor()?.jumpToLine(item.line);
                      }}
                      title={`${item.title || '(untitled)'} (line ${item.line})`}
                      style={{
                        paddingInlineStart: `${0.5 + Math.max(0, item.level - 1) * 0.625}rem`,
                      }}
                      className="flex min-h-6 w-full items-baseline justify-between gap-1.5 rounded px-1.5 py-0.5 text-left text-xs text-foreground hover:bg-secondary"
                    >
                      <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
                        {item.title || '(untitled)'}
                      </span>
                      <span className="shrink-0 font-mono text-[0.6875rem] text-muted-foreground">
                        {item.line}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Binary / Image / PDF / CSV Preview Dialog */}
      <FilePreview
        projectId={projectId}
        file={previewFile}
        open={previewOpen}
        onOpenChange={(open) => {
          setPreviewOpen(open);
          if (!open) setPreviewFile(null);
        }}
      />

      {/* Rename File Dialog */}
      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setRenameTarget(null);
            setRenameProposal(null);
            setRenameError(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename file</DialogTitle>
            <DialogDescription className="font-mono text-xs break-all">
              {renameTarget?.path}
            </DialogDescription>
          </DialogHeader>

          {renameError && <Notice kind="error">{renameError}</Notice>}

          {!renameProposal ? (
            <form onSubmit={handlePreviewRename} className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`rename-path-${projectId}`}>New file path</Label>
                <Input
                  id={`rename-path-${projectId}`}
                  value={renamePath}
                  onChange={(e) => setRenamePath(e.target.value)}
                  maxLength={255}
                  disabled={renameBusy}
                  className="font-mono text-sm"
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={renameBusy}
                  onClick={() => setRenameTarget(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={renameBusy}>
                  {renameBusy ? 'Checking references…' : 'Preview rename'}
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-sm">
                Rename <code className="font-mono">{renameProposal.from}</code> to{' '}
                <code className="font-mono">{renameProposal.to}</code>.
              </p>
              {renameProposal.changes.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No <code>\input</code> or <code>\includegraphics</code> references will be
                  updated.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-medium text-foreground">
                    {renameProposal.changes.length}{' '}
                    {renameProposal.changes.length === 1 ? 'reference' : 'references'} will be
                    updated automatically:
                  </p>
                  <div className="max-h-48 overflow-y-auto rounded-md border bg-muted/40 p-2 font-mono text-xs">
                    {renameProposal.changes.map((c, idx) => (
                      <div key={`${c.fileId}-${c.line}-${idx}`} className="mb-2 last:mb-0">
                        <div className="font-semibold text-muted-foreground">
                          {c.path}:{c.line}
                        </div>
                        <div className="bg-removed px-1 text-foreground">- {c.before}</div>
                        <div className="bg-added px-1 text-foreground">+ {c.after}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={renameBusy}
                  onClick={() => {
                    setRenameProposal(null);
                    setRenameError(null);
                  }}
                >
                  Edit path
                </Button>
                <Button
                  type="button"
                  disabled={renameBusy}
                  onClick={() => void handleConfirmRename()}
                >
                  {renameBusy
                    ? 'Renaming…'
                    : renameProposal.changes.length > 0
                      ? 'Confirm rename & update references'
                      : 'Confirm rename'}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Referenced File Confirmation Dialog */}
      <Dialog
        open={Boolean(deleteConfirm)}
        onOpenChange={(open) => {
          if (!open) setDeleteConfirm(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete referenced file?</DialogTitle>
            <DialogDescription className="font-mono text-xs break-all">
              {deleteConfirm?.path}
            </DialogDescription>
          </DialogHeader>
          {deleteConfirm && (
            <div className="flex flex-col gap-2">
              <Notice kind="warning">
                {deleteConfirm.lines.length}{' '}
                {deleteConfirm.lines.length === 1 ? 'line references' : 'lines reference'} this
                file. Deleting it may stop the PDF from building until those references are updated.
              </Notice>
              <div className="max-h-48 overflow-y-auto rounded-md border bg-muted/40 p-2 font-mono text-xs">
                {deleteConfirm.lines.map((line, idx) => (
                  <div
                    key={`${line.path}-${line.line}-${idx}`}
                    className="min-w-0 py-0.5 whitespace-normal [overflow-wrap:anywhere]"
                  >
                    <span className="font-semibold text-muted-foreground">
                      {line.path}:{line.line}:
                    </span>{' '}
                    {line.text}
                  </div>
                ))}
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={deleteBusy}
              onClick={() => setDeleteConfirm(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteBusy}
              onClick={() => {
                if (deleteConfirm) void handleDeleteFile(deleteConfirm.file, true);
              }}
            >
              {deleteBusy ? 'Deleting…' : 'Delete anyway'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </nav>
  );
}

export default FileSidebar;

'use client';

import type { ListedProject } from '@paperweave/server';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  ChevronDown,
  Download,
  Ellipsis,
  FileCode2,
  FilePlus2,
  FileText,
  FolderOpen,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Settings2,
  Sigma,
  SlidersHorizontal,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '../../components/ui/badge';
import { Button, buttonVariants } from '../../components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../components/ui/dropdown-menu';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { NativeSelect } from '../../components/ui/native-select';
import { Notice } from '../../components/notice';
import { reviewWaiting } from '../../lib/review';
import { cn } from '../../lib/utils';
import DirectUpload from '../DirectUpload';
import Link from '../Go';
import Once from '../Once';
import Result from '../Result';
import { createAction, deletePaperAction } from './actions';

export type TemplateSummary = { id: string; name: string; about: string };

type FilterView = 'all' | 'owned' | 'shared' | 'review';
type SortField = 'updated' | 'title';
type SortDir = 'asc' | 'desc';

const STARTER_CARDS = [
  {
    id: 'article',
    title: 'Blank Article',
    tag: 'Ready to compile',
    description: 'A clean single-file LaTeX article with sections, equations, and bibliography.',
    icon: FileText,
    kind: 'template' as const,
  },
  {
    id: 'ieee',
    title: 'IEEE Conference',
    tag: 'Two-column',
    description: 'Two-column IEEEtran conference manuscript with modular section files.',
    icon: BookOpen,
    kind: 'template' as const,
  },
  {
    id: 'ams',
    title: 'AMS Math',
    tag: 'Theorems & proofs',
    description: 'AMS math article class pre-configured with theorem, lemma, and proof blocks.',
    icon: Sigma,
    kind: 'template' as const,
  },
  {
    id: 'import',
    title: 'Import Overleaf / Prism ZIP',
    tag: '.zip · .tar.gz',
    description: 'Upload a ZIP or tar archive from Overleaf, arXiv, Git, or your computer.',
    icon: Upload,
    kind: 'import' as const,
  },
] as const;

function formatRelativeTime(iso: string, now: number | null): string {
  if (now === null) return iso.slice(0, 10);
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso.slice(0, 10);
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return diffMin === 1 ? '1 minute ago' : `${diffMin} minutes ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return diffHours === 1 ? '1 hour ago' : `${diffHours} hours ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return diffDays === 1 ? '1 day ago' : `${diffDays} days ago`;
  return new Date(ts).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function ownerLabel(project: ListedProject, currentEmail: string): { short: string; full: string } {
  if (project.role === 'owner') {
    return { short: 'You', full: project.ownerEmail || currentEmail };
  }
  const email = project.ownerEmail.trim();
  if (!email) return { short: 'Owner', full: 'Owner' };
  const at = email.indexOf('@');
  const local = at > 0 ? email.slice(0, at) : email;
  return { short: local, full: email };
}

function templateLabel(id: string): string {
  if (id === 'article') return 'Blank Article';
  if (id === 'ieee') return 'IEEE Conference';
  if (id === 'ams') return 'AMS Math';
  return 'Empty Paper';
}

export default function PapersClient({
  email,
  initialProjects,
  templates,
  said,
}: {
  email: string;
  initialProjects: ListedProject[];
  templates: TemplateSummary[];
  said: { error?: string; imported?: string; left?: string; deleted?: string };
}) {
  const router = useRouter();
  const [projects, setProjects] = useState<ListedProject[]>(initialProjects);
  useEffect(() => {
    setProjects(initialProjects);
  }, [initialProjects]);

  const [filter, setFilter] = useState<FilterView>('all');
  const [query, setQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('updated');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Hydrated post-SSR to avoid server/client clock hydration mismatch on relative timestamps.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Modals & client feedback.
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<string>('article');
  const [newName, setNewName] = useState('');
  const [importOpen, setImportOpen] = useState(false);

  const [renameTarget, setRenameTarget] = useState<ListedProject | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<ListedProject | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState('');

  const [clientNotice, setClientNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const newNameInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const deleteInputRef = useRef<HTMLInputElement>(null);
  const openingDialogFromMenu = useRef(false);

  const counts = useMemo(() => {
    let owned = 0;
    let shared = 0;
    let review = 0;
    for (const p of projects) {
      if (p.role === 'owner') owned++;
      else shared++;
      if (p.threads + p.proposals > 0) review++;
    }
    return { all: projects.length, owned, shared, review };
  }, [projects]);

  const filterItems: { id: FilterView; label: string; count: number; icon: typeof FolderOpen }[] = [
    { id: 'all', label: 'All Papers', count: counts.all, icon: FolderOpen },
    { id: 'owned', label: 'Your Papers', count: counts.owned, icon: FileText },
    { id: 'shared', label: 'Shared with You', count: counts.shared, icon: Users },
    { id: 'review', label: 'Needs Review', count: counts.review, icon: MessageSquare },
  ];

  const activeFilter = filterItems.find((f) => f.id === filter) ?? filterItems[0];

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = projects.filter((p) => {
      if (filter === 'owned' && p.role !== 'owner') return false;
      if (filter === 'shared' && p.role === 'owner') return false;
      if (filter === 'review' && p.threads + p.proposals === 0) return false;
      if (q) {
        const hay = `${p.name} ${p.ownerEmail} ${p.role}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...filtered].sort((a, b) => {
      if (sortField === 'title') {
        const cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        return sortDir === 'asc' ? cmp : -cmp;
      }
      const ta = Date.parse(a.updatedAt) || 0;
      const tb = Date.parse(b.updatedAt) || 0;
      if (ta !== tb) return sortDir === 'desc' ? tb - ta : ta - tb;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
    return sorted;
  }, [projects, filter, query, sortField, sortDir]);

  const openCreateModal = (templateId: string, fromMenu = false) => {
    if (fromMenu) openingDialogFromMenu.current = true;
    setSelectedTemplate(templateId);
    setNewName('');
    setCreateOpen(true);
  };

  const openImportModal = (fromMenu = false) => {
    if (fromMenu) openingDialogFromMenu.current = true;
    setImportOpen(true);
  };

  const openRenameModal = (project: ListedProject) => {
    openingDialogFromMenu.current = true;
    setRenameTarget(project);
    setRenameValue(project.name);
    setRenameError('');
    setRenameBusy(false);
  };

  const openDeleteModal = (project: ListedProject) => {
    openingDialogFromMenu.current = true;
    setDeleteTarget(project);
    setDeleteConfirm('');
  };

  const handleSortHeader = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'title' ? 'asc' : 'desc');
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!renameTarget || renameBusy) return;
    const next = renameValue.trim();
    if (!next || next.length > 200) {
      setRenameError('A project needs a name of at most 200 characters.');
      return;
    }
    setRenameBusy(true);
    setRenameError('');
    try {
      const res = await fetch(`/projects/${renameTarget.id}/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: next }),
      });
      const data = (await res.json().catch(() => null)) as {
        name?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        setRenameError(data?.error ?? 'Could not rename this paper. Try again.');
        setRenameBusy(false);
        return;
      }
      const finalName = data?.name ?? next;
      const nowIso = new Date().toISOString();
      setProjects((prev) =>
        prev.map((item) =>
          item.id === renameTarget.id ? { ...item, name: finalName, updatedAt: nowIso } : item,
        ),
      );
      setClientNotice({ kind: 'success', text: `Renamed paper to “${finalName}”.` });
      setRenameTarget(null);
      setRenameBusy(false);
      router.refresh();
    } catch {
      setRenameError('Network error while renaming. Check your connection and try again.');
      setRenameBusy(false);
    }
  };

  const selectedTemplateAbout =
    selectedTemplate === ''
      ? 'Start with an empty paper and add files inside the editor.'
      : (templates.find((t) => t.id === selectedTemplate)?.about ??
        'A ready-to-compile LaTeX starter project.');

  const headingText =
    filter === 'shared' ? 'Shared with you' : filter === 'review' ? 'Needs review' : 'Your papers';

  const { error, imported, left, deleted } = said;

  return (
    <div className="papers-shell">
      <aside className="papers-rail" aria-label="Paper navigation">
        <div className="papers-rail-top">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" className="papers-new-btn">
                <Plus aria-hidden="true" />
                <span>New Paper</span>
                <ChevronDown aria-hidden="true" className="papers-new-chevron" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="w-60"
              onCloseAutoFocus={(e) => {
                if (openingDialogFromMenu.current) {
                  e.preventDefault();
                  openingDialogFromMenu.current = false;
                }
              }}
            >
              <DropdownMenuLabel>Create from template</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => openCreateModal('article', true)}>
                <FileText aria-hidden="true" />
                <span>Blank Article</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openCreateModal('ieee', true)}>
                <BookOpen aria-hidden="true" />
                <span>IEEE Conference</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openCreateModal('ams', true)}>
                <Sigma aria-hidden="true" />
                <span>AMS Math</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => openImportModal(true)}>
                <Upload aria-hidden="true" />
                <span>Upload Project (ZIP/tar)</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openCreateModal('', true)}>
                <FilePlus2 aria-hidden="true" />
                <span>Empty Paper</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            type="button"
            variant="outline"
            className="papers-rail-toggle"
            aria-expanded={filtersOpen}
            aria-controls="papers-filters"
            onClick={() => setFiltersOpen((v) => !v)}
          >
            <SlidersHorizontal aria-hidden="true" />
            <span>{activeFilter.label}</span>
            <span className="papers-count">{activeFilter.count}</span>
          </Button>
        </div>

        <nav
          id="papers-filters"
          aria-label="Paper views"
          className={cn('papers-nav', filtersOpen && 'is-open')}
        >
          {filterItems.map((item) => {
            const Glyph = item.icon;
            const active = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                data-active={active ? 'true' : undefined}
                className="papers-nav-item"
                onClick={() => {
                  setFilter(item.id);
                  setFiltersOpen(false);
                }}
              >
                <Glyph className="size-4 shrink-0" aria-hidden="true" />
                <span className="papers-nav-label">{item.label}</span>
                <span className="papers-count">{item.count}</span>
              </button>
            );
          })}
        </nav>
      </aside>

      <section className="papers-main" aria-labelledby="papers-heading">
        <div className="papers-header">
          <h1
            id="papers-heading"
            className="font-heading text-3xl leading-tight font-semibold tracking-tight text-balance"
          >
            {headingText}
          </h1>
          {projects.length > 0 && (
            <p className="papers-subtitle">
              {visible.length === projects.length
                ? `${projects.length} ${projects.length === 1 ? 'paper' : 'papers'}`
                : `${visible.length} of ${projects.length} papers`}
            </p>
          )}
        </div>

        {(error || imported || left || deleted || clientNotice) && (
          <div className="papers-notices">
            {error && <Result alert>{error}</Result>}
            {imported && <Result>Imported {imported} papers from the archive.</Result>}
            {left && <Result>You left {left}.</Result>}
            {deleted && (
              <Result>Deleted “{deleted}”. It is gone for everyone who was on it.</Result>
            )}
            {clientNotice && (
              <Notice kind={clientNotice.kind} live="polite">
                {clientNotice.text}
              </Notice>
            )}
          </div>
        )}

        {projects.length > 0 ? (
          <>
            <div className="papers-controls">
              <div className="papers-search-wrap">
                <Label htmlFor="papers-search" className="sr-only">
                  Search papers
                </Label>
                <Search aria-hidden="true" className="papers-search-icon" />
                <Input
                  id="papers-search"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search papers…"
                  aria-label="Search papers"
                  className="papers-search-input"
                />
                {query && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="papers-search-clear"
                    aria-label="Clear search"
                    onClick={() => setQuery('')}
                  >
                    <X aria-hidden="true" />
                  </Button>
                )}
              </div>

              <div className="papers-sort-wrap">
                <Label htmlFor="papers-sort" className="papers-sort-label">
                  Sort by
                </Label>
                <NativeSelect
                  id="papers-sort"
                  value={sortField}
                  onChange={(e) => {
                    const nextField = e.target.value as SortField;
                    setSortField(nextField);
                    setSortDir(nextField === 'title' ? 'asc' : 'desc');
                  }}
                  wrapperClassName="papers-sort-select"
                >
                  <option value="updated">Last modified</option>
                  <option value="title">Title A–Z</option>
                </NativeSelect>
              </div>
            </div>

            {visible.length > 0 ? (
              <div className="wide papers-table-wrap">
                <table className="papers-table" aria-label="Papers">
                  <thead>
                    <tr>
                      <th
                        scope="col"
                        aria-sort={
                          sortField === 'title'
                            ? sortDir === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                        }
                      >
                        <button
                          type="button"
                          className="papers-th-btn"
                          onClick={() => handleSortHeader('title')}
                        >
                          <span>Title</span>
                          {sortField === 'title' ? (
                            sortDir === 'asc' ? (
                              <ArrowUp className="size-3.5" aria-hidden="true" />
                            ) : (
                              <ArrowDown className="size-3.5" aria-hidden="true" />
                            )
                          ) : (
                            <ArrowUpDown className="size-3.5 opacity-60" aria-hidden="true" />
                          )}
                        </button>
                      </th>
                      <th scope="col">Owner</th>
                      <th
                        scope="col"
                        aria-sort={
                          sortField === 'updated'
                            ? sortDir === 'desc'
                              ? 'descending'
                              : 'ascending'
                            : 'none'
                        }
                      >
                        <button
                          type="button"
                          className="papers-th-btn"
                          onClick={() => handleSortHeader('updated')}
                        >
                          <span>Last Modified</span>
                          {sortField === 'updated' ? (
                            sortDir === 'desc' ? (
                              <ArrowDown className="size-3.5" aria-hidden="true" />
                            ) : (
                              <ArrowUp className="size-3.5" aria-hidden="true" />
                            )
                          ) : (
                            <ArrowUpDown className="size-3.5 opacity-60" aria-hidden="true" />
                          )}
                        </button>
                      </th>
                      <th scope="col" className="papers-actions-col">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((p) => {
                      const editorHref = p.rootFileId
                        ? `/projects/${p.id}/files/${p.rootFileId}`
                        : `/projects/${p.id}/overview`;
                      const overviewHref = `/projects/${p.id}/overview`;
                      const reviewCount = p.threads + p.proposals;
                      const reviewText = reviewWaiting(p);
                      const owner = ownerLabel(p, email);
                      const formattedTime = formatRelativeTime(p.updatedAt, now);
                      const exactTime =
                        now !== null ? new Date(p.updatedAt).toLocaleString() : p.updatedAt;

                      return (
                        <tr key={p.id} data-review={reviewCount > 0 ? 'true' : undefined}>
                          <th scope="row" className="papers-cell-title">
                            <div className="papers-title-row">
                              <Link
                                prefetch={false}
                                href={editorHref}
                                className="papers-title-link"
                              >
                                {p.name}
                              </Link>
                              {reviewCount > 0 && (
                                <Link
                                  prefetch={false}
                                  href={`${editorHref}#review`}
                                  title={reviewText}
                                  aria-label={`${p.name}: ${reviewText}`}
                                  className="papers-review-link"
                                >
                                  <Badge variant="comment">
                                    <MessageSquare aria-hidden="true" />
                                    <span>{reviewCount} open</span>
                                  </Badge>
                                </Link>
                              )}
                            </div>
                            <div className="papers-title-meta">
                              {p.fileCount === 0
                                ? 'Empty paper'
                                : `${p.fileCount} ${p.fileCount === 1 ? 'file' : 'files'}`}
                            </div>
                          </th>
                          <td className="papers-cell-owner">
                            <div className="papers-owner-wrap">
                              <span className="papers-owner-name" title={owner.full}>
                                {owner.short}
                              </span>
                              <Badge
                                variant={p.role === 'owner' ? 'secondary' : 'outline'}
                                className="role"
                              >
                                {p.role}
                              </Badge>
                            </div>
                          </td>
                          <td className="papers-cell-updated">
                            <time dateTime={p.updatedAt} title={exactTime} className="papers-time">
                              {formattedTime}
                            </time>
                          </td>
                          <td className="papers-cell-actions">
                            <div className="papers-row-actions">
                              <a
                                href={`/projects/${p.id}/export`}
                                className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}
                                aria-label={`Download ZIP for ${p.name}`}
                                title="Download ZIP"
                              >
                                <Download aria-hidden="true" />
                              </a>
                              <Link
                                prefetch={false}
                                href={overviewHref}
                                className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}
                                aria-label={`Paper overview for ${p.name}`}
                                title="Paper overview"
                              >
                                <Settings2 aria-hidden="true" />
                              </Link>
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-sm"
                                    aria-label={`More actions for ${p.name}`}
                                    title="More actions"
                                  >
                                    <Ellipsis aria-hidden="true" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent
                                  align="end"
                                  className="w-48"
                                  onCloseAutoFocus={(e) => {
                                    if (openingDialogFromMenu.current) {
                                      e.preventDefault();
                                      openingDialogFromMenu.current = false;
                                    }
                                  }}
                                >
                                  <DropdownMenuItem asChild>
                                    <Link prefetch={false} href={editorHref}>
                                      <FileCode2 aria-hidden="true" />
                                      <span>Open in editor</span>
                                    </Link>
                                  </DropdownMenuItem>
                                  <DropdownMenuItem asChild>
                                    <Link prefetch={false} href={overviewHref}>
                                      <Settings2 aria-hidden="true" />
                                      <span>Paper overview</span>
                                    </Link>
                                  </DropdownMenuItem>
                                  <DropdownMenuItem asChild>
                                    <a href={`/projects/${p.id}/export`}>
                                      <Download aria-hidden="true" />
                                      <span>Download ZIP</span>
                                    </a>
                                  </DropdownMenuItem>
                                  {p.role === 'owner' ? (
                                    <>
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem onSelect={() => openRenameModal(p)}>
                                        <Pencil aria-hidden="true" />
                                        <span>Rename</span>
                                      </DropdownMenuItem>
                                      <DropdownMenuItem
                                        variant="destructive"
                                        onSelect={() => openDeleteModal(p)}
                                      >
                                        <Trash2 aria-hidden="true" />
                                        <span>Delete</span>
                                      </DropdownMenuItem>
                                    </>
                                  ) : (
                                    <>
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem asChild variant="destructive">
                                        <Link prefetch={false} href={`${overviewHref}#people`}>
                                          <Users aria-hidden="true" />
                                          <span>Leave paper</span>
                                        </Link>
                                      </DropdownMenuItem>
                                    </>
                                  )}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="papers-no-matches">
                <p>No papers match your current view or search.</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setFilter('all');
                    setQuery('');
                  }}
                >
                  Clear filters
                </Button>
              </div>
            )}
          </>
        ) : (
          <section aria-labelledby="welcome" className="papers-empty">
            <h2 id="welcome" className="font-heading text-[1.375rem] font-semibold">
              Start your first paper
            </h2>
            <p className="papers-empty-lead">
              Choose a ready-to-compile LaTeX starter template or import an existing project
              archive.
            </p>
            <div className="papers-starter-grid">
              {STARTER_CARDS.map((card) => {
                const Glyph = card.icon;
                return (
                  <button
                    key={card.id}
                    type="button"
                    className="papers-starter-card"
                    onClick={() =>
                      card.kind === 'import' ? openImportModal() : openCreateModal(card.id)
                    }
                  >
                    <div className="papers-starter-head">
                      <span className="papers-starter-icon" aria-hidden="true">
                        <Glyph className="size-4" />
                      </span>
                      <Badge variant="secondary">{card.tag}</Badge>
                    </div>
                    <span className="papers-starter-title">{card.title}</span>
                    <span className="papers-starter-desc">{card.description}</span>
                  </button>
                );
              })}
            </div>
            <p className="papers-invite-hint">
              Invited to someone else’s paper? Open the link in their email to join.
            </p>
          </section>
        )}
      </section>

      {/* Create Paper Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            newNameInputRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>New paper — {templateLabel(selectedTemplate)}</DialogTitle>
            <DialogDescription>{selectedTemplateAbout}</DialogDescription>
          </DialogHeader>
          <form action={createAction} className="grid gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="new-paper-name">Name of a new paper</Label>
              <Input
                ref={newNameInputRef}
                id="new-paper-name"
                name="name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Latency in shared editors"
                required
                maxLength={200}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="new-paper-template">Template</Label>
              <NativeSelect
                id="new-paper-template"
                name="template"
                value={selectedTemplate}
                onChange={(e) => setSelectedTemplate(e.target.value)}
                wrapperClassName="w-full"
              >
                <option value="article">Blank Article</option>
                <option value="ieee">IEEE Conference</option>
                <option value="ams">AMS Math</option>
                <option value="">Empty Paper</option>
              </NativeSelect>
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Cancel
                </Button>
              </DialogClose>
              <Once>Create paper</Once>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Import ZIP/tar Dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Import project</DialogTitle>
            <DialogDescription>
              Upload a ZIP, .tar.gz, .tgz, or .tar archive of a LaTeX project from Overleaf, arXiv,
              Git, or your computer.
            </DialogDescription>
          </DialogHeader>
          <DirectUpload action="/api/projects/import" kind="zip" field="zip" className="grid gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="import-zip">Archive file (.zip, .tar.gz, .tgz, .tar)</Label>
              <Input
                id="import-zip"
                type="file"
                name="zip"
                accept=".zip,.tar.gz,.tgz,.tar,application/zip,application/gzip,application/x-gzip,application/x-tar"
                required
              />
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Cancel
                </Button>
              </DialogClose>
              <Once>Import ZIP or tar</Once>
            </DialogFooter>
          </DirectUpload>
        </DialogContent>
      </Dialog>

      {/* Rename Paper Dialog */}
      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
      >
        <DialogContent
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            renameInputRef.current?.focus();
            renameInputRef.current?.select();
          }}
        >
          <DialogHeader>
            <DialogTitle>Rename paper</DialogTitle>
            <DialogDescription>
              Give this paper a new title. Collaborators and exports will see the updated name.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRenameSubmit} className="grid gap-4">
            {renameError && (
              <p role="alert" className="papers-dialog-alert">
                {renameError}
              </p>
            )}
            <div className="grid gap-1.5">
              <Label htmlFor="rename-paper-input">New name</Label>
              <Input
                ref={renameInputRef}
                id="rename-paper-input"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                required
                maxLength={200}
              />
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline" disabled={renameBusy}>
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" disabled={renameBusy}>
                {renameBusy ? 'Saving…' : 'Save name'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Paper Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <DialogContent
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            deleteInputRef.current?.focus();
          }}
        >
          {deleteTarget && (
            <>
              <DialogHeader>
                <DialogTitle>Delete “{deleteTarget.name}”</DialogTitle>
                <DialogDescription>
                  Deleting this paper removes all files, revisions, comments, and proposals for
                  everyone on it. This cannot be undone.
                </DialogDescription>
              </DialogHeader>
              <form action={deletePaperAction.bind(null, deleteTarget.id)} className="grid gap-4">
                <div className="grid gap-1.5">
                  <Label htmlFor="delete-confirm-name" className="papers-delete-label">
                    <span>
                      Type <strong>{deleteTarget.name}</strong> to confirm
                    </span>
                  </Label>
                  <Input
                    ref={deleteInputRef}
                    id="delete-confirm-name"
                    name="name"
                    autoComplete="off"
                    value={deleteConfirm}
                    onChange={(e) => setDeleteConfirm(e.target.value)}
                    required
                    maxLength={200}
                  />
                </div>
                <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  Want to keep a backup first?{' '}
                  <a
                    href={`/projects/${deleteTarget.id}/export?review`}
                    className="underline underline-offset-4"
                  >
                    Download ZIP with review data
                  </a>{' '}
                  or{' '}
                  <Link
                    prefetch={false}
                    href={`/projects/${deleteTarget.id}/delete`}
                    className="underline underline-offset-4"
                  >
                    inspect paper holdings
                  </Link>
                  .
                </p>
                <DialogFooter>
                  <DialogClose asChild>
                    <Button type="button" variant="outline">
                      Cancel
                    </Button>
                  </DialogClose>
                  <Once
                    variant="destructive"
                    className="h-auto py-1.5 text-center whitespace-normal"
                    disabled={deleteConfirm !== deleteTarget.name}
                  >
                    Delete this paper for everyone
                  </Once>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

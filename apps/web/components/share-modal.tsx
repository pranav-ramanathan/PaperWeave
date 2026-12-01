'use client';

import type { Role } from '@paperweave/server';
import { MailPlus, UserMinus, Users } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useId, useState, useTransition } from 'react';
import Link from '../app/Go';
import {
  cancelInvitationAction,
  inviteAction,
  removeAction,
  roleAction,
} from '../app/projects/actions';
import { INVITABLE } from '../app/projects/[id]/sections/roles';
import { Badge } from './ui/badge';
import { Button, buttonVariants } from './ui/button';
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
import { Input } from './ui/input';
import { Label } from './ui/label';
import { NativeSelect } from './ui/native-select';

export type ShareMember = {
  userId: string;
  email: string;
  name?: string | null;
  role: Role;
};

export type ShareInvitation = {
  id: string;
  email: string;
  role: Role;
  createdAt?: string;
  expiresAt: string;
};

export type ShareModalProps = {
  projectId: string;
  projectName?: string;
  currentUserId?: string;
  members: ShareMember[];
  invitations?: ShareInvitation[];
  isOwner: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Optional trigger element; pass `null` to omit a trigger button. */
  trigger?: ReactNode | null;
  onInvite?: (email: string, role: string) => Promise<string | void>;
  onChangeRole?: (memberId: string, role: string) => Promise<string | void>;
  onRemoveMember?: (memberId: string) => Promise<string | void>;
  onCancelInvitation?: (invitationId: string, email: string) => Promise<string | void>;
};

export function initials(email: string, name?: string | null): string {
  const source = (name ?? '').trim() || (email.split('@')[0] ?? email).trim();
  if (!source) return '?';
  const parts = source.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function shortName(email: string, name?: string | null): string {
  const trimmed = (name ?? '').trim();
  if (trimmed) return trimmed;
  const local = email.split('@')[0]?.trim();
  return local || email;
}

function roleBadgeVariant(role: Role): 'default' | 'secondary' | 'comment' | 'outline' {
  switch (role) {
    case 'owner':
      return 'default';
    case 'editor':
      return 'secondary';
    case 'reviewer':
      return 'comment';
    case 'viewer':
      return 'outline';
  }
}

/**
 * Overleaf-style Share modal (`Dialog` mounted in `OverlayRoot`):
 * shows collaborators with initials avatars and role badges, plus inline invite, role change,
 * member removal, and pending invitation cancellation for owners.
 */
export function ShareModal({
  projectId,
  projectName,
  currentUserId,
  members,
  invitations = [],
  isOwner,
  open,
  onOpenChange,
  trigger,
  onInvite,
  onChangeRole,
  onRemoveMember,
  onCancelInvitation,
}: ShareModalProps) {
  const router = useRouter();
  const pathname = usePathname();
  const emailInputId = useId();
  const roleSelectId = useId();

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
    const onOpenShare = () => setOpen(true);
    window.addEventListener('paperweave:open-share', onOpenShare);
    return () => window.removeEventListener('paperweave:open-share', onOpenShare);
  }, [setOpen]);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<string>('editor');
  const [roleDrafts, setRoleDrafts] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    if (!isOpen) return;
    setFeedback(null);
    setRoleDrafts(Object.fromEntries(members.map((m) => [m.userId, m.role])));
  }, [isOpen, members]);

  const handleInviteSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const email = inviteEmail.trim();
    if (!email) return;
    setFeedback(null);

    startTransition(async () => {
      try {
        if (onInvite) {
          const err = await onInvite(email, inviteRole);
          if (err) {
            setFeedback({ kind: 'error', text: err });
            return;
          }
          setInviteEmail('');
          setFeedback({ kind: 'ok', text: `Invitation sent to ${email}.` });
          router.refresh();
          return;
        }
        const formData = new FormData();
        formData.set('email', email);
        formData.set('role', inviteRole);
        if (pathname) formData.set('returnTo', pathname);
        await inviteAction(projectId, formData);
        setInviteEmail('');
        setFeedback({ kind: 'ok', text: `Invitation sent to ${email}.` });
        router.refresh();
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not send invitation.';
        setFeedback({ kind: 'error', text: message });
      }
    });
  };

  const handleRoleUpdate = (memberId: string, nextRole: string) => {
    setFeedback(null);
    startTransition(async () => {
      try {
        if (onChangeRole) {
          const err = await onChangeRole(memberId, nextRole);
          if (err) {
            setFeedback({ kind: 'error', text: err });
            return;
          }
          setFeedback({ kind: 'ok', text: 'Role updated.' });
          router.refresh();
          return;
        }
        const formData = new FormData();
        formData.set('role', nextRole);
        if (pathname) formData.set('returnTo', pathname);
        await roleAction(projectId, memberId, formData);
        setFeedback({ kind: 'ok', text: 'Role updated.' });
        router.refresh();
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not update role.';
        setFeedback({ kind: 'error', text: message });
      }
    });
  };

  const handleRemove = (memberId: string, email: string) => {
    setFeedback(null);
    startTransition(async () => {
      try {
        if (onRemoveMember) {
          const err = await onRemoveMember(memberId);
          if (err) {
            setFeedback({ kind: 'error', text: err });
            return;
          }
          setFeedback({
            kind: 'ok',
            text: memberId === currentUserId ? 'You left this paper.' : `Removed ${email}.`,
          });
          router.refresh();
          return;
        }
        await removeAction(projectId, memberId, pathname);
        router.refresh();
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not remove collaborator.';
        setFeedback({ kind: 'error', text: message });
      }
    });
  };

  const handleCancelInvitation = (invitationId: string, email: string) => {
    setFeedback(null);
    startTransition(async () => {
      try {
        if (onCancelInvitation) {
          const err = await onCancelInvitation(invitationId, email);
          if (err) {
            setFeedback({ kind: 'error', text: err });
            return;
          }
          setFeedback({ kind: 'ok', text: `Invitation to ${email} cancelled.` });
          router.refresh();
          return;
        }
        await cancelInvitationAction(projectId, invitationId, email, pathname);
        setFeedback({ kind: 'ok', text: `Invitation to ${email} cancelled.` });
        router.refresh();
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not cancel invitation.';
        setFeedback({ kind: 'error', text: message });
      }
    });
  };

  const defaultTrigger =
    open === undefined && trigger === undefined ? (
      <Button type="button" variant="outline" size="sm">
        <Users aria-hidden="true" />
        <span>Share</span>
      </Button>
    ) : null;

  const renderedTrigger = trigger === null ? null : (trigger ?? defaultTrigger);

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      {renderedTrigger && <DialogTrigger asChild>{renderedTrigger}</DialogTrigger>}
      <DialogContent className="sm:max-w-[36rem]">
        <DialogHeader>
          <DialogTitle>Share {projectName ? `“${projectName}”` : 'paper'}</DialogTitle>
          <DialogDescription>
            Collaborators on this paper and their editing permissions.
          </DialogDescription>
        </DialogHeader>

        {feedback && (
          <p
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={
              feedback.kind === 'error'
                ? 'rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive'
                : 'rounded-md border border-ok-line/40 bg-ok-wash px-3 py-2 text-sm text-ok'
            }
          >
            {feedback.text}
          </p>
        )}

        {isOwner && (
          <form
            onSubmit={handleInviteSubmit}
            className="grid gap-2 rounded-lg border bg-muted/30 p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end"
          >
            <div className="grid gap-1">
              <Label htmlFor={emailInputId}>Invite by email</Label>
              <Input
                id={emailInputId}
                type="email"
                name="email"
                required
                maxLength={254}
                placeholder="collaborator@university.edu"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                disabled={isPending}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor={roleSelectId}>Role</Label>
              <NativeSelect
                id={roleSelectId}
                name="role"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value)}
                disabled={isPending}
                wrapperClassName="w-full sm:w-auto"
              >
                {INVITABLE.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <Button type="submit" disabled={isPending} className="w-full sm:w-auto">
              <MailPlus aria-hidden="true" />
              <span>{isPending ? 'Sending…' : 'Invite'}</span>
            </Button>
          </form>
        )}

        <section aria-label="Collaborators" className="grid gap-2">
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Collaborators ({members.length})
          </h3>
          <ul className="grid max-h-64 gap-1.5 overflow-y-auto pr-0.5">
            {members.map((m) => {
              const display = shortName(m.email, m.name);
              const draftRole = roleDrafts[m.userId] ?? m.role;
              const isSelf = currentUserId !== undefined && m.userId === currentUserId;
              return (
                <li
                  key={m.userId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-2.5 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="flex size-8 shrink-0 items-center justify-center rounded-full border bg-secondary text-xs font-semibold text-secondary-foreground"
                    >
                      {initials(m.email, m.name)}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="min-w-0 text-sm font-medium whitespace-normal [overflow-wrap:anywhere] text-foreground"
                          title={m.email}
                        >
                          {display}
                        </span>
                        {isSelf && <span className="text-xs text-muted-foreground">(you)</span>}
                        <Badge variant={roleBadgeVariant(m.role)}>{m.role}</Badge>
                      </div>
                    </div>
                  </div>

                  {m.role !== 'owner' && (isOwner || isSelf) && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isOwner && (
                        <form
                          className="flex items-center gap-1"
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleRoleUpdate(m.userId, draftRole);
                          }}
                        >
                          <NativeSelect
                            size="sm"
                            aria-label={`Role for ${m.email}`}
                            value={draftRole}
                            onChange={(e) =>
                              setRoleDrafts((prev) => ({
                                ...prev,
                                [m.userId]: e.target.value,
                              }))
                            }
                            disabled={isPending}
                          >
                            {INVITABLE.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </NativeSelect>
                          <Button
                            type="submit"
                            size="sm"
                            variant="outline"
                            disabled={isPending || draftRole === m.role}
                          >
                            Change
                          </Button>
                        </form>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        disabled={isPending}
                        aria-label={isSelf ? 'Leave this paper' : `Remove ${m.email}`}
                        onClick={() => handleRemove(m.userId, m.email)}
                      >
                        <UserMinus aria-hidden="true" />
                        <span>{isSelf ? 'Leave' : 'Remove'}</span>
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        {invitations.length > 0 && (
          <section aria-label="Pending invitations" className="grid gap-2">
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Pending invitations ({invitations.length})
            </h3>
            <ul className="grid max-h-44 gap-1.5 overflow-y-auto pr-0.5">
              {invitations.map((inv) => (
                <li
                  key={inv.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed bg-card px-2.5 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="flex size-8 shrink-0 items-center justify-center rounded-full border bg-muted text-xs font-semibold text-muted-foreground"
                    >
                      {initials(inv.email)}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="min-w-0 text-sm font-medium whitespace-normal [overflow-wrap:anywhere] text-foreground"
                          title={inv.email}
                        >
                          {shortName(inv.email)}
                        </span>
                        <Badge variant={roleBadgeVariant(inv.role)}>{inv.role}</Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Pending · expires {inv.expiresAt.slice(0, 10)}
                      </p>
                    </div>
                  </div>
                  {isOwner && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={isPending}
                      aria-label={`Cancel invitation to ${inv.email}`}
                      onClick={() => handleCancelInvitation(inv.id, inv.email)}
                    >
                      Cancel
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <DialogFooter className="sm:items-center sm:justify-between">
          {isOwner && members.length > 1 ? (
            <Link
              prefetch={false}
              href={`/projects/${encodeURIComponent(projectId)}/owner`}
              className={buttonVariants({ variant: 'ghost', size: 'sm' })}
            >
              Transfer ownership…
            </Link>
          ) : (
            <span />
          )}
          <DialogClose asChild>
            <Button type="button" variant="outline">
              Done
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default ShareModal;

'use client';

import type { Role } from '@paperweave/server';
import { Users } from 'lucide-react';
import { unstable_rethrow, useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useId, useState, useTransition } from 'react';
import Link from '../app/Go';
import {
  shareCancelAction,
  shareInviteAction,
  shareRemoveAction,
  shareRoleAction,
} from '../app/projects/actions';
import { INVITABLE } from '../app/projects/[id]/sections/roles';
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
import { Input } from './ui/input';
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

/** How a person is named in the list: their name if they gave one, else their address. */
function personName(email: string, name?: string | null): string {
  return (name ?? '').trim() || email;
}

// A line of the list: the name, leaders, then the role and what can be done about it.
const ROW = 'flex flex-wrap items-baseline gap-x-3 gap-y-0.5';
const NAME =
  'min-w-0 font-roman text-[1.1875rem] leading-snug [overflow-wrap:anywhere] text-foreground';
// The words of the sentence the invitation is written as.
const SAID = 'font-roman text-[1.1875rem] leading-8';

/**
 * The Share dialog (`Dialog` mounted in `OverlayRoot`), a small sheet: who is on the paper as a
 * short list with leaders from the name to the role, then the invitation written as a sentence
 * with blanks. Owners change roles, remove people and cancel pending invitations in the list.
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

  // What the dialog said is cleared when it opens, not when the list it shows is refreshed after
  // the very change it reports.
  useEffect(() => {
    if (isOpen) setFeedback(null);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setRoleDrafts(Object.fromEntries(members.map((m) => [m.userId, m.role])));
  }, [isOpen, members]);

  // The dialog's own actions unless it is given others: each answers with what was refused, if
  // anything. A navigation (to sign in, or away from a paper just left) is let through.
  const invite =
    onInvite ?? ((email: string, role: string) => shareInviteAction(projectId, email, role));
  const changeRole =
    onChangeRole ??
    ((memberId: string, role: string) => shareRoleAction(projectId, memberId, role));
  const removeMember =
    onRemoveMember ?? ((memberId: string) => shareRemoveAction(projectId, memberId));
  const cancelInvitation =
    onCancelInvitation ?? ((invitationId: string) => shareCancelAction(projectId, invitationId));

  const run = (
    work: () => Promise<string | void>,
    done: string,
    failed: string,
    after?: () => void,
  ) => {
    setFeedback(null);
    startTransition(async () => {
      try {
        const err = await work();
        if (err) {
          setFeedback({ kind: 'error', text: err });
          return;
        }
        after?.();
        setFeedback({ kind: 'ok', text: done });
        router.refresh();
      } catch (err) {
        unstable_rethrow(err);
        setFeedback({ kind: 'error', text: err instanceof Error ? err.message : failed });
      }
    });
  };

  const handleInviteSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const email = inviteEmail.trim();
    if (!email) return;
    run(
      () => invite(email, inviteRole),
      `Invitation sent to ${email}.`,
      'Could not send invitation. Check the email address and try again.',
      () => setInviteEmail(''),
    );
  };

  const handleRoleUpdate = (memberId: string, nextRole: string) =>
    run(() => changeRole(memberId, nextRole), 'Role updated.', 'Could not update role. Try again.');

  const handleRemove = (memberId: string, email: string) =>
    run(
      () => removeMember(memberId),
      memberId === currentUserId ? 'You left this paper.' : `Removed ${email}.`,
      'Could not remove collaborator. Try again.',
    );

  const handleCancelInvitation = (invitationId: string, email: string) =>
    run(
      () => cancelInvitation(invitationId, email),
      `Invitation to ${email} cancelled.`,
      'Could not cancel invitation. Try again.',
    );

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
      <DialogContent className="gap-6 sm:max-w-[36rem]">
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
                ? 'border-l-2 border-destructive pl-3 text-sm text-destructive'
                : 'text-sm text-foreground'
            }
          >
            {feedback.text}
          </p>
        )}

        <section aria-label="Collaborators" className="grid gap-2">
          <h3 className="caps text-muted-foreground">
            Collaborators <span className="figures">({members.length})</span>
          </h3>
          <ul className="grid max-h-64 gap-x-2 gap-y-2.5 overflow-y-auto pr-0.5">
            {members.map((m) => {
              const draftRole = roleDrafts[m.userId] ?? m.role;
              const isSelf = currentUserId !== undefined && m.userId === currentUserId;
              const managed = m.role !== 'owner' && isOwner;
              return (
                <li key={m.userId} className={ROW}>
                  <span className={NAME} title={m.email}>
                    {personName(m.email, m.name)}
                    {isSelf && <span className="sheet-note font-sans"> (you)</span>}
                  </span>
                  <span className="leaders max-sm:hidden" aria-hidden="true" />
                  {managed ? (
                    <form
                      className="flex items-baseline gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleRoleUpdate(m.userId, draftRole);
                      }}
                    >
                      <NativeSelect
                        size="sm"
                        aria-label={`Role for ${m.email}`}
                        className="pr-7!"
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
                        variant="link"
                        className="px-0"
                        disabled={isPending || draftRole === m.role}
                      >
                        Change
                      </Button>
                    </form>
                  ) : (
                    <span className="caps">{m.role}</span>
                  )}
                  {m.role !== 'owner' && (isOwner || isSelf) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      className="px-0 underline decoration-destructive/45 underline-offset-4 hover:bg-transparent hover:decoration-destructive"
                      disabled={isPending}
                      aria-label={isSelf ? 'Leave this paper' : `Remove ${m.email}`}
                      onClick={() => handleRemove(m.userId, m.email)}
                    >
                      {isSelf ? 'Leave' : 'Remove'}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        {invitations.length > 0 && (
          <section aria-label="Pending invitations" className="grid gap-2">
            <h3 className="caps text-muted-foreground">
              Pending invitations <span className="figures">({invitations.length})</span>
            </h3>
            <ul className="grid max-h-44 gap-y-2.5 overflow-y-auto pr-0.5">
              {invitations.map((inv) => (
                <li key={inv.id} className={ROW}>
                  <span className={`${NAME} text-muted-foreground`} title={inv.email}>
                    {inv.email}
                  </span>
                  <span className="leaders max-sm:hidden" aria-hidden="true" />
                  <span>
                    <span className="caps">{inv.role}</span>
                    <span className="sheet-note figures">, until {inv.expiresAt.slice(0, 10)}</span>
                  </span>
                  {isOwner && (
                    <Button
                      type="button"
                      size="sm"
                      variant="link"
                      className="px-0"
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

        {isOwner && (
          <form
            onSubmit={handleInviteSubmit}
            className="flex flex-wrap items-baseline gap-x-2.5 gap-y-3 border-t border-border pt-5"
          >
            <span className={SAID}>Ask</span>
            <Input
              id={emailInputId}
              type="email"
              name="email"
              required
              maxLength={254}
              aria-label="Invite by email"
              placeholder="collaborator@university.edu"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              disabled={isPending}
              className="min-w-[11rem] flex-1"
            />
            <span className={SAID}>to join as</span>
            <NativeSelect
              id={roleSelectId}
              name="role"
              aria-label="Role"
              className="pr-7!"
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value)}
              disabled={isPending}
            >
              {INVITABLE.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </NativeSelect>
            <Button type="submit" disabled={isPending} className="max-sm:w-full">
              {isPending ? 'Sending…' : 'Invite'}
            </Button>
          </form>
        )}

        <DialogFooter className="sm:justify-between">
          {isOwner && members.length > 1 ? (
            <Link
              prefetch={false}
              href={`/projects/${encodeURIComponent(projectId)}/owner`}
              className="sheet-link text-sm max-sm:py-2"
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

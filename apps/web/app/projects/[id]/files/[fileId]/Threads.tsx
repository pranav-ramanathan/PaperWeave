'use client';

import type { Thread } from '@paperweave/server';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { whenMarked } from '../../../../../lib/builds';
import {
  CardKindMark,
  cardActions,
  cardButton,
  cardClass,
  cardForm,
  Person,
  quoteClass,
  scrollIntoViewWhenDrawn,
  shortName,
  useReviewCount,
  useReviewFocus,
  useReviewRequest,
  useReviewShown,
} from '../../../../../components/review-card';

export type Member = { userId: string; email: string };
/** A stretch of the file as the editor holds it: its two ends, and the words between them. */
export type Stretch = { from: string; to: string; words: string };
/** A selection that has no exact stretch of the file (on the page, over a formula), and why. */
export type Refused = { refused: string };

/**
 * Why the selection cannot be commented on or changed from here, with a way to do it in Source
 * (G1-F30). Nothing is anchored anywhere else.
 */
export function RefusedNote(props: { refused: string; toSource?: () => void; onGo(): void }) {
  return (
    <p className="note" role="status">
      {props.refused}{' '}
      {props.toSource && (
        <button
          type="button"
          className={cardButton()}
          onClick={() => {
            props.onGo();
            props.toSource?.();
          }}
        >
          Edit in Source
        </button>
      )}
    </p>
  );
}

const day = (iso: string) => iso.slice(0, 10);
const short = (text: string, n = 120) => (text.length > n ? `${text.slice(0, n)}…` : text);

/** Something to say, and who to say it to. */
function Say(props: {
  label: string;
  button: string;
  members: Member[];
  /** Words to start from, when a comment is being changed. */
  initial?: string;
  send(body: string, mentions: string[]): Promise<string | null>;
  onCancel?(): void;
  /** Told whether something is written here and not yet sent. */
  onDraft?(written: boolean): void;
  /** Take the keyboard when the form appears (a form the person has just asked for). */
  autoFocus?: boolean;
  /**
   * Told when what was written has been sent, and whether the keyboard was in the form when it
   * was sent (asked before sending: by the time it is sent, the list of people may have gone with
   * the checkbox the keyboard was on).
   */
  onSent?(held: boolean): void;
}) {
  const [body, setBody] = useState(props.initial ?? '');
  const [to, setTo] = useState<string[]>([]);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);
  // The people who can be mentioned are listed once someone starts on the form, not before.
  // Every open thread has a form for replying, so listing them at once drew a box for each
  // person under each thread: 2,900 of them for thirty people and a hundred threads.
  const [begun, setBegun] = useState(false);
  return (
    <form
      className={cardForm}
      onFocus={() => setBegun(true)}
      onSubmit={async (e) => {
        e.preventDefault();
        if (sending.current) return;
        const form = e.currentTarget;
        const held = form.contains(document.activeElement);
        sending.current = true;
        setBusy(true);
        const wrong = await props.send(body, to).finally(() => {
          sending.current = false;
        });
        setBusy(false);
        setProblem(wrong ?? '');
        if (wrong) return;
        setBody(props.initial ?? '');
        setTo([]);
        // The list of people goes with the form being reset: if the keyboard was in it, it
        // goes to the text box first. (Focusing it asks for the list; closing it comes last.)
        if (document.activeElement?.closest('fieldset')) box.current?.focus();
        setBegun(false);
        props.onDraft?.(false);
        props.onSent?.(
          held &&
            (form.contains(document.activeElement) || document.activeElement === document.body),
        );
      }}
    >
      <label>
        {props.label}
        <textarea
          ref={box}
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            props.onDraft?.(e.target.value !== '');
          }}
          rows={2}
          maxLength={5000}
          required
          autoFocus={props.autoFocus ?? props.initial !== undefined}
        />
      </label>
      {begun && props.members.length > 0 && (
        <fieldset>
          <legend>Mention</legend>
          {props.members.map((m) => (
            <label key={m.userId} title={m.email}>
              <input
                type="checkbox"
                checked={to.includes(m.userId)}
                onChange={(e) =>
                  setTo(e.target.checked ? [...to, m.userId] : to.filter((x) => x !== m.userId))
                }
              />{' '}
              {shortName(m.email)}
            </label>
          ))}
        </fieldset>
      )}
      {problem && <p role="alert">{problem}</p>}
      <span className={cardActions}>
        <button type="submit" className={cardButton('primary')} aria-disabled={busy || undefined}>
          {props.button}
        </button>
        {props.onCancel && (
          <button type="button" className={cardButton()} onClick={props.onCancel}>
            Cancel
          </button>
        )}
      </span>
    </form>
  );
}

/**
 * The comments on a file: threads about stretches of its text. Read again every few seconds, so
 * that what others write appears without asking.
 */
export default function Threads(props: {
  projectId: string;
  fileId: string;
  canComment: boolean;
  /** The other people on the paper, who can be mentioned. */
  members: Member[];
  /** The stretch selected in the editor now, or null if nothing is; refused, why it cannot be. */
  selection(): Stretch | Refused | null;
  /** Show Source, for a selection refused here (G1-F30). */
  toSource?: () => void;
  /** Select a stretch in the editor. False if it is no longer there. */
  show(from: string, to: string): Promise<boolean>;
  /** Where a stretch stands in the editor's text now, or null if nothing is there. */
  standing(from: string, to: string): Stretch | null;
  /** Told the threads each time they are read, so that the editor can mark them in the text. */
  onThreads(threads: Thread[]): void;
}) {
  const { projectId, fileId, canComment, members } = props;
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [starting, setStarting] = useState<Stretch | null>(null);
  const [note, setNote] = useState('');
  /** Why the selection a comment was asked for cannot have one (G1-F30). */
  const [refused, setRefused] = useState<string | null>(null);
  /** Open the form on a selection, or say why not. */
  const begin = (picked: Stretch | Refused | null) => {
    const no = picked && 'refused' in picked ? picked.refused : null;
    setRefused(no);
    setStarting(no ? null : (picked as Stretch | null));
    setNote(picked ? '' : 'Select the text the comment is about first.');
  };
  /** The threads this person has a reply written to and not yet sent. */
  const [drafts, setDrafts] = useState<string[]>([]);
  /** The threads whose reply form is open: closed behind a Reply button until asked for. */
  const [replying, setReplying] = useState<string[]>([]);
  const visible = useReviewShown('comments');
  const focused = useReviewFocus();
  /** The thread the address names (?thread=), as an email's link does. */
  const [named, setNamed] = useState<string | null>(null);
  const [resolvedOpen, setResolvedOpen] = useState(false);
  /** The comment this person is changing, and the one they were asked whether to delete. */
  const [editing, setEditing] = useState<{ thread: string; comment: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const found = useRef(false);
  /** The heading and the button that starts a thread: where the keyboard goes when what it was on is gone. */
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasStarting = useRef(false);
  const [moved, setMoved] = useState(0);
  const section = useRef<HTMLElement>(null);
  const was = useRef<{ editing: string | null; removing: string | null }>({
    editing: null,
    removing: null,
  });
  // Change and Delete are replaced by what they open. The keyboard goes to the question, and
  // back to the button when the form or the question closes (or to the heading, if the comment is gone).
  // Each of these focus moves is a layout effect: it runs in the commit that took away what had
  // the keyboard, so no key press (or screen reader) ever finds the keyboard on the page's body.
  // As a passive effect it ran a task or more later, and a key pressed in between was lost.
  useLayoutEffect(() => {
    const before = was.current;
    was.current = { editing: editing?.comment ?? null, removing };
    const go = (selector: string) =>
      (section.current?.querySelector<HTMLElement>(selector) ?? heading.current)?.focus();
    if (removing && !before.removing) go(`[data-ask="${removing}"]`);
    else if (!removing && before.removing && document.activeElement === document.body)
      go(`[data-delete="${before.removing}"]`);
    if (!editing && before.editing && document.activeElement === document.body)
      go(`[data-change="${before.editing}"]`);
  }, [editing, removing]);
  // A thread that was decided has moved to the other list, and the button the keyboard was on with it.
  useLayoutEffect(() => {
    if (moved && document.activeElement === document.body) heading.current?.focus();
  }, [moved]);
  // The form for a new thread takes the button's place, and the button comes back when it closes.
  useLayoutEffect(() => {
    if (wasStarting.current && !starting) opener.current?.focus();
    wasStarting.current = !!starting;
  }, [starting]);
  useEffect(() => {
    setNamed(new URLSearchParams(location.search).get('thread'));
  }, []);
  const url = `/projects/${projectId}/threads`;
  const told = useRef(props.onThreads);
  told.current = props.onThreads;

  const standingNow = useRef(props.standing);
  standingNow.current = props.standing;
  // This person's own sends: how many are under way, and how many have ended. A read that one
  // of them overlaps is not drawn: it says it has no answer, and is made again at the next poll.
  // The send reads the threads itself once the server has answered, and what it changed is drawn
  // then, in the commit that puts its form away and gives the keyboard back. Another read's
  // answer (the first one's, or a poll's) could come before that with the new thread in it, and
  // the thread was drawn under a form that still had the keyboard; or after it without the
  // thread, which took it away again.
  const sends = useRef({ underWay: 0, ended: 0 });
  const read = useCallback(
    async (own = false) => {
      const { ended } = sends.current;
      const get = async () => {
        const res = await fetch(`${url}?file=${fileId}`).catch(() => null);
        return res?.ok ? ((await res.json()) as Thread[]) : null;
      };
      let found = await get();
      if (!found) return false;
      // After an undo, the words of a detached thread are written again as new characters. This
      // tab knows where they stand, and tells the server, which checks them. A refusal (not saved
      // yet, or not the same words) is silent: it is tried again at the next read.
      if (canComment) {
        const tried = await Promise.all(
          found
            .filter((t) => t.state === 'detached')
            .flatMap((t) => {
              const now = standingNow.current(t.from, t.to);
              return now ? [{ id: t.id, from: now.from, to: now.to }] : [];
            })
            .map(({ id, from, to }) =>
              fetch(`${url}/${id}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ attach: true, from, to }),
              })
                .then((r) => r.ok)
                .catch(() => false),
            ),
        );
        if (tried.some(Boolean)) found = (await get()) ?? found;
      }
      if (!own && (sends.current.underWay > 0 || sends.current.ended !== ended)) return false;
      setThreads(found);
      told.current(found);
      return true;
    },
    [url, fileId, canComment],
  );
  // Read when first shown, and then only when the build pane's poll says the paper's text or its
  // comments and proposals are not what they were, or after this person's own doing. A tab
  // that shows nothing new asks for nothing.
  useEffect(() => whenMarked(read), [read]);

  /** Post, read the threads again, and return what went wrong, if anything did. */
  const post = async (to: string, body: object, said = '') => {
    sends.current.underWay++;
    try {
      const res = await fetch(to, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }).catch(() => null);
      const answer = (await res?.json().catch(() => null)) as {
        error?: string;
        note?: string;
      } | null;
      if (!res?.ok)
        return answer?.error ?? 'That could not be sent. Check the connection and try again.';
      // What the server has to say about a comment that was saved (the limit on emails).
      setNote(answer?.note || said);
      await read(true);
      return null;
    } finally {
      sends.current.underWay--;
      sends.current.ended++;
    }
  };

  // Once the threads are read: the one the address names is opened (if resolved), scrolled
  // into view and marked, or the person is told it is gone. Done once. The scroll waits until the
  // card is drawn: the drawer may be closed when the list arrives (a click on Review while the
  // page comes to life closes the drawer the page had just put back), and a card scrolled to
  // while it has no box stays where it is.
  const stopScrolling = useRef(() => {});
  useEffect(() => () => stopScrolling.current(), []);
  useEffect(() => {
    if (!named || !threads || found.current) return;
    const t = threads.find((x) => x.id === named);
    if (!t) {
      found.current = true;
      setNote('The comment this link was about is no longer here.');
    } else if (t.status === 'resolved' && !resolvedOpen) setResolvedOpen(true);
    else {
      found.current = true;
      const card = document.getElementById(`thread-${named}`);
      if (card) stopScrolling.current = scrollIntoViewWhenDrawn(card, { block: 'center' });
    }
  }, [named, threads, resolvedOpen]);

  // A comment deleted while this person was changing it: the form goes, and they are told.
  useEffect(() => {
    if (!editing || !threads) return;
    if (!threads.some((t) => t.comments.some((c) => c.id === editing.comment))) {
      setEditing(null);
      setNote('The comment you were changing has been deleted.');
    }
  }, [editing, threads]);

  // A thread someone else resolves while this person is part-way through a reply to it stays
  // where it is until the reply is sent or rubbed out. Moved among the resolved ones, its
  // form would go, and what was written in it would go too, without a word.
  /** A thread whose Reply button gets the keyboard back once its form has gone. */
  const giveBack = useRef<string | null>(null);
  /** Put a reply form away, and give the keyboard back to its Reply button when it held it. */
  const closeReply = (id: string, held?: boolean) => {
    const inForm = held ?? !!document.activeElement?.closest(`#thread-${CSS.escape(id)} form`);
    setReplying((now) => now.filter((x) => x !== id));
    setDrafts((now) => now.filter((x) => x !== id));
    // Given back once the form has gone and the Reply button is drawn again (an effect below).
    if (inForm) giveBack.current = id;
  };
  useLayoutEffect(() => {
    const id = giveBack.current;
    if (id === null || replying.includes(id) || drafts.includes(id)) return;
    giveBack.current = null;
    (
      section.current?.querySelector<HTMLElement>(`[data-reply="${CSS.escape(id)}"]`) ??
      heading.current
    )?.focus();
  }, [replying, drafts]);
  // A resolved thread the workspace points at is shown among the resolved ones.
  useEffect(() => {
    if (focused && threads?.some((t) => t.id === focused && t.status === 'resolved'))
      setResolvedOpen(true);
  }, [focused, threads]);
  // Comment on a selection (the floating menu, or the editor): the form opens on those words.
  useReviewRequest((req) => {
    if (req.action !== 'comment' || !canComment) return;
    const given = req.selection;
    begin(
      given && given.fileId === fileId && given.words
        ? { from: given.from, to: given.to, words: given.words }
        : props.selection(),
    );
  });
  const held = (t: Thread) =>
    t.status === 'resolved' && (drafts.includes(t.id) || editing?.thread === t.id);
  const one = (t: Thread) => (
    <li key={t.id}>
      <article
        id={`thread-${t.id}`}
        aria-label={`Thread on “${short(t.excerpt, 40)}”`}
        data-review-id={t.id}
        aria-current={t.id === named || t.id === focused ? 'true' : undefined}
        className={cardClass('comment')}
      >
        <CardKindMark kind="comment" />
        <blockquote className={quoteClass('comment')}>{short(t.excerpt)}</blockquote>
        {t.state === 'changed' && (
          <p className="note">
            Changed since. It now reads: <q>{short(t.now)}</q>
          </p>
        )}
        {t.state === 'detached' && (
          <p className="note">
            <strong>This text has been deleted.</strong> It stood in: …{t.before.slice(-60)}
            <mark>{short(t.excerpt, 60)}</mark>
            {t.after.slice(0, 60)}…
          </p>
        )}
        <ol>
          {t.comments.map((c) => (
            <li key={c.id}>
              <Person email={c.author} /> <time dateTime={c.createdAt}>{day(c.createdAt)}</time>
              {c.editedAt && <span className="note"> (changed)</span>}
              {c.mentions.length > 0 && (
                <span className="note" title={c.mentions.join(', ')}>
                  {' '}
                  to {c.mentions.map(shortName).join(', ')}
                </span>
              )}
              {editing?.comment === c.id ? (
                <Say
                  label="Your comment"
                  button="Save"
                  initial={c.body}
                  members={[]}
                  onCancel={() => setEditing(null)}
                  send={async (body) => {
                    const wrong = await post(
                      `${url}/${t.id}`,
                      { comment: c.id, body },
                      'Comment changed.',
                    );
                    if (!wrong) setEditing(null);
                    return wrong;
                  }}
                />
              ) : (
                <p>{c.body}</p>
              )}
              {canComment && c.yours && editing?.comment !== c.id && (
                <button
                  type="button"
                  className={cardButton()}
                  data-change={c.id}
                  onClick={() => setEditing({ thread: t.id, comment: c.id })}
                >
                  Edit
                </button>
              )}
              {c.removable && removing !== c.id && (
                <button
                  type="button"
                  className={cardButton()}
                  data-delete={c.id}
                  onClick={() => setRemoving(c.id)}
                >
                  Delete
                </button>
              )}
              {c.removable && removing === c.id && (
                <span role="group" aria-label="Delete this comment?" data-ask={c.id} tabIndex={-1}>
                  Delete this comment for everyone?{' '}
                  <button
                    type="button"
                    className={cardButton('secondary')}
                    onClick={async () => {
                      const wrong = await post(
                        `${url}/${t.id}`,
                        { comment: c.id, delete: true },
                        'Comment deleted.',
                      );
                      setRemoving(null);
                      if (wrong) setNote(wrong);
                    }}
                  >
                    Delete it
                  </button>
                  <button type="button" className={cardButton()} onClick={() => setRemoving(null)}>
                    Keep it
                  </button>
                </span>
              )}
            </li>
          ))}
        </ol>
        <p className={cardActions}>
          {t.state !== 'detached' && (
            <button
              type="button"
              className={cardButton()}
              onClick={async () =>
                setNote(
                  (await props.show(t.from, t.to)) ? '' : 'That text is no longer in the file.',
                )
              }
            >
              Show in the text
            </button>
          )}
          {canComment && t.state === 'detached' && (
            <button
              type="button"
              className={cardButton('secondary')}
              onClick={async () => {
                const wrong = await post(`${url}/${t.id}`, { attach: true });
                if (wrong) return setNote(wrong);
                // The button is gone once the words are found: say so, and keep the keyboard in the comments.
                setNote('The words were found again.');
                setMoved((n) => n + 1);
              }}
            >
              Attach to the same words again
            </button>
          )}
          {canComment && (
            <button
              type="button"
              className={cardButton('secondary')}
              onClick={async () => {
                const resolving = t.status === 'open';
                const wrong = await post(
                  `${url}/${t.id}`,
                  resolving ? { status: 'resolved', seen: t.mark } : { status: 'open' },
                );
                if (wrong) {
                  // Shown again as it now reads, and the person told why it was not resolved.
                  await read();
                  return setNote(wrong);
                }
                setNote(resolving ? 'Thread resolved.' : 'Thread opened again.');
                setMoved((n) => n + 1);
              }}
            >
              {t.status === 'open' ? 'Resolve' : 'Open again'}
            </button>
          )}
        </p>
        {held(t) && (
          <p className="note" role="status">
            {drafts.includes(t.id) ? (
              <>
                <strong>This thread was resolved while you were writing.</strong> Your reply can
                still be sent.
              </>
            ) : (
              <>
                <strong>This thread was resolved while you were changing a comment.</strong> What
                you wrote can still be saved.
              </>
            )}
          </p>
        )}
        {canComment &&
          (t.status === 'open' || held(t)) &&
          !replying.includes(t.id) &&
          !drafts.includes(t.id) && (
            <p className={cardActions}>
              <button
                type="button"
                className={cardButton()}
                data-reply={t.id}
                onClick={() => setReplying((now) => [...now, t.id])}
              >
                Reply
              </button>
            </p>
          )}
        {canComment &&
          (t.status === 'open' || held(t)) &&
          (replying.includes(t.id) || drafts.includes(t.id)) && (
            <Say
              label={`Reply about “${short(t.excerpt, 40)}”`}
              button="Reply"
              members={members}
              autoFocus={replying.includes(t.id)}
              onCancel={() => closeReply(t.id)}
              onSent={(held) => closeReply(t.id, held)}
              send={(body, mentions) => post(`${url}/${t.id}`, { body, mentions }, 'Reply sent.')}
              onDraft={(written) =>
                setDrafts((now) =>
                  written === now.includes(t.id)
                    ? now
                    : written
                      ? [...now, t.id]
                      : now.filter((id) => id !== t.id),
                )
              }
            />
          )}
      </article>
    </li>
  );
  const open = threads?.filter((t) => t.status === 'open' || held(t)) ?? [];
  const resolved = threads?.filter((t) => t.status === 'resolved' && !held(t)) ?? [];
  useReviewCount('comments', threads ? open.length : null);
  return (
    <section
      className="threads"
      id="comments"
      aria-label="Comments"
      ref={section}
      hidden={!visible}
    >
      <h2 ref={heading} tabIndex={-1}>
        Comments
      </h2>
      {canComment && !starting && (
        <button
          type="button"
          className={cardButton('secondary')}
          ref={opener}
          onClick={() => begin(props.selection())}
        >
          Comment on the selected text
        </button>
      )}
      {refused && !starting && (
        <RefusedNote refused={refused} toSource={props.toSource} onGo={() => setRefused(null)} />
      )}
      {starting && (
        <>
          <blockquote className={quoteClass('comment')}>{short(starting.words)}</blockquote>
          <Say
            label="Comment"
            button="Start thread"
            autoFocus
            members={members}
            onCancel={() => setStarting(null)}
            send={async (body, mentions) => {
              const wrong = await post(url, {
                file: fileId,
                from: starting.from,
                to: starting.to,
                body,
                mentions,
              });
              if (!wrong) setStarting(null);
              return wrong;
            }}
          />
        </>
      )}
      <p className="note" aria-live="polite">
        {note}
      </p>
      {threads && open.length === 0 && <p>No open threads on this file.</p>}
      <ul>{open.map(one)}</ul>
      {resolved.length > 0 && (
        <details open={resolvedOpen} onToggle={(e) => setResolvedOpen(e.currentTarget.open)}>
          <summary>Resolved ({resolved.length})</summary>
          <ul>{resolved.map(one)}</ul>
        </details>
      )}
    </section>
  );
}

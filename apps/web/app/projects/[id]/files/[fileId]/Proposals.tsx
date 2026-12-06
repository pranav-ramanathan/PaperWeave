'use client';

import type { Proposal } from '@paperweave/server';
import { diffWords } from '@paperweave/server/textdiff';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { whenMarked } from '../../../../../lib/builds';
import { MOST_AT_ONCE, plain } from '../../../../../lib/proposals';
import {
  CardKindMark,
  cardActions,
  cardButton,
  cardClass,
  cardField,
  cardForm,
  Person,
  quoteClass,
  useReviewCount,
  useReviewFocus,
  useReviewRequest,
  useReviewShown,
} from '../../../../../components/review-card';
import { type Refused, RefusedNote, type Stretch } from './Threads';

const day = (iso: string) => iso.slice(0, 10);
const short = (text: string, n = 40) => (text.length > n ? `${text.slice(0, n)}…` : text);
/** How a stretch of source reads in a sentence about it. */
const named = (text: string) => (text ? `“${short(text)}”` : 'nothing');

/** What to put in place of a stretch, and why. */
function Change(props: {
  was: string;
  start: { replacement: string; reason: string };
  button: string;
  send(replacement: string, reason: string): Promise<string | null>;
  onCancel(): void;
}) {
  const [replacement, setReplacement] = useState(props.start.replacement);
  const [reason, setReason] = useState(props.start.reason);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  return (
    <form
      className={cardForm}
      onSubmit={async (e) => {
        e.preventDefault();
        if (sending.current) return;
        sending.current = true;
        setBusy(true);
        const wrong = await props.send(replacement, reason).finally(() => {
          sending.current = false;
        });
        setBusy(false);
        setProblem(wrong ?? '');
      }}
    >
      <label>
        {props.was ? 'Replace it with' : 'Text to add at the caret'}
        <textarea
          value={replacement}
          onChange={(e) => setReplacement(e.target.value)}
          rows={3}
          maxLength={20000}
          autoFocus
        />
      </label>
      <p className="note">This is LaTeX: write \% for %, \& for &, \_ for _.</p>
      <label>
        Why (optional)
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
      </label>
      {problem && <p role="alert">{problem}</p>}
      <span className={cardActions}>
        <button type="submit" className={cardButton('primary')} aria-disabled={busy || undefined}>
          {props.button}
        </button>
        <button type="button" className={cardButton()} onClick={props.onCancel}>
          Cancel
        </button>
      </span>
    </form>
  );
}

/** The old and the new text of a proposal, with only the words that change struck and added. */
function Words(props: { was: string; now: string }) {
  const diff = useMemo(
    () => (props.was && props.now ? diffWords(props.was, props.now) : null),
    [props.was, props.now],
  );
  const show = (pieces: { changed: boolean; text: string }[], Mark: 'del' | 'ins') =>
    pieces.map((x, i) =>
      x.changed ? <Mark key={i}>{x.text}</Mark> : <span key={i}>{x.text}</span>,
    );
  const marked = diff ? [...diff.was, ...diff.now].filter((x) => x.changed) : [];
  const spacing = marked.length > 0 && marked.every((x) => !x.text.trim());
  return (
    <>
      <p className="change">
        <span>Now: </span>
        {diff ? show(diff.was, 'del') : <del>{props.was || '(nothing: text is added here)'}</del>}
      </p>
      <p className="change">
        <span>Proposed: </span>
        {diff ? show(diff.now, 'ins') : <ins>{props.now || '(nothing: the text is removed)'}</ins>}
      </p>
      {spacing && <p className="note">Only the spacing or the line breaks differ.</p>}
    </>
  );
}

/**
 * The edits proposed to a file. A proposal is beside the text, not in it: nothing changes until
 * someone who may edit accepts it.
 */
export default function Proposals(props: {
  projectId: string;
  fileId: string;
  canPropose: boolean;
  canDecide: boolean;
  /** The paper's owner allows passages to be sent to a model for a review. */
  canReview: boolean;
  /** This person owns the paper, and can turn AI Review on in Settings. */
  isOwner?: boolean;
  /**
   * The stretch selected in the editor now; with nothing selected, the place of the caret; refused,
   * why there is none (in Pages, a selection over a formula: G1-F30).
   */
  selection(): Stretch | Refused | null;
  /** Show Source, for a selection refused here (G1-F30). */
  toSource?: () => void;
  show(from: string, to: string): Promise<boolean>;
  /** Where a stretch stands in the editor's text now, or null if nothing is there. */
  standing(from: string, to: string): Stretch | null;
  /** Told the proposals each time they are read, so that the editor can mark them in the text. */
  onProposals(proposals: Proposal[]): void;
}) {
  const { projectId, fileId, canPropose, canDecide, canReview } = props;
  const [reviewing, setReviewing] = useState(false);
  // Set at once by a press: state is seen only after the next draw, too late for a second press.
  const asking = useRef(false);
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [starting, setStarting] = useState<Stretch | null>(null);
  /** Why the place a proposal was asked for cannot have one (G1-F30). */
  const [refused, setRefused] = useState<string | null>(null);
  /** Open the form on a selection or a place, or say why not. */
  const begin = (picked: Stretch | Refused | null) => {
    const no = picked && 'refused' in picked ? picked.refused : null;
    setRefused(no);
    setStarting(no ? null : (picked as Stretch | null));
    setNote(picked ? '' : 'Put the caret in the text, or select some of it, first.');
  };
  const [revising, setRevising] = useState<string | null>(null);
  // What the proposal said when "Change the proposal" was pressed, to tell whether someone else
  // has changed it since.
  const [opened, setOpened] = useState<{ expected: string; replacement: string } | null>(null);
  const [note, setNote] = useState('');
  /** What the person asks the model to look for in an AI Review (optional, at most 500 characters). */
  const [instruction, setInstruction] = useState('');
  const instructionBox = useRef<HTMLInputElement>(null);
  const [decidedOpen, setDecidedOpen] = useState(false);
  const visible = useReviewShown('changes');
  const focused = useReviewFocus();
  const url = `/projects/${projectId}/proposals`;
  const told = useRef(props.onProposals);
  told.current = props.onProposals;

  const standingNow = useRef(props.standing);
  standingNow.current = props.standing;
  const read = useCallback(async () => {
    const get = async () => {
      const res = await fetch(`${url}?file=${fileId}`).catch(() => null);
      return res?.ok ? ((await res.json()) as Proposal[]) : null;
    };
    let found = await get();
    if (!found) return false;
    // After an undo, the words of an out-of-date proposal are written again as new characters.
    // This tab knows where they stand, and tells the server, which checks them. A refusal is
    // silent, and nothing is tried again until the next reading. An insertion has no words to
    // find, so it is left alone.
    if (canPropose) {
      const tried = await Promise.all(
        found
          .filter((p) => p.status === 'open' && p.stale && !p.placeLost && p.expected !== '')
          .flatMap((p) => {
            const now = standingNow.current(p.from, p.to);
            return now && now.words === p.expected
              ? [{ id: p.id, from: now.from, to: now.to }]
              : [];
          })
          .map(({ id, from, to }) =>
            fetch(`${url}/${id}`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ action: 'attach', from, to }),
            })
              .then((r) => r.ok)
              .catch(() => false),
          ),
      );
      if (tried.some(Boolean)) found = (await get()) ?? found;
    }
    setProposals(found);
    told.current(found);
    return true;
  }, [url, fileId, canPropose]);
  // Read when first shown, and then only when the build pane's poll says the paper's text or its
  // comments and proposals are not what they were, or after this person's own doing. A tab
  // that shows nothing new asks for nothing.
  useEffect(() => whenMarked(read), [read]);

  /** Post, read the proposals again, and return what went wrong, if anything did. */
  const post = async (to: string, body: object) => {
    const res = await fetch(to, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    const wrong = res?.ok
      ? null
      : (((await res?.json().catch(() => null)) as { error?: string } | null)?.error ??
        'That could not be sent. Check the connection and try again.');
    // Read again either way: a refusal usually means the proposal has moved on.
    await read();
    return wrong;
  };
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasStarting = useRef(false);
  const [moved, setMoved] = useState(0);
  const section = useRef<HTMLElement>(null);
  const wasRevising = useRef<string | null>(null);
  // "Change the proposal" is replaced by its form, and comes back when the form closes. These
  // focus moves are layout effects, as in Threads: in the same commit as what had the keyboard
  // going, so that the keyboard is never left on the page's body for a key press to be lost in.
  useLayoutEffect(() => {
    const before = wasRevising.current;
    wasRevising.current = revising;
    if (!revising && before && document.activeElement === document.body)
      (
        section.current?.querySelector<HTMLElement>(`[data-revise="${before}"]`) ?? heading.current
      )?.focus();
  }, [revising]);
  // A proposal that was decided has moved to the other list, and the button the keyboard was on with it.
  useLayoutEffect(() => {
    if (moved && document.activeElement === document.body) heading.current?.focus();
  }, [moved]);
  const bulk = useRef(false);
  const [accepting, setAccepting] = useState(false);
  // The form for a new proposal takes the button's place, and the button comes back when it closes.
  useLayoutEffect(() => {
    if (wasStarting.current && !starting) opener.current?.focus();
    wasStarting.current = !!starting;
  }, [starting]);
  // What this person is looking at, sent with a decision so the server can tell if it has moved on.
  const seen = (p: Proposal) => ({ expected: p.expected, replacement: p.replacement });
  const act = async (p: Proposal, action: string) => {
    const wrong = await post(
      `${url}/${p.id}`,
      action === 'accept' || action === 'reject' ? { action, seen: seen(p) } : { action },
    );
    if (wrong) return setNote(wrong);
    setNote(
      {
        accept: 'Proposal accepted. It is now among the decided ones.',
        reject: 'Proposal rejected. It is now among the decided ones.',
        withdraw: 'Proposal withdrawn. It is now among the decided ones.',
        undo: 'Acceptance undone. The proposal is open again.',
        attach: 'The words were found again.',
      }[action] ?? '',
    );
    setMoved((n) => n + 1);
  };
  /** Accept the plain proposals one after another, oldest first, each as its card showed it. */
  const acceptPlain = async () => {
    // aria-disabled, not disabled, so the button keeps the keyboard while it is busy.
    if (bulk.current) return;
    const waiting = proposals?.filter((p) => p.status === 'open') ?? [];
    const batch = waiting.filter((p) => plain(p, revising)).slice(0, MOST_AT_ONCE);
    if (batch.length < 2) return;
    bulk.current = true;
    setAccepting(true);
    setNote(`Accepting ${batch.length} changes…`);
    let done = 0;
    let stopped = false;
    for (const p of batch) {
      const res = await fetch(`${url}/${p.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'accept', seen: seen(p) }),
      }).catch(() => null);
      if (!res) {
        stopped = true;
        break;
      }
      if (res.ok) done++;
    }
    await read();
    bulk.current = false;
    setAccepting(false);
    const left = waiting.length - done;
    setNote(
      `Accepted ${done}.` +
        (stopped ? ' The connection failed, so the rest were not tried.' : '') +
        (left > 0 ? ` ${left} ${left === 1 ? 'was' : 'were'} left: look at each.` : ''),
    );
    setMoved((n) => n + 1);
  };

  // A proposal someone else decides while this person is part-way through changing it stays
  // where it is, with what they have written, until they put the form away. Moved among the
  // decided ones, the form would start again from the old words, out of sight.
  /** Send the selected passage, and what to look for if anything was asked, to an AI Review. */
  const aiReview = async () => {
    // aria-disabled, not disabled, so the button keeps the keyboard while it is busy.
    if (asking.current) return;
    const picked = props.selection();
    if (picked && 'refused' in picked) return setNote(picked.refused);
    if (!picked?.words) return setNote('Select the passage to review first.');
    asking.current = true;
    setReviewing(true);
    setNote('Asking the model. This can take a minute…');
    const asked = instruction.trim();
    const res = await fetch(`/projects/${projectId}/review`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        file: fileId,
        from: picked.from,
        to: picked.to,
        ...(asked ? { instruction: asked } : {}),
      }),
    }).catch(() => null);
    const answer = (await res?.json().catch(() => null)) as {
      error?: string;
      proposed?: number;
      asked?: number;
    } | null;
    asking.current = false;
    setReviewing(false);
    await read();
    setNote(
      res?.ok && answer
        ? `The review proposed ${answer.proposed} ${answer.proposed === 1 ? 'change' : 'changes'} and asked ${answer.asked} ${answer.asked === 1 ? 'question' : 'questions'}. Nothing has been changed.`
        : (answer?.error ?? 'The review could not be asked for. Try again.'),
    );
  };
  // A decided proposal the workspace points at is shown among the decided ones.
  useEffect(() => {
    if (focused && proposals?.some((p) => p.id === focused && p.status !== 'open'))
      setDecidedOpen(true);
  }, [focused, proposals]);
  // Suggest on a selection opens the form on those words; a review request fills in what to
  // look for and leaves the sending to the person.
  useReviewRequest((req) => {
    if (req.action === 'propose' && canPropose) {
      const given = req.selection;
      begin(
        given && given.fileId === fileId
          ? { from: given.from, to: given.to, words: given.words }
          : props.selection(),
      );
    } else if (req.action === 'review' && canPropose && canReview) {
      setStarting(null);
      if (req.prompt) setInstruction(req.prompt.slice(0, 500));
      requestAnimationFrame(() => instructionBox.current?.focus());
    }
  });
  const held = (p: Proposal) => p.status !== 'open' && revising === p.id;
  // Its words have gone from the file, so there is nowhere left to show, and nothing to change.
  const gone = (p: Proposal) =>
    p.now === '' && (p.status === 'accepted' ? p.replacement : p.expected) !== '';
  const one = (p: Proposal) => (
    <li key={p.id}>
      <article
        id={`proposal-${p.id}`}
        data-review-id={p.id}
        aria-current={p.id === focused ? 'true' : undefined}
        aria-label={`Proposal to change ${named(p.expected)}`}
        className={cardClass(p.origin === 'critique' ? 'model' : 'proposal')}
      >
        <CardKindMark kind={p.origin === 'critique' ? 'model' : 'proposal'} />
        <Words was={p.expected} now={p.replacement} />
        {p.reason && <p>Why: {p.reason}</p>}
        {p.origin === 'critique' && (
          <p className="note">
            From an AI Review ({p.madeBy}), asked for by{' '}
            <Person email={p.author} gone="someone who has left" />.
            {p.evidence.length > 0 && ` It rests on: ${p.evidence.join('; ')}.`}
          </p>
        )}
        {p.flags.length > 0 && p.status === 'open' && (
          <div className="flags">
            <strong>This changes more than the wording. Check before accepting:</strong>
            <ul>
              {p.flags.map((flag) => (
                <li key={flag}>{flag}</li>
              ))}
            </ul>
          </div>
        )}
        {p.latex.length > 0 && p.status === 'open' && (
          <div className="flags">
            <strong>
              Written as LaTeX, this would not come out as it reads. Change the proposal, or check
              before accepting:
            </strong>
            <ul>
              {p.latex.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        )}
        <p className="note">
          <Person email={p.author} />, {day(p.createdAt)}.{' '}
          {p.status === 'accepted' &&
            (p.decidedBy ? (
              <>
                Accepted by <Person email={p.decidedBy} />.
              </>
            ) : (
              'Accepted.'
            ))}
          {p.status === 'rejected' &&
            (p.decidedBy ? (
              <>
                Rejected by <Person email={p.decidedBy} />.
              </>
            ) : (
              'Rejected.'
            ))}
          {p.status === 'dismissed' && 'Withdrawn by its author.'}
        </p>
        {p.status === 'open' && p.placeLost && (
          <p className="note" id={`stale-${p.id}`}>
            <strong>Out of date.</strong> The place this was to be added at is no longer in the
            file. Make a new proposal.
          </p>
        )}
        {p.status === 'open' && p.stale && !p.placeLost && (
          <p className="note" id={`stale-${p.id}`}>
            <strong>Out of date.</strong> The text has changed since this was proposed. It now
            reads: <q>{p.now || '(nothing)'}</q>. It cannot be accepted as it is.
          </p>
        )}
        {p.status === 'accepted' && p.stale && (
          <p className="note">The accepted text has been changed since.</p>
        )}
        {held(p) && (
          <p className="note" role="status">
            <strong>
              This proposal was {p.status === 'dismissed' ? 'withdrawn' : p.status} while you were
              changing it.
            </strong>{' '}
            It can no longer be changed. What you wrote is still below, to copy if you want it.
          </p>
        )}
        {revising === p.id &&
          p.status === 'open' &&
          opened &&
          (opened.expected !== p.expected || opened.replacement !== p.replacement) && (
            <p className="note" role="status">
              <strong>This proposal was changed by someone else while you were changing it.</strong>{' '}
              It now proposes what is shown above. Saving yours puts it in its place.
            </p>
          )}
        {revising === p.id ? (
          <Change
            was={p.now}
            start={{ replacement: p.replacement, reason: p.reason }}
            button="Save the proposal"
            onCancel={() => {
              setRevising(null);
              setOpened(null);
            }}
            send={async (replacement, reason) => {
              const wrong = await post(`${url}/${p.id}`, {
                action: 'revise',
                replacement,
                reason,
                seen: seen(p),
              });
              if (!wrong) {
                setRevising(null);
                setOpened(null);
                setNote('Proposal changed.');
              }
              return wrong;
            }}
          />
        ) : (
          <p className={cardActions}>
            {p.status !== 'rejected' && p.status !== 'dismissed' && (
              <button
                type="button"
                className={cardButton()}
                onClick={async () =>
                  setNote(
                    gone(p)
                      ? 'Those words are no longer in the file.'
                      : (await props.show(p.from, p.to))
                        ? ''
                        : 'That place is no longer in the file.',
                  )
                }
              >
                Show in the text
              </button>
            )}
            {p.status === 'open' && canDecide && (
              <>
                <button
                  type="button"
                  className={cardButton('primary')}
                  disabled={p.stale}
                  aria-describedby={p.stale ? `stale-${p.id}` : undefined}
                  onClick={() => act(p, 'accept')}
                >
                  Accept
                </button>
                <button
                  type="button"
                  className={cardButton('secondary')}
                  onClick={() => act(p, 'reject')}
                >
                  Reject
                </button>
              </>
            )}
            {gone(p) &&
              (p.status === 'open' || p.status === 'accepted') &&
              (p.mine || canDecide) && (
                <button
                  type="button"
                  className={cardButton('secondary')}
                  onClick={() => act(p, 'attach')}
                >
                  Find these words again
                </button>
              )}
            {p.status === 'open' && !gone(p) && !p.placeLost && (p.mine || canDecide) && (
              <button
                type="button"
                className={cardButton()}
                data-revise={p.id}
                onClick={() => {
                  setOpened(seen(p));
                  setRevising(p.id);
                }}
              >
                Edit
              </button>
            )}
            {p.status === 'open' && p.mine && (
              <button type="button" className={cardButton()} onClick={() => act(p, 'withdraw')}>
                Withdraw
              </button>
            )}
            {p.status === 'accepted' && canDecide && (
              <button
                type="button"
                className={cardButton('secondary')}
                disabled={p.stale}
                onClick={() => act(p, 'undo')}
              >
                Undo accept
              </button>
            )}
          </p>
        )}
      </article>
    </li>
  );
  const open = proposals?.filter((p) => p.status === 'open' || held(p)) ?? [];
  const decided = proposals?.filter((p) => p.status !== 'open' && !held(p)) ?? [];
  useReviewCount('changes', proposals ? open.length : null);
  const plainCount = proposals?.filter((p) => plain(p, revising)).length ?? 0;
  return (
    <section
      className="threads"
      id="proposals"
      aria-label="Proposed changes"
      ref={section}
      hidden={!visible}
    >
      <h2 ref={heading} tabIndex={-1}>
        Proposed changes
      </h2>
      {canPropose && !starting && (
        <button
          type="button"
          className={cardButton('secondary')}
          ref={opener}
          onClick={() => begin(props.selection())}
        >
          Propose a change here
        </button>
      )}
      {refused && !starting && (
        <RefusedNote refused={refused} toSource={props.toSource} onGo={() => setRefused(null)} />
      )}
      {canPropose && canReview && !starting && (
        <form
          className={cardActions}
          onSubmit={(e) => {
            e.preventDefault();
            void aiReview();
          }}
        >
          <input
            ref={instructionBox}
            className={`${cardField} min-w-0 flex-1 basis-40`}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            maxLength={500}
            aria-label="What should the AI Review look for? (optional)"
            placeholder="Optional: what to look for"
          />
          <button
            type="submit"
            className={cardButton('secondary')}
            aria-disabled={reviewing || undefined}
          >
            AI Review
          </button>
        </form>
      )}
      {canPropose && !canReview && (
        <p className="note">
          AI Review is off for this paper.{' '}
          {props.isOwner ? (
            <button
              type="button"
              className={cardButton()}
              onClick={() => window.dispatchEvent(new CustomEvent('paperweave:open-settings'))}
            >
              Turn on in Settings
            </button>
          ) : (
            'The owner can turn it on in Settings.'
          )}
        </p>
      )}
      {starting && (
        <>
          {starting.words && (
            <blockquote className={quoteClass('comment')}>{short(starting.words, 200)}</blockquote>
          )}
          <Change
            was={starting.words}
            start={{ replacement: starting.words, reason: '' }}
            button="Propose"
            onCancel={() => setStarting(null)}
            send={async (replacement, reason) => {
              const wrong = await post(url, {
                file: fileId,
                from: starting.from,
                to: starting.to,
                replacement,
                reason,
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
      {proposals && open.length === 0 && <p>No open proposals on this file.</p>}
      {canDecide && plainCount >= 2 && (
        <button
          type="button"
          className={cardButton('secondary')}
          aria-disabled={accepting || undefined}
          onClick={acceptPlain}
        >
          {plainCount > MOST_AT_ONCE
            ? `Accept the oldest ${MOST_AT_ONCE} of ${plainCount} plain changes`
            : `Accept the ${plainCount} plain changes`}
        </button>
      )}
      <ul>{open.map(one)}</ul>
      {decided.length > 0 && (
        <details open={decidedOpen} onToggle={(e) => setDecidedOpen(e.currentTarget.open)}>
          <summary>Decided ({decided.length})</summary>
          <ul>{decided.map(one)}</ul>
        </details>
      )}
    </section>
  );
}

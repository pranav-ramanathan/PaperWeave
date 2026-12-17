'use client';

import type { LanguageFinding } from '@paperweave/server';
import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import {
  after,
  type Line,
  lines,
  placeOf,
  type Standing,
  toShow,
} from '../../../../../lib/findings';
import {
  CardKindMark,
  cardActions,
  cardButton,
  cardClass,
  useReviewCount,
  useReviewFocus,
  useReviewShown,
} from '../../../../../components/review-card';
import type { Unsaved } from '../../../../../lib/unsaved';

const KIND = { spelling: 'Spelling', grammar: 'Grammar', style: 'Style' } as const;

/**
 * How many findings' cards are added to the list in one go. A long paper has hundreds; drawn all
 * at once, as a check's answer came in, they were one commit of 50 to 100 ms on CI, and the answer
 * comes whenever it comes, often while the person types (in Pages, with the drawer shut). They are
 * added this many a frame instead, until all are there.
 */
const CARDS_A_FRAME = 25;

/**
 * Spelling and grammar in a file's prose. Checked when the file opens and again each time what
 * was typed has been saved and left alone for a moment.
 */
export default function Language(props: {
  projectId: string;
  fileId: string;
  /** May edit: a suggestion is made at once. */
  canWrite: boolean;
  /** May comment but not edit: a suggestion becomes a proposed change. */
  canPropose: boolean;
  /** Whether the file's text has arrived. */
  loaded: boolean;
  /** Whether something typed is still on its way to the server. Listened to, not drawn: a list
   * of findings is not drawn again at every key that changes it. */
  unsaved: Unsaved;
  /** Replace a stretch with other words, if it still says what it said. */
  change(from: string, to: string, expected: string, replacement: string): Promise<boolean>;
  show(from: string, to: string): Promise<boolean>;
  /** Told the findings each time they are read, so that the editor can mark them in the text. */
  onFindings(findings: LanguageFinding[]): void;
}) {
  const { projectId, fileId, canWrite, canPropose, loaded, unsaved } = props;
  const [findings, setFindings] = useState<LanguageFinding[] | null>(null);
  const [note, setNote] = useState('');
  const [off, setOff] = useState('');
  const told = useRef(props.onFindings);
  told.current = props.onFindings;
  const url = `/projects/${projectId}/grammar`;
  const heading = useRef<HTMLHeadingElement>(null);
  const section = useRef<HTMLElement>(null);
  const [moved, setMoved] = useState(0);
  const visible = useReviewShown('language');
  const focused = useReviewFocus();
  // Where the line of a word that stands in several places is at, by the line's key.
  const [standing, setStanding] = useState<Record<string, Standing>>({});
  // A finding that was dealt with is gone, and the button the keyboard was on with it. The
  // keyboard goes to the next finding, or to the heading if none is left. Pointer use, which
  // leaves the focus elsewhere (in the editor), is not disturbed.
  useEffect(() => {
    if (!moved || document.activeElement !== document.body) return;
    (section.current?.querySelector<HTMLElement>('li button') ?? heading.current)?.focus();
  }, [moved]);

  const check = useCallback(async () => {
    // A little over the server's own 20 seconds for the checker.
    const res = await fetch(`${url}?file=${fileId}`, { signal: AbortSignal.timeout(25_000) }).catch(
      () => null,
    );
    // No answer at all (offline for a moment, or too slow): say so, and keep what was found.
    if (!res)
      return setOff('The spelling and grammar checker did not answer. Try again in a moment.');
    if (res.status === 503) {
      // No checker: say so once, and show nothing as if it were clean.
      setOff(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? '');
      setFindings(null);
      return told.current([]);
    }
    if (!res.ok) return;
    // The 25 seconds count while the answer is read too: one that began in time and was cut off
    // on its way (a slow checker, a long paper) is no answer either.
    const found = (await res.json().catch(() => null)) as LanguageFinding[] | null;
    if (!found)
      return setOff('The spelling and grammar checker did not answer. Try again in a moment.');
    setOff('');
    // A long paper has many findings: drawn a few at a time, between keys, not in one task.
    startTransition(() => setFindings(found));
    told.current(found);
  }, [url, fileId]);
  // Once what was typed is saved and nothing more has come for a moment, look again.
  useEffect(() => {
    if (!loaded) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(timer);
      if (!unsaved.get()) timer = setTimeout(check, 1500);
    };
    look();
    const stop = unsaved.subscribe(look);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [loaded, unsaved, check]);

  /** Take a finding off the list at once; the next check will agree or put it back. */
  const drop = (gone: (f: LanguageFinding) => boolean) =>
    setFindings((now) => {
      const left = (now ?? []).filter((f) => !gone(f));
      told.current(left);
      return left;
    });
  const post = async (to: string, body: object) => {
    const res = await fetch(to, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    return res?.ok
      ? null
      : (((await res?.json().catch(() => null)) as { error?: string } | null)?.error ??
          'That could not be sent. Check the connection and try again.');
  };
  /** Count what was done with a finding. Not waited for, and nothing it does can be seen. */
  const count = (kind: string, outcome: 'changed' | 'proposed') => {
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ used: kind, outcome }),
    }).catch(() => {});
  };
  /**
   * One press changes one place, the one the line stands at, and never the others: a word listed
   * for seven places stays listed for six, and its line stands at the next of them.
   */
  const use = async (line: Line, at: number, replacement: string) => {
    const f = line.places[at];
    const left = line.places.length - 1;
    const more = left ? ` It stands in ${left} more ${left === 1 ? 'place' : 'places'}.` : '';
    const taken = () => {
      drop((x) => x === f);
      const next = after(line, at);
      if (next) setStanding((now) => ({ ...now, [line.key]: next }));
      setMoved((n) => n + 1);
    };
    if (canWrite) {
      const done = await props.change(f.from, f.to, f.words, replacement);
      if (done) {
        taken();
        count(f.kind, 'changed');
      }
      return setNote(
        done
          ? `Changed “${f.words}” to “${replacement}”.${more}`
          : 'That text has changed. It will be checked again in a moment.',
      );
    }
    const wrong = await post(`/projects/${projectId}/proposals`, {
      file: fileId,
      from: f.from,
      to: f.to,
      replacement,
      reason: f.message,
    });
    if (!wrong) {
      taken();
      count(f.kind, 'proposed');
    }
    setNote(wrong ?? `Proposed changing “${f.words}” to “${replacement}”.${more}`);
  };

  useReviewCount('language', findings ? findings.length : null);
  const all = lines(findings ?? []);
  // The cards drawn so far (CARDS_A_FRAME): the rest a slice a frame, the one asked for at once.
  const [drawn, setDrawn] = useState(CARDS_A_FRAME);
  const wanted = focused ? all.findIndex((line) => line.key === focused) + 1 : 0;
  const upTo = Math.max(drawn, wanted);
  useEffect(() => {
    if (upTo >= all.length) return;
    const frame = requestAnimationFrame(() =>
      startTransition(() => setDrawn(upTo + CARDS_A_FRAME)),
    );
    return () => cancelAnimationFrame(frame);
  }, [upTo, all.length]);
  return (
    <section
      ref={section}
      className="threads"
      id="language"
      aria-label="Spelling and grammar"
      hidden={!visible}
    >
      <h2 ref={heading} tabIndex={-1}>
        Spelling and grammar
      </h2>
      {off && <p className="note">{off}</p>}
      <p className="note" aria-live="polite">
        {note}
      </p>
      {findings && findings.length === 0 && <p>Nothing found in this file.</p>}
      <ul>
        {all.slice(0, upTo).map((line) => {
          // A misspelt word is one line for all its places; the buttons act on the one it is at.
          const at = placeOf(line, standing[line.key]);
          const f = line.places[at];
          const places = line.places.length;
          return (
            <li key={line.key}>
              <article
                data-review-id={line.key}
                data-review-places={line.places.map((x) => x.from).join(' ')}
                aria-current={line.key === focused ? 'true' : undefined}
                aria-label={`${KIND[f.kind]}: “${f.words}”`}
                className={cardClass('finding')}
              >
                <CardKindMark kind="finding" />
                <p>
                  <strong>{KIND[f.kind]}.</strong> <q>{f.words}</q>: {f.message}
                  {places > 1 && ` Place ${at + 1} of ${places}.`}
                </p>
                <p className={cardActions}>
                  {(canWrite || canPropose) &&
                    f.replacements.slice(0, 3).map((r, i) => (
                      <button
                        key={r}
                        type="button"
                        className={cardButton(i === 0 ? 'primary' : 'secondary')}
                        onClick={() => use(line, at, r)}
                      >
                        {canWrite ? 'Change to' : 'Propose'} “{r}”
                      </button>
                    ))}
                  <button
                    type="button"
                    className={cardButton()}
                    onClick={async () => {
                      // The place the line is at; pressed again, the next one, and round.
                      const n = toShow(line, standing[line.key]);
                      const { from, to } = line.places[n];
                      const shown = await props.show(from, to);
                      if (shown && places > 1)
                        setStanding((now) => ({ ...now, [line.key]: { from, shown: true } }));
                      setNote(
                        !shown
                          ? 'That text is no longer in the file.'
                          : places > 1
                            ? `Place ${n + 1} of ${places} of “${f.words}”.`
                            : '',
                      );
                    }}
                  >
                    Show in the text
                  </button>
                  {canWrite && f.kind === 'spelling' && f.addable && (
                    <button
                      type="button"
                      className={cardButton()}
                      onClick={async () => {
                        const wrong = await post(url, { word: f.reads, kind: f.kind });
                        if (!wrong) {
                          drop((x) => x.kind === 'spelling' && x.reads === f.reads);
                          setMoved((n) => n + 1);
                        }
                        setNote(wrong ?? `Added “${f.reads}” to this paper’s dictionary.`);
                      }}
                    >
                      Add to dictionary
                    </button>
                  )}
                  {canWrite && f.kind !== 'spelling' && (
                    <button
                      type="button"
                      className={cardButton()}
                      onClick={async () => {
                        const wrong = await post(url, { rule: f.rule, kind: f.kind });
                        if (!wrong) {
                          drop((x) => x.rule === f.rule);
                          setMoved((n) => n + 1);
                        }
                        setNote(
                          wrong ??
                            'Rule ignored for this paper. Turn it back on from the paper’s overview.',
                        );
                      }}
                    >
                      Ignore rule
                    </button>
                  )}
                </p>
              </article>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

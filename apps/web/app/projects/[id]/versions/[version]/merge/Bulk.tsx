'use client';
import { useState, useSyncExternalStore } from 'react';
import { Button } from '../../../../../../components/ui/button';

const never = () => () => {};

/**
 * One answer for every conflict of the merge: it fills the form's own choices (the radios named
 * `choice:<id>`) on the page, and any of them can still be changed before the merge is applied.
 * Nothing is sent that choosing each by hand would not send. It needs the page's scripts, so
 * without them it is not shown, and the choices are made one by one.
 */
export function Bulk({ theirs, ours }: { theirs: string; ours: string }) {
  const here = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  const [said, setSaid] = useState('');
  if (!here) return null;
  const choose = (side: 'theirs' | 'ours', form: HTMLFormElement | null) => {
    const radios = form?.querySelectorAll<HTMLInputElement>(
      `input[type=radio][name^="choice:"][value=${side}]`,
    );
    radios?.forEach((r) => (r.checked = true));
    const n = radios?.length ?? 0;
    setSaid(
      `Chosen for ${n === 1 ? 'the one conflict' : `all ${n} conflicts`}. Change any below before you merge.`,
    );
  };
  return (
    <div className="mb-6 flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={(e) => choose('theirs', e.currentTarget.form)}
      >
        {theirs}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={(e) => choose('ours', e.currentTarget.form)}
      >
        {ours}
      </Button>
      <p role="status" className="sheet-note basis-full">
        {said}
      </p>
    </div>
  );
}

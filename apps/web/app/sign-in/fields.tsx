'use client';

import { type ComponentProps, useEffect, useState } from 'react';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';

/**
 * Send a form to the sign-in service. `status` is 0 when no answer came: the request is given up
 * on above the server's own limit, so that normally its answer comes first. (A timer and not
 * AbortSignal.timeout, so that a test's clock moves it like any other.)
 */
export async function post(path: string, body: object, signal?: AbortSignal) {
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), 40_000);
  signal?.addEventListener('abort', () => giveUp.abort());
  const res = await fetch(`/api/auth${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: giveUp.signal,
  })
    .catch(() => null)
    .finally(() => clearTimeout(timer));
  const said = res && !res.ok ? ((await res.json().catch(() => null)) as unknown) : null;
  const { code, message } = (said ?? {}) as { code?: unknown; message?: unknown };
  return {
    status: res?.status ?? 0,
    ok: Boolean(res?.ok),
    code: typeof code === 'string' ? code : '',
    message: typeof message === 'string' ? message : '',
    headers: res?.headers,
  };
}

export const TOO_MANY = 'Too many tries in a short time. Wait a minute, then try again.';

/** What is wrong with a new password, in the words of the page, or '' if the answer was not about it. */
export const passwordProblem = (answer: { code: string; message: string }) =>
  answer.code === 'PASSWORD_TOO_SHORT'
    ? 'That password is too short. Use at least 10 characters.'
    : answer.code === 'PASSWORD_TOO_LONG'
      ? 'That password is too long. Use at most 128 characters.'
      : answer.code === 'PASSWORD_COMPROMISED'
        ? answer.message
        : '';

/**
 * Before the page's script has started, a form would be sent as a plain GET with what was typed
 * in its address. Its buttons wait for this.
 */
export function useReady() {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return ready;
}

/** The last line of a slip that signs someone in or up: what continuing agrees to. */
export function Terms() {
  return (
    <p className="sheet-note terms">
      By continuing you agree to the <a href="/terms">Terms</a> and the{' '}
      <a href="/privacy">Privacy policy</a>.
    </p>
  );
}

export function EmailField({
  label = 'Email address',
  ...props
}: ComponentProps<typeof Input> & { label?: string }) {
  return (
    <div className="field">
      <Label htmlFor="email">{label}</Label>
      <Input
        id="email"
        type="email"
        name="email"
        required
        autoComplete="email"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        {...props}
      />
    </div>
  );
}

/** A password field with a button that shows what was typed. `hint` is said with the field. */
export function PasswordField({
  label = 'Password',
  hint,
  problem,
  ...props
}: ComponentProps<typeof Input> & { label?: string; hint?: string; problem?: string }) {
  const [shown, setShown] = useState(false);
  const id = props.id ?? 'password';
  const described = [hint && `${id}-hint`, problem].filter(Boolean).join(' ') || undefined;
  return (
    <div className="field">
      <Label htmlFor={id}>{label}</Label>
      {/* Side by side, never one over the other: at any text size neither covers the other.
          One rule runs under both: the button stands at the end of the blank. */}
      <div className="blank-row">
        <Input
          id={id}
          name="password"
          required
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby={described}
          aria-invalid={problem ? true : undefined}
          {...props}
          type={shown ? 'text' : 'password'}
        />
        <button
          type="button"
          aria-controls={id}
          onClick={() => setShown(!shown)}
          className="blank-quiet"
        >
          {shown ? 'Hide' : 'Show'}
          <span className="sr-only"> password</span>
        </button>
      </div>
      {hint && (
        <p id={`${id}-hint`} className="sheet-note">
          {hint}
        </p>
      )}
    </div>
  );
}

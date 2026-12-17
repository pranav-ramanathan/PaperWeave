'use client';

import { useEffect, useRef, useState } from 'react';
import { Notice } from '../../components/notice';
import { Button } from '../../components/ui/button';
import {
  EmailField,
  PasswordField,
  TOO_MANY,
  passwordProblem,
  post,
  useReady,
} from '../sign-in/fields';

const NOT_NOW = 'That did not go through. Try again in a moment.';

/** Step one: the address the reset link is sent to. */
export function RequestReset({ email: given }: { email: string }) {
  const ready = useReady();
  const [sending, setSending] = useState(false);
  const [email, setEmail] = useState(given);
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (sent) heading.current?.focus();
  }, [sent]);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const address = String(new FormData(e.currentTarget).get('email') ?? '');
    setEmail(address);
    setProblem('');
    setSending(true);
    const answer = await post('/request-password-reset', { email: address });
    setSending(false);
    if (answer.ok) return setSent(true);
    setProblem(
      answer.status === 429
        ? TOO_MANY
        : answer.status >= 400 && answer.status < 500
          ? 'Check the email address and try again.'
          : NOT_NOW,
    );
  };

  if (sent)
    return (
      <>
        <div role="status" className="grid gap-2">
          <h1 ref={heading} tabIndex={-1}>
            Check your email
          </h1>
          <p className="text-muted-foreground">
            If <strong>{email}</strong> has an account, we have sent it a link to choose a new
            password.
          </p>
        </div>
        <p>
          The link works once and expires in an hour. Until you use it, your password stays as it
          is.
        </p>
        <p className="text-sm text-muted-foreground">
          Nothing after a few minutes? Look in your spam folder, or{' '}
          <a href="/sign-in">ask for a sign-in link</a> instead.
        </p>
      </>
    );

  return (
    <>
      <div className="grid gap-2">
        <h1>Reset your password</h1>
        <p className="text-muted-foreground">
          Enter your account&rsquo;s email address and we send a link to choose a new password. An
          account that has only used sign-in links gets its first password this way.
        </p>
      </div>
      <form method="post" onSubmit={submit} className="grid gap-4">
        <EmailField defaultValue={given} />
        <div>
          <Button type="submit" disabled={!ready || sending}>
            {sending ? 'Sending…' : 'Email me a reset link'}
          </Button>
        </div>
        {problem && <Notice kind="error">{problem}</Notice>}
      </form>
      <p className="text-sm text-muted-foreground">
        Remembered it? <a href="/sign-in">Back to sign in</a>.
      </p>
    </>
  );
}

/** Step two, from the emailed link: the new password. `spent`: the link can no longer be used. */
export function ChoosePassword({ token, spent: wasSpent }: { token: string; spent: boolean }) {
  const ready = useReady();
  const [saving, setSaving] = useState(false);
  const [spent, setSpent] = useState(wasSpent);
  const [problem, setProblem] = useState({ words: '', password: false });
  const password = useRef<HTMLInputElement>(null);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setProblem({ words: '', password: false });
    setSaving(true);
    const answer = await post('/reset-password', {
      token,
      newPassword: new FormData(e.currentTarget).get('password'),
    });
    if (answer.ok) {
      window.location.assign('/sign-in?said=reset');
      return;
    }
    setSaving(false);
    const weak = passwordProblem(answer);
    if (weak) {
      setProblem({ words: weak, password: true });
      password.current?.focus();
    } else if (answer.status === 429) setProblem({ words: TOO_MANY, password: false });
    // Any other refusal is about the link: used, expired, or never the service's own.
    else if (answer.status >= 400 && answer.status < 500) setSpent(true);
    else setProblem({ words: NOT_NOW, password: false });
  };

  if (spent)
    return (
      <>
        <div className="grid gap-2">
          <h1>This reset link has expired</h1>
          <p role="alert" className="text-muted-foreground">
            A reset link works once, for an hour. Your password has not been changed by this one.
          </p>
        </div>
        <p>
          <a href="/reset-password">Ask for a new reset link</a>, or{' '}
          <a href="/sign-in">go back to sign in</a>.
        </p>
      </>
    );

  return (
    <>
      <div className="grid gap-2">
        <h1>Choose a new password</h1>
        <p className="text-muted-foreground">
          Saving it signs you out everywhere else. You then sign in with the new password.
        </p>
      </div>
      <form method="post" onSubmit={submit} className="grid gap-4">
        <PasswordField
          ref={password}
          label="New password"
          autoComplete="new-password"
          minLength={10}
          maxLength={128}
          autoFocus
          hint="At least 10 characters. A few unrelated words work well."
          problem={problem.password ? 'reset-problem' : ''}
        />
        <div>
          <Button type="submit" disabled={!ready || saving}>
            {saving ? 'Saving…' : 'Save password'}
          </Button>
        </div>
        {problem.words && (
          <Notice kind="error" id="reset-problem">
            {problem.words}
          </Notice>
        )}
      </form>
    </>
  );
}

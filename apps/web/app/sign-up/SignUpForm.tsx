'use client';

import { useEffect, useRef, useState } from 'react';
import { Notice } from '../../components/notice';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import {
  EmailField,
  PasswordField,
  TOO_MANY,
  passwordProblem,
  post,
  useReady,
} from '../sign-in/fields';

const NOT_NOW = 'Could not create the account right now. Try again in a moment.';
const REFUSED = 'The account could not be created. Check the email address and try again.';

export default function SignUpForm({ next }: { next: string }) {
  const ready = useReady();
  const [sending, setSending] = useState(false);
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  // What is wrong, and whether it is the password: the field is then marked and described by it.
  const [problem, setProblem] = useState({ words: '', password: false });
  const heading = useRef<HTMLHeadingElement>(null);
  const password = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (sent) heading.current?.focus();
  }, [sent]);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const address = String(form.get('email') ?? '');
    setEmail(address);
    setProblem({ words: '', password: false });
    setSending(true);
    const answer = await post('/sign-up/email', {
      name: form.get('name'),
      email: address,
      password: form.get('password'),
      callbackURL: next,
    });
    setSending(false);
    if (answer.ok) return setSent(true);
    const weak = passwordProblem(answer);
    setProblem({
      words:
        weak ||
        (answer.status === 429
          ? TOO_MANY
          : answer.status >= 400 && answer.status < 500
            ? REFUSED
            : NOT_NOW),
      password: Boolean(weak),
    });
    if (weak) password.current?.focus();
  };

  if (sent)
    return (
      <>
        <div role="status" className="grid gap-2">
          <h1 ref={heading} tabIndex={-1}>
            Check your email
          </h1>
          <p className="text-muted-foreground">
            We have written to <strong>{email}</strong>.
          </p>
        </div>
        <p>
          If the address may join, the email has a link that confirms it and signs you in. The link
          expires in an hour. If it has no invitation yet, it is now on the waitlist, and we email
          you when the invitation is ready. If it already has an account, the email says how to sign
          in.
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
        <h1>Create your account</h1>
        <p className="text-muted-foreground">
          Write LaTeX papers on the page itself. Already sign in with an emailed link? Then you have
          an account: choose <a href="/reset-password">Forgot password?</a> to give it a password.
        </p>
      </div>
      <form method="post" onSubmit={submit} className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="name">Name</Label>
          <Input
            id="name"
            name="name"
            required
            maxLength={100}
            autoComplete="name"
            aria-describedby="name-hint"
          />
          <p id="name-hint" className="text-sm text-muted-foreground">
            Shown to co-authors beside your comments and edits.
          </p>
        </div>
        <EmailField />
        <PasswordField
          ref={password}
          autoComplete="new-password"
          minLength={10}
          maxLength={128}
          hint="At least 10 characters. A few unrelated words work well."
          problem={problem.password ? 'sign-up-problem' : ''}
        />
        <div>
          <Button type="submit" disabled={!ready || sending}>
            {sending ? 'Creating…' : 'Create account'}
          </Button>
        </div>
        {problem.words && (
          <Notice kind="error" id="sign-up-problem">
            {problem.words}
          </Notice>
        )}
      </form>
      <p className="text-sm text-muted-foreground">
        Have an account?{' '}
        <a href={`/sign-in${next === '/projects' ? '' : `?next=${encodeURIComponent(next)}`}`}>
          Sign in
        </a>
        .
      </p>
    </>
  );
}

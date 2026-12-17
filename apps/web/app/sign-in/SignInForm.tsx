'use client';

import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Notice } from '../../components/notice';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';

const UNSENT =
  'The link could not be sent: the email service did not answer. Try again in a few minutes.';
const REFUSED = 'The link could not be sent. Check the address and try again in a minute.';
const BAD_CODE = "That code didn't work. Check it, or send a new one.";
const RESEND_COOLDOWN_MS = 30_000;

async function postMagicLink(address: string, next: string) {
  // Given up on above the server's own limit, so that normally its answer comes first. A timer
  // and not AbortSignal.timeout, so that a test's clock moves it like any other.
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), 40_000);
  const res = await fetch('/api/auth/sign-in/magic-link', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    // A link that is used again, or has expired, comes back to this page with a message.
    body: JSON.stringify({
      email: address,
      callbackURL: next,
      errorCallbackURL: `/sign-in?next=${encodeURIComponent(next)}`,
    }),
    signal: giveUp.signal,
  })
    .catch(() => null)
    .finally(() => clearTimeout(timer));
  // A refusal (too many links to one address, or not an address) says so with a 4xx. The mail
  // service not answering is the server's fault, and is said to be.
  const why =
    res?.status === 429
      ? String(((await res.json().catch(() => null)) as { message?: unknown })?.message ?? '')
      : '';
  return {
    ok: Boolean(res?.ok),
    kind: (res?.ok ? 'sent' : res && res.status < 500 ? 'refused' : 'unsent') as
      'sent' | 'refused' | 'unsent',
    why,
  };
}

export default function SignInForm({ next, children }: { next: string; children?: ReactNode }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'refused' | 'unsent'>('idle');
  // What the server said when it refused for want of room (429): said as it was said.
  const [why, setWhy] = useState('');
  const [email, setEmail] = useState('');
  // Before the page's script has started the form would be sent as a plain GET, and nothing
  // would read the field: the button waits for the script.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  // Second step ("Check your email"): 6-digit code verification and 30 s resend cooldown.
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [codeError, setCodeError] = useState('');
  const [resending, setResending] = useState(false);
  const [resendError, setResendError] = useState('');
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(0);

  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const stepRef = useRef(state);
  stepRef.current = state;
  const returningRef = useRef(false);
  const verifyingRef = useRef(false);
  const otpAbortRef = useRef<AbortController | null>(null);

  const cooldown = resendAt > now ? Math.ceil((resendAt - now) / 1_000) : 0;

  useEffect(() => {
    if (resendAt <= 0) return;
    const tick = () => {
      const current = Date.now();
      setNow(current);
      if (current >= resendAt) setResendAt(0);
    };
    const id = setInterval(tick, 1_000);
    return () => clearInterval(id);
  }, [resendAt]);

  useEffect(() => {
    if (state === 'sent') {
      codeRef.current?.focus();
    } else if (returningRef.current) {
      returningRef.current = false;
      emailRef.current?.focus();
    }
  }, [state]);

  const startCooldown = () => {
    const started = Date.now();
    setNow(started);
    setResendAt(started + RESEND_COOLDOWN_MS);
  };

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // The field itself, not state: text typed or filled before the script started is in it.
    const address = String(new FormData(e.currentTarget).get('email') ?? '');
    setEmail(address);
    setState('sending');
    const result = await postMagicLink(address, next);
    setWhy(result.why);
    if (result.ok) {
      setCode('');
      setCodeError('');
      setResendError('');
      startCooldown();
      setState('sent');
    } else {
      setState(result.kind);
    }
  };

  const verifyCode = async (otp: string) => {
    if (verifyingRef.current) return;
    if (!/^[0-9]{6}$/.test(otp)) {
      setCodeError(BAD_CODE);
      codeRef.current?.focus();
      return;
    }
    verifyingRef.current = true;
    setVerifying(true);
    setCodeError('');
    const giveUp = new AbortController();
    otpAbortRef.current = giveUp;
    const timer = setTimeout(() => giveUp.abort(), 40_000);
    const res = await fetch('/api/auth/sign-in/email-otp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, otp }),
      signal: giveUp.signal,
    })
      .catch(() => null)
      .finally(() => {
        clearTimeout(timer);
        if (otpAbortRef.current === giveUp) otpAbortRef.current = null;
      });
    if (stepRef.current !== 'sent') return;
    if (res?.ok) {
      const target = next.startsWith('/') && !next.startsWith('//') ? next : '/projects';
      window.location.assign(target);
      return;
    }
    const serverMessage =
      res?.status === 429
        ? String(((await res.json().catch(() => null)) as { message?: unknown })?.message ?? '')
        : '';
    if (stepRef.current !== 'sent') return;
    verifyingRef.current = false;
    setVerifying(false);
    if (res?.status === 429) {
      setCodeError(serverMessage || BAD_CODE);
    } else if (res && res.status < 500) {
      setCodeError(BAD_CODE);
    } else {
      setCodeError('Could not verify the code right now. Try again in a moment.');
    }
    codeRef.current?.focus();
  };

  const submitCode = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void verifyCode(code);
  };

  const pasteCode = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const digits = e.clipboardData.getData('text').replace(/\D/g, '');
    if (digits.length !== 6) return;
    e.preventDefault();
    setCode(digits);
    setCodeError('');
    void verifyCode(digits);
  };

  const resend = async () => {
    if (resending || cooldown > 0) return;
    setResending(true);
    setResendError('');
    const result = await postMagicLink(email, next);
    if (stepRef.current !== 'sent') return;
    setResending(false);
    if (result.ok) {
      startCooldown();
    } else {
      setResendError(result.kind === 'refused' ? result.why || REFUSED : UNSENT);
    }
  };

  const useDifferentEmail = () => {
    otpAbortRef.current?.abort();
    verifyingRef.current = false;
    returningRef.current = true;
    setVerifying(false);
    setResending(false);
    setCode('');
    setCodeError('');
    setResendError('');
    setResendAt(0);
    setWhy('');
    setState('idle');
  };

  if (state === 'sent') {
    return (
      <>
        <div role="status" className="grid gap-2">
          <h1>Check your email</h1>
          <p>
            We sent a sign-in link and a 6-digit code to <strong>{email}</strong>. The link and code
            work once and expire in 15 minutes.
          </p>
        </div>
        <form onSubmit={submitCode} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="code">6-digit code</Label>
            <Input
              ref={codeRef}
              id="code"
              name="otp"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              readOnly={verifying}
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                if (codeError) setCodeError('');
              }}
              onPaste={pasteCode}
              aria-invalid={codeError ? true : undefined}
              aria-describedby={codeError ? 'code-error' : undefined}
              className="font-mono tracking-[0.2em] tabular-nums"
            />
          </div>
          <div>
            <Button type="submit" className="w-full" disabled={verifying}>
              {verifying ? 'Signing in…' : 'Sign in'}
            </Button>
            <div aria-live="polite">
              {codeError && (
                <Notice kind="error" live="off" id="code-error" className="mt-3">
                  {codeError}
                </Notice>
              )}
            </div>
          </div>
        </form>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              className="whitespace-normal text-center"
              disabled={resending || cooldown > 0}
              onClick={resend}
            >
              {resending ? 'Sending…' : cooldown > 0 ? `Send again in ${cooldown}s` : 'Send again'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="whitespace-normal text-center"
              onClick={useDifferentEmail}
            >
              Use a different email
            </Button>
          </div>
          {resendError && (
            <Notice kind="error" live="polite" className="mt-3">
              {resendError}
            </Notice>
          )}
        </div>
      </>
    );
  }

  const refused = why || REFUSED;
  return (
    <>
      <h1>Sign in to PaperWeave</h1>
      <p className="text-muted-foreground">
        Write LaTeX papers on the page itself. Invite-only beta: if you aren&apos;t invited yet,
        we&apos;ll add you to the waitlist.
      </p>
      {children}
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="email">Email address</Label>
          <Input
            ref={emailRef}
            id="email"
            type="email"
            name="email"
            required
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            defaultValue={email}
          />
        </div>
        <Button type="submit" disabled={!ready || state === 'sending'}>
          {state === 'sending' ? 'Sending…' : 'Email me a sign-in link'}
        </Button>
        {state === 'unsent' && <Notice kind="error">{UNSENT}</Notice>}
        {state === 'refused' && <Notice kind="error">{refused}</Notice>}
      </form>
    </>
  );
}

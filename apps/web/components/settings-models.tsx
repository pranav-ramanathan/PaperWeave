'use client';

import { useEffect, useId, useState } from 'react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

export type ModelProvider = 'anthropic' | 'openrouter';

export type ModelConnection = {
  provider: ModelProvider;
  last4: string;
  status: 'ok' | 'invalid';
  validatedAt: string | null;
};

export function parseModelConnections(value: unknown): ModelConnection[] | null {
  if (!Array.isArray(value)) return null;
  const out: ModelConnection[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    if (raw.provider !== 'anthropic' && raw.provider !== 'openrouter') continue;
    if (raw.status !== 'ok' && raw.status !== 'invalid') continue;
    out.push({
      provider: raw.provider,
      last4: typeof raw.last4 === 'string' ? raw.last4 : '',
      status: raw.status,
      validatedAt: typeof raw.validatedAt === 'string' ? raw.validatedAt : null,
    });
  }
  return out;
}

export function formatConnectionStatus(conn: Pick<ModelConnection, 'last4'>): string {
  return conn.last4 ? `Connected · ends in ${conn.last4}` : 'Connected';
}

function readErrorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    if (typeof record.message === 'string' && record.message.trim()) return record.message;
    if (typeof record.error === 'string' && record.error.trim()) return record.error;
  }
  return fallback;
}

// A line of the list: the account, leaders, then how it stands and what can be done about it.
const ROW = 'flex flex-wrap items-baseline gap-x-3 gap-y-0.5';
const NAME = 'font-roman text-[1.1875rem] leading-snug';
// Something went wrong: said as text, with a rule at its left. Not a tinted box.
const PROBLEM = 'border-l-2 border-destructive pl-3 text-sm text-destructive';

export function SettingsModels() {
  const headingId = useId();
  const anthropicKeyId = useId();

  const [connections, setConnections] = useState<ModelConnection[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [savingAnthropic, setSavingAnthropic] = useState(false);
  const [anthropicError, setAnthropicError] = useState('');
  const [removingProvider, setRemovingProvider] = useState<ModelProvider | null>(null);
  const [removeError, setRemoveError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch('/api/models', {
          cache: 'no-store',
          signal: controller.signal,
        });
        const parsed = res.ok ? parseModelConnections(await res.json().catch(() => null)) : null;
        if (parsed) setConnections(parsed);
        else
          setLoadError(
            res.status === 401
              ? 'Sign in again to manage AI accounts.'
              : 'Could not load connected AI accounts.',
          );
      } catch (err) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setLoadError('Could not load connected AI accounts.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, []);

  const anthropic = connections.find((c) => c.provider === 'anthropic') ?? null;
  const openrouter = connections.find((c) => c.provider === 'openrouter') ?? null;

  // Both mutations return a snapshot of all accounts. Keep their responses in order.
  const changing = savingAnthropic || removingProvider !== null;

  const handleSaveAnthropic = async () => {
    const trimmed = apiKey.trim();
    if (!trimmed || changing) return;

    setSavingAnthropic(true);
    setAnthropicError('');
    setRemoveError('');
    try {
      const res = await fetch('/api/models/anthropic', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ apiKey: trimmed }),
      });
      const body = (await res.json().catch(() => null)) as unknown;
      if (!res.ok) {
        setAnthropicError(
          readErrorMessage(body, 'Could not verify this API key. Check the key and try again.'),
        );
        return;
      }
      const parsed = parseModelConnections(body);
      if (parsed) setConnections(parsed);
      setApiKey('');
    } catch {
      setAnthropicError('Could not verify this API key. Check your connection and try again.');
    } finally {
      setSavingAnthropic(false);
    }
  };

  const handleRemove = async (provider: ModelProvider) => {
    if (changing) return;

    setRemovingProvider(provider);
    setRemoveError('');
    setAnthropicError('');
    try {
      const res = await fetch(`/api/models/${provider}`, {
        method: 'DELETE',
      });
      const body = (await res.json().catch(() => null)) as unknown;
      if (!res.ok) {
        setRemoveError(readErrorMessage(body, 'Could not remove this AI account. Try again.'));
        return;
      }
      const parsed = parseModelConnections(body);
      if (parsed) {
        setConnections(parsed);
      } else {
        setConnections((prev) => prev.filter((item) => item.provider !== provider));
      }
    } catch {
      setRemoveError('Could not remove this AI account. Check your connection and try again.');
    } finally {
      setRemovingProvider(null);
    }
  };

  const showAnthropicInput = !anthropic || anthropic.status === 'invalid';

  const removeButton = (provider: ModelProvider) => (
    <Button
      type="button"
      variant="link"
      size="sm"
      className="px-0"
      disabled={changing}
      onClick={() => void handleRemove(provider)}
    >
      {removingProvider === provider ? 'Removing…' : 'Remove'}
    </Button>
  );
  const stopped = (
    <p role="alert" className={PROBLEM}>
      This key stopped working. Add a new one.
    </p>
  );

  return (
    <section aria-labelledby={headingId} className="grid scroll-mt-12 gap-3 sm:scroll-mt-2">
      <h3 id={headingId} tabIndex={-1} className="sheet-subsection outline-none">
        AI models
      </h3>
      <p className="max-w-[34rem] text-sm leading-normal text-foreground">
        Use your own AI account so the assistant runs on it and you pay the provider directly.
        Claude Pro and ChatGPT Plus subscriptions can&apos;t be connected; use an API key or
        OpenRouter.
      </p>

      {loadError && (
        <p role="alert" className={PROBLEM}>
          {loadError}
        </p>
      )}

      {removeError && (
        <p role="alert" className={PROBLEM}>
          {removeError}
        </p>
      )}

      {loadError ? null : loading ? (
        <p className="sheet-note" role="status">
          Checking connected accounts…
        </p>
      ) : (
        /* The accounts, ruled as a table is: a heavy rule above and below, none between. */
        <div className="mt-1 grid gap-5 border-y-[1.5px] border-ink py-4">
          <div role="group" aria-label="Anthropic" className="grid gap-1.5">
            <div className={ROW}>
              <span className={NAME}>Anthropic</span>
              <span className="leaders max-sm:hidden" aria-hidden="true" />
              {anthropic?.status === 'ok' ? (
                <>
                  <span className="text-sm">{formatConnectionStatus(anthropic)}</span>
                  {removeButton('anthropic')}
                </>
              ) : anthropic?.status === 'invalid' ? (
                removeButton('anthropic')
              ) : (
                <span className="caps text-muted-foreground">not connected</span>
              )}
            </div>
            <p className="sheet-note">Claude, on your own key. The assistant tries it first.</p>

            {anthropic?.status === 'invalid' && stopped}

            {showAnthropicInput && (
              <div className="grid gap-2">
                <Label htmlFor={anthropicKeyId} className="sr-only">
                  Anthropic API key
                </Label>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
                  <Input
                    id={anthropicKeyId}
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Paste your API key"
                    value={apiKey}
                    disabled={savingAnthropic}
                    aria-invalid={Boolean(anthropicError) || undefined}
                    aria-describedby={anthropicError ? `${anthropicKeyId}-error` : undefined}
                    className="min-w-[12rem] flex-1"
                    onChange={(e) => {
                      setApiKey(e.target.value);
                      if (anthropicError) setAnthropicError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        void handleSaveAnthropic();
                      }
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={changing || !apiKey.trim()}
                    onClick={() => void handleSaveAnthropic()}
                  >
                    {savingAnthropic ? 'Checking…' : 'Save'}
                  </Button>
                </div>

                {anthropicError && (
                  <p id={`${anthropicKeyId}-error`} role="alert" className={PROBLEM}>
                    {anthropicError}
                  </p>
                )}

                <p className="sheet-note">
                  <a
                    href="https://console.anthropic.com/settings/keys"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="sheet-link"
                  >
                    Get an Anthropic API key
                  </a>
                </p>
              </div>
            )}
          </div>

          <div role="group" aria-label="OpenRouter" className="grid gap-1.5">
            <div className={ROW}>
              <span className={NAME}>OpenRouter</span>
              <span className="leaders max-sm:hidden" aria-hidden="true" />
              {openrouter?.status === 'ok' ? (
                <>
                  <span className="text-sm">{formatConnectionStatus(openrouter)}</span>
                  {removeButton('openrouter')}
                </>
              ) : (
                <>
                  {changing ? (
                    <Button type="button" variant="link" size="sm" className="px-0" disabled>
                      Connect OpenRouter
                    </Button>
                  ) : (
                    <Button asChild variant="link" size="sm" className="px-0">
                      <a href="/api/models/openrouter/start">Connect OpenRouter</a>
                    </Button>
                  )}
                  {openrouter?.status === 'invalid' && removeButton('openrouter')}
                </>
              )}
            </div>
            <p className="sheet-note">
              OpenRouter gives one key for Claude, GPT and Gemini models.
            </p>

            {openrouter?.status === 'invalid' && stopped}
          </div>
        </div>
      )}

      <p className="sheet-note max-w-[34rem]">
        The assistant can send your selection, surrounding text, recent messages and paper context.
        It uses your working Anthropic key first, then OpenRouter, then PaperWeave&apos;s account if
        available. Your own account is subject to your agreement with the provider.
      </p>
    </section>
  );
}

export default SettingsModels;

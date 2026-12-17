'use client';

import { Check, ExternalLink, KeyRound, TriangleAlert } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Separator } from './ui/separator';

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

  return (
    <section aria-labelledby={headingId} className="grid gap-3 pt-1">
      <Separator />

      <div className="grid gap-1">
        <div className="flex items-center gap-1.5">
          <KeyRound className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <h3 id={headingId} className="text-sm font-[600] text-foreground">
            AI models
          </h3>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Use your own AI account so the assistant runs on it and you pay the provider directly.
          Claude Pro and ChatGPT Plus subscriptions can&apos;t be connected; use an API key or
          OpenRouter.
        </p>
      </div>

      <p className="rounded-md border border-border bg-muted/30 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        The assistant can send your selection, surrounding text, recent messages and paper context.
        It uses your working Anthropic key first, then OpenRouter, then PaperWeave&apos;s account if
        available. Your own account is subject to your agreement with the provider.
      </p>

      {loadError && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {loadError}
        </p>
      )}

      {removeError && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {removeError}
        </p>
      )}

      {loadError ? null : loading ? (
        <p className="text-xs text-muted-foreground" role="status">
          Checking connected accounts…
        </p>
      ) : (
        <div className="grid gap-2.5">
          {/* Row 1: Anthropic */}
          <div
            role="group"
            aria-label="Anthropic"
            className="grid gap-2 rounded-lg border border-border bg-card p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-[550] text-foreground">Anthropic</span>
              {anthropic?.status === 'ok' && (
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="ok" className="max-w-full whitespace-normal">
                    <Check aria-hidden="true" />
                    <span>{formatConnectionStatus(anthropic)}</span>
                  </Badge>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={changing}
                    onClick={() => void handleRemove('anthropic')}
                  >
                    {removingProvider === 'anthropic' ? 'Removing…' : 'Remove'}
                  </Button>
                </div>
              )}
              {anthropic?.status === 'invalid' && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={changing}
                  onClick={() => void handleRemove('anthropic')}
                >
                  {removingProvider === 'anthropic' ? 'Removing…' : 'Remove'}
                </Button>
              )}
            </div>

            {anthropic?.status === 'invalid' && (
              <p
                role="alert"
                className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
              >
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>This key stopped working. Add a new one.</span>
              </p>
            )}

            {showAnthropicInput && (
              <div className="grid gap-2">
                <Label htmlFor={anthropicKeyId} className="sr-only">
                  Anthropic API key
                </Label>
                <div className="flex flex-wrap items-center gap-2">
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
                    size="sm"
                    disabled={changing || !apiKey.trim()}
                    onClick={() => void handleSaveAnthropic()}
                  >
                    {savingAnthropic ? 'Checking…' : 'Save'}
                  </Button>
                </div>

                {anthropicError && (
                  <p
                    id={`${anthropicKeyId}-error`}
                    role="alert"
                    className="rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
                  >
                    {anthropicError}
                  </p>
                )}

                <div>
                  <a
                    href="https://console.anthropic.com/settings/keys"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-primary underline underline-offset-4 hover:no-underline"
                  >
                    <span>Get an Anthropic API key</span>
                    <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                  </a>
                </div>
              </div>
            )}
          </div>

          {/* Row 2: OpenRouter */}
          <div
            role="group"
            aria-label="OpenRouter"
            className="grid gap-2 rounded-lg border border-border bg-card p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-[550] text-foreground">OpenRouter</span>
              {openrouter?.status === 'ok' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="ok" className="max-w-full whitespace-normal">
                    <Check aria-hidden="true" />
                    <span>{formatConnectionStatus(openrouter)}</span>
                  </Badge>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={changing}
                    onClick={() => void handleRemove('openrouter')}
                  >
                    {removingProvider === 'openrouter' ? 'Removing…' : 'Remove'}
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {changing ? (
                    <Button type="button" variant="outline" size="sm" disabled>
                      Connect OpenRouter
                    </Button>
                  ) : (
                    <Button asChild variant="outline" size="sm">
                      <a href="/api/models/openrouter/start">Connect OpenRouter</a>
                    </Button>
                  )}
                  {openrouter?.status === 'invalid' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={changing}
                      onClick={() => void handleRemove('openrouter')}
                    >
                      {removingProvider === 'openrouter' ? 'Removing…' : 'Remove'}
                    </Button>
                  )}
                </div>
              )}
            </div>

            {openrouter?.status === 'invalid' && (
              <p
                role="alert"
                className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
              >
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>This key stopped working. Add a new one.</span>
              </p>
            )}

            <p className="text-xs leading-relaxed text-muted-foreground">
              OpenRouter gives one key for Claude, GPT and Gemini models.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

export default SettingsModels;

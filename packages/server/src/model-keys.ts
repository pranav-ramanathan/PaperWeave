import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Db } from './db.ts';
import { AppError } from './errors.ts';

export type ModelProvider = 'anthropic' | 'openrouter';

export const redactModelError = (message: string) =>
  message.replace(/sk-(ant-|or-)?[A-Za-z0-9_-]+/g, '[redacted]');

const unavailable = () => new AppError('unavailable', 'Model keys are not available.');

// ponytail: one KEK; per-credential DEKs + KMS if keys ever leave this server
function encryptionKey() {
  const encoded = process.env.MODEL_KEYS_KEK ?? '';
  const version = process.env.MODEL_KEYS_KEK_VERSION || '1';
  const key = Buffer.from(encoded, 'base64');
  if (
    key.length !== 32 ||
    key.toString('base64') !== encoded ||
    !/^[1-9]\d*$/.test(version) ||
    Number(version) > 2147483647
  )
    throw unavailable();
  return { key, version: Number(version) };
}

/** Times in an hour one person may have a provider asked about a credential they supplied. */
export const KEY_CHECKS_PER_HOUR = 20;

/**
 * Count one such asking (saving a key, exchanging an OpenRouter code), or refuse it. Counted
 * before asking, so that a check that fails still counts. One statement: requests at the very
 * same moment may pass the limit together, by a few.
 */
export async function reserveKeyCheck(db: Db, userId: string) {
  const { rowCount } = await db.query(
    `insert into model_key_checks (user_id)
     select $1::uuid where (select count(*) from model_key_checks
       where user_id = $1 and created_at > now() - interval '1 hour') < $2`,
    [userId, KEY_CHECKS_PER_HOUR],
  );
  if (!rowCount)
    throw new AppError(
      'conflict',
      'You have checked API keys too many times in the last hour. Try again in a little while.',
    );
}

export async function saveKey(db: Db, userId: string, provider: ModelProvider, apiKey: unknown) {
  if (typeof apiKey !== 'string' || !/^[!-~]{5,1024}$/.test(apiKey))
    throw new AppError('invalid_input', 'Enter a valid API key.');
  const { key, version } = encryptionKey();
  const anthropic = provider === 'anthropic';
  const response = await fetch(
    anthropic ? 'https://api.anthropic.com/v1/models' : 'https://openrouter.ai/api/v1/key',
    {
      headers: anthropic
        ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
        : { Authorization: `Bearer ${apiKey}` },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    },
  ).catch(() => null);
  await response?.body?.cancel().catch(() => {});
  if (response?.status === 401 || response?.status === 403)
    throw new AppError('invalid_input', 'The provider rejected this API key.');
  if (!response?.ok) throw new AppError('unavailable', 'Could not verify the API key. Try again.');

  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${userId}|${provider}`));
  const ciphertext = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()]);
  await db.query(
    `insert into model_credentials (user_id, provider, last4, ciphertext, iv, tag, kek_version)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (user_id, provider) do update set
       id = excluded.id, last4 = excluded.last4, ciphertext = excluded.ciphertext,
       iv = excluded.iv, tag = excluded.tag, kek_version = excluded.kek_version,
       status = 'ok', validated_at = now()`,
    [userId, provider, apiKey.slice(-4), ciphertext, iv, cipher.getAuthTag(), version],
  );
}

export async function listKeys(db: Db, userId: string) {
  const { rows } = await db.query<{
    provider: ModelProvider;
    last4: string;
    status: 'ok' | 'invalid';
    validatedAt: Date;
  }>(
    `select provider, last4, status, validated_at as "validatedAt"
     from model_credentials where user_id = $1 order by provider`,
    [userId],
  );
  return rows;
}

export async function deleteKey(db: Db, userId: string, provider: ModelProvider) {
  await db.query('delete from model_credentials where user_id = $1 and provider = $2', [
    userId,
    provider,
  ]);
}

/** Server only. Without a preference, Anthropic sorts first. */
export async function getKey(db: Db, userId: string, provider?: ModelProvider) {
  const {
    rows: [row],
  } = await db.query<{
    id: string;
    provider: ModelProvider;
    ciphertext: Buffer;
    iv: Buffer;
    tag: Buffer;
    kek_version: number;
  }>(
    `select id, provider, ciphertext, iv, tag, kek_version from model_credentials
     where user_id = $1 and status = 'ok' and ($2::text is null or provider = $2)
     order by provider limit 1`,
    [userId, provider ?? null],
  );
  if (!row) return null;
  const { key, version } = encryptionKey();
  if (row.kek_version !== version) throw unavailable();
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, row.iv, { authTagLength: 16 });
    decipher.setAAD(Buffer.from(`${userId}|${row.provider}`));
    decipher.setAuthTag(row.tag);
    const apiKey = Buffer.concat([decipher.update(row.ciphertext), decipher.final()]).toString(
      'utf8',
    );
    return { id: row.id, provider: row.provider, apiKey };
  } catch {
    throw unavailable();
  }
}

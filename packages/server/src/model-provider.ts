import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type pg from 'pg';
import { z } from 'zod';
import { type Db, transaction } from './db.ts';
import { AppError } from './errors.ts';
import { getKey } from './model-keys.ts';
import { familySql } from './projects.ts';

export const ANTHROPIC_MODEL = 'claude-opus-5-5';
const OPENROUTER_MODEL = 'anthropic/claude-sonnet-5.5';
const PER_USER_PER_HOUR = 60;

type Target =
  | { source: 'your-anthropic' | 'paperweave'; client: Anthropic; credentialId?: string }
  | { source: 'your-openrouter'; apiKey: string; credentialId: string };
export type ModelSource = Target['source'];

export async function resolveProvider(
  db: Db,
  userId: string,
  deployment = process.env.MODEL_PROVIDER,
): Promise<Target | null> {
  const key = await getKey(db, userId);
  if (key?.provider === 'openrouter')
    return { source: 'your-openrouter', apiKey: key.apiKey, credentialId: key.id };
  if (key) {
    const client = new Anthropic({
      apiKey: key.apiKey,
      baseURL: 'https://api.anthropic.com',
      logLevel: 'off',
      fetchOptions: { cache: 'no-store', redirect: 'error' },
    });
    return { source: 'your-anthropic', client, credentialId: key.id };
  }
  if (deployment !== 'anthropic') return null;
  const client = new Anthropic({ logLevel: 'off' });
  return client.apiKey ? { source: 'paperweave', client } : null;
}

/** Count failed attempts too. Hold the two locks only until the request has a slot. */
export function reserveModelRequest(
  pool: pg.Pool,
  userId: string,
  projectId: string,
  target: Target | null,
  perHour: number,
) {
  return transaction(pool, async (db) => {
    await db.query(
      `select 1 from "user" u, projects p
       where u.id = $2 and p.id = (select coalesce(parent_id, id) from projects where id = $1)
       for no key update of u, p`,
      [projectId, userId],
    );
    const {
      rows: [recent],
    } = await db.query(
      `select
         (select count(*) from model_requests where project_id in ${familySql('$1')}
           and created_at > now() - interval '1 hour')::int as paper,
         (select count(*) from model_requests where user_id = $2
           and created_at > now() - interval '1 hour')::int as mine`,
      [projectId, userId],
    );
    if (recent.paper >= perHour)
      throw new AppError(
        'conflict',
        `This paper has asked for ${perHour} model requests in the last hour. Try again in a little while.`,
      );
    if (recent.mine >= PER_USER_PER_HOUR)
      throw new AppError(
        'conflict',
        `You have made ${PER_USER_PER_HOUR} model requests in the last hour. Try again in a little while.`,
      );
    const router = target?.source === 'your-openrouter';
    const result = await db.query<{ id: string }>(
      `insert into model_requests (project_id, user_id, provider, model)
       values ($1, $2, $3, $4) returning id`,
      [
        projectId,
        userId,
        router ? 'openrouter' : 'anthropic',
        router ? OPENROUTER_MODEL : ANTHROPIC_MODEL,
      ],
    );
    return result.rows[0].id;
  });
}

type Prompt = {
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
};

const completion = z.object({
  model: z.string().min(1).max(200),
  choices: z.array(
    z.object({ message: z.object({ content: z.string() }), finish_reason: z.string() }),
  ),
  usage: z
    .object({ prompt_tokens: z.int().nonnegative(), completion_tokens: z.int().nonnegative() })
    .optional(),
});

async function generate<S extends z.ZodObject>(
  target: Target,
  schema: S,
  { system, messages }: Prompt,
) {
  if (target.source === 'your-openrouter') {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${target.apiKey}`, 'Content-Type': 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
      body: JSON.stringify({
        model: OPENROUTER_MODEL,
        provider: { data_collection: 'deny' },
        max_tokens: 16000,
        messages: [{ role: 'system', content: system }, ...messages],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'paperweave', strict: true, schema: z.toJSONSchema(schema) },
        },
      }),
    });
    if (!response.ok) throw response;
    const { model, choices, usage } = completion.parse(await response.json());
    if (choices[0]?.finish_reason !== 'stop')
      throw new AppError('unavailable', 'The model did not finish. Try a shorter request.');
    return {
      output: schema.parse(JSON.parse(choices[0].message.content)),
      model,
      input: usage?.prompt_tokens,
      outputTokens: usage?.completion_tokens,
    };
  }
  const response = await target.client.beta.messages.parse({
    model: ANTHROPIC_MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system,
    output_config: { effort: 'medium', format: betaZodOutputFormat(schema) },
    messages,
  });
  if (response.stop_reason === 'refusal')
    throw new AppError('unavailable', 'The model declined to answer this request.');
  if (response.stop_reason === 'max_tokens' || !response.parsed_output)
    throw new AppError('unavailable', 'The model did not finish. Try a shorter request.');
  return {
    output: response.parsed_output,
    model: response.model,
    input: response.usage.input_tokens,
    outputTokens: response.usage.output_tokens,
  };
}

export async function askModel<S extends z.ZodObject>(
  db: Db,
  requestId: string,
  target: Target,
  schema: S,
  prompt: Prompt,
): Promise<{ output: z.infer<S>; model: string }> {
  const result = await generate(target, schema, prompt).catch(async (error: unknown) => {
    if (error instanceof AppError) throw error;
    const status =
      error instanceof Response || error instanceof Anthropic.APIError ? error.status : undefined;
    if (status === 401 && target.credentialId) {
      // Replacement keys have a new ID, so a late failure cannot invalidate the new key.
      await db.query("update model_credentials set status = 'invalid' where id = $1", [
        target.credentialId,
      ]);
      throw new AppError(
        'unavailable',
        'The provider rejected your API key. Reconnect it in settings.',
      );
    }
    if (status === 429)
      throw new AppError('unavailable', 'The model is busy. Try again in a minute.');
    throw new AppError('unavailable', 'The model did not answer. Try again.');
  });
  const secret = target.source === 'your-openrouter' ? target.apiKey : target.client.apiKey;
  if (secret && JSON.stringify(result).includes(secret))
    throw new AppError('unavailable', 'The model did not answer. Try again.');
  await db.query(
    'update model_requests set model = $2, input_tokens = $3, output_tokens = $4 where id = $1',
    [requestId, result.model, result.input, result.outputTokens],
  );
  return { output: result.output, model: result.model };
}

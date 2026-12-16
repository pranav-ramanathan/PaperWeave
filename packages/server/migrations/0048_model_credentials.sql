create table model_credentials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references "user" on delete cascade,
  provider text not null check (provider in ('anthropic', 'openrouter')),
  last4 text not null check (length(last4) = 4),
  ciphertext bytea not null,
  iv bytea not null check (octet_length(iv) = 12),
  tag bytea not null check (octet_length(tag) = 16),
  kek_version integer not null,
  status text not null default 'ok' check (status in ('ok', 'invalid')),
  validated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (user_id, provider)
);

alter table model_requests
  add column provider text,
  add column model text,
  add column input_tokens integer,
  add column output_tokens integer;

create index model_requests_user on model_requests (user_id, created_at);

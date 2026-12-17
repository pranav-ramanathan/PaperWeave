-- Each time the service asked a model provider about a credential a person supplied: saving an
-- API key, or exchanging an OpenRouter code. Who and when; nothing of the credential. Counted
-- before asking, so that a check that fails still counts, for holding one person to a limit.
create table model_key_checks (
  id bigserial primary key,
  user_id uuid not null references "user" on delete cascade,
  created_at timestamptz not null default now()
);
create index model_key_checks_user on model_key_checks (user_id, created_at);

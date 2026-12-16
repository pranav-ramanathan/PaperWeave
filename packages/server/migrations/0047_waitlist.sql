create table if not exists waitlist (
  email text primary key,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  approved_at timestamptz
);

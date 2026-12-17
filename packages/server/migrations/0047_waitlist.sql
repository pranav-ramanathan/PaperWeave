create table if not exists waitlist (
  email text primary key,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  approved_at timestamptz
);

alter table waitlist add column if not exists notified_at timestamptz;
create index if not exists waitlist_notified on waitlist (notified_at) where notified_at is not null;
create index if not exists waitlist_pending on waitlist (first_seen) where approved_at is null;
-- The address limit counts every request, but only links spend the sign-in mail budget.
alter table sign_in_links add column if not exists waitlisted boolean not null default false;

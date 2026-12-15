-- GitHub sync: a paper linked to a branch (and folder) of a GitHub repository, through a hidden
-- version of its own, the mirror, which holds GitHub's side. Additive only: four new tables,
-- nothing in any existing table changes, and nothing reads or writes them until GITHUB_SYNC=1.
-- No token, code, verifier, email or file content is ever stored in any of them.

-- One row per linked paper.
create table github_links (
  project_id uuid primary key references projects on delete cascade,
  -- The hidden version that holds GitHub's side. Not deleted while the link exists: its base
  -- revision is the sync point. (No action, not restrict: deleting the paper deletes the link and
  -- its versions in one statement, and the check runs at its end.)
  mirror_id uuid not null unique references projects,
  installation_id bigint not null,
  -- GitHub's id, which survives a rename; the name is refreshed by every job.
  repo_id bigint not null,
  repo_name text not null,
  repo_private boolean not null,
  -- The owner's tick: "Everything pushed will be visible to anyone on the internet."
  public_ok boolean not null default false,
  branch text not null check (length(branch) between 1 and 255),
  -- '' is the repository's root; otherwise a plain path with no leading or trailing slash.
  folder text not null default '' check (folder = '' or folder !~ '(^/|/$|//)'),
  state text not null default 'ok' check (state in ('ok', 'reconnect', 'public_unconfirmed')),
  linked_by uuid references "user" on delete set null,
  linked_at timestamptz not null default now()
);
create index github_links_linked_by on github_links (linked_by);

-- One row per mirror revision whose managed files equal a commit's.
create table github_snapshots (
  revision_id uuid primary key references revisions on delete cascade,
  project_id uuid not null references projects on delete cascade,
  commit_sha char(40) not null,
  tree_sha char(40) not null,
  direction text not null check (direction in ('pull', 'push')),
  -- [{"path": ..., "reason": ...}]: what the managed-path rule left out, and why.
  left_out jsonb not null default '[]',
  by uuid references "user" on delete set null,
  at timestamptz not null default now()
);
create index github_snapshots_project on github_snapshots (project_id, at);
create index github_snapshots_by on github_snapshots (by);

-- A cache from a Git blob id to the store's digest of the same bytes. A row is written only after
-- the bytes were hashed and checked, so it is never wrong, and it may be emptied at any time.
create table github_blobs (
  git_sha char(40) primary key,
  digest text not null,
  bytes bigint not null check (bytes >= 0)
);
create index github_blobs_digest on github_blobs (digest);

-- Each Link, Push or Pull, from the authorisation to its end.
create table github_jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects on delete cascade,
  kind text not null check (kind in ('repos', 'link', 'pull', 'push')),
  state text not null default 'authorizing'
    check (state in ('authorizing', 'queued', 'running', 'waiting', 'done', 'failed')),
  requested_by uuid references "user" on delete set null,
  -- sha256 of the OAuth state, hex. Never the state itself, the code or the PKCE verifier.
  state_hash text not null unique,
  params jsonb not null default '{}',
  progress jsonb,
  result jsonb,
  -- The commit a push made before it moved the branch, so that a crash after can resume.
  commit_pending char(40),
  wait_until timestamptz,
  lease_until timestamptz,
  attempts int not null default 0,
  created_at timestamptz not null default now()
);
-- One live job per paper. An authorisation nobody finished blocks nobody.
create unique index github_jobs_live on github_jobs (project_id)
  where state in ('queued', 'running', 'waiting');
create index github_jobs_project on github_jobs (project_id, created_at);
create index github_jobs_requested_by on github_jobs (requested_by);

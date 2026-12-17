# Restore drill

What is backed up, how to bring it back, and what a drill has shown.

## What there is to lose

- **The database** (PostgreSQL): papers, who is on them, every file's edit log, revisions,
  builds, threads, proposals, settings. This is the half that is ours to back up.
- **The object store**: the bytes of uploaded files, of every revision's files, and of build
  outputs, each named by its SHA-256. Objects are only ever added, never changed, so any later
  copy of the store holds everything an earlier database needs. Backing it up is for whoever
  hosts it.

## The procedure

Back up:

```bash
infra/backup.sh <database> backup.dump
```

Restore into a database that exists and is empty, then check the object store against it:

```bash
infra/restore.sh backup.dump <database>
```

```bash
pnpm --filter @paperweave/server check-blobs
```

`check-blobs` fetches every object the database refers to and checks it against its name. It
prints what is missing or corrupt and exits non-zero if anything is. The two scripts use the
Postgres of `infra/compose.yaml`; against a real server, run `pg_dump --format custom
--no-owner` and `pg_restore --no-owner --exit-on-error` the same way.

On the server the scripts are `infra/prod/backup.sh` and `infra/prod/restore.sh`
(`docs/deploy-server.md`, section 8). `restore.sh` is for a stack that is to become live; to
practise beside the live stack, follow the steps of "Production drill, 17 December 2026".

## What the drill shows

`apps/workers/src/restore-drill.sandbox.test.ts` runs in CI. It makes a real paper with a
history (the six-file IEEE fixture: imported, edited, saved as a revision, built, commented
on, changed by an accepted proposal, and edited again since the last revision), backs the
database up with `infra/backup.sh`, restores it with `infra/restore.sh` into a database that
has never held anything, and asks the restored copy for everything:

- the list of files with their digests, and the list of revisions;
- the saved revision as a ZIP, byte for byte, and the PDF that was built from it;
- the thread and where it stands, the proposal and what it changed;
- the text as it stands now, including what was typed after the last revision.

All of it equals what the original gave. The restored copy then takes a new edit and a new
revision, numbered on from the last. `check-blobs` finds nothing missing, and, given a store
with one object taken away, names that object.

## What it does not show

- **Losing the object store.** The drill restores the database against the same store. A
  store restored from its own backup is not exercised: that depends on where it is hosted,
  which is not decided.
- **How much is lost.** A dump is of one moment. Edits acknowledged after it are gone unless
  the database also keeps a write-ahead log to replay, which is a setting of the host. No
  recovery point or recovery time has been measured.
- **People connected at the time.** Someone with a file open while the database is replaced
  will reconnect to an older history. Their unsent edits merge; edits the old database had
  acknowledged after the dump are in their browser and are sent again. That has not been
  drilled.
- **Size.** One paper. Not a database of thousands, and not how long a dump or restore takes.

## Production drill, 17 December 2026

The first drill of the real server (the one that serves paperweave.tech), from Backblaze B2
and not from the live volumes, into a second stack that never touched the live one.

**Result: passed.** Every step together took 21 seconds. The restored database has the same
counts as the live one, and `check-blobs` found nothing missing or corrupt.

What was restored: the nightly dump `db-20261217T012515Z.dump` (1,019,599 bytes, 1.0 MB), made
minutes before, and the store (244 objects, 45.2 MiB).

Steps, from `~/paperweave/infra/prod` on the server, all with `docker compose -p pwdrill` and
`COMPOSE_PROJECT_NAME=pwdrill BACKUP_DIR=/var/tmp/pwdrill-backup` in the shell:

1. Start only `postgres` and `s3`. The project gets its own empty volumes (`pwdrill_postgres`,
   `pwdrill_store`) and its own networks, and publishes no port. Caddy was never started.
2. Pull the newest dump from `offsite:db/` into `/var/tmp/pwdrill-backup/restore/`.
3. `pg_restore --no-owner --exit-on-error` into the empty database.
4. Copy `offsite:store/` into `store:paperweave` (`--size-only`).
5. `migrate`, then `migrate node packages/server/src/check-blobs-cli.ts`.
6. Count rows on both databases with `select count(*)`; nothing else was read.
7. Check that the project is `pwdrill` and that its volumes are `pwdrill_postgres` and
   `pwdrill_store` only, then `down -v --remove-orphans`, and delete the downloaded dump.

| Step                          | Time |
| ----------------------------- | ---- |
| Start Postgres and the store  | 7 s  |
| Download the dump             | 1 s  |
| Restore the database          | 1 s  |
| Restore the store             | 9 s  |
| `migrate` (already current)   | 1 s  |
| `check-blobs`                 | 2 s  |
| **Total**                     | 21 s |

| Table           | Live | Restored |
| --------------- | ---- | -------- |
| `user`          | 1    | 1        |
| `projects`      | 10   | 10       |
| `files`         | 262  | 262      |
| `revisions`     | 13   | 13       |
| `file_updates`  | 424  | 424      |

`check-blobs`: `193 stored objects referred to; 0 missing, 0 corrupt.` (exit 0).

The live stack was only read from (the counts); none of its containers or volumes was touched.
Free disk was 62 GB before and after.

### What did not work as documented

- `restore.sh` cannot target another project. It ends with `docker compose up -d --wait`,
  which would start Caddy on ports 80 and 443 beside the live stack, and it writes to the one
  `BACKUP_DIR` the live backups use. The drill therefore followed its steps by hand (above).
  A second stack needs `-p pwdrill` (the `.env` sets `COMPOSE_PROJECT_NAME=paperweave`, which
  a flag or a shell variable overrides) and its own `BACKUP_DIR`.
- The dump downloaded by rclone is owned by root, so removing it needs `sudo`.
- The tables are `"user"` (quoted, a reserved word) and `projects`, not the names a guess
  would give; use `\dt` first.
- This page's "The procedure" describes `infra/backup.sh` and `infra/restore.sh` (the
  development scripts). The server uses `infra/prod/backup.sh` and `infra/prod/restore.sh`,
  described in `docs/deploy-server.md` section 8.
- Not exercised: copying `offsite:store-deleted/` archives (the first step of the restore
  in `deploy-server.md`), and bringing up the app against the restored copy.

This drill also answers part of "What it does not show": a store restored from its own
off-site backup now has been exercised, and a restore of the present size takes under a
minute. The recovery point is still the last nightly dump, and a larger database has not been timed.

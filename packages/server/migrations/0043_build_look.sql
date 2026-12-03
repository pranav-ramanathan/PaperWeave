-- Pages: a build can carry a look, the paper's page, columns, type and TeX's own numbers
-- (packages/latex look.ts). The key names what the look depends on (the class, the preamble, the
-- paper's own class, style and font files, the compiler and the toolchain), so a later build with
-- the same key takes the same stored look: a body edit reuses it. The digest names the stored look;
-- the state records whether it was made, failed, or skipped. Null means it has not been made yet.
-- Applied after 0044 on a database that already has that one: each file is applied once by name.
alter table builds add column look_key text;
alter table builds add column look_digest text;
alter table builds add column look_state text check (look_state in ('ready', 'failed', 'skipped'));
-- The worker looks for the latest successful build without a look every few seconds: only the
-- rows still waiting for one are indexed.
create index builds_look_todo on builds (project_id, finished_at desc) where status = 'succeeded' and look_state is null;
-- A new build finds an earlier look of its paper by key.
create index builds_look_key on builds (project_id, look_key) where look_state = 'ready';

-- Pages: a build can carry a line map, the lines TeX made of each prose block as source offsets
-- (packages/latex linemap.ts). The digest names the stored map; the state records whether it was
-- made, failed, or skipped (a build with no SyncTeX). Null means it has not been made yet.
-- 0044, not 0043: that number is kept for the look of a build, which is made in another change.
alter table builds add column lines_digest text;
alter table builds add column lines_state text check (lines_state in ('ready', 'failed', 'skipped'));
-- The worker looks for the latest successful build without a map every few seconds: only the rows
-- still waiting for one are indexed.
create index builds_lines_todo on builds (project_id, finished_at desc) where status = 'succeeded' and lines_state is null;

-- A build can carry a map from PDF positions to its revision's LaTeX source. The digest names
-- the stored map; the state records whether it was made, failed, or skipped. Null means it has
-- not been made yet.
alter table builds add column edit_map_digest text;
alter table builds add column edit_map_state text check (edit_map_state in ('ready', 'failed', 'skipped'));
-- The worker's job query looks for the latest successful build without a map, every few seconds:
-- only the rows still waiting for a map are indexed, so the many mapped or old rows cost nothing.
create index builds_edit_map_todo on builds (project_id, finished_at desc) where status = 'succeeded' and edit_map_state is null;

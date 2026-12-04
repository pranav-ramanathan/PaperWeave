-- Pages: the font service (DESIGN 4.4, owner decision D4). A font served to the page view is a
-- WOFF2 file in the blob store, named by the SHA-256 of its bytes, and a row here says what it is
-- and who may be given it:
--   project_id null      a free font of TeX Live (Latin Modern, TeX Gyre), made from the file in the
--                        TeX image, one row per TeX font name, shared by every paper;
--   project_id set       a font of that paper alone (its own uploaded font), served only to the
--                        paper's members.
-- Additive: no existing table changes. The way back is `drop table fonts`; the blobs stay in the
-- store, as every blob does, and nothing else reads them.
create table fonts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references projects on delete cascade,
  -- The TeX font whose metrics are written in ("cmr10", "ptmr8r").
  tex_name text not null,
  -- The blob: SHA-256 of the WOFF2 file, which is also its address (/fonts/tex/<digest>).
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  -- The CSS family the page names it by, and the face within it.
  family text not null,
  weight integer not null check (weight in (400, 700)),
  style text not null check (style in ('normal', 'italic')),
  design_size real not null check (design_size > 0),
  -- The licence the font file states (or the image's package file states for it), and where.
  licence text not null,
  licence_source text not null check (licence_source in ('font', 'package', 'paper')),
  -- The file in the image it was made from, and its own copyright notice.
  source_file text not null,
  notice text not null default '',
  created_at timestamptz not null default now(),
  -- Whatever the code does, the table itself keeps a font out of the shared set unless its
  -- licence allows serving a modified copy: GUST (Latin Modern, TeX Gyre), LPPL, SIL OFL.
  constraint fonts_shared_licence check (project_id is not null or licence in ('gust', 'lppl', 'ofl'))
);
create unique index fonts_shared_name on fonts (tex_name) where project_id is null;
create unique index fonts_paper_name on fonts (project_id, tex_name) where project_id is not null;
create index fonts_digest on fonts (digest);
-- Deleting a paper (on delete cascade) finds its own fonts by this.
create index fonts_project on fonts (project_id);

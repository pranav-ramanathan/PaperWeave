-- Pages (CITE-AUX): the label BibTeX's bibliography gave each citation key in a build, read from
-- its .aux files (\bibcite{key}{label}) as `labels` is from \newlabel: {"larson2014": "2", ...}.
-- The line map carries it to the page, which draws a citation the map cannot prove (one in a
-- paragraph with a footnote) as the build printed it.
-- Additive: one nullable column, null for every build made before it. Nothing else changes, and
-- the way back is `alter table builds drop column cites`.
alter table builds add column cites jsonb;

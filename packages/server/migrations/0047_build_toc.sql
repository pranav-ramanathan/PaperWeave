-- Pages (CITE-AUX): the numbered headings of the table of contents a build wrote in its .aux, in
-- order: [{"level": "section", "number": "1", "title": "Introduction"}, ...]. LaTeX writes them
-- whether or not the paper prints a table of contents, so they are the number printed before every
-- heading, labelled or not. The line map carries them to the page, which draws an unlabelled
-- heading's number from them while the build is of the text shown. Null where the build wrote
-- several .aux files (\include), and for every build made before it.
-- Additive: one nullable column, null for every existing build. Nothing else changes, and the way
-- back is `alter table builds drop column toc`.
alter table builds add column toc jsonb;

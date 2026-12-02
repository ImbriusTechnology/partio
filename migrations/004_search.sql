-- A second search index over the same text as part_fts, split into three-character pieces (trigrams),
-- so a search can match inside words ("548" finds "BC548", "C0805" finds "RC0805-10K"), and so near
-- matches can be found by how many pieces they share. One row per part; its rowid is the part's id.
-- The app fills it when it next starts (the search index version changes with this migration).
CREATE VIRTUAL TABLE part_tri USING fts5(
  pn, name, description, mpns, skus, value_text, package, category,
  tokenize = 'trigram'
);

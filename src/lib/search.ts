// The search indexes: one row per part in each, covering its PN, name, description, manufacturer names and
// MPNs, vendor SKUs, value, package and category.
//   part_fts  whole words, matched as prefixes ("lm3" finds LM358): used for one- and two-letter words.
//   part_tri  three-letter pieces (trigrams): matches anywhere inside a word ("548" finds BC548), and is
//             where near matches come from ("BC548" finds BC547B when nothing matches exactly).
// Near matches are only ever suggestions on screen; scans, imports and BOM lines match exactly (resolveCode).
import { execute, query, queryOne, transaction } from './db.ts';
import { formatValue } from './values.ts';

/** Bump when what goes into the index changes; the app rebuilds it on start when the stored version differs. */
export const SEARCH_INDEX_VERSION = '2';

/** Free text → an FTS5 query: every word must match, as a prefix. */
export function ftsQuery(text: string): string | null {
  const tokens = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return tokens.length ? tokens.map((t) => `"${t}"*`).join(' ') : null;
}

// The value is indexed both as typed ('4K7') and formatted without spaces ('4.7kΩ'), so either finds it.
const INDEX_SELECT = `
  SELECT p.id, p.pn, COALESCE(p.name, ''), p.description,
    (SELECT group_concat(COALESCE(mf.name, '') || ' ' || COALESCE(mp.mpn, ''), ' ')
       FROM mfr_part mp JOIN manufacturer mf ON mf.id = mp.manufacturer_id WHERE mp.part_id = p.id),
    (SELECT group_concat(vp.sku, ' ') FROM vendor_part vp JOIN mfr_part mp ON mp.id = vp.mfr_part_id WHERE mp.part_id = p.id),
    COALESCE(p.value_text, ''), COALESCE(pk.name, ''), COALESCE(c.path, '')
  FROM part p LEFT JOIN package pk ON pk.id = p.package_id LEFT JOIN category c ON c.id = p.category_id`;

const formatted = (num: number | null, unit: string | null) => (num === null ? '' : formatValue(num, unit).replace(/\s+/g, ''));

const TRI_COLUMNS = 'pn, name, description, mpns, skus, value_text, package, category';
/** Copy parts' rows from part_fts into part_tri (after part_fts is up to date). */
const copyToTri = (where: string) => `INSERT INTO part_tri (rowid, ${TRI_COLUMNS}) SELECT CAST(part_id AS INTEGER), ${TRI_COLUMNS} FROM part_fts ${where}`;

/** Rebuild one part's search row. Call after any change to the part or its manufacturer or vendor parts. */
export async function reindexPart(partId: number): Promise<void> {
  const p = await queryOne<{ value_num: number | null; value_unit: string | null }>('SELECT value_num, value_unit FROM part WHERE id = ?', [partId]);
  await transaction([
    { sql: 'DELETE FROM part_fts WHERE part_id = ?', params: [partId] },
    { sql: `INSERT INTO part_fts (part_id, pn, name, description, mpns, skus, value_text, package, category) ${INDEX_SELECT} WHERE p.id = ?`, params: [partId] },
    { sql: "UPDATE part_fts SET value_text = trim(value_text || ' ' || ?) WHERE part_id = ?", params: [formatted(p?.value_num ?? null, p?.value_unit ?? null), partId] },
    { sql: 'DELETE FROM part_tri WHERE rowid = ?', params: [partId] },
    { sql: copyToTri('WHERE part_id = ?'), params: [partId] },
  ]);
}

/** Take parts out of both indexes (when they're deleted). */
export function unindexStatements(partIds: number[]) {
  const q = partIds.map(() => '?').join(',');
  return [
    { sql: `DELETE FROM part_fts WHERE part_id IN (${q})`, params: partIds },
    { sql: `DELETE FROM part_tri WHERE rowid IN (${q})`, params: partIds },
  ];
}

/** Rebuild the whole index (after renaming a category or package, or a change to what's indexed). */
export async function rebuildSearchIndex(): Promise<void> {
  await transaction([
    { sql: 'DELETE FROM part_fts' },
    { sql: `INSERT INTO part_fts (part_id, pn, name, description, mpns, skus, value_text, package, category) ${INDEX_SELECT}` },
  ]);
  const valued = await query<{ id: number; value_num: number; value_unit: string | null }>(
    'SELECT id, value_num, value_unit FROM part WHERE value_num IS NOT NULL');
  if (valued.length) {
    await transaction(valued.map((r) => ({
      sql: "UPDATE part_fts SET value_text = trim(value_text || ' ' || ?) WHERE part_id = ?",
      params: [formatted(r.value_num, r.value_unit), r.id],
    })));
  }
  await transaction([{ sql: 'DELETE FROM part_tri' }, { sql: copyToTri('') }]);
  await execute("INSERT INTO setting (key, value) VALUES ('search_index_version', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    [SEARCH_INDEX_VERSION]);
}

/** Rebuild the index if it was built by an older version of the app. */
export async function ensureSearchIndex(): Promise<void> {
  const v = await queryOne<{ value: string }>("SELECT value FROM setting WHERE key = 'search_index_version'");
  if (v?.value !== SEARCH_INDEX_VERSION) await rebuildSearchIndex();
}

// ------------------------------------------------------------------ matching

/** Lower case, letters and digits only: how words are compared for near matches. */
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;

/**
 * A WHERE clause (on part p) that every word matches somewhere in the part's text. Words of three or more
 * characters match anywhere inside a word; shorter ones match the start of a word. Null when there are no words.
 */
export function textMatch(words: string[]): { sql: string; params: string[] } | null {
  const long = words.filter((w) => [...w.trim()].length >= 3).map((w) => w.trim());
  const short = words.filter((w) => [...w.trim()].length < 3).map(plain).filter(Boolean);
  const sql: string[] = [];
  const params: string[] = [];
  if (long.length) { sql.push('p.id IN (SELECT rowid FROM part_tri WHERE part_tri MATCH ?)'); params.push(long.map(quote).join(' AND ')); }
  if (short.length) { sql.push('p.id IN (SELECT part_id FROM part_fts WHERE part_fts MATCH ?)'); params.push(short.map((t) => `"${t}"*`).join(' ')); }
  return sql.length ? { sql: sql.join(' AND '), params } : null;
}

/** Edits (insert, delete, change, swap two neighbours) to turn a into b. */
export function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** How far a word is from a piece of text: 0 if the text contains it, else the fewest edits to any stretch of the text. */
export function nearness(word: string, text: string): number {
  if (text.includes(word)) return 0;
  let best = editDistance(word, text);
  for (let len = Math.max(1, word.length - 1); len <= word.length + 1; len++) {
    for (let i = 0; i + len <= text.length; i++) best = Math.min(best, editDistance(word, text.slice(i, i + len)));
  }
  return best;
}

/** Edits allowed for a near match: none under 4 characters, one up to 7, two from 8. */
const allowedEdits = (word: string) => (word.length < 4 ? 0 : word.length < 8 ? 1 : 2);

/**
 * Parts that nearly match every word (a character or two different), closest first, for when nothing matches
 * exactly. Words in the PN, name, MPNs and vendor part numbers count for more than ones in the description.
 */
export async function nearMatches(words: string[], limit = 30): Promise<number[]> {
  const ws = words.map(plain).filter(Boolean);
  if (!ws.length || !ws.some((w) => allowedEdits(w) > 0)) return [];
  const longest = [...ws].sort((a, b) => b.length - a.length)[0];
  const tris = [...new Set(Array.from({ length: Math.max(0, longest.length - 2) }, (_, i) => longest.slice(i, i + 3)))];
  if (!tris.length) return [];
  const rows = await query<{ id: number; pn: string; name: string; description: string; mpns: string; skus: string; value_text: string; package: string }>(
    `SELECT rowid AS id, pn, name, description, mpns, skus, value_text, package FROM part_tri WHERE part_tri MATCH ? ORDER BY rank LIMIT 500`,
    [tris.map(quote).join(' OR ')]);
  const words_ = (s: string | null) => (s ?? '').split(/\s+/).flatMap((w) => [plain(w), ...w.toLowerCase().split(/[^\p{L}\p{N}]+/u)]).filter(Boolean);
  const scored: Array<{ id: number; score: number }> = [];
  for (const r of rows) {
    const key = [...words_(r.pn), ...words_(r.name), ...words_(r.mpns), ...words_(r.skus)];
    const rest = [...words_(r.description), ...words_(r.value_text), ...words_(r.package)];
    let score = 0;
    for (const w of ws) {
      const k = Math.min(...key.map((t) => nearness(w, t)), Infinity);
      const o = Math.min(...rest.map((t) => nearness(w, t)), Infinity) + 0.5;
      const best = Math.min(k, o);
      if (Math.floor(best) > allowedEdits(w)) { score = Infinity; break; }
      score += best;
    }
    if (score < Infinity) scored.push({ id: r.id, score });
  }
  return scored.sort((a, b) => a.score - b.score || a.id - b.id).slice(0, limit).map((x) => x.id);
}

// Part and location labels, with a QR code the barcode scanner understands: a part's PN, a location's code.
//
// Presets cover the Brother QL label printers (62 mm continuous tape, 29 mm tape, 62 × 29 mm die-cut) and
// common sticker sheets (Avery L7160 and L7651 on A4, Avery 5160 on Letter). Tape and die-cut labels are one
// PDF page each; sheets are laid out on A4 or Letter pages, starting at any position so a partly used sheet
// can be finished. The same drawing code makes the PDF and the on-screen preview (pdf.ts).
import { query } from './db.ts';
import { PdfDoc, SvgPage, fit, textWidth, wrap, type Surface } from './pdf.ts';
import { encodeQr } from './qr.ts';

const MM = 72 / 25.4;

export type LabelKind = 'part' | 'location';

export interface Preset {
  id: string;
  name: string;
  kinds: LabelKind[];
  printer: 'label' | 'sheet';          // which printer in Settings it goes to
  label: [number, number];             // one label, width × height in mm, as it reads
  turned?: boolean;                    // printed a quarter turn round (text runs along narrow tape)
  sheet?: { page: [number, number]; cols: number; rows: number; left: number; top: number; pitchX: number; pitchY: number };
  dpi?: number;                        // the printer's resolution, to keep QR modules on whole dots
}

export const PRESETS: Preset[] = [
  { id: 'ql62-13', name: 'Brother QL, 62 mm tape: 62 × 13 mm', kinds: ['part'], printer: 'label', label: [62, 13], dpi: 300 },
  { id: 'ql62-20', name: 'Brother QL, 62 mm tape: 62 × 20 mm, folds over a shelf edge', kinds: ['location'], printer: 'label', label: [62, 20], dpi: 300 },
  { id: 'ql62-29', name: 'Brother QL, 62 × 29 mm die-cut (DK-11209)', kinds: ['part', 'location'], printer: 'label', label: [62, 29], dpi: 300 },
  { id: 'ql29-50', name: 'Brother QL, 29 mm tape: 50 × 29 mm', kinds: ['part', 'location'], printer: 'label', label: [50, 29], turned: true, dpi: 300 },
  { id: 'l7160', name: 'Avery L7160, A4, 21 per sheet (63.5 × 38.1 mm)', kinds: ['part', 'location'], printer: 'sheet', label: [63.5, 38.1],
    sheet: { page: [210, 297], cols: 3, rows: 7, left: 7.2, top: 15.15, pitchX: 66, pitchY: 38.1 } },
  { id: 'l7651', name: 'Avery L7651, A4, 65 per sheet (38.1 × 21.2 mm)', kinds: ['part', 'location'], printer: 'sheet', label: [38.1, 21.2],
    sheet: { page: [210, 297], cols: 5, rows: 13, left: 4.7, top: 10.7, pitchX: 40.6, pitchY: 21.2 } },
  { id: 'a5160', name: 'Avery 5160, Letter, 30 per sheet (2⅝ × 1 in)', kinds: ['part', 'location'], printer: 'sheet', label: [66.675, 25.4],
    sheet: { page: [215.9, 279.4], cols: 3, rows: 10, left: 4.76, top: 12.7, pitchX: 69.85, pitchY: 25.4 } },
];
export const presetsFor = (kind: LabelKind) => PRESETS.filter((p) => p.kinds.includes(kind));
export const presetById = (id: string | null | undefined) => PRESETS.find((p) => p.id === id);
export const labelsPerSheet = (p: Preset) => (p.sheet ? p.sheet.cols * p.sheet.rows : 1);

/** What can be switched on or off on a label. */
export interface LabelOptions {
  description: boolean;    // parts: the description
  valuePackage: boolean;   // parts: value and package
  mpn: boolean;            // parts: the preferred MPN
  location: boolean;       // parts: the usual location
  path: boolean;           // locations: the full path above it
}
export const DEFAULT_OPTIONS: LabelOptions = { description: true, valuePackage: false, mpn: false, location: false, path: true };

export interface PartLabel { pn: string; name: string | null; description: string | null; mpn: string | null; value: string | null; package: string | null; location: string | null }
export interface LocationLabel { code: string; name: string; path: string; parent: string | null; description: string | null }
export type LabelData = { kind: 'part'; items: PartLabel[] } | { kind: 'location'; items: LocationLabel[] };

// ------------------------------------------------------------------ drawing

/** A QR code `size` points square with its top left at (x, y), modules snapped to whole printer dots if `dpi` is given. */
function drawQr(s: Surface, text: string, x: number, y: number, size: number, dpi?: number) {
  const q = encodeQr(text);
  const dot = dpi ? 72 / dpi : 0;
  const m = dot ? Math.max(2, Math.floor(size / q.size / dot + 0.2)) * dot : size / q.size;
  const side = m * q.size;
  const snap = (v: number) => (dot ? Math.round(v / dot) * dot : v);
  const x0 = snap(x + (size - side) / 2), y0 = snap(y + (size - side) / 2);
  for (let r = 0; r < q.size; r++) {
    for (let c = 0; c < q.size;) {
      if (!q.dark(c, r)) { c++; continue; }
      let run = 1;
      while (c + run < q.size && q.dark(c + run, r)) run++;
      s.box(x0 + c * m, y0 + r * m, run * m + 0.02, m + 0.02, { fill: 0 });   // a hair of overlap: no white seams
      c += run;
    }
  }
}

/** The Brother 62 × 13 mm part label, as approved on a test print: 2 mm sides, 3 mm feed margins, 7 mm QR. */
function partTape13(s: Surface, x: number, y: number, l: PartLabel, o: LabelOptions, dpi?: number) {
  const W = 62 * MM, H = 13 * MM, MX = 2 * MM, MY = 3 * MM, QR = 7 * MM, GAP = 1.5 * MM;
  const textW = W - 2 * MX - QR - GAP;
  const s1 = 9, s2 = 5.3;
  const base1 = y + MY + 0.72 * s1;
  s.text(x + MX, base1, l.pn, { size: s1 });
  const tx = x + MX + textWidth(l.pn, s1) + 3 * MM;
  const title = l.name || (o.mpn ? l.mpn : null) || '';
  if (title) s.text(tx, base1, fit(title, x + MX + textW - tx, s1, 'bold'), { size: s1, font: 'bold' });
  const base3 = y + H - MY - 0.21 * s2;
  const lines = wrap(partDetail(l, o).join('  '), textW, s2, 'regular', 2);
  lines.forEach((t, i) => s.text(x + MX, base3 - (lines.length - 1 - i) * 1.08 * s2, t, { size: s2 }));
  drawQr(s, l.pn, x + W - MX - QR, y + (H - QR) / 2, QR, dpi);
}

/** The Brother 62 × 20 mm location label: it folds over a shelf edge, so everything is in the lower half. */
function locationTape20(s: Surface, x: number, y: number, l: LocationLabel, o: LabelOptions, dpi?: number) {
  const W = 62 * MM, H = 20 * MM, MX = 2 * MM, MY = 3 * MM, QR = 7 * MM;
  drawQr(s, l.code, x + W - MX - QR, y + H / 2 + (H / 2 - MY - QR) / 2 + 0.25 * MM, QR, dpi);
  const right = x + W - MX - QR - 2 * MM;
  const avail = right - x - MX - 1 * MM;
  const base = y + H - MY - 0.21 * 12 - 0.5 * MM;
  let sName = 15;
  while (sName > 11 && textWidth(l.name, sName, 'bold') > avail * 0.6) sName -= 1;
  const name = fit(l.name, avail * 0.6, sName, 'bold');
  s.text(right, base, name, { size: sName, font: 'bold', align: 'right' });
  const left = [o.path ? l.parent?.split(' > ').pop() ?? '' : '', l.description].filter(Boolean).join('  ');
  const leftW = avail - textWidth(name, sName, 'bold') - 3 * MM;
  let sLeft = 12;
  while (sLeft > 8 && textWidth(left, sLeft) > leftW) sLeft -= 0.5;
  if (left) s.text(x + MX + 1 * MM, base, fit(left, leftW, sLeft), { size: sLeft });
}

function partDetail(l: PartLabel, o: LabelOptions): string[] {
  return [
    o.description ? l.description : null,
    o.valuePackage ? [l.value, l.package].filter(Boolean).join(' ') : null,
    o.mpn && l.name ? l.mpn : null,           // without a name, the MPN is already the title
    o.location && l.location ? `@ ${l.location}` : null,
  ].filter((t): t is string => !!t && !!t.trim());
}

/**
 * Any other size: a QR code down the left (as tall as the label allows, up to 40% of its width), then the PN
 * and name in bold, then the details in as large a size as fits.
 */
function generic(s: Surface, x: number, y: number, w: number, h: number, kind: LabelKind, item: PartLabel | LocationLabel, o: LabelOptions, dpi?: number) {
  const pad = Math.min(2 * MM, h * 0.08);
  const qr = Math.min(h - 2 * pad, w * 0.4);
  drawQr(s, kind === 'part' ? (item as PartLabel).pn : (item as LocationLabel).code, x + pad, y + (h - qr) / 2, qr, dpi);
  const tx = x + pad + qr + Math.max(1.2 * MM, pad);
  const tw = x + w - pad - tx;
  let title: string, rest: string[];
  if (kind === 'part') {
    const l = item as PartLabel;
    title = [l.pn, l.name ?? (o.mpn ? l.mpn : null)].filter(Boolean).join('  ');
    rest = partDetail(l, o);
  } else {
    const l = item as LocationLabel;
    title = l.name;
    rest = [o.path && l.parent ? l.parent : null, l.description, l.code].filter((t): t is string => !!t);
  }
  // The title is as large as fits (up to a third of the label's height), the details a bit over half that.
  let st = Math.min(h / 3, 16);
  while (st > 5 && textWidth(title, st, 'bold') > tw) st -= 0.5;
  const sd = Math.max(4.5, Math.min(st * 0.62, 9));
  const maxLines = Math.max(0, Math.floor((h - 2 * pad - st * 1.15) / (sd * 1.15)));
  const body = rest.flatMap((t) => wrap(t, tw, sd, 'regular', 3));
  const shown = body.slice(0, maxLines);
  if (body.length > maxLines && shown.length) shown[shown.length - 1] = fit(`${shown[shown.length - 1]}…`, tw, sd);
  const blockH = st * 0.95 + shown.length * sd * 1.15;
  let base = y + (h - blockH) / 2 + st * 0.75;
  s.text(tx, base, fit(title, tw, st, 'bold'), { size: st, font: 'bold' });
  base += st * 0.3;
  for (const t of shown) { base += sd * 1.15; s.text(tx, base - sd * 0.25, t, { size: sd }); }
}

function drawOne(s: Surface, p: Preset, x: number, y: number, data: LabelData, i: number, o: LabelOptions) {
  const [w, h] = p.label.map((v) => v * MM);
  if (p.id === 'ql62-13' && data.kind === 'part') return partTape13(s, x, y, data.items[i], o, p.dpi);
  if (p.id === 'ql62-20' && data.kind === 'location') return locationTape20(s, x, y, data.items[i], o, p.dpi);
  generic(s, x, y, w, h, data.kind, data.items[i], o, p.dpi);
}

export interface LayoutOptions { copies?: number; skip?: number }

/** Which label goes where: for tape, one per page; for sheets, page and position. */
function positions(p: Preset, count: number, lo: LayoutOptions) {
  const copies = Math.max(1, Math.floor(lo.copies ?? 1));
  const order: number[] = [];
  for (let i = 0; i < count; i++) for (let c = 0; c < copies; c++) order.push(i);
  const per = labelsPerSheet(p);
  const skip = p.sheet ? Math.max(0, Math.min(per - 1, Math.floor(lo.skip ?? 0))) : 0;
  return order.map((item, n) => {
    const slot = n + skip;
    if (!p.sheet) return { item, page: n, x: 0, y: 0 };
    const page = Math.floor(slot / per), k = slot % per;
    const col = k % p.sheet.cols, row = Math.floor(k / p.sheet.cols);
    return { item, page, x: (p.sheet.left + col * p.sheet.pitchX) * MM, y: (p.sheet.top + row * p.sheet.pitchY) * MM };
  });
}

/** The labels as a PDF. */
export function labelsPdf(p: Preset, data: LabelData, o: LabelOptions, lo: LayoutOptions = {}): Uint8Array {
  if (!data.items.length) throw new Error('Nothing to label');
  const [pw, ph] = p.sheet ? p.sheet.page : p.label;
  const pdf = new PdfDoc(pw * MM, ph * MM, { turned: p.turned });
  let page = 0;
  for (const pos of positions(p, data.items.length, lo)) {
    while (page < pos.page) { pdf.addPage(); page++; }
    drawOne(pdf, p, pos.x, pos.y, data, pos.item, o);
  }
  return pdf.bytes();
}

/**
 * Previews as SVG: for tape, the first few labels; for sheets, the first page, with each label's outline
 * shown faintly (the outlines are not printed).
 */
export function labelsPreview(p: Preset, data: LabelData, o: LabelOptions, lo: LayoutOptions = {}, max = 4): string[] {
  if (!data.items.length) return [];
  const pos = positions(p, data.items.length, lo);
  if (!p.sheet) {
    return pos.slice(0, max).map((q) => {
      const svg = new SvgPage(p.label[0] * MM, p.label[1] * MM);
      drawOne(svg, p, 0, 0, data, q.item, o);
      return svg.svg(3);
    });
  }
  const sh = p.sheet;
  const svg = new SvgPage(sh.page[0] * MM, sh.page[1] * MM);
  for (let k = 0; k < sh.cols * sh.rows; k++) {
    const col = k % sh.cols, row = Math.floor(k / sh.cols);
    svg.box((sh.left + col * sh.pitchX) * MM, (sh.top + row * sh.pitchY) * MM, p.label[0] * MM, p.label[1] * MM, { gray: 0.85, width: 0.4 });
  }
  for (const q of pos.filter((x) => x.page === 0)) drawOne(svg, p, q.x, q.y, data, q.item, o);
  return [svg.svg(1)];
}

/** How many pages (tape labels or sheets) the labels take. */
export function pageCount(p: Preset, count: number, lo: LayoutOptions = {}): number {
  const pos = positions(p, count, lo);
  return pos.length ? pos[pos.length - 1].page + 1 : 0;
}

// ------------------------------------------------------------------ data

/** What goes on each part's label, in the order given. */
export async function partLabelData(ids: number[]): Promise<PartLabel[]> {
  if (!ids.length) return [];
  const rows = await query<PartLabel & { id: number }>(`
    SELECT p.id, p.pn, p.name, p.description, p.value_text AS value, pk.name AS package, l.path AS location,
      (SELECT m.mpn FROM mfr_part m WHERE m.part_id = p.id AND m.mpn IS NOT NULL ORDER BY m.preferred DESC, m.id LIMIT 1) AS mpn
    FROM part p LEFT JOIN package pk ON pk.id = p.package_id LEFT JOIN location l ON l.id = p.default_location_id
    WHERE p.id IN (${ids.map(() => '?').join(',')})`, ids);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r): r is PartLabel & { id: number } => !!r);
}

/** What goes on each location's label, in the order given (with `andBelow`, each followed by everything under it). */
export async function locationLabelData(ids: number[], andBelow = false): Promise<LocationLabel[]> {
  if (!ids.length) return [];
  const sel = `SELECT l.id, l.code, l.name, l.path, l.description, pl.path AS parent FROM location l LEFT JOIN location pl ON pl.id = l.parent_id`;
  const rows = await query<LocationLabel & { id: number }>(`${sel} WHERE l.id IN (${ids.map(() => '?').join(',')})`, ids);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: LocationLabel[] = [];
  const seen = new Set<number>();
  for (const id of ids) {
    const r = byId.get(id);
    if (!r || seen.has(id)) continue;
    seen.add(id);
    out.push(r);
    if (andBelow) {
      const below = await query<LocationLabel & { id: number }>(`${sel} WHERE l.path LIKE ? || ' > %' AND l.archived = 0 ORDER BY l.path`, [r.path]);
      for (const b of below) if (!seen.has(b.id)) { seen.add(b.id); out.push(b); }
    }
  }
  return out;
}

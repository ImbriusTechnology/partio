// A build's pick list as a PDF: A4, sorted by location, a tick box per pick, designators in full, short lines at the end.
import { PdfDoc, fit, wrap } from './pdf.ts';

export interface PickLine { location: string; pn: string; name: string; designators: string; take: number }
export interface ShortLine { pn: string; name: string; designators: string; need: number; short: number }

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, ''));

export function pickListPdf(h: { code: string; qty: number; assemblyPn: string; assemblyName: string; rev: string; notes?: string | null }, picks: PickLine[], short: ShortLine[]): Uint8Array {
  const doc = new PdfDoc();
  const M = 36, R = doc.width - M, BOTTOM = doc.height - 48;
  const col = { box: M, loc: M + 16, pn: M + 128, name: M + 178, des: M + 348, take: R };
  const W = { loc: 106, name: 162, des: R - 40 - (M + 348) };
  const today = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  let y = 0;

  const header = (first: boolean) => {
    y = M + 6;
    doc.text(M, y, `Pick list ${h.code}`, { size: first ? 16 : 11, font: 'bold' });
    doc.text(R, y, today, { size: 9, gray: 0.45, align: 'right' });
    y += first ? 18 : 14;
    doc.text(M, y, fit(`${fmt(h.qty)} × ${h.assemblyPn} ${h.assemblyName} · Rev ${h.rev}${h.notes ? ` · ${h.notes}` : ''}`, R - M, 10), { size: 10, gray: 0.25 });
    y += 16;
    doc.line(M, y, R, y, { gray: 0.2, width: 0.8 });
    y += 12;
    doc.text(col.loc, y, 'LOCATION', { size: 7, font: 'bold', gray: 0.45 });
    doc.text(col.pn, y, 'PN', { size: 7, font: 'bold', gray: 0.45 });
    doc.text(col.name, y, 'PART', { size: 7, font: 'bold', gray: 0.45 });
    doc.text(col.des, y, 'DESIGNATORS', { size: 7, font: 'bold', gray: 0.45 });
    doc.text(col.take, y, 'TAKE', { size: 7, font: 'bold', gray: 0.45, align: 'right' });
    y += 6;
  };
  const newPageIfNeeded = (h2: number) => { if (y + h2 > BOTTOM) { doc.addPage(); header(false); } };

  header(true);
  let lastLoc = '';
  for (const p of picks) {
    const nameLines = wrap(p.name, W.name, 8.5, 'regular', 2);
    const desLines = wrap(p.designators, W.des, 8, 'regular', 4);
    const rowH = Math.max(nameLines.length, desLines.length) * 10.5 + 7;
    newPageIfNeeded(rowH + (p.location !== lastLoc ? 4 : 0));
    const newLoc = p.location !== lastLoc;
    doc.line(newLoc ? M : col.pn, y, R, y, { gray: newLoc ? 0.55 : 0.85, width: newLoc ? 0.6 : 0.4 });
    const base = y + 11;
    doc.box(col.box, base - 8, 9, 9, { gray: 0.35 });
    if (newLoc) doc.text(col.loc, base, fit(p.location, W.loc, 9, 'bold'), { size: 9, font: 'bold' });
    doc.text(col.pn, base, p.pn, { size: 9, font: 'mono' });
    nameLines.forEach((l, i) => doc.text(col.name, base + i * 10.5, l, { size: 8.5 }));
    desLines.forEach((l, i) => doc.text(col.des, base + i * 10.5, l, { size: 8, gray: 0.3 }));
    doc.text(col.take, base, fmt(p.take), { size: 10, font: 'bold', align: 'right' });
    y += rowH;
    lastLoc = p.location;
  }
  doc.line(M, y, R, y, { gray: 0.55, width: 0.6 });
  y += 14;
  doc.text(M, y, `${picks.length} picks · ${fmt(picks.reduce((t, p) => t + p.take, 0))} parts`, { size: 8.5, gray: 0.4 });
  y += 10;

  if (short.length) {
    newPageIfNeeded(40);
    y += 14;
    doc.text(M, y, 'Short or not in stock', { size: 11, font: 'bold' });
    y += 8;
    for (const s of short) {
      const desLines = wrap(s.designators, W.des, 8, 'regular', 3);
      const rowH = desLines.length * 10.5 + 7;
      newPageIfNeeded(rowH);
      doc.line(M, y, R, y, { gray: 0.85, width: 0.4 });
      const base = y + 11;
      doc.text(M, base, s.pn, { size: 9, font: 'mono' });
      doc.text(col.name, base, fit(s.name, W.name, 8.5), { size: 8.5 });
      desLines.forEach((l, i) => doc.text(col.des, base + i * 10.5, l, { size: 8, gray: 0.3 }));
      doc.text(col.take, base, `short ${fmt(s.short)} of ${fmt(s.need)}`, { size: 8.5, font: 'bold', align: 'right' });
      y += rowH;
    }
  }

  for (let i = 0; i < doc.pageCount; i++) {
    doc.onPage(i);
    doc.text(M, doc.height - 24, `${h.code} · ${h.assemblyPn} Rev ${h.rev}`, { size: 7.5, gray: 0.5 });
    doc.text(R, doc.height - 24, `Page ${i + 1} of ${doc.pageCount}`, { size: 7.5, gray: 0.5, align: 'right' });
  }
  return doc.bytes();
}

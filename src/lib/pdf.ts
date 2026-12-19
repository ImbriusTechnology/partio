// A small PDF writer: text in the standard Helvetica/Courier fonts, lines and boxes, several pages.
// Enough for pick lists and labels without adding a library, and with no font files to license:
// the standard fonts are built into every PDF viewer and printer.
//
// Layouts draw on a Surface, which is either a PDF page (PdfDoc) or an SVG picture (SvgPage) for previews,
// so the preview on screen comes from exactly the same drawing code as the printed label.

const HELV: number[] = [ // widths of ASCII 32..126 in 1/1000 em (Helvetica AFM)
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667,
  611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833,
  556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

export type Font = 'regular' | 'bold' | 'mono';

export interface TextOptions { size?: number; font?: Font; gray?: number; align?: 'left' | 'right' | 'center' }
/** Something to draw on, in points, with y measured from the top. */
export interface Surface {
  readonly width: number;
  readonly height: number;
  text(x: number, y: number, s: string, o?: TextOptions): void;
  line(x1: number, y1: number, x2: number, y2: number, o?: { gray?: number; width?: number }): void;
  box(x: number, y: number, w: number, h: number, o?: { gray?: number; fill?: number; width?: number }): void;
}
const FONT_ID: Record<Font, string> = { regular: 'F1', bold: 'F2', mono: 'F3' };

/** Characters outside WinAnsi are replaced so the standard fonts can show them. */
const WIN_ANSI: Record<string, number> = { '–': 150, '—': 151, '…': 133, '•': 149, '‘': 145, '’': 146, '“': 147, '”': 148, '€': 128, '™': 153 };
function toWinAnsi(s: string): string {
  let out = '';
  for (const ch of s.replace(/Ω/g, 'Ohm').replace(/[µμ]/g, 'u')) {
    const c = ch.codePointAt(0)!;
    if (c >= 32 && c < 127) out += ch;
    else if (WIN_ANSI[ch]) out += String.fromCharCode(WIN_ANSI[ch]);
    else if (c >= 160 && c <= 255) out += ch;
    else out += '?';
  }
  return out;
}
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

export function textWidth(s: string, size: number, font: Font = 'regular'): number {
  if (font === 'mono') return s.length * 600 * size / 1000;
  let w = 0;
  for (const ch of s) { const c = ch.charCodeAt(0); w += c >= 32 && c <= 126 ? HELV[c - 32] : 556; }
  return (w * size / 1000) * (font === 'bold' ? 1.06 : 1);
}

/** Shorten to fit, ending with an ellipsis. */
export function fit(s: string, width: number, size: number, font: Font = 'regular'): string {
  if (textWidth(s, size, font) <= width) return s;
  let t = s;
  while (t.length && textWidth(`${t}…`, size, font) > width) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** Break into lines no wider than `width`, at spaces (and after commas); at most `maxLines`, the last one shortened. */
export function wrap(s: string, width: number, size: number, font: Font = 'regular', maxLines = 3): string[] {
  const words = s.split(/(?<=,)\s*|\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? (cur.endsWith(',') ? `${cur} ${w}` : `${cur} ${w}`) : w;
    if (textWidth(t, size, font) <= width || !cur) cur = t;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) { const keep = lines.slice(0, maxLines); keep[maxLines - 1] = fit(lines.slice(maxLines - 1).join(' '), width, size, font); return keep; }
  return lines.map((l) => fit(l, width, size, font));
}

export class PdfDoc implements Surface {
  readonly width: number;
  readonly height: number;
  private readonly turned: boolean;
  private pages: string[][] = [];
  private ops: string[] = [];

  /**
   * A document whose pages are `width` × `height` points as drawn. With `turned`, each page is printed a quarter
   * turn round (the paper is `height` wide and `width` long): for labels on narrow tape, where the text runs
   * along the tape.
   */
  constructor(width = 595.28, height = 841.89, o: { turned?: boolean } = {}) {
    this.width = width; this.height = height; this.turned = !!o.turned; this.addPage();
  }

  addPage(): void { this.ops = []; this.pages.push(this.ops); }
  get pageCount(): number { return this.pages.length; }
  /** Draw on an earlier page (for "page n of m" footers). */
  onPage(i: number): void { this.ops = this.pages[i]; }

  /** y is measured from the top of the page. */
  text(x: number, y: number, s: string, o: TextOptions = {}): void {
    const size = o.size ?? 9, font = o.font ?? 'regular';
    const str = toWinAnsi(s);
    const w = textWidth(str, size, font);
    const left = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
    this.ops.push(`BT ${o.gray ?? 0} g /${FONT_ID[font]} ${size} Tf ${left.toFixed(2)} ${(this.height - y).toFixed(2)} Td (${esc(str)}) Tj ET`);
  }
  line(x1: number, y1: number, x2: number, y2: number, o: { gray?: number; width?: number } = {}): void {
    this.ops.push(`${o.gray ?? 0.8} G ${o.width ?? 0.5} w ${x1.toFixed(2)} ${(this.height - y1).toFixed(2)} m ${x2.toFixed(2)} ${(this.height - y2).toFixed(2)} l S`);
  }
  box(x: number, y: number, w: number, h: number, o: { gray?: number; fill?: number; width?: number } = {}): void {
    const r = `${x.toFixed(2)} ${(this.height - y - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re`;
    if (o.fill !== undefined) this.ops.push(`${o.fill} g ${r} f`);
    if (o.gray !== undefined || o.fill === undefined) this.ops.push(`${o.gray ?? 0.4} G ${o.width ?? 0.6} w ${r} S`);
  }

  bytes(): Uint8Array {
    const objs: string[] = [];
    const add = (s: string) => { objs.push(s); return objs.length; };
    const catalog = add('');                          // filled in below
    const pagesObj = add('');
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const f3 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>');
    const kids: number[] = [];
    // A turned page: the paper is height × width; (x, y) as drawn lands at (height − y, x) on it.
    const media = this.turned ? `${this.height.toFixed(2)} ${this.width.toFixed(2)}` : `${this.width.toFixed(2)} ${this.height.toFixed(2)}`;
    for (const page of this.pages) {
      const body = page.join('\n');
      const content = this.turned ? `q 0 1 -1 0 ${this.height.toFixed(2)} 0 cm\n${body}\nQ` : body;
      const c = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${media}] ` +
        `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R /F3 ${f3} 0 R >> >> /Contents ${c} 0 R >>`));
    }
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
    objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
    let out = '%PDF-1.4\n%âãÏÓ\n';
    const offsets: number[] = [];
    objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;   // every character is one byte (WinAnsi)
    return bytes;
  }
}

/** One page drawn as SVG, for previews on screen. Helvetica where the system has it, Arial or a sans-serif otherwise. */
export class SvgPage implements Surface {
  readonly width: number;
  readonly height: number;
  private parts: string[] = [];
  constructor(width: number, height: number) { this.width = width; this.height = height; }

  text(x: number, y: number, s: string, o: TextOptions = {}): void {
    const size = o.size ?? 9, font = o.font ?? 'regular';
    const family = font === 'mono' ? "'Courier New', Courier, monospace" : 'Helvetica, Arial, sans-serif';
    const anchor = o.align === 'right' ? 'end' : o.align === 'center' ? 'middle' : 'start';
    const fill = grayCss(o.gray ?? 0);
    this.parts.push(`<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-size="${size}" font-family="${family}"${font !== 'regular' ? ' font-weight="bold"' : ''} text-anchor="${anchor}" fill="${fill}" xml:space="preserve">${xmlEsc(s)}</text>`);
  }
  line(x1: number, y1: number, x2: number, y2: number, o: { gray?: number; width?: number } = {}): void {
    this.parts.push(`<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="${grayCss(o.gray ?? 0.8)}" stroke-width="${o.width ?? 0.5}"/>`);
  }
  box(x: number, y: number, w: number, h: number, o: { gray?: number; fill?: number; width?: number } = {}): void {
    const fill = o.fill !== undefined ? grayCss(o.fill) : 'none';
    const stroke = o.gray !== undefined || o.fill === undefined ? ` stroke="${grayCss(o.gray ?? 0.4)}" stroke-width="${o.width ?? 0.6}"` : '';
    this.parts.push(`<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="${fill}"${stroke}/>`);
  }
  /** The SVG markup, scaled to `pxPerPt` (the page has a white background and a hairline edge). */
  svg(pxPerPt = 1.5): string {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${(this.width * pxPerPt).toFixed(0)}" height="${(this.height * pxPerPt).toFixed(0)}" viewBox="0 0 ${this.width.toFixed(2)} ${this.height.toFixed(2)}">`
      + `<rect width="100%" height="100%" fill="#fff"/>${this.parts.join('')}</svg>`;
  }
}
const grayCss = (g: number) => { const v = Math.round(Math.min(1, Math.max(0, g)) * 255); return `rgb(${v},${v},${v})`; };
const xmlEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

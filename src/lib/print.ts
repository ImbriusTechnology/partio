// Printing and saving PDFs: labels go to the label printer or the sheet printer chosen in Settings, or, with none
// chosen (and always on Windows, for now), open in the system's PDF viewer to print from there.
import { execute, queryOne } from './db.ts';
import { getSetting } from './reference.ts';
import type { Preset } from './labels.ts';

export interface Printer { name: string; description: string; is_default: boolean }

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

/** Whether PDFs can go straight to a printer here (macOS and Linux, through CUPS). */
export const directPrinting = () => call<boolean>('direct_printing').catch(() => false);
export const listPrinters = () => call<Printer[]>('list_printers');
export const printerPageSizes = (printer: string) => call<string[]>('printer_page_sizes', { printer });

/** Open a PDF in the system's viewer. */
export const openPdf = (fileName: string, bytes: Uint8Array) => call<string>('open_pdf', { fileName, bytes: Array.from(bytes) });

/** Save a PDF with the Save dialog, starting in the folder last saved to. Null if cancelled. */
export async function savePdf(title: string, fileName: string, bytes: Uint8Array): Promise<string | null> {
  const last = (await queryOne<{ value: string }>("SELECT value FROM setting WHERE key = 'last_save_dir'"))?.value ?? null;
  const path = await call<string | null>('save_binary_file', { title, name: fileName, bytes: Array.from(bytes), directory: last });
  if (path) {
    await execute("INSERT INTO setting (key, value) VALUES ('last_save_dir', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      [path.replace(/[\\/][^\\/]*$/, '')]);
  }
  return path;
}

export const PRINTER_SETTING = { label: 'label_printer', sheet: 'sheet_printer' } as const;

/** The paper size to ask the driver for: one of its own sizes matching the label (e.g. "62x29"), else a custom size if it allows them. */
export function autoPageSize(widthMm: number, heightMm: number, sizes: string[]): string | null {
  const n = (v: number) => String(Math.round(v * 10) / 10).replace('.', '\\.');
  const match = (a: number, b: number) => sizes.find((s) => new RegExp(`(^|\\D)${n(a)}\\s*[x×]\\s*${n(b)}(mm)?($|\\D)`, 'i').test(s));
  const exact = match(widthMm, heightMm) ?? match(heightMm, widthMm);
  if (exact) return exact;
  if (sizes.some((s) => /^Custom\./i.test(s))) return `Custom.${widthMm}x${heightMm}mm`;
  return null;
}

/** The printer a preset's labels go to, if one is chosen and direct printing works here. */
export async function printerFor(p: Preset): Promise<string | null> {
  if (!(await directPrinting())) return null;
  return getSetting(PRINTER_SETTING[p.printer]);
}

/**
 * Print a preset's PDF: straight to its printer when one is chosen, else open it in the PDF viewer.
 * Returns what happened, for the toast.
 */
export async function printPdf(p: Preset, fileName: string, bytes: Uint8Array): Promise<string> {
  const printer = await printerFor(p);
  if (!printer) { await openPdf(fileName, bytes); return 'Opened the PDF to print'; }
  let pageSize: string | null = null;
  if (p.sheet) pageSize = p.sheet.page[0] < 211 ? 'A4' : 'Letter';
  else {
    // Tape is fed with the label's short side across when turned; the driver's sizes name the tape width first.
    const [w, h] = p.turned ? [p.label[1], p.label[0]] : p.label;
    pageSize = autoPageSize(w, h, await printerPageSizes(printer).catch(() => []));
  }
  await call('print_pdf', { printer, fileName, bytes: Array.from(bytes), pageSize });
  return `Sent to ${printer.replace(/_/g, ' ')}`;
}

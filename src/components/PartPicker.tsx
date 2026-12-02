// A box for choosing a part: type a PN, MPN, vendor part number, name, value or any part of them, and pick from
// the list. When nothing matches, the closest parts are offered under "Close matches". Enter takes the
// highlighted part, or an exact PN/MPN/vendor part number if the list is empty (a scanned code, say).
import { useEffect, useRef, useState } from 'react';
import { quickFind, resolveCodeLoose, type PartListRow } from '../lib/parts.ts';
import { fmtQty } from './ui.tsx';

export interface PickedPart { id: number; pn: string; label: string; on_hand: number }

export const pickedFrom = (r: Pick<PartListRow, 'id' | 'pn' | 'name' | 'description' | 'on_hand'>): PickedPart => ({
  id: r.id, pn: r.pn, label: [r.name, r.description].filter(Boolean).join(' — '), on_hand: r.on_hand,
});

/** Look a part up by exactly what was typed (a code), for a box left without choosing from the list. */
async function exactPart(text: string): Promise<PickedPart | null> {
  const hit = await resolveCodeLoose(text);
  if (!hit) return null;
  const rows = await quickFind(hit.pn, 5);
  const r = rows.rows.find((x) => x.id === hit.id);
  return r ? pickedFrom(r) : { id: hit.id, pn: hit.pn, label: '', on_hand: 0 };
}

export function PartPicker({ value, onChange, placeholder = 'PN, name, MPN or vendor part number', autoFocus, initialText, exclude, disabled, showChosen = true }: {
  value: PickedPart | null;
  onChange: (p: PickedPart | null) => void;
  placeholder?: string;
  autoFocus?: boolean;
  initialText?: string;       // what to search for at first (a BOM's part number, say), when nothing is chosen
  exclude?: number;           // a part that can't be chosen (the part itself, when merging)
  disabled?: boolean;
  showChosen?: boolean;       // the chosen part's name and stock under the box
}) {
  const [text, setText] = useState(value?.pn ?? initialText ?? '');
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<PartListRow[]>([]);
  const [near, setNear] = useState(false);
  const [hi, setHi] = useState(0);
  const [searched, setSearched] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { if (value) setText(value.pn); }, [value?.id]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Search as you type, a moment after the last key.
  useEffect(() => {
    if (!open) return;
    const q = text.trim();
    if (!q || (value && q === value.pn)) { setRows([]); setNear(false); setSearched(''); return; }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await quickFind(q, 15);
        if (!live) return;
        setRows(r.rows.filter((x) => x.id !== exclude));
        setNear(r.near);
        setSearched(q);
        setHi(0);
      } catch { if (live) setRows([]); }
    }, 120);
    return () => { live = false; clearTimeout(t); };
  }, [text, open, exclude, value]);
  useEffect(() => { list.current?.querySelector('.sel')?.scrollIntoView({ block: 'nearest' }); }, [hi]);

  const choose = (p: PickedPart | null) => {
    onChange(p);
    setText(p?.pn ?? text);
    setOpen(false);
  };
  const takeTyped = async () => {
    const q = text.trim();
    if (!q) { if (value) onChange(null); return; }
    if (value && q === value.pn) return;
    const p = await exactPart(q);
    if (p && p.id !== exclude) choose(p); else if (value) onChange(null);
  };

  return (
    <div className="part-picker">
      <input ref={input} value={text} placeholder={placeholder} autoFocus={autoFocus} disabled={disabled} spellCheck={false} autoComplete="off"
        onFocus={(e) => { setOpen(true); requestAnimationFrame(() => e.target.select()); }}
        onChange={(e) => { setText(e.target.value); setOpen(true); }}
        onBlur={() => setTimeout(() => { setOpen(false); void takeTyped(); }, 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi((h) => Math.min(h + 1, rows.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            if (open && rows[hi] && searched === text.trim()) choose(pickedFrom(rows[hi])); else void takeTyped();
          } else if (e.key === 'Escape' && open && rows.length) { e.stopPropagation(); setOpen(false); }
        }} />
      {open && text.trim() && (!value || text.trim() !== value.pn) && searched === text.trim() && (
        <div className="loc-options part-options" ref={list}>
          {near && rows.length > 0 && <div className="part-near muted small">No exact match for “{searched}”. Close matches:</div>}
          {!rows.length && <div className="loc-option muted">No part matches “{searched}”</div>}
          {rows.map((r, i) => (
            <div key={r.id} className={`loc-option part-option ${i === hi ? 'sel' : ''}`} onMouseEnter={() => setHi(i)}
              onMouseDown={(e) => { e.preventDefault(); choose(pickedFrom(r)); }}>
              <span className="mono">{r.pn}</span>
              <span className="part-option-desc">{r.name ? <b>{r.name} </b> : null}<span className="muted">{r.description}</span></span>
              <span className="loc-note">{fmtQty(r.on_hand)} in stock</span>
            </div>
          ))}
        </div>
      )}
      {showChosen && value && text.trim() === value.pn && (
        <div className="part-chosen small muted clip">{value.label || value.pn} · {fmtQty(value.on_hand)} in stock</div>
      )}
    </div>
  );
}

// One part: its fields, stock by location, manufacturer and vendor parts, where it is used, merged duplicates, and history.
// Sources are edited in the part editor, so every change to a part happens in one form.
import { useState } from 'react';
import {
  KIND_LABEL, STATUS_LABEL, deleteBlocker, deletePart, getPart, mergeParts, setPartsStatus, setPreferredVendorPart,
  type PartDetail as Part,
} from '../lib/parts.ts';
import { listLocations } from '../lib/locations.ts';
import { getSetting, listVendors } from '../lib/reference.ts';
import { countStock, locationNotes, moveStock, receiveLocationFor, receiveStock, removeStock } from '../lib/stock.ts';
import { formatValue } from '../lib/values.ts';
import { listBuilds } from '../lib/builds.ts';
import { onOrder } from '../lib/purchasing.ts';
import { configuredApis, isApi, updatePrices, type VendorApi } from '../lib/vendorApi.ts';
import { PartPicker, type PickedPart } from './PartPicker.tsx';
import { ItemDialog } from './PurchasingView.tsx';
import { LabelDialog } from './LabelDialog.tsx';
import { BUILD_STATUS_LABEL, BuildView, buildSummary } from './BuildView.tsx';
import { IconCopy } from './icons.tsx';
import { PartEditor } from './PartEditor.tsx';
import { LocationPicker } from './LocationPicker.tsx';
import { Combo, ConfirmButton, Field, Modal, Select, copyText, fmtMoney, fmtQty, num, useAction, useLoad, useToast } from './ui.tsx';

type StockMode = 'receive' | 'move' | 'count' | 'remove';
type Dialog = { kind: 'edit' } | { kind: 'similar' } | { kind: 'merge' } | { kind: 'stock'; mode: StockMode; locationId?: number } | { kind: 'build'; id: number } | { kind: 'buy' } | { kind: 'label' };

/** Ledger kinds as they read in the stock history. */
const TXN_LABEL: Record<string, string> = {
  opening: 'opening', receive: 'received', move: 'moved', consume: 'used in build', build_output: 'built', adjust: 'adjusted', count: 'counted',
};

export function PartDetail({ id, refreshKey, onChanged, onOpenPart, onOpenLocation, onOpenAssembly, onDeleted }: {
  id: number; refreshKey: number; onChanged: () => void; onOpenPart: (id: number) => void;
  onOpenLocation?: (id: number) => void; onOpenAssembly?: (id: number) => void; onDeleted?: () => void;
}) {
  const { data: p, error, reload } = useLoad(() => getPart(id), [id, refreshKey]);
  const blocker = useLoad(() => deleteBlocker(id), [id, refreshKey]);
  const base = useLoad(async () => (await getSetting('base_currency')) ?? 'USD', []);
  const builds = useLoad(() => listBuilds({ assemblyId: id }), [id, refreshKey]);
  const coming = useLoad(async () => (await onOrder([id])).get(id) ?? null, [id, refreshKey]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const toast = useToast();
  const act = useAction();
  const changed = () => { setDialog(null); reload(); onChanged(); };
  // Vendor parts whose vendor has a lookup set up, and what the vendors said they have (from the last update here).
  const lookups = useLoad(async () => {
    const [apis, vendors] = await Promise.all([configuredApis().catch((): VendorApi[] => []), listVendors(true)]);
    return new Map(vendors.filter((v) => isApi(v.api_connector) && apis.includes(v.api_connector)).map((v) => [v.id, v.api_connector!]));
  }, [refreshKey]);
  const [vendorStock, setVendorStock] = useState<Map<number, number | null>>(new Map());
  const [updating, setUpdating] = useState(false);

  if (error) return <p className="error">{error}</p>;
  if (!p) return <p className="empty">Loading…</p>;

  const buyFrom = defaultVendorPart(p);
  const value = p.value_num !== null ? formatValue(p.value_num, p.value_unit) : p.value_text;
  const merged = p.merged_into_id !== null;
  return (
    <div className="part-detail">
      <header className="part-head">
        <div className="part-head-top">
          <button className="pn-chip" title="Copy PN" onClick={() => void copyText(p.pn).then(() => toast(`Copied ${p.pn}`))}>{p.pn} <IconCopy /></button>
          {p.status !== 'active' && <span className={`badge ${p.status}`}>{STATUS_LABEL[p.status]}</span>}
          <span className="spacer" />
          <div className="head-actions">
            {!merged && <button className="primary" onClick={() => setDialog({ kind: 'edit' })}>Edit</button>}
            <button onClick={() => setDialog({ kind: 'label' })} title="Print a label with this part's QR code">Label…</button>
            <button onClick={() => setDialog({ kind: 'similar' })} title="Start a new part with this one's category, package, tolerance, manufacturers and vendors">New similar</button>
            {!merged && (p.status === 'archived'
              ? <button onClick={() => void act(async () => { await setPartsStatus([p.id], 'active'); changed(); }, 'Restored')}>Restore</button>
              : <button title="Hide from lists and search; scans and old BOMs still find it"
                  onClick={() => void act(async () => { await setPartsStatus([p.id], 'archived'); changed(); }, `${p.pn} archived`)}>Archive</button>)}
            {blocker.data
              ? <button className="danger quiet" disabled title={`Can’t delete: ${blocker.data}. Archive it instead.`}>Delete</button>
              : <ConfirmButton className="danger quiet" label="Delete" confirmLabel="Delete permanently?"
                  onConfirm={() => void act(async () => { await deletePart(p.id); onChanged(); onDeleted?.(); }, `${p.pn} deleted`)} />}
          </div>
        </div>
        <div className="part-title">
          <div>
            {p.name && <div className="part-name">{p.name}</div>}
            <h2 className="part-desc">{p.description}</h2>
            <div className="meta">{[p.category?.replace(/ > /g, ' › '), p.kind !== 'component' ? KIND_LABEL[p.kind] : null].filter(Boolean).join(' · ')}</div>
          </div>
        </div>
      </header>
      {merged && (
        <p className="archived-note">
          Merged into <button className="link" onClick={() => onOpenPart(p.merged_into_id!)}>{p.merged_into_pn}</button>.
          Its stock and sources moved there; scans and searches for {p.pn} lead there too.
        </p>
      )}
      {!merged && p.status === 'archived' && <p className="archived-note">Archived: hidden from lists and search. Scans and old BOMs still find it.</p>}

      <dl className="facts card">
        <div><dt>Value</dt><dd>{value || '—'}{p.value_text && value !== p.value_text ? <span className="muted"> ({p.value_text})</span> : null}</dd></div>
        <div><dt>Tolerance</dt><dd>{p.tolerance_pct !== null ? `${p.tolerance_pct}%` : '—'}</dd></div>
        <div><dt>Package</dt><dd>{p.package ?? '—'}</dd></div>
        <div><dt>Usual location</dt><dd>{p.location && p.location_id
          ? <button className="link path-link" onClick={() => onOpenLocation?.(p.location_id!)}>{p.location}</button> : '—'}</dd></div>
        <div><dt>Buy from</dt><dd>{buyFrom ? <>{buyFrom.vendor} <span className="mono small">{buyFrom.sku}</span></> : '—'}</dd></div>
        <div><dt>Standard cost</dt><dd>{p.standard_cost !== null ? fmtMoney(p.standard_cost, base.data ?? 'USD') : '—'}</dd></div>
      </dl>
      {p.notes && <p className="notes">{p.notes}</p>}

      <section className="card">
        <div className="section-head">
          <h3>Stock <span className="muted">{fmtQty(p.on_hand)}{p.unit !== 'each' ? ` ${p.unit}` : ''}</span>
            {coming.data && (coming.data.ordered > 0 || coming.data.open > 0) && (
              <span className="muted small" style={{ fontWeight: 400, marginLeft: 8 }}>
                {[coming.data.ordered > 0 && `${fmtQty(coming.data.ordered)} on order`, coming.data.open > 0 && `${fmtQty(coming.data.open)} to buy`].filter(Boolean).join(' · ')}
              </span>
            )}</h3>
          {!merged && (
            <div className="actions">
              {p.status !== 'archived' && <button onClick={() => setDialog({ kind: 'buy' })}>Add to shopping list</button>}
              <button onClick={() => setDialog({ kind: 'stock', mode: 'receive' })}>Receive</button>
              <button onClick={() => setDialog({ kind: 'stock', mode: 'move' })} disabled={!p.stock.length}>Move</button>
            </div>
          )}
        </div>
        {p.stock.length ? (
          <table className="grid compact">
            <tbody>
              {p.stock.map((s) => (
                <tr key={s.location_id}>
                  <td className="stock-loc"><button className="link path-link" onClick={() => onOpenLocation?.(s.location_id)}>{s.path}</button> <span className="code-chip">{s.code}</span></td>
                  <td className="num">{fmtQty(s.qty)}</td>
                  <td className="row-actions">
                    <button className="link" onClick={() => setDialog({ kind: 'stock', mode: 'count', locationId: s.location_id })}>Count</button>
                    <button className="link" onClick={() => setDialog({ kind: 'stock', mode: 'remove', locationId: s.location_id })}>Remove</button>
                    <button className="link" onClick={() => setDialog({ kind: 'stock', mode: 'move', locationId: s.location_id })}>Move</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted">None in stock.</p>}
      </section>

      <section className="card">
        <div className="section-head">
          <h3>Manufacturer parts</h3>
          {!merged && <div className="actions">
            {(() => {
              const ids = p.mfrParts.flatMap((m) => m.vendorParts.filter((v) => lookups.data?.has(v.vendor_id)).map((v) => v.id));
              return ids.length > 0 && (
                <button disabled={updating} title="Get the latest prices, minimums and stock from the vendors" onClick={() => void act(async () => {
                  setUpdating(true);
                  try {
                    const res = await updatePrices(ids);
                    setVendorStock(new Map(res.filter((r) => r.ok).map((r) => [r.vendor_part_id, r.stock])));
                    reload(); onChanged();
                    const bad = res.filter((r) => !r.ok);
                    toast(bad.length ? `Updated ${res.length - bad.length} of ${res.length}. ${bad.map((b) => `${b.sku}: ${b.message}`).join('; ')}` : `Prices updated from ${[...new Set(res.map((r) => r.vendor))].join(' and ')}`, bad.length ? 'error' : 'ok');
                  } finally { setUpdating(false); }
                })}>{updating ? 'Updating…' : 'Update prices'}</button>
              );
            })()}
            <button onClick={() => setDialog({ kind: 'edit' })}>Edit sources</button>
          </div>}
        </div>
        {p.mfrParts.length === 0 && <p className="muted">No manufacturer parts yet.</p>}
        {p.mfrParts.map((m) => (
          <div key={m.id} className="mfr">
            <div className="mfr-head">
              <span className="mfr-name">{m.manufacturer}</span> <span className="mpn">{m.mpn ?? <em className="muted">MPN unknown</em>}</span>
              {m.preferred ? <span className="badge">preferred</span> : null}
              {m.lifecycle !== 'active' && <span className={`badge ${m.lifecycle}`}>{m.lifecycle}</span>}
              <span className="spacer" />
              {m.datasheet_url && <a href={m.datasheet_url} target="_blank" rel="noreferrer">Datasheet</a>}
            </div>
            {m.description && <div className="muted small">{m.description}</div>}
            {m.vendorParts.length > 0 && (
              <table className="grid compact vendor-table">
                <tbody>
                  {m.vendorParts.map((v) => (
                    <tr key={v.id}>
                      <td>
                        <button className={`star ${v.preferred ? 'on' : ''}`} title={v.preferred ? 'Bought from here by default' : 'Buy from here by default'}
                          onClick={() => void act(async () => { await setPreferredVendorPart(p.id, v.id); changed(); }, `${v.vendor} ${v.sku} is now the default`)}>
                          {v.preferred ? '★' : '☆'}
                        </button>
                        {v.vendor}
                      </td>
                      <td className="mono">{v.url ? <a href={v.url} target="_blank" rel="noreferrer">{v.sku}</a> : v.sku}</td>
                      <td className="small breaks" title={v.prices_checked_at ? `Prices checked ${v.prices_checked_at}` : 'Prices not checked'}>
                        {v.breaks.length ? <><span className="muted">{v.currency ?? ''}</span> {v.breaks.slice(0, 4).map((b) => `${b.qty}+ ${fmtMoney(b.unit_price, '').trim()}`).join(' · ')}</> : ''}
                        {v.moq && v.moq > 1 ? <span className="muted"> · min {fmtQty(v.moq)}</span> : null}
                        {v.order_multiple && v.order_multiple > 1 ? <span className="muted"> · ×{fmtQty(v.order_multiple)}</span> : null}
                      </td>
                      <td className="small muted num" style={{ width: 110 }}>
                        {vendorStock.has(v.id) ? (vendorStock.get(v.id) != null ? `${fmtQty(vendorStock.get(v.id)!)} at ${v.vendor}` : '')
                          : v.prices_checked_at ? `checked ${v.prices_checked_at.slice(0, 10)}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))}
      </section>

      {(p.bomRevs.length > 0 || p.kind === 'assembly') && (
        <section className="card">
          <div className="section-head">
            <h3>Bill of materials</h3>
            {onOpenAssembly && <div className="actions"><button onClick={() => onOpenAssembly(p.id)}>{p.bomRevs.length ? 'Open BOM' : 'Add a BOM'}</button></div>}
          </div>
          <p className="muted small">{p.bomRevs.length ? p.bomRevs.map((r) => `Rev ${r.rev} (${r.lines} lines, ${r.status})`).join(' · ') : 'No BOM yet.'}</p>
        </section>
      )}

      {(builds.data?.length ?? 0) > 0 && (
        <section className="card">
          <h3>Builds</h3>
          <table className="grid compact">
            <tbody>
              {builds.data!.map((b) => (
                <tr key={b.id} className="clickable" onClick={() => setDialog({ kind: 'build', id: b.id })}>
                  <td className="mono" style={{ width: 64 }}>{b.code}</td>
                  <td>{buildSummary(b)}{b.status === 'complete' && b.bom_status === 'draft' ? ' · draft BOM' : ''}</td>
                  <td className="muted small">{(b.completed_at ?? b.created_at ?? '').slice(0, 10)}</td>
                  <td style={{ width: 90 }}><span className={`status-pill ${b.status}`}>{BUILD_STATUS_LABEL[b.status]}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {p.usedIn.length > 0 && (
        <section className="card">
          <h3>Used in</h3>
          <table className="grid compact">
            <tbody>
              {p.usedIn.map((u, i) => (
                <tr key={i} onClick={() => (onOpenAssembly ?? onOpenPart)(u.assembly_id)} className="clickable" title="Open its BOM">
                  <td className="pn">{u.assembly_pn}</td><td>{u.assembly_desc}</td><td>Rev {u.rev}</td>
                  <td className="num">{fmtQty(u.qty)}</td><td className="muted small">{u.designators ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {!merged && (
        <section className="card">
          <div className="section-head">
            <h3>Duplicates</h3>
            <div className="actions"><button className="link" onClick={() => setDialog({ kind: 'merge' })}>Merge a duplicate into this…</button></div>
          </div>
          {p.mergedFrom.length
            ? <p className="small">Merged in: {p.mergedFrom.map((m, i) => <span key={m.id}>{i ? ', ' : ''}<button className="link" onClick={() => onOpenPart(m.id)}>{m.pn}</button></span>)}
                <span className="muted"> — their PNs still lead here</span></p>
            : <p className="muted small">None.</p>}
        </section>
      )}

      {p.history.length > 0 && (
        <section className="card">
          <h3>Stock history</h3>
          <table className="grid compact history">
            <tbody>
              {p.history.map((h, i) => (
                <tr key={i}>
                  <td className="muted small">{h.at.slice(0, 16)}</td><td>{TXN_LABEL[h.kind] ?? h.kind}</td>
                  <td className={`num ${h.qty_delta < 0 ? 'neg' : ''}`}>{h.qty_delta > 0 ? '+' : ''}{fmtQty(h.qty_delta)}</td>
                  <td className="small">{h.path}</td><td className="muted small">{[h.vendor, h.order_ref, h.note].filter(Boolean).join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {dialog?.kind === 'edit' && <PartEditor part={p} onClose={() => setDialog(null)} onSaved={changed} />}
      {dialog?.kind === 'similar' && (
        <PartEditor template={p} onClose={() => setDialog(null)} onSaved={(newId) => { setDialog(null); onChanged(); onOpenPart(newId); }} />
      )}
      {dialog?.kind === 'merge' && <MergeDialog part={p} onClose={() => setDialog(null)} onDone={changed} />}
      {dialog?.kind === 'label' && <LabelDialog kind="part" ids={[p.id]} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'buy' && <ItemDialog partId={p.id} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); reload(); onChanged(); }} />}
      {dialog?.kind === 'build' && (
        <BuildView key={dialog.id} buildId={dialog.id} onClose={() => setDialog(null)} onChanged={() => { reload(); onChanged(); }}
          onOpenPart={(pid) => { setDialog(null); onOpenPart(pid); }} onOpenBuild={(bid) => setDialog({ kind: 'build', id: bid })} />
      )}
      {dialog?.kind === 'stock' && (
        <StockDialog part={p} mode={dialog.mode} locationId={dialog.locationId} currency={base.data ?? 'USD'} onClose={() => setDialog(null)} onDone={changed} />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ stock

function StockDialog({ part, mode, locationId, currency, onClose, onDone }: {
  part: Part; mode: StockMode; locationId?: number; currency: string; onClose: () => void; onDone: () => void;
}) {
  const act = useAction();
  const toast = useToast();
  const locs = useLoad(() => listLocations(), []);
  const vendors = useLoad(() => listVendors(), []);
  const [from, setFrom] = useState<number | null>(locationId ?? part.stock[0]?.location_id ?? null);
  const [to, setTo] = useState<number | null>(mode === 'receive' ? locationId ?? receiveLocationFor(part) : null);
  const [qty, setQty] = useState(mode === 'count' ? String(part.stock.find((s) => s.location_id === locationId)?.qty ?? '') : '');
  const [mfrPartId, setMfrPartId] = useState<number | null>(part.mfrParts.find((m) => m.preferred)?.id ?? null);
  const knownVps = part.mfrParts.flatMap((m) => m.vendorParts.map((v) => ({ ...v, mfr_part_id: m.id })));
  const firstVp = defaultVendorPart(part);
  const [vendorId, setVendorId] = useState<number | null>(mode === 'receive' ? firstVp?.vendor_id ?? null : null);
  const [sku, setSku] = useState(mode === 'receive' ? firstVp?.sku ?? '' : '');
  const [cost, setCost] = useState('');
  const [orderRef, setOrderRef] = useState('');
  const [note, setNote] = useState('');
  const stockOptions = part.stock.map((s) => ({ value: s.location_id, label: `${s.path} (${fmtQty(s.qty)})` }));
  const notes = locationNotes(part);
  const skusFor = knownVps.filter((v) => v.vendor_id === vendorId);
  const chooseVendor = (id: number | null) => {
    setVendorId(id);
    const known = knownVps.filter((v) => v.vendor_id === id);
    setSku(known.find((v) => v.mfr_part_id === mfrPartId)?.sku ?? known[0]?.sku ?? '');
  };
  const title = { receive: 'Receive stock', move: 'Move stock', count: 'Count stock', remove: 'Remove stock' }[mode];
  const noLocations = locs.data?.length === 0;

  const submit = () => act(async () => {
    const n = num(qty);
    if (n === null) throw new Error('Enter a quantity');
    if (mode === 'receive') {
      if (!to) throw new Error('Choose a location');
      const r = await receiveStock(part.id, to, n, { mfrPartId, vendorId, sku: sku || null, unitCost: num(cost), orderRef: orderRef || null, note: note || null });
      if (r.addedVendorPart) toast(`${sku} added to this part’s sources`);
    } else if (mode === 'move') {
      if (!from || !to) throw new Error('Choose both locations');
      await moveStock(part.id, from, to, n, note || null);
    } else if (mode === 'count') {
      if (!from) throw new Error('Choose a location');
      await countStock(part.id, from, n, note || null);
    } else {
      if (!from) throw new Error('Choose a location');
      await removeStock(part.id, from, Math.abs(n), note || null);
    }
    onDone();
  }, 'Stock updated');

  return (
    <Modal title={`${title} · ${part.pn}`} onClose={onClose}
      footer={<><span className="spacer" /><button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={noLocations} onClick={() => void submit()}>{title.split(' ')[0]}</button></>}>
      {noLocations && <p className="small">There are no locations yet. Add some on the Locations screen first.</p>}
      <div className="form-grid">
        {mode !== 'receive' && (
          <Field label={mode === 'move' ? 'From' : 'Location'}>
            {stockOptions.length
              ? <Select value={from} onChange={setFrom} options={stockOptions} />
              : <LocationPicker value={from} onChange={setFrom} locations={locs.data ?? []} notes={notes} />}
          </Field>
        )}
        {(mode === 'receive' || mode === 'move') && (
          <Field label={mode === 'move' ? 'To' : 'Into'}><LocationPicker value={to} onChange={setTo} locations={locs.data ?? []} notes={notes} /></Field>
        )}
        <Field label={mode === 'count' ? 'Counted quantity' : 'Quantity'}>
          <input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter') void submit(); }} />
        </Field>
        {mode === 'receive' && (
          <>
            <Field label="Manufacturer part" wide>
              <Select value={mfrPartId} onChange={setMfrPartId} empty="Not recorded"
                options={part.mfrParts.map((m) => ({ value: m.id, label: `${m.manufacturer} ${m.mpn ?? ''}` }))} />
            </Field>
            <Field label="Bought from" hint="Vendors are added in Settings">
              <Select value={vendorId} onChange={chooseVendor} empty="Not recorded" options={(vendors.data ?? []).map((v) => ({ value: v.id, label: v.name }))} />
            </Field>
            <Field label="Vendor part number" hint={sku && vendorId && !skusFor.some((v) => v.sku.toLowerCase() === sku.trim().toLowerCase())
              ? 'New for this part: it will be added to its sources' : 'Optional'}>
              <Combo value={sku} onChange={setSku} options={skusFor.map((v) => v.sku)} placeholder={vendorId ? '' : 'Choose a vendor first'} />
            </Field>
            <Field label={`Unit price (${currency})`} hint="Optional; in your base currency"><input value={cost} onChange={(e) => setCost(e.target.value)} inputMode="decimal" /></Field>
            <Field label="Order number"><input value={orderRef} onChange={(e) => setOrderRef(e.target.value)} /></Field>
          </>
        )}
        <Field label="Note" wide><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function MergeDialog({ part, onClose, onDone }: { part: Part; onClose: () => void; onDone: () => void }) {
  const act = useAction();
  const [picked, setPicked] = useState<PickedPart | null>(null);
  const [found, setFound] = useState<Part | null>(null);
  const pick = (p: PickedPart | null) => act(async () => {
    setPicked(p);
    setFound(p ? (await getPart(p.id)) ?? null : null);
  });
  const merge = () => act(async () => { if (found) { await mergeParts(part.id, found.id); onDone(); } }, 'Merged');
  return (
    <Modal title={`Merge a duplicate into ${part.pn}`} onClose={onClose}
      footer={<><span className="spacer" /><button onClick={onClose}>Cancel</button><button className="primary" disabled={!found} onClick={() => void merge()}>Merge</button></>}>
      <p className="small">The duplicate’s stock, manufacturer and vendor parts, BOM lines and documents move to <b>{part.pn}</b>.
        The duplicate is archived and keeps its own history; scanning or searching its PN leads to {part.pn}.</p>
      <PartPicker value={picked} onChange={(p) => void pick(p)} exclude={part.id} autoFocus showChosen={false}
        placeholder="The duplicate: its PN, name, MPN or vendor part number" />
      {found && <p className="found"><b>{found.pn}</b> {found.name ? `${found.name} · ` : ''}{found.description} — {fmtQty(found.on_hand)} in stock</p>}
    </Modal>
  );
}

/** The vendor part a purchase would use: starred on the preferred manufacturer part first, then starred, then cheapest. */
function defaultVendorPart(part: Part) {
  const all = part.mfrParts.flatMap((m) => m.vendorParts.map((v) => ({ ...v, mfr_part_id: m.id, mpref: !!m.preferred })));
  const first = (v: (typeof all)[number]) => v.breaks[0]?.unit_price ?? Infinity;
  return [...all].sort((a, b) =>
    Number(b.mpref && !!b.preferred) - Number(a.mpref && !!a.preferred) || Number(!!b.preferred) - Number(!!a.preferred)
    || Number(b.mpref) - Number(a.mpref) || first(a) - first(b) || a.id - b.id)[0];
}

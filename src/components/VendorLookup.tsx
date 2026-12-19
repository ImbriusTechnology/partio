// Looking a part up at a vendor (DigiKey, Mouser, element14) and choosing the result to use.
import { useEffect, useState } from 'react';
import { API_LABEL, lookup, lookupPrice, type Lookup, type VendorApi } from '../lib/vendorApi.ts';
import { Field, Modal, Select, fmtMoney, fmtQty } from './ui.tsx';

export function LookupDialog({ apis, initialApi, initialCode, title = 'Look up at a vendor', onClose, onPick }: {
  apis: VendorApi[]; initialApi?: VendorApi | null; initialCode: string; title?: string;
  onClose: () => void; onPick: (l: Lookup) => void;
}) {
  const [api, setApi] = useState<VendorApi | null>(initialApi && apis.includes(initialApi) ? initialApi : apis[0] ?? null);
  const [code, setCode] = useState(initialCode);
  const [asked, setAsked] = useState<{ api: VendorApi; code: string } | null>(api && initialCode.trim() ? { api, code: initialCode.trim() } : null);
  const [results, setResults] = useState<{ loading: boolean; error: string | null; data: Lookup[] | null }>({ loading: false, error: null, data: null });
  const [sel, setSel] = useState(0);
  useEffect(() => {
    if (!asked) return;
    let live = true;
    setResults({ loading: true, error: null, data: null });
    lookup(asked.api, asked.code).then(
      (data) => { if (live) { setResults({ loading: false, error: null, data }); setSel(0); } },
      (e) => { if (live) setResults({ loading: false, error: e instanceof Error ? e.message : String(e), data: null }); });
    return () => { live = false; };
  }, [asked]);
  const search = () => { if (api && code.trim()) setAsked({ api, code: code.trim() }); };
  const rows = results.data ?? [];

  return (
    <Modal title={title} onClose={onClose} xwide
      footer={<>
        <span className="muted small">Fills in the vendor part number, prices, minimum and packaging, and the MPN and datasheet if they’re blank.</span>
        <span className="spacer" />
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!rows[sel]} onClick={() => rows[sel] && onPick(rows[sel])}>Use this one</button>
      </>}>
      {!apis.length ? (
        <p>No vendor lookups are set up yet. Add your API keys in Settings → Vendor lookups.</p>
      ) : (
        <div className="form-grid">
          {apis.length > 1 && (
            <Field label="Vendor">
              <Select<VendorApi> value={api} onChange={setApi} options={apis.map((a) => ({ value: a, label: API_LABEL[a] }))} />
            </Field>
          )}
          <Field label="Their part number or an MPN" wide={apis.length <= 1}>
            <div className="row">
              <input className="mono" value={code} autoFocus onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } }} style={{ flex: 1 }} />
              <button className="primary" disabled={!api || !code.trim()} onClick={search}>Look up</button>
            </div>
          </Field>
        </div>
      )}
      {results.loading && <p className="muted small">Asking {asked ? API_LABEL[asked.api] : ''}…</p>}
      {results.error && <p className="error small">{results.error}</p>}
      {results.data && !rows.length && <p className="muted small">{asked ? API_LABEL[asked.api] : 'The vendor'} found nothing for “{asked?.code}”.</p>}
      {rows.length > 0 && (
        <div className="table-wrap" style={{ maxHeight: 360 }}>
          <table className="grid compact lookup-results">
            <thead><tr><th style={{ width: 24 }} /><th>Their part no.</th><th>Manufacturer part</th><th>Description</th><th>Packaging</th>
              <th className="num">In stock</th><th className="num">1</th><th className="num">10</th><th className="num">100</th></tr></thead>
            <tbody>
              {rows.map((l, i) => (
                <tr key={`${l.sku}-${i}`} className={`clickable ${i === sel ? 'sel' : ''}`} onClick={() => setSel(i)} onDoubleClick={() => onPick(l)}>
                  <td><input type="radio" checked={i === sel} onChange={() => setSel(i)} /></td>
                  <td className="mono">{l.sku}</td>
                  <td className="small">{l.manufacturer} <span className="mono">{l.mpn}</span>
                    {l.lifecycle && !/^active$/i.test(l.lifecycle) && <span className="badge obsolete" style={{ marginLeft: 4 }}>{l.lifecycle}</span>}</td>
                  <td className="small clip" title={l.detail ?? l.description ?? ''}>{l.description}</td>
                  <td className="small">{l.packaging}{l.moq && l.moq > 1 ? ` · min ${fmtQty(l.moq)}` : ''}{l.multiple ? ` · ×${fmtQty(l.multiple)}` : ''}</td>
                  <td className="num">{l.stock != null ? fmtQty(l.stock) : ''}</td>
                  {[1, 10, 100].map((q) => {
                    const p = l.breaks.length ? lookupPrice(l, q) : null;
                    return <td key={q} className="num small">{p != null ? fmtMoney(p, l.currency ?? '') : ''}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

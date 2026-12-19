// Settings: the library (where it is, backups, base currency), vendors, vendor lookups, label printers, and packages.
import { useState } from 'react';
import { backupLibrary, libraryInfo, openExternal, query } from '../lib/db.ts';
import {
  CONNECTORS, addPackage, addVendor, deletePackage, deleteRate, deleteVendor, getSetting, listPackages, setSetting, listRates, listVendors, packageLabel,
  setPackageAliases, setRate, updatePackage, updateVendor, type PackageRow, type Rate, type Vendor,
} from '../lib/reference.ts';
import { demoFiles } from '../demo/index.ts';
import { DEMO, demoCounts, loadDemo, removeDemo, setBaseCurrency } from '../lib/setup.ts';
import { secretHas, secretSet } from '../lib/secrets.ts';
import {
  API_LABEL, DIGIKEY_CURRENCIES, DIGIKEY_SITES, ELEMENT14_STORES, SIGN_UP, apiSettings, saveApiSettings, testApi, type ApiSettings, type VendorApi,
} from '../lib/vendorApi.ts';
import { DEFAULT_OPTIONS, PRESETS, labelsPdf, partLabelData } from '../lib/labels.ts';
import { PRINTER_SETTING, directPrinting, listPrinters, printPdf } from '../lib/print.ts';
import { ImportExportSection } from './ImportExport.tsx';
import { ConfirmButton, Field, Modal, SearchInput, Select, useAction, useLoad, useToast } from './ui.tsx';

export function SettingsView({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  return (
    <div className="settings-view">
      <LibrarySection refreshKey={refreshKey} onChanged={onChanged} />
      <RatesSection refreshKey={refreshKey} onChanged={onChanged} />
      <ImportExportSection onChanged={onChanged} />
      <DemoSection refreshKey={refreshKey} onChanged={onChanged} />
      <VendorsSection refreshKey={refreshKey} onChanged={onChanged} />
      <LookupsSection refreshKey={refreshKey} onChanged={onChanged} />
      <LabelsSection refreshKey={refreshKey} />
      <PackagesSection refreshKey={refreshKey} onChanged={onChanged} />
    </div>
  );
}

// ------------------------------------------------------------------ library

/** A file path that may wrap after any slash (and only there), so a long path breaks between folders. */
function breakable(path: string | undefined) {
  if (!path) return '…';
  return path.split(/(?<=[/\\])/).map((seg, i) => <span key={i}>{seg}<wbr /></span>);
}

function LibrarySection({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const act = useAction();
  const info = useLoad(libraryInfo, [refreshKey]);
  const [tick, setTick] = useState(0);
  const base = useLoad(() => getSetting('base_currency'), [tick]);
  const schema = useLoad(() => query<{ name: string }>('SELECT name FROM _migrations ORDER BY name'), []);
  const [currency, setCurrency] = useState<string | null>(null);
  const shown = currency ?? base.data ?? '';
  return (
    <section className="card">
      <h3>Library</h3>
      <dl className="path-list">
        <dt>Database</dt><dd className="mono">{breakable(info.data?.database)}</dd>
        <dt>Backups</dt><dd className="mono">{breakable(info.data?.backupDir)}</dd>
        <dt>Schema</dt><dd>{schema.data?.map((m) => m.name.replace(/\.sql$/, '')).join(', ') ?? '…'}</dd>
      </dl>
      <p className="small muted">A backup is written the first time Partio opens each day; the newest 30 are kept.</p>
      <div className="row">
        <button onClick={() => void act(async () => { const path = await backupLibrary(); return path; }, 'Backed up')}>Back up now</button>
        <span className="spacer" />
        <Field label="Base currency" hint="Costs are stored in this currency. Changing it sets the other exchange rates to 0 until you enter them again; existing costs aren’t converted.">
          <div className="row">
            <input value={shown} onChange={(e) => setCurrency(e.target.value.toUpperCase().slice(0, 3))} style={{ width: 70 }} className="mono" />
            <button disabled={currency === null || currency === base.data}
              onClick={() => void act(async () => {
                await setBaseCurrency(shown);
                setCurrency(null);
                setTick((t) => t + 1);
                onChanged();   // the exchange rates below are relative to the base, so they reload too
              }, 'Base currency saved')}>Save</button>
          </div>
        </Field>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ exchange rates

function RatesSection({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const act = useAction();
  const [tick, setTick] = useState(0);
  const rates = useLoad(listRates, [refreshKey, tick]);
  const base = useLoad(async () => (await getSetting('base_currency')) ?? 'USD', [refreshKey, tick]);
  const [currency, setCurrency] = useState('');
  const [value, setValue] = useState('');
  const b = base.data ?? 'USD';
  const done = () => { setTick((t) => t + 1); onChanged(); };
  const add = () => act(async () => {
    await setRate(currency, Number(value));
    setCurrency('');
    setValue('');
    done();
  }, `${currency.toUpperCase()} rate saved`);
  return (
    <section className="card">
      <h3>Exchange rates</h3>
      <p className="small muted">How much one unit of each currency is worth in your base currency ({b}). Used to convert costs
        given in other currencies, for example in CSV imports. Rates aren’t updated automatically: check them now and then.</p>
      <table className="grid compact rates">
        <thead><tr><th>Currency</th><th>Rate</th><th>Updated</th><th /></tr></thead>
        <tbody>
          {(rates.data ?? []).map((r) => <RateRow key={`${r.currency}:${r.to_base}:${b}`} rate={r} base={b} onSaved={done} />)}
          <tr>
            <td><input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase().slice(0, 3))} placeholder="EUR" className="mono" style={{ width: 70 }} /></td>
            <td>1 {currency || '…'} = <input value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" placeholder="1.08" style={{ width: 90 }}
              onKeyDown={(e) => { if (e.key === 'Enter') void add(); }} /> {b}</td>
            <td />
            <td className="row-actions"><button disabled={!currency || !value} onClick={() => void add()}>Add</button></td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

function RateRow({ rate, base, onSaved }: { rate: Rate; base: string; onSaved: () => void }) {
  const act = useAction();
  const unset = rate.to_base <= 0;
  const [value, setValue] = useState(unset ? '' : String(rate.to_base));
  const isBase = rate.currency === base;
  const changed = value.trim() !== (unset ? '' : String(rate.to_base)) && value.trim() !== '';
  const save = () => act(async () => { await setRate(rate.currency, Number(value)); onSaved(); }, `${rate.currency} rate saved`);
  const inverse = rate.to_base > 0 ? Number((1 / rate.to_base).toPrecision(4)) : null;
  return (
    <tr className={unset && !isBase ? 'unset' : ''}>
      <td className="mono">{rate.currency}{isBase && <span className="muted small"> (base)</span>}</td>
      <td>
        {isBase ? <>1 {base} = 1 {base}</> : <>
          1 {rate.currency} = <input value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" style={{ width: 90 }}
            placeholder={unset ? 'not set' : ''} onKeyDown={(e) => { if (e.key === 'Enter' && changed) void save(); }} /> {base}
          {inverse !== null
            ? <span className="muted small"> · 1 {base} = {inverse} {rate.currency}</span>
            : <span className="warn-text small"> · not set: enter a rate</span>}
        </>}
      </td>
      <td className="small muted">{unset && !isBase ? '' : rate.updated_at?.slice(0, 10) ?? ''}</td>
      <td className="row-actions">
        {!isBase && changed && <button onClick={() => void save()}>Save</button>}
        {!isBase && !changed && <ConfirmButton className="link" label="Remove" confirmLabel="Remove?"
          onConfirm={() => void act(async () => { await deleteRate(rate.currency); onSaved(); }, `${rate.currency} rate removed`)} />}
      </td>
    </tr>
  );
}

// ------------------------------------------------------------------ demo library

function DemoSection({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const act = useAction();
  const toast = useToast();
  const counts = useLoad(demoCounts, [refreshKey]);
  const loaded = !!(counts.data && (counts.data.parts || counts.data.locations));
  return (
    <section className="card">
      <h3>Demo library</h3>
      {loaded ? (
        <>
          <p className="small">The demo library is loaded: {counts.data!.parts} parts and {counts.data!.locations} locations, marked “{DEMO}”.
            Removing it keeps any demo part you’ve used since (stock changes, BOMs, the shopping list) and any location still holding them; they become yours.</p>
          <ConfirmButton className="danger" label="Remove demo data" confirmLabel="Remove the demo library?"
            onConfirm={() => void act(async () => {
              const r = await removeDemo();
              onChanged();
              toast(`Removed ${r.removedParts} demo parts and ${r.removedLocations} locations${r.keptParts ? `; kept ${r.keptParts} parts you’ve used` : ''}`);
            })} />
        </>
      ) : (
        <>
          <p className="small muted">About 25 example parts, with locations, stock and suppliers, to try things out on. Their PNs start at 90001.</p>
          <button onClick={() => void act(async () => { await loadDemo(demoFiles()); onChanged(); }, 'Demo library loaded')}>Load the demo library</button>
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ vendors

function VendorsSection({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const [tick, setTick] = useState(0);
  const vendors = useLoad(() => listVendors(true), [refreshKey, tick]);
  const counts = useLoad(() => query<{ vendor_id: number; n: number }>('SELECT vendor_id, COUNT(*) AS n FROM vendor_part GROUP BY vendor_id'), [refreshKey, tick]);
  const [editing, setEditing] = useState<Vendor | 'new' | null>(null);
  const used = (id: number) => counts.data?.find((c) => c.vendor_id === id)?.n ?? 0;
  const done = () => { setEditing(null); setTick((t) => t + 1); onChanged(); };
  return (
    <section className="card">
      <div className="section-head">
        <h3>Vendors</h3>
        <div className="actions"><button onClick={() => setEditing('new')}>Add vendor</button></div>
      </div>
      {vendors.data?.length === 0 && <p className="muted small">No vendors yet. Add the distributors you buy from, such as DigiKey, Mouser or LCSC.</p>}
      {!!vendors.data?.length && (
        <table className="grid compact">
          <thead><tr><th>Name</th><th>Currency</th><th>Website</th><th>Connects to</th><th className="num">Vendor parts</th><th /></tr></thead>
          <tbody>
            {vendors.data.map((v) => (
              <tr key={v.id} className={v.active ? '' : 'dim'}>
                <td>{v.name}{v.active ? '' : <span className="muted small"> (inactive)</span>}</td>
                <td className="mono">{v.currency}</td>
                <td className="small">{v.website ?? ''}</td>
                <td className="small">{CONNECTORS.find((c) => c.value === v.api_connector)?.label ?? ''}</td>
                <td className="num">{used(v.id) || ''}</td>
                <td className="row-actions"><button className="link" onClick={() => setEditing(v)}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && <VendorDialog vendor={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onDone={done} />}
    </section>
  );
}

function VendorDialog({ vendor, onClose, onDone }: { vendor: Vendor | null; onClose: () => void; onDone: () => void }) {
  const act = useAction();
  const [name, setName] = useState(vendor?.name ?? '');
  const [currency, setCurrency] = useState(vendor?.currency ?? 'USD');
  const [website, setWebsite] = useState(vendor?.website ?? '');
  const [active, setActive] = useState(vendor ? !!vendor.active : true);
  const [conn, setConn] = useState<string | null>(vendor?.api_connector ?? null);
  const save = () => act(async () => {
    if (vendor) await updateVendor(vendor.id, { name, currency, website, active, api_connector: conn });
    else await addVendor(name, currency, website, conn);
    onDone();
  }, vendor ? 'Vendor saved' : `${name.trim()} added`);
  return (
    <Modal title={vendor ? `Edit ${vendor.name}` : 'Add a vendor'} onClose={onClose}
      footer={<>
        {vendor && <ConfirmButton className="danger quiet" label="Delete" confirmLabel="Delete this vendor?"
          onConfirm={() => void act(async () => { await deleteVendor(vendor.id); onDone(); }, 'Vendor deleted')} />}
        <span className="spacer" /><button onClick={onClose}>Cancel</button><button className="primary" onClick={() => void save()}>Save</button>
      </>}>
      <div className="form-grid">
        <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        <Field label="Currency" hint="The currency its prices are in"><input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase().slice(0, 3))} className="mono" /></Field>
        <Field label="Website" wide><input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://…" /></Field>
        <Field label="Connects to" hint="For price lookups (DigiKey, Mouser, element14) and the cart CSV's column names" wide>
          <Select<string> value={conn} onChange={setConn} empty="Nothing (a vendor with no lookups)" options={CONNECTORS} />
        </Field>
        {vendor && <Field label="Active"><label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Offered when adding vendor parts</label></Field>}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ vendor lookups

/** The secret each API needs, by its name in secure storage. */
const SECRET: Record<VendorApi, { name: string; label: string }> = {
  digikey: { name: 'digikey_client_secret', label: 'Client secret' },
  mouser: { name: 'mouser_api_key', label: 'Search API key' },
  element14: { name: 'element14_api_key', label: 'API key' },
};

function LookupsSection({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const [tick, setTick] = useState(0);
  const settings = useLoad(apiSettings, [refreshKey, tick]);
  const has = useLoad(async () => {
    const out = {} as Record<VendorApi, boolean>;
    for (const a of Object.keys(SECRET) as VendorApi[]) out[a] = await secretHas(SECRET[a].name).catch(() => false);
    return out;
  }, [tick]);
  const done = () => { setTick((t) => t + 1); onChanged(); };
  return (
    <section className="card">
      <div className="section-head"><h3>Vendor lookups</h3></div>
      <p className="muted small">
        Look parts up and update prices straight from DigiKey, Mouser and element14. Each vendor gives you free API access
        for your own use: sign up with the link, then paste your key here. Keys are kept in your system’s secure storage
        (Keychain, Credential Manager or Secret Service), never in the library or its backups. A vendor uses a lookup
        when it’s connected to it, under Vendors above.
      </p>
      {settings.data && has.data && (['digikey', 'mouser', 'element14'] as VendorApi[]).map((a) => (
        <LookupRow key={a} api={a} settings={settings.data!} hasKey={has.data![a]} onDone={done} />
      ))}
    </section>
  );
}

function LookupRow({ api, settings, hasKey, onDone }: { api: VendorApi; settings: ApiSettings; hasKey: boolean; onDone: () => void }) {
  const act = useAction();
  const toast = useToast();
  const [key, setKey] = useState('');
  const [clientId, setClientId] = useState(settings.digikeyClientId);
  const [testing, setTesting] = useState(false);
  const ready = hasKey && (api !== 'digikey' || !!settings.digikeyClientId);
  const save = () => act(async () => {
    if (api === 'digikey') await saveApiSettings({ digikeyClientId: clientId });
    if (key.trim()) await secretSet(SECRET[api].name, key.trim());
    setKey('');
    onDone();
  }, `${API_LABEL[api]} saved`);
  return (
    <div className="lookup-row">
      <div className="row">
        <b>{API_LABEL[api]}</b>
        <span className={`small ${ready ? 'ok' : 'muted'}`}>{ready ? 'Set up' : 'Not set up'}</span>
        <span className="spacer" />
        <button className="link" onClick={() => void openExternal(SIGN_UP[api])}>Get a key…</button>
        {ready && <button disabled={testing} onClick={() => void act(async () => {
          setTesting(true);
          try { toast(await testApi(api)); } finally { setTesting(false); }
        })}>{testing ? 'Testing…' : 'Test'}</button>}
        {hasKey && <ConfirmButton className="danger quiet" label="Remove key" confirmLabel="Remove it?"
          onConfirm={() => void act(async () => { await secretSet(SECRET[api].name, ''); onDone(); }, `${API_LABEL[api]} key removed`)} />}
      </div>
      <div className="form-grid">
        {api === 'digikey' && (
          <Field label="Client ID" hint="From your app at developer.digikey.com (Production, Product Information API)">
            <input className="mono" value={clientId} onChange={(e) => setClientId(e.target.value)} />
          </Field>
        )}
        <Field label={SECRET[api].label} hint={hasKey ? 'Saved. Type a new one to replace it.' : undefined}>
          <input className="mono" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={hasKey ? '••••••••' : ''} autoComplete="off" />
        </Field>
        {api === 'digikey' && (
          <>
            <Field label="DigiKey site">
              <Select<string> value={settings.digikeySite} onChange={(v) => void act(async () => { await saveApiSettings({ digikeySite: v ?? 'US' }); onDone(); })}
                options={DIGIKEY_SITES.map((x) => ({ value: x, label: x }))} />
            </Field>
            <Field label="Prices in">
              <Select<string> value={settings.digikeyCurrency} onChange={(v) => void act(async () => { await saveApiSettings({ digikeyCurrency: v ?? 'USD' }); onDone(); })}
                options={DIGIKEY_CURRENCIES.map((x) => ({ value: x, label: x }))} />
            </Field>
          </>
        )}
        {api === 'element14' && (
          <Field label="Store" hint="Prices come in the store's currency">
            <Select<string> value={settings.element14Store} onChange={(v) => void act(async () => { await saveApiSettings({ element14Store: v ?? 'www.newark.com' }); onDone(); })}
              options={ELEMENT14_STORES.map((x) => ({ value: x.id, label: x.label }))} />
          </Field>
        )}
      </div>
      {(key.trim() || (api === 'digikey' && clientId !== settings.digikeyClientId)) && (
        <div className="row"><span className="spacer" /><button className="primary" onClick={() => void save()}>Save</button></div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ label printers

function LabelsSection({ refreshKey }: { refreshKey: number }) {
  const act = useAction();
  const toast = useToast();
  const [tick, setTick] = useState(0);
  const direct = useLoad(directPrinting, []);
  const printers = useLoad(() => (direct.data ? listPrinters() : Promise.resolve([])), [direct.data, tick]);
  const chosen = useLoad(async () => ({ label: await getSetting(PRINTER_SETTING.label), sheet: await getSetting(PRINTER_SETTING.sheet) }), [refreshKey, tick]);
  const choose = (which: 'label' | 'sheet', name: string | null) => act(async () => {
    await setSetting(PRINTER_SETTING[which], name);
    setTick((t) => t + 1);
  }, name ? `${which === 'label' ? 'Labels' : 'Sheets'} will print on ${name.replace(/_/g, ' ')}` : 'They will open as a PDF');
  const options = (printers.data ?? []).map((pr) => ({ value: pr.name, label: `${pr.description}${pr.is_default ? ' (default)' : ''}` }));
  return (
    <section className="card">
      <div className="section-head">
        <h3>Labels</h3>
        {direct.data && <div className="actions"><button className="link" onClick={() => setTick((t) => t + 1)}>Look for printers again</button></div>}
      </div>
      {direct.data === false ? (
        <p className="muted small">On Windows, labels and pick lists open as PDFs to print from your PDF viewer. Printing straight to a label printer will come later.</p>
      ) : (
        <>
          <p className="muted small">
            Choose where labels go when you press Print. With none chosen, they open as a PDF instead. Tape and die-cut labels
            (Brother QL) go to the label printer, sticker sheets to the sheet printer. Paper sizes are matched to the driver’s own.
          </p>
          <div className="form-grid">
            <Field label="Label printer (tape and die-cut)">
              <Select<string> value={chosen.data?.label ?? null} onChange={(v) => void choose('label', v)} empty="None: open the PDF" options={options} />
            </Field>
            <Field label="Sheet printer (A4 or Letter sticker sheets)">
              <Select<string> value={chosen.data?.sheet ?? null} onChange={(v) => void choose('sheet', v)} empty="None: open the PDF" options={options} />
            </Field>
          </div>
          {printers.data && !printers.data.length && <p className="muted small">No printers found. Add one in your system’s printer settings, then look again.</p>}
          {chosen.data?.label && (
            <button onClick={() => void act(async () => {
              const ids = (await query<{ id: number }>("SELECT id FROM part WHERE status <> 'archived' ORDER BY pn LIMIT 1")).map((r) => r.id);
              const items = ids.length ? await partLabelData(ids)
                : [{ pn: '00000', name: 'Test', description: 'A test label from Partio', mpn: null, value: null, package: null, location: null }];
              const saved = await getSetting('label_preset_part');
              const preset = PRESETS.find((x) => x.id === saved && x.printer === 'label') ?? PRESETS[0];
              toast(await printPdf(preset, 'Test label.pdf', labelsPdf(preset, { kind: 'part', items }, DEFAULT_OPTIONS)));
            })}>Print a test label</button>
          )}
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ packages

function PackagesSection({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const [tick, setTick] = useState(0);
  const pkgs = useLoad(listPackages, [refreshKey, tick]);
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<PackageRow | 'new' | null>(null);
  const done = () => { setEditing(null); setTick((t) => t + 1); onChanged(); };
  const f = filter.trim().toLowerCase();
  const rows = (pkgs.data ?? []).filter((p) => !f || [p.name, p.metric, p.aliases].some((x) => x?.toLowerCase().includes(f)));
  return (
    <section className="card">
      <div className="section-head">
        <h3>Packages <span className="muted">{pkgs.data?.length ?? ''}</span></h3>
        <div className="actions">
          <SearchInput value={filter} onChange={setFilter} placeholder="Filter" />
          <button onClick={() => setEditing('new')}>Add package</button>
        </div>
      </div>
      <p className="small muted">Chip sizes carry their metric name, so searching or importing “2012M” finds 0805.
        Other names (aliases) are matched too, ignoring case and punctuation.</p>
      <table className="grid compact">
        <thead><tr><th>Package</th><th>Mount</th><th>Other names</th><th className="num">Parts</th><th /></tr></thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id}>
              <td>{packageLabel(p)}</td>
              <td>{p.mount ?? ''}</td>
              <td className="small muted">{p.aliases ?? ''}</td>
              <td className="num">{p.parts || ''}</td>
              <td className="row-actions"><button className="link" onClick={() => setEditing(p)}>Edit</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {editing && <PackageDialog pkg={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onDone={done} />}
    </section>
  );
}

const MOUNTS = [{ value: 'SMD', label: 'Surface mount' }, { value: 'TH', label: 'Through hole' }, { value: 'other', label: 'Other' }];

function PackageDialog({ pkg, onClose, onDone }: { pkg: PackageRow | null; onClose: () => void; onDone: () => void }) {
  const act = useAction();
  const [name, setName] = useState(pkg?.name ?? '');
  const [mount, setMount] = useState<string | null>(pkg?.mount ?? 'SMD');
  const [metric, setMetric] = useState(pkg?.metric ?? '');
  const [aliases, setAliases] = useState(pkg?.aliases ?? '');
  const save = () => act(async () => {
    const id = pkg ? (await updatePackage(pkg.id, name, mount), pkg.id) : await addPackage(name, mount);
    await setPackageAliases(id, metric, aliases.split(','));
    onDone();
  }, pkg ? 'Package saved' : `${name.trim()} added`);
  return (
    <Modal title={pkg ? `Edit ${pkg.name}` : 'Add a package'} onClose={onClose}
      footer={<>
        {pkg && <ConfirmButton className="danger quiet" label="Delete" confirmLabel={pkg.parts ? `Delete? ${pkg.parts} parts lose their package` : 'Delete this package?'}
          onConfirm={() => void act(async () => { await deletePackage(pkg.id); onDone(); }, 'Package deleted')} />}
        <span className="spacer" /><button onClick={onClose}>Cancel</button><button className="primary" onClick={() => void save()}>Save</button>
      </>}>
      <div className="form-grid">
        <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        <Field label="Mount"><Select value={mount} onChange={setMount} empty="—" options={MOUNTS} /></Field>
        <Field label="Metric size" hint="For chip sizes, e.g. 2012 for 0805"><input value={metric} onChange={(e) => setMetric(e.target.value)} className="mono" /></Field>
        <span />
        <Field label="Other names" hint="Comma-separated, e.g. SO-8, SOIC8" wide><input value={aliases} onChange={(e) => setAliases(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

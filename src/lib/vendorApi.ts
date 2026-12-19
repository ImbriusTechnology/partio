// Looking parts up with vendors' APIs (DigiKey, Mouser, element14): by their part number or by MPN, and
// refreshing the prices of vendor parts already in the library.
//
// Requests go through Rust (src-tauri/src/vendor_api.rs), which adds the API keys from secure storage, so keys
// never reach this page. Each user registers their own free API access with each vendor; nothing ships with
// the app. A vendor is served by an API when its connector (Settings → Vendors) is digikey, mouser or element14.
/* eslint-disable @typescript-eslint/no-explicit-any -- vendors' JSON replies are untyped */
import { execute, query, queryOne, transaction, type Statement } from './db.ts';
import { getSetting, setSetting } from './reference.ts';
import { secretHas } from './secrets.ts';

export type VendorApi = 'digikey' | 'mouser' | 'element14';
export const API_LABEL: Record<VendorApi, string> = { digikey: 'DigiKey', mouser: 'Mouser', element14: 'element14' };
export const isApi = (c: string | null | undefined): c is VendorApi => c === 'digikey' || c === 'mouser' || c === 'element14';

/** Where each vendor's free API access is set up. */
export const SIGN_UP: Record<VendorApi, string> = {
  digikey: 'https://developer.digikey.com/',
  mouser: 'https://www.mouser.com/api-search/',
  element14: 'https://partner.element14.com/',
};

export interface Lookup {
  api: VendorApi;
  sku: string;                     // the vendor's part number
  mpn: string | null;
  manufacturer: string | null;
  description: string | null;      // short description
  detail: string | null;           // longer description
  datasheet: string | null;
  url: string | null;              // product page
  packaging: string | null;
  moq: number | null;
  multiple: number | null;
  currency: string | null;
  breaks: Array<{ qty: number; unit_price: number }>;
  stock: number | null;            // available at the vendor
  leadTime: string | null;
  lifecycle: string | null;        // as the vendor words it
  category: string | null;
  params: Record<string, string>;
  image: string | null;
}

// ------------------------------------------------------------------ transport

interface HttpResponse { status: number; body: string }
type Http = (req: { method: 'GET' | 'POST'; url: string; headers?: Array<[string, string]>; body?: string }) => Promise<HttpResponse>;
let http: Http = async (req) => {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<HttpResponse>('http_request', { req: { headers: [], ...req } });
};
let hasSecret: (name: string) => Promise<boolean> = secretHas;
let mouserGapMs = 2100;   // Mouser allows about 30 requests a minute
/** For tests: replace the transport, the secure-storage check and Mouser's pacing. */
export function setTransport(t: Http, o: { hasSecret?: (name: string) => Promise<boolean>; mouserGapMs?: number } = {}) {
  http = t;
  token = null;
  if (o.hasSecret) hasSecret = o.hasSecret;
  if (o.mouserGapMs !== undefined) mouserGapMs = o.mouserGapMs;
}

function parseJson(r: HttpResponse, what: string): any {
  try { return JSON.parse(r.body); } catch { throw new Error(`${what}: unexpected reply (HTTP ${r.status})`); }
}

// ------------------------------------------------------------------ settings

/** DigiKey sites (X-DIGIKEY-Locale-Site) and the currencies they price in. */
export const DIGIKEY_SITES = ['US', 'CA', 'AU', 'NZ', 'UK', 'DE', 'FR', 'IT', 'ES', 'NL', 'IE', 'SE', 'CH', 'JP', 'SG', 'HK', 'CN', 'KR', 'IN', 'IL', 'MX', 'BR'];
export const DIGIKEY_CURRENCIES = ['USD', 'CAD', 'AUD', 'NZD', 'GBP', 'EUR', 'CHF', 'SEK', 'JPY', 'SGD', 'HKD', 'CNY', 'KRW', 'INR', 'ILS', 'MXN'];

/** Sensible defaults from the base currency: the matching DigiKey site and element14 store. */
function defaultsFor(base: string) {
  const site: Record<string, string> = { AUD: 'AU', NZD: 'NZ', CAD: 'CA', GBP: 'UK', EUR: 'DE', CHF: 'CH', SEK: 'SE', JPY: 'JP', SGD: 'SG', HKD: 'HK', CNY: 'CN', KRW: 'KR', INR: 'IN', ILS: 'IL', MXN: 'MX' };
  const store: Record<string, string> = { AUD: 'au.element14.com', NZD: 'nz.element14.com', SGD: 'sg.element14.com', GBP: 'uk.farnell.com', EUR: 'de.farnell.com', CAD: 'canada.newark.com' };
  return {
    digikeySite: site[base] ?? 'US',
    digikeyCurrency: DIGIKEY_CURRENCIES.includes(base) ? base : 'USD',
    element14Store: store[base] ?? 'www.newark.com',
  };
}

export interface ApiSettings { digikeyClientId: string; digikeySite: string; digikeyCurrency: string; element14Store: string }
export async function apiSettings(): Promise<ApiSettings> {
  const d = defaultsFor((await getSetting('base_currency')) ?? 'USD');
  return {
    digikeyClientId: (await getSetting('digikey_client_id')) ?? '',
    digikeySite: (await getSetting('digikey_site')) ?? d.digikeySite,
    digikeyCurrency: (await getSetting('digikey_currency')) ?? d.digikeyCurrency,
    element14Store: (await getSetting('element14_store')) ?? d.element14Store,
  };
}
export async function saveApiSettings(s: Partial<ApiSettings>): Promise<void> {
  if (s.digikeyClientId !== undefined) await setSetting('digikey_client_id', s.digikeyClientId.trim() || null);
  if (s.digikeySite !== undefined) await setSetting('digikey_site', s.digikeySite);
  if (s.digikeyCurrency !== undefined) await setSetting('digikey_currency', s.digikeyCurrency);
  if (s.element14Store !== undefined) await setSetting('element14_store', s.element14Store);
  token = null;
}

/** Which vendor lookups have their keys set up. */
export async function configuredApis(): Promise<VendorApi[]> {
  const out: VendorApi[] = [];
  const has = async (name: string) => { try { return await hasSecret(name); } catch { return false; } };
  if ((await apiSettings()).digikeyClientId && await has('digikey_client_secret')) out.push('digikey');
  if (await has('mouser_api_key')) out.push('mouser');
  if (await has('element14_api_key')) out.push('element14');
  return out;
}

// ------------------------------------------------------------------ DigiKey

let token: { value: string; until: number } | null = null;

async function digikeyToken(clientId: string): Promise<string> {
  if (token && token.until > Date.now()) return token.value;
  const r = await http({
    method: 'POST', url: 'https://api.digikey.com/v1/oauth2/token',
    headers: [['Content-Type', 'application/x-www-form-urlencoded']],
    body: `client_id=${encodeURIComponent(clientId)}&client_secret={{secret:digikey_client_secret}}&grant_type=client_credentials`,
  });
  const j = parseJson(r, 'DigiKey sign-in');
  if (r.status !== 200 || !j.access_token) throw new Error(`DigiKey sign-in failed: ${j.error_description ?? j.ErrorMessage ?? j.error ?? `HTTP ${r.status}`}`);
  token = { value: j.access_token, until: Date.now() + (Number(j.expires_in ?? 600) - 30) * 1000 };
  return token.value;
}

async function digikeyGet(path: string, body?: unknown): Promise<HttpResponse> {
  const s = await apiSettings();
  if (!s.digikeyClientId) throw new Error('Add your DigiKey client ID in Settings → Vendor lookups');
  const t = await digikeyToken(s.digikeyClientId);
  const headers: Array<[string, string]> = [
    ['Authorization', `Bearer ${t}`], ['X-DIGIKEY-Client-Id', s.digikeyClientId],
    ['X-DIGIKEY-Locale-Site', s.digikeySite], ['X-DIGIKEY-Locale-Language', 'en'], ['X-DIGIKEY-Locale-Currency', s.digikeyCurrency],
    ['Accept', 'application/json'],
  ];
  if (body !== undefined) headers.push(['Content-Type', 'application/json']);
  return http({ method: body === undefined ? 'GET' : 'POST', url: `https://api.digikey.com${path}`, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

const dkErr = (j: any, r: HttpResponse) => j?.detail ?? j?.ErrorMessage ?? j?.title ?? j?.message ?? `HTTP ${r.status}`;

/** One DigiKey product as a Lookup, for the packaging matching `want` (their part number), else cut tape, else the smallest MOQ. */
export function fromDigikey(p: any, want: string | null, currency: string): Lookup {
  const vars: any[] = p.ProductVariations ?? [];
  const norm = (s: string) => s.trim().toUpperCase();
  const v = (want && vars.find((x) => norm(x.DigiKeyProductNumber ?? '') === norm(want)))
    ?? vars.find((x) => /cut tape/i.test(x.PackageType?.Name ?? ''))
    ?? [...vars].sort((a, b) => (a.MinimumOrderQuantity ?? 1e9) - (b.MinimumOrderQuantity ?? 1e9))[0];
  const params: Record<string, string> = {};
  for (const x of p.Parameters ?? []) if (x.ParameterText && x.ValueText) params[x.ParameterText] = x.ValueText;
  const breaks = (v?.StandardPricing ?? []).map((b: any) => ({ qty: Number(b.BreakQuantity), unit_price: Number(b.UnitPrice) }))
    .filter((b: any) => b.qty > 0 && Number.isFinite(b.unit_price));
  if (!breaks.length && p.UnitPrice) breaks.push({ qty: 1, unit_price: Number(p.UnitPrice) });
  let cat = p.Category; const path: string[] = [];
  while (cat) { if (cat.Name) path.push(cat.Name); cat = cat.ChildCategories?.[0]; }
  return {
    api: 'digikey',
    sku: v?.DigiKeyProductNumber ?? p.DigiKeyPartNumber ?? want ?? '',
    mpn: p.ManufacturerProductNumber ?? null,
    manufacturer: p.Manufacturer?.Name ?? null,
    description: p.Description?.ProductDescription ?? null,
    detail: p.Description?.DetailedDescription ?? null,
    datasheet: p.DatasheetUrl ? (p.DatasheetUrl.startsWith('//') ? `https:${p.DatasheetUrl}` : p.DatasheetUrl) : null,
    url: p.ProductUrl ?? null,
    packaging: v?.PackageType?.Name ?? null,
    moq: v?.MinimumOrderQuantity ?? null,
    multiple: null,
    currency,
    breaks,
    stock: v?.QuantityAvailableforPackageType ?? p.QuantityAvailable ?? null,
    leadTime: p.ManufacturerLeadWeeks ? `${p.ManufacturerLeadWeeks} weeks` : null,
    lifecycle: p.ProductStatus?.Status ?? null,
    category: path.join(' › ') || null,
    params,
    image: p.PhotoUrl ? (p.PhotoUrl.startsWith('//') ? `https:${p.PhotoUrl}` : p.PhotoUrl) : null,
  };
}

async function digikeyLookup(code: string): Promise<Lookup[]> {
  const s = await apiSettings();
  const r = await digikeyGet(`/products/v4/search/${encodeURIComponent(code)}/productdetails`);
  if (r.status === 200) {
    const j = parseJson(r, 'DigiKey');
    if (j.Product) return [fromDigikey(j.Product, code, j.SearchLocaleUsed?.Currency ?? s.digikeyCurrency)];
  } else if (r.status !== 404 && r.status !== 400) {
    throw new Error(`DigiKey: ${dkErr(parseJsonSafe(r.body), r)}`);
  }
  // Not a single exact product: search (an MPN shared by several packagings, or a partial number).
  const k = await digikeyGet('/products/v4/search/keyword', { Keywords: code, Limit: 10, Offset: 0 });
  const j = parseJson(k, 'DigiKey search');
  if (k.status !== 200) throw new Error(`DigiKey: ${dkErr(j, k)}`);
  const cur = j.SearchLocaleUsed?.Currency ?? s.digikeyCurrency;
  const products: any[] = [...(j.ExactMatches ?? []), ...(j.Products ?? [])];
  // Search results may come without packagings and prices; fetch the full details for the best one.
  if (products[0] && !products[0].ProductVariations?.length) {
    const key = products[0].DigiKeyPartNumber || products[0].ManufacturerProductNumber;
    if (key) {
      const d = await digikeyGet(`/products/v4/search/${encodeURIComponent(key)}/productdetails`);
      if (d.status === 200) { const dj = parseJsonSafe(d.body); if (dj?.Product) products[0] = dj.Product; }
    }
  }
  const seen = new Set<string>();
  return products.map((p: any) => fromDigikey(p, null, cur))
    .filter((l) => l.sku && (seen.has(l.sku) ? false : (seen.add(l.sku), true)));
}

const parseJsonSafe = (s: string) => { try { return JSON.parse(s); } catch { return null; } };

// ------------------------------------------------------------------ Mouser

/** "$1,234.50", "A$0.50", "0,392 €" → number */
export function moneyNumber(s: unknown): number {
  if (typeof s === 'number') return s;
  let t = String(s ?? '').replace(/[^\d.,]/g, '');
  if (t.includes(',') && !t.includes('.')) t = t.replace(/\./g, '').replace(',', '.');   // decimal comma
  else t = t.replace(/,/g, '');
  return Number(t);
}

export function fromMouser(p: any): Lookup {
  const attrs: Record<string, string> = {};
  for (const a of p.ProductAttributes ?? []) if (a.AttributeName && a.AttributeValue) attrs[a.AttributeName] = attrs[a.AttributeName] ? `${attrs[a.AttributeName]}, ${a.AttributeValue}` : a.AttributeValue;
  const breaks = (p.PriceBreaks ?? []).map((b: any) => ({ qty: Number(b.Quantity), unit_price: moneyNumber(b.Price) }))
    .filter((b: any) => b.qty > 0 && Number.isFinite(b.unit_price) && b.unit_price > 0);
  const stockText = p.AvailabilityInStock ?? (String(p.Availability ?? '').match(/[\d,]+/)?.[0] ?? null);
  return {
    api: 'mouser',
    sku: p.MouserPartNumber ?? '',
    mpn: p.ManufacturerPartNumber ?? null,
    manufacturer: p.Manufacturer ?? null,
    description: p.Description ?? null,
    detail: null,
    datasheet: p.DataSheetUrl || null,
    url: p.ProductDetailUrl ?? null,
    packaging: attrs.Packaging ?? null,
    moq: p.Min ? Number(p.Min) : null,
    multiple: p.Mult ? Number(p.Mult) : null,
    currency: p.PriceBreaks?.[0]?.Currency ?? null,
    breaks,
    stock: stockText != null ? Number(String(stockText).replace(/,/g, '')) : null,
    leadTime: p.LeadTime || null,
    lifecycle: p.LifecycleStatus || null,
    category: p.Category ?? null,
    params: attrs,
    image: p.ImagePath ? (p.ImagePath.startsWith('//') ? `https:${p.ImagePath}` : p.ImagePath) : null,
  };
}

async function mouserLookup(code: string): Promise<Lookup[]> {
  const ask = async (exact: boolean) => {
    const r = await http({
      method: 'POST', url: 'https://api.mouser.com/api/v1/search/partnumber?apiKey={{secret:mouser_api_key}}',
      headers: [['Content-Type', 'application/json'], ['Accept', 'application/json']],
      body: JSON.stringify({ SearchByPartRequest: { mouserPartNumber: code, partSearchOptions: exact ? 'Exact' : 'None' } }),
    });
    const j = parseJson(r, 'Mouser');
    const err = (j.Errors ?? []).map((e: any) => e.Message).filter(Boolean).join('; ');
    if (r.status !== 200 || err) throw new Error(`Mouser: ${err || `HTTP ${r.status}`}`);
    return ((j.SearchResults?.Parts ?? []) as any[]).filter((p) => p.MouserPartNumber && p.MouserPartNumber !== 'N/A').map(fromMouser);
  };
  const exact = await ask(true);
  return exact.length ? exact : ask(false);
}

// ------------------------------------------------------------------ element14

/** element14 stores and the currency each prices in. */
export const ELEMENT14_STORES: Array<{ id: string; label: string; currency: string }> = [
  { id: 'au.element14.com', label: 'Australia (AUD)', currency: 'AUD' }, { id: 'nz.element14.com', label: 'New Zealand (NZD)', currency: 'NZD' },
  { id: 'sg.element14.com', label: 'Singapore (SGD)', currency: 'SGD' }, { id: 'uk.farnell.com', label: 'UK Farnell (GBP)', currency: 'GBP' },
  { id: 'de.farnell.com', label: 'Germany Farnell (EUR)', currency: 'EUR' }, { id: 'www.newark.com', label: 'US Newark (USD)', currency: 'USD' },
  { id: 'canada.newark.com', label: 'Canada Newark (CAD)', currency: 'CAD' },
];

export function fromElement14(p: any, store: string): Lookup {
  const currency = ELEMENT14_STORES.find((s) => s.id === store)?.currency ?? null;
  const breaks = (p.prices ?? []).map((b: any) => ({ qty: Number(b.from), unit_price: Number(b.cost) }))
    .filter((b: any) => b.qty > 0 && Number.isFinite(b.unit_price) && b.unit_price > 0);
  const img = p.image?.baseName
    ? `https://${store}/productimages/standard/${p.image.vrntPath === 'nio/' ? 'en_US' : 'en_GB'}/${String(p.image.baseName).replace(/^\//, '')}`
    : null;
  const params: Record<string, string> = {};
  for (const a of p.attributes ?? []) if (a.attributeLabel && a.attributeValue) params[a.attributeLabel] = `${a.attributeValue}${a.attributeUnit ? ` ${a.attributeUnit}` : ''}`;
  const lead = Number(p.stock?.leastLeadTime);
  return {
    api: 'element14',
    sku: String(p.sku ?? ''),
    mpn: p.translatedManufacturerPartNumber ?? null,
    manufacturer: p.brandName ?? p.vendorName ?? null,
    description: p.displayName ?? null,
    detail: null,
    datasheet: p.datasheets?.[0]?.url ?? null,
    url: p.sku ? `https://${store}/search?st=${encodeURIComponent(p.sku)}` : null,
    packaging: p.packageName ?? null,
    moq: p.translatedMinimumOrderQuality ? Number(p.translatedMinimumOrderQuality) : null,
    multiple: p.packSize && Number(p.packSize) > 1 ? Number(p.packSize) : null,
    currency,
    breaks,
    stock: p.stock?.level != null ? Number(p.stock.level) : p.inv != null ? Number(p.inv) : null,
    leadTime: Number.isFinite(lead) && lead > 0 ? `${lead} days` : null,
    lifecycle: p.productStatus ?? null,
    category: null,
    params,
    image: img,
  };
}

async function element14Lookup(code: string): Promise<Lookup[]> {
  const store = (await apiSettings()).element14Store;
  const ask = async (term: string) => {
    const q = new URLSearchParams({
      term, 'storeInfo.id': store, 'resultsSettings.offset': '0', 'resultsSettings.numberOfResults': '10',
      'resultsSettings.responseGroup': 'large', 'callInfo.responseDataFormat': 'json',
    });
    const r = await http({ method: 'GET', url: `https://api.element14.com/catalog/products?${q}&callInfo.apiKey={{secret:element14_api_key}}`, headers: [['Accept', 'application/json']] });
    const j = parseJson(r, 'element14');
    const fault = j.Fault ?? j.fault;
    if (r.status !== 200 || fault) throw new Error(`element14: ${fault?.Description ?? fault?.faultstring ?? fault?.Code ?? `HTTP ${r.status}`}`);
    // the results sit under a key named after the kind of search (keywordSearchReturn, premierFarnellPartNumberReturn, …)
    const ret: any = Object.entries(j).find(([k, v]) => /Return$/.test(k) && v && typeof v === 'object')?.[1];
    return ((ret?.products ?? []) as any[]).map((p) => fromElement14(p, store));
  };
  if (/^\d{5,9}$/.test(code)) { const byId = await ask(`id:${code}`); if (byId.length) return byId; }
  const byMpn = await ask(`manuPartNum:${code}`);
  return byMpn.length ? byMpn : ask(`any:${code}`);
}

// ------------------------------------------------------------------ looking up

/**
 * Look a part up by the vendor's part number or an MPN. The best match comes first: an exact vendor part number,
 * then an exact MPN, then the rest in the vendor's order.
 */
export async function lookup(api: VendorApi, code: string): Promise<Lookup[]> {
  const c = code.trim();
  if (!c) throw new Error('Enter a part number to look up');
  const found = api === 'digikey' ? await digikeyLookup(c) : api === 'mouser' ? await mouserLookup(c) : await element14Lookup(c);
  const u = c.toUpperCase();
  const rank = (l: Lookup) => (l.sku.toUpperCase() === u ? 0 : (l.mpn ?? '').toUpperCase() === u ? 1 : 2);
  return found.map((l, i) => ({ l, i })).sort((a, b) => rank(a.l) - rank(b.l) || a.i - b.i).map((x) => x.l);
}

/** Price breaks as the part editor shows them: "1 0.11, 10 0.066". */
export const breaksText = (l: Pick<Lookup, 'breaks'>) => l.breaks.map((b) => `${b.qty} ${b.unit_price}`).join(', ');

/** Our lifecycle word for the vendor's. */
export function lifecycleOf(l: Pick<Lookup, 'lifecycle'>): 'active' | 'nrnd' | 'obsolete' | 'unknown' {
  const s = (l.lifecycle ?? '').toLowerCase();
  if (!s || /active|new product|new at/.test(s)) return 'active';
  if (/not recommended|not for new design|nrnd|end of life|eol|last time/.test(s)) return 'nrnd';
  if (/obsolete|discontinued/.test(s)) return 'obsolete';
  return 'unknown';
}

/** The price for a quantity from a lookup's breaks. */
export function lookupPrice(l: Pick<Lookup, 'breaks'>, qty: number): number | null {
  const s = [...l.breaks].sort((a, b) => a.qty - b.qty);
  const r = s.filter((b) => b.qty <= qty);
  return (r.length ? r[r.length - 1] : s[0])?.unit_price ?? null;
}

/** A quick check that the keys work, with a well-known part. */
export async function testApi(api: VendorApi): Promise<string> {
  const probe = 'MMBT3904';
  const r = await lookup(api, probe);
  return r.length ? `${API_LABEL[api]} works: found ${r[0].sku}${r[0].description ? `, ${r[0].description}` : ''}` : `${API_LABEL[api]} answered, but found nothing for ${probe}`;
}

// ------------------------------------------------------------------ updating vendor parts in the library

export interface PriceUpdate { vendor_part_id: number; sku: string; vendor: string; ok: boolean; message: string; stock: number | null }

/**
 * Refresh vendor parts from their vendors' APIs: price breaks, minimum and multiple, packaging, product page and
 * currency (when the API prices in a different currency from the vendor's). The manufacturer part's lifecycle and
 * datasheet follow when the vendor's MPN is the same. Vendor parts whose vendor has no API set up are skipped.
 * Mouser allows about 30 requests a minute, so requests are spaced out.
 */
export async function updatePrices(vendorPartIds: number[], onProgress?: (done: number, total: number) => void): Promise<PriceUpdate[]> {
  if (!vendorPartIds.length) return [];
  const apis = new Set(await configuredApis());
  const vps = await query<{ id: number; sku: string; vendor: string; connector: string | null; vendor_currency: string; mfr_part_id: number; mpn: string | null; datasheet_url: string | null }>(`
    SELECT vp.id, vp.sku, v.name AS vendor, v.api_connector AS connector, v.currency AS vendor_currency, m.id AS mfr_part_id, m.mpn, m.datasheet_url
    FROM vendor_part vp JOIN vendor v ON v.id = vp.vendor_id JOIN mfr_part m ON m.id = vp.mfr_part_id
    WHERE vp.id IN (${vendorPartIds.map(() => '?').join(',')}) ORDER BY v.name, vp.sku`, vendorPartIds);
  const out: PriceUpdate[] = [];
  let lastMouser = 0;
  for (const [i, vp] of vps.entries()) {
    onProgress?.(i, vps.length);
    const api = isApi(vp.connector) ? vp.connector : null;
    if (!api || !apis.has(api)) {
      out.push({ vendor_part_id: vp.id, sku: vp.sku, vendor: vp.vendor, ok: false, stock: null,
        message: api ? `${API_LABEL[api]} lookups aren't set up` : `${vp.vendor} has no lookup` });
      continue;
    }
    if (api === 'mouser') { const wait = lastMouser + mouserGapMs - Date.now(); if (wait > 0) await sleep(wait); lastMouser = Date.now(); }
    try {
      const found = (await lookup(api, vp.sku)).find((l) => l.sku.toUpperCase() === vp.sku.toUpperCase());
      if (!found) { out.push({ vendor_part_id: vp.id, sku: vp.sku, vendor: vp.vendor, ok: false, stock: null, message: `${vp.vendor} doesn't list ${vp.sku}` }); continue; }
      await applyLookup(vp.id, found, vp);
      out.push({ vendor_part_id: vp.id, sku: vp.sku, vendor: vp.vendor, ok: true, stock: found.stock,
        message: found.breaks.length ? `${found.breaks.length} price break${found.breaks.length === 1 ? '' : 's'}` : 'no prices listed' });
    } catch (e) {
      out.push({ vendor_part_id: vp.id, sku: vp.sku, vendor: vp.vendor, ok: false, stock: null, message: e instanceof Error ? e.message : String(e) });
    }
  }
  onProgress?.(vps.length, vps.length);
  await repriceOpenItems(out.filter((u) => u.ok).map((u) => u.vendor_part_id));
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Write a lookup's details onto a vendor part (and its manufacturer part, when the MPN is the same). */
export async function applyLookup(vendorPartId: number, l: Lookup, vp?: { vendor_currency: string; mfr_part_id: number; mpn: string | null; datasheet_url: string | null }): Promise<void> {
  const info = vp ?? await queryOne<{ vendor_currency: string; mfr_part_id: number; mpn: string | null; datasheet_url: string | null }>(`
    SELECT v.currency AS vendor_currency, m.id AS mfr_part_id, m.mpn, m.datasheet_url FROM vendor_part vp
    JOIN vendor v ON v.id = vp.vendor_id JOIN mfr_part m ON m.id = vp.mfr_part_id WHERE vp.id = ?`, [vendorPartId]);
  if (!info) throw new Error('Vendor part not found');
  const currency = l.currency && l.currency !== info.vendor_currency && /^[A-Z]{3}$/.test(l.currency) ? l.currency : null;
  const stmts: Statement[] = [
    { sql: `UPDATE vendor_part SET url = COALESCE(?, url), packaging = COALESCE(?, packaging), moq = COALESCE(?, moq), order_multiple = COALESCE(?, order_multiple),
        currency = CASE WHEN ? THEN ? ELSE currency END, prices_checked_at = date('now') WHERE id = ?`,
      params: [l.url, l.packaging, l.moq && l.moq > 0 ? Math.round(l.moq) : null, l.multiple && l.multiple > 1 ? Math.round(l.multiple) : null,
        l.breaks.length ? 1 : 0, currency, vendorPartId] },
  ];
  if (l.breaks.length) {
    stmts.push({ sql: 'DELETE FROM price_break WHERE vendor_part_id = ?', params: [vendorPartId] });
    for (const b of l.breaks) stmts.push({ sql: 'INSERT OR REPLACE INTO price_break (vendor_part_id, qty, unit_price) VALUES (?, ?, ?)', params: [vendorPartId, b.qty, b.unit_price] });
  }
  if (l.mpn && info.mpn && l.mpn.toUpperCase() === info.mpn.toUpperCase()) {
    stmts.push({ sql: 'UPDATE mfr_part SET lifecycle = ?, datasheet_url = COALESCE(datasheet_url, ?) WHERE id = ?',
      params: [lifecycleOf(l), l.datasheet, info.mfr_part_id] });
  }
  await transaction(stmts);
}

/** Items still to buy that use these vendor parts get the price for their quantity from the new breaks. */
async function repriceOpenItems(vendorPartIds: number[]): Promise<void> {
  if (!vendorPartIds.length) return;
  const items = await query<{ id: number; qty: number; vendor_part_id: number; currency: string }>(`
    SELECT s.id, s.qty, s.vendor_part_id, COALESCE(vp.currency, v.currency) AS currency FROM shopping_item s
    JOIN vendor_part vp ON vp.id = s.vendor_part_id JOIN vendor v ON v.id = vp.vendor_id
    WHERE s.status = 'open' AND s.vendor_part_id IN (${vendorPartIds.map(() => '?').join(',')})`, vendorPartIds);
  for (const it of items) {
    const breaks = await query<{ qty: number; unit_price: number }>('SELECT qty, unit_price FROM price_break WHERE vendor_part_id = ? ORDER BY qty', [it.vendor_part_id]);
    const price = lookupPrice({ breaks }, it.qty);
    if (price != null) await execute('UPDATE shopping_item SET unit_price = ?, currency = ? WHERE id = ?', [price, it.currency, it.id]);
  }
}

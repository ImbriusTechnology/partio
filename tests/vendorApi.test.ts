// Vendor lookups, with a fake transport standing in for the vendors' APIs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useFreshLibrary } from './lib/backend.ts';
import { emptyPartFields, emptySourceDraft, emptyVendorDraft, getPart, savePart } from '../src/lib/parts.ts';
import { addToList, getItem } from '../src/lib/purchasing.ts';
import { addVendor, setSetting } from '../src/lib/reference.ts';
import {
  apiSettings, configuredApis, fromDigikey, fromElement14, fromMouser, lifecycleOf, lookup, moneyNumber, setTransport, updatePrices,
} from '../src/lib/vendorApi.ts';

const MOUSER_PART = {
  MouserPartNumber: '833-MMBT3904-TP', ManufacturerPartNumber: 'MMBT3904-TP', Manufacturer: 'Micro Commercial Components (MCC)',
  Description: 'Bipolar Transistors - BJT NPN 40V 200mA', DataSheetUrl: 'https://example.com/ds.pdf', ProductDetailUrl: 'https://www.mouser.com/x',
  Min: '1', Mult: '1', AvailabilityInStock: '12345', LifecycleStatus: null,
  PriceBreaks: [{ Quantity: 1, Price: 'A$0.25', Currency: 'AUD' }, { Quantity: 100, Price: 'A$0.061', Currency: 'AUD' }, { Quantity: 1000, Price: 'A$0.03', Currency: 'AUD' }],
  ProductAttributes: [{ AttributeName: 'Packaging', AttributeValue: 'Cut Tape' }],
};

const DIGIKEY_PRODUCT = {
  ManufacturerProductNumber: 'MMBT3904', Manufacturer: { Name: 'onsemi' }, Description: { ProductDescription: 'TRANS NPN 40V 0.2A SOT23' },
  ProductStatus: { Status: 'Not For New Designs' }, ProductUrl: 'https://www.digikey.com/x', DatasheetUrl: '//example.com/d.pdf',
  ProductVariations: [
    { DigiKeyProductNumber: 'MMBT3904FSCT-ND', PackageType: { Name: 'Cut Tape (CT)' }, MinimumOrderQuantity: 1, StandardPricing: [{ BreakQuantity: 1, UnitPrice: 0.18 }, { BreakQuantity: 10, UnitPrice: 0.12 }] },
    { DigiKeyProductNumber: 'MMBT3904FSTR-ND', PackageType: { Name: 'Tape & Reel (TR)' }, MinimumOrderQuantity: 3000, StandardPricing: [{ BreakQuantity: 3000, UnitPrice: 0.02 }] },
  ],
};

test('parsers: Mouser, DigiKey and element14 replies become lookups', () => {
  const m = fromMouser(MOUSER_PART);
  assert.deepEqual([m.sku, m.mpn, m.currency, m.stock, m.packaging, m.breaks[1]], ['833-MMBT3904-TP', 'MMBT3904-TP', 'AUD', 12345, 'Cut Tape', { qty: 100, unit_price: 0.061 }]);
  const d = fromDigikey(DIGIKEY_PRODUCT, null, 'AUD');
  assert.deepEqual([d.sku, d.moq, d.datasheet, lifecycleOf(d)], ['MMBT3904FSCT-ND', 1, 'https://example.com/d.pdf', 'nrnd'], 'cut tape by default');
  assert.equal(fromDigikey(DIGIKEY_PRODUCT, 'MMBT3904FSTR-ND', 'AUD').moq, 3000, 'the packaging asked for');
  const e = fromElement14({ sku: '9845518', translatedManufacturerPartNumber: 'MMBT3904', brandName: 'onsemi', displayName: 'Bipolar transistor',
    prices: [{ from: 5, cost: 0.2 }, { from: 100, cost: 0.05 }], packSize: 5, translatedMinimumOrderQuality: 5, stock: { level: 900 } }, 'au.element14.com');
  assert.deepEqual([e.sku, e.currency, e.multiple, e.moq, e.stock], ['9845518', 'AUD', 5, 5, 900]);
  assert.deepEqual([moneyNumber('$1,234.50'), moneyNumber('0,392 €'), moneyNumber('A$0.061')], [1234.5, 0.392, 0.061]);
});

test('settings default from the base currency', async () => {
  useFreshLibrary();
  await setSetting('base_currency', 'AUD');
  const s = await apiSettings();
  assert.deepEqual([s.digikeySite, s.digikeyCurrency, s.element14Store], ['AU', 'AUD', 'au.element14.com']);
});

test('lookup: the request carries a key placeholder, never a key; an exact vendor part number comes first', async () => {
  useFreshLibrary();
  const sent: string[] = [];
  setTransport(async (req) => {
    sent.push(req.url + (req.body ?? ''));
    const other = { ...MOUSER_PART, MouserPartNumber: '833-MMBT3904-TP-X' };
    return { status: 200, body: JSON.stringify({ Errors: [], SearchResults: { Parts: [other, MOUSER_PART] } }) };
  }, { mouserGapMs: 0 });
  const r = await lookup('mouser', '833-MMBT3904-TP');
  assert.equal(r[0].sku, '833-MMBT3904-TP');
  assert.ok(sent[0].includes('apiKey={{secret:mouser_api_key}}'));
  setTransport(async () => ({ status: 200, body: JSON.stringify({ Errors: [{ Message: 'Invalid unique identifier.' }] }) }));
  await assert.rejects(lookup('mouser', 'X'), /Mouser: Invalid unique identifier/);
});

test('update prices: breaks, minimum, multiple, currency and lifecycle; open shopping items repriced; others skipped', async () => {
  useFreshLibrary();
  const mouser = await addVendor('Mouser', 'USD', null, 'mouser');
  const local = await addVendor('Local shop', 'USD', null);
  const id = await savePart({
    partId: null, fields: { ...emptyPartFields(), description: 'NPN' },
    sources: [{ ...emptySourceDraft(), manufacturer: 'MCC', mpn: 'MMBT3904-TP', preferred: true, vendors: [
      { ...emptyVendorDraft(), vendor_id: mouser, sku: '833-MMBT3904-TP', breaks: '1 0.50' },
      { ...emptyVendorDraft(), vendor_id: local, sku: 'L1', breaks: '1 1' },
    ] }],
  });
  const vps = (await getPart(id))!.mfrParts[0].vendorParts;
  const vMouser = vps.find((v) => v.sku === '833-MMBT3904-TP')!.id;
  const vLocal = vps.find((v) => v.sku === 'L1')!.id;
  const item = await addToList({ partId: id, qty: 150, vendorPartId: vMouser });
  assert.equal((await getItem(item))!.unit_price, 0.5);

  setTransport(async () => ({ status: 200, body: JSON.stringify({ Errors: [], SearchResults: { Parts: [{ ...MOUSER_PART, Min: '10', Mult: '10', LifecycleStatus: 'Obsolete' }] } }) }),
    { hasSecret: async (n) => n === 'mouser_api_key', mouserGapMs: 0 });
  assert.deepEqual(await configuredApis(), ['mouser']);
  const res = await updatePrices([vMouser, vLocal]);
  assert.deepEqual(res.map((r) => [r.sku, r.ok]), [['L1', false], ['833-MMBT3904-TP', true]]);
  assert.equal(res[1].stock, 12345);
  const p = (await getPart(id))!;
  const v = p.mfrParts[0].vendorParts.find((x) => x.id === vMouser)!;
  assert.deepEqual([v.breaks.length, v.moq, v.order_multiple, v.currency, !!v.prices_checked_at], [3, 10, 10, 'AUD', true]);
  assert.equal(p.mfrParts[0].lifecycle, 'obsolete', 'same MPN: the lifecycle follows');
  assert.equal(p.mfrParts[0].datasheet_url, 'https://example.com/ds.pdf');
  const it = (await getItem(item))!;
  assert.deepEqual([it.unit_price, it.currency], [0.061, 'AUD'], 'repriced at the 100 break, in the new currency');
});

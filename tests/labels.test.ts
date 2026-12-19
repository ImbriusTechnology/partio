// Labels and PDFs: layouts on tape and sheets, previews, label data, the pick list, and choosing a paper size.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useFreshLibrary } from './lib/backend.ts';
import {
  DEFAULT_OPTIONS, PRESETS, labelsPdf, labelsPreview, locationLabelData, pageCount, partLabelData, presetById, presetsFor,
  type LabelData,
} from '../src/lib/labels.ts';
import { addLocation } from '../src/lib/locations.ts';
import { emptyPartFields, emptySourceDraft, savePart } from '../src/lib/parts.ts';
import { pickListPdf } from '../src/lib/picklist.ts';
import { autoPageSize } from '../src/lib/print.ts';
import { encodeQr } from '../src/lib/qr.ts';

const text = (b: Uint8Array) => String.fromCharCode(...b);
const pages = (b: Uint8Array) => (text(b).match(/\/Type \/Page /g) ?? []).length;
const parts = (n: number): LabelData => ({ kind: 'part', items: Array.from({ length: n }, (_, i) => ({
  pn: String(i + 1).padStart(5, '0'), name: 'BC547B', description: 'NPN transistor 45V 100mA TO-92 (µ, Ω and – are fine)', mpn: 'BC547BTA',
  value: null, package: 'TO-92', location: 'Cabinet A > Drawer 1' })) });

test('QR codes: the smallest version that fits, and the same code every time', () => {
  const a = encodeQr('00042'), b = encodeQr('00042');
  assert.equal(a.size, 21);
  let same = true;
  for (let y = 0; y < a.size; y++) for (let x = 0; x < a.size; x++) if (a.dark(x, y) !== b.dark(x, y)) same = false;
  assert.ok(same);
  assert.ok(encodeQr('L0001 a much longer piece of text than any code').size > 21);
});

test('every preset makes a PDF: one tape label per page, sheets filled across then down', () => {
  for (const p of PRESETS) {
    for (const kind of p.kinds) {
      const data: LabelData = kind === 'part' ? parts(3)
        : { kind: 'location', items: [{ code: 'L0001', name: 'Drawer 1', path: 'Cabinet A > Drawer 1', parent: 'Cabinet A', description: 'Resistors' }] };
      const pdf = labelsPdf(p, data, DEFAULT_OPTIONS);
      assert.ok(text(pdf).startsWith('%PDF-1.4'), p.id);
      assert.ok(text(pdf).trimEnd().endsWith('%%EOF'), p.id);
      assert.equal(pages(pdf), p.sheet ? 1 : data.items.length, `${p.id} ${kind}`);
      assert.ok(labelsPreview(p, data, DEFAULT_OPTIONS)[0].startsWith('<svg'), p.id);
    }
  }
  const l7160 = presetById('l7160')!;
  assert.equal(pageCount(l7160, 22), 2);
  assert.equal(pageCount(l7160, 3, { skip: 19 }), 2, 'starting at label 20 of 21');
  assert.equal(pages(labelsPdf(l7160, parts(2), DEFAULT_OPTIONS, { copies: 11 })), 2);
  assert.deepEqual(presetsFor('location').map((p) => p.id).includes('ql62-13'), false, 'the 13 mm tape is for parts');
});

test('29 mm tape is printed turned: the paper is 29 mm wide', () => {
  const pdf = text(labelsPdf(presetById('ql29-50')!, parts(1), DEFAULT_OPTIONS));
  assert.match(pdf, /MediaBox \[0 0 82\.20 141\.73\]/);
  assert.match(pdf, /q 0 1 -1 0 82\.20 0 cm/);
});

test('previews show what the label says', () => {
  const svg = labelsPreview(presetById('ql62-29')!, parts(1), { ...DEFAULT_OPTIONS, mpn: true, valuePackage: true })[0];
  assert.ok(svg.includes('00001') && svg.includes('BC547B') && svg.includes('BC547BTA') && svg.includes('TO-92'));
  const sheet = labelsPreview(presetById('l7651')!, parts(70), DEFAULT_OPTIONS);
  assert.equal(sheet.length, 1, 'a sheet preview is its first page');
});

test('label data: parts in the order asked, locations with everything inside them', async () => {
  useFreshLibrary();
  const a = await savePart({ partId: null, fields: { ...emptyPartFields(), name: 'LM358', description: 'Op amp' },
    sources: [{ ...emptySourceDraft(), manufacturer: 'TI', mpn: 'LM358DR', preferred: true }] });
  const b = await savePart({ partId: null, fields: { ...emptyPartFields(), description: 'Resistor' }, sources: [] });
  const d = await partLabelData([b, a]);
  assert.deepEqual(d.map((x) => [x.pn, x.mpn]), [['00002', null], ['00001', 'LM358DR']]);
  const cab = await addLocation(null, 'Cabinet A', null);
  const drawer = await addLocation(cab, 'Drawer 1', null);
  await addLocation(drawer, 'Bin 1', null);
  assert.deepEqual((await locationLabelData([cab])).map((l) => l.name), ['Cabinet A']);
  assert.deepEqual((await locationLabelData([cab], true)).map((l) => [l.name, l.parent]), [['Cabinet A', null], ['Drawer 1', 'Cabinet A'], ['Bin 1', 'Cabinet A > Drawer 1']]);
});

test('pick list PDF, and matching a label to the printer driver’s paper sizes', () => {
  const pdf = pickListPdf({ code: 'B0001', qty: 10, assemblyPn: '00100', assemblyName: 'Board', rev: 'A', notes: 'WO-7' },
    Array.from({ length: 80 }, (_, i) => ({ location: `Bin ${Math.floor(i / 4)}`, pn: String(i).padStart(5, '0'), name: 'Part', designators: 'R1, R2', take: 2 })),
    [{ pn: '00999', name: 'Missing', designators: 'U1', need: 10, short: 10 }]);
  assert.ok(pages(pdf) >= 2, 'long lists run onto more pages');
  assert.equal(autoPageSize(62, 29, ['29x90', '62x29', '62x100', 'Custom.WIDTHxHEIGHT']), '62x29');
  assert.equal(autoPageSize(29, 50, ['29x90', 'Custom.WIDTHxHEIGHT']), 'Custom.29x50mm');
  assert.equal(autoPageSize(62, 13, ['A4', 'Letter']), null);
});

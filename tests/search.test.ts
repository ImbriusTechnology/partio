// Search: matching inside words, near matches when nothing matches, and exact codes first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useFreshLibrary } from './lib/backend.ts';
import { deletePart, emptyPartFields, emptySourceDraft, findParts, listParts, quickFind, resolveCodeLoose, savePart } from '../src/lib/parts.ts';
import { editDistance, nearness, rebuildSearchIndex } from '../src/lib/search.ts';

const part = (name: string, description: string, mpn?: string) => savePart({
  partId: null, fields: { ...emptyPartFields(), name, description },
  sources: mpn ? [{ ...emptySourceDraft(), manufacturer: 'onsemi', mpn, preferred: true }] : [],
});

async function setup() {
  useFreshLibrary();
  const bc547 = await part('BC547B', 'NPN transistor 45V 100mA TO-92', 'BC547BTA');
  const bc557 = await part('BC557B', 'PNP transistor 45V 100mA TO-92', 'BC557BTA');
  const lm358 = await part('LM358', 'Dual op amp', 'LM358DR');
  const res = await part('', 'Resistor thick film', 'RC0805FR-0710KL');
  return { bc547, bc557, lm358, res };
}
const pns = async (q: string) => (await quickFind(q)).rows.map((r) => r.id);

test('edit distance and nearness', () => {
  assert.deepEqual([editDistance('bc548', 'bc547'), editDistance('ab', 'ba'), editDistance('', 'abc')], [1, 1, 3]);
  assert.equal(nearness('bc548', 'bc547bta'), 1, 'a near stretch inside a longer word');
  assert.equal(nearness('547', 'bc547b'), 0);
  assert.equal(nearness('bc548', 'bc557b'), 2);
});

test('words of three letters or more match inside words; shorter ones match the start of a word', async () => {
  const s = await setup();
  const ids = async (text: string) => (await listParts({ text })).map((r) => r.id);
  assert.deepEqual(await ids('547'), [s.bc547]);
  assert.deepEqual(await ids('C0805'), [s.res], 'inside an MPN');
  assert.deepEqual(await ids('0710KL'), [s.res]);
  assert.deepEqual(await ids('NPN transistor'), [s.bc547]);
  assert.deepEqual(await ids('bta'), [s.bc547, s.bc557]);
  assert.deepEqual(await pns('op'), [s.lm358], 'a two-letter word as a prefix');
});

test('nothing matching: near matches instead, closest first, and clearly marked', async () => {
  const s = await setup();
  const r = await quickFind('BC548');
  assert.equal(r.near, true);
  assert.equal(r.rows[0].id, s.bc547, 'BC548 is one character from BC547B');
  assert.ok(!r.rows.some((x) => x.id === s.bc557), 'BC557 is two away: too far for five letters');
  const list = await findParts({ text: 'LM385' });
  assert.deepEqual([list.near, list.rows.map((x) => x.id)], [true, [s.lm358]], 'two letters swapped');
  assert.deepEqual(await listParts({ text: 'LM385' }), [], 'listParts gives exact matches only');
  assert.deepEqual((await quickFind('xyzzy')).rows, []);
  assert.deepEqual((await quickFind('BC5')).near, false, 'too short to guess at');
});

test('an exact PN, MPN or vendor part number comes first; a short number is padded', async () => {
  const s = await setup();
  assert.equal((await quickFind('BC557BTA')).rows[0].id, s.bc557);
  assert.equal((await quickFind('3')).rows[0].id, s.lm358, '3 is 00003');
  assert.deepEqual(await resolveCodeLoose('4'), { id: s.res, pn: '00004', via: 'pn' });
  assert.equal(await resolveCodeLoose('BC548'), undefined, 'exact lookups never guess');
});

test('the index follows deletes and rebuilds', async () => {
  const s = await setup();
  await deletePart(s.lm358);
  assert.deepEqual(await pns('358'), []);
  await rebuildSearchIndex();
  assert.deepEqual(await pns('547'), [s.bc547]);
});

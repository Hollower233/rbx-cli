import assert from 'node:assert/strict';
import test from 'node:test';
import { LuauState } from 'luau-web';
import { selectEdit } from '../src/studio/community-mcp.js';
import { tableRuntime, tableSource } from '../src/studio/table.js';
import { productKey, productTable, editProduct } from '../src/devproducts/table.js';

test('only one matching editor can be used', () => {
  const edit = { id: 'x', placeId: 42, peers: { edit: 'e' } };
  assert.equal(selectEdit([{ ...edit, peers: {} }, edit], '42'), 'x');
  assert.equal(selectEdit([edit], '43'), undefined);
  assert.equal(selectEdit([{ ...edit, peers: { edit: 'e', server: 's' } }], '42'), undefined);
  assert.throws(() => selectEdit([edit, { ...edit, id: 'y' }], '42'));
});

test('changelog can target a unique edit peer during solo Play', () => {
  const play = { id: 'x', placeId: 42, peers: { edit: 'e', server: 's', 'client-1': 'c' } };
  const options = { allowPlay: true };
  assert.equal(selectEdit([play], '42', options), 'x');
  assert.equal(selectEdit([play], '43', options), undefined);
  assert.equal(selectEdit([{ ...play, peers: { server: 's' } }], '42', options), undefined);
  assert.throws(() => selectEdit([play, { ...play, id: 'y', peers: { edit: 'other' } }], '42', options));
});

test('product keys, validation and partial edits', () => {
  assert.equal(productKey('!12 + Yes!!'), '_12_Yes');
  assert.equal(productKey('end'), '_end');
  assert.throws(() => productKey('中文'));
  const data = editProduct({}, undefined, { name: 'A B', price: 3, cnName: '甲' });
  assert.throws(() => editProduct(data, undefined, { name: 'A-B', price: 4, cnName: '乙' }));
  assert.throws(() => editProduct(data, 'Missing', { price: 3 }));
  assert.throws(() => productTable({ A_B: { ...data.A_B, id: 123 } }));
  assert.throws(() => editProduct(data, 'A_B', { price: 0 }));
  const renamed = editProduct(data, 'A_B', { name: 'C' });
  assert.deepEqual(renamed.C, { name: 'C', price: 3, cnName: '甲' });
  assert.equal(Object.keys(editProduct(renamed, 'C', null)).length, 0);
});

test('Luau round trip preserves ordering, text and booleans', async (t) => {
  const state = await LuauState.createAsync();
  t.after(() => state.destroy());
  const source = tableSource({ price: 1.25, name: '中文"\\\n', end: [true, false, 'last'] }, ['name', 'price']);
  assert.ok(source.indexOf('name') < source.indexOf('price'));
  const result = await state.loadstring(
    'local t=(function() ' + source + ' end)() return t.name,t.price,unpack(t["end"])',
    'data',
    true,
  )();
  assert.deepEqual(result, ['中文"\\\n', 1.25, true, false, 'last']);
  assert.throws(() => tableSource([Infinity]));
  assert.throws(() => tableSource([, 1]));
  const cycle: unknown[] = [];
  cycle.push(cycle);
  assert.throws(() => tableSource(cycle));
});

test('fresh require always cleans up and rejects mixed, cyclic, sparse or executable values', async (t) => {
  const state = await LuauState.createAsync();
  t.after(() => state.destroy());
  const run = state.loadstring(
    `
    local removed=0
    local m={Clone=function() return {Destroy=function() removed+=1 end} end}
    local function require(copy)
      if copy.Source=="bad" then error("broken") end
      return copy.Source
    end
    ${tableRuntime}
    local cycle={} cycle[1]=cycle
    for _,bad in {"bad",cycle,{[2]=1},{1,k=1},{f=function() end}} do
      assert(not pcall(readData,m,bad))
    end
    return readData(m,{1})[1],readData(m,{2})[1],removed
  `,
    'runtime',
    true,
  );
  assert.deepEqual(await run(), [1, 2, 7]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureStructure, ensureStudioStructure } from '../src/studio/ensure.js';

const paths = [
  'ServerStorage.项目文档', 'ServerStorage.项目文档.项目指南',
  'ServerStorage.项目文档.第三方模块', 'ServerStorage.项目文档.改动记录',
  'ReplicatedStorage.Vendor', 'ReplicatedStorage.DevProducts', 'LocalizationService.GameTranslations',
];

test('ensure checks all seven paths in one Edit call and distinguishes preview from writes', async () => {
  for (const dryRun of [true, false]) {
    const rows = paths.map((path, i) => i === 5
      ? { path, status: 'existing', warning: 'DevProducts 源码为空' }
      : { path, status: dryRun ? 'missing' : 'created' });
    let calls = 0;
    const result = await ensureStructure(async code => {
      calls++;
      assert.ok(code.startsWith('local dryRun = ' + dryRun + '\n'));
      assert.doesNotMatch(code, /待补充|## 项目信息/);
      assert.doesNotMatch(code, /require\(|:Destroy\(/);
      return rows;
    }, dryRun);
    assert.equal(calls, 1);
    assert.deepEqual(result, rows);
  }
});

test('ensure rejects incomplete, duplicate, and mode-inconsistent receipts', async () => {
  const rows = paths.map(path => ({ path, status: 'existing' }));
  for (const response of [null, [], rows.slice(1), [...rows.slice(1), rows[1]],
    [...rows.slice(0, -1), { path: paths[6], status: 'created' }]]) {
    await assert.rejects(ensureStructure(async () => response, true), { code: 'INVALID_RESPONSE' });
  }
  await assert.rejects(ensureStudioStructure('0'), { code: 'ARGUMENT_ERROR' });
});

test('ensure never retries an uncertain write', async () => {
  let calls = 0;
  await assert.rejects(ensureStructure(async () => { calls++; throw Error('timeout'); }, false), /timeout/);
  assert.equal(calls, 1);
});

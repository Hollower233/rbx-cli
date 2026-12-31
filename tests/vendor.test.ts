import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { classify, syncVendor } from '../src/vendor/ensure.js';
import { digest, loadPackage, resolvePackages, vendorRegistry } from '../src/vendor/registry.js';

const pkg = vendorRegistry[0]!;
const entries = loadPackage(pkg);
const rows = entries.map(
  (e) => [...e, pkg.version, digest(JSON.stringify(e)), false] as Parameters<typeof classify>[0][number],
);

test('shipped RBXM contains the portable module, overlay and matching docs', () => {
  assert.deepEqual(
    entries.map((e) => e[0]),
    ['Module', 'Module/PurchaseOverlay', 'Documentation'],
  );
  assert.doesNotMatch(entries[0]![2], /DataStoreService|PurchaseHistory/);
  assert.match(entries[2]![2], /PurchaseId/);
  assert.throws(() => loadPackage({ ...pkg, sha256: 'bad' }));
  assert.throws(() => resolvePackages(['missing']));
  assert.throws(() => resolvePackages([pkg.name], [{ ...pkg, dependencies: [pkg.name] }]));
  const result = JSON.parse(
    execFileSync(process.execPath, ['dist/cli/main.js', '--json', 'vendor', 'list'], { encoding: 'utf8' }),
  );
  assert.equal(result.data.modules[0].name, pkg.name);
});

test('classification protects local changes and newer versions', () => {
  const check = (data: typeof rows) => classify(data, entries, pkg.version);
  assert.equal(check([]), 'missing');
  assert.equal(check(rows), 'current');
  assert.equal(check(rows.slice(0, 1)), 'incomplete');
  assert.equal(check([...rows, ...rows]), 'conflict');
  for (const [version, status] of [
    ['0.9.0', 'outdated'],
    ['10.0.0', 'newer'],
    ['bad', 'conflict'],
  ] as const) {
    const copy = structuredClone(rows);
    copy.forEach((r) => (r[3] = version));
    assert.equal(check(copy), status);
  }
  const copy = structuredClone(rows);
  copy.forEach((r) => {
    r[3] = '';
    r[4] = '';
  });
  assert.equal(check(copy), 'unmanaged');
  copy[1]![2] += '--local';
  assert.equal(check(copy), 'conflict');
  const edited = structuredClone(rows);
  edited[2]![2] += '--local';
  assert.equal(check(edited), 'conflict');
});

test('dry run, list and all never install absent packages', async () => {
  for (const selection of ['list', 'all', [pkg.name]] as const) {
    let calls = 0;
    const r = await syncVendor(
      async (code) => {
        assert.doesNotMatch(code, /Instance\.new|:Destroy|require\(/);
        return ++calls === 1 ? [] : [[], false];
      },
      '123',
      typeof selection === 'string' ? selection : [...selection],
      { dryRun: typeof selection !== 'string' },
    );
    assert.equal(r.modules.length, selection === 'all' ? 0 : 1);
  }
});

test('verify write receipts and never repeat uncertain writes', async () => {
  for (const mode of ['ok', 'timeout', 'invalid']) {
    let calls = 0;
    const action = syncVendor(
      async (code) => {
        if (++calls === 1) return [];
        if (calls === 2) return [[], false];
        assert.match(code, /Vendor changed during preflight/);
        if (mode === 'timeout') throw Error('timeout');
        return mode === 'ok' ? [rows, true] : [[], true];
      },
      '123',
      [pkg.name],
      {},
    );
    if (mode === 'ok') assert.equal((await action).modules[0]?.status, 'installed');
    else await assert.rejects(action);
    assert.equal(calls, 3);
  }
});

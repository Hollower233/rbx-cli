import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fetchAssets } from '../src/assets/fetch.js';
import { requiredAccess } from '../src/auth/managed-auth.js';

test('fetch validates offline, merges JSON, deduplicates and scopes output', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fetch-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'ids.json');
  await writeFile(file, '[123,"rbxassetid://456"]');
  const offline = async () => assert.fail('must not authenticate');
  const options = { file, dryRun: true, place: '100', outDir: dir };
  const batch = await fetchAssets(['123'], options, offline);
  assert.deepEqual(batch.results.map(r => r.assetId), ['123', '456']);
  assert.equal(batch.dir, join(dir, '100'));
  await assert.rejects(readFile(join(batch.dir, 'manifest.json')), { code: 'ENOENT' });
  await assert.rejects(fetchAssets([], { ...options, concurrency: 0 }, offline));
  await assert.rejects(fetchAssets([], { ...options, place: '../' }, offline));
  assert.deepEqual(requiredAccess('asset fetch'), requiredAccess('asset download'));
});

test('fetch keeps successes, retries CDN failures, tracks denied IDs and skips existing files', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fetch-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let cdn = 0, denied = 0;
  const request: typeof fetch = async (url, init) => {
    if (String(url).includes('rbxcdn.com')) {
      assert.equal(new Headers(init?.headers).has('x-api-key'), false);
      if (!cdn++) return new Response(null, { status: 503 });
      return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'));
    }
    if (String(url).endsWith('/22')) {
      denied++;
      return Response.json({ errors: [{ code: 403 }] });
    }
    return Response.json({ location: 'https://c0.rbxcdn.com/test' });
  };
  const file = join(dir, 'input.txt');
  await writeFile(file, '11,22\n11');
  const batch = await fetchAssets([], { outDir: dir, file, fetch: request }, async () => 'fake');
  assert.deepEqual(batch.results.map(r => r.status), ['saved', 'failed']);
  assert.equal(denied, 1);
  assert.equal(cdn, 2);
  assert.equal(await readFile(join(dir, 'failed.txt'), 'utf8'), '22');
  assert.equal(JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')).saved, 1);
  assert.equal((await fetchAssets(['11'], { outDir: dir }, async () => assert.fail())).skipped, 1);
});

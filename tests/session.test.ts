import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CredentialStore, robloxCookieCredential } from '../src/auth/credentials.js';
import { checkReminder, pauseReminders, sessionStatus, type SessionStatus } from '../src/auth/session.js';

test('only a rejected session is invalid', { skip: process.platform !== 'win32' }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'rbx-status-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  await new CredentialStore(home, robloxCookieCredential).set('fictional-session');
  for (const [status, expected] of [[200,'valid'], [401,'invalid'], [403,'unknown'], [429,'unknown'], [503,'unknown']] as const) {
    let calls = 0;
    assert.equal(await sessionStatus(home, { fetch: async () => {
      calls++;
      return Response.json({ id: 123 }, { status });
    } }), expected);
    assert.equal(calls, 1);
  }
  assert.equal(await sessionStatus(home, { fetch: async () => Response.json({}) }), 'unknown');
  assert.equal(await sessionStatus(home, { fetch: async () => { throw Error('offline'); } }), 'unknown');
});

test('reminder cooldown, recovery and explicit logout', async t => {
  const home = await mkdtemp(join(tmpdir(), 'rbx-remind-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const seen: string[] = [];
  const run = (state: SessionStatus, hour: number) => checkReminder(home, async s => { seen.push(s); },
    async () => state, hour * 3600000);
  await run('missing', 0);
  await run('missing', 23);
  await run('unknown', 24);
  await run('missing', 25);
  await run('valid', 26);
  await run('invalid', 27);
  await pauseReminders(home, true);
  await run('missing', 80);
  assert.deepEqual(seen, ['missing', 'missing', 'invalid']);
  await pauseReminders(home, false);
  await run('invalid', 81);
  assert.equal(seen.length, 4);
});

test('new login during an in-flight check suppresses stale results', async t => {
  const home = await mkdtemp(join(tmpdir(), 'rbx-race-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  let notified = false;
  await checkReminder(home, async () => { notified = true; }, async () => {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(home, robloxCookieCredential.file), 'fixture');
    return 'missing';
  });
  assert.equal(notified, false);
});

test('dialog accepts only DPAPI envelopes and validates the decrypted value', { skip: process.platform !== 'win32' }, async t => {
  const { openDialogCookie } = await import('../src/auth/credentials.js');
  const { readFile } = await import('node:fs/promises');
  const home = await mkdtemp(join(tmpdir(), 'rbx-dialog-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const store = new CredentialStore(home, robloxCookieCredential);
  await store.set('fictional-dialog-session');
  const encrypted = await readFile(join(home, robloxCookieCredential.file), 'utf8');
  assert.equal(await openDialogCookie(encrypted), 'fictional-dialog-session');
  await assert.rejects(openDialogCookie('fictional-dialog-session'), { code: 'AUTH_INVALID' });
  await assert.rejects(openDialogCookie('A'.repeat(65537)), { code: 'AUTH_INVALID' });
});

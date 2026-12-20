import { readFile, writeFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '../core/errors.js';
import { LocalStore } from '../storage/store.js';
import { HttpClient, type HttpOptions } from '../transport/http-client.js';
import { CredentialStore, robloxCookieCredential } from './credentials.js';

export type SessionStatus = 'missing' | 'valid' | 'invalid' | 'unknown';

export async function sessionStatus(home: string, options: HttpOptions = {}): Promise<SessionStatus> {
  try {
    const robloxCookie = await new CredentialStore(home, robloxCookieCredential).getStored();
    const identity = await new HttpClient({ ...options, robloxCookie, retries: 0, timeoutMs: 5000 })
      .request<{ id?: unknown }>('https://users.roblox.com/v1/users/authenticated', { cookieAuth: true });
    return typeof identity?.id === 'number' && Number.isSafeInteger(identity.id) && identity.id > 0 ? 'valid' : 'unknown';
  } catch (error) {
    if (error instanceof AppError) {
      if (error.code === 'AUTH_REQUIRED') return 'missing';
      if (error.httpStatus === 401) return 'invalid';
      if (error.code === 'CANCELLED') throw error;
    }
    return 'unknown';
  }
}

const reminder = (home: string) => join(home, 'session-reminder.txt');
// Call while holding the same store lock as setup/clear.
export async function pauseReminders(home: string, pause: boolean) {
  if (pause) await writeFile(reminder(home), 'paused');
  else await rm(reminder(home), { force: true });
}

export async function checkReminder(home: string, notify: (state: 'missing' | 'invalid') => Promise<void>,
  probe = sessionStatus, now = Date.now()) {
  const local = new LocalStore(home);
  const previous = () => readFile(reminder(home), 'utf8').catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return '';
    throw e;
  });
  const last = await previous();
  if (last === 'paused') return;
  const revision = async () => {
    try {
      const file = await stat(join(home, robloxCookieCredential.file), { bigint: true });
      return [file.ino, file.mtimeNs].join('/');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
      throw e;
    }
  };
  const before = await revision();
  const state = await probe(home);
  if (state === 'unknown') return;
  const due = await local.locked(async () => {
    if (await previous() !== last || await revision() !== before) return false;
    if (state === 'valid') {
      if (last) await pauseReminders(home, false);
      return false;
    }
    if (last && now - Number(last) < 86400000) return false;
    await writeFile(reminder(home), String(now));
    return true;
  });
  if (due && state !== 'valid') {
    try { await notify(state); }
    catch {
      await local.locked(async () => {
        if (await previous() === String(now)) await pauseReminders(home, false);
      });
    }
  }
}

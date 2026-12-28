import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { AppError, errorInfo, id } from '../core/errors.js';
import { HttpClient } from '../transport/http-client.js';
import { parseAssetId, readAsset, saveAsset } from './download.js';

export interface FetchOptions {
  file?: string; place?: string; outDir?: string; concurrency?: number; retries?: number;
  skipExisting?: boolean; dryRun?: boolean; signal?: AbortSignal; fetch?: typeof fetch;
}
function limit(n: number, min: number, max: number) {
  if (!Number.isInteger(n) || n < min || n > max)
    throw new AppError('ARGUMENT_ERROR', 'Expected an integer from ' + min + ' to ' + max);
  return n;
}

async function fromFile(path: string): Promise<string[]> {
  const text = (await readFile(path, 'utf8').catch(() => {
    throw new AppError('STORAGE_ERROR', 'Cannot read asset list.');
  })).replace(/^\uFEFF/, '').trim();
  if (!/\.json$/i.test(path)) return text.split(/[\s,]+/).filter(Boolean);
  try {
    const list = JSON.parse(text);
    if (Array.isArray(list) && list.every(x => typeof x === 'number' || typeof x === 'string')) return list.map(String);
  } catch { /* invalid JSON */ }
  throw new AppError('ARGUMENT_ERROR', 'Expected a JSON array of asset IDs.');
}

async function report(path: string, text: string) {
  const temp = path + '.' + randomUUID();
  await writeFile(temp, text, { flag: 'wx' });
  await rename(temp, path);
}

export async function fetchAssets(inputs: string[], options: FetchOptions, credentials: () => Promise<string | { robloxCookie: string }>) {
  const concurrency = limit(options.concurrency ?? 4, 1, 8);
  const retries = limit(options.retries ?? 3, 0, 5);
  const place = options.place === undefined ? '' : id(options.place);
  const dir = resolve(options.outDir ?? 'assets', place);
  const ids = [...new Set([...inputs, ...(options.file ? await fromFile(options.file) : [])].map(parseAssetId))];
  if (!ids.length) throw new AppError('ARGUMENT_ERROR', 'Provide asset IDs or --file.');
  const existing = new Map<string, string>();
  for (const folder of ['images', 'audio']) {
    const files = await readdir(join(dir, folder), { withFileTypes: true }).catch(e => {
      if (e.code === 'ENOENT') return [];
      throw new AppError('STORAGE_ERROR', 'Cannot list output directory.');
    });
    for (const file of files) {
      const match = /^(\d+)\.(png|jpg|mp3|ogg|wav)$/i.exec(file.name);
      if (match && file.isFile()) existing.set(match[1]!, join(dir, folder, file.name));
    }
  }
  const signal = options.signal;
  const skip = (asset: string) => options.skipExisting !== false && existing.has(asset);
  // Existing SDK callers supply an API key string. The CLI supplies a session explicitly.
  const auth = options.dryRun || ids.every(skip) ? undefined : await credentials();
  const http = auth === undefined ? undefined : new HttpClient({
    ...(typeof auth === 'string' ? { apiKey: auth } : { robloxCookie: auth.robloxCookie }),
    signal, retries: 0, fetch: options.fetch,
  });
  async function one(assetId: string) {
    if (skip(assetId)) return { assetId, status: 'skipped', path: existing.get(assetId) } as const;
    if (!http) return { assetId, status: 'planned' } as const;
    for (let attempt = 0; ; attempt++) {
      try {
        const { data, info } = await readAsset(http, assetId, options, true, typeof auth === 'object' ? { place: place || undefined } : undefined);
        const folder = 'imageAssetId' in info ? 'images' : 'audio';
        const ext = info.format === 'jpeg' ? 'jpg' : info.format;
        const output = join(dir, folder, assetId + '.' + ext);
        const saved = await saveAsset(data, info, { output, signal });
        return { ...info, ...saved, status: 'saved' } as const;
      } catch (e) {
        const error = errorInfo(e);
        if (signal?.aborted || error.code === 'CANCELLED') throw new AppError('CANCELLED', 'Operation cancelled.');
        const transient = ['NETWORK_ERROR', 'TIMEOUT'].includes(error.code) ||
          [429, 500, 502, 503, 504].includes(error.httpStatus ?? 0);
        if (!transient || attempt >= retries) return { assetId, status: 'failed', error } as const;
        await delay(1000 * 2 ** attempt, undefined, { signal });
      }
    }
  }
  let cursor = 0;
  const results: Awaited<ReturnType<typeof one>>[] = [];
  await Promise.all(Array.from({ length: Math.min(ids.length, concurrency) }, async () => {
    while (cursor < ids.length) {
      signal?.throwIfAborted();
      const i = cursor++;
      results[i] = await one(ids[i]!);
    }
  }));
  const failures = results.filter(r => r.status === 'failed');
  const summary = { placeId: place || undefined, dir, total: ids.length, dryRun: !!options.dryRun,
    saved: results.filter(r => r.status === 'saved').length, skipped: results.filter(r => r.status === 'skipped').length,
    failed: failures.length, results };
  if (!options.dryRun) {
    try {
      await mkdir(dir, { recursive: true });
      await report(join(dir, 'manifest.json'), JSON.stringify(summary, null, 2));
      await report(join(dir, 'failed.txt'), failures.map(r => r.assetId).join('\n'));
    } catch { throw new AppError('STORAGE_ERROR', 'Cannot write batch reports. Check output directory.'); }
  }
  return summary;
}

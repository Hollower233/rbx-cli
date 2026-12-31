import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError, id } from '../core/errors.js';
import { defaultHome } from '../storage/store.js';
import { withCommunityEdit, type ExecuteEdit } from '../studio/community-mcp.js';
import { digest, loadPackage, resolvePackages, vendorRegistry, type Entry } from './registry.js';
import { inspect, apply } from './studio.js';

type Row = [...Entry, version: string, hash: string, extra: boolean];
const fail = () => new AppError('INVALID_RESPONSE', 'Vendor 校验失败，请重新检查项目。');
const quote = (s: string) => JSON.stringify(s);
const hash = (e: Entry) => digest(JSON.stringify(e));
function decode(value: unknown): [Row[], boolean] {
  if (!Array.isArray(value) || typeof value[1] !== 'boolean') throw fail();
  const rows = value[0];
  if (
    !Array.isArray(rows) ||
    !rows.every(
      (r) =>
        Array.isArray(r) &&
        r.length === 6 &&
        r.slice(0, 5).every((v) => typeof v === 'string') &&
        typeof r[5] === 'boolean',
    )
  )
    throw fail();
  return [rows, value[1]];
}

export function classify(rows: Row[], entries: Entry[], version: string) {
  if (!rows.length) return 'missing';
  const paths = new Set(rows.map((r) => r[0]));
  if (paths.size !== rows.length || rows.some((r) => r[5])) return 'conflict';
  const installed = rows[0]![3];
  if (rows.some((r) => r[3] !== installed || (installed ? r[4] !== hash([r[0], r[1], r[2]]) : !!r[4])))
    return 'conflict';
  if (installed && installed !== version) {
    if (!/^\d+\.\d+\.\d+$/.test(installed)) return 'conflict';
    if (rows.some((r) => !entries.some((e) => e[0] === r[0] && e[1] === r[1]))) return 'conflict';
    return installed.localeCompare(version, 'en', { numeric: true }) > 0 ? 'newer' : 'outdated';
  }
  if (rows.some((r) => !entries.some((e) => e[0] === r[0] && e[1] === r[1] && e[2] === r[2]))) return 'conflict';
  if (entries.length !== rows.length) return 'incomplete';
  return installed ? 'current' : 'unmanaged';
}

export interface VendorOptions {
  dryRun?: boolean;
  home?: string;
  signal?: AbortSignal;
}
export async function syncVendor(
  execute: ExecuteEdit,
  place: string,
  selection: string[] | 'all' | 'list',
  options: VendorOptions,
) {
  const inventory = await execute(`
local names = {}
local function collect(folder)
    if folder then for _,o in folder:GetChildren() do
        table.insert(names,{o.Name,o:GetAttribute("VendorCliVersion")~=nil})
    end end
end
collect(game.ReplicatedStorage:FindFirstChild("Vendor"))
local docs=game.ServerStorage:FindFirstChild("项目文档")
collect(docs and docs:FindFirstChild("第三方模块"))
return game:GetService("HttpService"):JSONEncode(names)`);
  if (
    !Array.isArray(inventory) ||
    !inventory.every((v) => Array.isArray(v) && typeof v[0] === 'string' && typeof v[1] === 'boolean')
  )
    throw fail();
  const packages = resolvePackages(
    Array.isArray(selection)
      ? selection
      : vendorRegistry
          .filter((p) => selection === 'list' || inventory.some((x) => x[0] === p.name && x[1]))
          .map((p) => p.name),
  );
  const plans = [];
  for (const pkg of packages) {
    const entries = loadPackage(pkg);
    const prefix = 'local name = ' + quote(pkg.name) + '\n' + inspect;
    const [rows, config] = decode(await execute(prefix + 'return snapshot()'));
    let status = classify(rows, entries, pkg.version);
    if (!config && status === 'current') status = 'incomplete';
    plans.push({ pkg, entries, prefix, rows, config, status });
  }
  const blocked = plans.some((p) => p.status === 'conflict' || p.status === 'newer');
  const modules: { name: string; installed: string | null; latest: string | null; status: string; backup?: string }[] =
    [];
  for (const { pkg, entries, prefix, rows, config, status } of plans) {
    const item = {
      name: pkg.name,
      installed: rows[0]?.[3] || null,
      latest: pkg.version,
      status,
      backup: undefined as string | undefined,
    };
    modules.push(item);
    if (selection === 'list' || blocked || options.dryRun || status === 'current') continue;
    if (rows.length) {
      const dir = join(options.home ?? defaultHome(), 'vendor-backups', id(place));
      await mkdir(dir, { recursive: true });
      item.backup = join(dir, pkg.name + '-' + randomUUID() + '.json');
      await writeFile(item.backup, JSON.stringify(rows), { flag: 'wx', mode: 0o600 });
    }
    const payload = {
      entries: entries.map((e) => [...e, hash(e)]),
      version: pkg.version,
      update: status === 'outdated',
      before: rows,
    };
    const [after, ready] = decode(
      await execute(prefix + 'local payload = ' + quote(JSON.stringify(payload)) + '\n' + apply),
    );
    if (!ready || classify(after, entries, pkg.version) !== 'current') throw fail();
    item.installed = pkg.version;
    item.status =
      status === 'missing'
        ? 'installed'
        : status === 'outdated'
          ? 'updated'
          : status === 'unmanaged'
            ? 'adopted'
            : 'repaired';
  }
  if (selection === 'list')
    for (const [name] of inventory) {
      if (!modules.some((m) => m.name === name))
        modules.push({ name, installed: null, latest: null, status: 'unmanaged' });
    }
  return { modules, blocked };
}

export function listVendor(place?: string, signal = new AbortController().signal) {
  if (!place) return Promise.resolve({ modules: vendorRegistry.map(({ sha256, ...info }) => info) });
  return withCommunityEdit(id(place), signal, (execute) => syncVendor(execute, place, 'list', {}));
}
export function ensureVendor(place: string, name: string, options: VendorOptions = {}) {
  const selection = name === '--all' ? 'all' : [name];
  if (Array.isArray(selection)) resolvePackages(selection);
  return withCommunityEdit(id(place), options.signal ?? new AbortController().signal, (execute) =>
    syncVendor(execute, place, selection, options),
  );
}

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readRbxm, type ScriptNode } from '../localization/rbxm.js';
import { AppError } from '../core/errors.js';

export interface VendorPackage {
  name: string;
  version: string;
  description: string;
  default: boolean;
  sha256: string;
  dependencies: string[];
}

export const vendorRegistry: readonly VendorPackage[] = [
  {
    name: 'Monetization',
    version: '1.0.0',
    default: true,
    description: '开发者产品购买与收据分发',
    dependencies: [],
    sha256: '3724d9ecb14bc86a3bf2058f0a738a04f668e8c84efc99f77c14ad9607ec60e4',
  },
];

export const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
export type Entry = [path: string, className: string, source: string];

export function loadPackage(pkg: VendorPackage): Entry[] {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(pkg.name) || !/^\d+\.\d+\.\d+$/.test(pkg.version))
    throw new AppError('INVALID_RESPONSE', 'Invalid vendor registration');
  const bytes = readFileSync(new URL('./packages/' + pkg.name + '.rbxm', import.meta.url));
  const invalid = () => new AppError('INVALID_RESPONSE', 'Invalid vendor package: ' + pkg.name);
  if (digest(bytes) !== pkg.sha256) throw invalid();
  const roots = readRbxm(bytes);
  const root = roots[0];
  if (roots.length !== 1 || root?.name !== 'Package' || root.className !== 'Folder' || root.children.length !== 2)
    throw invalid();
  const entries: Entry[] = [];
  function visit(node: ScriptNode, path: string) {
    if (!node.name || node.name.includes('/') || entries.some((e) => e[0] === path)) throw invalid();
    if (node.className !== 'Folder' && !(node.className === 'ModuleScript' && node.source?.trim())) throw invalid();
    entries.push([path, node.className, node.source ?? '']);
    for (const child of node.children) visit(child, path + '/' + child.name);
  }
  for (const key of ['Module', 'Documentation']) {
    const node = root.children.find((n) => n.name === key);
    if (node?.className !== 'ModuleScript') throw invalid();
    visit(node, key);
  }
  return entries;
}

export function resolvePackages(names: string[], registry = vendorRegistry) {
  const result = new Set<VendorPackage>();
  const visiting = new Set<string>();
  function visit(name: string) {
    const pkg = registry.find((p) => p.name === name);
    if (!pkg || visiting.has(name)) throw new AppError('ARGUMENT_ERROR', 'Unknown or circular vendor: ' + name);
    if (result.has(pkg)) return;
    visiting.add(name);
    pkg.dependencies.forEach(visit);
    visiting.delete(name);
    result.add(pkg);
  }
  names.forEach(visit);
  return [...result];
}

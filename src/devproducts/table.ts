import { AppError } from '../core/errors.js';
import { reserved } from '../studio/table.js';
import type { DeveloperProductRow } from './products.js';

export interface ProductConfig {
  name: string;
  cnName: string;
  price: number;
}
export type ProductTable = Record<string, ProductConfig>;
function invalid(message: string): never {
  throw new AppError('ARGUMENT_ERROR', message);
}
export function productKey(name: string) {
  if (typeof name !== 'string' || name.trim() !== name) invalid('Invalid product name or surrounding spaces');
  const key = name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
  if (!key) invalid('No ASCII letters or digits in product name');
  return reserved.has(key) || /^\d/.test(key) ? '_' + key : key;
}
export function productTable(data: unknown): ProductTable {
  if (!data || typeof data !== 'object' || (Array.isArray(data) && data.length)) invalid('Expected DevProducts dictionary');
  const result: ProductTable = Object.create(null);
  for (const [key, value] of Object.entries(data)) {
    if (
      !value ||
      typeof value !== 'object' ||
      Object.keys(value).some((k) => !['name', 'cnName', 'price'].includes(k)) ||
      typeof value.cnName !== 'string' ||
      !Number.isSafeInteger(value.price) ||
      value.price < 1 ||
      productKey(value.name) !== key
    )
      invalid('Invalid DevProducts entry: ' + key);
    result[key] = value;
  }
  return result;
}
export function editProduct(data: unknown, key: string | undefined, patch: Partial<ProductConfig> | null) {
  const result = productTable(data);
  if (key !== undefined && !Object.hasOwn(result, key)) invalid('Unknown product key: ' + key);
  if (patch && !Object.keys(patch).length) invalid('Provide product fields');
  const value = { ...(key === undefined ? {} : result[key]), ...patch };
  if (key !== undefined) delete result[key];
  if (!patch) {
    if (key === undefined) invalid('Missing product key');
    return result;
  }
  const next = productKey(value.name!);
  if (Object.hasOwn(result, next)) invalid('Product key conflict: ' + next);
  return productTable({ ...result, [next]: value });
}
export function productRows(data: ProductTable): DeveloperProductRow[] {
  return Object.keys(data)
    .sort()
    .map((k) => {
      const { name, cnName, price } = data[k]!;
      return { en: name, zh: cnName, price };
    });
}

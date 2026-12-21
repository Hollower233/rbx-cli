import { object } from '../cloud/common.js';
import { AppError, id } from '../core/errors.js';
import type { HttpClient } from '../transport/http-client.js';

/** ID-based classification only; configured does not verify moderation or image display. */
export type DeveloperProductIconStatus = 'missing' | 'placeholder' | 'configured';

// Observed gray-cube icon, confirmed in Creator Hub; not an official exhaustive default-ID list.
const KNOWN_PLACEHOLDER_ICON_IDS: ReadonlySet<string> = new Set(['88963008124478']);

export function classifyDeveloperProductIcon(iconImageAssetId: string | null): DeveloperProductIconStatus {
  if (iconImageAssetId === null || iconImageAssetId === '0' || iconImageAssetId === '') return 'missing';
  return KNOWN_PLACEHOLDER_ICON_IDS.has(iconImageAssetId) ? 'placeholder' : 'configured';
}

/** One developer product as returned by Open Cloud (only the fields the CLI relies on). */
export interface DeveloperProduct {
  productId: string; name: string; description: string; price: number | null;
  isForSale: boolean; isImmutable: boolean; regionalPricing: boolean; iconImageAssetId: string | null;
  /** Derived from iconImageAssetId locally, without thumbnail requests. */
  iconStatus: DeveloperProductIconStatus;
}
/** Internal cloud diff input. `en` is the Roblox product name and the match key. */
export interface DeveloperProductRow { en: string; zh: string; price: number }

export const DEVPRODUCT_TABLE_NAME = 'DevProducts';
const PAGE_SIZE = 50;
const MAX_PAGES = 1000;

const base = (universeId: string) => `https://apis.roblox.com/developer-products/v2/universes/${id(universeId)}/developer-products`;

function parseProduct(value: unknown, universeId: string): DeveloperProduct {
  const data = object(value, true);
  const productId = typeof data.productId === 'number' && Number.isSafeInteger(data.productId) && data.productId > 0 ? String(data.productId) : null;
  if (!productId || typeof data.name !== 'string') throw new AppError('INVALID_RESPONSE', 'Roblox returned an invalid developer product.');
  if (data.universeId !== undefined && String(data.universeId) !== universeId) throw new AppError('INVALID_RESPONSE', 'Roblox returned a developer product from another universe.');
  const pricing = data.priceInformation && typeof data.priceInformation === 'object' ? data.priceInformation as Record<string, unknown> : {};
  const price = typeof pricing.defaultPriceInRobux === 'number' && Number.isSafeInteger(pricing.defaultPriceInRobux) ? pricing.defaultPriceInRobux : null;
  const features = Array.isArray(pricing.enabledFeatures) ? pricing.enabledFeatures : [];
  const icon = typeof data.iconImageAssetId === 'number' && Number.isSafeInteger(data.iconImageAssetId) && data.iconImageAssetId > 0 ? String(data.iconImageAssetId) : null;
  return {
    productId, name: data.name, description: typeof data.description === 'string' ? data.description : '', price,
    isForSale: data.isForSale === true, isImmutable: data.isImmutable === true,
    regionalPricing: features.includes('RegionalPricing'), iconImageAssetId: icon, iconStatus: classifyDeveloperProductIcon(icon),
  };
}

/**
 * Every developer product of a universe. Pages until nextPageToken is empty; a repeated token,
 * a runaway page count or any failed page throws, so callers never act on a partial list.
 */
export async function listDeveloperProducts(http: HttpClient, universeId: string, onPage?: (page: number, total: number) => void): Promise<DeveloperProduct[]> {
  const seen = new Map<string, DeveloperProduct>(), tokens = new Set<string>();
  let token: string | undefined;
  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) throw new AppError('INVALID_RESPONSE', `Developer product list exceeded ${MAX_PAGES} pages.`);
    const url = new URL(`${base(universeId)}/creator`);
    url.searchParams.set('pageSize', String(PAGE_SIZE));
    if (token) url.searchParams.set('pageToken', token);
    let body;
    try { body = object(await http.request(url.toString(), { auth: true }), true); }
    catch (error) {
      if (error instanceof AppError) error.message = `${error.message} (developer product list page ${page})`;
      throw error;
    }
    if (!Array.isArray(body.developerProducts)) throw new AppError('INVALID_RESPONSE', `Roblox returned an invalid developer product page ${page}.`);
    for (const row of body.developerProducts) { const product = parseProduct(row, universeId); seen.set(product.productId, product); }
    onPage?.(page, seen.size);
    const next = body.nextPageToken;
    if (next === undefined || next === null || next === '') break;
    if (typeof next !== 'string' || tokens.has(next)) throw new AppError('INVALID_RESPONSE', `Roblox returned an invalid or repeated developer product page token (page ${page}).`);
    tokens.add(next);
    token = next;
  }
  return [...seen.values()].sort((a, b) => compareIds(a.productId, b.productId));
}

export function compareIds(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

export async function getDeveloperProduct(http: HttpClient, universeId: string, productId: string): Promise<DeveloperProduct> {
  return parseProduct(await http.request(`${base(universeId)}/${id(productId)}/creator`, { auth: true }), universeId);
}

export interface ProductFields { name?: string; description?: string; price?: number; isForSale?: boolean; isRegionalPricingEnabled?: boolean; imageFile?: Blob }
function form(fields: ProductFields): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) {
    if (key === 'imageFile') {
      if (!(value instanceof Blob)) throw new AppError('ARGUMENT_ERROR', 'imageFile must be a Blob.');
      data.append(key, value, 'icon.png');
    } else data.append(key, String(value));
  }
  return data;
}

/** POST creates a product; the response carries the new productId. Never retried. */
export async function createDeveloperProduct(http: HttpClient, universeId: string, fields: ProductFields & { name: string }): Promise<DeveloperProduct> {
  return parseProduct(await http.request(base(universeId), { method: 'POST', auth: true, form: form(fields) }), universeId);
}

/** PATCH changes only the fields sent; Roblox answers 204 without a body. Never retried. */
export async function updateDeveloperProduct(http: HttpClient, universeId: string, productId: string, fields: ProductFields): Promise<void> {
  if (!Object.values(fields).some(value => value !== undefined)) throw new AppError('ARGUMENT_ERROR', 'Nothing to update.');
  await http.request(`${base(universeId)}/${id(productId)}`, { method: 'PATCH', auth: true, form: form(fields), rawResponse: true });
}

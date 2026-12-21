import { AppError, id } from '../../core/errors.js';
import { withCommunityEdit } from '../../studio/community-mcp.js';
import { readStudioTable, writeStudioTable } from '../../studio/table.js';
import { editProduct, productKey, productRows, productTable } from '../../devproducts/table.js';
import type { Command } from 'commander';
import { uploadDeveloperProductIcon } from '../../devproducts/icon.js';
import { join } from 'node:path';
import { listDeveloperProducts, DEVPRODUCT_TABLE_NAME, type DeveloperProduct } from '../../devproducts/products.js';
import {
  CONFIRM_INSTRUCTION,
  STALE_INSTRUCTION,
  syncDeveloperProducts,
  syncWarnings,
  type DeveloperProductSyncResult,
  type UniverseResult,
} from '../../devproducts/sync.js';
import type { CommandContext } from '../context.js';
import { clean, emit } from '../output.js';

/** Exit code when sync stopped to wait for a human-approved --confirm; nothing was written. */
export const CONFIRMATION_EXIT_CODE = 6;

const price = (value: number | null | undefined) => (value === null || value === undefined ? '?' : String(value));
const iconLabels = { missing: '未配置', placeholder: '已知占位图', configured: '已配置（显示未验证）' } as const;

function duplicateNames(products: DeveloperProduct[]): Set<string> {
  const counts = new Map<string, number>();
  for (const p of products) counts.set(p.name, (counts.get(p.name) ?? 0) + 1);
  return new Set([...counts].filter(([, n]) => n > 1).map(([name]) => name));
}

function renderUniverse(universe: UniverseResult): string {
  const lines = [`宇宙 ${universe.universeId}`];
  if (universe.rejected) {
    lines.push(`  ✗ 拒绝同步：${clean(universe.rejected.message)}`);
    for (const d of universe.rejected.duplicates ?? [])
      lines.push(`    重名 ${JSON.stringify(clean(d.name))}：${d.productIds.join(', ')}`);
    if (universe.error) lines.push(`    ${clean(universe.error.code)} ${clean(universe.error.message)}`);
    return lines.join('\n');
  }
  for (const action of universe.actions) {
    const state =
      'state' in action
        ? `  [${action.state}${action.error ? ` ${clean(action.error.code)}: ${clean(action.error.message)}` : ''}]`
        : '';
    const name = JSON.stringify(clean(action.name));
    if (action.kind === 'update')
      lines.push(`  update  #${action.productId} ${name}  价格 ${price(action.fromPrice)} → ${action.price}${state}`);
    else if (action.kind === 'reuse')
      lines.push(
        `  reuse   #${action.productId} ${JSON.stringify(clean(action.fromName ?? ''))}（${price(action.fromPrice)}）→ ${name}（${action.price}）${state}`,
      );
    else
      lines.push(
        `  create  ${name}  价格 ${action.price}${'resultProductId' in action && action.resultProductId ? `  → #${action.resultProductId}` : ''}${state}`,
      );
  }
  lines.push(`  unchanged ${universe.unchanged}`);
  if (universe.idle.length)
    lines.push(
      `  闲置未用（不改动）：${universe.idle.map((p) => `#${p.productId} ${JSON.stringify(clean(p.name))}`).join(', ')}`,
    );
  if (universe.immutable.length)
    lines.push(
      `  不可修改、不参与复用：${universe.immutable.map((p) => `#${p.productId} ${JSON.stringify(clean(p.name))}`).join(', ')}`,
    );
  if (universe.backupPath) lines.push(`  备份：${universe.backupPath}`);
  return lines.join('\n');
}

export function renderSync(result: DeveloperProductSyncResult): string {
  const body = result.universes.map(renderUniverse).join('\n');
  if (result.state !== 'confirmation_required') return (result.state === 'preview' ? 'Preview\n' : '') + body;
  return `${body}\n\n⚠ ${result.stale ? STALE_INSTRUCTION : CONFIRM_INSTRUCTION}\nconfirmToken: ${result.confirmToken}`;
}

export function registerDeveloperProducts(program: Command, context: CommandContext): void {
  const json = () => Boolean(program.opts().json);
  const root = program
    .command('devproduct')
    .description('List developer products and sync the Studio developer product table to universes');
  const keyHelp = [
    '',
    'Product keys',
    '  The CLI generates keys from English product names. Do not invent or guess keys.',
    '  Use the key returned by set after creating or renaming a product.',
    '  Look up existing keys with rbx devproduct list --place <id>.',
  ].join('\n');
  root.addHelpText('after', keyHelp);

  root
    .command('icon <productId>')
    .requiredOption('--universe <game>')
    .description('Upload a default product icon (PNG/JPEG; fits within 512x512)')
    .requiredOption('--image <path>', 'Local image file')
    .option('--dry-run', 'Validate image and product without uploading')
    .action(async (productId: string, options: { universe: string; image: string; dryRun?: boolean }) => {
      const { universeId, http, local } = await context.universe(options.universe);
      context.receipt(
        await uploadDeveloperProductIcon(http, universeId, productId, options.image, {
          dryRun: options.dryRun,
          backupDirectory: join(local.home, 'devproduct-backups'),
        }),
      );
    });

  const path = ['ReplicatedStorage', DEVPRODUCT_TABLE_NAME];
  const fields = ['name', 'cnName', 'price'];
  root
    .command('list')
    .description('List Studio definitions or cloud products')
    .option('--place <id>', 'Studio Place (initializes missing module unless --dry-run)')
    .option('--universe <game>', 'Cloud universe')
    .option('--dry-run')
    .action(async (options) => {
      if (!!options.place === !!options.universe) throw new AppError('ARGUMENT_ERROR', 'Choose --place or --universe');
      if (options.place)
        return withCommunityEdit(options.place, context.signal, async (execute) => {
          const snapshot = await readStudioTable(execute, path);
          const products = productTable(snapshot.data);
          const missing = snapshot.source === null;
          if (missing && !options.dryRun) await writeStudioTable(execute, snapshot, products, fields);
          context.output({
            placeId: options.place,
            universeId: snapshot.universeId,
            count: Object.keys(products).length,
            products,
            module: missing ? (options.dryRun ? 'would_create' : 'created') : 'existing',
          });
        });
      const input = options.universe;
      const { universeId, http } = await context.universe(input);
      const products = await listDeveloperProducts(http, universeId, (page, total) => {
        if (!json()) process.stderr.write(`page ${page}: ${total}\r`);
      });
      if (!json()) process.stderr.write('\n');
      const duplicates = duplicateNames(products);
      const warnings = [...duplicates].map((name) => ({
        code: 'DUPLICATE_PRODUCT_NAME',
        message: `Duplicated name ${JSON.stringify(name)}; devproduct sync refuses this universe.`,
        resource: universeId,
      }));
      const rows = products.map(
        (p) =>
          `${p.productId}\t${p.price ?? '?'}\t${p.isForSale ? 'yes' : 'no'}\t${p.regionalPricing ? 'yes' : 'no'}\t${iconLabels[p.iconStatus]}\t${duplicates.has(p.name) ? '⚠重名 ' : ''}${clean(p.name)}`,
      );
      emit(
        { universeId, count: products.length, products },
        json(),
        `Universe: ${universeId}  (${products.length} products)\nPRODUCT ID\tPRICE\tFOR SALE\tREGIONAL\tICON\tNAME\n${rows.join('\n')}`,
        warnings,
      );
    });

  const studio = (name: string, description: string) =>
    root
      .command(name)
      .description(description)
      .requiredOption('--place <id>', 'Open Studio Place')
      .option('--dry-run', 'Preview without writes');

  studio('remove', 'Remove only the Studio definition')
    .requiredOption('--key <key>')
    .action((options) =>
      withCommunityEdit(options.place, context.signal, async (execute) => {
        const snapshot = await readStudioTable(execute, path);
        const next = editProduct(snapshot.data, options.key, null);
        if (!options.dryRun) await writeStudioTable(execute, snapshot, next, fields);
        context.output({ key: options.key, state: options.dryRun ? 'preview' : 'removed', cloudChanged: false });
      }),
    );

  for (const mode of ['set', 'sync'] as const) {
    const command = studio(
      mode,
      mode === 'set'
        ? 'Add or edit one Studio product and sync it to its universe'
        : 'Sync all Studio products to target universes',
    ).option('--confirm <token>', 'Only after human approval of the reuse plan');
    if (mode === 'sync') command.requiredOption('--universe <games...>');
    else
      command
        .addHelpText('after', keyHelp)
        .option('--key <key>', 'Select an existing product to edit. Omit when creating a product')
        .option('--name <name>', 'English name. Renaming regenerates the key')
        .option('--cn-name <name>', 'Chinese name')
        .option('--price <robux>', 'Price in Robux (positive integer)')
        .addHelpText('after', '  To create a product, supply --name, --cn-name and --price.');
    command.action((options) =>
      withCommunityEdit(options.place, context.signal, async (execute) => {
        const snapshot = await readStudioTable(execute, path);
        const patch = {
          ...(options.name !== undefined && { name: options.name }),
          ...(options.cnName !== undefined && { cnName: options.cnName }),
          ...(options.price !== undefined && { price: Number(id(options.price)) }),
        };
        const current = productTable(snapshot.data);
        const products = mode === 'set' ? editProduct(current, options.key, patch) : current;
        const onlyName = mode === 'set' ? (patch.name ?? current[options.key]!.name) : undefined;
        const inputs: string[] = mode === 'set' ? [snapshot.universeId] : options.universe;
        const targets = [];
        for (const input of inputs) targets.push(await context.universe(input));
        const missing = snapshot.source === null;
        let studioState = missing ? 'would_create' : mode === 'set' ? 'would_update' : 'unchanged';
        const result = await syncDeveloperProducts(targets, productRows(products), {
          onlyName,
          confirm: options.confirm,
          dryRun: options.dryRun,
          sourceVersion: JSON.stringify([options.place, snapshot.source]),
          backupDirectory: join(targets[0]!.local.home, 'devproduct-backups'),
          beforeWrite: async () => {
            if (mode === 'set' || missing) {
              await writeStudioTable(execute, snapshot, products, fields);
              studioState = missing ? 'created' : 'updated';
            } else {
              const fresh = await readStudioTable(execute, path);
              if (fresh.source !== snapshot.source || fresh.universeId !== snapshot.universeId)
                throw new AppError('STORAGE_ERROR', 'Studio changed. Re-run sync.');
            }
          },
        });
        const key = onlyName === undefined ? undefined : productKey(onlyName);
        const data = { ...result, studioState, placeId: options.place, key, onlyName, patch };
        const summary = 'Studio: ' + studioState + (key ? ' ' + key + ' ' + JSON.stringify(patch) : '') + '\n';
        if (result.state === 'confirmation_required') {
          const agentInstruction = result.stale ? STALE_INSTRUCTION : CONFIRM_INSTRUCTION;
          if (json())
            process.stdout.write(
              JSON.stringify({
                schemaVersion: 1,
                status: 'confirmation_required',
                data: { ...data, agentInstruction },
                warnings: [],
              }) + '\n',
            );
          else process.stdout.write(summary + renderSync(result) + '\n');
          process.exitCode = CONFIRMATION_EXIT_CODE;
          return;
        }
        const warnings = syncWarnings(result);
        emit(data, json(), summary + renderSync(result), warnings);
        if (warnings.length) process.exitCode = 3;
      }),
    );
  }
}

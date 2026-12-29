import type { Command } from 'commander';
import { id } from '../../core/errors.js';
import { ensureStudioStructure } from '../../studio/ensure.js';
import { emit } from '../output.js';

export function registerStudioEnsure(studio: Command, signal: AbortSignal, json: () => boolean) {
  studio.command('ensure')
    .description('检查并补齐 Studio 项目基础结构，保留已有对象')
    .requiredOption('--place <id>', 'Open Edit Place ID', id)
    .option('--dry-run', '仅检查，不创建')
    .action(async ({ place, dryRun = false }: { place: string; dryRun?: boolean }) => {
      const result = await ensureStudioStructure(place, dryRun, signal);
      const warnings = result.items.flatMap(row => row.warning
        ? [{ code: 'STUDIO_STRUCTURE_WARNING', resource: row.path, message: row.warning }] : []);
      const changes = result.items.filter(row => row.status !== 'existing');
      const label = dryRun ? '缺失' : '新增';
      const lines = changes.map(row => `[${label}] ${row.path}`);
      lines.push(`Place ${place}  ${label} ${changes.length} 项，已有 ${result.items.length - changes.length} 项，警告 ${warnings.length} 项。`);
      emit(result, json(), lines.join('\n'), warnings);
    });
}

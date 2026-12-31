import type { Command } from 'commander';
import { AppError, id } from '../../core/errors.js';
import { ensureVendor, listVendor } from '../../vendor/ensure.js';
import { emit, clean } from '../output.js';

export function registerVendor(program: Command, signal: AbortSignal, json: () => boolean, home: () => string) {
  const vendor = program.command('vendor').description('查看和维护内置 Studio 模块');
  vendor
    .command('list')
    .description('列出内置模块，指定 Place 检查安装状态')
    .option('--place <id>', 'Edit Place', id)
    .action(async ({ place }) => {
      const result = await listVendor(place, signal);
      emit(
        result,
        json(),
        result.modules
          .map((m) =>
            'status' in m
              ? [clean(m.name), m.installed ?? '-', m.latest ?? '-', m.status].join('\t')
              : [m.name, m.version, m.default ? '默认' : '可选', m.description].join('\t'),
          )
          .join('\n') || '无模块',
      );
    });
  vendor
    .command('ensure [name]')
    .description('安装、更新或修复指定模块')
    .allowExcessArguments(false)
    .requiredOption('--place <id>', 'Edit Place', id)
    .option('--all', '维护已托管模块')
    .option('--dry-run', '只读预览')
    .action(async (name, { place, all, dryRun = false }) => {
      if (Boolean(name) === Boolean(all) || name === '--all')
        throw new AppError('ARGUMENT_ERROR', '指定模块名或 --all，二选一。');
      const result = await ensureVendor(place, all ? '--all' : name, { signal, home: home(), dryRun });
      emit(
        { place, dryRun, ...result },
        json(),
        result.modules.map((m) => m.name + ' ' + m.status).join('\n') || '无托管模块',
        result.blocked ? [{ code: 'VENDOR_CONFLICT', message: '存在冲突或更高版本，未写入。' }] : [],
      );
    });
}

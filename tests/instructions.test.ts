import { resolve } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

test('instructions provides the same offline guidance in Markdown and JSON', () => {
  const run = (...args: string[]) => execFileSync(process.execPath, ['dist/cli/main.js', ...args], { encoding: 'utf8' });
  const plain = run('instructions').trim();
  assert.match(plain, /^# Roblox 开发指引/);
  assert.doesNotMatch(plain, /rbx auth cookie set|rbx auth refresh/);
  for (const rule of [
    '--help', '以 Place ID 确认目标实例', 'rbx studio open --place <id>',
    '每次任务先读取并遵循 game.ServerStorage["项目文档"]["项目指南"]',
    '项目结构缺失时执行 `rbx studio ensure --place <PlaceId>` 补齐', '其他文档按需读取',
    '不写入本地 AGENTS.md',
    'game.ReplicatedStorage.Vendor', 'game.ServerStorage["项目文档"]["第三方模块"]',
    '查阅已有模块的文档目录', '已有模块能满足需求时必须使用',
    '按需阅读相关章节', '文档不足才查源码',
    '凡涉及游戏 UI（含查看现状），先读取并遵循 `rbx game-ui`',
    'rbx game-devproduct', 'rbx game-localization', 'https://github.com/Chrrxs/robloxstudio-mcp',
  ]) {
    assert.ok(plain.includes(rule));
  }
  assert.equal(JSON.parse(run('--json', 'instructions')).data.agentInstruction, plain);
  assert.throws(() => run('instructions', 'extra'));
});

test('game-ui provides standalone UI guidance independently of the working directory', () => {
  const run = (...args: string[]) => execFileSync(process.execPath,
    [resolve('dist/cli/main.js'), ...args, 'game-ui'], { cwd: 'tests', encoding: 'utf8' }).trim();
  const plain = run();
  assert.deepEqual(JSON.parse(run('--json')).data, { agentInstruction: plain });
  assert.doesNotMatch(plain, /参考图|StudioUIPreview|rbx studio screenshot|CoreGui/);
  for (const rule of [
    '手机端优先', '文案极简、零冗余', 'Studio 原生 UI 组件', '主代理使用 HTML 设计',
    'CSS、SVG 和 JavaScript', '以游戏内最新实现为准', '默认还原 1 份可交互 HTML', '不用截图代替',
    '用户要求新设计或改版方案时，默认提供 5 套有实质差异', '切换对比', '选定后只迭代所选方案',
    '用户定稿后，主代理派子代理', '接入真实游戏逻辑', '复用已有框架', '纯 Luau 代码在运行时构建 UI',
    '不在编辑态预置 UI 实例', '对照 HTML 定稿验收游戏内实际效果',
  ]) {
    assert.ok(plain.includes(rule), rule);
  }
});

test('game-devproduct points to project modules and the CLI without hardcoded IDs',()=>{
  const result = execFileSync(process.execPath,['dist/cli/main.js','--json','game-devproduct'],{encoding:'utf8'});
  const {data}=JSON.parse(result);
  assert.deepEqual(Object.keys(data),['agentInstruction']);
  for (const rule of ['rbx vendor ensure Monetization','禁止硬编码 ProductId','商品 Key','rbx devproduct','PurchaseId'])
    assert.ok(data.agentInstruction.includes(rule));
});

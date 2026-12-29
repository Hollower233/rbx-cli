import type { Command } from 'commander';
import { emit } from '../output.js';

const agentInstruction = `# Roblox 开发指引

## 基本原则

- 优先使用 \`rbx\` CLI，通过 \`--help\` 了解用法。
- 使用 \`robloxstudio-mcp\` 操作 Studio，以 Place ID 确认目标实例，未打开时使用 \`rbx studio open --place <id>\`。
- 项目上下文维护在 game.ServerStorage["项目文档"]，不写入本地 AGENTS.md。

## 项目开发

- 项目结构缺失时执行 \`rbx studio ensure --place <PlaceId>\` 补齐。
- 每次任务先读取并遵循 game.ServerStorage["项目文档"]["项目指南"]（ModuleScript）的 Source。其他文档按需读取。
- 第三方模块统一放在 game.ReplicatedStorage.Vendor，同名文档（ModuleScript）放在 game.ServerStorage["项目文档"]["第三方模块"]。
- 读取项目指南后，查阅已有模块的文档目录。已有模块能满足需求时必须使用，按需阅读相关章节，文档不足才查源码。
- 完成项目改动后，使用 \`rbx changelog add\` 登记改动。

## 专项指引

- 涉及游戏 UI 设计、生成或修改时，读取并遵循 \`rbx game-ui\`。
- 涉及游戏内本地化或玩家可见文案时，读取并遵循 \`rbx game-localization\`。
- 涉及开发者产品时，读取并遵循 \`rbx game-devproduct\`。
- 涉及工具箱或素材操作时，使用 \`rbx asset --help\`。
- 安装或更新 \`robloxstudio-mcp\` 时，遵循 https://github.com/Chrrxs/robloxstudio-mcp 的说明。
- 发现 rbx 问题或改进机会时，主动调用 \`rbx feedback "<描述>"\`。`;

const gameUI = `# 游戏 UI

- 遵循项目 UI 开发规范，使用已有 UI 框架与组件构建界面，不在 game.StarterGui 创建 UI 实例。
- 手机端优先，保证多设备适配。
- 让布局、图标与状态自明；文案保持极简、零冗余，仅呈现视觉无法替代的关键信息。
- 使用 game.ServerStorage.StudioUIPreview 实现编辑态预览，复用正式 UI，确保无需试玩即可预览各界面及其关键状态，随 UI 改动同步维护。
- 使用 \`rbx studio screenshot\` 截图验收预览效果，MCP 截图可能无法捕获 CoreGui 中的预览。`;

export function registerInstructions(program: Command): void {
  const products = `# 开发者产品

- 必须使用项目已有的开发者产品模块，按项目文档及模块说明进行开发。
- 同一 Place 可能发布到多个 Universe，项目代码及配置中禁止硬编码 ProductId，统一使用商品 Key。
- 开发者产品的查询、创建、修改、移除和同步必须通过 \`rbx devproduct\` 完成，不直接修改配置表。
- 使用 \`rbx devproduct --help\` 了解具体用法。`;
  program.command('game-devproduct').description('Print offline developer product guidance')
    .allowExcessArguments(false)
    .action(() => emit({ agentInstruction: products }, Boolean(program.opts().json), products));

  program.command('game-ui').description('Print offline Roblox UI development and preview guidance')
    .allowExcessArguments(false)
    .action(() => emit({ agentInstruction: gameUI }, Boolean(program.opts().json), gameUI));

  program.command('instructions').description('Print offline Roblox development instructions for agents')
    .allowExcessArguments(false)
    .action(() => emit({ agentInstruction }, Boolean(program.opts().json), agentInstruction));
}

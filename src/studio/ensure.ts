import { syncVendor } from '../vendor/ensure.js';
import { vendorRegistry } from '../vendor/registry.js';
import { AppError, id } from '../core/errors.js';
import { withCommunityEdit, type ExecuteEdit } from './community-mcp.js';

const rules = [
  ['ServerStorage', '项目文档', 'Folder'],
  ['ServerStorage.项目文档', '项目指南', 'ModuleScript'],
  ['ServerStorage.项目文档', '第三方模块', 'Folder'],
  ['ServerStorage.项目文档', '改动记录', 'Folder'],
  ['ReplicatedStorage', 'Vendor', 'Folder'],
  ['ReplicatedStorage', 'DevProducts', 'ModuleScript'],
  ['LocalizationService', 'GameTranslations', 'LocalizationTable'],
] as const;

const script = `
local editor = game:GetService("ScriptEditorService")
local http = game:GetService("HttpService")
local rules = http:JSONDecode([=[${JSON.stringify(rules)}]=])
local roots = {ServerStorage=game.ServerStorage, ReplicatedStorage=game.ReplicatedStorage, LocalizationService=game.LocalizationService}
local sources = {
    DevProducts = "return {}",
    ["项目指南"] = "return [==[\\n# 项目指南\\n]==]",
}
local function lookup(parent, name, class, path)
    if not parent then return nil end
    local found
    for _, child in parent:GetChildren() do
        if child.Name == name then
            assert(not found, path .. " 存在同名对象")
            assert(child.ClassName == class, path .. " 需要 " .. class .. "，实际为 " .. child.ClassName)
            found = child
        end
    end
    return found
end
-- Preflight all paths before parenting any new instances.
local rows = {}
for i, rule in rules do
    local parent, name, class = unpack(rule)
    local path = parent .. "." .. name
    local obj = lookup(roots[parent], name, class, path)
    roots[path] = obj
    local row = {path=path, status=obj and "existing" or "missing"}
    if obj and name == "DevProducts" and not editor:GetEditorSource(obj):find("%S") then
        row.warning = "DevProducts 源码为空"
    elseif obj and class == "LocalizationTable" and obj.SourceLocaleId:lower() ~= "en-us" then
        row.warning = "SourceLocaleId = " .. obj.SourceLocaleId .. "，预期 en-us"
    end
    rows[i] = row
end
if not dryRun then
    for i, rule in rules do
        local parent, name, class = unpack(rule)
        local row = rows[i]
        local obj = lookup(roots[parent], name, class, row.path)
        assert(obj == roots[row.path], row.path .. " 已变化")
        if not obj then
            obj = Instance.new(class)
            obj.Name = name
            if sources[name] then obj.Source = sources[name] end
            if class == "LocalizationTable" then obj.SourceLocaleId = "en-us" end
            obj.Parent = roots[parent]
            roots[row.path] = obj
            row.status = "created"
        end
    end
    for i, rule in rules do
        local parent, name, class = unpack(rule)
        local row = rows[i]
        local obj = lookup(roots[parent], name, class, row.path)
        assert(obj and obj == roots[row.path], row.path .. " 回读失败")
        if row.status == "created" then
            if sources[name] then assert(editor:GetEditorSource(obj) == sources[name], row.path .. " 源码回读失败") end
            if class == "LocalizationTable" then assert(obj.SourceLocaleId:lower() == "en-us", "源语言回读失败") end
        end
    end
end
return http:JSONEncode(rows)
`;

interface Row {
  path: string;
  status: 'existing' | 'missing' | 'created';
  warning?: string;
}

export async function ensureStructure(execute: ExecuteEdit, dryRun: boolean) {
  const rows = await execute(`local dryRun = ${dryRun}\n${script}`);
  if (
    !Array.isArray(rows) ||
    rows.length !== rules.length ||
    !rules.every(([parent, name], i) => {
      const row = rows[i];
      return (
        row?.path === parent + '.' + name &&
        (row.status === 'existing' || row.status === (dryRun ? 'missing' : 'created')) &&
        (row.warning === undefined || typeof row.warning === 'string')
      );
    })
  )
    throw new AppError('INVALID_RESPONSE', 'Studio 结构回执异常，请检查项目后再操作。');
  return rows as Row[];
}

export async function ensureStudioStructure(
  placeId: string,
  dryRun = false,
  signal = new AbortController().signal,
  home?: string,
) {
  return withCommunityEdit(id(placeId), signal, async (execute) => {
    const items = await ensureStructure(execute, true);
    const names = vendorRegistry.filter((p) => p.default).map((p) => p.name);
    const preview = await syncVendor(execute, placeId, names, { dryRun: true });
    if (dryRun || preview.blocked) return { placeId, dryRun, items, ...preview };
    const created = await ensureStructure(execute, false);
    const result = await syncVendor(execute, placeId, names, { home });
    return { placeId, dryRun, items: created, ...result };
  }, { allowPlay: true });
}

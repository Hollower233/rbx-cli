import { AppError, id } from '../core/errors.js';
import type { ExecuteEdit } from './community-mcp.js';

export const reserved = new Set(
  'and break do else elseif end false for function if in local nil not or repeat return then true until while continue type export'.split(
    ' ',
  ),
);
function quote(s: string) {
  return '"' + s.replace(/["\\\x00-\x1f]/g, (c) => '\\' + c.charCodeAt(0).toString().padStart(3, '0')) + '"';
}
export function tableSource(data: unknown, order: string[] = []) {
  const seen = new Set();
  const rank = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length);
  function render(v: unknown, pad: string): string {
    if (typeof v === 'string' && Buffer.from(v).toString() === v) return quote(v);
    if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) return String(v);
    if (!v || typeof v !== 'object' || seen.has(v) || pad.length > 240)
      throw new AppError('ARGUMENT_ERROR', 'Expected finite, unshared plain data');
    seen.add(v);
    const array = Array.isArray(v);
    const keys = Object.keys(v);
    if (keys.some((k) => Buffer.from(k).toString() !== k) || Reflect.ownKeys(v).length !== keys.length + (array ? 1 : 0))
      throw new AppError('ARGUMENT_ERROR', 'Unsupported dictionary key');
    if (
      array
        ? keys.length !== v.length || keys.some((k, i) => k !== String(i))
        : ![null, Object.prototype].includes(Object.getPrototypeOf(v))
    )
      throw new AppError('ARGUMENT_ERROR', 'Expected a dense array or dictionary');
    if (!keys.length) return '{}';
    if (!array) keys.sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
    const next = pad + '    ';
    return (
      '{\n' +
      keys
        .map((k) => {
          const field = /^[A-Za-z_]\w*$/.test(k) && !reserved.has(k) ? k : '[' + quote(k) + ']';
          return next + (array ? '' : field + ' = ') + render((v as Record<string, unknown>)[k], next) + ',\n';
        })
        .join('') +
      pad +
      '}'
    );
  }
  if (!data || typeof data !== 'object') throw new AppError('ARGUMENT_ERROR', 'Expected table');
  return 'return ' + render(data, '') + '\n';
}

// Only trusted project data modules. Requiring a fresh, unparented copy bypasses Studio's cache.
export const tableRuntime = String.raw`
local function readData(module, source)
    local copy = assert(module:Clone(), "Cannot clone module")
    local ok, data = pcall(function()
        copy.Source = source
        return require(copy)
    end)
    copy:Destroy()
    assert(ok, tostring(data))
    local seen = {}
    local function check(t)
        assert(type(t)=="table" and not seen[t] and not getmetatable(t), "Expected plain, unshared table")
        seen[t] = true
        local n, strings, largest = 0,0,0
        for k,v in t do
            if type(k)=="number" then
                assert(k>0 and k%1==0, "Invalid array index")
                largest=math.max(largest,k)
                n+=1
            else
                assert(type(k)=="string","Invalid dictionary key")
                strings+=1
            end
            if type(v)=="table" then check(v)
            else assert(type(v)=="string" or type(v)=="boolean" or type(v)=="number" and math.abs(v)<math.huge,"Invalid value") end
        end
        assert(n==largest and n*strings==0,"Sparse or mixed table")
    end
    check(data)
    return data
end
local function same(a,b)
    if type(a)~="table" then return a==b end
    if type(b)~="table" then return false end
    for k,v in a do if not same(v,b[k]) then return false end end
    for k in b do if a[k]==nil then return false end end
    return true
end
local function commitData(editor,module,expected,source,data)
    assert(#source<200000,"Module too large")
    local conflict=false
    editor:UpdateSourceAsync(module,function(raw)
        if raw~=expected then conflict=true return nil end
        return source
    end)
    assert(not conflict,"Editor source changed. Re-read before retrying.")
    local latest=editor:GetEditorSource(module)
    assert(latest==source and same(data,readData(module,latest)),"Readback failed. Inspect Studio before retrying.")
end
`;

export interface TableSnapshot {
  path: string[];
  universeId: string;
  source: string | null;
  data: unknown;
}
function locate(path: string[]) {
  if (path.length < 2 || !['ReplicatedStorage', 'ServerStorage'].includes(path[0]!))
    throw new AppError('ARGUMENT_ERROR', 'Invalid table path');
  return (
    tableRuntime +
    `
local editor=game:GetService("ScriptEditorService")
local path=game:GetService("HttpService"):JSONDecode(${quote(JSON.stringify(path))})
local parent=game:GetService(path[1])
local module
for i=2,#path do
    module=nil
    for _,v in parent:GetChildren() do
        if v.Name==path[i] then assert(not module,"Ambiguous path") module=v end
    end
    if i<#path then parent=assert(module,"Missing parent") end
end
assert(not module or module:IsA("ModuleScript"),"Expected ModuleScript")
local raw=module and editor:GetEditorSource(module)
`
  );
}
export async function readStudioTable(execute: ExecuteEdit, path: string[]): Promise<TableSnapshot> {
  const r = (await execute(
    locate(path) +
      `
return {universeId=tostring(game.GameId), source=raw, missing=not module, data=module and readData(module,raw) or {}}
`,
  )) as TableSnapshot & { missing: boolean };
  if (
    !r ||
    typeof r.missing !== 'boolean' ||
    !r.data ||
    typeof r.data !== 'object' ||
    (!r.missing && typeof r.source !== 'string')
  )
    throw new AppError('INVALID_RESPONSE', 'Invalid Studio table response');
  return { path, universeId: id(r.universeId), source: r.missing ? null : r.source, data: r.data };
}
export async function writeStudioTable(execute: ExecuteEdit, snapshot: TableSnapshot, data: unknown, order?: string[]) {
  const source = tableSource(data, order);
  const result = (await execute(
    locate(snapshot.path) +
      `
assert(tostring(game.GameId)==${quote(snapshot.universeId)},"Universe changed")
assert(raw==${snapshot.source === null ? 'nil' : quote(snapshot.source)},"Editor source changed")
if module then
    local expected=game:GetService("HttpService"):JSONDecode(${quote(JSON.stringify(snapshot.data))})
    assert(same(expected,readData(module,raw)),"Module data changed")
end
local source=${quote(source)}
local data=game:GetService("HttpService"):JSONDecode(${quote(JSON.stringify(data))})
if module then
    commitData(editor,module,raw,source,data)
else
    assert(#source<200000,"Module too large")
    module=Instance.new("ModuleScript")
    module.Name=path[#path]
    module.Source=source
    assert(not parent:FindFirstChild(module.Name),"Module appeared")
    module.Parent=parent
    assert(same(data,readData(module,editor:GetEditorSource(module))),"Create readback failed")
end
return {verified=true}
`,
  )) as { verified?: boolean };
  if (!result?.verified) throw new AppError('INVALID_RESPONSE', 'Studio write unconfirmed. Check before retrying.');
}

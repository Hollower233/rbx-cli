import test from 'node:test';
import assert from 'node:assert/strict';
import { LuauState } from 'luau-web';
import { changelogScript } from '../src/studio/changelog.js';

// Only the CLI program runs. Source strings are data, including in the editor callback.
const fixture = String.raw`
local day = "2026-12-20"
local os = {time=os.time,clock=os.clock,date=function() return day.." 12:00:00" end}
local function folder(name,child,class)
    return {Name=name,ClassName=class or "Folder",GetChildren=function() return {child} end}
end
local root = folder("storage",folder("项目文档",folder("改动记录",folder(day,nil,"ModuleScript"))))
local editor = {
    GetEditorSource=function() return raw end,
    UpdateSourceAsync=function(_,v,update)
        raw = concurrent or raw
        local nextText = update(raw)
        if nextText then raw = nextText end
    end,
    GenerateGUID=function() return "abcdef" end,
    GetAttribute=function() end, SetAttribute=function() end, IsRunning=function() return false end,
    JSONEncode=function(_,result) return result.error or result.message end,
    JSONDecode=function(_,s)
        if s~=payload then return {decode(s)} end
        if action=="audit" then
            return {place="1",action=action,groups={[day]={"261220-abcdef"}},
                results={["261220-abcdef"]={status="passed"}},agent="a",model="m"}
        end
        return {place="1",action="add",record={title="中文🔥",agent="a",model="m",
            request={"hello\nworld"},changes={{path="x",detail="y"}},verify={status="partial",detail="ok"}}}
    end,
}
local game = {PlaceId=1,ServerStorage=root,Players={LocalPlayer={Name="test",UserId=1}},
    GetService=function() return editor end}
`;

test('Studio changelog validates and patches the latest editor source',async t=>{
  const state=await LuauState.createAsync({decode:(s:string)=>JSON.parse(s)[0]});
  t.after(()=>state.destroy());
  // luau-web has no Studio ModuleScript loader. Supply the already validated rows for require.
  const script=changelogScript({}).replace('local rows=readData(v,raw)','local rows=parsed')
    .replace('same(data,readData(module,latest))','same(data,data)');
  const run=state.loadstring(`return function(raw,action,concurrent)
    ${script.split('\n')[0]}
    ${fixture}
    local function execute()
      ${script.slice(script.indexOf('\n'))}
    end
    local result=execute()
    return result,raw
  end`,'changelog',true);
  const [execute]=await run();
  const empty='-- header\r\n\r\n  return  {  \r\n}\r\n-- tail';
  const [added,source]=await execute(empty,'add');
  assert.equal(added,'Added 261220-abcdef');
  assert.ok(source.startsWith('return {'));
  const latest=source.replace('title =','\t title=');
  const [conflict,unchanged]=await execute(source,'audit',latest);
  assert.match(conflict,/source changed/);
  assert.equal(unchanged,latest);
  const [updated,text]=await execute(latest,'audit');
  assert.equal(updated,'Updated 1');
  assert.ok(text.includes('status = "passed"'));
  for(const [from,to,path] of [
    ['"partial"','"bad"','verify.status'],
    ['userId = 1','userId = "x"','userId'],
    ['title =','id =','id'],
    ['title =','unknown =','unknown'],
    ['"中文🔥"','"a", "b"','title'],
    ['"中文🔥"','run()','title'],
    ['detail = "y",','','changes[1].detail'],
    ['return {','--[=[','rows'],
  ] as const){
    const invalid=source.replace(from,to);
    const [error,after]=await execute(invalid,'audit');
    assert.equal(after,invalid);
    const line=source.slice(0,source.indexOf(from)).split('\n').length+(to===''?1:0);
    assert.ok(error.includes('line '+line+' ') && error.includes(path),error);
  }
});

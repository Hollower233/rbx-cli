// Only the JSON payload varies. No record or user-supplied string is executed.
export function changelogScript(payload: object) {
  return 'local payload = ' + JSON.stringify(JSON.stringify(payload)) + '\n' + studio;
}
const studio = String.raw`
local http = game:GetService("HttpService")
local editor = game:GetService("ScriptEditorService")
local q = http:JSONDecode(payload)
local function encode(value) return http:JSONEncode(value) end
local function child(parent,name,class,create)
    if not parent then return end
    local result
    for _,v in parent:GetChildren() do
        if v.Name == name then
            if result or v.ClassName ~= class then
                local reason = result and "存在多个同名对象" or ("实际类型为 "..v.ClassName)
                error("改动记录操作失败。"..v:GetFullName().." "..reason.."，此处需要唯一的 "..class.."。"
                    .."请 Agent 停止本次操作，向用户报告冲突路径和原因，请用户在 Studio 中处理后再重试。"
                    .."不要自行改名、删除或迁移对象，也不要绕过 CLI 手写改动记录。", 0)
            end
            result = v
        end
    end
    if not result and create then
        result = Instance.new(class)
        result.Name = name
        if class == "ModuleScript" then result.Source = "return {\n}\n" end
        result.Parent = parent
    end
    return result
end

-- A closed grammar: canonical indented tables, quoted strings and integer IDs.
local order = {"id","time","user","userId","agent","model","title","request","changes","path","target","detail","decision","verify","notes","audit","status","summary"}
local function render(value,indent)
    if type(value) == "string" then
        return '"'..value:gsub("\\","\\\\"):gsub('"','\\"'):gsub("\r","\\r"):gsub("\n","\\n"):gsub("\t","\\t")..'"'
    end
    if type(value) == "number" then return string.format("%.0f",value) end
    local deeper = indent.."    "
    local lines = {"{"}
    for _,key in order do
        if value[key] ~= nil then table.insert(lines,deeper..key.." = "..render(value[key],deeper)..",") end
    end
    for _,item in ipairs(value) do table.insert(lines,deeper..render(item,deeper)..",") end
    table.insert(lines,indent.."}")
    return table.concat(lines,"\n")
end
-- Each table has a fixed shape. A trailing ? marks optional fields.
local shapes = {
    rows = { [1]="record" },
    record = {id="string",time="string",user="string",userId="number",agent="string",model="string",
        title="string",request="request",changes="changes",decision="string?",notes="string?",verify="verify",audit="audit"},
    request = {[1]="string"},
    changes = {[1]="change"},
    change = {path="string",target="string?",detail="string"},
    verify = {status="string",detail="string"},
    audit = {status="string",summary="string?",user="string?",userId="number?",time="string?",agent="string?",model="string?"},
}
local statuses = {
    verify = {passed=true,partial=true,untested=true,failed=true},
    audit = {passed=true,pending=true,failed=true},
}
local function parse(raw,day)
    local rows,index,stack = {},{},{}
    local doc = {lines={},audits={},newline=raw:match("\r?\n") or "\n"}
    local function fail(n,path,why)
        error("Invalid changelog "..day.." line "..n.." "..path..": "..why.."; refusing to overwrite",0)
    end
    -- Keep original line endings and trivia. Only replace validated data lines.
    for original in raw:gmatch("[^\n]*\n?") do
        if original == "" then break end
        table.insert(doc.lines,original)
        local n = #doc.lines
        local line = original:match("^%s*(.-)%s*$")
        local frame = stack[#stack]
        if line == "" or line:sub(1,2) == "--" then
            if line:match("^%-%-%[=*%[") then fail(n,frame and frame.path or "rows","block comments unsupported") end
        elseif not frame then
            if doc.root or not line:match("^return%s*{$") then fail(n,"rows","expected a single return {") end
            doc.root = n
            table.insert(stack,{kind="rows",path="rows",value=rows,start=n})
        elseif line:sub(1,1) == "}" then
            if line ~= (frame.kind=="rows" and "}" or "},") then fail(n,frame.path,"invalid closing brace or comma") end
            for key,kind in shapes[frame.kind] do
                if frame.kind~="rows" and kind:sub(-1)~="?" and frame.value[key]==nil then
                    fail(n,frame.path..(key==1 and "[1]" or "."..key),"missing required field")
                end
            end
            if frame.kind=="audit" then
                doc.audits[frame.value] = frame
            end
            table.remove(stack)
        else
            local key,token = line:match("^([%a_][%w_]*)%s*=%s*(.*)$")
            token = token or line
            local path = frame.path..(key and "."..key or "["..(#frame.value+1).."]")
            local kind = shapes[frame.kind][key or 1]
            if not kind then fail(n,path,"unexpected field or malformed assignment") end
            kind = kind:gsub("%?$","")
            key = key or #frame.value+1
            if frame.value[key]~=nil then fail(n,path,"duplicate field") end
            local value
            if shapes[kind] then
                if token~="{" then fail(n,path,"expected opening brace") end
                value = {}
                table.insert(stack,{kind=kind,path=path,value=value,start=n,fields={}})
            else
                local literal = token:match("^(.-)%s*,$")
                if not literal then fail(n,path,"expected trailing comma") end
                if kind=="string" then
                    local ok,decoded = pcall(function() return http:JSONDecode("["..literal.."]")[1] end)
                    if ok then value = decoded end
                elseif literal:match("^%d+$") then
                    value = tonumber(literal)
                end
                -- Round trip each literal, never trust a partial JSON decode or an expression.
                if type(value)~=kind or render(value,"")~=literal then fail(n,path,"expected canonical "..kind.." literal") end
                if frame.kind=="record" and key=="id" then
                    if not value:match("^%d%d%d%d%d%d%-%x%x%x%x%x%x$") or value:sub(1,6)~=day:gsub("-",""):sub(3) then
                        fail(n,path,"invalid ID for date")
                    end
                    if index[value] then fail(n,path,"duplicate record ID") end
                    index[value] = frame.value
                elseif key=="status" and not statuses[frame.kind][value] then
                    fail(n,path,"unknown status")
                end
                if frame.kind=="audit" then table.insert(frame.fields,n) end
            end
            frame.value[key] = value
        end
    end
    if not doc.root then fail(1,"rows","missing return table") end
    if #stack>0 then fail(#doc.lines,stack[#stack].path,"unclosed table") end
    return rows,index,doc
end

local function insertAfter(doc,n,text)
    doc.lines[n] ..= text:gsub("\n",doc.newline)..doc.newline
end

local function replaceAudit(doc,previous,value)
    local frame = doc.audits[previous]
    local indent = doc.lines[frame.start]:match("^%s*")
    local fields = {}
    for _,key in order do
        if value[key]~=nil then table.insert(fields,indent.."    "..key.." = "..render(value[key],indent)..",") end
    end
    for _,n in frame.fields do doc.lines[n] = "" end
    insertAfter(doc,frame.start,table.concat(fields,"\n"))
end

local function identity()
    local player = game.Players.LocalPlayer
    if player and player.UserId>0 then return player.Name,player.UserId end
    local uid = game:GetService("StudioService"):GetUserId()
    assert(uid>0,"No signed-in Studio user")
    return game.Players:GetNameFromUserIdAsync(uid),uid
end
local function contains(text,query)
    return string.find(string.lower(text),string.lower(query),1,true) ~= nil
end
local function matches(day,r)
    local at = day.." "..r.time
    if q.start and at<q.start or q.stop and at>q.stop then return false end
    if q.audit and r.audit.status~=q.audit or q.unaudited and r.audit.status=="passed" then return false end
    if q.verify and r.verify.status~=q.verify then return false end
    for _,k in {"user","agent","model"} do
        if q[k] and string.lower(q[k])~=string.lower(r[k]) then return false end
    end
    if q.search and not contains(render(r,""),q.search) then return false end
    if q.path then
        for _,c in r.changes do if contains(c.path,q.path) then return true end end
        return false
    end
    return true
end

-- Studio may yield between UpdateSourceAsync and publication of a new Source.
-- Serialize CLI writers in this Edit session without persisting a lock in the place.
local lockName = "RbxChangelogWriteLease"
local lockHost = game:GetService("ScriptEditorService")
local lease
local function acquire()
    local wall = os.clock()
    while true do
        local current = lockHost:GetAttribute(lockName)
        if not current or tonumber(current:match("^%d+")) < os.time() then
            lease = tostring(os.time()+60)..":"..http:GenerateGUID(false)
            lockHost:SetAttribute(lockName,lease)
            break
        end
        assert(os.clock()-wall<35,"Changelog busy")
        task.wait(0.05)
    end
end
local function run()
    assert(tostring(game.PlaceId)==q.place and not game:GetService("RunService"):IsRunning(),"Wrong Studio target")
    local add = q.action=="add"
    local audit = q.action=="audit"
    local user,uid
    if add or audit then user,uid = identity() acquire() end
    local now = os.date("!%Y-%m-%d %H:%M:%S",os.time()+28800)
    local today = now:sub(1,10)
    local folder = child(child(game.ServerStorage,"项目文档","Folder",add),"改动记录","Folder",add)
    local days,modules = {},{}
    if add then
        table.insert(days,today)
    elseif q.groups then
        for day in q.groups do table.insert(days,day) end
    elseif folder then
        local all = q.start or q.stop or q.search or q.path
        for _,v in folder:GetChildren() do
            local day = v.Name
            if day:match("^%d%d%d%d%-%d%d%-%d%d$") and (all or day==today)
                and (not q.start or day>=q.start:sub(1,10)) and (not q.stop or day<=q.stop:sub(1,10)) then
                table.insert(days,day)
            end
        end
    end
    table.sort(days,function(a,b) return a>b end)
    local out = {}
    -- Validate every requested ID before any audit write.
    for _,day in days do
        local v = assert(child(folder,day,"ModuleScript",add),"Missing date "..day)
        modules[day] = v
        local rows,index = parse(editor:GetEditorSource(v),day)
        if q.groups then
            for _,key in q.groups[day] do assert(index[key],"Unknown record "..key) end
        end
        if not add and not audit then
            for _,r in ipairs(rows) do
                if (not q.groups or table.find(q.groups[day],r.id)) and matches(day,r) then
                    local item = q.full and r or {id=r.id,time=r.time,user=r.user,title=r.title,audit={status=r.audit.status}}
                    item.date = day
                    table.insert(out,item)
                end
            end
        end
    end
    if not add and not audit then return {rows=out} end

    local added
    local count = 0
    for _,day in days do
        local v = modules[day]
        local prefix = day:gsub("-",""):sub(3).."-"
        local function newId() return prefix..http:GenerateGUID(false):sub(1,6):lower() end
        local key = q.retryKey and prefix..q.retryKey or newId()
        local problem
        editor:UpdateSourceAsync(v,function(raw)
            local ok,result = pcall(function()
                local _,index,doc = parse(raw,day)
                if add then
                    local r = q.record
                    r.user,r.userId,r.time,r.audit = user,uid,now:sub(12),{status="pending"}
                    if q.retryKey and index[key] then
                        local previous = index[key]
                        r.id,r.time,r.audit = key,previous.time,previous.audit
                        assert(render(previous,"")==render(r,""),"Operation ID collision or changed input")
                        added = key
                        return raw
                    end
                    while index[key] do key = newId() end
                    r.id = key
                    added = key
                    insertAfter(doc,doc.root,"    "..render(r,"    ")..",")
                else
                    for _,id in q.groups[day] do
                        local r = assert(index[id],"Missing "..id)
                        local a = q.results[id]
                        if a.status ~= "pending" then
                            a.user,a.userId,a.time,a.agent,a.model = user,uid,now,q.agent,q.model
                        end
                        replaceAudit(doc,r.audit,a)
                    end
                end
                local text = table.concat(doc.lines)
                assert(#text<200000,"Date script too large")
                parse(text,day)
                return text
            end)
            if ok then return result end
            problem = tostring(result)
            return nil
        end)
        assert(not problem,problem)
        local _,index = parse(editor:GetEditorSource(v),day)
        if add then
            assert(index[added] and render(index[added],"")==render(q.record,""),"Add readback failed; check list")
        else
            for _,id in q.groups[day] do
                assert(render(index[id].audit,"")==render(q.results[id],""),"Audit readback failed: "..id)
                count+=1
            end
        end
    end
    if add then return {id=added,message="Added "..added} end
    return {updated=count,message="Updated "..count}
end
local ok,result = pcall(run)
if lease and lockHost:GetAttribute(lockName)==lease then lockHost:SetAttribute(lockName,nil) end
if not ok then return encode({error=tostring(result)}) end
return encode(result)
`;

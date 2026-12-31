// Indexed rows make the compare-before-write snapshot deterministic.
export const inspect = `
local http = game:GetService("HttpService")
local editor = game:GetService("ScriptEditorService")
local rs, ss = game.ReplicatedStorage, game.ServerStorage
local function unique(parent, key, class)
    if not parent then return nil end
    local found
    for _, child in parent:GetChildren() do
        if child.Name == key then
            assert(not found and (not class or child.ClassName == class), "Vendor conflict: " .. key)
            found = child
        end
    end
    return found
end
local function parents()
    return {Module=unique(rs,"Vendor","Folder"), Documentation=unique(unique(ss,"项目文档","Folder"),"第三方模块","Folder")}
end
local function snapshot()
    local rows = {}
    local function visit(obj, path)
        if not obj then return end
        local attrs = obj:GetAttributes()
        local version = attrs.VendorCliVersion or ""
        local hash = attrs.VendorCliHash or ""
        attrs.VendorCliVersion, attrs.VendorCliHash = nil,nil
        local extra = next(attrs) ~= nil or #obj:GetTags() > 0
        local source = obj:IsA("ModuleScript") and editor:GetEditorSource(obj) or ""
        table.insert(rows,{path,obj.ClassName,source,version,hash,extra})
        if obj:IsA("ModuleScript") or obj:IsA("Folder") then
            for _,child in obj:GetChildren() do
                assert(not child.Name:find("/",1,true), "Unsupported vendor name")
                visit(child,path.."/"..child.Name)
            end
        end
    end
    for key,parent in parents() do visit(unique(parent,name),key) end
    table.sort(rows,function(a,b) return a[1]<b[1] end)
    local config = unique(rs,"DevProducts","ModuleScript")
    return http:JSONEncode({rows, config ~= nil})
end
`;

export const apply = `
local plan = http:JSONDecode(payload)
local staged = {}
for _,entry in plan.entries do
    local path,class,source,hash = unpack(entry)
    local parent,key = path:match("^(.*)/([^/]+)$")
    local obj = Instance.new(class)
    obj.Name = key or name
    if class == "ModuleScript" then obj.Source = source end
    obj:SetAttribute("VendorCliVersion",plan.version)
    obj:SetAttribute("VendorCliHash",hash)
    if parent then obj.Parent = assert(staged[parent]) end
    staged[path] = obj
end
local current = http:JSONDecode(snapshot())[1]
assert(#current == #plan.before, "Vendor tree changed during preflight")
for i,row in current do
    for j,value in row do
        assert(value == plan.before[i][j], "Vendor changed during preflight")
    end
end
local function folder(parent,key)
    local obj = unique(parent,key,"Folder")
    if not obj then
        obj = Instance.new("Folder")
        obj.Name = key
        obj.Parent = parent
    end
    return obj
end
local targets = {Module=folder(rs,"Vendor"), Documentation=folder(folder(ss,"项目文档"),"第三方模块")}
local old,added,marked = {},{},{}
local config
local ok,err = pcall(function()
    if not unique(rs,"DevProducts","ModuleScript") then
        config = Instance.new("ModuleScript")
        config.Name, config.Source = "DevProducts", "return {}"
        config.Parent = rs
    end
    for _,entry in plan.entries do
        local path = entry[1]
        local parent,key = path:match("^(.*)/([^/]+)$")
        local target = parent and staged[parent] or targets[path]
        local existing = unique(target,key or name)
        local obj = staged[path]
        if existing == obj then continue end
        if existing and plan.update then
            table.insert(old,{existing,target})
            existing.Parent = nil
        elseif existing then
            table.insert(marked,{existing,existing:GetAttribute("VendorCliVersion"),existing:GetAttribute("VendorCliHash")})
            existing:SetAttribute("VendorCliVersion",plan.version)
            existing:SetAttribute("VendorCliHash",entry[4])
            staged[path] = existing
            continue
        end
        table.insert(added,obj)
        obj.Parent = target
    end
    for _,entry in plan.entries do
        local obj = staged[entry[1]]
        assert(obj.Parent and obj.ClassName == entry[2])
        assert(not obj:IsA("ModuleScript") or editor:GetEditorSource(obj)==entry[3], "Vendor source mismatch")
    end
end)
if not ok then
    for _,obj in added do obj:Destroy() end
    for _,pair in old do pair[1].Parent=pair[2] end
    for _,row in marked do
        row[1]:SetAttribute("VendorCliVersion",row[2])
        row[1]:SetAttribute("VendorCliHash",row[3])
    end
    if config then config:Destroy() end
    error(err)
end
return snapshot()
`;

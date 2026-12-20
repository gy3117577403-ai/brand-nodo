/* Reuse the personnel editor session, conflict checks and audit log. */
window.NodoBusinessGroups = function(host,ui){
  "use strict";
  const {e,action,primary,link,tag,select,search,field,input,table,items,values,facts,list,checked,val,
    context,person,nameOf,open,save,fail,header,history,submit,reason,labelTables}=ui;
  const tabs={groups:"权限组",audience:"对成员发布",verify:"权限核验",log:"变更记录"};
  const steps={base:"基本信息",people:"发布对象",actions:"操作权限",fields:"字段权限",scope:"数据权限"};
  const types={people:"员工",units:"部门",jobs:"岗位",roles:"角色",teams:"办理组"};
  const columns={view:"可见",edit:"编辑",export:"导出"};
  let tab="groups",moduleKey="quotes";
  const info=()=>context().data.business;
  const definition=()=>info().modules[moduleKey];
  const spec=g=>g.draft||g.published;
  const names=(set,keys)=>list(keys.map(k=>set[k]?.name));
  const q=(root,selector)=>root.querySelector(selector);
  const bar=(labels,current,kind)=>`<div class="mg-tabbar" role="group" aria-label="${kind==="page"?"管理内容":"配置步骤"}">${items(labels).map(x=>
    `<button type="button" data-${kind}="${x.key}" aria-pressed="${x.key===current}">${e(x.name)}</button>`).join("")}</div>`;
  const checkbox=(name,key,label,selected,disabled=false)=>`<label><input type="checkbox" name="${name}" value="${e(key)}" ${selected?"checked":""} ${disabled?"disabled":""}>${e(label)}</label>`;
  function targets(){
    const {data,people,units,jobs,roles}=context();
    return {people:people.map(p=>({key:p.key,name:nameOf(p),note:p.profile.approved?
      (info().linked.includes(p.key)?"已核实":"账号待核实"):p.profile.status})),
      units:units.filter(u=>u.active).map(u=>({key:u.key,name:u.full})),
      jobs:jobs.filter(j=>j.active),roles:roles.filter(r=>r.active),teams:data.catalog.teams.map(key=>({key,name:key}))};
  }
  function scopeText(s){
    let label=info().scopes[s.scope]||"待设置";
    if(s.scope==="project")label+=" · "+(context().data.catalog.sources[definition().source].find(x=>x.id===s.ref)?.name||"待确认");
    if(s.scope==="unit")label+=" · "+(context().units.find(x=>x.key===s.ref)?.full||"待确认");
    return label;
  }
  const state=g=>g.enabled?(g.published.until&&g.published.until<context().data.today?tag("已过期","muted"):
    tag("已发布 · V"+g.version,"good")):g.published?tag("已停用","muted"):tag("草稿","muted");
  function drawGroups(body,groups){
    const published=tab==="audience";
    if(!groups.length){
      body.innerHTML=`<div class="bg-blank"><h2>为${e(definition().name)}建立第一个权限组</h2>
        <p class="mg-sub">选择成员，设置可办理的操作、字段和数据范围。草稿不会影响现有权限。</p>
        ${primary("创建权限组","bg-new")}</div>`;
      return;
    }
    const rows=groups.map(g=>{
      const s=spec(g);
      const intro=`<td><strong>${e(s.name)}</strong><small>${state(g)} ${g.draft&&g.published?tag("有修订","muted"):""}</small></td>`;
      const controls=`<div class="bg-row">${link("配置","bg-edit",g.key)}${link("复制","bg-copy",g.key)}
        ${link(g.enabled&&!g.draft?"更新发布":"发布","bg-publish",g.key)}${g.enabled?link("停用","bg-disable",g.key):""}
        ${g.draft&&g.published?link("放弃修订","bg-discard",g.key):""}</div>`;
      if(published)return `<tr>${intro}<td>${g.ready.length} 人</td><td>${Object.keys(g.pending).length} 人</td>
        <td>${g.effective.length} 人</td><td>${action("核对名单","bg-publish",g.key)}</td></tr>`;
      return `<tr>${intro}<td>${e(scopeText(s))}<small>${s.conditions.length?`${s.conditions.length} 项条件`:""}${s.until?` 有效至 ${e(s.until)}`:""}</small></td>
        <td>${e(names(definition().actions,s.actions))}<small>可见 ${s.view.length}　编辑 ${s.edit.length}　导出 ${s.export.length}</small></td>
        <td>${g.effective.length} 人</td><td>${controls}</td></tr>`;
    }).join("");
    body.innerHTML=(published?`<div class="bg-note">按当前组织核对发布对象。新成员和重新确认权限的成员需要再次发布，实际操作仍受岗位权限限制。</div>`:"")+
      table(published?["权限组","已核实","待核实","生效名单","发布管理"]:["权限组","数据范围","操作与字段","生效名单","管理"],rows);
    labelTables(body);
  }
  function diagnostic(body){
    const {data}=context(), choices=targets(), name=definition().recordName;
    body.innerHTML=`<div class="bg-verify"><h2>按${e(name)}核验已发布的权限</h2>
      <p class="mg-sub">检查成员对所选记录可执行的操作和字段，不显示单据内容。</p>
      <form class="mg-fields">${field("员工",select("person",choices.people,"","选择员工","required"))}
        ${field(name,select("record",data.catalog.sources[definition().source].map(r=>({...r,key:r.id})),"","选择"+name,"required"))}
        <div><button class="sd-button mg-primary" type="submit">核验权限</button></div></form>
      <div role="status" class="bg-result"></div></div>`;
    const form=q(body,"form"), result=q(body,".bg-result");
    let serial=0;
    form.onchange=()=>{serial++;result.textContent="";};
    form.onsubmit=async ev=>{
      ev.preventDefault();
      const check=++serial;
      result.textContent="正在核验…";
      try{
        const res=await submit({revision:data.revision,action:"groupCheck",data:{module:moduleKey,id:val(form,"person"),record:val(form,"record")}});
        if(!body.isConnected||check!==serial||!res)return;
        result.innerHTML=table(["操作","可用字段","授权来源"],res.items.map(r=>`<tr><td>${e(definition().actions[r.action].name)}</td>
          <td>${e(names(definition().fields,r.fields))}</td><td>${e(list(r.groups.map(k=>info().groups[k].published.name)))}</td></tr>`).join(""),
          res.note||"该成员对所选记录没有生效的操作");
      }catch(err){if(check===serial)result.textContent=err.message;}
    };
  }
  function render(){
    const data=context().data, options=values(info().modules);
    const groups=values(info().groups).filter(g=>g.module===moduleKey);
    host.innerHTML=`<div class="sd-wrap">${header(primary("新建权限组","bg-new"))}
      <section class="sd-panel mg-layout bg-admin"><div class="bg-bar">
        <div class="bg-row">${options.length===1?`<h2>${e(definition().name)}</h2>`:select("module",options,moduleKey,null,'aria-label="业务模块"')}
        ${tab==="groups"&&definition().templates?select("template",values(definition().templates),"","从模板新建",'aria-label="从模板新建"'):""}</div>
        ${bar(tabs,tab,"page")}</div><div class="mg-body"></div></section></div>`;
    const body=q(host,".mg-body");
    if(tab==="verify")diagnostic(body);
    else if(tab==="log")body.innerHTML=`<div class="mg-info">${history(data.history.filter(h=>h.kind==="businessGroup"))}</div>`;
    else drawGroups(body,groups);
    q(host,".bg-bar").onclick=ev=>{
      if(!ev.target.dataset.page)return;
      tab=ev.target.dataset.page;
      render();q(host,`[data-page="${tab}"]`).focus({preventScroll:true});
    };
    q(host,"[name=module]")?.addEventListener("change",ev=>{moduleKey=ev.target.value;render();});
    q(host,"[name=template]")?.addEventListener("change",ev=>{
      const preset=definition().templates[ev.target.value];
      ev.target.value="";
      if(preset)edit("",false,preset);
    });
  }
  function matrix(s,def){
    const cell=(f,k)=>{
      if(k==="edit"&&!f.write||k==="export"&&f.export===false)return `<td><span aria-label="不适用" class="mg-sub">—</span></td>`;
      return `<td><label><input type="checkbox" name="${k}" value="${e(f.key)}" aria-label="${e(f.name+columns[k])}" ${s[k].includes(f.key)?"checked":""}></label></td>`;
    };
    return `<p class="mg-sub">只读项用横线标识。敏感字段还需岗位授权。</p>
      <table class="mg-table bg-fields"><thead><tr><th>业务字段</th>${items(columns).map(c=>`<th>${c.name}</th>`).join("")}</tr></thead>
      <tbody>${values(def.fields).map(f=>`<tr><td>${e(f.name)} ${f.sensitive?tag("敏感","muted"):""}</td>
        ${Object.keys(columns).map(k=>cell(f,k)).join("")}</tr>`).join("")}</tbody></table>`;
  }
  function edit(id="",copy=false,preset={}){
    const def=definition(), group=info().groups[id], members=targets();
    const s=group?spec(group):{name:"",until:"",description:"",targets:{},scope:"",mode:"all",conditions:[],actions:["view"],
      view:def.defaults||[],edit:[],export:[],...preset};
    const markup=`<div class="bg-tabs">${bar(steps,"base","section")}</div>
      <section data-step="base"><div class="mg-fields">
        ${field("权限组名称 *",input("title",s.name+(copy?" · 副本":""),"请输入权限组名称",50,"autofocus"),true)}
        ${field("用途说明",input("note",s.description,"成员能处理哪些业务",180),true)}
        ${field("有效期至",input("until",s.until,"",10,'type="date"'))}
        <div class="mg-sub bg-align">留空时长期有效，停用后立即失效。</div>
        </div><p class="mg-callout">先保存草稿，再核对名单并发布。已发布的版本在此期间继续生效。</p></section>
      <section data-step="people" hidden>
        <div class="bg-picks">${select("targetType",items(types),"people",null,'aria-label="对象类型" data-transient')}
          ${search("搜索发布对象","","bgSearch")}</div>
        <div class="bg-picks">${checkbox("children","yes","部门包含下级",s.children)}<span data-count role="status"></span></div>
        ${items(types).map(t=>`<div class="bg-list" data-list="${t.key}" hidden>${members[t.key].map(p=>
          `<label><input type="checkbox" name="${t.key}" value="${e(p.key)}" ${s.targets[t.key]?.includes(p.key)?"checked":""}>
            <span>${e(p.name)}</span>${p.note?`<small>${e(p.note)}</small>`:""}</label>`).join("")}</div>`).join("")}
        <div class="mg-sub" data-selection></div></section>
      <section data-step="actions" hidden><p class="mg-sub">各操作独立授权，成员还需要对应的岗位资格。</p>
        <div class="bg-actions">${values(def.actions).map(a=>checkbox("actions",a.key,a.name,s.actions.includes(a.key),a.key==="view")).join("")}</div>
        <p class="mg-callout" data-requirements></p></section>
      <section data-step="fields" hidden>${matrix(s,def)}</section>
      <section data-step="scope" hidden><div class="mg-fields">
        ${field("基础数据范围 *",select("scope",items(info().scopes),s.scope,"选择范围"))}
        <div data-ref></div></div><p class="mg-sub">范围受实际岗位与办理组限制。以下条件在范围内进一步筛选。</p>
        <div class="bg-picks">${select("mode",[{key:"all",name:"满足全部条件"},{key:"any",name:"满足任一条件"}],s.mode,null,'aria-label="组合条件"')}
        <button type="button" class="sd-button" data-add>添加条件</button></div><div data-rules></div></section>`;
    const d=open(copy?"复制权限组":id?"配置权限组":"新建权限组",markup,root=>{
      if(!val(root,"title").trim()){switchStep("base");fail("请填写权限组名称。");return;}
      const targets=Object.fromEntries(Object.keys(types).map(k=>[k,checked(root,k)]));
      const conditions=Array.from(root.querySelectorAll(".bg-rule"),r=>({key:val(r,"key"),op:val(r,"op"),value:val(r,"value")}));
      const data={name:val(root,"title"),description:val(root,"note"),until:val(root,"until"),targets,
        children:!!checked(root,"children").length,actions:checked(root,"actions"),scope:val(root,"scope"),
        ref:val(root,"ref"),mode:val(root,"mode"),conditions,view:checked(root,"view"),edit:checked(root,"edit"),export:checked(root,"export")};
      save("businessGroup",{module:moduleKey,id:copy?"":id,mode:"save",spec:data});
    },{size:"wide bg-editor",submit:"保存草稿",hint:def.name});
    function switchStep(key){
      d.querySelectorAll("[data-step]").forEach(el=>el.hidden=el.dataset.step!==key);
      d.querySelectorAll("[data-section]").forEach(el=>el.setAttribute("aria-pressed",el.dataset.section===key));
      q(d,".mg-formbody").scrollTop=0;
    }
    function showPeople(){
      const type=val(d,"targetType"), selected=[];
      d.querySelectorAll("[data-list]").forEach(el=>{
        el.hidden=el.dataset.list!==type;
        for(const row of el.children){
          if(row.firstElementChild.checked)selected.push(row.children[1].textContent);
          if(!el.hidden)row.hidden=!ui.searchMatch(row.textContent,val(d,"bgSearch"));
        }
      });
      q(d,"[data-count]").textContent="已选 "+selected.length+" 项";
      q(d,"[data-selection]").textContent=selected.slice(0,6).join("、")+(selected.length>6?"…":"");
    }
    function reference(){
      const scope=val(d,"scope"), rows=scope==="unit"?members.units:scope==="project"?
        context().data.catalog.sources[def.source].map(r=>({...r,key:r.id})):null;
      q(d,"[data-ref]").innerHTML=rows?field(scope==="unit"?"指定部门":"指定"+def.recordName,select("ref",rows,s.scope===scope?s.ref:"","请选择")):"";
    }
    function rule(c){
      const row=document.createElement("div");
      row.className="bg-rule";
      row.innerHTML=select("key",values(def.filters),c.key,null,'aria-label="条件字段"')+
        select("op",[{key:"eq",name:"等于"},{key:"ne",name:"不等于"}],c.op,null,'aria-label="比较方式"')+
        `<span></span><button type="button" class="sd-button" data-remove>移除</button>`;
      const change=()=>{q(row,"span").innerHTML=select("value",items(def.filters[val(row,"key")].values),c.value,null,'aria-label="条件值"');};
      q(row,"[name=key]").onchange=change;change();
      q(row,"[data-remove]").onclick=()=>{row.remove();ui.dirty();q(d,"[data-add]").focus();};
      q(d,"[data-rules]").append(row);
    }
    function requirements(){
      const selected=checked(d,"actions").map(k=>def.actions[k]);
      const write=[...new Set(selected.flatMap(a=>a.writes||[]))];
      const read=[...new Set(selected.flatMap(a=>a.reads||[]))];
      q(d,"[data-requirements]").textContent=[read.length?"需可见　"+names(def.fields,read):"",
        write.length?"需编辑　"+names(def.fields,write):"",checked(d,"actions").includes("edit")?"草稿编辑需至少一个可改字段":"",
        checked(d,"actions").includes("export")?"请另选导出字段":""].filter(Boolean).join("。")||"可在字段权限中限制查看范围。";
    }
    d.addEventListener("change",ev=>{
      const control=ev.target;
      if(control.name==="scope")reference();
      if(control.name==="targetType")q(d,"[name=bgSearch]").value="";
      if(control.closest("[data-step=people]"))showPeople();
      if(control.name==="actions")requirements();
      if(control.closest(".bg-fields")){
        const row=control.closest("tr");
        if(control.name==="view"&&!control.checked)row.querySelectorAll("input").forEach(x=>x.checked=false);
        if(control.checked)q(row,"[name=view]").checked=true;
      }
    });
    q(d,"[name=bgSearch]").oninput=showPeople;
    q(d,"[data-add]").onclick=()=>{rule({});ui.dirty();q(d,".bg-rule:last-child select").focus();};
    q(d,".bg-tabs").onclick=ev=>{if(ev.target.dataset.section)switchStep(ev.target.dataset.section);};
    s.conditions.forEach(rule);reference();showPeople();requirements();
  }
  function publish(id,mode){
    const g=info().groups[id], s=spec(g), def=definition(), isPublish=mode==="publish";
    const label={publish:"对成员发布",disable:"停用权限组",discard:"放弃修订"}[mode];
    const confirmed=new Set(g.ready), resolved=new Set(g.effective);
    const members=[...new Set([...g.ready,...Object.keys(g.pending),...g.effective])];
    const rows=members.map(k=>`<tr><td>${e(nameOf(person(k)))}</td><td>${resolved.has(k)?"已发布":"—"}</td>
      <td>${!isPublish?"—":confirmed.has(k)?tag("已核实","good"):e(g.pending[k]||"移出名单")}</td></tr>`).join("");
    const detail=isPublish?`${facts([["操作",names(def.actions,s.actions)],["数据范围",scopeText(s)],
      ...(s.conditions.length?[["条件关系",s.mode==="all"?"全部满足":"任一满足"]]:[]),
      ...s.conditions.map(c=>[def.filters[c.key].name,(c.op==="eq"?"等于":"不等于")+def.filters[c.key].values[c.value]]),
      ...items(columns).map(c=>[c.name,names(def.fields,s[c.key])]),["有效期",s.until||"长期"]])}
      <h3>发布名单　${g.ready.length} 人已核实，${Object.keys(g.pending).length} 人待核实</h3>
      <p class="mg-sub">${g.ready.length?"仅已核实成员纳入名单，操作仍受岗位限制。":"本次没有可生效的成员，发布后原名单将清空。"}待核实人员需核实后重新发布。</p>
      <div class="bg-names">${table(["成员","原名单","本次"],rows,"没有匹配的成员")}</div>`:
      `<p class="mg-callout">${mode==="disable"?`停用后，当前名单中的 ${g.effective.length} 人将失去本组授权。`:"将丢弃已保存的修订，保留原发布版本。"}</p>`;
    const d=open(label+" · "+(mode==="disable"?g.published.name:s.name),`${detail}${reason(true)}`,root=>
      save("businessGroup",{id,module:moduleKey,mode,...(isPublish?{audience:g.audience}:{})},val(root,"reason")),
      {size:"wide bg-review",submit:isPublish?"确认发布":label});
    const reasonField=q(d,'[name="reason"]').closest("label");
    q(d,".mg-error").before(reasonField);
    q(d,".mg-formbody").scrollTop=0;
  }
  function handle(cmd,key){
    if(cmd==="new")edit();
    if(cmd==="copy"||cmd==="edit")edit(key,cmd==="copy");
    if(["publish","disable","discard"].includes(cmd))publish(key,cmd);
  }
  return {render,handle,reset(){tab="groups";moduleKey="quotes";}};
};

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
      const controls=`<div class="bg-row">${link("配置","bg-edit",g.key)}${s.fixedTemplate==="initiate"?"":link("复制","bg-copy",g.key)}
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
  function renderTools(){
    const data=context().data, options=values(info().modules);
    const groups=values(info().groups).filter(g=>g.module===moduleKey);
    host.innerHTML=`<div class="sd-wrap">${header((info().settings?.[moduleKey]?action("返回报价管理","bg-return"):"")+primary("新建权限组","bg-new"))}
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
      renderTools();q(host,`[data-page="${tab}"]`).focus({preventScroll:true});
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
      if(s.fixedTemplate&&!copy)Object.assign(data,{...s,name:data.name,until:data.until,targets:data.targets,children:data.children});
      save("businessGroup",{module:moduleKey,id:copy?"":id,mode:"save",spec:data});
    },{size:"wide bg-editor",submit:"保存草稿",hint:def.name});
    if(s.fixedTemplate&&!copy)d.querySelectorAll("[name=note],[name=actions],[name=view],[name=edit],[name=export],[name=scope],[name=mode],[data-add]").forEach(n=>n.disabled=true);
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
  // Keep the original audit, template, version and publication tools available.
  let studio,toolsOpen=false;
  function showTools(which){
    toolsOpen=true;
    tab=which;
    renderTools();
  }
  function render(){
    if(toolsOpen||!info().settings?.[moduleKey])return renderTools();
    studio??=quotationStudio(host,ui,{showTools,targets,scopeText,publish});
    studio.render();
  }
  return {
    render,handle(cmd,key){
      if(cmd==="return"){toolsOpen=false;return render();}
      handle(cmd,key);
    },
    pause(){studio?.pause();},restore(){studio?.restore();},
    get visible(){return !toolsOpen;},
    get holdPreview(){return !!studio?.holdPreview;},
    get busy(){return !!studio?.busy;},get dirty(){return !!studio?.dirty;},
    reset(){studio?.destroy();studio=null;toolsOpen=false;tab="groups";moduleKey="quotes";}
  };
};

/* Quotation designer. Its layout and flow revisions are isolated from live authorizations. */
function quotationStudio(host,ui,tools){
  "use strict";
  const {e,context,values}=ui;
  const el=document.createElement("div");
  el.className="qd-root";
  const root=el.attachShadow({mode:"open"});
  root.innerHTML='<link rel="stylesheet" href="/staff-business.css"><link rel="stylesheet" href="/sales-workbench/quote-panels.css"><div class="qapp" tabindex="-1" style="display:none"></div>';
  const $=(s,n=root)=>n.querySelector(s), all=(s,n=root)=>[...n.querySelectorAll(s)];
  const app=$(".qapp"), copy=structuredClone;
  // Mount after the editor styles load so native controls don't flash on first paint.
  $("link").onload=()=>{
    app.style.display="";
    const area=$(".flow-canvas");
    if(diagram)return fitGraph();
    if(area&&area.clientWidth<720)area.scrollLeft=(area.scrollWidth-area.clientWidth)/2;
  };
  $("link").onerror=()=>{
    if(el.isConnected){tools.showTools("groups");ui.fail("设计界面样式读取失败，请刷新重试。");}
  };
  const live=()=>context().data.business, def=()=>live().modules.quotes;
  const groups=()=>pref().order.map(key=>({...live().groups[key],key}));
  const spec=g=>g.draft||g.published;
  const panels={design:"表单设计",flow:"流程设定",extra:"扩展功能",publish:"表单发布",data:"数据管理"};
  const initial=new URLSearchParams(location.search).get("panel");
  let page=Object.hasOwn(panels,initial)&&initial!=="extra"?initial:"design";
  let localSave=false,paused=false,held=[],busy=false,disposed=false,toastTimer,menuActions=[];
  const ctl=new AbortController();
  const keys=Object.keys;
  const opt=(obj,current)=>Object.entries(obj).map(([key,v])=>`<option value="${e(key)}" ${String(current)===key?"selected":""}>${e(v)}</option>`).join("");
  const listOptions=(names,current)=>opt(Object.fromEntries(names.map(x=>[x,x])),current);
  const txt=(value,params="")=>`<input type="text" value="${e(value)}" ${params}>`;
  const box=(name,on,attrs="")=>`<label class="check"><input type="checkbox" ${on?"checked":""} ${attrs}>${e(name)}</label>`;
  const btn=(cmd,name="",icon="",cls="",attrs="")=>`<button type="button" data-cmd="${e(cmd)}" class="${cls}" ${attrs}>${icon?glyph(icon):""}${e(name)}</button>`;
  const ib=(cmd,label,icon,cls="")=>btn(cmd,"",icon,"sq "+cls,`title="${e(label)}" aria-label="${e(label)}"`);
  const seg=(names,key,prefix,cls="segments")=>`<div class="${cls}">${names.map((x,i)=>btn(prefix+":"+i,x,"",key===i?"on":"","aria-pressed="+(key===i))).join("")}</div>`;
  const label=(text,field)=>`<label class="prop"><span>${e(text)}</span>${field}</label>`;
  const hint=text=>`<p class="hint">${e(text)}</p>`;
  const findInput=placeholder=>`<label class="search">${glyph("search")}<input type="search" aria-label="${e(placeholder)}" placeholder="${e(placeholder)}"></label>`;
  const switcher=(cmd,on,label)=>btn(cmd,"","","switch",`role="switch" aria-label="${e(label)}" aria-checked="${!!on}"`);
  function toast(text){
    clearTimeout(toastTimer);
    $(".toast")?.remove();
    const toast=document.createElement("div");toast.className="toast";toast.setAttribute("role","status");
    toast.textContent=text;($("dialog[open]:last-of-type")||app).append(toast);
    toastTimer=setTimeout(()=>toast.remove(),3000);
  }
  function closeMenu(){$(".pop")?.remove();menuActions=[];}
  function menu(anchor,entries){
    closeMenu();
    const pop=document.createElement("div");
    pop.className="pop";menuActions=entries.map(pair=>pair[1]);
    pop.innerHTML=entries.map(([name,,disabled],i)=>btn("menu:"+i,name,"","",disabled?"disabled":"")).join("");
    (anchor.closest("dialog")||app).append(pop);
    const a=anchor.getBoundingClientRect(),b=pop.getBoundingClientRect();
    pop.style.left=Math.max(6,Math.min(innerWidth-b.width-6,a.right-b.width))+"px";
    pop.style.top=Math.max(6,Math.min(innerHeight-b.height-6,a.bottom+4))+"px";
    pop.addEventListener("keydown",ev=>{
      if(ev.key==="Escape"){ev.preventDefault();closeMenu();anchor.focus();}
      if(["ArrowUp","ArrowDown"].includes(ev.key)){
        ev.preventDefault();
        const buttons=all("button:not(:disabled)",pop);
        buttons[(buttons.indexOf(ev.target)+(ev.key==="ArrowUp"?-1:1)+buttons.length)%buttons.length].focus();
      }
    });
    $("button:not(:disabled)",pop)?.focus({preventScroll:true});
  }
  function dialog(title,body,submit=null,opts={}){
    closeMenu();
    const d=document.createElement("dialog");
    d.className="modal "+(opts.cls||"");d.setAttribute("aria-label",title);
    d.innerHTML=`<header><strong>${e(title)}</strong>${ib("dismiss","关闭","x")}</header>
      <div class="dbody">${body}</div><div class="error" role="alert" hidden></div>
      <footer>${opts.note||""}<span class="grow"></span>${btn("dismiss",submit?"取消":"关闭","","border")}
      ${submit?btn("accept",opts.ok||"确定","","solid"):""}</footer>`;
    app.append(d);
    function leave(){
      if(busy||d.sending)return;
      d.close();
      if(opts.detach)opts.detach(d);else d.remove();
      opts.cancel?.();
    }
    function cancel(){
      if(busy||d.sending)return;
      if(!d.modified)return leave();
      dialog("放弃修改",hint(opts.discard||"有尚未保存的修改，确认放弃吗？"),leave,{ok:"放弃修改"});
    }
    d.oncancel=ev=>{ev.preventDefault();cancel();};
    d.addEventListener("input",ev=>{
      if(submit&&!ev.target.matches('[type=search],[data-transient]'))d.modified=true;
    });
    d.onclick=async ev=>{
      const control=ev.target.closest("button"),cmd=control?.dataset.cmd;
      if(cmd==="dismiss")return cancel();
      if(cmd!=="accept"||busy)return;
      const error=$(".error",d);
      error.hidden=true;control.disabled=true;
      try{
        const value=await submit(d);
        if(value!==false){d.close();d.remove();}
      }catch(err){error.textContent=err.message;error.hidden=false;}
      finally{control.disabled=false;}
    };
    d.showModal();
    return d;
  }
  const info=(title,content)=>dialog(title,hint(content));
  function accessLink(record=null,mode="list"){
    const link=new URL("/project-workbench.html?role=sales",location.origin);
    const kind=record?"quote":mode;
    const names={list:"表单访问链接",quote:"分享",create:"成员填写链接",query:"成员查询链接"};
    if(record){
      link.search="?view=staff&tab=business&panel=data";
      if(record.state==="history")link.searchParams.set("source","history");
      link.hash="quote="+encodeURIComponent(record.id);
    }else if(kind==="create")link.hash="action=create";
    const views=kind==="query"?Object.fromEntries(Object.entries(pref().views).map(([k,v])=>[k,v.name])):{};
    const d=dialog(names[kind],`<section class="share-box"><strong>企业/团队成员</strong>
      ${hint("成员访问该链接需要登录并获得对应权限。链接不会增加权限。")}
      ${kind==="query"?label("查询视图",`<select name="targetView">${opt({"":"默认表格",...views},"")}</select>`):""}
      ${record?hint(record.code+"　"+record.subject):""}
      ${txt(link.href,'readonly aria-label="表单访问链接"')}<div class="row"><a class="help-rule" href="${e(link.href)}" target="_blank" rel="noopener noreferrer">打开</a>
      ${btn("linkQr","二维码","","link")}</div><div class="share-qr" hidden></div>
      ${["127.0.0.1","localhost","[::1]"].includes(location.hostname)?hint("当前为本机预览地址，仅本机可访问。"):""}
      ${record?`<hr><strong>数据外链</strong>${hint("公开外链未启用。此链接仅限有权查看该报价的成员使用。")}`:""}</section>`,async()=>{
        $("input",d).select();
        try{await navigator.clipboard.writeText(link.href);}
        catch{throw new Error("浏览器未允许复制，请使用 Ctrl+C 复制已选中的链接。");}
        toast("已复制访问链接");
      },{ok:record?"复制":"复制链接"});
    const qr=$(".share-qr",d),select=$("[name=targetView]",d);
    if(select)select.onchange=()=>{
      link.hash=select.value?"view="+encodeURIComponent(select.value):"action=query";
      $("input",d).value=$("a",d).href=link.href;qr.hidden=true;
    };
    if(select)select.onchange();
    $("[data-cmd=linkQr]",d).onclick=async()=>{
      qr.hidden=!qr.hidden;if(qr.hidden)return;
      try{
        const {qrcode}=await import("/staff-qr.js");
        const image=qrcode(0,"M");image.addData(link.href);image.make();
        qr.style.setProperty("--qr-size",(image.getModuleCount()+8)*5+"px");
        qr.innerHTML=image.createSvgTag(5,20);
      }catch{qr.textContent="二维码生成失败，仍可使用访问链接。";}
    };
    return d;
  }
  async function publishedLink(){
    if(publicTab!==1)return accessLink(null,publicTab===0?"create":"query");
    const d=dialog("选择要分享的报价",findInput("搜索报价编号、项目或客户")+`<div class="link-targets"></div>`,null);
    const list=$(".link-targets",d),search=$("input",d);
    try{
      const data=await readApi("/manage");if(!d.isConnected)return;
      const records=data.records.filter(r=>r.state==="active");
      function filter(){
        const found=records.filter(r=>ui.searchMatch([r.code,r.customer,r.subject].join(" "),search.value));
        list.innerHTML=found.slice(0,100).map((r,i)=>btn("pickLink:"+i,r.code+"　"+r.subject,"","link")).join("")||hint("未找到匹配的报价。");
        if(found.length>100)list.insertAdjacentHTML("beforeend",hint("仅显示前 100 条，请搜索定位。"));
        list.onclick=ev=>{const b=ev.target.closest("button");if(b)accessLink(found[+b.dataset.cmd.split(":")[1]]);};
      }
      search.oninput=filter;filter();search.focus();
    }catch(err){list.textContent=err.message;}
  }
const icons={
    detailEye:"M10 20H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v7 M8 16c4-6 10-6 14 0-4 6-10 6-14 0 M16.5 16a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0",
    sheetSide:"M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2 M13 8h5 M10 12h8 M13 16h5",
    expandSheet:"M15 3h6v6m0-6-7 7M9 21H3v-6m0 6 7-7",
    restoreSheet:"M21 9h-6V3m0 6 7-7M3 15h6v6m0-6-7 7",
    print:"M6 7V3h12v4M6 17H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-2M6 13h12v8H6zM17 10h1M9 17h6",
    power:"M12 2v10M6.5 5a9.2 9.2 0 1 0 11 0",
    treeView:"M9 2h6v5H9zm3 5v4m-7 4v-4h14v4 M2 15h6v6H2zm14 0h6v6h-6z",
    back:"M15 4l-8 8 8 8",next:"M9 4l8 8-8 8",down:"M5 9l7 7 7-7",x:"M6 6l12 12M6 18L18 6",
    plus:"M4 12h16M12 4v16",minus:"M4 12h16",more:"M4 12h1m6 0h1m6 0h1",
    bell:"M5 10a7 7 0 0 1 14 0v5l2 3H3l2-3ZM10 21h4M12 2v1",
    help:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 2.8q-1 .5-1 2m0 3v.3",
    bulb:"M9 17h6c0-4 4-4 4-9a7 7 0 0 0-14 0c0 5 4 5 4 9Zm1 4h4m-2-5V9m-2 0h4",
    share:"M8 11l8-5M8 13l8 5M8 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0",send:"M2 9l20-7-7 20-4-9-9-4Zm9 4L22 2",
    trash:"M3 6h18M9 6V3h6v3M5 7l1 14h12l1-14M10 10v7m4-7v7",
    copy:"M8 8h12v13H8zM4 16V3h12",edit:"M4 16l12-12a3 3 0 0 1 4 4L8 20l-5 1zM14 6l4 4",
    text:"M4 7V4h16v3M12 4v16M9 20h6",lines:"M4 5h16M4 10h16M4 15h16M4 20h10",
    number:"M9 3 6 21M18 3l-3 18M3 9h18M2 15h18",date:"M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M7 14h3",
    radio:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
    check:"M4 4h16v16H4zM8 12l3 3 5-6",select:"M2 5h20v14H2zM9 10l3 4 3-4",
    user:"M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21a8 7 0 0 1 16 0",
    users:"M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 20a7 6 0 0 1 14 0M16 4a4 4 0 0 1 0 8m1 2q5 1 5 6",
    org:"M9 3h6v6H9zM2 16h6v5H2zM16 16h6v5h-6zM12 9v4m-7 3v-3h14v3",
    rule:"M2 12h8m4 0h8",tabs:"M2 8h7V4H2v16h20V8H9m3-4h3m4 0h3",
    image:"M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M16 8h.1",
    file:"M8 11v5a4 4 0 0 0 8 0V6a3 3 0 0 0-6 0v9a1 1 0 0 0 2 0V8M5 8v8a7 7 0 0 0 14 0V8",
    pin:"M12 22Q4 14 4 10a8 8 0 0 1 16 0q0 4-8 12ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    table:"M2 4h20v16H2zM2 10h20M2 15h20M9 10v10",search:"M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M16 16l6 6",
    link:"M9 15l6-6m-5-2 3-3a5 5 0 0 1 7 7l-3 3m-3 3-3 3a5 5 0 1 1-7-7l3-3",
    phone:"M6 2h12v20H6zM10 18h4",scan:"M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5M2 12h20",
    calc:"M18 4H6l8 8-8 8h12",undo:"M3 11h11q7 0 7 8M3 11l6-6m-6 6 6 6",
    align:"M3 12h18M6 5h12M4 19h16",keyboard:"M2 5h20v14H2zM6 9h1m4 0h1m4 0h1M8 15h8",
    comment:"M3 4h18v13H11l-5 4v-4H3zM7 9h10m-10 4h6",upload:"M4 15v5h16v-5M12 16V3m-5 5 5-5 5 5",
    import:"M4 15v5h16v-5M12 3v13m-5-5 5 5 5-5",target:"M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 1v6m0 10v6M1 12h6m10 0h6",
    clock:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 3",
    warn:"M12 2 1 21h22zM12 9v5m0 3v.2",play:"M8 5v14l11-7z",stop:"M6 6h12v12H6z",
    archive:"M3 3h18v5H3zM5 8v13h14V8m-9 4h4",filter:"M2 4h20l-8 9v7l-4 1v-8z",
    columns:"M3 4h18v16H3zM9 4v16m6-16v16",sort:"M7 3v18m-4-4 4 4 4-4M17 21V3m-4 4 4-4 4 4",
    refresh:"M21 4v6h-6M3 20v-6h6M4 9a9 9 0 0 1 17 1M3 14a9 9 0 0 0 17 1",
    height:"M3 3h18M3 21h18M12 6v12m-3-9 3-3 3 3m-6 6 3 3 3-3",
    star:"M10 4q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8ZM19 2v6m-3-3h6"
  };
  function glyph(key){
    return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" class="i-${key}"><path d="${icons[key]||icons.text}"/></svg>`;
  }

const palette=[
    ["常用","单行文本 多行文本 数字 日期时间 单选按钮组 复选框组 下拉框 下拉复选框 成员单选 成员多选 部门单选 部门多选 分割线 多标签页","text lines number date radio check select select user users org org rule tabs"],
    ["高级","图片 附件 地址 定位 子表单 查询 选择数据 手写签名 流水号 手机 文字识别 按钮 计算 富文本","image file pin target table search link edit number phone scan select calc text"],
    ["关联","关联数据 关联子表","link table"]
  ];
  const kind=Object.fromEntries(palette.flatMap(([,names,icons])=>names.split(" ").map((n,i)=>[n,icons.split(" ")[i]])));
  let counter=0;
  const uid=()=>"f"+(++counter);
  const field=(key,title,type="单行文本",options=[],note="")=>({
    key,name:title.replace(/^[*~&]+/,""),wide:!title.startsWith("~"),required:title.includes("*"),linked:title.includes("&"),
    type,options,note,placeholder:""
  });
  const newField=type=>field(uid(),type,type,["radio","check","select"].includes(kind[type])?["选项1","选项2"]:type==="子表单"?["单行文本","数字"]:[]);
  const tabs=["报价备案","成本核算","商务报价","报价审核","项目跟踪","辅助"];
  const formSeed=[
    [
      field("generate","~单号生成及刷新","单选按钮组",["生成单号","刷新单号"],"报价编号重复时间请点选刷新单号"),
      field("code","~*&报价编号"),field("day","~&按日重置"),field("customer","*客户全称","选择数据"),
      field("owner","~&所属业务员","成员单选"),field("customerAlias","~&客户简称"),
      field("unit","*报价单位","下拉框"),field("subject","*项目名称"),field("type","*项目类型","单选按钮组",["钣金","成套","起重","配件与服务"]),
      field("costOwner","*成本核算人员指定","成员单选"),field("approvalOwner","*报价批准人员指定","成员单选"),
      field("requirement","报价要求","多行文本"),field("due","最迟报价时间","日期时间"),field("progress","项目进度（%）","数字"),
      ...[1,2,3,4].map(i=>field("source"+i,"项目原始资料"+i,"附件"))
    ],[
      field("lines","成本明细","子表单",["*工装编号/项目号","*内部码","*采购编号/订单号码","*编码","*名称","*柜型","*规格型号（W×D×H）","*数量","*单位","单价（元）","小计（元）","备注"]),
      field("cost","~*&成本（元）","数字"),field("cabinetQuantity","~*柜子数量","数字"),
      field("costFile","~成本文件","附件"),field("costNote","~成本核算说明","多行文本"),field("separator","辅助线","分割线"),
      field("costBy","~&成本核算人","成员单选"),field("costTime","~&成本核算时间","日期时间")
    ],[
      field("amount","~*报价（元）","数字"),field("review","~成本复核（元）","数字"),field("profit","~毛利润（元）","数字"),field("rate","~报价毛利率%","数字"),
      field("quoteFile","~报价文件","附件"),field("reviewFile","~成本复核文件","附件"),field("comment","报价说明","多行文本")
    ],[
      field("audit","*报价审核意见","多行文本"),field("decision","*报价批准意见","多行文本")
    ],[
      field("track","跟进记录","子表单",["时间","情况说明"]),field("closed","~*报价结案","单选按钮组",["成交","丢标"]),
      field("closeTime","~结案确认时间","日期时间"),field("price","~*成交价格（元）","数字"),field("margin","~成交毛利率%","数字"),
      field("reason","丢标原因","多行文本")
    ],[
      field("seq","1.序号","流水号"),field("register","2.报价登记yyMMdd"),field("order","3.报价下单状态"),
      field("typeAux","4.项目类型-辅助"),field("successor","离职人员后续单据负责","成员单选"),
      field("confirmer","报价批准人员指定","成员单选"),field("confirmed","报价批准人员指定——单据审批","成员单选")
    ]
  ];
  let model={title:"报价管理",desc:"",color:"#03aba0",compact:false,bin:[],
    sections:tabs.map((name,i)=>({id:uid(),name,fields:formSeed[i]}))};
  const sections=()=>model.sections, fields=()=>sections().flatMap(s=>s.fields);
  const historyStack={design:[],flow:[]},future={design:[],flow:[]};
  let savedForm=copy(model),savedFlow;
  const current=()=>page==="design"?{model,section,selected,propTab}:{flow,nodeIndex,nodeTab,flowTab};
  function snapshot(){
    const stack=historyStack[page];
    stack.push(copy(current()));
    if(stack.length>40)stack.shift();
    future[page]=[];
  }
  function undo(redo=false){
    const from=(redo?future:historyStack)[page],to=(redo?historyStack:future)[page];
    if(!from?.length)return toast(redo?"没有可重做的更改":"没有可撤销的更改");
    to.push(copy(current()));
    if(page==="design")({model,section,selected,propTab}=from.pop());
    else ({flow,nodeIndex,nodeTab,flowTab}=from.pop());
    redraw();
  }
  function fieldTitle(f){
    return `${f.required?'<b class="req">*</b>':""}${f.linked?glyph("link"):""}${e(f.name)}`;
  }
  const needSelect=f=>["选择数据","下拉框","下拉复选框","关联数据","查询"].includes(f.type);
  const isLine=f=>["子表单","关联子表"].includes(f.type);
  function lineTable(f,rows,edit,sample=false){
    return `<div class="lines"><table><thead><tr><th></th>${f.options.map(n=>`<th>${n.startsWith("*")?'<b class="req">*</b>':""}${e(n.replace(/^\*/,""))}</th>`).join("")}</tr></thead><tbody>
      ${(rows?.length?rows:[{}]).map((r,i)=>`<tr><td>${i+1}${edit?ib("removeLine","移除行","x"):""}</td>${f.options.map((n,j)=>`<td>${txt(r[j]??(sample&&f.key==="lines"&&j<4?"X":""),`aria-label="${e(n)}" ${edit?"":"tabindex=-1 readonly"}`)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>${edit?btn("addLine","添加行","plus","link"):""}`;
  }
  function control(f,edit=false,value){
    const k=kind[f.type],attrs=`aria-label="${e(f.name)}" placeholder="${e(f.placeholder)}" ${edit?"":"tabindex=-1 readonly"}`;
    if(isLine(f))return lineTable(f,value,edit,!edit);
    if(k==="lines"||f.type==="富文本")return `<textarea ${attrs}>${e(value)}</textarea>`;
    if(k==="radio"||k==="check")return `<div class="options">${f.options.map((v,i)=>`<label><input type="${k==="radio"?"radio":"checkbox"}" name="${e(f.key)}" value="${e(v)}" ${edit?"":"tabindex=-1"} ${(value!=null?[value].flat().includes(v):f.key==="generate"&&!i)?"checked":""}>${e(v)}</label>`).join("")}</div>`;
    if(k==="file"||k==="image")return `<label class="upload">${glyph("upload")}<span><b>选择</b> 拖拽或单击后粘贴文件，单个500MB以内</span>${edit?`<input type="file" multiple ${k==="image"?'accept="image/*"':""}>`:""}</label>`;
    if(k==="rule")return "<hr>";
    if(f.type==="按钮")return btn("demo",f.name,"","solid",'title="试填按钮"');
    if(f.type==="多标签页")return seg(["标签页1","标签页2"],0,"demo");
    if(edit){
      const choices=k==="user"||k==="users"?context().people.map(p=>p.name):k==="org"?context().units.map(u=>u.name):
        f.key==="customer"?[...new Set(records.map(r=>r.customer).filter(Boolean))]:f.options;
      if(choices.length&&f.key!=="customer")return `<select aria-label="${e(f.name)}" ${f.type.includes("多选")||f.type==="下拉复选框"?"multiple":""}><option value="">请选择</option>${listOptions(choices,value)}</select>`;
      if(f.key==="customer")return `<input ${attrs} list="q-customers" value="${e(value)}"><datalist id="q-customers">${listOptions(choices)}</datalist>`;
      return `<input ${attrs} type="${k==="date"?"datetime-local":k==="number"&&f.type==="数字"?"number":"text"}" value="${e(value)}">`;
    }
    if((k==="user"||k==="users"||k==="org")&&!f.linked)return `<div class="fake">${glyph(k)}选择${k==="org"?"部门":"成员"}</div>`;
    return `<div class="fake">${e(f.placeholder)}${needSelect(f)?glyph("down"):k==="date"?glyph("date"):""}</div>`;
  }

let section=0,selected=[],propTab=0,dragging=null;
  const active=()=>sections()[section];
  const pick=f=>selected.includes(f.key);
  function formTabs(idx,cmd){
    return `<div class="sheet-tabs" style="--tabs:${model.color}">${sections().map((s,i)=>btn(cmd+":"+i,s.name,"",idx===i?"on":"","aria-pressed="+(idx===i))).join("")}</div>`;
  }
  function fieldMarkup(f,edit=false,values={}){
    return `<div class="field ${f.wide?"full":""} ${!edit&&pick(f)?"selected":""}" data-field="${f.key}" ${edit?"":`tabindex="0" role="button" draggable="true" aria-label="${e(f.name)}"`}>
      ${f.type==="分割线"&&f.name==="分割线"?"":`<div class="caption">${fieldTitle(f)}</div>${f.note?hint(f.note):""}`}
      <div class="control">${control(f,edit,values[f.key])}</div>
      ${!edit&&pick(f)?`<div class="inline">${ib("clone","复制字段","copy")}${ib("delete","删除字段","trash")}</div>`:""}</div>`;
  }
  function canvas(){
    return `<div class="paper ${model.compact?"compact":""}"><div class="frame"><div class="divider"></div>
      <div class="tabbed ${selected[0]==="tabs"?"selected":""}"><div class="tabfield">${formTabs(section,"section")}${selected[0]==="tabs"?ib("dropSection","删除当前标签页","trash"):""}</div>
      <h2>${e(active().name)}</h2>
      <div class="fields">${active().fields.map(f=>fieldMarkup(f)).join("")||hint("从左侧添加字段")}</div></div></div></div>`;
  }
  function design(){
    return `<div class="toolbar"><div class="mini-tools">${ib("side:left","字段栏","plus")}${ib("side:right","属性栏","columns")}</div>${btn("guide","查看新手引导","bulb","guide")}<span class="grow"></span>${btn("preview","预览","","outline")}${btn("save","保存","","solid")}${ib("share","分享","share","border")}</div>
      <div class="split designer">
        <aside class="palette"><div class="parts">${palette.map(([title,names],i)=>`<div class="part-title"><strong>${title}</strong>${i?"":btn("recommend","推荐字段","","ai",'title="按当前报价表单定位常用字段，仅在本页预览"')}</div>
          <div class="parts-grid">${names.split(" ").map(name=>btn("insert:"+name,name,kind[name],"tool",'draggable="true"')).join("")}</div>`).join("")}</div>
          ${btn("bin","字段回收站","trash","recycle")}</aside>
        <div class="canvas" aria-label="表单画布">${canvas()}</div>
        <aside class="properties">${designProps()}</aside>
      </div>`;
  }
  function designProps(){
    let body;
    if(propTab)body=label("表单名称",txt(model.title,'data-form="title" maxlength="50"'))+
      label("表单说明",`<textarea data-form="desc">${e(model.desc)}</textarea>`)+box("紧凑布局",model.compact,'data-form="compact"')+
      hint("表单设计仅用于当前页面预览。")+btn("revert","恢复到上次保存","undo","border");
    else if(selected[0]==="tabs")body=`<strong>样式</strong><div class="tab-sample">${glyph("back")}<b>标签页1</b><span>标签页2</span><span>标签页3</span>${glyph("next")}${glyph("down")}</div>
      <div class="row colors"><strong>自定义颜色</strong><span class="grow"></span><input type="color" aria-label="自定义颜色" data-form="color" value="${model.color}" ${model.custom?"":"hidden"}>${switcher("customColor",model.custom,"开启自定义颜色")}</div>
      <strong class="tab-label">多标签显示</strong>
      <div>${sections().map((s,i)=>`<div class="tabedit ${i===section?"active":""}" data-tab-pos="${i}" draggable="true"><span class="grip"></span>${txt(s.name,`data-section="${i}" aria-label="标签页${i+1}" maxlength="24"`)}${ib("cloneSection:"+i,"复制标签页","copy")}${ib("dropSection:"+i,"删除标签页","trash")}</div>`).join("")}${btn("newSection","添加标签页","plus","border add-tab")}</div>`;
    else if(selected.length){
      const f=active().fields.find(pick);
      if(!f)return "";
      body=(selected.length>1?`<strong>已选择 ${selected.length} 个字段</strong>`:
        `<strong>${e(f.type)}</strong>`+label("字段名称",txt(f.name,'data-prop="name" maxlength="64"'))+
        label("描述信息",`<textarea data-prop="note">${e(f.note)}</textarea>`)+
        (["radio","check","select","table"].includes(kind[f.type])?
          label(isLine(f)?"子表单列，每行一项":"选项，每行一项",`<textarea data-prop="options">${e(f.options.join("\n"))}</textarea>`):
          label("提示文字",txt(f.placeholder,'data-prop="placeholder"'))))+
        box("必填",f.required,'data-prop="required"')+label("字段宽度",`<select data-prop="wide">${opt({true:"整行",false:"半行"},f.wide)}</select>`)+
        `<div class="row">${ib("up","上移","back")}${ib("down","下移","next")}${btn("clone","复制","copy","link")}${btn("delete","删除","trash","red")}</div>`;
    }else body='<div class="empty-prop">点击选择字段来设置属性；<br>按住“ctrl”或“command”可选择多个字段；<br>按住“shift+首尾字段”可连续选择</div>';
    return seg(["字段属性","表单属性"],propTab,"props","side-tabs")+`<div class="prop-body">${body}</div>`;
  }
  function updateCanvas(focus){
    const offsets=all(".canvas .lines").map(n=>[n.closest(".field").dataset.field,n.scrollLeft]);
    $(".canvas").innerHTML=canvas();$(".properties").innerHTML=designProps();
    for(const [key,left] of offsets)if(left)$(`.canvas [data-field="${key}"] .lines`)?.scrollTo(left,0);
    if(focus)$(`[data-field="${focus}"]`)?.scrollIntoView({block:"nearest"});
  }
  function selectField(key,ev){
    const fs=active().fields.map(f=>f.key);
    if(ev.shiftKey&&fs.includes(selected[0])){
      const range=[fs.indexOf(selected[0]),fs.indexOf(key)].sort((a,b)=>a-b);
      selected=fs.slice(range[0],range[1]+1);
    }else if((ev.ctrlKey||ev.metaKey)&&selected[0]!=="tabs"){
      selected=selected.includes(key)?selected.filter(x=>x!==key):[...selected,key];
    }else selected=[key];
    propTab=0;updateCanvas();$(".card").classList.remove("left-open");$(`[data-field="${key}"]`)?.focus({preventScroll:true});
  }
  function changeDesign(n){
    const ds=n.dataset,value=n.type==="checkbox"?n.checked:n.value;
    if(!ds.prop&&!ds.form&&!ds.section)return;
    snapshot();
    if(ds.form){
      model[ds.form]=value;
      if(ds.form==="color")model.custom=true;
    }else if(ds.section)sections()[+ds.section].name=value.trim()||"未命名";
    else active().fields.filter(pick).forEach(f=>{
      f[ds.prop]=ds.prop==="wide"?value==="true":ds.prop==="options"?value.split("\n").map(s=>s.trim()).filter(Boolean):value;
      if(ds.prop==="name"&&!f.name.trim())f.name="未命名";
    });
    $(".canvas").innerHTML=canvas();
    $(".qtitle").textContent=model.title||"报价管理";
  }
  function insert(type,before,move){
    if(type==="多标签页")return designCmd("newSection");
    if(move===before&&move)return;
    const fs=active().fields;
    snapshot();
    const f=move?fs.splice(fs.findIndex(x=>x.key===move),1)[0]:newField(type);
    fs.splice(before?fs.findIndex(x=>x.key===before):fs.length,0,f);
    selected=[f.key];propTab=0;$(".card").classList.remove("left-open");updateCanvas(f.key);
  }
  function removeSection(i){
    const s=sections()[i];if(sections().length===1)return toast("至少保留一个标签页");
    dialog("删除标签页",hint(`确认删除“${s.name}”及其 ${s.fields.length} 个字段？可用 Ctrl+Z 撤销。`),()=>{
      snapshot();sections().splice(i,1);section=Math.min(section,sections().length-1);updateCanvas();
    },{ok:"删除"});
  }
  function designCmd(cmd,arg,anchor){
    const fs=active().fields,i=+arg;
    if(cmd==="guide")return info("新手引导","从左侧拖动或点击字段加入当前标签页。点击字段修改属性，使用 Ctrl 或 Shift 多选，按 Delete 删除，Ctrl+Z 撤销。保存仅保留在本页设计会话中。");
    if(cmd==="recommend")return menu(anchor,["项目名称","报价要求","客户全称","报价说明","丢标原因"].map(n=>[n,()=>{
      const f=fields().find(x=>x.name===n);
      if(!f)return toast("此项已移除，可从字段回收站恢复");
      section=sections().findIndex(s=>s.fields.includes(f));selected=[f.key];propTab=0;updateCanvas(f.key);
    }]));
    if(cmd==="insert")return insert(arg);
    if(cmd==="section"){section=i;selected=["tabs"];propTab=0;updateCanvas();
      $(".sheet-tabs .on")?.scrollIntoView({block:"nearest",inline:"nearest"});return;}
    if(cmd==="props"){propTab=i;$(".properties").innerHTML=designProps();return;}
    if(cmd==="dropSection")return removeSection(arg==null?section:i);
    if(cmd==="bin"){
      const d=dialog("字段回收站",model.bin.length?model.bin.map(({f},j)=>`<div class="row">${e(f.name)}${btn("restore:"+j,"恢复","","link")}</div>`).join(""):hint("暂无已删除字段"));
      d.addEventListener("click",ev=>{
        const c=ev.target.closest("button")?.dataset.cmd;if(!c?.startsWith("restore:"))return;
        snapshot();
        const [{f,id,pos}]=model.bin.splice(+c.split(":")[1],1);
        section=Math.max(0,sections().findIndex(s=>s.id===id));active().fields.splice(pos,0,f);
        selected=[f.key];propTab=0;d.close();d.remove();updateCanvas(f.key);
      });return;
    }
    if(!["customColor","newSection","cloneSection","delete","clone","up","down"].includes(cmd))return;
    if(["clone","delete","up","down"].includes(cmd)&&!fs.some(pick))return;
    snapshot();
    if(cmd==="customColor"){model.custom=!model.custom;model.color=model.custom?"#198ad0":"#03aba0";}
    if(cmd==="newSection"||cmd==="cloneSection"){
      const next=cmd==="newSection"?{name:"标签页"+(sections().length+1),fields:[]}:copy(sections()[i]);
      next.id=uid();next.fields.forEach(f=>f.key=uid());
      if(cmd==="cloneSection")next.name+=" 副本";
      section=sections().push(next)-1;selected=["tabs"];propTab=0;
    }
    if(cmd==="clone"){
      const clones=fs.filter(pick).map(f=>({...copy(f),key:uid(),name:f.name+" 副本"}));
      fs.splice(fs.findLastIndex(pick)+1,0,...clones);selected=clones.map(f=>f.key);
    }
    if(cmd==="delete"){
      fs.forEach((f,pos)=>{if(pick(f))model.bin.push({f,pos,id:active().id});});
      active().fields=fs.filter(f=>!pick(f));selected=[];
    }
    if(cmd==="up"||cmd==="down"){
      const pos=cmd==="up"?fs.findIndex(pick)-1:fs.findLastIndex(pick)+1;
      const picked=fs.filter(pick);
      if(fs[pos]){const boundary=fs[pos];active().fields=fs.filter(f=>!pick(f));
        const rest=active().fields;rest.splice(rest.indexOf(boundary)+(cmd==="down"?1:0),0,...picked);}
    }
    updateCanvas(selected[0]);
    if(selected[0]==="tabs")$(".sheet-tabs .on")?.scrollIntoView({block:"nearest"});
  }
  function previewForm(record={},onSave){
    const d=dialog(onSave?"添加数据":model.title+" · 预览",
      `<div class="preview-sheet">${model.desc?hint(model.desc):""}${formTabs(0,"previewTab")}${sections().map((s,i)=>`<section ${i?"hidden":""}><h2>${e(s.name)}</h2><div class="fields">${s.fields.map(f=>fieldMarkup(f,true,record)).join("")}</div></section>`).join("")}</div>`,
      onSave?()=>{
        const result={};
        for(const f of fields()){
          const node=$(`[data-field="${f.key}"]`,d);
          const input=$("input,textarea,select",node);
          if(isLine(f))result[f.key]=all("tbody tr",node).map(tr=>all("input",tr).map(x=>x.value));
          else if(input?.type==="checkbox"||input?.multiple)result[f.key]=all("input:checked,option:checked",node).map(n=>n.value);
          else if(input?.type==="radio")result[f.key]=$("input:checked",node)?.value;
          else if(input?.type!=="file")result[f.key]=input?.value||"";
        }
        onSave(result);
      }:null,{cls:"preview",note:hint(onSave?"仅在本页试填，不提交审批或上传文件":"预览数据不会提交或上传"),ok:"保存试填"});
    d.addEventListener("click",ev=>{
      const [key,n]=(ev.target.closest("button")?.dataset.cmd||"").split(":");
      if(key==="previewTab"){
        all(".sheet-tabs button",d).forEach((b,i)=>b.classList.toggle("on",i===+n));
        all("section",d).forEach((s,i)=>s.hidden=i!==+n);
      }
      if(key==="removeLine"||key==="addLine"){
        const body=$("tbody",ev.target.closest(".field"));
        if(key==="removeLine"&&body.rows.length>1)ev.target.closest("tr").remove();
        else if(key==="addLine"){const row=body.rows[0].cloneNode(true);all("input",row).forEach(x=>x.value="");body.append(row);}
        else all("input",body).forEach(x=>x.value="");
        [...body.rows].forEach((row,i)=>row.cells[0].firstChild.nodeValue=i+1);
      }
    });
    d.addEventListener("change",ev=>{
      const n=ev.target;
      if(n.type==="file")$(".upload span",n.parentElement).textContent=[...n.files].map(x=>x.name).join("、");
      if(n.closest("[data-field]")?.dataset.field==="customer"){
        const found=records.find(r=>r.customer===n.value);
        if(found)for(const key of ["customerAlias","owner"]){
          const input=$(`[data-field="${key}"] :is(input,select)`,d);
          if(input&&!input.value)input.value=found[key]||"";
        }
      }
    });
  }

// Both the flow inspector and the group editor share the same permission matrix.
  function matrix(columns,rows){
    return `<div class="matrix-wrap">${findInput("搜索")}<div class="matrix"><table><thead><tr><th>字段</th>${Object.values(columns).map(v=>`<th>${v}</th>`).join("")}</tr></thead><tbody>
      <tr><td>全选</td>${Object.entries(columns).map(([k,v])=>`<td>${box("",false,`data-all="${k}" aria-label="全选${v}"`)}</td>`).join("")}</tr>
      ${rows.map(row=>`<tr data-row="${e(row.key)}"><td>${e(row.name)}</td>${Object.entries(columns).map(([k,v])=>`<td>${row[k]==null?"—":box("",row[k],`data-col="${k}" aria-label="${e(row.name+v)}"`)}</td>`).join("")}</tr>`).join("")}</tbody></table></div></div>`;
  }
  function bindMatrix(parent,update){
    const area=$(".matrix-wrap",parent);if(!area)return;
    const lines=all("[data-row]",area);
    function sync(){
      for(const n of all("[data-all]",area)){
        const col=lines.filter(r=>!r.hidden).map(r=>$(`[data-col="${n.dataset.all}"]`,r)).filter(Boolean);
        n.checked=!!col.length&&col.every(c=>c.checked);
        n.indeterminate=!n.checked&&col.some(c=>c.checked);
      }
    }
    $("input[type=search]",area).oninput=ev=>{
      for(const row of lines)row.hidden=!ui.searchMatch(row.cells[0].textContent,ev.target.value);
      sync();
    };
    area.onchange=ev=>{
      const n=ev.target, key=n.dataset.col||n.dataset.all;
      if(!key)return;
      const results=[];
      for(const r of (n.dataset.all?lines.filter(l=>!l.hidden):[n.closest("tr")])){
        const cell=$(`[data-col="${key}"]`,r);if(!cell)continue;
        cell.checked=n.checked;
        if(n.checked)$('[data-col="view"]',r).checked=true;
        if(!n.checked&&key==="view")all("[data-col]",r).forEach(x=>x.checked=false);
        results.push([r.dataset.row,Object.fromEntries(all("[data-col]",r).map(x=>[x.dataset.col,x.checked]))]);
      }
      sync();update(results);
    };
    sync();
  }
  function makeNode(name,id,owner=""){
    return {id,name,owner,cc:id===1?"报价批准人员指定":"",mode:"常规审批",enabled:id===1,
      permissions:{},operations:id===0?["提交","暂存"]:["同意","退回"],rule:"满足条件时流转",assistant:false};
  }
  let flow={version:3,name:"报价管理",nodes:[...tabs.slice(0,4),"报价批准","项目跟踪","流程结束"].map((name,id)=>
    makeNode(name,id,["","成本核算人员指定","所属业务员","报价批准人员指定","报价批准人员指定","所属业务员",""][id])),
    copies:[makeNode("抄送总经理",7),makeNode("抄送总经理、业务经理",8)],notes:[],draft:false};
  savedFlow=copy(flow);
  const original=copy(flow),allNodes=()=>[...flow.nodes,...flow.copies];
  let nodeIndex=0,flowTab=0,nodeTab=0,zoom=1,mode="chart",tip=true,horizontal=false;
  const node=()=>allNodes()[nodeIndex];
  const typeOf=n=>n.id===0?"start":n.id===6?"end":[7,8].includes(n.id)?"cc":"task";
  function flowRows(){
    const n=node();
    return [{key:"line",name:"未命名"},{key:"tabs",name:"未命名"},...fields().flatMap(f=>[f,...(isLine(f)?f.options.map((v,i)=>({name:"　"+v.replace(/^\*/,""),key:f.key+"_"+i})):[])])].map(f=>{
      let edit=sections()[[0,1,2,3,3,4][n.id]]?.fields.includes(f)&&!f.linked&&!["day","separator"].includes(f.key);
      let view=!!edit||f.key==="tabs"||["code","owner","customerAlias","subject","customer"].includes(f.key);
      return {key:f.key,name:f.name,view,edit:!!edit,brief:["customer","owner","subject"].includes(f.key),...n.permissions[f.key]};
    });
  }

  // Each submission keeps its published version. Editing never changes a running review.
  let graphConfig,graphLoad,diagram=null,shownVersion=3,editing=false,linkFrom="",focusNode="start",focusEdge="",graphScale=1,graphTab=0;
  let savedDiagram="",graphPast=[],graphFuture=[],savingGraph=false;
  let fitDiagram=true;
  let openEditor=initial==="flow"&&new URLSearchParams(location.search).get("editFlow")==="1";
  const changedGraph=()=>editing&&JSON.stringify(diagram)!==savedDiagram;
  const graphMethods={order:"依次流转",condition:"满足条件时流转",manual:"手动选择分支"};
  const graphBack={rules:"按现有退回规则",sales:"商务报价",cost:"成本核算",previous:"上一审批节点（首节点退回商务）"};
  const graphNode=id=>diagram.nodes.find(n=>n.id===id);
  const exits=id=>diagram.edges.filter(a=>a.from===id);
  const newLine=(from,to,name)=>({id:"l"+crypto.randomUUID(),from,to,name,mode:"all",conditions:[]});
  const newStep=(id,type,name,x,y)=>({id,type,name,x,y,mode:"single",method:"order",back:"rules",copies:[],targets:type==="review"?["original"]:[]});
  function baseApproval(){
    return {name:"报价管理",nodes:[newStep("start","start","提交审批",172,54),newStep("review1","review","报价审核",172,208),newStep("end","end","批准报价",172,362)],
      edges:[newLine("start","review1","送审"),newLine("review1","end","通过")]};
  }
  async function graphSettings(){
    if(!graphLoad)graphLoad=readApi("/manage?graph=1").then(data=>{
      graphConfig=data;
      if(!disposed&&page==="flow"&&!editing){
        if(openEditor){
          openEditor=false;
          const model=data.draft||data.versions.find(v=>v.version===data.active)?.graph||baseApproval();
          showGraph(0,model);
        }else showGraph(data.active);
      }
      return data;
    }).catch(err=>{graphLoad=null;throw err;});
    return graphLoad;
  }
  function showGraph(version,model=null){
    shownVersion=version;
    diagram=copy(model||graphConfig.versions.find(v=>v.version===version)?.graph||null);
    editing=!!model;focusNode=diagram?.nodes.find(n=>n.type==="review")?.id||"start";focusEdge=linkFrom="";
    graphPast=[];graphFuture=[];graphTab=0;graphScale=1;fitDiagram=true;
    savedDiagram=JSON.stringify(diagram);
    if(!editing&&page==="flow"){
      const url=new URL(location.href);
      if(url.searchParams.has("editFlow")){
        url.searchParams.delete("editFlow");
        history.replaceState(history.state,"",url);
      }
    }
    if(version===3&&!editing){flow=copy(original);nodeIndex=0;}
    if(page==="flow")redraw();
  }
  function graphLeave(fn){
    if(changedGraph())return dialog("离开设计中版本",hint("尚未保存的流程图修改将丢失。"),fn,{ok:"放弃修改"});
    fn();
  }
  function newGraph(){
    if(graphConfig.draft)return graphLeave(()=>showGraph(0,graphConfig.draft));
    dialog("添加新版本",hint("报价备案、选型、成本核算和商务报价沿用现有流程。在提交审批与批准报价之间编排节点。启用新版本后，审批节点取代原通过后复审规则，人员分派、退回规则和自动化服务继续可用。")+hint("已送审的报价按原版本办理。"),()=>showGraph(0,diagram||baseApproval()),{ok:"开始设计"});
  }
  function versionMenu(b){
    const versions=[...graphConfig.versions.map(v=>v.version),3];
    const choices=versions.map(v=>[`V${v}　${v===graphConfig.active?"已启用":"历史版本"}`,()=>graphLeave(()=>showGraph(v))]);
    if(!editing)choices.unshift([graphConfig.draft?"继续编辑草稿":"添加新版本",newGraph]);
    if(graphConfig.draft||editing)choices.push(["放弃设计中版本",()=>dialog("放弃设计中版本",hint("删除当前流程草稿，已启用的版本不受影响。"),()=>graphConfig.draft?sendGraph("discard"):showGraph(graphConfig.active),{ok:"放弃草稿"})]);
    menu(b,choices);
  }
  async function sendGraph(command){
    if(savingGraph)return false;
    savingGraph=true;
    const card=$(".card");card.inert=true;
    try{
      const result=await commit("/manage",{action:"graph",command,revision:graphConfig.revision,version:shownVersion,graph:diagram});
      if(command==="check"){toast("流程检查通过，节点与连线完整");return;}
      Object.assign(graphConfig,result);
      if(command==="draft"){
        savedDiagram=JSON.stringify(diagram);graphConfig.draft=copy(diagram);
        redraw();toast("已保存流程草稿，启用后用于新送审报价");return;
      }
      if(command==="publish")graphConfig.versions.unshift({version:result.active,graph:copy(diagram)});
      showGraph(result.active);
      toast(command==="discard"?"已放弃草稿":`已启用 V${result.active}，在办审批保持原版本`);
    }finally{card.inert=false;savingGraph=false;}
  }
  function editDiagram(change){
    if(!editing||savingGraph)return;
    graphPast.push(copy(diagram));if(graphPast.length>60)graphPast.shift();graphFuture=[];
    change();redraw();
  }
  function graphUndo(redo){
    const list=redo?graphFuture:graphPast;
    if(!editing||!list.length)return;
    (redo?graphPast:graphFuture).push(diagram);diagram=list.pop();
    if(!graphNode(focusNode))focusNode="start";
    linkFrom=focusEdge="";redraw();
  }
  function selectGraph(id,line="",open=true){
    focusNode=id;focusEdge=line;graphTab=0;
    const panel=$(".card").classList.contains("right-open");
    redraw();
    if(open||panel)$(".card").classList.add("right-open");
    $(".gf-body").scrollTop=0;
  }
  function graphContactOptions(review){
    return review?{original:"本单指定审批人",manager:graphConfig.dynamic.manager,...graphConfig.reviewers,...graphConfig.audiences}:
      {...graphConfig.dynamic,...graphConfig.people,...graphConfig.audiences};
  }
  function editContacts(n,prop){
    const review=n.type==="review"&&prop==="targets", choices=graphContactOptions(review);
    const entries=new Set([...n[prop],...keys(choices)]);
    const d=dialog(review?"选择负责人":"选择抄送人",findInput("搜索成员、部门或角色")+hint(review?"仅有报价审批权且可访问本单的成员能够办理。多人会签需要全部通过，或签由首位办理人决定。":"抄送写入站内消息，查看报价仍受数据权限限制。")+
      `<div class="gf-people">${[...entries].map(k=>box(choices[k]||"已失效，请取消选择",n[prop].includes(k),`value="${e(k)}"`)).join("")}</div>`,d=>{
        const picked=all("input:checked",d).map(el=>el.value);
        if(prop==="targets"&&!picked.length)throw Error("请至少选择一项。");
        if(review&&n.mode==="single"&&picked.length>1)throw Error("请先改为会签或或签，或仅保留一位负责人。");
        editDiagram(()=>{n[prop]=picked;});
      });
    $('input[type=search]',d).oninput=ev=>{for(const item of all(".check",d))item.hidden=!item.textContent.toLowerCase().includes(ev.target.value.trim().toLowerCase());};
  }
  function graphContacts(n,prop,title){
    const options=graphContactOptions(n.type==="review"&&prop==="targets");
    return `<section class="gf-section"><div class="row">${title}<span class="grow"></span>${editing?btn("gfPeople:"+prop,n[prop].length?"修改"+title:"选择"+title,"plus","link"):""}</div>
      <div class="gf-tags">${n[prop].map(k=>`<span>${e(options[k]||"已失效")}</span>`).join("")||hint("暂未选择")}</div></section>`;
  }
  function graphField(name,field,value,choices,max=40){
    const attr=`data-gprop="${field}" ${editing?"":"disabled"}`;
    return label(name,choices?`<select ${attr}>${opt(choices,value)}</select>`:txt(value,`${attr} maxlength="${max}"`));
  }
  function graphInspector(){
    const n=graphNode(focusNode),line=diagram.edges.find(a=>a.id===focusEdge);
    const head=seg([line?"连线属性":"节点属性","流程属性"],graphTab,"gfTab","side-tabs");
    const block=html=>`${head}<div class="prop-body gf-body">${html}</div>`;
    if(graphTab)return block(graphField("流程名称","title",diagram.name,null,60)+hint(`当前生效版本 V${graphConfig.active}。新审批在送审时锁定版本。`)+
      hint("报价备案 → 选型与核算 → 商务报价 → 提交审批。批准后进入正式报价与项目跟踪。")+
      btn("ruleCenter:0","条件分派与退回规则","","outline")+btn("ruleCenter:1","设置自动抄送","","outline")+btn("ruleCenter:2","设置跨表自动化","","outline")+
      (editing?btn("gfLayout","自动排列节点","align","border"):""));
    if(line){
      const endpoints=Object.fromEntries(diagram.nodes.filter(v=>v.id!=="start"&&v!==n).map(v=>[v.id,v.name]));
      const list=exits(n.id),i=list.indexOf(line);
      return block(btn("gfNode:"+n.id,"返回 "+n.name,"back","link gf-return")+graphField("分支名称","name",line.name,null,60)+
        graphField("下一节点","to",line.to,endpoints)+graphField("条件关系","mode",line.mode,{all:"满足所有条件",any:"满足任一条件"})+
        `<div class="gf-conditions">${line.conditions.map((c,i)=>{
          const numeric=graphConfig.numbers.includes(c.field);
          const ops=Object.fromEntries(Object.entries(graphConfig.operators).filter(([k])=>!(numeric?["one","contains"]:["gt","ge","lt","le"]).includes(k)));
          const change=key=>`data-term="${i}" data-cond="${key}" ${editing?"":"disabled"}`;
          return `<div><div class="row"><select aria-label="条件字段" ${change("field")}>${opt(graphConfig.fields,c.field)}</select>${editing?ib("gfRemoveTerm:"+i,"删除条件","trash"):""}</div>
            <div class="row"><select aria-label="比较方式" ${change("op")}>${opt(ops,c.op)}</select>${["empty","filled"].includes(c.op)?"":txt(c.value,`${change("value")} maxlength="300" aria-label="比较值" placeholder="${c.op==="one"?"用逗号分隔":"比较值"}"`)}</div></div>`;
        }).join("")||hint(n.method==="condition"?"无条件时作为最后的默认分支。":"未设置条件时，此分支始终可用。")}</div>`+
        (editing?btn("gfTerm","添加条件","plus","outline")+`<div class="row"><span>流转顺序 ${i+1}/${list.length}</span><span class="grow"></span>${btn("gfMove:-1","上移","","link",i?"":"disabled")}${btn("gfMove:1","下移","","link",i<list.length-1?"":"disabled")}</div>`+btn("gfDropLine","删除连线","trash","red"):""));
    }
    const review=n.type==="review",cc=n.type==="cc",out=exits(n.id);
    const methods=cc?{order:graphMethods.order,condition:graphMethods.condition}:graphMethods;
    return block(graphField("节点名称","name",n.name)+
      (review?graphField("审批方式","mode",n.mode,graphConfig.modes)+hint({single:"指定一位有效负责人办理。",any:"任意负责人提交后进入下一节点。",all:"所有负责人同意后进入下一节点，任一人退回即停止本轮。"}[n.mode]):"")+
      (review||cc?graphContacts(n,"targets",review?"负责人":"抄送人"):"")+
      (review?graphContacts(n,"copies","抄送人")+graphField("退回至","back",n.back,graphBack):"")+
      (n.type==="end"?hint("全部审批通过后，按本轮送审金额生成正式报价。"):graphField("流转方式","method",n.method,methods)+
      hint({order:"沿唯一出线前往下一节点。",condition:"按顺序进入第一个满足条件的分支。",manual:"提交人选择一条可用分支。会签由最后一位通过者选择。"}[n.method])+
      `<section class="gf-section"><div class="row">下一节点<span class="grow"></span>${editing?btn("gfLink","添加连线","plus","link"):""}</div>${out.map((a,i)=>btn("gfEdge:"+a.id,`${i+1}. ${a.name} → ${graphNode(a.to).name}`,"","gf-exit")).join("")||hint("请连接下一节点")}</section>`)+
      (editing&&(review||cc)?btn("gfDrop","删除节点","trash","red"):""));
  }
  function graphGeometry(a,lanes){
    const s=graphNode(a.from),t=graphNode(a.to);
    const vertical=t.y-s.y>=92;
    if(vertical){
      const x=s.x+94,u=t.x+94,y=s.y+54,v=t.y,mid=(y+v)/2;
      // Route long bypasses down the side, outside any intermediate node.
const obstacles=diagram.nodes.filter(n=>n!==s&&n!==t&&n.y>y&&n.y+54<v&&
        n.x<=Math.max(x,u)+25&&n.x+188>=Math.min(x,u)-25);
      if(obstacles.length){
        let lane=0;
        while(lanes[lane]?.some(([a,b])=>b>=y&&a<=v))lane++;
        (lanes[lane]??=[]).push([y,v]);
        const offset=168+124*Math.floor(lane/2),right=lane%2===0;
        const centers=[x,u,...obstacles.map(n=>n.x+94)];
        const side=right?Math.max(...centers)+offset:Math.min(...centers)-offset;
        const x2=side<64?Math.max(...centers)+offset+124:side;
        const dir=x2>x?1:-1;
        return [`M${x+dir*35} ${y} V${y+26} H${x2} V${v-26} H${u+dir*35} V${v-4}`,x2,mid];
      }
      return [`M${x} ${y} C${x} ${mid+12},${u} ${mid-12},${u} ${v-4}`,(x+u)/2,mid];
    }
    const right=t.x>s.x,x=s.x+(right?188:0),y=s.y+27,u=t.x+(right?-4:192),v=t.y+27;
    if(Math.abs(t.x-s.x)>205)return [`M${x} ${y} H${(x+u)/2} V${v} H${u}`,(x+u)/2,(y+v)/2];
    const side=Math.max(s.x,t.x)+244;
    return [`M${s.x+188} ${y} H${side} V${v} H${t.x+192}`,side,(y+v)/2];
  }
  function graphLines(){
    const lanes=[],links=diagram.edges.map(a=>[a,...graphGeometry(a,lanes)]);
    return `<svg aria-hidden="true" width="100%" height="100%"><defs><marker id="gfArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="#718398"/></marker></defs>${links.map(([a,path])=>
      `<g data-cmd="gfEdge:${a.id}" class="${a.id===focusEdge?"on":""}"><path d="${path}" marker-end="url(#gfArrow)"/><path d="${path}" stroke="transparent" stroke-width="18"/></g>`).join("")}</svg>`+
      links.map(([a,,x,y])=>btn("gfEdge:"+a.id,a.name+(a.conditions.length?" · "+a.conditions.length+" 条件":""),"","gf-edge"+(a.id===focusEdge?" on":""),
        `style="left:${x}px;top:${y}px" title="${e(graphNode(a.from).name+" → "+graphNode(a.to).name+" · "+a.name)}"`)).join("");
  }
  function graphPage(){
    const w=Math.max(...diagram.nodes.map(v=>v.x+360)),h=Math.max(...diagram.nodes.map(v=>v.y+152));
    const mark=editing?`V${(graphConfig.versions[0]?.version||3)+1} · ${changedGraph()||!graphConfig.draft?"未保存":"设计中"}`:`V${shownVersion} · ${shownVersion===graphConfig.active?"已启用":"历史版本"}`;
    return `<div class="toolbar flow-tools gf-tools"><div class="mini-tools">${ib("side:right","节点属性栏","columns")}</div>
      ${editing?`${ib("gfUndo","撤销","undo")}${ib("gfRedo","重做","undo","flip")}<i></i>${btn("gfAdd:review","审批节点","plus")}${btn("gfAdd:cc","抄送节点","plus")}${btn("gfLink",linkFrom?"取消连线":"连线","share",linkFrom?"on":"")}${ib("gfLayout","自动排列节点","align")}`:""}
      <span class="grow"></span>${btn("ruleCenter:0","分支与抄送","","outline")}${btn("version",mark,"","version"+(editing||shownVersion!==graphConfig.active?" draft":""))}
      ${editing?btn("gfCheck","检查流程","","border")+btn("save","保存草稿","","outline")+btn("gfPublish","启用版本","","solid"):
        (shownVersion!==graphConfig.active?btn("gfActivate","启用此版本","","outline"):"")+btn("newVersion",graphConfig.draft?"继续编辑草稿":"添加新版本","plus","solid")}</div>
      <div class="split workflow gf-work"><div class="workarea">
        <div class="gf-status" role="status">${linkFrom?`从「${e(graphNode(linkFrom).name)}」连线，请选择目标节点。${btn("gfCancel","取消","","link")}`:
         `<span>${e(diagram.name)}</span> · ${editing?"点击节点或连线设置属性，拖动节点排版":"当前启用 V"+graphConfig.active+"，已送审报价按原版本办理"}`}</div>
        <div class="flow-canvas"><div class="chartbox" style="width:${w*graphScale}px;height:${h*graphScale}px">
          <div class="chart gf-diagram ${editing?"editable":""}" style="transform:scale(${graphScale});width:${w}px;height:${h}px">
          <div class="gf-links">${graphLines()}</div>${diagram.nodes.map(n=>`<button type="button" data-step="${n.id}" data-cmd="gfNode:${n.id}" class="node ${n.type} ${focusNode===n.id&&!focusEdge?"active":""} ${linkFrom&&linkFrom!==n.id&&n.id!=="start"?"destination":""}" style="top:${n.y}px;left:${n.x}px" title="${e(n.name)}">
            <i>${glyph({start:"play",end:"stop",review:"clock",cc:"send"}[n.type])}</i><span><strong>${e(n.name)}</strong><small>${n.type==="review"?graphConfig.modes[n.mode]+" · ":n.type==="cc"?"自动抄送 · ":""}${n.type==="end"?"生成正式报价":graphMethods[n.method]}</small></span></button>`).join("")}</div>
        </div></div>
        <div class="zoom"><div>${ib("gfZoom:-1","缩小","minus")}${btn("gfZoom:0",Math.round(graphScale*100)+"%")}${ib("gfZoom:1","放大","plus")}</div>${ib("gfFit","定位画布","target","border")}</div>
      </div><aside class="inspector">${graphInspector()}</aside></div>`;
  }
  function graphCenter(){
    const el=$(`[data-step="${focusNode}"]`);
    if(el)el.scrollIntoView({block:"center",inline:"center",behavior:"instant"});
  }
  function arrangeGraph(){
    const depth=new Map([["start",0]]),rows=new Map(),pending=new Set(diagram.nodes.map(n=>n.id));
    // Longest predecessor determines the row. A cyclic draft can still be repaired.
    for(const n of diagram.nodes){
      for(const id of pending){
        const parents=diagram.edges.filter(a=>a.to===id).map(a=>a.from);
        if(id==="start"||parents.every(k=>depth.has(k))){
          if(id!=="start")depth.set(id,Math.max(0,...parents.map(k=>depth.get(k)))+1);
          pending.delete(id);
        }
      }
      if(!pending.size)break;
    }
    for(const n of diagram.nodes){
      const row=depth.get(n.id)??depth.size;if(!rows.has(row))rows.set(row,[]);
      rows.get(row).push(n);
    }
    const count=Math.max(...Array.from(rows.values(),list=>list.length));
    for(const [r,list] of rows)list.forEach((n,i)=>{n.x=(count===1?172:60)+224*i+112*(count-list.length);n.y=54+154*r;});
  }
  function addGraphNode(type){
    const from=graphNode(focusNode),out=exits(from.id);
    const id="n"+crypto.randomUUID(),name=type==="cc"?"自动抄送":"审批节点";
    const n=newStep(id,type,name+(1+diagram.nodes.filter(n=>n.type===type).length),0,0);
    editDiagram(()=>{
      diagram.nodes.push(n);
      if(from.type!=="end"){
        const edge=out.find(a=>a.id===focusEdge)||(out.length===1&&from.method==="order"?out[0]:null);
        if(edge){
          diagram.edges.push(newLine(id,edge.to,type==="cc"?"已抄送":"通过"));edge.to=id;
        }else{
          if(out.length&&from.method==="order")from.method=from.type==="cc"?"condition":"manual";
          diagram.edges.push(newLine(from.id,id,n.name));
        }
      }
      focusNode=id;focusEdge=linkFrom="";graphTab=0;arrangeGraph();
    });
    graphCenter();
  }
  function graphJoin(id){
    const from=graphNode(linkFrom);
    if(id==="start"||id===linkFrom||exits(linkFrom).some(a=>a.to===id))return toast("请连接其他目标节点，不能重复连线或返回起点。");
    const line=newLine(linkFrom,id,graphNode(id).name);
    editDiagram(()=>{
      if(exits(linkFrom).length&&from.method==="order")from.method=from.type==="cc"?"condition":"manual";
      diagram.edges.push(line);focusNode=linkFrom;linkFrom="";focusEdge=line.id;graphTab=0;
    });
  }
  function fitGraph(){
    const canvas=$(".gf-work .flow-canvas");
    if(!canvas||!fitDiagram||!canvas.clientWidth)return;
    const board=$(".gf-diagram"),parent=board.parentElement;
    const labels=all(".gf-edge"),positions=[...diagram.nodes.map(n=>[n.x,n.x+188]),...labels.map(b=>[b.offsetLeft-b.offsetWidth/2,b.offsetLeft+b.offsetWidth/2])];
    const left=Math.min(...positions.map(p=>p[0])),right=Math.max(...positions.map(p=>p[1]));
    graphScale=Math.min(1,Math.max(.65,(canvas.clientWidth-32)/(right-left)));
    board.style.transform="scale("+graphScale+")";
    parent.style.width=Math.max(right+16,board.offsetWidth)*graphScale+"px";
    parent.style.height=board.offsetHeight*graphScale+"px";
    canvas.scrollLeft=(left+right)*graphScale/2-canvas.clientWidth/2;
    $('[data-cmd="gfZoom:0"]').textContent=Math.round(graphScale*100)+"%";
  }
  function bindGraph(){
    fitGraph();
    if(!editing)return;
    const inspector=$(".gf-body");
    inspector.onchange=ev=>{
      const el=ev.target,{gprop,cond,term}=el.dataset;
      if(!gprop&&!cond)return;
      const obj=diagram.edges.find(a=>a.id===focusEdge)||graphNode(focusNode),v=el.value.trim();
      if(["name","title"].includes(gprop)&&!v){el.value=gprop==="title"?diagram.name:obj.name;return toast("名称不能为空");}
      if(gprop==="to"&&exits(obj.from).some(a=>a!==obj&&a.to===v)){el.value=obj.to;return toast("已有此连线");}
      rememberChange();
      if(cond){
        const test=obj.conditions[+term];test[cond]=v;
        if(cond==="field"){test.op="eq";test.value="";}
        if(["empty","filled"].includes(test.op))test.value="";
      }else if(gprop==="title")diagram.name=v;
      else obj[gprop]=v;
      // Keep the clicked control alive between blur and click.
      if(el.tagName==="SELECT")redraw();
      else{
        if(gprop==="name"){
          if(focusEdge)$(".gf-links").innerHTML=graphLines();
          else $(`[data-step="${focusNode}"] strong`).textContent=v;
        }
        if(gprop==="title"&&$(".gf-status span"))$(".gf-status span").textContent=v;
        const badge=$(".gf-tools .version");badge.textContent=badge.textContent.replace("设计中","未保存");
      }
      function rememberChange(){graphPast.push(copy(diagram));if(graphPast.length>60)graphPast.shift();graphFuture=[];}
    };
    for(const el of all("[data-step]")){
      el.onpointerdown=ev=>{
        if(ev.button!==0||linkFrom)return;
        const n=graphNode(el.dataset.step),{x,y}=n,startX=ev.clientX,startY=ev.clientY;
        let moved=false;
        el.setPointerCapture(ev.pointerId);
        el.onpointermove=p=>{
          if(!moved&&Math.hypot(p.clientX-startX,p.clientY-startY)<5)return;
          moved=true;
          const bound=v=>Math.max(8,Math.min(9900,Math.round(v)));
          n.x=bound(x+(p.clientX-startX)/graphScale);n.y=bound(y+(p.clientY-startY)/graphScale);
          el.style.left=n.x+"px";el.style.top=n.y+"px";$(".gf-links").innerHTML=graphLines();
        };
        el.onpointerup=el.onpointercancel=p=>{
          el.onpointermove=el.onpointerup=el.onpointercancel=null;
          if(!moved)return;
          const pos={x:n.x,y:n.y};n.x=x;n.y=y;
          if(p.type==="pointercancel")return redraw();
          focusNode=n.id;focusEdge="";editDiagram(()=>Object.assign(n,pos));
        };
      };
    }
  }
  async function graphCommand(cmd,key,b){
    try{
      if(savingGraph)return;
      if(!graphConfig)await graphSettings();
      if(cmd==="newVersion")return newGraph();
      if(cmd==="version")return versionMenu(b.isConnected?b:$('[data-cmd="version"]'));
      if(cmd==="gfActivate"||cmd==="gfPublish")return dialog("启用流程版本",hint("只对后续送审生效。在办单继续使用原版本。启用时将校验所有节点、审批人和连线。"),
        ()=>sendGraph(cmd==="gfPublish"?"publish":"activate"),{ok:"确认启用"});
      if(!diagram)return;
      const n=graphNode(focusNode),line=diagram.edges.find(a=>a.id===focusEdge);
      if(cmd==="gfTab"){graphTab=+key;redraw();$(".card").classList.add("right-open");return;}
      if(cmd==="gfNode")return linkFrom?graphJoin(key):selectGraph(key);
      if(cmd==="gfEdge"){linkFrom="";return selectGraph(diagram.edges.find(a=>a.id===key).from,key);}
      if(cmd==="gfFit"){fitDiagram=true;graphCenter();fitGraph();return;}
      if(cmd==="gfZoom"){fitDiagram=false;graphScale=+key?Math.min(2,Math.max(.5,graphScale+.1)):1;redraw();return graphCenter();}
      if(!editing)return;
      if(cmd==="gfUndo"||cmd==="gfRedo")return graphUndo(cmd==="gfRedo");
      if(cmd==="gfLayout"){editDiagram(arrangeGraph);return graphCenter();}
      if(cmd==="gfAdd")return addGraphNode(key);
      if(cmd==="gfCheck"||cmd==="save")return await sendGraph(cmd==="save"?"draft":"check");
      if(cmd==="gfCancel"||cmd==="gfLink"){
        if(n.type==="end")return toast("请先选择有出线的起始节点");
        linkFrom=linkFrom||cmd==="gfCancel"?"":n.id;focusEdge="";
        $(".card").classList.remove("right-open");return redraw();
      }
      if(cmd==="gfPeople")return editContacts(n,key);
      if(cmd==="gfMove"){
        const list=exits(n.id),target=list[list.indexOf(line)+Number(key)];
        if(!target)return;
        return editDiagram(()=>{const edges=diagram.edges,i=edges.indexOf(line),j=edges.indexOf(target);[edges[i],edges[j]]=[edges[j],edges[i]];});
      }
      if(cmd==="gfTerm")return editDiagram(()=>{
        line.conditions.push({field:"amount",op:"ge",value:""});
        if(n.method==="order")n.method="condition";
      });
      if(cmd==="gfRemoveTerm")return editDiagram(()=>line.conditions.splice(+key,1));
      if(cmd==="gfDropLine")return editDiagram(()=>{diagram.edges=diagram.edges.filter(a=>a!==line);focusEdge="";});
      if(cmd==="gfDrop"&&["review","cc"].includes(n.type)){
        const out=exits(n.id),inc=diagram.edges.filter(a=>a.to===n.id);
        const bridge=out.length===1&&inc.length===1&&!out[0].conditions.length&&inc[0].from!==out[0].to&&!exits(inc[0].from).some(a=>a.to===out[0].to);
        return dialog("删除节点",hint(`移除「${n.name}」${bridge?"并接通前后节点。":"和关联连线，请重新检查各条分支。"}可用撤销恢复。`),()=>editDiagram(()=>{
          if(bridge)inc[0].to=out[0].to;
          diagram.edges=diagram.edges.filter(a=>a.from!==n.id&&a.to!==n.id);diagram.nodes=diagram.nodes.filter(v=>v!==n);
          focusNode=inc[0]?.from||"start";focusEdge=linkFrom="";graphTab=0;
        }),{ok:"删除节点"});
      }
    }catch(err){toast(err.message);}
  }
  function flowPage(){
    if(diagram)return graphPage();
    return `<div class="toolbar flow-tools"><div class="mini-tools">${ib("side:right","节点属性栏","columns")}</div>
      ${ib("undo","撤销","undo")}${ib("redo","重做","undo","flip")}<i></i>${ib("orient:0","纵向排列","align")}${ib("orient:1","横向排列","align","rotate")}<i></i>${ib("shortcuts","快捷键","keyboard")}
      <span class="grow"></span>${btn("ruleCenter:0","分支与抄送","","outline")}${btn("version",`流程版本（V3${graphConfig?.active>3?" · 历史":""}）`,"",flow.draft?"version draft":"version")}${ib("notes","流程批注","comment")}${ib("download","导出节点清单","upload")}
      ${btn("preview","预览","","outline")}${btn("test","测试","","outline")}${graphConfig?.active>3?btn("gfActivate","启用此版本","","outline"):""}${btn("newVersion",graphConfig?.draft?"继续编辑草稿":"添加新版本","plus","solid")}</div>
      <div class="split workflow"><div class="workarea"><div class="flow-canvas">${chart()}</div>
        <div class="view-tools">${ib("list","节点列表","lines",mode==="list"?"on":"")}${ib("chart","流程图","org",mode==="chart"?"on":"")}</div>
        ${tip&&!flow.draft?`<div class="warning">${glyph("warn")}<div>V3 为原报价流程，点击连线查看分派规则。<br>调整审批节点、会签或手动分支请${btn("newVersion",graphConfig?.draft?"继续编辑草稿":"添加新版本","","link")}。</div>${ib("hideTip","关闭提示","x")}</div>`:""}
        <div class="routing-status" aria-live="polite"></div>
        <div class="zoom"><div>${ib("zoom:-1","缩小","minus")}${btn("zoom:0",Math.round(zoom*100)+"%")}${ib("zoom:1","放大","plus")}</div>${ib("center","定位画布","target","border")}</div></div>
        <aside class="inspector">${inspector()}</aside></div>`;
  }
  function chart(preview=false){
    const nodes=flow.nodes;
    if(mode==="list"&&!preview)return `<div class="node-list">${allNodes().map((n,i)=>btn("node:"+i,n.name,"",i===nodeIndex?"on":"")).join("")}</div>`;
    const h=horizontal,compact=!preview&&!h&&innerWidth<=660;
    const w=h?nodes.length*198+50:compact?420:720,height=h?420:64*nodes.length+48;
    const pos=nodes.map((_,i)=>h?[24+i*198,90]:[compact?16:302,20+i*64]);
    const audit=nodes.findIndex(n=>n.id===3),cc=Math.max(0,audit);
    pos.push(h?[pos[cc][0],220]:[compact?243:531,pos[cc][1]]);
    pos.push(h?[pos[0][0],220]:[compact?243:531,pos[0][1]]);
    function line(d,kind="gray",link="",caption=""){
      const visible=`<path d="${d}" fill="none" stroke="var(--${kind})" stroke-width="1.5" marker-end="url(#${preview?"p":""}${kind})"/>`;
      if(preview||!link)return visible;
      const xy=d.match(/^M([\d.]+) ([\d.]+)([hv])([\d.]+)$/);
      const hit=xy?`<rect x="${+xy[1]+(xy[3]==="h"?+xy[4]/2:0)-7}" y="${+xy[2]+(xy[3]==="v"?+xy[4]/2:0)-7}" width="14" height="14" fill="transparent"/>`:"";
      return `<g tabindex="0" role="button" aria-label="${e(caption)}" class="route-link" data-cmd="edge:${link}">
        <title>${e(caption)}</title>${visible}${hit}<path d="${d}" fill="none" stroke="transparent" stroke-width="12" pointer-events="stroke"/></g>`;
    }
    const main={0:["create-costing","备案后分派核算"],1:["cost-cc","完成核算后抄送"],2:["submit-reviewer","提交审批条件"],
      3:["approve-second","审核通过后转复审"],4:["approve-cc","最终批准后抄送"],5:["dispatch-cc","登记发出后抄送"]};
    let lines=nodes.slice(0,-1).map((n,i)=>{
      const [x,y]=pos[i];return line(h?`M${x+160} ${y+20}h36`:`M${x+80} ${y+40}v22`,[3,4].includes(n.id)?"purple":nodeIndex===i?"blue":"gray",...main[n.id]||[]);
    }).join("");
    const [startX,startY]=pos[0];
    lines+=line(h?`M${startX+80} ${startY+40}v88`:`M${startX+160} ${startY+20}h67`,"purple","create-cc","备案后自动抄送");
    if(audit>=0){
      const [x,y]=pos[cc];
      lines+=line(h?`M${x+80} ${y+40}v88`:`M${x+160} ${y+20}h67`,"purple","second-cc","进入复审后抄送");
      for(const [from,to,offset,action,caption] of [[3,1,36,"recheck","审核退回核算"],[3,2,18,"revise","审核退回商务报价"],
                                                  [4,3,52,"backReview","批准退回审核"]]){
        const a=nodes.findIndex(n=>n.id===from),b=nodes.findIndex(n=>n.id===to);
        if(a<0||b<0)continue;
        const [x1,y1]=pos[a],[x2,y2]=pos[b];
        lines+=line(h?`M${x1+80} ${y1}v-${offset}H${x2+80}v${offset-2}`:
          `M${x1+160} ${y1+28}h${offset-8}q8 0 8 -8V${y2+28}q0 -8 -8 -8H${x2+162}`,"purple",(from===4?"sendBack-":"reject-")+action,caption);
      }
    }
    const scale=preview?1:zoom*(compact?Math.min(1,(innerWidth-12)/w):1);
    return `<div class="chartbox" style="width:${w*scale}px;height:${height*scale}px"><div class="chart" style="width:${w}px;height:${height}px;transform:scale(${scale})">
      <svg width="${w}" height="${height}" ${preview?'aria-hidden="true"':'role="group" aria-label="流程连线"'}><defs>${["gray","blue","purple"].map(c=>`<marker id="${preview?"p":""}${c}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10Z" fill="var(--${c})"/></marker>`).join("")}</defs>${lines}</svg>
      ${allNodes().map((n,i)=>{
        const type=typeOf(n), [x,y]=pos[i];
        return `<button class="node ${type} ${i===nodeIndex?"active":""}" data-cmd="node:${i}" style="left:${x}px;top:${y}px" title="${e(n.name)}" aria-pressed="${i===nodeIndex}">
          <i>${glyph({start:"play",end:"stop",task:"clock",cc:"send"}[type])}</i><span>${e(n.name)}</span>${i===nodeIndex&&type==="task"?glyph("edit"):""}</button>`;
      }).join("")}</div></div>`;
  }
  function inspector(){
    const n=node(),tabs=seg(["节点属性","流程属性"],flowTab,"flowTab","side-tabs");
    if(flowTab)return tabs+`<div class="prop-body">${label("流程名称",txt(flow.name,'data-flow="name" maxlength="30"'))}
      <div class="row">流程版本 ${btn("version",`V${flow.version} · ${graphConfig?.active>3?"历史版本":"已启用"}`,"","link")}</div>
      ${box("允许发起人撤回",flow.withdraw,'data-flow="withdraw"')}${box("结束时通知发起人",flow.notify,'data-flow="notify"')}
      ${btn("newVersion","添加新版本","plus","outline")}${btn("revert","恢复已保存版本","undo","border")}${hint("新版本可编排送审后的实际审批路径。当前页面仅供预览。")}</div>`;
    const type=typeOf(n);

    return tabs+`<div class="prop-body">
      <label class="prop"><span><b class="req">*</b>节点名称<small class="muted">节点ID：${n.id}</small></span>${txt(n.name,'data-node="name" disabled maxlength="16"')}</label>
      ${type==="task"?`<div class="prop"><span><b class="req">*</b>节点负责人</span><select aria-label="审批方式" disabled data-node="mode">${listOptions(["常规审批","会签","或签"],n.mode)}</select>${hint(n.owner||"按生效分派规则执行")}</div>
        <div>${btn("ruleCenter:1","设置自动抄送","","link")}</div>
        <div>${btn("ruleCenter:2","设置跨表自动化","","link")}</div><div class="row">AI 流程助手 <small>Beta</small><span class="grow"></span>${switcher("assistant",n.assistant,"AI 流程助手")}</div>`:""}
      ${type==="cc"?`<div>${btn("ruleCenter:1","设置自动抄送","","link")}</div>`:""}
      ${seg(["字段权限","节点操作","流转规则"],nodeTab,"nodeTab")}
      ${nodeTab===0?matrix({view:"可见",edit:"可编辑",brief:"简报"},flowRows()):nodeTab===1?
        `<div class="node-options">${(type==="start"?["提交","暂存","撤回"]:["同意","退回","转交","加签","结束流程"]).map(x=>box(x,n.operations.includes(x),`data-operation="${x}"`)).join("")}</div>`:
        `<div>${btn("ruleCenter:0","设置条件分支","","link")}${label("流转方式",`<select disabled data-node="rule">${listOptions(["满足条件时流转","依次流转","手动选择分支"],n.rule)}</select>`)}
        ${hint("下一节点　"+(flow.nodes[nodeIndex+1]?.name||"流程结束"))}${[3,4].includes(n.id)?hint("退回至　"+flow.nodes.find(f=>f.id===n.id-2)?.name):""}</div>`}
      ${btn("newVersion",graphConfig?.draft?"继续编辑草稿":"编排审批流程","plus","outline")}</div>`;
  }
  window.addEventListener("resize",()=>{
    const canvas=$(".flow-canvas");
    if(diagram)return fitGraph();
    if(!canvas||mode!=="chart")return;
    canvas.innerHTML=chart();
    if(!horizontal)canvas.scrollLeft=(canvas.scrollWidth-canvas.clientWidth)/2;
  },{signal:ctl.signal});
  let activeRules;
  function showRoutingStatus(){
    const panel=$(".routing-status");
    if(!panel||!activeRules)return;
    const items=activeRules.rules.filter(r=>r.enabled);
    const cc=items.filter(r=>r.op==="cc").length,cross=items.filter(r=>activeRules.cross.includes(r.op)).length;
    panel.innerHTML='<strong>实际生效</strong>'+btn("ruleCenter:0","条件分支 "+(items.length-cc-cross),"","link")+
      btn("ruleCenter:1","自动抄送 "+cc,"","link")+btn("ruleCenter:2","跨表自动化 "+cross,"","link");
  }
  function initFlow(){
    if(!graphConfig)graphSettings().catch(err=>toast(err.message));
    if(diagram)return bindGraph();
    if(activeRules)showRoutingStatus();
    else readApi("/manage?rules=1").then(data=>{
      if(!disposed&&!activeRules){activeRules=data;showRoutingStatus();}
    }).catch(err=>{if($(".routing-status"))$(".routing-status").textContent=err.message;});
    $(".flow-canvas").onkeydown=ev=>{
      const link=ev.target.closest(".route-link");
      if(link&&["Enter"," "].includes(ev.key)){ev.preventDefault();ev.stopPropagation();openEdge(link.dataset.cmd.split(":")[1]);}
    };
    bindMatrix($(".inspector"),rows=>{
      snapshot();
      for(const [key,permissions] of rows)node().permissions[key]=permissions;
    });
  }
  function flowChange(input){
    const {operation,node:attr,flow:prop}=input.dataset;
    if(!attr&&!prop&&!operation)return;
    snapshot();
    if(operation){
      const ops=node().operations;node().operations=input.checked?[...ops,operation]:ops.filter(k=>k!==operation);
    }else{
      const target=attr?node():flow;
      target[attr||prop]=input.type==="checkbox"?input.checked:input.value.trim()||"未命名";
      if(attr==="name")$(".flow-canvas").innerHTML=chart();
      if(attr==="enabled")redraw();
    }
  }
  function simulate(){
    let step=0;
    const d=dialog("流程测试","",null,{cls:"simulation",note:btn("ruleCenter:0","测试生效规则","","link")});
    const draw=()=>{
      const n=flow.nodes[step];
      $(".dbody",d).innerHTML=`<strong>${step+1} / ${flow.nodes.length}　${e(n.name)}</strong>${hint(n.owner?"负责人　"+n.owner:"模拟运行，不发送待办或通知")}
        ${hint(flow.nodes.map(f=>f.name).join(" → "))}<div class="row">${step?btn("last","退回","","border"):""}
          ${btn("forward",step===flow.nodes.length-1?"重新测试":"下一节点","","solid")}</div>`;
    };
    d.addEventListener("click",ev=>{
      const cmd=ev.target.dataset.cmd;
      if(["last","forward"].includes(cmd)){step=(step+(cmd==="last"?-1:1))%flow.nodes.length;draw();}
    });draw();
  }
  function flowCmd(cmd,arg,b){
    const i=+arg;
    if(cmd==="preview"){
      const d=dialog("流程预览",chart(true),null,{cls:"preview"});
      $(".dbody",d).onclick=ev=>{
        const n=ev.target.closest(".node");if(!n)return;
        d.close();d.remove();flowCmd("node",n.dataset.cmd.split(":")[1]);
      };return;
    }
    if(cmd==="test")return simulate();

    if(cmd==="notes")return dialog("流程批注",flow.notes.map(hint).join("")+'<textarea aria-label="批注" placeholder="输入批注"></textarea>',d=>{
      const text=$("textarea",d).value.trim();if(text){snapshot();flow.notes.push(text);toast("已添加到本页批注");}
    });
    if(cmd==="download")return download("报价流程.html",`<!doctype html><meta charset="utf-8"><title>报价流程</title><ol>${flow.nodes.map(n=>`<li>${e(n.name)}　${e(n.owner)}</li>`).join("")}</ol><p>${flow.copies.map(n=>e(n.name)).join("　")}</p>`,"text/html");
    if(cmd==="shortcuts")return info("快捷键","Ctrl + Z　撤销\nCtrl + Y　重做\nCtrl + S　保存设计中版本的草稿\nEsc　关闭弹窗");

    if(cmd==="assistant")return info("AI 流程助手","当前未连接外部 AI 服务。条件分支、自动抄送和跨表自动化可在本地独立运行。");
    if(cmd==="node"){nodeIndex=i;flowTab=nodeTab=0;}
    if(cmd==="flowTab")flowTab=i;
    if(cmd==="nodeTab")nodeTab=i;
    if(cmd==="zoom")zoom=i?Math.min(1.8,Math.max(.5,zoom+i*.1)):1;
    if(cmd==="center"){zoom=1;$(".flow-canvas").scrollTo(0,0);}
    if(cmd==="orient"){horizontal=!!i;mode="chart";}
    if(cmd==="chart"||cmd==="list")mode=cmd;
    if(cmd==="hideTip")tip=false;
    redraw();
    if(cmd==="node"){
      $(".inspector .prop-body").scrollTop=0;
      if(innerWidth<=980)$(".card").classList.add("right-open");
    }
    if(cmd==="center"||cmd==="orient")$(".node.active")?.scrollIntoView({block:"center",inline:"center"});
  }

let pubTab=0;
  const pref=()=>live().settings.quotes;
  const viewOptions=()=>Object.fromEntries(Object.entries(def().fields).filter(([,f])=>!f.detailOnly).map(([k,f])=>[k,f.name]));
  const reasonField=()=>label("变更原因",'<input name="reason" maxlength="250" placeholder="填写本次变更的原因">');
  function reasonText(d){
    const text=$("[name=reason]",d).value.trim();
    if(!text)throw new Error("请填写变更原因。");
    return text;
  }
  async function configure(data,reason="",message="已保存"){
    const previous=context().data;
    busy=true;
    try{
      const payload=await ui.submit({revision:previous.revision,action:"businessGroup",data:{module:"quotes",...data},reason});
      if(!payload||disposed||context().data!==previous)return false;
      ui.apply(payload);
      setTimeout(()=>{if(!disposed)toast(message);},0);
    }finally{busy=false;}
  }
  function multiRule(){
    const current=pref().merged;
    dialog("配置合并权限",hint("成员属于多个权限组时，可切换权限组分别查看。")+
      [true,false].map(v=>`<label class="rule-choice"><input type="radio" name="merge" value="${+v}" ${v===current?"checked":""}>
        <span>${v?"提供":"不提供"}“全部有权限的数据”<small>${v?"可合并查看各权限组内本人有权查看的报价。":"默认进入排在最前的有效权限组，每次查看一个组。"}</small></span></label>`).join("")+
      reasonField(),d=>{
        const merged=$("[name=merge]:checked",d).value==="1";
        if(current===merged)return;
        return configure({mode:"merge",merged},reasonText(d),"已更新成员查看规则");
      });
  }
  function bulkToggle(enable){
    const list=groups().filter(g=>enable?!g.enabled&&g.publishedAudience:g.enabled);
    if(!list.length)return toast(enable?"没有可启用的已发布权限组":"没有启用中的权限组");
    const title=enable?"启用全部":"停用全部";
    const content=hint(enable?"恢复以下权限组的已发布版本。草稿、过期组和没有已核实成员的组将保留原状。":"停用后，以下成员将立即失去对应权限组的授权。")+
      list.map(g=>{
        const ids=enable?g.publishedReady:g.effective;
        return `<div class="verify-group"><strong>${e(g.published.name)} · ${ids.length} 人</strong>${hint(ids.map(k=>ui.nameOf(ui.person(k))).join("、")||"无生效成员")}</div>`;
      }).join("")+reasonField();
    const data=enable?{mode:"enableAll",audiences:Object.fromEntries(list.map(g=>[g.key,g.publishedAudience]))}:{mode:"disableAll"};
    dialog(title,content,d=>configure(data,reasonText(d),`已${enable?"启用":"停用"} ${list.length} 个权限组`),{ok:"确认"+title});
  }
  function reorderGroups(from,to){
    const list=groups();
    if(Number.isInteger(from)&&Number.isInteger(to))list.splice(to,0,list.splice(from,1)[0]);
    const d=dialog("权限组排序",hint("拖动权限组或使用上下移动按钮。成员切换权限组时将使用此顺序。")+'<div class="sort-list"></div>',()=>{
      const order=list.map(g=>g.key);
      if(order.join()===pref().order.join())return;
      return configure({mode:"order",order});
    });
    const root=$(".sort-list",d);
    let moving;
    function move(i,j){
      if(j<0||j>=list.length||i===j)return;
      list.splice(j,0,list.splice(i,1)[0]);d.modified=true;draw();
      $(`[data-pos="${j}"] button:not([disabled])`,root)?.focus();
    }
    function draw(){
      root.innerHTML=list.map((g,i)=>`<div class="row" draggable="true" data-pos="${i}"><span>⠿　${e(spec(g).name)}</span><span class="grow"></span>${btn("up","上移","","link",i===0?"disabled":"")}${btn("down","下移","","link",i===list.length-1?"disabled":"")}</div>`).join("");
    }
    root.ondragstart=ev=>{moving=+ev.target.closest("[data-pos]").dataset.pos;ev.dataTransfer.setData("text/plain",String(moving));};
    root.ondragover=ev=>ev.preventDefault();
    root.ondrop=ev=>{ev.preventDefault();const row=ev.target.closest("[data-pos]");if(row&&moving!=null)move(moving,+row.dataset.pos);};
    root.ondragend=()=>{moving=null;};
    root.onclick=ev=>{
      const b=ev.target.closest("button");if(!b)return;
      const i=+b.closest("[data-pos]").dataset.pos;move(i,i+(b.dataset.cmd==="up"?-1:1));
    };
    draw();
  }
  const kindTitle={print:"打印模板",button:"自定义按钮",view:"视图"};
  function toolsFor(kind){
    return kind==="view"?values(pref().views):values(pref().tools).filter(t=>t.kind===kind);
  }
  function toolLibrary(kind){
    const title=kindTitle[kind];
    const d=dialog(title,`<div class="row office-bar">${kind==="print"?btn("fileTable","新建表格模板","down","solid")+btn("fileWord","新建文档模板","plus","border")+btn("fileCodes","字段代码对照表","","link"):btn("new","新建"+title,"plus","solid")}</div><div class="office-list"></div><div class="library-list"></div>`,null,{cls:"record-view"});
    const files=kind==="print"?officeLibrary(d,draw):null;
    function draw(){
      const list=toolsFor(kind);
      $(".library-list",d).innerHTML=list.map((t,i)=>`<div class="library-item"><div><strong>${e(t.name)}</strong>
        ${hint(t.fields.map(k=>def().fields[k].name).join("、"))}${hint("使用范围　"+(t.groups.map(k=>spec(live().groups[k]).name).join("、")||"未关联"))}</div>
        <div class="row">${btn("edit:"+i,"编辑","","link")}${btn("copy:"+i,"复制","","link")}${btn("remove:"+i,"删除","","red")}</div></div>`).join("")||
        hint(kind==="print"?"本地 Excel 和 Word 模板限表单数据管理使用。在线搭建的模板可在权限组中发布给成员。":"可为成员配置指定字段的编辑入口。");
      $(".dbody",d).onclick=ev=>{
        const b=ev.target.closest("button");if(!b)return;
        const [op,index]=b.dataset.cmd.split(":"),entry=list[index];
        if(op.startsWith("file"))return files(b,op,index);
        if(op==="remove")return dialog("删除"+title,hint(`删除「${entry.name}」会同时取消 ${entry.groups.length} 个权限组的关联。`),async()=>{
          const ok=await configure({mode:"toolDelete",id:entry.key},"","已删除"+title);draw();return ok;
        },{ok:"删除"});
        editTool(kind,entry,op==="copy",draw);
      };
    }
    draw();
  }
  function editTool(kind,item,duplicate=false,after,bind=""){
    const print=kind==="print",title=kindTitle[kind],id=duplicate?"":item?.key||"";
    const targets=duplicate?[]:(item?.groups||(bind?[bind]:[])),module=def();
    const name=duplicate?item.name.slice(0,45)+" 副本":item?.name||"";
    const layout={paper:"A4",orientation:"portrait",title:"",footer:"",hideEmpty:false,...item?.layout};
    const chosen=[...item?.fields||[]],conditions=copy(item?.conditions||[]),preset={...item?.preset};
    let action=item?.action||"edit",position=item?.position||"detail";
    const d=dialog((id?"编辑":"新建")+title,label(title+"名称",txt(name,'name="toolTitle" maxlength="50"'))+
      (print?hint("按勾选顺序排列。成员打印时只包含授权组允许打印的可见字段。")+
        `<div class="btn-config">
        ${label("纸张大小",`<select name="paper">${listOptions(["A3","A4","A5"],layout.paper)}</select>`)}
        ${label("打印方向",`<select name="orientation">${opt({portrait:"纵向",landscape:"横向"},layout.orientation)}</select>`)}
        ${label("打印标题",txt(layout.title,'name="printTitle" maxlength="100" placeholder="默认使用模板名称"'))}
        ${label("页尾说明",txt(layout.footer,'name="footnote" maxlength="200"'))}</div>
        <div class="row">${box("隐藏空字段",layout.hideEmpty,'name="hideEmpty"')}${btn("previewPrint","打印预览","","link")}</div><div class="print-order"></div>`:
        `<div class="btn-config">
         ${label("按钮样式",`<select name="tone">${opt({normal:"默认",primary:"主要",danger:"警示"},item?.tone||"normal")}</select>`)}
         ${label("操作对象",`<select name="scopeType">${opt({one:"单条数据",many:"多条数据"},position==="batch"?"many":"one")}</select>`)}
         ${label("显示位置",'<select name="position"></select>')}
         ${label("执行动作",'<select name="action"></select>')}</div>
         <h3>生效条件</h3><div class="row">满足以下 <select name="mode" aria-label="条件关系">${opt({all:"所有",any:"任一"},item?.mode||"all")}</select> 条件时显示</div>
         <div class="button-rules"></div>${btn("addRule","添加条件","plus","link")}`)+
      `<div data-field-config></div><h3>使用范围</h3><div class="pick-flags">${groups().map(g=>box(spec(g).name,targets.includes(g.key),`name="scope" value="${e(g.key)}"`)).join("")}</div>`,
      async()=>{
        const tool={name:$("[name=toolTitle]",d).value.trim(),kind,fields:chosen,groups:all("[name=scope]:checked",d).map(n=>n.value)};
        if(!tool.name||!chosen.length)throw new Error("请填写名称并勾选字段。");
        if(print)tool.layout=readLayout();
        if(!print)Object.assign(tool,{action,position,conditions,mode:$("[name=mode]",d).value,tone:$("[name=tone]",d).value,
          preset:Object.fromEntries(chosen.filter(k=>preset[k]?.trim()).map(k=>[k,preset[k].trim()]))});
        const ok=await configure({mode:"toolSave",id,tool},"",title+"已保存");
        if(ok!==false)after?.();
        return ok;
      },{ok:"保存",cls:"record-view"});
    function readLayout(){
      const read=k=>$(`[name=${k}]`,d).value.trim();
      return {paper:read("paper"),orientation:read("orientation"),title:read("printTitle"),footer:read("footnote"),hideEmpty:$("[name=hideEmpty]",d).checked};
    }
    function order(){
      const block=$(".print-order",d);
      block.innerHTML=chosen.map((k,i)=>`<span>${e(module.fields[k].name)}${btn("moveField:"+i,"↑","","link",`aria-label="前移${e(module.fields[k].name)}" ${i?"":"disabled"}`)}</span>`).join("");
      block.onclick=ev=>{
        const b=ev.target.closest("button");if(!b)return;
        const i=Number(b.dataset.cmd.split(":")[1]);if(!i)return;
        [chosen[i-1],chosen[i]]=[chosen[i],chosen[i-1]];d.modified=true;order();
      };
    }
    function fields(){
      const add=action==="create",required=add?module.actions.create.writes:[];
      for(const key of required)updateChoices(chosen,key,true);
      const options=keys(module.fields).filter(k=>print||module.fields[k].write?.includes(action)&&(!add||module.fields[k].copyable));
      const instructions=add?"从本人报价复用客户、项目和产品规格。确认后每条来源新增一份草稿，不复制价格、审批、人员和附件。":"点击后打开编辑页面，只能修改当前成员有权编辑的草稿字段。";
      $("[data-field-config]",d).innerHTML=(print?"":hint(instructions))+
        `<h3>${print?"打印字段":add?"新增字段":"编辑字段"}</h3><div class="pick-flags">${[...chosen,...options.filter(k=>!chosen.includes(k))].map(k=>box(module.fields[k].name,chosen.includes(k),`name="pick" value="${e(k)}" ${required.includes(k)?"disabled":""}`)).join("")}</div>`+
        (print?"":`<div class="btn-config">${options.filter(k=>module.fields[k].preset).map(k=>`<div data-setting="${e(k)}" ${chosen.includes(k)?"":"hidden"}>${label(module.fields[k].name+"设置为",`<input data-default="${e(k)}" type="${module.fields[k].preset}" value="${e(preset[k]||"")}" maxlength="200" placeholder="留空沿用原值">`)}</div>`).join("")}</div>`);
    }
    function actions(){
      const batch=position==="batch";
      $("[name=scopeType]",d).value=batch?"many":"one";
      $("[name=position]",d).innerHTML=opt(batch?{batch:"批量操作栏"}:{detail:"数据详情",list:"视图列表"},position);
      $("[name=action]",d).innerHTML=opt(batch?{create:"新增数据"}:{create:"新增数据",edit:"编辑数据"},action);
      fields();
    }
    function rules(){
      const root=$(".button-rules",d);
      root.innerHTML=conditions.map(c=>`<div class="row contains criteria">
        <select name="field" aria-label="条件字段">${opt(Object.fromEntries(Object.entries(module.filters).map(([k,v])=>[k,v.name])),c.key)}</select>
        <select name="op" aria-label="比较方式">${opt({eq:"等于",ne:"不等于"},c.op)}</select>
        <select name="value" aria-label="条件值">${opt(module.filters[c.key].values,c.value)}</select>${ib("removeRule","删除条件","x")}</div>`).join("");
      all(".row",root).forEach((row,i)=>{
        const c=conditions[i];
        row.onchange=ev=>{
          if(ev.target.name==="field"){c.key=ev.target.value;c.value=keys(module.filters[c.key].values)[0];rules();}
          else c[ev.target.name]=ev.target.value;
        };
        $("button",row).onclick=()=>{conditions.splice(i,1);rules();d.modified=true;};
      });
      $("[data-cmd=addRule]",d).disabled=conditions.length>=12;
    }
    d.oninput=ev=>{if(ev.target.dataset.default)preset[ev.target.dataset.default]=ev.target.value;};
    d.onchange=ev=>{
      const n=ev.target;
      if(n.name==="pick"){
        updateChoices(chosen,n.value,n.checked);if(print)order();
        const block=$(`[data-setting="${n.value}"]`,d);if(block)block.hidden=!n.checked;
      }
      if(n.name==="position")position=n.value;
      if(n.name==="scopeType"||n.name==="action"){
        const many=n.name==="scopeType"&&n.value==="many";
        const next=many?"create":n.name==="action"?n.value:action;
        const dest=n.name==="action"?position:many?"batch":"detail";
        const apply=()=>{
          position=dest;action=next;chosen.length=0;
          keys(preset).forEach(k=>delete preset[k]);actions();
        };
        if(!chosen.length)return apply();
        actions();
        dialog("切换操作设置",hint("切换后会清空当前动作的字段和值设置。"),apply,{ok:"确认切换"});
      }
    };
    if(print){
      fields();order();
      $("[data-cmd=previewPrint]",d).onclick=()=>{
        if(!chosen.length)return toast("请先勾选打印字段。");
        const layout=readLayout();
        const tool={name:$("[name=toolTitle]",d).value||"打印模板",fields:chosen.slice(),layout};
        const preview=dialog("打印预览",hint(`${layout.paper}　${layout.orientation==="portrait"?"纵向":"横向"}　使用当前管理员可见的报价，成员打印时将重新核对权限。`)+
          '<select aria-label="预览报价"></select><div class="print-page"></div>',null,{cls:"record-view"});
        const pick=$("select",preview),port=$(".print-page",preview);
        port.dataset.paper=layout.orientation;
        readApi("/manage").then(data=>{
          if(!preview.isConnected)return;
          const rows=data.records.filter(r=>r.state==="active").slice(0,100).map(normalize);
          pick.innerHTML=opt(Object.fromEntries(rows.map((r,i)=>[i,r.code+"　"+r.subject])),0);
          pick.onchange=()=>{port.innerHTML=rows.length?templateDocument(rows[+pick.value],tool):hint("暂无可预览的报价。");};
          pick.onchange();
        }).catch(err=>{port.textContent=err.message;});
      };
      return;
    }
    $("[data-cmd=addRule]",d).onclick=()=>{
      const key=keys(module.filters)[0];conditions.push({key,op:"eq",value:keys(module.filters[key].values)[0]});
      d.modified=true;rules();
    };
    actions();rules();
  }
  function groupTools(g,kind){
    const title=kindTitle[kind],print=kind==="print";
    const original=!(pref().noSystemPrint||[]).includes(g.key);
    const d=dialog(print?title:title+"设置",hint(`设置「${spec(g).name}」可用的${title}。新建保存后，按新建页的使用范围立即生效。`)+
      (print?`<div class="tool-tabs">${btn("system","系统打印模板","","on")}${btn("custom","自定义打印模板")}</div><div data-system>${box("系统打印模板",original,'name="systemPrint"')}${hint("关闭后，本组只能使用勾选的自定义模板。")}</div>`:"")+
      `<section data-library ${print?"hidden":""}>${findInput("搜索"+title)}<div class="bind-tools"></div>${btn("new","新建"+title,"plus","link")}</section>`,async()=>{
        const selected=all("[name=bind]:checked",d).map(n=>n.value);
        const systemPrint=print?$("[name=systemPrint]",d).checked:original;
        if(original===systemPrint&&toolsFor(kind).every(t=>t.groups.includes(g.key)===selected.includes(t.key)))return;
        return configure({mode:"bind",id:g.key,kind,selected,systemPrint},"",title+"设置已保存");
      },{note:'<span class="bound-count"></span>'});
    const search=$("input[type=search]",d);
    function count(){
      const n=all("[name=bind]:checked",d).length+($("[name=systemPrint]",d)?.checked?1:0);
      $(".bound-count",d).textContent=`已选择 ${n} 个${title}`;
      all(".bind-tools label",d).forEach(n=>n.hidden=!ui.searchMatch(n.textContent,search.value.trim()));
    }
    if(print)$(".tool-tabs",d).onclick=ev=>{
      const b=ev.target.closest("button");if(!b)return;
      const system=b.dataset.cmd==="system";
      $("[data-system]",d).hidden=!system;$("[data-library]",d).hidden=system;
      all(".tool-tabs button",d).forEach(n=>n.classList.toggle("on",n===b));
    };
    const draw=()=>{
      const list=toolsFor(kind);
      const current=new Map(all("[name=bind]",d).map(n=>[n.value,n.checked]));
      $(".bind-tools",d).innerHTML=list.map(t=>box(t.name,current.get(t.key)??t.groups.includes(g.key),`name="bind" value="${e(t.key)}"`)).join("")||hint("你还没有为此表单创建过"+(print?"自定义":"")+title);
      search.value="";count();
    };
    search.oninput=count;d.onchange=count;
    draw();
    $("[data-cmd=new]",d).onclick=()=>{
      if(kind==="view")editView("",g.key,false,draw);
      else editTool(kind,null,false,draw,g.key);
    };
  }
  function listViews(){
    const views=values(pref().views);
    return `<div class="row">${btn("newView","新建视图","plus","solid")}</div>`+
      (views.map(v=>`<section class="pgroup"><div class="group-head"><strong>${e(v.name)}</strong><div class="group-buttons">
        ${btn("editView:"+v.key,"编辑","","link")}${btn("copyView:"+v.key,"复制","","link")}${btn("deleteView:"+v.key,"删除","","red")}</div></div>
        ${hint((desktopTypes[v.style?.desktop]||"表格")+"视图　·　"+v.columns.length+" 个显示字段")}${hint("关联权限组　"+(v.groups.map(k=>spec(live().groups[k]).name).join("、")||"未关联"))}</section>`).join("")||
        hint("可为成员配置常用的显示字段、筛选、排序与分组。"));
  }
  function timelinePreview(list,style,title,heading,val){
    if(!style.start||!style.end||style.start===style.end)return hint("勾选两个不同的日期字段，再设置开始与结束时间。");
    const date=v=>Date.parse(String(v||"").slice(0,10))/86400000;
    const rows=list.map(r=>({r,start:date(r[style.start]),end:date(r[style.end])}));
    const days=rows.flatMap(r=>[r.start,r.end]).filter(Number.isFinite);
    const first=days.length?Math.min(...days):0,last=days.length?Math.max(...days):0,total=last-first+1;
    const slot={day:46,week:16,month:5,quarter:2}[style.scale]||16;
    const width=Math.max(560,Math.min(24000,total*slot)),ticks=Math.min(total,Math.floor(width/115));
    const stamp=d=>new Date(d*86400000).toISOString().slice(0,10);
    const dates=days.length?Array.from({length:ticks},(_,i)=>`<span>${stamp(first+Math.floor(total*i/ticks))}</span>`).join(""):"待补日期";
    return `<div class="sample-timeline" style="--axis:${width}px"><strong>${e(title)}</strong><strong>${dates}</strong>${rows.map(({r,start,end})=>{
      const complete=Number.isFinite(start)&&Number.isFinite(end),valid=complete&&end>=start;
      const progress=window.quotePanels.progress(r,style);
      const label=valid?stamp(start)+" 至 "+stamp(end):complete?"结束时间早于开始时间":"待补日期";
      return `<div>${e(val(r,heading)||"—")}</div><div>${valid?`<i style="left:${(start-first)/total*100}%;width:${(end-start+1)/total*100}%;${progress?"--done:"+progress:""}"></i>`:""}<span>${e(label)}${progress?" · "+e(progress):""}</span></div>`;
    }).join("")}</div>`;
  }
  const desktopTypes={table:"表格",board:"看板",gallery:"画廊",gantt:"甘特图",tree:"层级"};
  function editView(key="",group="",duplicate=false,after){
    const item=pref().views[key], fields=viewOptions();
    const v=copy(item||{name:"",groups:group?[group]:[],columns:[...def().defaults],sort:"",group:"",filters:{}});
    const style={desktop:"table",mobile:"table",height:"auto",mobileHeight:"auto",span:"1",mobileFields:[],size:"mid",scale:"week",
      levels:[],treeSource:"fields",expanded:false,cover:"",progress:"",label:"",start:"",end:"",titles:true,mobileTitles:true,emptyGroups:false,unclassified:true,byline:false,summary:"",metric:"sum",...v.style};
    style.groupRules=window.quotePanels.groupRules(style,v.group,v.columns);
    style.summaries=window.quotePanels.summaryRules(style,v.columns);
    style.summary="";
    if(duplicate){key="";v.name=v.name.slice(0,46)+" 副本";}
    let mobile=false,loadedRows=null;
    const names=Object.fromEntries(groups().map(g=>[g.key,spec(g).name]));
    const d=dialog(key?"编辑视图":"新建视图",`<div class="view-work"><div class="view-sample"><div class="sample-holder"></div>
      ${hint("最多预览前 100 条数据。预览使用管理员可见字段，发布后按成员实际权限显示。")}</div><div class="view-settings">`+
      label("名称",txt(v.name,'name="viewName" maxlength="50" placeholder="请输入视图名称"'))+
      `<h3>默认样式</h3><div class="tool-tabs">${btn("desk","电脑端","","on")}${btn("mobile","移动端")}</div><div class="view-types"></div>`+
      `<h3>显示字段</h3>${hint("按勾选顺序排列。")}<div class="pick-flags view-fields">${[...v.columns,...keys(fields).filter(k=>!v.columns.includes(k))].map(k=>box(fields[k],v.columns.includes(k),`name="col" value="${e(k)}"`)).join("")}</div>`+
      `<div class="style-set"></div>`+label("默认分组规则",'<select name="group"></select>')+
      `<div class="view-rules"><details data-set="groupRules" ${style.groupRules.length?"open":""}><summary>默认分组规则</summary><div class="rule-fields"></div></details>
         <details data-set="summaries" ${style.summaries.length?"open":""}><summary>默认数据汇总</summary><div class="rule-fields"></div></details></div>`+
      `<details class="view-fold" ${v.sort||v.sorts?.length?"open":""}><summary>默认排序规则</summary><div class="edit-pair">${label("排序字段",'<select name="sort"></select>')}${label("顺序",`<select name="order">${opt({asc:"升序",desc:"降序"},v.descending?"desc":"asc")}</select>`)}</div>`+
      '<div class="view-sort-rows"></div>'+btn("addViewSort","添加排序","plus","link")+
      `</details><details class="view-fold" ${v.where?.length||keys(v.filters).length?"open":""}><summary>默认筛选条件</summary><div class="row">满足以下 <select name="logic" aria-label="筛选关系">${opt({all:"所有",any:"任一"},v.logic||"all")}</select> 条件</div><div class="filter-rows"></div>`+btn("addFilter","添加条件","plus","link")+
      `</details><h3>关联权限组</h3><div class="pick-flags">${Object.entries(names).map(([k,n])=>box(n,v.groups.includes(k),`name="bind" value="${e(k)}"`)).join("")||hint("请先新建权限组")}</div></div></div>`,async()=>{
        const name=$("[name=viewName]",d).value.trim();
        if(!name||!v.columns.length)throw new Error("请填写名称并至少选择一个显示字段。");
        const groups=all("[name=bind]:checked",d).map(n=>n.value);
        const where=readConditions(d),sorts=sortList();
        if(sorts.some(s=>!s.key))throw new Error("请补全排序字段或删除空行。");
        const view={name,groups,columns:v.columns,style,filters:{},where,logic:$("[name=logic]",d).value,sorts,sort:$("[name=sort]",d).value,group:$("[name=group]",d).value,descending:$("[name=order]",d).value==="desc"};
        if(style.desktop==="table")view.group=style.groupRules[0]?.key||"";
        if(style.desktop==="board"&&!view.group)throw new Error("请先选择看板的分组字段。");
        if(style.desktop==="gantt"&&(!style.start||!style.end||style.start===style.end))throw new Error("请勾选两个日期字段并设置不同的开始及结束时间。");
        if(style.desktop==="tree"&&style.treeSource!=="parent"&&!style.levels.length)throw new Error("请至少选择一个层级字段。");
        const saved=await configure({mode:"viewSave",id:key,view},"","视图已保存");
        if(saved!==false)after?.();
        return saved;
      },{cls:"view-designer",ok:"保存",discard:"关闭后本次视图设置不会保存，确定关闭视图设计页面吗？"});
    const select=(k,n,items)=>label(n,`<select data-style="${k}" aria-label="${n}">${opt(items,style[k])}</select>`);
    const flag=(k,n)=>box(n,style[k],`data-style="${k}"`);
    const available=()=>Object.fromEntries(v.columns.map(k=>[k,fields[k]]));
    const height={auto:"自适应",low:"低",mid:"中",high:"高"};
    const type=()=>mobile?style.mobile:style.desktop;
    const viewKey=()=>mobile?"mobile":"desktop";
    function drawRuleSets(){
      const panels=$(".view-rules",d);
      panels.hidden=mobile||type()!=="table";
      for(const [id,kind,prop] of [["groupRules","分组","order"],["summaries","汇总","metric"]]){
        const block=$(`[data-set=${id}]`,panels),list=style[id],isGroup=id==="groupRules";
        const rest=()=>v.columns.filter(k=>!list.some(rule=>rule.key===k));
        const redraw=()=>{d.modified=true;drawRuleSets();preview();};
        $("summary",block).textContent=(isGroup?"默认分组规则":"默认数据汇总")+(list.length?"（"+list.length+"）":"");
        const controls=$(".rule-fields",block);
        controls.innerHTML=btn("chooseRule","添加"+kind+"字段","plus","link",rest().length?"":"disabled")+
          `<div class="field-chooser" hidden><input type="search" aria-label="搜索${kind}字段" placeholder="搜索"><div role="listbox" aria-label="${kind}字段"></div></div>`+
          list.map(({key,...settings},i)=>{
            const metrics=isGroup?{default:"按选项顺序排序",asc:"升序",desc:"降序"}:
              {...(key==="progress"||key.endsWith("Cents")?{sum:"求和",avg:"平均值",max:"最大值",min:"最小值"}:{}),filled:"已填写",empty:"未填写"};
            return `<div class="rule-config" data-index="${i}"><span>${e(fields[key])}</span>
              <select aria-label="${e(fields[key])}${kind}方式">${opt(metrics,settings[prop])}</select>
              ${btn("raiseRule","↑","","link",`aria-label="上移${kind}字段${i+1}" ${i?"":"disabled"}`)}
              ${ib("dropRule","删除"+kind+"字段"+(i+1),"x")}</div>`;
          }).join("");
        const pop=$(".field-chooser",controls),input=$("input",pop),options=$("[role=listbox]",pop);
        function search(){
          options.innerHTML=rest().filter(k=>!input.value.trim()||ui.searchMatch(fields[k],input.value.trim())).map(k=>
            `<button type="button" role="option" aria-selected="false" data-pick="${e(k)}">${e(fields[k])}</button>`).join("")||hint("暂无匹配字段");
        }
        const toggle=$("[data-cmd=chooseRule]",controls);
        toggle.onclick=()=>{pop.hidden=!pop.hidden;if(!pop.hidden){search();input.focus();}};
        input.oninput=search;
        pop.onkeydown=ev=>{
          if(ev.key==="Escape"){ev.preventDefault();ev.stopPropagation();pop.hidden=true;toggle.focus();}
          if(ev.key==="ArrowDown"&&ev.target===input){ev.preventDefault();$("button",options)?.focus();}
        };
        controls.onfocusout=ev=>{if(ev.relatedTarget&&!controls.contains(ev.relatedTarget))pop.hidden=true;};
        controls.onclick=ev=>{
          const b=ev.target.closest("button");if(!b||b===toggle)return;
          const key=b.dataset.pick;
          if(key&&rest().includes(key)){
            list.push({key,[prop]:isGroup?"default":key.endsWith("Cents")?"sum":key==="progress"?"avg":"filled"});
            redraw();
            all("select",controls).at(-1)?.focus();
            return;
          }
          const i=Number(b.closest("[data-index]")?.dataset.index);
          if(!Number.isInteger(i))return;
          if(b.dataset.cmd==="raiseRule"&&i>0)list.splice(i-1,0,list.splice(i,1)[0]);
          else if(b.dataset.cmd==="dropRule")list.splice(i,1);
          else return;
          redraw();
        };
        controls.onchange=ev=>{
          const item=ev.target.closest("[data-index]");
          if(item){list[+item.dataset.index][prop]=ev.target.value;d.modified=true;}
        };
      }
    }
    function renderOptions(){
      const current=type(),a=available(),none={"":"请选择字段"},dates={...none};
      style.groupRules=window.quotePanels.groupRules(style,v.group,v.columns);
      style.summaries=window.quotePanels.summaryRules(style,v.columns);
      for(const k of ["label","start","end","summary"])if(!v.columns.includes(style[k]))style[k]="";
      style.mobileFields=style.mobileFields.filter(k=>v.columns.includes(k));
      style.levels=style.levels.filter(k=>v.columns.includes(k));
      if(!v.columns.includes("progress"))style.progress="";
      for(const k of v.columns){
        if(["due","createdAt","updated","submittedAt"].includes(k))dates[k]=fields[k];
      }
      $(".view-types",d).innerHTML=`<h3>类型</h3><div class="type-buttons">${Object.entries(mobile?{table:"表格",card:"卡片"}:desktopTypes)
        .map(([k,n])=>btn("type:"+k,n,"",current===k?"on":"border",`aria-pressed="${current===k}"`)).join("")}</div>`;
      const groupControl=$("[name=group]",d).closest("label");
      $("span",groupControl).textContent=current==="board"?"分组字段":"时间轴分组字段";
      groupControl.hidden=mobile||["gallery","tree","table"].includes(current);
      drawRuleSets();
      let settings="";
      if(current==="table")settings+=select(mobile?"mobileHeight":"height","表格行高",height);
      if(current==="board")settings+=flag("emptyGroups","显示无数据的分组")+flag("unclassified","显示「未分类」分组");
      if(current==="card")settings+=flag("byline","显示提交人和提交时间")+select("span","字段显示列数",{1:"1列",2:"2列",3:"3列"});
      if(current==="board"||current==="gallery")settings+=select("size","卡片大小",{small:"小",mid:"中",large:"大"});
      if(["board","gallery","card"].includes(current))settings+=select("cover","封面图片",{"":"不显示",first:"首张可用图片",source1:"项目原始资料1",source2:"项目原始资料2",source3:"项目原始资料3",source4:"项目原始资料4"})+
        hint("只显示现行的 PNG、JPEG 或 WebP。成员须有原始附件可见和下载原件权限。");
      if(current==="tree"){
        settings+=select("treeSource","层级的构建来源于",{fields:"字段分层",parent:"上级报价"});
        settings+=style.treeSource==="parent"?hint("在数据管理的报价详情中设置上级。上级不在可见范围内时，本单独立显示。"):`<h3>层级字段</h3>${hint("按所选字段从上到下分层，最多 5 层。")}
        ${style.levels.map((k,i)=>`<div class="row level-row"><span>第 ${i+1} 层</span><strong>${e(a[k])}</strong><span class="grow"></span>
          ${btn("upLevel","↑","","border",`data-move="${i}" aria-label="上移第${i+1}层" ${i?"":"disabled"}`)}
          ${ib("removeLevel:"+i,"删除第"+(i+1)+"层","x")}</div>`).join("")}
        ${style.levels.length<5?label("添加层级",`<select name="level" aria-label="添加层级">${opt({"":"请选择字段",...Object.fromEntries(v.columns.filter(k=>!style.levels.includes(k)).map(k=>[k,a[k]]))},"")}</select>`):""}
        `;
        settings+=flag("expanded","默认展开全部层级");
      }
      if(current==="gantt")settings+=select("start","开始时间",dates)+select("end","结束时间",dates)+
        select("scale","缩放等级",{day:"日",week:"周",month:"月",quarter:"季"})+select("progress","进度字段",{"":"不显示",progress:"项目进度（%）"})+hint("选择进度字段时将同步勾选该列。缺少开始或结束日期时显示待补日期。");
      if(current!=="table")settings+=select("label",current==="gantt"||current==="tree"?"数据标签":"卡片标题",{...none,...a});
      if(["board","gallery","card"].includes(current))settings+=flag(mobile?"mobileTitles":"titles","显示字段标题");
      if(mobile)settings+=`<h3>移动端显示字段</h3>${hint("不勾选时和电脑端一致。")}<div class="pick-flags">${v.columns.map(k=>box(a[k],style.mobileFields.includes(k),`name="mobileCol" value="${e(k)}"`)).join("")}</div>`;
      $(".style-set",d).innerHTML=settings;
    }
    function preview(){
      const target=$(".sample-holder",d);
      if(!loadedRows){target.innerHTML=hint("正在加载预览…");return;}
      const get=k=>$(`[name=${k}]`,d).value,cols=mobile&&style.mobileFields.length?style.mobileFields:v.columns;
      target.classList.toggle("phone",mobile);
      const sort=get("sort"),g=get("group"),t=type();
      const rules=readConditions(d,true);
      const list=loadedRows.filter(r=>window.quotePanels.passes(r,rules,get("logic")));
      const order=[{key:t==="table"?"":g,order:"asc"},{key:sort,order:get("order")},...sortList()];
      if(order.some(s=>s.key))list.sort((a,b)=>window.quotePanels.compare(a,b,order));
      if(!cols.length||!list.length){target.innerHTML=hint(cols.length?"没有符合条件的日常报价。":"请先勾选显示字段。");return;}
      const heading=cols.includes(style.label)?style.label:cols[0];
      const val=(r,k)=>k==="progress"&&Number.isInteger(r[k])?r[k]+"%":k.endsWith("Cents")?money(r[k]):["createdAt","submittedAt","updated"].includes(k)?time(r[k]):r[k]??"";
      const card=r=>`<article>${window.quotePanels.cover(r,style.cover,ledger+"/manage?cover="+r.id+"&source="+style.cover,e)}<strong>${e(val(r,heading)||"—")}</strong><div style="--fields:${mobile?style.span:1}">${cols.filter(k=>k!==heading).map(k=>`<div>${(mobile?style.mobileTitles:style.titles)?`<small>${e(fields[k])}</small>`:""}<p>${e(val(r,k)||"—")}</p></div>`).join("")}</div></article>`;
      const split=new Map();
      if(t==="board"&&style.emptyGroups&&["stage","state"].includes(g))
        for(const n of Object.values(def().filters[g].values))split.set(n,[]);
      for(const r of list){
        const name=g?(val(r,g)||"未分类"):"";
        if(!split.has(name))split.set(name,[]);
        split.get(name).push(r);
      }
      target.style.setProperty("--tile",({small:186,mid:226,large:288})[style.size]+"px");
      if(t==="board")target.innerHTML=g?'<div class="sample-board">'+[...split].map(([n,a])=>!style.unclassified&&n==="未分类"?"":`<section><strong>${e(n)}　${a.length}</strong>${a.map(card).join("")}</section>`).join("")+"</div>":hint("请选择分组字段。");
      else if(t==="gallery"||t==="card")target.innerHTML='<div class="sample-gallery">'+list.map(card).join("")+"</div>";
      else if(t==="gantt")target.innerHTML=timelinePreview(list,style,fields[heading],heading,val);
      else if(t==="tree")target.innerHTML=(style.treeSource==="parent"||style.levels.length)?window.quotePanels.levels(list,{...style,head:heading},fields,val,r=>
        `<article><strong>${e(val(r,heading))}</strong><small>${cols.filter(k=>k!==heading&&!style.levels.includes(k)).map(k=>e(val(r,k))).join("　")}</small></article>`,e):hint("请在右侧选择层级字段。");
      else{
        target.style.setProperty("--preview-height",({auto:36,low:30,mid:48,high:65})[mobile?style.mobileHeight:style.height]+"px");
        const totals=window.quotePanels.summaryRules(style,cols);
        const summarize=rows=>window.quotePanels.summarize(rows,totals,fields,r=>r,
          (k,n)=>k==="progress"?n+"%":money(n),e);
        const options={stage:Object.values(stages),state:Object.values(def().filters.state.values)};
        target.innerHTML=window.quotePanels.grouped(list,window.quotePanels.groupRules(style,g,cols),options,val,
          (k,n,depth,items)=>`<div class="sample-group" style="padding-left:${10+depth*18}px"><strong>${e(fields[k])}　${e(n||"—")}　${items.length} 条</strong> ${summarize(items)}</div>`,
          rows=>simpleTable(cols.map(k=>fields[k]),rows.map(r=>cols.map(k=>val(r,k)))));
        const caption=summarize(list);
        if(caption)target.insertAdjacentHTML("beforeend",`<div class="sample-total">${caption}</div>`);
      }
    }
    function refresh(){
      const a=available();
      for(const k of ["sort","group"]){
        const node=$(`[name=${k}]`,d);
        node.innerHTML=opt({"":"无",...a},node.options.length?node.value:v[k]);
      }
      for(const s of all(".filter-rows [name=filterKey],.view-sort-rows [name=sortBy]",d))s.innerHTML=opt({"":"选择字段",...a},s.value);
      renderOptions();preview();
    }
    function sortList(){
      return all(".view-sort-rows .contains",d).map(row=>({key:$("[name=sortBy]",row).value,order:$("[name=sortOrder]",row).value}));
    }
    function addSort(rule={}){
      if(sortList().length>=10)return toast("最多添加 10 个排序字段。");
      const row=document.createElement("div");row.className="row contains";
      row.innerHTML=`<select name="sortBy" aria-label="后续排序字段">${opt({"":"选择字段",...available()},rule.key)}</select>
        <select name="sortOrder" aria-label="后续排序顺序">${opt({asc:"升序",desc:"降序"},rule.order)}</select>${ib("removeViewSort","移除排序","x")}`;
      $(".view-sort-rows",d).append(row);
      $("button",row).onclick=()=>{row.remove();d.modified=true;preview();};
    }
    for(const s of v.sorts||[])addSort(s);
    $("[data-cmd=addViewSort]",d).onclick=()=>{addSort();d.modified=true;};
    const add=(k="",val="",op="has")=>addCondition(d,available(),k,val,op);
    for(const [k,value] of Object.entries(v.filters))add(k,value);
    for(const rule of v.where||[])add(rule.key,rule.value,rule.op);
    refresh();
    $(".tool-tabs",d).onclick=ev=>{
      const b=ev.target.closest("button");if(!b)return;mobile=b.dataset.cmd==="mobile";
      all(".tool-tabs button",d).forEach(n=>n.classList.toggle("on",n===b));renderOptions();preview();
    };
    $(".view-types",d).onclick=ev=>{
      const b=ev.target.closest("button");if(!b)return;
      const k=b.dataset.cmd.split(":")[1];
      if(k==="tree"&&!style.levels.length)style.levels=["customer","stage"].filter(k=>v.columns.includes(k));
      d.modified=true;style[viewKey()]=k;
      if(k==="board"&&!$("[name=group]",d).value&&v.columns.includes("stage"))$("[name=group]",d).value="stage";
      if(k==="gantt"&&!style.start){
        for(const f of ["createdAt","due"])if(!v.columns.includes(f)){v.columns.push(f);$(`[name=col][value="${f}"]`,d).checked=true;}
        style.start="createdAt";style.end="due";
      }
      refresh();
    };
    $(".style-set",d).onclick=ev=>{
      const b=ev.target.closest("button");if(!b)return;
      const [action,num]=b.dataset.cmd.split(":"),i=Number(b.dataset.move);
      if(action==="removeLevel")style.levels.splice(+num,1);
      else if(action==="upLevel"&&i>0)[style.levels[i],style.levels[i-1]]=[style.levels[i-1],style.levels[i]];
      else return;
      d.modified=true;renderOptions();preview();
    };
    $("[data-cmd=addFilter]",d).onclick=()=>add();
    $(".filter-rows",d).addEventListener("click",()=>queueMicrotask(preview));
    $(".filter-rows",d).oninput=preview;
    d.onchange=ev=>{
      const n=ev.target;
      if(n.name==="col"){updateChoices(v.columns,n.value,n.checked);return refresh();}
      if(n.dataset.style==="treeSource"){style.treeSource=n.value;return refresh();}
      if(n.name==="level"&&n.value){style.levels.push(n.value);return refresh();}
      if(n.dataset.style==="progress"&&n.value){
        updateChoices(v.columns,"progress",true);
        $('[name=col][value=progress]',d).checked=true;style.progress=n.value;return refresh();
      }
      if(n.name==="mobileCol")updateChoices(style.mobileFields,n.value,n.checked);
      if(n.dataset.style)style[n.dataset.style]=n.type==="checkbox"?n.checked:n.value;
      preview();
    };
    readApi("/manage").then(result=>{
      if(!d.isConnected)return;
      loadedRows=result.records.filter(r=>r.state==="active").slice(0,100).map(r=>({...r,stage:stages[r.stage],state:def().filters.state.values[r.state]}));
      preview();
    }).catch(err=>{$(".sample-holder",d).textContent=err.message;});
  }
  function addCondition(d,fields,k="",value="",op="has"){
    if(all(".filter-rows .contains",d).length>=32)return toast("最多添加 32 个筛选条件。");
    const row=document.createElement("div");row.className="row contains view-rule";
    row.innerHTML=`<select name="filterKey" aria-label="条件字段">${opt({"":"选择字段",...fields},k)}</select>
      <select name="filterOp" aria-label="比较方式">${opt(comparisons,op)}</select>${txt(value,'maxlength="80" placeholder="输入筛选值" aria-label="筛选值"')}${ib("removeFilter","删除条件","x")}`;
    const opSelect=$("[name=filterOp]",row);
    opSelect.onchange=()=>{$("input",row).disabled=["empty","filled"].includes(opSelect.value);};opSelect.onchange();
    $("button",row).onclick=()=>{row.remove();d.modified=true;};
    $(".filter-rows",d).append(row);
  }
  function readConditions(d,preview=false){
    const result=[];
    for(const row of all(".filter-rows .contains",d)){
      const key=$("[name=filterKey]",row).value,op=$("[name=filterOp]",row).value,input=$("input",row),value=input.disabled?"":input.value.trim();
      if(!key||!input.disabled&&!value){
        if(preview)continue;
        throw new Error("请补全筛选条件或删除空行。");
      }
      result.push({key,op,value});
    }
    return result;
  }
  const pubSections=["对成员发布","公开发布","视图"];
  const pubNotes=["设置成员权限，成员登录后根据权限访问","公开外链未启用，成员需登录并获得授权","针对不同的场景，分别设置视图"];
  const targetKinds={units:"组织架构",roles:"角色",people:"成员",jobs:"岗位",teams:"办理组"};
  function chips(s,choices,removable=false){
    return keys(targetKinds).flatMap(t=>(s.targets[t]||[]).map(key=>{
      const match=choices[t].find(v=>v.key===key);
      const name=(t==="people"?ui.person(key)?.name:match?.name)||"已停用";
      return `<span class="chip" title="${e(match?.name||name)}"><i class="${t}">${glyph(t==="people"?"user":t==="units"?"org":"users")}</i>${e(name)}
        ${removable?ib("unpick","移除"+name,"x","").replace("<button",`<button data-kind="${t}" data-key="${e(key)}"`):""}</span>`;
    })).join("");
  }
  const publicLinks=["表单填写链接","单条数据分享链接","公开查询链接"];
  let publicTab=0;
  function publicPage(){
    const notes=["用于收集新提交的表单。","按指定记录分享单条报价。","按查询条件查阅已授权的数据。"];
    return `<div class="tool-tabs public-tabs">${publicLinks.map((n,i)=>btn("public:"+i,n,"",i===publicTab?"on":"",`aria-pressed="${i===publicTab}"`)).join("")}</div>
      <section class="external-note"><div aria-hidden="true">${glyph("share")}</div>
        <h3>${publicLinks[publicTab]}未开放</h3><p>${notes[publicTab]}当前工作台只允许登录成员按权限访问。</p>
        <p>尚未配置对外访问地址与身份认证。下方的成员链接会检查访问权限。</p>
        ${btn("publishedLink",["生成成员填写链接","选择报价并分享给成员","生成成员查询链接"][publicTab],"share","border")}
        <a href="https://hc.finecloud.com/portal/doc/29436" rel="noopener noreferrer" target="_blank">了解更多</a></section>`;
  }
  function publication(){
    const choices=tools.targets();
    const groupList=groups().map((g,i)=>{
      const s=spec(g),pending=Object.keys(g.pending).length;
      const status=g.draft?g.published?"有修订":"草稿":!g.enabled?"已停用":s.until&&s.until<context().data.today?"已过期":"";
      return `<section class="pgroup" data-group-pos="${i}"><div class="group-head"><div draggable="true" title="长按可拖拽排序"><strong>${e(s.name)}</strong>${status?`<small>${status}</small>`:""}
        ${pending?`<small>${pending} 人待核实</small>`:""}</div>
        <div class="group-buttons">${btn("editGroup:"+i,"编辑","","link")}${s.fixedTemplate==="initiate"?"":btn("copyGroup:"+i,"复制","","link")+btn("settings:"+i,"其他设置","down","link tail")}${btn("groupAccess:"+i,"授权管理","down","link tail")}${btn("delGroup:"+i,"删除","","red")}
        ${switcher("enable:"+i,g.enabled,(g.enabled?"停用":"发布")+s.name)}</div></div>
        <p>${e(s.description||tools.scopeText(s)+"，"+s.actions.map(a=>def().actions[a]?.name).filter(Boolean).join("、"))}</p>
        <button class="audience" data-cmd="members:${i}" title="当前生效 ${g.effective.length} 人，点击编辑发布对象" aria-label="设置${e(s.name)}成员">${chips(s,choices)||"点击添加成员"}</button></section>`;
    }).join("");
    return `<div class="publication"><aside>${pubSections.map((v,i)=>(i===2?"<hr>":"")+btn("pub:"+i,v,["users","send","table"][i],i===pubTab?"on":"")).join("")}</aside>
      <div class="pub-right"><header><strong>${pubTab===2?"视图样式":pubSections[pubTab]}</strong><small>${pubNotes[pubTab]}　${btn("doc","帮助文档","","link")}</small>
      <span class="grow"></span>${pubTab===0?btn("share","表单访问链接","share","link"):pubTab===1?'<a class="help-rule" target="_blank" rel="noopener noreferrer" href="https://hc.finecloud.com/app/doc/11114">《外链管理规范》</a>':""}</header>
      <div class="publication-body">${pubTab===0?`<div class="row add-member">${btn("members","添加成员","plus","solid")}${groups().length>1?btn("sortGroups","权限组排序","","link"):""}${groups().some(g=>!g.enabled&&g.publishedAudience)?btn("enableAll","启用全部","","link"):""}${groups().some(g=>g.enabled)?btn("disableAll","停用全部","","red"):""}</div>
        ${groupList||hint("暂无权限组")}<div class="row bottom-row">${btn("newGroup","新建权限组","plus","link")}${btn("fromTemplate","从模板新建","down","link tail")}
        <span class="grow"></span><small>当某成员拥有多个权限，访问表单时${pref().merged?"提供":"不提供"}“全部有权限的数据”</small>${btn("multi","修改","","link",'aria-label="多个权限组生效规则"')}</div>`:
        pubTab===1?publicPage():
          listViews()}</div></div></div>`;
  }
  function freshSpec(){
    return {name:"",description:"",until:"",actions:["view"],view:[...def().defaults||[]],edit:[],export:[],
      targets:Object.fromEntries(keys(targetKinds).map(t=>[t,[]])),children:false,scope:"",ref:"",mode:"all",conditions:[]};
  }
  async function saveGroup(id,s){
    if(!s.name.trim())throw new Error("请填写权限组名称。");
    return configure({id,mode:"save",spec:s},"","已保存草稿，核对名单后再发布");
  }
  function updateChoices(array,key,on){
    const idx=array.indexOf(key);
    if(idx<0&&on)array.push(key);
    if(idx>=0&&!on)array.splice(idx,1);
  }
  function editGroup(g,duplicate=false,template=""){
    const s=g?copy(spec(g)):freshSpec(),id=duplicate?"":g?.key||"",module=def();
    if(template){
      Object.assign(s,copy(module.templates[template]));
      if(module.fixedTemplates?.includes(template))s.fixedTemplate=template;
    }
    if(duplicate){delete s.fixedTemplate;s.name=s.name.slice(0,47)+"_拷贝";}
    const locked=!!s.fixedTemplate;
    const pages=s.fixedTemplate==="initiate"?["名称信息"]:["名称信息","操作权限","字段权限","数据权限"];
    const d=dialog(duplicate?"复制权限组":g?"编辑权限组":"新建权限组",
      `<aside>${pages.map((v,i)=>btn("step:"+i,v,"",i?"":"on")).join("")}</aside>
      <div class="steps">
        <section>${hint("可设置权限组名称和描述信息")}${txt(s.name,'data-spec="name" maxlength="50" aria-label="权限组名称" placeholder="请输入权限组名称"')}
          <textarea data-spec="description" aria-label="权限组描述" maxlength="180" placeholder="请输入权限组描述">${e(s.description)}</textarea>
          ${label("有效期至",`<input type="date" data-spec="until" value="${e(s.until)}">`)}</section>
        <section hidden>${hint("可对流程和数据进行哪些操作")}<div class="action-grid">${box("全选",false,"data-entire")}
          ${values(module.actions).map(a=>box(a.name,s.actions.includes(a.key),`data-right="${e(a.key)}" ${a.key==="view"?"disabled":""}`)).join("")}</div>
          <p class="hint" data-rules></p></section>
        <section hidden>${hint("可以查看和编辑数据的哪些字段")}${matrix({view:"可见",edit:"可编辑",export:"导出"},
          values(module.fields).map(f=>({key:f.key,name:f.name,view:s.view.includes(f.key),edit:f.write?s.edit.includes(f.key):null,export:f.export===false?null:s.export.includes(f.key)})))}</section>
        <section hidden>${hint("可以管理哪些数据")}${label("数据范围",`<select data-spec="scope">${opt({"":"选择范围",...live().scopes},s.scope)}</select>`)}
          <div class="reference"></div><div class="match">筛选出符合以下 <select aria-label="组合条件" data-spec="mode">${opt({all:"所有",any:"任一"},s.mode)}</select> 条件的数据</div>
          <div class="conditions"></div>${btn("addCondition","添加条件","plus","link")}</section>
      </div>`,()=>saveGroup(id,s),{cls:"group-modal",note:hint("确定后保存草稿，原授权保持不变")});
    const steps=all(".steps section",d);
    function explain(){
      const selected=s.actions.map(k=>module.actions[k]);
      const needed=[["reads","view","可见"],["writes","edit","编辑"]].map(([column,list,title])=>{
        const names=[...new Set(selected.flatMap(a=>a[column]||[]))].filter(k=>!s[list].includes(k)).map(k=>module.fields[k]?.name);
        return names.length?"发布前需勾选"+title+"　"+names.join("、"):"";
      });
      if(s.actions.includes("export")!==!!s.export.length)needed.push("导出操作和导出字段需同时授权。");
      $("[data-rules]",d).textContent=needed.filter(Boolean).join("\n");
      const every=$("[data-entire]",d);
      every.checked=all("[data-right]",d).every(n=>n.checked);
      every.indeterminate=!every.checked&&s.actions.length>1;
    }
    function ref(){
      const choices=s.scope==="unit"?tools.targets().units:s.scope==="project"?context().data.catalog.sources[module.source].map(x=>({key:x.id,name:x.name})):null;
      $(".reference",d).innerHTML=choices?`<select data-spec="ref" aria-label="指定范围">${ui.options(choices,s.ref,"请选择")}</select>`:"";
    }
    function filters(){
      $(".conditions",d).innerHTML=s.conditions.map((f,i)=>`<div class="row" data-rule="${i}"><select aria-label="条件字段" data-filter="key">${ui.options(values(module.filters),f.key)}</select>
        <select aria-label="比较方式" data-filter="op">${opt({eq:"等于",ne:"不等于"},f.op)}</select>
        <select aria-label="条件值" data-filter="value">${opt(module.filters[f.key].values,f.value)}</select>${ib("removeCondition:"+i,"移除条件","x")}</div>`).join("");
    }
    d.addEventListener("click",ev=>{
      const [cmd,i]=(ev.target.closest("[data-cmd]")?.dataset.cmd||"").split(":");
      if(cmd==="step"){
        steps.forEach((step,j)=>step.hidden=+i!==j);all("aside button",d).forEach((b,j)=>b.classList.toggle("on",j===+i));
        if(i==="1")explain();
      }
      if(cmd==="addCondition"||cmd==="removeCondition"){
        if(cmd==="addCondition"){const key=keys(module.filters)[0];s.conditions.push({key,op:"eq",value:keys(module.filters[key].values)[0]});}
        else s.conditions.splice(+i,1);
        d.modified=true;filters();
      }
    });
    d.addEventListener("input",ev=>{
      const n=ev.target,{spec:key,right,filter}=n.dataset;
      if(key){
        s[key]=n.value;
        if(key==="scope"){s.ref="";ref();}
      }
      if(filter){
        const row=s.conditions[+n.closest("[data-rule]").dataset.rule];
        row[filter]=n.value;
        if(filter==="key"){row.value=keys(module.filters[n.value].values)[0];filters();}
      }
      if(right||n.hasAttribute("data-entire")){
        if(!right)all("[data-right]:not(:disabled)",d).forEach(v=>v.checked=n.checked);
        s.actions=all("[data-right]:checked",d).map(v=>v.dataset.right);explain();
      }
    });
    bindMatrix(d,rows=>rows.forEach(([key,flags])=>Object.entries(flags).forEach(([col,on])=>updateChoices(s[col],key,on))));
    ref();filters();explain();
    if(locked){
      $("[data-spec=description]",d).readOnly=true;
      for(const step of steps.slice(1))all("input,button,textarea,select",step).forEach(n=>n.disabled=true);
    }
  }
  function memberPicker(g){
    const gs=groups(),choices=tools.targets(),{units,people}=context();
    if(!g&&!gs.length)return editGroup();
    const target=g||gs[0],s=copy(spec(target));
    const base=JSON.stringify(s.targets),expanded=new Set(units.filter(u=>u.parent==null).map(u=>u.key));
    let tab="units",showCount=50;
    const d=dialog("部门成员列表",`<div class="pick-selected"></div>${findInput("搜索 (多个关键词用空格隔开)")}
      <div class="pick-tabs">${keys(targetKinds).map(t=>btn("pickTab:"+t,targetKinds[t],"",tab===t?"on":"")).join("")}
      <div class="grow"></div>${box("含下级部门",s.children,"data-children")}</div><div class="pick-summary row"></div><div class="pick-list"></div>`,
      async()=>{
        let chosen=target,updated=s;
        if(!g){
          chosen=gs[+$(".destination",d).value];
          updated=copy(spec(chosen));
          for(const t of keys(targetKinds))updated.targets[t]=[...new Set([...updated.targets[t],...s.targets[t]])];
          if(s.targets.units.length)updated.children=s.children;
        }
        if(g&&base===JSON.stringify(s.targets)&&s.children===spec(target).children)return;
        return saveGroup(chosen.key,updated);
      },{cls:"member-modal",note:btn("directory","通讯录","org","link")+(!g?`<select class="destination" aria-label="目标权限组">${opt(Object.fromEntries(gs.map((a,i)=>[i,spec(a).name])),0)}</select>`:hint("确定后保存为草稿"))});
    if(!g){s.targets=freshSpec().targets;s.children=false;$("[data-children]",d).checked=false;}
    const list=$(".pick-list",d),search=$("input[type=search]",d);
    function item(t,key,name,depth=0,fold=false,note=""){
      const on=s.targets[t].includes(key);
      return `<div class="pick-row" style="padding-left:${depth*18+2}px">
        ${fold?ib("expand",expanded.has(key)?"收起"+name:"展开"+name,expanded.has(key)?"down":"next").replace("<button",`<button data-key="${e(key)}"`):""}
        <label>${glyph(t==="units"?"org":t==="people"?"user":"users")}<span>${e(name)} <small>${e(note)}</small></span>
          <input type="checkbox" aria-label="${e(name)}" data-pick="${t}" value="${e(key)}" ${on?"checked":""}></label></div>`;
    }
    function tree(u,depth=0){
      if(!u.active)return "";
      return item("units",u.key,u.name,depth,true,u.count+" 人")+(expanded.has(u.key)?
        u.children.map(v=>tree(v,depth+1)).join("")+people.filter(p=>p.dept===u).map(p=>item("people",p.key,p.name,depth+2,false,p.number||"")).join(""):"");
    }
    function showPicked(){
      $(".pick-selected",d).innerHTML=chips(s,choices,true);
      $("[data-cmd=accept]",d).disabled=!g&&!Object.values(s.targets).some(v=>v.length);
      $(".pick-summary",d).textContent=tab==="people"?"全部成员　已选 "+s.targets.people.length+"/"+choices.people.length:"";
      all("[data-pick]",d).forEach(n=>n.checked=s.targets[n.dataset.pick].includes(n.value));
    }
    function draw(){
      const target=tab==="units"&&search.value?["units","people"]:[tab];
      const treeMode=tab==="units"&&!search.value;
      const available=treeMode?[]:target.flatMap(t=>choices[t].filter(x=>ui.searchMatch([x.name,x.note].join(" "),search.value)).map(x=>[t,x]));
      list.innerHTML=(treeMode?units.filter(u=>u.parent==null).map(u=>tree(u)).join(""):
        available.slice(0,showCount).map(([t,x])=>item(t,x.key,x.name,0,false,x.note)).join(""))||hint("暂无匹配成员");
      if(available.length>showCount)list.insertAdjacentHTML("beforeend",btn("showMore","加载更多","","link"));
      showPicked();
    }
    search.oninput=()=>{showCount=50;draw();};

    d.addEventListener("click",ev=>{
      const b=ev.target.closest("button");if(!b)return;
      const [cmd,key]=b.dataset.cmd.split(":");
      if(cmd==="pickTab"||cmd==="directory"){
        tab=key||"units";showCount=50;search.value="";
        all(".pick-tabs button",d).forEach(n=>n.classList.toggle("on",n.dataset.cmd==="pickTab:"+tab));draw();
      }
      if(cmd==="showMore"){showCount+=50;draw();}
      if(cmd==="unpick"){updateChoices(s.targets[b.dataset.kind],b.dataset.key,false);d.modified=true;showPicked();}
      if(cmd==="expand"){
        const k=b.dataset.key;if(expanded.has(k))expanded.delete(k);else expanded.add(k);draw();
      }
    });
    d.addEventListener("change",ev=>{
      const n=ev.target;
      if(n.dataset.pick){updateChoices(s.targets[n.dataset.pick],n.value,n.checked);showPicked();}
      if(n.hasAttribute("data-children"))s.children=n.checked;
    });
    draw();
  }
  function publishCmd(cmd,arg,b){
    const g=groups()[+arg];
    if(cmd==="pub"){pubTab=+arg;redraw();$(".publication-body").scrollTop=0;}
    if(cmd==="doc"&&pubTab===2)return info("视图","可设置表格字段、筛选、分组和排序。在权限组的其他设置中关联后，成员可以从报价台账切换视图。");
    if(cmd==="doc"&&pubTab===1)return window.open("https://hc.finecloud.com/app/doc/10758","_blank","noopener,noreferrer");
    if(cmd==="doc")info("对成员发布","点击权限组下方的成员框选择部门、成员或角色。确定只会保存草稿。点击“授权管理”核对名单后，填写原因并确认发布。");
    if(cmd==="publishedLink")return publishedLink();
    if(cmd==="public"){publicTab=+arg;return redraw();}
    if(cmd==="multi")return multiRule();
    if(cmd==="sortGroups")return reorderGroups();
    if(cmd==="fromTemplate")return menu(b,Object.entries(def().templates).map(([key,t])=>[t.name,()=>editGroup(null,false,key)]));
    if(cmd==="newView"||cmd==="editView"||cmd==="copyView")return editView(arg,"",cmd==="copyView");
    if(cmd==="deleteView")return dialog("删除视图",hint(`删除「${pref().views[arg].name}」后，关联成员将不能再选择这个视图，原报价会保留。`),
      ()=>configure({mode:"viewDelete",id:arg},"","已删除视图"),{ok:"删除"});
    if(cmd==="members")memberPicker(g);
    if(cmd==="newGroup"||cmd==="editGroup"||cmd==="copyGroup")editGroup(g,cmd==="copyGroup");
    if(cmd==="settings")menu(b,[
      ...["view","print","button"].map(k=>[kindTitle[k]+"设置",()=>groupTools(g,k)])]);
    if(cmd==="groupAccess")menu(b,[
      ["设置成员",()=>memberPicker(g)],["核对名单并发布",()=>tools.publish(g.key,"publish")],
      ...(g.draft&&g.published?[["放弃修订",()=>tools.publish(g.key,"discard")]]:[]),
      ["权限核验",()=>tools.showTools("verify")],["变更记录",()=>tools.showTools("log")]
    ]);
    if(cmd==="enable")tools.publish(g.key,g.enabled?"disable":"publish");
    if(cmd==="disableAll"||cmd==="enableAll")return bulkToggle(cmd==="enableAll");
    if(cmd==="delGroup")return dialog("删除权限组",hint(`删除「${spec(g).name}」会撤销 ${g.effective.length} 人的本组权限，并解除视图、打印模板和自定义按钮的关联。原报价会保留。`)+reasonField(),
      d=>configure({id:g.key,mode:"delete"},reasonText(d),"权限组已删除"),{ok:"确认删除"});
  }

// Management and the sales portal share records, version checks and lifecycle rules.
  let records=[],loaded=false,loading=false,loadError="",rowState=new URLSearchParams(location.search).get("source")==="history"?"history":"active",query="",sortRules=[];
  let groupBy=[],pageNo=1,pageSize=20,dense=40,fitColumns=false,filters=[],filterMode="all",generation=0;
  const hiddenCols=new Set(),checkedRows=new Set(),widths=new Map();
  const states={active:"数据管理",history:"历史报价",trash:"数据回收站",archived:"数据归档"};
  const stages=def().filters.stage.values;
  const time=v=>v?new Date(v).toLocaleString("zh-CN",{hour12:false}):"";
  const ledger="/api/workspace/quote-ledger";
  const money=v=>v==null?"":(v/100).toFixed(2);
  const selectedRecords=()=>matching().filter(r=>checkedRows.has(r.id));
  async function readApi(suffix="",data){
    const response=await fetch(ledger+suffix,{credentials:"same-origin",cache:"no-store",signal:ctl.signal,
      headers:{"X-NODO-Request":"sales-workspace","Content-Type":"application/json"},
      ...(data?{method:"POST",body:JSON.stringify(data)}:{})});
    if(!response.ok){
      const error=await response.json().catch(()=>({}));
      throw new Error(error.error||"操作未完成，请刷新核对报价和登录状态。");
    }
    return response.json();
  }
  async function commit(path,payload){
    if(busy)throw new Error("正在处理上一次提交，请稍候。");
    busy=true;
    try{return await readApi(path,payload);}finally{busy=false;}
  }
  function normalize(row){
    const stage=stages[row.stage]||row.stage||"";
    const assignee=row.stage==="stopped"?"":row.stage==="costing"?row.costing:row.stage==="approval"?row.reviewer:row.owner;
    const lines=row.lines?.map((l,i)=>{
      const cents=row.unitPrices?.[i];
      return ["","","","",l.name,l.model,l.specification,l.quantity,l.unit,money(cents),cents==null?"":money(Math.round(cents*Number(l.quantity))),l.requirements||""];
    });
    const decision=row.followups?.find(f=>f.overall&&["won","lost"].includes(f.outcome));
    return {...row,stageKey:row.stage,costTime:time(row.costTime),updatedRaw:row.updated,author:row.owner,type:row.projectType,title:row.subject||row.code,assignee,lines,
      track:row.followups?.map(f=>[time(f.at),f.note]),closed:decision?(decision.outcome==="won"?"成交":"丢标"):"",
      closeTime:time(decision?.at),reason:decision?.outcome==="lost"?decision.note:"",
      deletedAt:time(row.deletedAt),source1:row.source1??row.files?.map(f=>f.name).join("、"),costOwner:row.costing,approvalOwner:row.reviewer,
      order:row.salesOrder?"已转单":"",cost:money(row.costCents),amount:money(row.amountCents),profit:money(row.profitCents),
      rate:row.profitCents!=null&&row.amountCents?(row.profitCents/row.amountCents*100).toFixed(2)+"%":"",
      audit:row.opinion||"",created:time(row.createdAt),updated:time(row.updated),submitted:time(row.submittedAt),stage,
      current:row.approvalStep||({selection:"报价备案",costing:"成本核算",costed:"商务报价",revision:"商务报价",approval:"报价审核",approved:"项目跟踪",sent:"项目跟踪"})[row.stage]||""};
  }
  let linkedQuote=new URLSearchParams(location.hash.slice(1)).get("quote");
  let syncJob=null,syncTimer,syncPosting=false,syncPanel=null,syncSequence=0;
  const syncing=()=>syncPosting||["running","login"].includes(syncJob?.status);
  function syncNote(job){
    if(syncPosting)return "正在连接";
    if(!job)return "等待连接";
    if(job.status==="idle")return "同步说明";
    if(job.status==="login")return "请在 Chrome 登录简道云";
    if(job.status==="running")return job.found==null?"正在查找新报价":`正在核对 ${job.done}/${job.total}`;
    if(job.status==="partial")return job.discoveryError?"新增核对未完成":`${job.failed.length} 单未更新`;
    if(job.status==="failed")return "同步未完成";
    if(job.imported)return `新导入 ${job.imported} 单`;
    return job.counts.changed?`更新 ${job.counts.changed} 单`:"已是最新";
  }
  function syncDetails(){
    const job=syncJob;
    const info=hint("从简道云导入新报价，并核对所有已导入的历史报价。不受筛选和勾选影响，保留旧记录，不发起审批或抄送。")+
      (job?.since?hint("起始提交时间 "+job.since+"（含同秒）"):"");
    if(!job||job.status==="idle")return info+hint("首次同步或会话过期时，请在独立的 Chrome 窗口登录简道云。");
    const counts=job.found==null?null:job.counts,issues=job.failed||[];
    const message=job.status==="running"&&!counts?"正在查找简道云新增报价":job.message;
    return `${info}<div class="sync-summary"><strong>${e(message)}</strong>
      ${job.discoveryError?hint(job.discoveryError):""}
      ${counts?`<progress value="${job.done}" max="${job.total}" aria-label="已核对报价"></progress>
        <div class="sync-metrics"><span>核对 ${job.done}/${job.total} 单</span><span>新导入 ${job.imported||0} 单</span><span>更新 ${counts.changed} 单</span><span>未完成 ${job.total-job.done+issues.length} 单</span></div>
        <div class="sync-metrics"><span>新增附件 ${counts.attachments}</span><span>流程动态 ${counts.flow}</span><span>数据日志 ${counts.logs}</span><span>评论 ${counts.comments}</span></div>`:""}
      ${job.ended?hint("结束时间 "+job.ended):""}</div>`+
      issues.map(v=>`<div class="sync-failure"><b>${e(v.code)}</b><span>${e(v.reason)}</span></div>`).join("");
  }
  function updateSync(){
    const button=$('[data-cmd="syncHistory"]'),note=$('[data-cmd="syncInfo"]');
    if(button&&note){
      button.disabled=!syncJob||syncing();
      button.setAttribute("aria-busy",String(!!syncing()));
      const retry=["failed","partial"].includes(syncJob?.status);
      button.lastChild.textContent=syncing()?"同步中":retry?"重试同步":"同步";
      note.textContent=syncNote(syncJob);
      note.classList.toggle("warn",retry||syncJob?.status==="login");
      note.title=syncJob?.message||"查看同步范围和登录说明";
    }
    if(syncPanel?.open)$(".sync-body",syncPanel).innerHTML=syncDetails();
  }
  function trackSync(job){
    clearTimeout(syncTimer);
    syncJob=job;updateSync();
    if(!disposed&&syncing()&&!syncPosting)syncTimer=setTimeout(()=>checkSync(false),1200);
  }
  async function checkSync(start){
    if(start&&(syncing()||rowState!=="history"||!syncJob))return;
    const sequence=++syncSequence;
    if(start){syncPosting=true;updateSync();}
    let job;
    try{
      job=start?await readApi("/manage",{action:"syncHistory"}):await readApi("/manage?historySync=1");
    }catch(err){
      if(disposed||sequence!==syncSequence)return;
      syncPosting=false;
      trackSync({status:"failed",message:err.message,failed:[]});
      toast(err.message);return;
    }
    if(disposed||sequence!==syncSequence)return;
    const wasLogin=syncJob?.status==="login";
    syncPosting=false;trackSync(job);
    if(job.status==="login"&&!wasLogin&&page==="data"&&rowState==="history")toast(job.message);
    if(syncing()||rowState!=="history")return;
    const current=generation;
    try{
      const result=await readApi("/manage?historyRows=1");
      if(disposed||current!==generation||rowState!=="history"||sequence!==syncSequence)return;
      records=result.records;
      if(page==="data"){
        const grid=$(".grid-wrap"),left=grid?.scrollLeft,top=grid?.scrollTop;
        paintGrid();grid?.scrollTo(left,top);
        toast(job.status==="done"?`已核对 ${job.done} 单，新导入 ${job.imported||0} 单，更新 ${job.counts.changed} 单。`:job.message);
      }
    }catch(err){if(!disposed)toast("结果刷新失败，请点击刷新。");}
  }
  async function fetchGrid(){
    const current=++generation;
    loading=true;loadError="";paintGrid();
    try{
      const historical=rowState==="history";
      const result=await readApi(historical?"/manage?historyRows=1":"/manage");
      if(disposed||generation!==current)return;
      records=historical?result.records:result.records.map(normalize);
      if(historical&&!syncPosting)trackSync(result.sync);
      loaded=true;
      if(linkedQuote&&page==="data"){
        const target=records.find(r=>r.id===linkedQuote);linkedQuote=null;
        if(target)showRecord(target);else toast("此报价不存在或不可访问。");
      }
    }catch(err){
      if(!disposed&&current===generation){loadError=err.message;records=[];loaded=false;}
    }finally{
      if(current===generation){loading=false;if(!disposed&&page==="data")paintGrid();}
    }
  }
  function refreshSaved(message){
    checkedRows.clear();
    fetchGrid();
    setTimeout(()=>{if(!disposed)toast(message);},0);
  }
  function columns(){
    const fixed=[["title","标题",144]],sizes={code:126,subject:168,customer:160,generate:150,owner:110,costOwner:156,approvalOwner:156};
    const cols=(rowState==="history"?formSeed.flat().filter(f=>f.key!=="progress"&&(f.type!=="附件"||records.some(r=>r.historyData))):fields()).filter(f=>!["分割线","按钮","多标签页"].includes(f.type)).flatMap(f=>isLine(f)?
      f.options.map((v,i)=>[f.key+"."+i,v.replace(/^\*/,""),Math.max(112,v.length*14+26),f.name]):
      [[f.key,f.name,sizes[f.key]||Math.max(96,f.name.length*14+26)]]);
    return [...fixed,...(rowState==="trash"?[["deletedBy","删除人",108],["deletedAt","删除时间",175]]:[]),...cols,["author","提交人",110],["submitted","提交时间",170],["updated","更新时间",170],["stage","流程状态",110],["current","当前节点",110],["assignee","当前负责人",120]];
  }
  function displayValue(r,k){
    const [col,index]=k.split(".");
    const v=r[col];
    if(col==="progress"&&Number.isInteger(v))return v+"%";
    return Array.isArray(v)?(index!=null?v.map(line=>line[index]).filter(Boolean):v).join("、"):v??"";
  }
  const columnOptions=()=>Object.fromEntries(columns().map(([k,name,,group])=>[k,(group?group+" · ":"")+name]));
  const sortColumns=()=>Object.fromEntries(columns().filter(([k,,,parent])=>!parent&&!k.includes(".")).map(([k,n])=>[k,n]));
  const memberColumns=new Set(["owner","costOwner","approvalOwner","author","assignee","costBy","successor","confirmer","confirmed"]);
  const numbers=new Set(["cost","cabinetQuantity","amount","review","profit","rate","price","margin","progress"]);
  const summaries=new Map(),metrics={sum:"求和",avg:"平均值",max:"最大值",min:"最小值",filled:"已填写",empty:"未填写"};
  function summaryFooter(cols,list){
    if(!list.length)return "";
    return `<tfoot><tr><td></td>${cols.map(([k,n])=>{
      const mode=summaries.get(k);
      let label="数据汇总";
      if(mode){
        const cells=list.map(r=>displayValue(r,k)).filter(v=>v!==""&&v!=null);
        const count=mode==="filled"||mode==="empty";
        let result=null;
        if(count)result=mode==="empty"?list.length-cells.length:cells.length;
        else{
          const values=cells.map(v=>Number(String(v).replace(/%$/,""))).filter(Number.isFinite);
          if(values.length)result=mode==="max"||mode==="min"?values.reduce((a,x)=>Math[mode](a,x)):
            values.reduce((a,v)=>a+v,0)/(mode==="avg"?values.length:1);
        }
        const suffix=!count&&["rate","margin","progress"].includes(k)?"%":"";
        label=metrics[mode]+" "+(result===null?"—":result.toLocaleString("zh-CN",{maximumFractionDigits:2})+suffix);
      }
      return `<td>${btn("metric:"+k,label,"down","summary-button"+(!mode&&!numbers.has(k)?" optional-total":""),`aria-label="${e(n+" "+label)}"`)}</td>`;
    }).join("")}</tr></tfoot>`;
  }
  function metricMenu(key,b){
    const choices=numbers.has(key)?metrics:{filled:metrics.filled,empty:metrics.empty};
    menu(b,[...Object.entries(choices).map(([m,n])=>[n,()=>{summaries.set(key,m);paintGrid();}]),
      ["取消汇总",()=>{summaries.delete(key);paintGrid();}]]);
  }
  function sortDialog(){
    const choices=sortColumns(),rules=copy(sortRules);
    const d=dialog("排序",hint("依次应用排序规则，每个字段可选一次，最多 5 个字段。")+
      '<div class="order-list"></div>'+btn("add","添加排序规则","plus","link"),()=>{
        if(rules.some(r=>!r.key)||new Set(rules.map(r=>r.key)).size!==rules.length)throw new Error("请选择不同的排序字段。");
        sortRules=rules;pageNo=1;redraw();
      },{note:btn("clear","清空排序","","link")});
    function draw(){
      const root=$(".order-list",d);
      root.innerHTML=rules.map(({key,order},i)=>`<div class="row contains"><select aria-label="排序字段 ${i+1}">${opt({"":"选择字段",...choices},key)}</select>
        <select aria-label="顺序 ${i+1}">${opt(memberColumns.has(key)?{"1":"按相同值排序"}:{"1":"升序","-1":"降序"},order)}</select>
        ${btn("up","上移","","link",i?"":"disabled")}${ib("remove","删除排序规则","x")}</div>`).join("");
      all(".row",root).forEach((el,i)=>{
        const [col,order]=all("select",el);
        col.onchange=()=>{rules[i]={key:col.value,order:1};draw();};
        order.onchange=()=>{rules[i].order=Number(order.value);};
        $("[data-cmd=remove]",el).onclick=()=>{rules.splice(i,1);d.modified=true;draw();};
        $("[data-cmd=up]",el).onclick=()=>{rules.splice(i-1,0,rules.splice(i,1)[0]);d.modified=true;draw();};
      });
      $("[data-cmd=add]",d).disabled=rules.length>=5;
    }
    $("[data-cmd=clear]",d).onclick=()=>{rules.length=0;d.modified=true;draw();};
    $("[data-cmd=add]",d).onclick=()=>{rules.push({key:"",order:1});d.modified=true;draw();};
    if(!rules.length)rules.push({key:"",order:1});
    draw();
  }
  function sortIndicator(k){
    const i=sortRules.findIndex(r=>r.key===k);
    return i<0?"":(sortRules[i].order===1?" ↑":" ↓")+(sortRules.length>1?i+1:"");
  }
  function compareValue(a,b,k){
    const av=displayValue(a,k),bv=displayValue(b,k);
    const original={updated:"updatedRaw",submitted:"submittedAt",created:"createdAt"};
    if(rowState!=="history"&&Object.hasOwn(original,k))return String(a[original[k]]||"").localeCompare(String(b[original[k]]||""));
    if(numbers.has(k)&&av!==""&&bv!=="")return parseFloat(av)-parseFloat(bv);
    return String(av).localeCompare(String(bv),"zh-CN",{numeric:true});
  }
  function matching(){
    const match=records.filter(r=>r.state===rowState&&(!filters.length||filters[filterMode==="all"?"every":"some"](rule=>matchesFilter(r,rule)))&&
      (!query||ui.searchMatch([r.code,r.owner,r.subject,r.customer,r.customerAlias,r.type,r.stage,r.requirement,r.assignee,r.title,r.current,r.costOwner,r.approvalOwner].join(" "),query)));
    if(groupBy.length||sortRules.length)match.sort((a,b)=>{
      for(const k of groupBy){
        const diff=compareValue(a,b,k);
        if(diff)return diff;
      }
      for(const rule of sortRules){
        const change=rule.order*compareValue(a,b,rule.key);
        if(change)return change;
      }
      return 0;
    });
    return match;
  }
  function dataPage(){
    return `<div class="data-tools">${rowState==="active"?btn("add","添加","plus","solid"):btn("state:active","返回","back","border")}<i></i>
      ${rowState==="history"?'<strong class="history-label">历史报价 · 只读</strong>'+btn("syncHistory","同步","refresh","solid",'disabled title="从简道云导入新报价并更新全部已导入的历史报价"')+
        btn("syncInfo","同步说明","","sync-note",'aria-live="polite" aria-label="查看同步详情"')+btn("export","导出","upload"):rowState==="active"?btn("import","导入","import")+btn("state:history","历史报价","clock")+btn("export","导出","upload")+btn("change:trash","删除","trash")+btn("batch","批量操作","table")+btn("workflow","流程操作","down","tail"):btn("change:active","恢复","undo")+(rowState==="trash"?btn("purge","彻底删除","trash","red"):"")+btn("export","导出","upload")}
      ${rowState==="history"?hint("保留来源流程状态，不生成待办"):btn("log","操作记录","clock")}${rowState==="history"?"":btn("state:trash","数据回收站","trash",rowState==="trash"?"on":"")}${rowState==="history"?"":btn("state:archived","数据归档","archive",rowState==="archived"?"on":"")}
      <span class="grow"></span>${findInput("搜索数据")}${btn("filter","筛选","filter",filters.length?"filter active":"filter")}<i></i>
      ${ib("columns","显示字段","columns",hiddenCols.size?"on":"")}${ib("sort","排序","sort",sortRules.length?"on":"")}${ib("group","分组","org",groupBy.length?"on":"")}${ib("refresh","刷新","refresh")}${ib("expand","全屏","scan")}</div>
      <div class="quick-status row" hidden>等待保存快捷编辑<span class="grow"></span>${btn("quickDiscard","取消修改","","link")}${btn("quickSave","立即保存","","solid")}</div><div class="grid-wrap"></div><div class="grid-footer"></div>`;
  }
  function columnHeaders(cols){
    let top="",bottom="";
    const heading=([k,n])=>btn("header:"+k,n+sortIndicator(k),"down","column-menu",`title="${e(n)}"`)+
      `<span role="separator" aria-orientation="vertical" tabindex="0" aria-label="调整${e(n)}列宽" data-resize="${e(k)}" aria-valuemin="80" aria-valuemax="600" title="拖动调整列宽，双击还原"></span>`;
    for(let i=0;i<cols.length;){
      const [,name,,group]=cols[i];
      if(!group){top+=`<th rowspan="2">${heading(cols[i])}</th>`;i++;continue;}
      let width=0;
      while(i<cols.length&&cols[i][3]===group){
        bottom+=`<th>${heading(cols[i++])}</th>`;width++;
      }
      top+=`<th colspan="${width}">${e(group)}</th>`;
    }
    return `<tr><th rowspan="2">${box("",false,'data-page-check aria-label="选择本页"')}</th>${top}</tr><tr>${bottom}</tr>`;
  }
  function emptyTable(){
    return `<div class="empty-grid"><svg viewBox="0 0 180 130" aria-hidden="true">
      <ellipse cx="91" cy="117" rx="69" ry="7" fill="#eaf3ff"/><path fill="#f4f8fe" d="M17 93a72 72 0 0 1 142-9L145 114H27Z"/>
      <path fill="#deebfc" d="M10 56q7-9 14-6 9-19 24-2 11-3 14 8Zm112 12q6-8 14-7 12-13 21 2 6-1 12 5Z"/>
      <path d="m95 38 57-21v36L95 43Z" fill="#e1edff"/><path d="M73 108 83 50h17l11 58Z" fill="#9dbdeb"/>
      <path d="m77 85 27-15 3 15-33 17ZM82 56l19-1 1 8-23 10Z" fill="white"/>
      <path d="M80 48V32h22v16M74 49h34M91 20v-8" fill="#e7f0fc" stroke="#7099d4" stroke-width="3"/>
      <path d="m74 32 17-14 17 14Z" fill="#88ace0"/><rect x="87" y="35" width="8" height="11" rx="2" fill="#aecaf2"/>
      <path d="M29 114q15-28 39-14 13-10 35-2 30-13 46 16Z" fill="#c9def7"/></svg>${e(loadError||(loading?"正在读取报价…":"暂无数据"))}</div>`;
  }
  const quickKeys={subject:"subject",due:"due",type:"projectType",requirement:"requirement",progress:"progress"};
  let quick=null,detailTimer;
  function cellMarkup(r,k){
    const v=displayValue(r,k);
    const can=r.editable&&Object.hasOwn(quickKeys,k);
    return `<td title="${e(v)}"${can?` data-quick="${k}"`:""}><span>${e(v)}</span>${can?
      btn("quick:"+k,"✎","","quick",`aria-label="快捷编辑${e(columnOptions()[k])}"`):""}</td>`;
  }
  function discardQuick(){
    if(!quick)return;
    clearTimeout(quick.timer);
    quick=null;if($(".quick-status"))$(".quick-status").hidden=true;paintGrid();
  }
  async function flushQuick(){
    if(!quick||busy)return;
    const pending=quick;
    clearTimeout(pending.timer);
    if(!keys(pending.changes).length)return discardQuick();
    try{
      await commit("/manage",{action:"edit",items:compactItems([pending.row]),values:pending.changes});
      if(quick===pending){quick=null;if($(".quick-status"))$(".quick-status").hidden=true;refreshSaved("已保存快捷编辑");}
    }catch(err){
      if(disposed)return;
      const d=dialog("快捷编辑未保存",hint(err.message)+hint("可复制下方内容后重新核对原报价。")+
        simpleTable(["字段","待保存"],Object.entries(pending.changes).map(([k,v])=>[columnOptions()[k==="projectType"?"type":k],v])),
        ()=>{discardQuick();fetchGrid();},{ok:"放弃本次修改并刷新",cancel:()=>{if(!disposed)toast("修改尚未保存，请重新编辑或取消。");}});
      $(".dbody",d).scrollTop=0;
    }
  }
  function editCell(td){
    clearTimeout(detailTimer);
    if(!td||busy||$("input,select,textarea",td))return;
    const r=records.find(r=>r.id===td.closest("tr").dataset.id),k=td.dataset.quick,field=quickKeys[k];
    if(!r?.editable||!field)return;
    if(quick&&r.id!==quick.row.id){flushQuick();return;}
    quick??={row:r,changes:{},timer:0};
    const current=quick;
    clearTimeout(current.timer);
    const before=String(current.changes[field]??r[field]??"");
    const html=k==="progress"?`<input type="number" min="0" max="100" step="1" value="${e(before)}">`:
      k==="due"?`<input type="date" value="${e(before)}">`:k==="type"?
      `<select><option value="">请选择</option>${listOptions(formSeed[0].find(f=>f.key==="type").options,before)}</select>`:
      k==="requirement"?`<textarea maxlength="2000">${e(before)}</textarea>`:txt(before,'maxlength="200"');
    const old=td.innerHTML;
    td.innerHTML=html;td.classList.add("editing");
    const node=td.firstElementChild;
    node.setAttribute("aria-label",columnOptions()[k]);
    node.focus();
    if(k==="subject")node.select();
    function finish(cancel){
      if(quick!==current||!node.isConnected)return;
      node.onblur=null;
      const value=cancel?before:node.value.trim();
      if(k==="subject"&&!value){
        toast("项目名称不能为空");node.onblur=()=>finish(false);node.focus();return;
      }
      if(!cancel&&k==="progress"&&!node.validity.valid){
        toast("项目进度请输入 0 到 100 的整数");node.onblur=()=>finish(false);node.focus();return;
      }
      if(String(r[field]??"")===value)delete current.changes[field];
      else current.changes[field]=value;
      td.innerHTML=old;td.classList.remove("editing");
      $("span",td).textContent=k==="progress"&&value!==""?value+"%":value;
      td.classList.toggle("pending",Object.hasOwn(current.changes,field));
      $(".quick-status").hidden=!keys(current.changes).length;
      if(!keys(current.changes).length){quick=null;return;}
      current.timer=setTimeout(flushQuick,2000);
    }
    node.onblur=()=>finish(false);
    node.onkeydown=ev=>{
      ev.stopPropagation();
      if(ev.key==="Escape"||ev.key==="Enter"&&(k!=="requirement"||ev.ctrlKey||ev.metaKey)){
        ev.preventDefault();finish(ev.key==="Escape");
      }
    };
  }
  function bindColumnSizes(grid,cols,sizes){
    const table=$(".records",grid),columns=all("col",table),grips=all("[data-resize]",table);
    const indexes=new Map(cols.map(([k],i)=>[k,i]));
    function resize(grip,x){
      const i=indexes.get(grip.dataset.resize);
      if(i==null)return;
      const w=Math.max(80,Math.min(600,Math.round(x)));
      if(w===sizes[i])return;
      if(fitColumns){
        cols.forEach(([key],j)=>widths.set(key,sizes[j]));
        fitColumns=false;
        $(".grid-footer [data-cmd=fit]")?.classList.remove("on");
      }
      table.style.width=(parseFloat(table.style.width)+w-sizes[i])+"px";
      columns[i+1].style.width=w+"px";
      grip.setAttribute("aria-valuenow",w);
      widths.set(grip.dataset.resize,w);
      sizes[i]=w;
    }
    for(const grip of grips){
      const i=indexes.get(grip.dataset.resize);
      grip.setAttribute("aria-valuenow",sizes[i]);
      grip.onpointerdown=ev=>{
        if(quick||ev.button!==0||!ev.isPrimary)return;
        ev.stopPropagation();grip.setPointerCapture(ev.pointerId);
        const start=ev.clientX,base=sizes[i];
        grip.onpointermove=e=>{if(e.pointerId===ev.pointerId)resize(grip,base+e.clientX-start);};
        grip.onpointercancel=()=>resize(grip,base);
        grip.onlostpointercapture=()=>{grip.onpointermove=grip.onpointercancel=null;};
      };
      grip.ondblclick=()=>{if(!quick)resize(grip,cols[i][2]);};
      grip.onkeydown=ev=>{
        if(quick||!["ArrowLeft","ArrowRight","Home","End","Enter"].includes(ev.key))return;
        ev.preventDefault();ev.stopPropagation();
        const step=ev.shiftKey?40:10;
        resize(grip,({ArrowLeft:sizes[i]-step,ArrowRight:sizes[i]+step,Home:80,End:600,Enter:cols[i][2]})[ev.key]);
      };
    }
  }
  function paintGrid(){
    const grid=$(".grid-wrap");if(!grid)return;
    const list=matching(),totalPages=Math.max(1,Math.ceil(list.length/pageSize));
    pageNo=Math.max(1,Math.min(totalPages,pageNo));
    const rows=list.slice((pageNo-1)*pageSize,pageNo*pageSize),cols=columns().filter(([key])=>!hiddenCols.has(key));
    let last;
    const groups=[],parents=[];
    const html=rows.map(r=>{
      let title="";
      if(groupBy.length){
        const labels=groupBy.map(k=>String(displayValue(r,k)));
        const first=labels.findIndex((value,i)=>!last||last[i]!==value);
        if(first!==-1){
          const fields=columnOptions();
          title=labels.slice(first).map((value,i)=>{
            const depth=i+first;
            parents[depth]=groups.push({depth,size:0,expanded:true})-1;
            return `<tr class="grouping" data-level="${depth}"><td colspan="${cols.length+1}">
              <button type="button" data-fold="${parents[depth]}" aria-expanded="true" style="margin-left:${depth*18}px">
              ${glyph("down")}${e(fields[groupBy[depth]])}　${e(value||"未填写")}<small></small></button></td></tr>`;
          }).join("");
          last=labels;
        }
        for(const index of parents)groups[index].size++;
      }
      return title+`<tr data-id="${e(r.id)}" tabindex="0" aria-label="${e(r.code||r.title)}"><td>${box("",checkedRows.has(r.id),`aria-label="选择${e(r.code||r.title)}"`)}</td>
        ${cols.map(([k])=>cellMarkup(r,k)).join("")}</tr>`;
    }).join("");
    grid.style.setProperty("--row",dense+"px");
    const cellWidths=cols.map(([k,,w])=>fitColumns?Math.min(320,Math.max(w,...rows.map(r=>String(displayValue(r,k)).length*14+24))):(widths.get(k)||w));
    const width=cellWidths.reduce((a,x)=>a+x,36);
    grid.innerHTML=`<table class="records ${rowState==="history"?"historical":""}" style="width:${width}px"><colgroup><col style="width:36px">${cellWidths.map(w=>`<col style="width:${w}px">`).join("")}</colgroup>
      <thead>${columnHeaders(cols)}</thead><tbody>${html}</tbody>${summaryFooter(cols,list)}</table>${rows.length?"":emptyTable()}`;
    const selectAll=$("[data-page-check]");
    if(groups.length)for(const button of all("[data-fold]",grid)){
      const group=groups[button.dataset.fold];
      $("small",button).textContent="本页 "+group.size+" 条";
      button.onclick=()=>{
        if(quick)return;
        group.expanded=!group.expanded;
        button.setAttribute("aria-expanded",group.expanded);
        let depth=Infinity;
        for(const tr of all("tbody tr",grid)){
          const header=$("[data-fold]",tr);
          if(header){
            const item=groups[header.dataset.fold];
            if(item.depth<=depth)depth=Infinity;
            tr.hidden=Number.isFinite(depth);
            if(!tr.hidden&&!item.expanded)depth=item.depth;
          }else tr.hidden=Number.isFinite(depth);
        }
        sync();
      };
    }
    function sync(){
      const folded=groups.length?all("tbody tr[data-id][hidden]",grid).length:0;
      selectAll.title=folded?"选择本页，含折叠的 "+folded+" 条":"选择本页";
      selectAll.checked=!!rows.length&&rows.every(r=>checkedRows.has(r.id));
      selectAll.indeterminate=!selectAll.checked&&rows.some(r=>checkedRows.has(r.id));
      $(".grid-footer").innerHTML=`${ib("density","行高","height","border")}${ib("fit","自适应列宽","columns",fitColumns?"border on":"border")}
        <select aria-label="每页条数">${opt({20:"20 条/页",50:"50 条/页",100:"100 条/页",200:"200 条/页"},pageSize)}</select>
        <span>${checkedRows.size?`已选 ${checkedRows.size} 条　`:""}${rows.length} 条 / 共 ${list.length} 条${folded?"（含折叠 "+folded+" 条）":""}</span>
        <span class="grow"></span>${btn("prev","","back","sq",`aria-label="上一页" ${pageNo===1?"disabled":""}`)}
        <span>${pageNo} / ${totalPages}</span>${btn("next","","next","sq",`aria-label="下一页" ${pageNo===totalPages?"disabled":""}`)}`;
      $(".grid-footer select").onchange=ev=>{if(quick){ev.target.value=pageSize;return toast("请先完成快捷编辑。");}pageSize=+ev.target.value;pageNo=1;paintGrid();};
    }
    grid.onchange=ev=>{
      if(!ev.target.matches("input[type=checkbox]"))return;
      if(ev.target===selectAll)all("tbody input[type=checkbox]",grid).forEach(n=>n.checked=selectAll.checked);
      for(const tr of all("[data-id]",grid))checkedRows[$("input",tr).checked?"add":"delete"](tr.dataset.id);
      sync();
    };
    grid.onclick=ev=>{
      const tr=ev.target.closest("[data-id]");
      if(!tr||ev.target.closest("label,input,button,select,textarea"))return;
      const quickCell=ev.target.closest("[data-quick]");
      clearTimeout(detailTimer);
      if(quickCell&&(ev.detail>1||quick))return editCell(quickCell);
      if(quick)return flushQuick();
      const origin=ev.detail?{x:ev.clientX,y:ev.clientY}:null;
      const open=()=>{if(tr.isConnected){tr.focus({preventScroll:true});showRecord(records.find(r=>r.id===tr.dataset.id),origin);}};
      if(quickCell)detailTimer=setTimeout(open,300);else open();
    };
    grid.onkeydown=ev=>{
      if(ev.key==="Enter"&&ev.target.matches("[data-id]")){
        ev.preventDefault();
        if(!ev.repeat)ev.target.click();
      }
    };
    sync();
    bindColumnSizes(grid,cols,cellWidths);
  }
  function initGrid(){
    const search=$(".data-tools input");
    search.value=query;
    search.oninput=()=>{if(quick){search.value=query;return toast("请先保存或取消快捷编辑");}query=search.value.trim();checkedRows.clear();pageNo=1;paintGrid();};
    if(rowState==="history")updateSync();
    if(!loaded&&!loading)fetchGrid();else paintGrid();
  }
  function recordFacts(record,i){
    const defs=(sections()[i]?.fields||formSeed[i]).filter(f=>!["separator","generate","day"].includes(f.key));
    const display=defs.filter(f=>record[f.key]!=null&&record[f.key]!==""&&(!isLine(f)||record[f.key].length));
    return display.map(f=>`<div class="${isLine(f)||f.key==="requirement"?"full":""}">
      <small>${e(f.name)}</small>${isLine(f)?lineTable(f,record[f.key],false):`<div>${e(displayValue(record,f.key))}</div>`}</div>`).join("")||
      `<div class="full">${hint(["暂无可显示的备案信息","暂无可查看的核算明细","暂无可查看的商务报价","暂无审核意见","暂无跟进记录"][i])}</div>`;
  }
  // A half-width row with just one key intentionally leaves its right cell empty.
  const detailRows=[
    [["generate","code"],["day"],["customer"],["owner","customerAlias"],["unit"],["subject"],["type"],
     ["costOwner"],["approvalOwner"],["requirement"],["due"],["source1"],["source2"],["source3"],["source4"]],
    [["lines"],["cost","cabinetQuantity"],["costFile","costNote"],["separator"],["costBy","costTime"]],
    [["amount","review"],["profit","rate"],["quoteFile","reviewFile"],["comment"]],
    [["audit"],["decision"]],
    [["track"],["closed","closeTime"],["price"],["margin"],["reason"]],
    [["seq","register"],["order","typeAux"],["successor","confirmer"],["confirmed"]]
  ];
  const detailWide=new Set(["customer","unit","subject","costOwner","requirement","source1","source2","source3","source4","lines","separator","track","price","margin"]);
  const detailDefs=new Map(formSeed.flat().map(f=>[f.key,f]));
  const detailEdit={subject:"subject",type:"projectType",requirement:"requirement",due:"due",progress:"progress"};
  function detailTitle(r){
    if(r.state==="history"&&r.title)return r.title;
    return [r.customer,r.subject].filter(Boolean).join("")||r.title||r.code||"报价详情";
  }
  function detailAssignees(r){
    if(r.state==="history")return String(r.assignee||"").split(/[,，、]/).map(n=>n.trim()).filter(Boolean);
    return r.approval?.pending?.length?r.approval.pending:r.assignee?[r.assignee]:[];
  }
  function detailSystem(r){
    return `<div class="sheet-system">${[["提交人",r.author],["提交时间",r.submitted],["更新时间",r.updated],
      ["流程状态",r.stage],["当前节点",r.current],["当前负责人",r.closed||r.stoppedAt?"":detailAssignees(r).join("、")]]
      .map(([name,v])=>`<div><small>${name}</small><span>${e(v||"—")}</span></div>`).join("")}</div>`;
  }
  function detailTable(field,rows){
    const row=(v,i)=>`<tr><td>${i+1}</td>${field.options.map((name,j)=>`<td>${e(v[j]??"")}</td>`).join("")}</tr>`;
    return `<div class="sheet-lines" tabindex="0" aria-label="${e(field.name)}"><table><thead><tr><th>#</th>${field.options.map(n=>`<th>${e(n.replace(/^\*/,""))}</th>`).join("")}</tr></thead><tbody>${(rows||[]).map(row).join("")}</tbody></table></div>`;
  }
  function historyFiles(r,key){
    const files=r.historyData.attachments.filter(f=>f.field===key);
    return files.map(f=>{
      const version=files.some(other=>other!==f&&other.name===f.name)?
        `<span class="source-version">${f.addedAt?"同步于 "+e(f.addedAt):"初始版本"}</span>`:"";
      const href=ledger+"/manage?historyRows="+encodeURIComponent(r.id)+"&file="+encodeURIComponent(f.id);
      const size=f.size>=1048576?(f.size/1048576).toFixed(1)+" MB":f.size>=1024?Math.ceil(f.size/1024)+" KB":f.size+" B";
      return `<a class="sheet-original" download="${e(f.name)}" href="${e(href)}" title="下载原件 ${e(f.name)}">${glyph("file")}<span>${e(f.name)}${version}</span><small role="status">${size}</small>${glyph("import")}</a>`;
    }).join("");
  }
  async function downloadOriginal(ev){
    const link=ev.target.closest("a.sheet-original");
    if(!link)return;
    ev.preventDefault();
    if(link.getAttribute("aria-busy")==="true")return;
    if(link.nextElementSibling?.classList.contains("sheet-download-error"))link.nextElementSibling.remove();
    const label=$("small",link),size=label.textContent;
    link.setAttribute("aria-busy","true");label.textContent="下载中…";
    try{
      const response=await fetch(link.href,{credentials:"same-origin",cache:"no-store",signal:ctl.signal});
      if(!response.ok||!response.headers.get("Content-Type")?.startsWith("application/octet-stream")){
        const body=await response.json().catch(()=>({}));
        throw new Error(body.error||"请重新核对登录状态和历史附件权限。");
      }
      saveBlob(link.download,await response.blob());
    }catch(err){
      if(ctl.signal.aborted||!link.isConnected)return;
      const warning=document.createElement("div");
      warning.className="sheet-download-error";warning.setAttribute("role","alert");
      warning.textContent="下载失败，请点击文件重试。"+(err instanceof TypeError?"":err.message);
      link.after(warning);
    }finally{
      label.textContent=size;link.removeAttribute("aria-busy");
    }
  }
  function sheetFields(r,tab,hideEmpty=false){
    const layout=detailRows[tab].slice();
    if(tab===0&&r.progress!==""&&r.progress!=null)layout.push(["progress"]);
    const existing=new Set(layout.flat());
    // Keep custom fields from the local form designer without rearranging the imported schema.
    if(r.state!=="history"){
      for(const f of sections()[tab]?.fields||[])if(!existing.has(f.key)&&r[f.key]!=null&&r[f.key]!=="")layout.push([f.key]);
    }
    const fieldHtml=k=>{
      const f=detailDefs.get(k)||fields().find(x=>x.key===k);
      if(!f)return "";
      const full=detailWide.has(k),isSub=isLine(f),empty=Array.isArray(r[k])?!r[k].length:r[k]==null||r[k]==="";
      if(hideEmpty&&empty)return "";
      if(k==="separator")return '<div class="sheet-line-break" role="separator"><span>辅助线</span></div>';
      let value=isSub?detailTable(f,r[k]):e(String(displayValue(r,k)));
      const edit=r.editable&&detailEdit[k];
      if(r.historyData&&f.type==="附件"){
        value=historyFiles(r,k);
      }else if(r.state!=="trash"&&f.type==="附件"&&value&&r.files?.length){
        value=btn("sheetFiles",String(displayValue(r,k)),"file","sheet-file",`title="查看${e(f.name)}"`);
      }
      return `<div class="sheet-field ${full?"wide":""}" data-detail-field="${e(k)}">
        <div class="sheet-label">${e(f.name)}</div>
        ${isSub?value:`<div class="sheet-value${edit?" can-edit":""}">${value}${edit?ib("sheetEdit:"+edit,"编辑"+f.name,"edit"):""}</div>`}
      </div>`;
    };
    return layout.map(row=>{
      const contents=row.map(fieldHtml);
      if(!contents.some(Boolean))return "";
      return `<div class="sheet-row">${contents.map(v=>v||"<div></div>").join("")}</div>`;
    }).join("")||'<p class="sheet-empty">当前页签没有已填写的内容</p>';
  }
  function detailTime(value){
    if(!value)return "";
    const at=Date.parse(value),delta=Math.floor((Date.now()-at)/1000);
    if(!Number.isFinite(at))return e(String(value));
    const label=delta<0||delta>=7*86400?time(value):delta<60?"刚刚":delta<3600?Math.floor(delta/60)+"分钟前":
      delta<86400?Math.floor(delta/3600)+"小时前":Math.floor(delta/86400)+"天前";
    return `<time title="${e(time(value))}">${e(label)}</time>`;
  }
  function elapsedText(start,end){
    const diff=Math.floor((Date.parse(end)-Date.parse(start))/1000);
    if(!Number.isFinite(diff)||diff<0)return "";
    const days=Math.floor(diff/86400),hours=Math.floor(diff%86400/3600),minutes=Math.floor(diff%3600/60);
    return (days?days+"天":"")+(hours?hours+"小时":"")+(minutes?minutes+"分":"")+(diff%60+"秒");
  }
  function detailPerson(name,system=false){
    const text=name||(system?"系统机器人":"未指定");
    const directory=context(),people=directory.people.filter(p=>p.name===text);
    const picture=people.length===1&&!system?directory.data.thumbnails?.[people[0].key]:"";
    const avatar=picture&&/^data:image\/(?:png|jpeg|webp);base64,/i.test(picture)?
      `<img alt="" src="${e(picture)}">`:e(Array.from(text)[0]);
    return `<span class="sheet-person"><i class="sheet-face ${system?"system":""}" aria-hidden="true">${avatar}</i>${e(text)}</span>`;
  }
  // The source orders simultaneous events. Keep that order, including transfers and repeated visits.
  function importedEvents(r){
    if(r.historyData)return r.historyData.flow.map((v,i)=>({...v,node:v.node+(v.suffix||""),
      actor:v.names.join("、"),system:v.action==="抄送",action:i?v.action:r.stage}));
    const logs=[];
    if(r.submitted)logs.push({at:r.submitted,node:"报价备案",actor:r.author,action:"提交"});
    if(r.costTime)logs.push({at:r.costTime,node:"成本核算",actor:r.costBy,action:"核算"});
    if(r.closeTime)logs.push({at:r.closeTime,node:"项目跟踪",actor:"",action:"结案",after:r.closed});
    return logs.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  }
  function snapshotChart(record){
    const items=importedEvents(record).reverse().map(v=>[v.node,v.action,v.actor]);
    const active=record.stage==="进行中";
    if(!record.historyData)items.push([record.current||record.stage,record.stage,detailAssignees(record).join("、")]);
    const d=dialog("流转图",`<div class="row"><strong>${e(record.code)}</strong><span class="grow"></span><div class="zoom-row">${ib("smaller","缩小","minus")}${btn("fitChart","100%","","link")}${ib("bigger","放大","plus")}</div></div>
      <div class="path-port"><div class="record-path">${items.map(([n,a,user],i)=>`<div class="node ${i===items.length-1&&active?"live":"done"}"><b>${e(n)}</b><span>${e(a)}</span>${user?`<small>${e(user)}</small>`:""}</div>`).join("<i>↓</i>")}</div></div>
      ${hint(record.historyData?"简道云流程记录 · "+record.historyData.asOf:"仅展示导出表中能核对的节点和状态。完整流转记录未导入。")}`,null,{cls:"record-view trace-chart"});
    bindChartZoom(d);
  }
  function recordChart(record,events){
    const now=record.stoppedNode||record.stageKey,done=record.closed||record.order||record.state==="archived";
    const current=done||record.stoppedAt?5:({selection:0,costing:1,costed:2,revision:2,approval:3,approved:4,sent:4})[now];
    const seen=new Set(events.map(v=>v.action));
    const passed=[true,!!record.costTime||record.costCents!=null||seen.has("完成核算")||now==="costed",
      !!record.submitted||!!record.versions.length||seen.has("提交报价审批")||now==="approval"||now==="revision",
      !!record.versions.length||seen.has("退回报价")||seen.has("批准报价")||now==="revision",
      !!record.track?.length||seen.has("登记发出")||!!done,!!done||!!record.stoppedAt];
    const steps=[...tabs.slice(0,5),"流程结束"].map((n,i)=>{
      const state=i===current&&i<5?"live":passed[i]?"done":"later";
      const names=[record.owner,record.costOwner,record.owner,record.approvalOwner,record.owner,""];
      return `<div class="node ${state}"><b>${e(i===3&&record.approvalStep?(record.approval?.name||"报价复审"):n)}</b><span>${e(i===5&&record.stoppedAt?"已提前结束":state==="live"?"处理中":state==="done"?"已流转":"未流转")}</span>
        ${names[i]?`<small>${e(names[i])}</small>`:""}</div>`;
    });
if(record.approval?.trail?.length){
      const visits=record.approval.trail.filter(v=>v.action==="进入审批节点").reverse();
      const history=visits.map((v,i)=>{
        const live=i===visits.length-1&&current===3;
        return `<div class="node ${live?"live":"done"}"><b>${e(v.node)}</b><span>${e(live?record.approval.mode+" · 待办 "+record.approval.remaining:v.note)}</span>${live?`<small>${e(record.approvalOwner)}</small>`:""}</div>`;
      });
      if(history.length)steps.splice(3,1,...history);
    }
    const d=dialog("流转图",`<div class="row"><span>${e(record.code)}　${e(record.stage)}</span><div class="zoom-row">
      ${btn("smaller","−","","border",'aria-label="缩小"')}${btn("fitChart","100%","","link")}${btn("bigger","+","","border",'aria-label="放大"')}</div></div>
      <div class="flow-key"><span>处理中</span><span>已流转</span><span>未流转</span></div>
      <div class="path-port"><div class="record-path">${steps.join("<i>↓</i>")}</div></div>
      ${hint("按本地报价节点与现有办理记录显示。可跳过的核算节点未办理时保留为未流转。")}`,null,{cls:"record-view trace-chart"});
    bindChartZoom(d);
  }
  function bindChartZoom(d){
    let scale=100;
    function zoom(step){
      scale=step?Math.min(180,Math.max(50,scale+step)):100;
      $(".record-path",d).style.zoom=scale+"%";
      $("[data-cmd=fitChart]",d).textContent=scale+"%";
    }
    for(const [k,n] of Object.entries({smaller:-10,bigger:10,fitChart:0}))$(`[data-cmd=${k}]`,d).onclick=()=>zoom(n);
  }
  const stepLabels={
    "新建报价":"报价备案","提交报价审批":"商务报价","退回报价":"报价审核","批准报价":"报价批准",
    "登记发出":"项目跟踪","报价跟进":"项目跟踪","生成合同":"项目跟踪","报价转单":"项目跟踪",
    "完成核算":"成本核算","退回调价":"商务报价","导入触发流程":"报价备案","指定核算人":"成本核算",
    "指定审批人":"报价审核","转交复审":"报价复审","退回重新核算":"成本核算","退回初审":"报价审核"
  };
  function eventInfo(v){
    return [v.before,v.after].filter(Boolean).map(n=>Object.hasOwn(states,n)?states[n]:n).join(" → ");
  }
  function eventDifferences(v){
    return v.changes?.length?`<details class="diff-log"><summary>查看变更（${v.changes.length}）</summary>${v.changes.map(([name,before,after])=>
      `<section><b>${e(name)}</b><div><span>修改前</span>${e(before===""?"未填写":before)}</div><div><span>修改后</span>${e(after===""?"已清空":after)}</div></section>`).join("")}</details>`:"";
  }
  const copyStep={"新增报价":"报价备案","修改报价":"报价备案","完成核算":"成本核算","提交审批":"商务报价",
    "进入复审":"报价复审","审核通过":"报价审核","复审退回":"报价复审","退回核算":"成本核算","退回调价":"商务报价","登记发出":"项目跟踪"};
  // Resolve a transfer from its own earlier events so moving on never relabels an old hand-off.
  function stepBefore(events,index,trail){
    for(let i=index+1;i<events.length;i++){
      const ev=events[i];
      if(ev.action==="进入审批节点")return trail.find(v=>ev.after?.startsWith(v.node)&&v.action===ev.action&&v.at.slice(0,19)===ev.at.slice(0,19))?.node;
      if(["提交报价审批","指定审批人","退回初审"].includes(ev.action))return "报价审核";
      if(ev.action==="转交复审")return "报价复审";
      if(["指定核算人","退回重新核算","导入触发流程"].includes(ev.action))return "成本核算";
      if(ev.action==="结束流程")return {"待审批":"报价审核","待核算":"成本核算"}[ev.before];
      if(["退回报价","批准报价","完成核算","新建报价"].includes(ev.action))break;
    }
  }
  function detailFlowItems(record,events,copies){
    if(record.state==="history")return importedEvents(record);
    const trail=record.approval?.trail||[],items=[];
    for(const [index,ev] of events.entries()){
      const visit=trail.find(v=>v.action===ev.action&&v.actor===ev.actor&&ev.after?.startsWith(v.node)&&Math.abs(Date.parse(ev.at)-Date.parse(v.at))<=1500);
      if(!visit&&!Object.hasOwn(stepLabels,ev.action)&&!Object.values(flowCommands).includes(ev.action))continue;
      if(ev.action==="节点抄送"&&copies.some(v=>v.event===visit?.node&&Math.abs(Date.parse(v.at)-Date.parse(ev.at))<1500))continue;
      const manual=Object.values(flowCommands).includes(ev.action);
      const node=visit?.node||stepLabels[ev.action]||(manual&&stepBefore(events,index,trail))||ev.action;
      const start=visit&&trail.find(v=>v.visit===visit.visit&&v.node===node&&v.action==="进入审批节点"&&Date.parse(v.at)<=Date.parse(visit.at));
      items.push({...ev,node,start:start?.at,detail:visit?visit.note:eventInfo(ev)});
    }
    for(const run of copies)items.push({node:/^流程 V\d+$/.test(run.rule)?run.event:(copyStep[run.event]||run.event),system:true,actor:"系统机器人",action:"抄送",detail:run.result,at:run.at,run});
    return items.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  }
  function showRecipients(run){
    const people=(run.recipients||"").split("、").filter(Boolean);
    dialog("抄送详情",`<div class="sheet-copy"><strong>${e(run.event)}</strong>${hint(`${time(run.at)}　${run.rule}`)}
      <h4>抄送人</h4>${detailPerson("系统机器人",true)}
      <h4>抄送成员（${people.length}）</h4>${people.map(text=>`<div class="row">${detailPerson(text.replace(/（(?:未读|已读)）$/,""))}<span class="grow"></span><span>${text.endsWith("（已读）")?"已读":"未读"}</span></div>`).join("")||hint("未送达成员")}
      ${hint(run.result||"")}</div>`);
  }
  function recordTimeline(d,record){
    const panel=$(".record-side",d),timeline=$(".record-time",panel),notes=$(".quote-notes",panel);
    const historical=record.state==="history";
    const archive=historical?record.historyData:null;
    const events=archive?archive.logs.map(v=>({...v,actor:v.names.join("、"),
      changes:v.changes.map(c=>[c.key,c.old,c.value])})):[];
    const collapsed=new Set(),sideButtons=all("[data-detail-side]",panel);
    let side=0,more=false,loading=false,comments=false,optionsOpen=false,remarks=true,logs=true,error="",copyError="",copies=[];
    const current=()=>d.open&&d.isConnected&&panel.isConnected;
    const liveLabel=historical&&record.stage==="进行中"?"处理中":record.stageKey==="stopped"?"已结束":
      record.closed||record.order||record.stage==="流转完成"||record.state==="archived"?"已完成":historical?record.stage:"处理中";
    const people=detailAssignees(record);
    function card(id,node,when,body){
      const closed=collapsed.has(id);
      return `<section class="sheet-node">
        <button class="sheet-node-hd" type="button" data-toggle-node="${e(id)}" aria-expanded="${!closed}">
          <i aria-hidden="true"></i><strong>${e(node)}</strong><span class="grow"></span>${when}</button>
        <div class="sheet-node-info" ${closed?"hidden":""}>${body}</div>
      </section>`;
    }
    function at(value,end,observed){
      if(!archive)return detailTime(value);
      const relative=/^(刚刚|\d+(秒|分钟|小时)前)$/.test(value);
      const label=relative?(observed||archive.asOf)+" 采集时的"+value:
        end&&value?.slice(0,10)===end.slice(0,10)?value.slice(11):value;
      return `<time title="${e(value)}">${e(label)}</time>`;
    }
    function original(v){
      return v.text?`<details class="sheet-source"><summary>查看原始记录</summary>${hint("采集于 "+(v.observed||archive.versions?.[0]||archive.asOf))}<div>${e(v.text)}</div></details>`:"";
    }
    function historyStatus(){
      const v=archive.flow[0],active=record.stage==="进行中";
      const label=`<span class="sheet-badge ${active?"live":""}">${e(active?"处理中":record.stage)}</span>`;
      const content=active?`<div class="sheet-info-label">当前负责人</div>
        <div class="sheet-assignees">${v.names.map(n=>detailPerson(n)).join("")}</div>
        <div class="sheet-small">开始处理：${at(v.start,null,v.observed)}</div>`:
        `<div class="sheet-small">${e(v.total)}</div>`;
      return card("active",v.node,label,content);
    }
    function historyRecipients(v){
      if(!v?.copies?.length)return;
      dialog("抄送详情",`<div class="sheet-copy"><strong>${e(v.node)}</strong>${hint(v.copyTime||v.at)}
        <h4>抄送人</h4>${detailPerson(v.names[0],true)}
        <h4>抄送成员（${v.copies.length}）</h4>${v.copies.map(name=>`<div class="row">${detailPerson(name)}</div>`).join("")}
        ${hint("简道云历史记录 · 只读")}</div>`);
    }
    function activeCard(){
      const name=record.current||(liveLabel==="已完成"||liveLabel==="已结束"?"流程结束":"报价管理");
      const entered=record.approval?.remaining?record.approval.trail?.find(v=>v.action==="进入审批节点"&&v.node===name)?.at:
        record.stageKey==="approval"?record.submittedAt:record.stageKey==="selection"?record.createdAt:null;
      const latestAssignment=events.find(v=>["激活流程","调整负责人","指定核算人","指定审批人","进入审批节点","提交报价审批","完成核算","退回报价","批准报价","退回重新核算","转交复审"].includes(v.action));
      const changed=latestAssignment&&["激活流程","调整负责人"].includes(latestAssignment.action);
      const start=liveLabel==="处理中"?(changed&&(!entered||Date.parse(latestAssignment.at)>Date.parse(entered))?latestAssignment.at:entered):null;
      const caption=liveLabel==="处理中"?"当前负责人":"流程状态";
      const status=`<span class="sheet-badge ${liveLabel==="处理中"?"live":""}">${e(liveLabel)}</span>`;
      const body=`<div class="sheet-info-label">${caption}</div>
        <div class="sheet-assignees">${liveLabel!=="处理中"?e(record.closed||record.stage):people.length?people.map(p=>detailPerson(p)).join(""):"未指定"}</div>
        ${liveLabel==="处理中"&&record.approval?.remaining?`<div class="sheet-small">V${record.approval.version} · ${e(record.approval.mode)} · ${record.approval.done}/${record.approval.total} 已办理</div>`:""}
        <div class="sheet-small">${start?"开始处理："+detailTime(start):"更新时间："+(detailTime(record.stoppedAt||record.updatedRaw||record.updated)||"—")}</div>`;
      return card("active",name,status,body);
    }
    function processedCard(v,i){
      const action={"调整负责人":"转交","新建报价":"提交","提交报价审批":"提交","批准报价":"批准","退回报价":"退回"}[v.action]||v.action;
      const duration=archive?v.duration:v.start&&v.action!=="进入审批节点"?elapsedText(v.start,v.at):"";
      const button=v.run?"sheetRecipients:"+v.run.id:archive&&v.copies.length?"historyRecipients:"+(i+1):"";
      return card(v.run?"copy"+v.run.id:"step"+(v.id||i),v.node,at(v.at,null,v.observed),`
        <div class="sheet-actor">${v.actor?detailPerson(v.actor,v.system):""}<span class="grow"></span><span>${e(action)}</span></div>
        <div class="sheet-small">${button?btn(button,"查看抄送详情","","sheet-cc"):""}${duration?"开始处理："+at(v.start,v.at,v.observed):"处理时间："+at(v.at,null,v.observed)}</div>
        ${duration?`<div class="sheet-small">处理耗时：${e(duration)}</div>`:""}
        ${archive&&remarks?original(v):""}${remarks&&(v.detail||v.after)?`<div class="sheet-small sheet-remarks">${e(v.detail||v.after)}</div>`:""}`);
    }
    function logEntry(v){
      return `<article class="sheet-log"><div class="sheet-actor">${v.actor?detailPerson(v.actor):""}<span class="grow"></span>${at(v.at,null,v.observed)}</div>
        <strong>${e(v.action)}</strong>${eventInfo(v)?`<div class="sheet-small">${e(eventInfo(v))}</div>`:""}${eventDifferences(v)}${archive?original(v):""}</article>`;
    }
    function render(){
      notes.hidden=side!==2;timeline.hidden=side===2;
      for(const b of sideButtons)b.setAttribute("aria-pressed",Number(b.dataset.detailSide)===side);
      const flow=side===0;
      const items=flow?detailFlowItems(record,events,copies).slice(archive?1:0):events;
      const scroll=$(".sheet-events",timeline)?.scrollTop||0;
      const line=flow?`<div class="sheet-flow-tools">${btn("trace","流转图","treeView")}${btn("contents","显示内容","detailEye","",`aria-expanded="${optionsOpen}"`)}
        <div class="sheet-options" ${optionsOpen?"":"hidden"}>${box("操作备注",remarks,"data-remarks")}${box("流程日志",logs,"data-logs")}</div></div>`:"";
      const footer=loading?hint("正在读取…"):error?hint(error)+btn("fmore","重试","","link"):more?btn("fmore","加载更多","","link"):"";
      timeline.innerHTML=line+`<div class="sheet-events" tabindex="0" aria-label="${flow?"流程记录":"数据操作记录"}">
        ${flow?(archive?historyStatus():activeCard()):""}
        ${!flow||logs?items.map(flow?processedCard:logEntry).join(""):""}
        ${archive?hint("简道云历史记录 · "+archive.asOf):historical?hint(flow?"只读历史报价，保留导出时的状态。未导入完整流程日志。":"原始数据日志未导入。"):""}
        ${!flow&&!historical&&!loading&&!items.length&&!error?hint("暂无数据日志"):""}
        ${!flow||logs?footer:""}
        ${flow&&copyError?hint(copyError)+btn("reloadCC","重试读取抄送","","link"):""}</div>`;
      $(".sheet-events",timeline).scrollTop=scroll;
    }
    async function load(){
      if(loading||historical)return;
      loading=true;error="";render();
      try{
        const data=await readApi("/history?scope=all&quote="+encodeURIComponent(record.id)+"&offset="+events.length);
        events.push(...data.items);more=data.more;
      }catch(err){error=err.message;}
      finally{loading=false;if(current())render();}
    }
    async function loadCopies(){
      copyError="";
      try{
        const data=await readApi("/manage?outputs=1&id="+encodeURIComponent(record.id));
        copies=data.logs.filter(v=>v.operation==="自动抄送");
      }catch(err){copyError=err.message;}
      if(current())render();
    }
    function settings(open){
      optionsOpen=open;
      const target=$(".sheet-options",timeline);
      if(target)target.hidden=!open;
      $("[data-cmd=contents]",timeline)?.setAttribute("aria-expanded",open);
    }
    panel.onclick=ev=>{
      const control=ev.target.closest("button");
      if(!control)return;
      const [cmd,arg]=(control.dataset.cmd||"").split(":");
      if(control.hasAttribute("data-detail-side")){
        const next=+control.dataset.detailSide;
        if(next===side)return;
        side=next;optionsOpen=false;render();$(".sheet-events",timeline).scrollTop=0;
        if(side===2&&!comments){
          comments=true;
          if(historical){
            notes.innerHTML=archive?.comments.length?archive.comments.map(c=>
              `<article class="sheet-log"><div class="sheet-actor">${detailPerson(c.actor)}<span class="grow"></span>${at(c.at,null,c.observed)}</div>
              ${c.reply?hint(c.reply):""}<div class="sheet-remarks">${e(c.text)}</div>${c.raw?original({...c,text:c.raw}):""}</article>`).join(""):
              '<div class="sheet-comment-empty">'+glyph("comment")+'<p>暂无评论</p>'+
              hint(archive?"已于 "+(archive.version===archive.versions.length-1?archive.lastChecked:archive.asOf)+" 核对简道云评论。":"历史报价只读，原始评论未导入。")+"</div>";
            return;
          }
          const path="/manage?comments="+encodeURIComponent(record.id);
          window.quoteDiscussion(notes,{id:record.id,escape:e,read:before=>readApi(path+"&before="+encodeURIComponent(before)),
            write:data=>commit(data.file?"/manage?upload=1":"/manage",data),
            href:key=>ledger+path+"&file="+encodeURIComponent(key),person:detailPerson,
            modified:value=>{d.modified=value;},lock:value=>{d.sending=value;}});
        }
      }else if(control.hasAttribute("data-toggle-node")){
        const id=control.dataset.toggleNode,show=collapsed.has(id);
        if(show)collapsed.delete(id);else collapsed.add(id);
        control.setAttribute("aria-expanded",show);
        control.nextElementSibling.hidden=!show;
      }else if(cmd==="trace")historical?snapshotChart(record):recordChart(record,events);
      else if(cmd==="contents")settings(!optionsOpen);
      else if(cmd==="fmore")load();
      else if(cmd==="reloadCC")loadCopies();
      else if(cmd==="historyRecipients"&&archive)historyRecipients(archive.flow[Number(arg)]);
      else if(cmd==="sheetRecipients"){
        const item=copies.find(c=>String(c.id)===arg);
        if(item)showRecipients(item);
      }
    };
    panel.onchange=ev=>{
      if(ev.target.hasAttribute("data-remarks"))remarks=ev.target.checked;
      else if(ev.target.hasAttribute("data-logs"))logs=ev.target.checked;
      else return;
      render();
      $(ev.target.hasAttribute("data-logs")?"[data-logs]":"[data-remarks]",timeline)?.focus({preventScroll:true});
    };
    d.onpointerdown=ev=>{
      if(optionsOpen&&!ev.target.closest(".sheet-options,[data-cmd=contents]"))settings(false);
    };
    d.onkeydown=ev=>{
      if(ev.key==="Escape"&&optionsOpen){
        ev.preventDefault();ev.stopPropagation();settings(false);$("[data-cmd=contents]",timeline)?.focus();
      }
    };
    if(historical)render();else{load();loadCopies();}
  }
  function parentPicker(record,drawer){
    const excluded=new Set([record.id]);
    for(let size=-1;size!==excluded.size;){
      size=excluded.size;
      for(const r of records)if(excluded.has(r.parentId))excluded.add(r.id);
    }
    const candidates=records.filter(r=>!excluded.has(r.id)&&r.state!=="trash");
    let chosen=record.parentId||"";
    const d=dialog("设置上级报价",hint(`${record.code}　${record.title}`)+findInput("查找报价编号、项目或客户")+
      '<div class="relation-options" role="radiogroup" aria-label="上级报价"></div>',async()=>{
      if(chosen===(record.parentId||""))return;
      await commit("/manage",{action:"setParent",id:record.id,parent:chosen,previous:record.parentId||""});
      record.parentId=chosen;
      await fetchGrid();
      if(drawer.isConnected)toast("已更新报价层级");
    },{ok:"保存"});
    const search=$("input[type=search]",d),options=$(".relation-options",d);
    const draw=()=>{
      const match=candidates.filter(r=>ui.searchMatch([r.code,r.title,r.customer].join(" "),search.value.trim()));
      options.innerHTML=[{id:"",code:"无上级",title:"设为顶层报价"},...match].map(r=>
        `<label><input name="parent" type="radio" value="${e(r.id)}" ${chosen===r.id?"checked":""}><strong>${e(r.code)}</strong><span>${e(r.title)} ${e(r.customer||"")}</span></label>`).join("")+
        (!match.length?hint("没有其他可选报价。"):"");
    };
    search.oninput=draw;options.onchange=ev=>{chosen=ev.target.value;};draw();
    search.focus();
  }
  function recordToolbar(r,idx,count,hideEmpty){
    const historical=r.state==="history",trash=r.state==="trash",active=r.state==="active";
    const canAssign=active&&!r.stoppedAt&&["待核算","待审批"].includes(r.stage);
    const attrs=allowed=>allowed?"":`disabled title="${e(historical?"历史报价只读":r.locked||"当前报价不可执行此操作")}"`;
    const eye=hideEmpty?"显示空字段":"隐藏空字段";
    return `<div class="record-tools">
      <div class="sheet-actions">
        ${btn("sheetEmpty","","detailEye","sq",`aria-label="${eye}" title="${eye}" aria-pressed="${!hideEmpty}"`)}
        ${trash?"":ib("recShare","分享","share")}<i></i>
        ${btn("recPrint","打印","print")}
        ${btn("recCopy","复制","copy","",attrs(active&&r.copyLines?.length))}
        ${btn("recEdit","编辑","edit","",attrs(!historical&&r.editable))}
        ${btn("recDelete","删除","trash","",attrs(!historical&&r.editable))}
        <i></i>${btn("recTransfer","调整负责人","user","",attrs(canAssign))}
        ${active&&r.stoppedAt?btn("recResume","激活流程","play"):btn("recStop","结束流程","power","",attrs(canAssign))}
      </div>
      <div class="sheet-pager" aria-live="polite">
        ${btn("recBack","","back","sq",'aria-label="上一条" title="上一条" '+(idx<=0?"disabled":""))}
        <span>${idx+1}/${count}</span>
        ${btn("recNext","","next","sq",'aria-label="下一条" title="下一条" '+(idx+1>=count?"disabled":""))}
      </div>
    </div>`;
  }
  function recordMeta(record){
    if(record.historyData){
      const {asOf,attachments,previous,versions,version,lastChecked}=record.historyData;
      const latest=version===versions.length-1;
      const labels={stage:"流程状态",updated:"更新时间",current:"当前节点",assignee:"当前负责人"};
      const keys=Object.keys(previous);
      return hint(`简道云 · 只读　${latest?"核对时间 "+lastChecked:"历史版本 "+asOf}　附件原件 ${attachments.length} 个`)+
        (keys.length?`<details class="sheet-source sheet-previous"><summary>查看首次导入时的记录</summary>
          ${keys.map(k=>`<div><b>${e(labels[k]||detailDefs.get(k)?.name||k)}</b>　${e(previous[k]??"未填写")}</div>`).join("")}</details>`:"");
    }
    if(record.state==="history")return hint("历史报价只读，未导入附件原件。");
    return `<div class="row record-meta">${btn("recHistory","操作记录","clock","link")}
      ${record.versions?.length?`<select aria-label="查看历史版本">${opt({"":"当前报价",...Object.fromEntries(record.versions.map(v=>[v.id,v.label]))},"")}</select>`:""}
      ${record.state!=="trash"?btn("recParent","上级报价","","link"):""}${btn("recRuns","运行记录","","link")}
      ${record.files?.length&&record.state!=="trash"?btn("recFiles","导出附件","","link"):""}
      <span>创建于 ${e(record.created||"—")}</span></div>${record.locked?hint(record.locked):""}`;
  }
  function showRecord(r,origin=null){
    const d=dialog(detailTitle(r),hint("正在读取…"),null,{
      cls:"record-view record-full quote-sheet",discard:"有未发送的评论，确认放弃吗？",
      detach:sheet=>{
        sheet.inert=true;
        Promise.allSettled(sheet.getAnimations().map(a=>a.finished)).then(()=>sheet.remove());
      }
    });
    if(origin)d.style.transformOrigin=(origin.x-d.offsetLeft)+"px "+(origin.y-d.offsetTop)+"px";
    $("footer",d).remove();
    const body=$(".dbody",d),title=$("header strong",d);
    function checkTitle(){
      const long=title.getAttribute("aria-expanded")==="true"||title.scrollWidth>title.clientWidth;
      if(long){
        title.tabIndex=0;title.setAttribute("role","button");
        if(!title.hasAttribute("aria-expanded"))title.setAttribute("aria-expanded",false);
      }else for(const attr of ["tabindex","role","aria-expanded"])title.removeAttribute(attr);
    }
    function setTitle(record){
      title.textContent=detailTitle(record);title.title=title.textContent;
      d.setAttribute("aria-label",title.textContent);
      title.removeAttribute("aria-expanded");checkTitle();
    }
    title.onclick=()=>{
      if(!title.hasAttribute("aria-expanded"))return;
      title.setAttribute("aria-expanded",title.getAttribute("aria-expanded")!=="true");
      title.scrollTop=0;
    };
    title.onkeydown=ev=>{if(["Enter"," "].includes(ev.key)){ev.preventDefault();title.click();}};
    const observer=new ResizeObserver(checkTitle);
    observer.observe(title);
    d.addEventListener("close",()=>observer.disconnect(),{once:true});
    const found=matching(),pos=found.findIndex(v=>v.id===r.id);
    const start=pos<0?0:Math.floor(pos/pageSize)*pageSize;
    const rows=pos<0?[r]:found.slice(start,start+pageSize);
    let part=0,hideEmpty=false,request=0,targetIndex=0;
    title.insertAdjacentHTML("afterend",ib("sheetAside","收起侧栏","sheetSide")+ib("sheetFull","全屏","expandSheet"));
    const resize=(cmd,cls,names,icons)=>{
      const button=$(`[data-cmd=${cmd}]`,d);
      button.setAttribute("aria-pressed",false);
      button.onclick=()=>{
        const on=d.classList.toggle(cls);
        button.title=names[+on];button.setAttribute("aria-label",button.title);button.setAttribute("aria-pressed",on);
        if(icons)button.innerHTML=glyph(icons[+on]);
      };
    };
    resize("sheetAside","side-hidden",["收起侧栏","展开侧栏"]);
    resize("sheetFull","maximized",["全屏","退出全屏"],["expandSheet","restoreSheet"]);
    d.addEventListener("keydown",ev=>{
      const nav=ev.target.closest(".record-nav");
      if(!nav||!["ArrowLeft","ArrowRight","Home","End"].includes(ev.key))return;
      const buttons=all("button",nav),i=buttons.indexOf(ev.target);
      if(i<0)return;
      const next=ev.key==="Home"?0:ev.key==="End"?buttons.length-1:(i+(ev.key==="ArrowRight"?1:-1)+buttons.length)%buttons.length;
      ev.preventDefault();buttons[next].focus();buttons[next].click();
    });
    async function showAt(idx,focus,revision=null){
      const selected=rows[idx];
      if(!selected||d.sending||busy)return;
      const token=++request,historical=selected.state==="history";
      targetIndex=idx;
      // Keep the last sheet in place until the requested quote is available.
      const pending=all(".record-main,.sheet-actions,.record-side",body);
      for(const view of pending)view.inert=true;
      body.setAttribute("aria-busy","true");
      const pager=$(".sheet-pager",body);
      if(pager){
        $("span",pager).textContent=(idx+1)+"/"+rows.length;
        $("button:first-child",pager).disabled=idx===0;
        $("button:last-child",pager).disabled=idx===rows.length-1;
      }
      try{
        const record=!historical?normalize(await readApi("/manage?id="+encodeURIComponent(selected.id))):
          revision==null?selected:(await readApi("/manage?historyRows="+encodeURIComponent(selected.id)+"&revision="+revision)).records[0];
        if(!d.open||!d.isConnected||token!==request)return;
        setTitle(record);
        body.removeAttribute("aria-busy");
        const tabsHTML=(names,k)=>names.map((name,i)=>btn("detailTab",name,"","",`data-detail-${k}="${i}" aria-pressed="${i===(k==="part"?part:0)}"`)).join("");
        body.innerHTML=`<div class="record-columns">
          <section class="sheet-left">
          ${recordToolbar(record,idx,rows.length,hideEmpty)}
          <div class="record-main" tabindex="0" aria-label="报价表单">
            <div class="sheet-separator"></div>
            <div class="record-nav">${tabsHTML(tabs,"part")}</div>
            <div class="sheet-fields">${sheetFields(record,part,hideEmpty)}</div><div class="history-version" hidden></div>
            ${detailSystem(record)}${recordMeta(record)}
          </div></section>
          <section class="record-side"><div class="record-nav">${tabsHTML(record.state==="trash"?["流程动态","数据日志"]:["流程动态","数据日志","评论"],"side")}</div>
          <div class="record-time"></div><section class="quote-notes" hidden></section></section>
        </div>`;
        body.scrollTop=0;
        recordTimeline(d,record);
        const archive=record.historyData;
        if(archive?.versions.length>1){
          const node=document.createElement("select");
          node.className="sync-versions";node.setAttribute("aria-label","历史同步版本");
          for(let j=archive.versions.length-1;j>=0;j--){
            const name=j===archive.versions.length-1?"最新版本":j?"版本 "+(j+1):"初始版本";
            node.add(new Option(name+" · "+archive.versions[j],String(j),false,j===archive.version));
          }
          node.title=node.selectedOptions[0].text;
          $(".sheet-separator",body).after(node);
          node.onchange=()=>showAt(idx,"syncVersion",Number(node.value));
          if(focus==="syncVersion")node.focus({preventScroll:true});
        }
        const available=cmd=>{
          if(d.sending||busy)return false;
          if(d.modified&&!["recHistory","recPrint","recFiles","recShare","recRuns"].includes(cmd)){
            d.classList.contains("side-hidden")&&$("[data-cmd=sheetAside]",d).click();
            $("[data-detail-side='2']",d)?.click();$(".quote-notes textarea",d)?.focus();
            toast("请先发送或取消评论。");return false;
          }
          return true;
        };
        const call=(cmd,fn)=>{
          const b=$(`[data-cmd=${cmd}]`,d);
          if(b&&(!b.disabled||b.closest(".sheet-pager")))b.onclick=()=>{if(!b.disabled&&available(cmd))fn();};
        };
        call("recShare",()=>accessLink(record));
        call("recPrint",()=>printRows([record]));
        if(!historical){
          call("recParent",()=>parentPicker(record,d));
          call("recRuns",()=>outputs(record.id));
          call("recCopy",()=>editRecord(null,d,record));
          call("recEdit",()=>editRecord(record,d));
          call("recDelete",()=>changeRows("trash",[record],d));
          call("recHistory",()=>eventList(record));
          call("recFiles",()=>exportFiles([record]));
          for(const k of ["transfer","stop","resume"])call("rec"+k[0].toUpperCase()+k.slice(1),()=>flowDialog(k,[record],d));
        }
        for(const [k,n] of [["recBack",-1],["recNext",1]])call(k,()=>showAt(targetIndex+n,k));
        if(focus&&focus!=="syncVersion")($(`[data-cmd=${focus}]:enabled`,d)||$(".sheet-pager button:enabled",d))?.focus({preventScroll:true});
        const version=$(".record-meta select",d),facts=$(".sheet-fields",d);
        const update=()=>{facts.innerHTML=sheetFields(record,part,hideEmpty);};
        const empty=$("[data-cmd=sheetEmpty]",d);
        empty.onclick=()=>{
          hideEmpty=!hideEmpty;
          empty.title=hideEmpty?"显示空字段":"隐藏空字段";empty.setAttribute("aria-label",empty.title);
          empty.setAttribute("aria-pressed",!hideEmpty);update();
        };
        for(const b of all("[data-detail-part]",d))b.onclick=()=>{
          for(const t of all("[data-detail-part]",d))t.setAttribute("aria-pressed",t===b);
          part=+b.dataset.detailPart;update();
        };
        if(historical)facts.onclick=downloadOriginal;
        else facts.onclick=ev=>{
          const [cmd,key]=(ev.target.closest("button")?.dataset.cmd||"").split(":");
          if(cmd==="sheetEdit"&&record.editable&&available(cmd))editRecord(record,d,null,key);
          if(cmd==="sheetFiles"&&record.state!=="trash"&&available("recFiles"))exportFiles([record]);
        };
        if(version)version.onchange=async()=>{
          const key=version.value,target=$(".history-version",d);
          target.hidden=!key;facts.hidden=$(".record-main .record-nav",d).hidden=$(".sheet-actions",d).hidden=!!key;
          $(".record-main",d).scrollTop=0;
          if(!key)return;
          target.textContent="正在读取…";
          try{
            const old=await readApi("/"+record.id+"?scope=all&version="+encodeURIComponent(key));
            if(version.value!==key||!version.isConnected)return;
            target.innerHTML=hint(`${record.code}　${version.selectedOptions[0].textContent}　${old.subject}`)+
              simpleTable(["产品","规格","数量","单位","单价（元）"],old.lines.map(l=>[l.name,l.specification,l.quantity,l.unit,money(l.unitPriceCents)]));
          }catch(err){if(version.value===key)target.textContent=err.message;}
        };
      }catch(err){
        if(!d.open||!d.isConnected||token!==request)return;
        body.removeAttribute("aria-busy");
        setTitle(selected);
        body.innerHTML=hint(err.message)+btn("sheetRetry","重试","","link");
        $("[data-cmd=sheetRetry]",d).onclick=()=>showAt(idx,focus,revision);
      }
    }
    showAt(pos<0?0:pos-start);
  }
  function simpleTable(labels,rows){
    return `<div class="scroll-table"><table><thead><tr>${labels.map(n=>`<th>${e(n)}</th>`).join("")}</tr></thead><tbody>${
      rows.map(r=>`<tr>${r.map(s=>`<td>${e(s??"")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }
  const readFile=file=>new Promise((resolve,reject)=>{
    const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(",")[1]);
    reader.onerror=()=>reject(new Error("无法读取文件，请重新选择。"));reader.readAsDataURL(file);
  });
  const originalTypes=".pdf,.dwg,.dxf,.step,.stp,.png,.jpg,.jpeg,.webp";
  function lineInputs(){
    return `<tr><td>${txt("",'name="name" aria-label="产品名称" maxlength="150"')}</td>
      <td>${txt("",'name="material" aria-label="材质" maxlength="60"')}</td>
      <td>${txt("1",'name="quantity" aria-label="数量" inputmode="decimal"')}</td>
      <td>${txt("台",'name="unit" aria-label="单位" maxlength="30"')}</td>
      <td>${txt("",'name="requirements" aria-label="产品要求" maxlength="500"')}</td>
      <td>${ib("remove","删除行","x")}</td></tr>`;
  }
  function validateFiles(files){
    if(files.some(f=>!f.size||f.size>500*1024*1024))throw new Error("单个文件须非空且不超过 500 MB。");
    if(files.length>1000||files.reduce((s,f)=>s+f.size,0)>1024*1024*1024)throw new Error("一次最多 1000 个文件，合计不超过 1 GB。");
  }
  async function saveWithFiles(d,payload,parts){
    if(!parts.length)return commit("/manage",payload);
    validateFiles(parts);
    const target="/manage?upload=1",total=parts.reduce((s,f)=>s+f.size,0),files=payload.files;
    if(total<=4*1024*1024){
      for(const [i,f] of parts.entries())files[i].content=await readFile(f);
      if(!d.isConnected)throw new Error("上传已取消。");
      return commit(target,payload);
    }
    const progress=document.createElement("div");
    progress.className="row part-progress";
    progress.innerHTML=`<progress max="${total}" value="0"></progress><span role="status">准备上传</span>${btn("cancelParts","取消上传","","link")}`;
    $("footer",d).prepend(progress);
    let sent=0,token="",cancelled=false;
    const state=$("span",progress),cancel=$("button",progress);
    cancel.onclick=()=>{cancelled=true;cancel.disabled=true;state.textContent="正在取消";};
    const current=()=>{if(cancelled||!d.isConnected)throw new Error("已取消上传，原始资料未更改。");};
    const route="/manage?chunk=1";
    d.sending=true;
    try{
      const start=await readApi(route,{action:"startUpload",files:files.map(({name,size})=>({name,size}))});
      token=start.upload;
      for(const [index,part] of parts.entries()){
        for(let offset=0;offset<part.size;offset+=start.chunk){
          current();
          const content=await readFile(part.slice(offset,offset+start.chunk));current();
          const result=await readApi(route,{action:"uploadChunk",upload:token,index,offset,content});
          sent+=result.received-offset;$("progress",progress).value=sent;
          state.textContent=`${index+1}/${parts.length}　${Math.floor(100*sent/total)}%`;
        }
      }
      current();cancel.hidden=true;state.textContent="正在保存";
      const result=await commit(target,{...payload,upload:token});token="";return result;
    }finally{
      if(token)await readApi(route,{action:"cancelUpload",upload:token}).catch(()=>{});
      d.sending=false;progress.remove();
    }
  }
  async function editRecord(existing=null,previous=null,source=null,focusKey=""){
    const create=!existing,r=existing||(source?{subject:source.subject,requirement:source.requirement,projectType:source.projectType,
      due:source.due,customerId:source.customerId}:{}),id=create?crypto.randomUUID():r.id;
    const d=dialog(source?"复制报价":create?"添加报价":"编辑报价",hint("正在读取客户与成员…"),async()=>{
      if(!$(".editor-data",d))return false;
      const values={};
      for(const node of all(".editor-data [name]",d)){
        if(node.disabled)continue;
        values[node.name]=node.value.trim();
      }
      if(create){
        if(!values.customer||!values.subject)throw new Error("请选择现有客户并填写项目名称。");
        values.lines=all(".line-editor tbody tr",d).map(tr=>Object.fromEntries(all("input",tr).map(n=>[n.name,n.value.trim()])));
        if(!values.lines.length||values.lines.some(l=>!l.name||!l.unit||!(Number(l.quantity)>0)))throw new Error("请填写每行产品名称、正数数量和单位。");
      }
        const items=compactItems([r]),changes=[];
      if(!create){
        for(const tr of all(".line-editor tbody tr",d)){
          const old=r.draftLines?.find(l=>l.id===tr.dataset.id);
          if(old&&!old.editable)continue;
          const patch=Object.fromEntries(all("input",tr).map(n=>[n.name,n.value.trim()]));
          if(old&&keys(patch).every(k=>String(old[k]??"")===patch[k]))continue;
          if(!patch.name||!patch.unit||!(Number(patch.quantity)>0))throw new Error("请填写产品名称、正数数量和单位。");
          changes.push({...patch,...(old?{id:old.id}:{})});
        }
      }
      const files=[],parts=[];
      if(create){
        for(const field of all("[data-source-files]",d)){
          if(field.files.length>10)throw new Error("每组最多添加 10 个文件。");
          const line=Number($("select",field.closest(".source-files")).value)-1;
          if(field.files.length&&line<0)throw new Error("请为原始资料指定产品明细。");
          for(const f of field.files){
            files.push({line,name:f.name,size:f.size,field:field.dataset.sourceFiles});parts.push(f);
          }
        }
        if(!d.isConnected)return;
      }
      const result=await saveWithFiles(d,create?{action:"create",id,values,files}:{action:"edit",items,values,...(changes.length?{changes}:{})},parts);
      if(previous){previous.close();previous.remove();}
      if(create){query="";filters=[];filterMode="all";pageNo=1;redraw();}
      refreshSaved(create?`已创建报价 ${result.code}${values.costing?"，已分派核算":""}`:`已修改 ${result.saved} 份报价`);
    },{cls:"record-view entry-form",ok:create?"提交":"保存"});
    const ok=$("[data-cmd=accept]",d);ok.disabled=true;
    try{
      const options=await readApi("/manage?options=1");
      if(!d.isConnected)return;
      const choices=Object.fromEntries(options.customers.map(c=>[c.id,c.name+(c.code?" · "+c.code:"")]));
      const field=(k,n,html,wide=false)=>`<div class="${wide?"wide":""}"><label for="entry-${k}">${e(n)}</label>
        ${html.replace(">",` name="${k}" id="entry-${k}" aria-label="${e(n)}">`)}</div>`;
      const body=$(".dbody",d);
      body.innerHTML=
        `<div class="record-nav entry-nav">${tabs.slice(0,5).map((name,i)=>btn("entryPart",name,"","",`data-entry-part="${i}" aria-pressed="${!i}"`)).join("")}</div><section class="entry-start">`+
        (source?hint("已带入客户、项目和产品明细。提交后生成新编号，原附件、报价金额和流程信息不会复制。"):"")+`<div class="editor-data">
        ${create?field("customer","客户全称",`<select>${opt({"":"选择现有客户",...choices},"")}</select>`)+label("客户简称",txt("",'data-alias readonly')):label("客户全称",txt(r.customer,"readonly"))+label("客户简称",txt(r.customerAlias,"readonly"))}
        ${label("所属业务员",txt(r.owner||options.owner,"readonly"))+label("报价编号",txt(r.code||"保存后自动生成","readonly"))}
        ${field("subject","项目名称",txt(r.subject,'maxlength="200"'),true)}
        ${field("projectType","项目类型",`<select>${opt({"":"请选择",...Object.fromEntries(options.types.map(x=>[x,x]))},r.projectType)}</select>`)}
        ${field("due","最迟报价日期",`<input type="date" value="${e(r.due||"")}">`)}
        ${["costing","reviewer"].map(k=>{
          const n=k==="costing"?"成本核算人员指定":"报价批准人员指定";
          return r.assigned?.[k]?label(n,txt(r[k],"readonly")):field(k,n,`<select>${opt({"":"暂不指定",...options.assignments[k]},"")}</select>`);
        }).join("")}
        ${field("progress","项目进度（%）",`<input type="number" min="0" max="100" step="1" value="${e(r.progress??"")}">`)}
        ${field("requirement","报价要求",`<textarea maxlength="2000">${e(r.requirement)}</textarea>`,true)}</div>`+
        ((create||r.draftLines)?`<h3>产品明细</h3><div class="scroll-table line-editor"><table><thead><tr>${["产品名称","材质","数量","单位","产品要求",""].map(n=>`<th>${n}</th>`).join("")}</tr></thead><tbody>${lineInputs()}</tbody></table></div>`+btn("addRow","添加行","plus","link"):"")+
        (create?`<h3>项目原始资料</h3>${hint("每组最多 10 个附件，单个 500 MB，合计 1 GB。选择核算人员后，提交时将同时生成核算待办。")}
          ${[1,2,3,4].map(i=>`<div class="source-files"><span>项目原始资料${i}</span><input type="file" multiple accept="${originalTypes}" data-source-files="source${i}" aria-label="项目原始资料${i}"><select aria-label="资料${i}对应产品明细"></select></div>`).join("")}`:"");
    if(!create){
        $(".entry-start",d).insertAdjacentHTML("beforeend",
          hint("已保存的明细保留原有附件和编号。已选型及关联来源的产品只读。")+
          [1,2,3,4].filter(i=>r["source"+i]).map(i=>hint(`项目原始资料${i}　${r["source"+i]}`)).join(""));
      }
      d.insertBefore($(".entry-nav",body),body);
      body.insertAdjacentHTML("beforeend",`<section class="entry-step" hidden></section>`);
      const start=$(".entry-start",d),step=$(".entry-step",d);
      for(const b of all("[data-entry-part]",d))b.onclick=()=>{
        const i=+b.dataset.entryPart;
        for(const t of all("[data-entry-part]",d))t.setAttribute("aria-pressed",t===b);
        start.hidden=!!i;step.hidden=!i;body.scrollTop=0;
        if(!i)return;
        const notes=["","核算人办理后显示核算结果。产品明细沿用报价备案填写的内容。","报价金额由选型、核算与实际销售报价生成。","提交审批后，在此查看审批意见。","正式发出报价后，在此查看跟进记录。"];
        const data={...r};
        if(i===1){
          data.lines=all(".line-editor tbody tr",start).map((tr,index)=>{
            const values=Object.fromEntries(all("input",tr).map(input=>[input.name,input.value]));
            const line=[...(r.lines?.[index]||Array(12).fill(""))];
            line[4]=values.name;line[7]=values.quantity;line[8]=values.unit;line[11]=values.requirements;return line;
          });
        }
        step.innerHTML=hint(notes[i])+`<div class="facts">${recordFacts(data,i)}</div>`+btn("goEntry","返回报价备案","","link");
        $("[data-cmd=goEntry]",step).onclick=()=>$("[data-entry-part='0']",d).click();
      };
      if(create||r.draftLines){
        function lineChoices(){
          const names=all(".line-editor [name=name]",d).map((n,i)=>[i+1,(i+1)+" · "+(n.value.trim()||"产品明细")]);
          for(const select of all(".source-files select",d)){
            const old=select.value;
            select.innerHTML=opt({"":"请选择产品明细",...Object.fromEntries(names)},names.length===1?"1":old);
          }
        }
        if(source){
          const customer=$("[name=customer]",d);
          customer.value=r.customerId||"";
          $("[data-alias]",d).value=options.customers.find(c=>c.id===customer.value)?.alias||"";
        }
        if(source||r.draftLines){
          const rows=source?.copyLines||r.draftLines;
          $("tbody",d).innerHTML=rows.map(()=>lineInputs()).join("");
          all(".line-editor tbody tr",d).forEach((tr,i)=>{
            for(const node of all("input",tr)){
              if(rows[i][node.name]!=null)node.value=rows[i][node.name];
              if(!create&&!rows[i].editable)node.readOnly=true;
            }
            if(!create){
              tr.dataset.id=rows[i].id;
              $("button",tr).replaceWith(document.createTextNode(rows[i].editable?"已存":"只读"));
            }
          });
        }
        lineChoices();
        $("tbody",d).oninput=ev=>{if(ev.target.name==="name")lineChoices();};
        if(create)$("[name=customer]",d).onchange=ev=>{$("[data-alias]",d).value=options.customers.find(c=>c.id===ev.target.value)?.alias||"";};
        $("[data-cmd=addRow]",d).onclick=()=>{
          if(all(".line-editor tbody tr",d).length>=100)return toast("每次最多 100 条产品明细");
          $("tbody",d).insertAdjacentHTML("beforeend",lineInputs());lineChoices();$(".line-editor tr:last-child [name=name]",d).focus();d.modified=true;
        };
        $("tbody",d).onclick=ev=>{if(ev.target.closest("button")){
          const row=ev.target.closest("tr"), index=row.rowIndex;
          for(const s of all(".source-files select",d)){
            if(+s.value===index&&$("input",s.parentNode).files.length)return toast("请先调整关联的原始资料。");
          }
          for(const s of all(".source-files select",d))if(+s.value>index)s.value=+s.value-1;
          row.remove();lineChoices();d.modified=true;
        }};
      }

      ok.disabled=false;
      if(focusKey)$("#entry-"+focusKey,d)?.focus();
    }catch(err){$(".dbody",d).textContent=err.message;}
  }
  function download(name,text,type="text/csv;charset=utf-8"){
    const a=document.createElement("a"),link=URL.createObjectURL(new Blob(["\uFEFF",text],{type}));
    a.href=link;a.download=name;a.click();
    setTimeout(()=>URL.revokeObjectURL(link),1000);
  }
  function csv(value){
    const str=String(value??"").replaceAll('"','""');
    return `"${/^[\s]*[=+@-]/.test(str)?"'":""}${str}"`;
  }
  const workbook=()=>import("/sales-workbench/arc-segmented-control/dist/quote-excel.js?v=quote-contract-20261216");
  const importFields={code:"报价编号",customer:"客户全称",subject:"项目名称",product:"产品名称",quantity:"数量",unit:"单位"};
  function saveBlob(name,blob){
    const a=document.createElement("a"),url=URL.createObjectURL(blob);
    a.href=url;a.download=name;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  async function workbookDownload(name,titles,rows){
    const {writeQuoteGridWorkbook}=await workbook();
    saveBlob(name+".xlsx",await writeQuoteGridWorkbook(name,titles,rows));
  }
  function exportRows(input,range="选中数据"){
    const rows=input||(checkedRows.size?selectedRecords():matching());
    if(!rows.length)return toast("没有可导出的记录");
    const cols=[["id","data_id"],...columns().filter(([key])=>!hiddenCols.has(key))];
    dialog("导出数据",hint(`导出范围为${range}，共 ${rows.length} 条报价。可在下方调整导出字段。`)+
      label("文件格式",`<select>${opt({xlsx:"Excel 工作簿 (.xlsx)",csv:"CSV 文件 (.csv)"},"xlsx")}</select>`)+
      `<div class="row"><strong>导出字段</strong>${box("全选",true,"data-all-export")}</div><div class="col-list">${cols.map(([k,n,,group])=>box((group?group+" · ":"")+n,true,`data-col="${e(k)}"`)).join("")}</div>`,
      async d=>{
        const chosen=all("[data-col]:checked",d).map(node=>node.dataset.col);
        if(!chosen.length)throw new Error("请至少选择一个导出字段。");
        const titles=chosen.map(k=>k==="id"?"data_id":columnOptions()[k]);
        const output=rows.map(r=>chosen.map(k=>displayValue(r,k)));
        if($("select",d).value==="xlsx")await workbookDownload("报价管理",titles,output);
        else download("报价管理.csv",[titles,...output].map(line=>line.map(csv).join(",")).join("\r\n"));
      },{ok:"导出",cls:"record-view"}).onchange=ev=>{
        const d=ev.target.closest("dialog"),toggle=$("[data-all-export]",d);
        if(ev.target===toggle)all("[data-col]",d).forEach(i=>i.checked=toggle.checked);
        toggle.checked=!$("[data-col]:not(:checked)",d);
        toggle.indeterminate=!toggle.checked&&!!$("[data-col]:checked",d);
      };
  }
  function importRows(){
    const batch=crypto.randomUUID(),methods={create:"仅新增数据",update:"仅更新数据",upsert:"更新和新增数据"};
    const changes={subject:"项目名称",projectType:"项目类型",due:"最迟报价时间",requirement:"报价要求",progress:"项目进度（%）"};
    const updateColumns={code:"报价编号",customer:"客户全称",...changes,data_id:"data_id"};
    let step=0,table,rows,results,useNew=false,mode="create",mapping={};
    const fields=()=>mode==="create"?{...importFields,...changes}:mode==="update"?updateColumns:{...importFields,...changes,data_id:"data_id"};
    const required=k=>mode!=="update"&&Object.hasOwn(importFields,k)&&k!=="code";
    let costing="",validate=false,selected,readyCount,background,workbookData;
    const parseSheet=sheet=>readApi("/manage?batch=1",{action:"workbook",sheet,content:workbookData});
    function checkRows(){
      if(table.sheetError)throw new Error(table.sheetError);
      if(!table.rows.length)throw new Error("该工作表为空，请选择有数据的工作表。");
      if(table.rows.length>(costing?300:100000))throw new Error(costing?"触发流程时最多 300 行。":"单次导入最多 10 万行。");
      if(table.headers.length>256)throw new Error("每次最多导入 256 列。");
    }
    const payload=(entries,apply)=>({batch,rows:entries,apply,action:"importChanges",mode,costing,validate});
    const d=dialog("导入 Excel 数据",`<div class="import-steps"></div><div class="import-file"></div><div class="import-main"></div>`,async()=>{
      if(step===0){
        const route=mode!=="update"&&$("[name=trigger]",d).checked;
        costing=route?$("[name=costing]",d).value:"";
        validate=$("[name=validate]",d).checked;
        if(route&&!costing)throw new Error("请选择接收新增报价的核算人。");
        const file=$("[type=file]",d).files[0];
        if(file){
          if(!/\.xlsx?$/i.test(file.name))throw new Error("请选择 XLS 或 XLSX 工作簿。");
          if(file.size>(/\.xls$/i.test(file.name)?5:20)*1024*1024)throw new Error("XLS 限 5 MB，XLSX 限 20 MB。");
          workbookData=await readFile(file);
          if(!d.isConnected)return false;
          try{table=await parseSheet(0);}
          catch(err){
            if(!err.message.includes("requirements-customer")||!/\.xlsx$/i.test(file.name))throw err;
            const {readQuoteGridWorkbook}=await workbook();
            table=await readQuoteGridWorkbook(await file.arrayBuffer());
          }
        }else{
          const names=Object.values(fields());
          const input=$("textarea",d).value.trimEnd().split(/\r?\n/).filter(Boolean).map(line=>line.split("\t").map(c=>c.trim()));
          const hasHeader=input[0]?.some(v=>names.includes(v));
          const headers=hasHeader?input.shift():names;
          table={headers,rows:input.map((cells,i)=>({line:i+2,cells}))};
        }
        if(!(table.sheets?.length>1))checkRows();
        mapping={};
        step=1;draw();return false;
      }
      if(step===1){checkRows();step=2;draw();return false;}
      if(step===2){
        mapping=Object.fromEntries(all("[data-map]",d).map(s=>[s.dataset.map,s.value]));
        const used=Object.values(mapping).filter(Boolean);
        if(new Set(used).size!==used.length||keys(fields()).some(k=>required(k)&&!mapping[k]))throw new Error("请为每个必填字段匹配不同的列。");
        if(mode==="update"&&!mapping.code&&!mapping.data_id)throw new Error("请匹配 data_id 或报价编号。");
        if(mode==="update"&&!keys(changes).some(k=>mapping[k]))throw new Error("请至少匹配一个要更新的字段。");
        useNew=mode==="create"&&$("[name=newCode]",d).checked;
        rows=table.rows.map(({line,cells})=>({line,...Object.fromEntries(keys(mapping).map(k=>[k,String(cells[mapping[k]]??"").trim()])),
          ...(mode==="create"?{newCode:useNew}:{})}));
        const response=await readApi("/manage?batch=1",payload(rows,false));
        if(!d.isConnected)return false;
        results=response.items;selected=new Set(results.filter(i=>i.status==="ready").map(i=>i.line));
        readyCount=selected.size;background=rows.length>300;
        step=3;draw();return false;
      }
      const confirmed=rows.map((r,i)=>({...r,skip:results[i].status!=="ready"||!selected.has(r.line),token:results[i].token}));
      if(!confirmed.some(r=>!r.skip))throw new Error("没有可导入的行，请返回修改。");
      if(background){
        const receipt=await commit("/manage?batch=1",{...payload(confirmed,true),action:"queueImport"});
        importJobs(receipt.job);return;
      }
      const {items}=await commit("/manage?batch=1",payload(confirmed,true));
      items.forEach((item,i)=>{
        if(confirmed[i].skip&&item.status!=="applied")item.reason=results[i].reason||"本次未勾选。";
      });
      const saved=items.filter(i=>i.status==="applied").length;
      query="";filters=[];filterMode="all";pageNo=1;redraw();
      showResults("导入结果",items,"行号");refreshSaved(`已导入 ${saved} 条报价`);
    },{cls:"record-view",note:btn("previous","上一步","","link")});
    const main=$(".import-main",d),fileBox=$(".import-file",d),back=$("[data-cmd=previous]",d);
    fileBox.innerHTML=label("导入方式",`<select name="method" aria-label="导入方式">${opt(methods,mode)}</select>`)+
      box("导入触发数据校验",false,'name="validate"')+
      box("导入触发流程",false,'name="trigger"')+
      `<section class="import-costing" hidden>${label("指定核算人",'<select name="costing"><option value="">加载中…</option></select>')}${hint("仅新增报价进入待核算。不会自动送审或发送报价。")}</section>`+
      hint("基础权限与数据格式始终校验。勾选后，确认时如有选中行未通过复核，本批全部撤回。")+
      `<div class="row"><strong>Excel 工作簿</strong>${btn("template","下载导入模板","down","link")}</div><div class="import-tip"></div>`+
      `<input type="file" accept=".xlsx,.xls" aria-label="选择 Excel 文件">`+hint("XLSX 不超过 20 MB，XLS 不超过 5 MB。单次最多 10 万行，触发流程最多 300 行。")+label("也可粘贴 Excel 数据",`<textarea aria-label="粘贴表格" rows="6"></textarea>`);
    $("[data-cmd=template]",d).onclick=()=>workbookDownload("报价导入模板",Object.values(fields()),[]).catch(err=>toast(err.message));
    $("[name=method]",d).onchange=ev=>{mode=ev.target.value;draw();};
    $("[name=trigger]",d).onchange=async ev=>{
      const section=$(".import-costing",d),select=$("select",section);
      section.hidden=!ev.target.checked||mode==="update";
      if(!section.hidden){
        try{
          const choices=(await readApi("/manage?options=1")).assignments.costing;
          select.innerHTML=opt({"":keys(choices).length?"请选择核算人":"没有可用的核算人",...choices},"");
        }catch(err){select.innerHTML=opt({"":err.message},"");}
      }
    };
    fileBox.ondragover=ev=>ev.preventDefault();
    fileBox.ondrop=ev=>{ev.preventDefault();if(ev.dataTransfer.files.length===1){$("[type=file]",d).files=ev.dataTransfer.files;d.modified=true;}};
    function draw(index=0){
      back.hidden=step===0;fileBox.hidden=step!==0;main.hidden=step===0;
      $(".dbody",d).scrollTop=0;
      $("[data-cmd=accept]",d).textContent=["下一步","下一步","核对数据","确认导入"][step];
      $(".import-steps",d).innerHTML=["选择Excel","预览数据","配置表单","导入数据"].map((v,i)=>`<span class="${step===i?"on":""}">${i+1}　${v}</span>`).join("");
      const guidance=mode==="create"?"每行生成一份草稿，客户全称需匹配已有客户。报价编号可留空。":
        "按 data_id 或报价编号匹配。两者都填时必须指向同一记录。只更新本人可编辑草稿的项目名称、项目类型、最迟报价时间、项目进度和报价要求。空值不覆盖，原明细和客户不变。"+
        (mode==="upsert"?"编号未匹配或留空时，按客户全称和产品明细新增草稿。":"找不到编号的行将跳过。");
      if(step===0){
        $("[name=trigger]",d).closest("label").hidden=mode==="update";
        $(".import-costing",d).hidden=mode==="update"||!$("[name=trigger]",d).checked;
        $(".import-tip",d).innerHTML=hint("首行填写字段名。"+guidance);
        $("textarea",d).placeholder=Object.values(fields()).join("　");
        return;
      }
      if(step===1){
        main.innerHTML=(table.sheets?.length>1?label("工作表",`<select name="sheet">${opt({...table.sheets},table.index)}</select>`):"")+
          hint(table.sheetError?table.sheetError+" 请切换工作表。":`${methods[mode]}　共 ${table.rows.length} 行，${table.headers.length} 列。点击下一步匹配字段。`);
        const select=$("[name=sheet]",main);
        if(select)select.onchange=async()=>{
          const error=$(".error",d),ok=$("[data-cmd=accept]",d);
          ok.disabled=select.disabled=true;error.hidden=true;
          try{
            const next=await parseSheet(+select.value);
            if(d.isConnected&&step===1&&select.isConnected){table=next;mapping={};draw();}
          }catch(err){error.textContent=err.message;error.hidden=false;select.value=table.index;}
          finally{ok.disabled=select.disabled=false;}
        };
        if(table.sheetError)return;
        const range=pager(table.rows.length,index,draw,main);
        main.insertAdjacentHTML("beforeend",simpleTable(["行号",...table.headers],table.rows.slice(...range).map(r=>[r.line,...r.cells])));
        return;
      }
      if(step===2){
        const columns=Object.fromEntries(table.headers.map((h,i)=>[i,h]));
        main.innerHTML=hint(methods[mode]+"　"+guidance)+`<div class="editor-data">${Object.entries(fields()).map(([k,n])=>label(n+(required(k)?" *":""),
          `<select data-map="${k}">${opt({"":"忽略此列",...columns},mapping[k]??(table.headers.indexOf(n)<0?"":table.headers.indexOf(n)))}</select>`)).join("")}</div>`+
          (mode==="create"?box("重复编号自动生成新单号，未勾选时跳过重复行",useNew,'name="newCode"'):"")+
          hint(`共 ${table.rows.length} 条，以下为前 5 条。`)+simpleTable(table.headers,table.rows.slice(0,5).map(r=>r.cells));
        return;
      }
main.innerHTML=(costing?hint("新增的报价将进入指定核算人的待办。已有报价不会再次发起流程。"):"")+
        `<div class="row">${box("全选可导入行",false,"data-select-ready")}<strong data-selected-count></strong>
          ${box("后台导入",background,`data-background ${rows.length>300?"disabled":""}`)}</div>`+
        (rows.length>300?hint("超过 300 条将转入后台，可在操作记录中查看结果。"):"");
      const range=pager(results.length,index,draw,main),slice=results.slice(...range);
      main.insertAdjacentHTML("beforeend",simpleTable(["行号","客户全称","项目名称","报价编号","核对结果"],slice.map((item,j)=>{
        const row=rows[range[0]+j];
        return [item.line,row.customer,row.subject,(!item.code||item.duplicate&&useNew)?(item.status==="ready"?"自动生成":"—"):item.code,
          item.status!=="ready"?item.reason:item.after?"更新　"+keys(item.after).map(k=>`${changes[k]}　${item.before[k]??"空"} → ${item.after[k]}`).join("、"):
            item.operation||"可导入"];
      })));
      $("thead tr",main).insertAdjacentHTML("afterbegin",'<th>导入</th>');
      const titles=all("th",main).map(n=>n.textContent);
      $("table",main).classList.add("row-review");
      const select=$("[data-select-ready]",main);
      function update(){
        select.checked=!!readyCount&&selected.size===readyCount;
        select.indeterminate=!!selected.size&&selected.size<readyCount;
        $("[data-selected-count]",main).textContent=`可导入 ${readyCount} 条，已选 ${selected.size} 条`;
      }
      select.onchange=()=>{selected=select.checked?new Set(results.filter(i=>i.status==="ready").map(i=>i.line)):new Set();draw(index);};
      $("[data-background]",main).onchange=ev=>{background=ev.target.checked;};
      all("tbody tr",main).forEach((tr,i)=>{
        const item=slice[i];
        const control=box("",selected.has(item.line),`data-import-row value="${e(item.line)}" aria-label="导入第 ${e(item.line)} 行" ${item.status==="ready"?"":"disabled"}`);
        tr.insertAdjacentHTML("afterbegin","<td>"+control+"</td>");
        all("td",tr).forEach((td,j)=>td.dataset.caption=titles[j]);
        $("input",tr).onchange=ev=>{if(ev.target.checked)selected.add(item.line);else selected.delete(item.line);update();};
      });
      update();
    }
    back.onclick=()=>{if($("[data-cmd=accept]",d).disabled)return;step--;$(".error",d).hidden=true;draw();};
    draw();
  }
  function importJobs(watch=""){
    const d=dialog("导入记录",hint("正在读取任务…"),null,{cls:"record-view"});
    const body=$(".dbody",d),states={running:"导入中",done:"已完成",failed:"失败"};
    let timer,loading=false;
    async function load(){
      if(!d.isConnected||loading)return;
      clearTimeout(timer);loading=true;
      try{
        const {items}=await readApi("/manage?jobs=1");
        if(!d.isConnected)return;
        body.innerHTML=`<div class="row">${hint("显示本人最近 100 次导入。关闭本窗口后，后台任务继续执行。")}${btn("jobRefresh","刷新","refresh","link")}</div>`+
          (items.length?simpleTable(["开始时间","方式","状态","写入 / 总数","结果"],items.map(j=>[time(j.started),j.kind,states[j.status],j.saved+" / "+j.total,j.message||""])):hint("暂无导入记录"));
        all("tbody tr",body).forEach((row,i)=>{
          const j=items[i];
          if(j.status==="done"){
            const cell=row.lastElementChild;
            cell.innerHTML=btn("details","查看结果","","link");
            $("button",cell).onclick=async ev=>{
              const b=ev.currentTarget;b.disabled=true;
              try{
                const result=await readApi("/manage?jobs=1&job="+encodeURIComponent(j.id));
                if(d.isConnected)showResults("导入结果",result.items[0].result,"行号");
              }catch(err){toast(err.message);}finally{b.disabled=false;}
            };
          }
          if(watch===j.id&&j.status!=="running"){
            watch="";
            if(j.saved)refreshSaved(`已导入 ${j.saved} 条报价`);
          }
        });
        $("[data-cmd=jobRefresh]",d).onclick=load;
        if(items.some(j=>j.status==="running"))timer=setTimeout(load,1500);
      }catch(err){
        body.innerHTML=hint(err.message)+btn("retryJobs","重试","","link");$("button",body).onclick=load;
      }finally{loading=false;}
    }
    d.addEventListener("close",()=>clearTimeout(timer));load();
  }
  function pager(count,index,redraw,scope){
    const size=100,pages=Math.max(1,Math.ceil(count/size)),start=index*size;
    if(pages>1){
      scope.insertAdjacentHTML("beforeend",`<div class="row review-nav">${btn("earlier","上一页","","border",index?"":"disabled")}<span>${index+1} / ${pages}</span>${btn("later","下一页","","border",index===pages-1?"disabled":"")}</div>`);
      $("[data-cmd=earlier]",scope).onclick=()=>redraw(index-1);
      $("[data-cmd=later]",scope).onclick=()=>redraw(index+1);
    }
    return [start,start+size];
  }
  function showResults(title,items,titleCol="报价编号"){
    const count=items.filter(i=>i.status==="applied").length;
    const d=dialog(title,"",null,{cls:"record-view"}),main=$(".dbody",d);
    function draw(index=0){
      const rows=items.map(r=>[r.line||r.code||"—",r.status==="applied"?(r.operation?"已"+r.operation+"　":"已完成　")+(r.line?r.code:""):r.reason||"已跳过"]);
      main.innerHTML=`<div class="row">${hint(`已完成 ${count} 条，跳过 ${items.length-count} 条。`)}${btn("receipt","下载处理结果","","link")}</div>`;
      $("[data-cmd=receipt]",main).onclick=()=>download(title+".csv",[[titleCol,"处理结果"],...rows].map(r=>r.map(csv).join(",")).join("\r\n"));
      const range=pager(items.length,index,draw,main);
      main.insertAdjacentHTML("beforeend",simpleTable([titleCol,"处理结果"],rows.slice(...range)));main.scrollTop=0;
    }
    draw();
  }
  async function purgeRows(rows){
    if(!rows.length||rows.length>200)return toast("请选择 1 至 200 份已回收的草稿。");
    let ready=[];
    const d=dialog("彻底删除",hint("正在核对回收站中的草稿…"),async()=>{
      const confirmation=$("[name=confirmation]",d)?.value.trim();
      if(!ready.length||confirmation!=="彻底删除")throw new Error("请完整输入“彻底删除”进行确认。");
      const result=await commit("/manage",{action:"purge",apply:true,confirmation,items:ready});
      showResults("彻底删除结果",result.items);
      refreshSaved("回收站已更新");
    },{ok:"确认彻底删除",cls:"record-view"});
    const ok=$("[data-cmd=accept]",d);ok.disabled=true;
    try{
      const {items}=await readApi("/manage",{action:"purge",apply:false,items:compactItems(rows)});
      if(!d.isConnected)return;
      ready=compactItems(items.filter(r=>r.status==="ready"));
      $(".dbody",d).innerHTML=hint(`共 ${items.length} 份，仅删除其中 ${ready.length} 份符合条件的本人草稿。`)+
        simpleTable(["报价编号","项目名称","核对结果"],items.map((r,i)=>[rows[i].code,rows[i].title,r.reason||"可彻底删除"]))+
        (ready.length?`<p class="red">草稿、产品明细及附件将永久删除，无法恢复。保留编号和操作审计。</p>`+
          label("输入“彻底删除”确认",txt("",'name="confirmation" autocomplete="off"')):"");
      if(ready.length)$("[name=confirmation]",d).oninput=ev=>{ok.disabled=ev.target.value.trim()!=="彻底删除";};
    }catch(err){$(".dbody",d).textContent=err.message;}
  }
  async function changeRows(state,input,previous){
    const picked=input||selectedRecords();
    if(!picked.length)return toast("请先选择报价记录");
    const action=state==="active"?(rowState==="trash"?"restore":"unarchive"):state==="trash"?"trash":"archive";
    const title={trash:"移入回收站",archive:"归档报价",restore:"恢复草稿",unarchive:"移出归档"}[action];
    let items;
    const d=dialog(title,hint("正在核对可操作的报价…"),async()=>{
      const results=await commit("/changes",{scope:"all",action,items,apply:true});
      if(previous&&results.items.some(v=>v.status==="applied")){previous.close();previous.remove();}
      showResults(title+"结果",results.items);
      refreshSaved("报价台账已更新");
    },{ok:"确认"+title,cls:"record-view"});
    const ok=$("[data-cmd=accept]",d);ok.disabled=true;
    try{
      const preview=await readApi("/changes",{scope:"all",action,items:picked.map(({id})=>({id})),apply:false});
      if(!d.isConnected)return;
      items=preview.items;
      const ready=items.filter(i=>i.status==="ready").length;
      $(".dbody",d).innerHTML=hint(`已选 ${items.length} 份，可处理 ${ready} 份。确认后会更新销售台账。`)+
        simpleTable(["报价编号","项目名称","核对结果"],items.map((i,n)=>[i.code,picked[n].subject,i.reason||"可"+title]));
      ok.disabled=!ready;
    }catch(err){$(".dbody",d).textContent=err.message;}
  }
  const historyTypes={batch:"批量修改记录",print:"批量打印模板记录",download:"导出附件记录",upload:"导入附件记录",transfer:"调整负责人记录"};
  async function eventList(record,flowOnly=false,category=""){
    const d=dialog(historyTypes[category]||(flowOnly?"流程修改记录":"操作记录"),hint("正在读取…"),null,{cls:"record-view"});
    const items=[];
    async function more(){
      const data=await readApi("/history?scope=all&category="+encodeURIComponent(category)+"&offset="+items.length+(record?"&quote="+encodeURIComponent(record.id):""));
      if(!d.isConnected)return;
      items.push(...data.items);
      const content=$(".dbody",d);
      const shown=flowOnly?items.filter(v=>Object.values(flowCommands).includes(v.action)):items;
      content.innerHTML=(shown.length?simpleTable(["操作时间","操作人","报价编号","操作","变更内容"],shown.map(v=>[
        time(v.at),v.actor,v.code,v.action,[v.before,v.after].filter(Boolean).map(n=>states[n]||n).join(" → ")])):hint("暂无操作记录"))+
        (data.more?btn("more","加载更多","","link"):"");
      const button=$("[data-cmd=more]",d);
      if(button)button.onclick=async()=>{button.disabled=true;try{await more();}catch(err){button.disabled=false;toast(err.message);}};
    }
    try{await more();}catch(err){$(".dbody",d).textContent=err.message;}
  }
  const compactItems=rows=>rows.map(({id,revision})=>({id,revision}));
  function workflowMenu(b,row,prev){
    const pick=row?[row]:selectedRecords();
    const commands=row?(row.stoppedAt?["resume"]:["transfer","stop"]):keys(flowCommands);
    menu(b,commands.map(k=>[flowCommands[k],()=>flowDialog(k,pick,prev)]));
  }
  const flowCommands={transfer:"调整负责人",stop:"结束流程",resume:"激活流程"};
  async function flowDialog(command,picked,previous){
    if(!picked.length)return toast("请先选择报价记录");
    const title=flowCommands[command],transfer=command==="transfer";
    let rows=[],eligible=[];
    const d=dialog(title,hint("正在核对流程节点和负责人…"),async()=>{
      const reason=reasonText(d);
      const from=$("[name=from]",d)?.value||"",to=$("[name=to]",d)?.value||"";
      if(transfer&&!to)throw new Error("请选择新负责人。");
      const selected=picked.filter(r=>eligible.some(o=>o.id===r.id));
      const result=await commit("/manage",{action:"flow",command,items:compactItems(selected),apply:true,reason,from,to});
      if(previous&&result.items.some(i=>i.status==="applied")){previous.close();previous.remove();}
      showResults(title+"结果",result.items);
      refreshSaved("处理结果已记录");
    },{ok:"确认"+title,cls:"record-view",note:btn("history","查看修改记录","clock","link")});
    $("[data-cmd=history]",d).onclick=()=>eventList(null,true);
    const ok=$("[data-cmd=accept]",d);ok.disabled=true;
    try{
      rows=(await readApi("/manage",{action:"flow",command,items:compactItems(picked),apply:false})).items;
      if(!d.isConnected)return;
      const ready=rows.filter(r=>r.status==="ready");
      const owners=Object.fromEntries(ready.map(r=>[r.owner,r.name]));
      const warning=command==="stop"?"结束后将从当前办理人的待办中移除，不会生成正式报价。需要继续时须重新激活。":
        command==="resume"?"重新核对原节点和办理人权限，激活后由原节点继续办理。":"只能转给同一办理组内已授权且可以办理该节点的其他成员。";
      $(".dbody",d).innerHTML=hint(warning)+(transfer&&ready.length?`<div class="editor-data">${
        label("原负责人",`<select name="from">${opt(owners,ready[0].owner)}</select>`)}${label("新负责人",'<select name="to"></select>')}</div>`:"")+
        '<div class="flow-check"></div>'+(ready.length?reasonField():"");
      const from=$("[name=from]",d),to=$("[name=to]",d);
      function draw(){
        const matching=ready.filter(r=>!from||from.value===r.owner);
        if(to){
          const choices=Object.fromEntries(matching.flatMap(r=>Object.entries(r.choices)));
          to.innerHTML=opt({"":"选择新负责人",...choices},to.value);
        }
        eligible=matching.filter(r=>!to||!to.value||Object.hasOwn(r.choices,to.value));
        ok.disabled=!eligible.length;
        $(".flow-check",d).innerHTML=hint(`选中 ${rows.length} 份，本次可处理 ${eligible.length} 份。`)+
          simpleTable(["报价编号","节点","当前负责人","核对结果"],rows.map(r=>[r.code,r.node||stages[r.stage],r.name||"—",
            r.reason||(eligible.includes(r)?"可"+title:r.owner!==from?.value?"原负责人不匹配":"该成员无权办理此节点")]));
      }
      if(from){from.onchange=()=>{to.value="";draw();};to.onchange=draw;}
      draw();
    }catch(err){$(".dbody",d).textContent=err.message;}
  }
  function pickRange(anchor,fn,qr=false){
    const picked=selectedRecords(),filtered=!!(query||filters.length);
    const suffix=qr?"的二维码":"";
    menu(anchor,[
      ...(picked.length?[["选中数据"+suffix,()=>fn(picked,"选中数据")]]:[]),
      [(qr?"筛选后数据":"筛选后的数据")+suffix,()=>fn(matching(),"筛选后的数据"),!filtered],
      ["全部数据"+suffix,()=>fn(records.filter(r=>r.state===rowState),"全部数据")]
    ]);
  }
  function attachmentWizard(rows){
    if(!rows.length)return toast("该范围没有报价。");
    let files=[],matches=[],step=0;
    const choices={source1:"项目原始资料1",source2:"项目原始资料2",source3:"项目原始资料3",source4:"项目原始资料4"};
    const d=dialog("导入附件",`<div class="import-steps"></div><div class="attachment-file">
      ${label("导入字段 *",`<select name="source">${opt({"":"请选择字段",...choices},"")}
      <option disabled>成本文件 · 独立核算权限</option><option disabled>报价文件 · 正式报价</option><option disabled>成本复核文件 · 独立核算权限</option></select>`)}
      ${hint("将附件新增到所选字段，不覆盖原文件。")}
      ${label("附件与数据的匹配规则 *",`<div class="row">附件文件名（无后缀） = <select name="match">${opt({code:"报价编号",subject:"项目名称",customer:"客户全称",id:"data_id"},"code")}</select></div>`)}
      ${hint("仅可导入本人可编辑的草稿。单次最多 200 份报价、1000 个附件，单个 500 MB，合计 1 GB。每个资料字段最多 10 个文件。")}
      <label class="drop-input"><span>请先选择导入字段</span><input type="file" multiple disabled aria-label="添加附件" accept="${originalTypes}"></label>
      <div class="file-note"></div></div><div class="file-review"></div>`,async()=>{
        const field=$("[name=source]",d).value,match=$("[name=match]",d).value;
        const base={action:"importAttachments",field,match,items:compactItems(rows)};
        if(step===0){
          if(!field||!files.length)throw new Error("请选择导入字段和文件。");
          validateFiles(files);
          const reply=await readApi("/manage",{...base,apply:false,files:files.map(f=>({name:f.name,size:f.size}))});
          if(!d.isConnected)return;
          matches=reply.items;step=1;draw();return false;
        }
        const selected=all("[data-match]:checked",d).map(n=>Number(n.dataset.match));
        if(!selected.length)throw new Error("没有已选中的匹配数据。");
        const inputs=selected.map(i=>{
          const line=$(`[data-line="${i}"]`,d).value;
          if(!line)throw new Error("多个产品明细时请为附件选择要关联的明细。");
          return {name:files[i].name,size:files[i].size,line,token:matches[i].token};
        });
        back.disabled=true;
        try{
          const result=await saveWithFiles(d,{...base,apply:true,files:inputs},selected.map(i=>files[i]));
          dialog("导入附件结果",hint(`已导入 ${result.items.filter(r=>r.status==="applied").length} 个，未选择 ${files.length-selected.length} 个。`)+
            simpleTable(["附件","报价编号","结果"],result.items.map((r,i)=>[inputs[i].name,r.code||"—",r.status==="applied"?"已导入":r.reason])),null,{cls:"record-view"});
          refreshSaved("导入附件已完成");
        }finally{back.disabled=false;}
      },{cls:"record-view",note:btn("previous","上一步","","link")});
    const back=$("[data-cmd=previous]",d),ok=$("[data-cmd=accept]",d),zone=$(".drop-input",d),file=$("input[type=file]",d);
    function draw(){
      $(".import-steps",d).innerHTML=["选择文件","数据匹配","导入"].map((s,i)=>`<span class="${i===step?"on":""}">${i+1}　${s}</span>`).join("");
      back.hidden=!step;$(".attachment-file",d).hidden=!!step;$(".file-review",d).hidden=!step;
      ok.textContent=step?"确认导入":"下一步";ok.disabled=!files.length||file.disabled;
      if(!step){
        $("span",zone).textContent=file.disabled?"请先选择导入字段":"将文件拖拽到此区域，或点击添加";
        $(".file-note",d).innerHTML=files.length?hint(files.map(f=>f.name).join("、")):"";return;
      }
      $(".file-review",d).innerHTML=hint("请核对文件、报价和对应的产品明细。多条报价同名时，请改用唯一编号。")+
        matches.map((m,i)=>`<div class="match-file">${box(files[i].name,m.status==="ready",`data-match="${i}" ${m.status==="ready"?"":"disabled"}`)}
          <span>${e(m.code||"—")}</span>${m.status==="ready"?`<select data-line="${i}" aria-label="对应产品明细">${opt({"":"请选择产品明细",...m.choices},keys(m.choices).length===1?keys(m.choices)[0]:"")}</select>`:hint(m.reason)}</div>`).join("");
    }
    $("[name=source]",d).onchange=ev=>{file.disabled=!ev.target.value;draw();};
    file.onchange=()=>{files=Array.from(file.files);draw();};
    zone.ondragover=ev=>ev.preventDefault();
    zone.ondrop=ev=>{ev.preventDefault();if(!file.disabled){files=Array.from(ev.dataTransfer.files);d.modified=true;draw();}};
    back.onclick=()=>{step=0;$(".error",d).hidden=true;draw();};draw();
  }
  async function printCodes(rows){
    if(!rows.length||rows.length>200)return toast("一次可打印 1 至 200 条数据的二维码。");
    const d=dialog("打印二维码",hint("二维码只包含站内报价地址。扫码后需登录并具备该条报价的查看权限。")+
      (["127.0.0.1","localhost","[::1]"].includes(location.hostname)?hint("当前是本机预览地址，仅本机浏览器可访问。"):"")+
      label("标签内容",`<select name="caption">${opt({code:"报价编号",subject:"项目名称",both:"报价编号和项目名称"},"code")}</select>`)+
      '<div class="code-preview"></div>',async()=>{
        if(!historical)await commit("/manage",{action:"printEvent",items:compactItems(rows),kind:"二维码"});
        printDocument(rows,null,$(".code-preview",d).innerHTML);
      },{ok:"打印",cls:"record-view"});
    const ok=$("[data-cmd=accept]",d);ok.disabled=true;
    try{
      const {qrcode}=await import("/staff-qr.js");
      if(!d.isConnected)return;
      const codes=rows.map(r=>{
        const link=new URL("/project-workbench.html?view=staff&tab=business&panel=data",location.origin);
        link.hash="quote="+encodeURIComponent(r.id);
        const qr=qrcode(0,"M");qr.addData(link.href);qr.make();
        return `<a aria-label="打开 ${e(r.code)}" href="${e(link.href)}" target="_blank" rel="noopener noreferrer">${qr.createSvgTag(3,12)}</a>`;
      });
      function draw(){
        const type=$("[name=caption]",d).value;
        $(".code-preview",d).innerHTML=rows.map((r,i)=>`<article>${codes[i]}<div>${e(type==="both"?r.code+" · "+r.title:r[type])}</div></article>`).join("");
      }
      draw();$("[name=caption]",d).onchange=draw;ok.disabled=false;
    }catch(err){$(".code-preview",d).textContent="二维码生成失败，请重新打开。";}
  }
  function exportFiles(input,caption="已选数据"){
    const selected=input||selectedRecords();
    if(!selected.length)return toast("该范围没有报价。");
    const choices={selected:caption};
    const d=dialog("导出附件",label("数据范围",`<select name="range">${opt(choices,keys(choices)[0])}</select>`)+
      '<div class="file-count"></div>'+box("项目原始资料",true,'name="files"')+
      label("文件夹命名",`<select name="folder">${opt({code:"报价编号",customer:"客户全称",subject:"项目名称",original:"仅文件名"},"code")}</select>`)+
      hint("仅导出本人有权下载的现行文件。每次最多 200 份报价、1000 个文件、1 GB。"),async()=>{
        const picked=eligible();
        if(!$("[name=files]",d).checked||!picked.length)throw new Error("请勾选可导出的附件。");
        busy=true;
        try{
          const res=await fetch(ledger+"/manage",{method:"POST",credentials:"same-origin",cache:"no-store",signal:ctl.signal,
            headers:{"X-NODO-Request":"sales-workspace","Content-Type":"application/json"},
            body:JSON.stringify({action:"attachments",folder:$("[name=folder]",d).value,items:compactItems(picked)})});
          if(!res.ok)throw new Error((await res.json()).error||"无法导出附件。");
          saveBlob("报价附件.zip",await res.blob());
        }finally{busy=false;}
      },{ok:"下载压缩包"});
    const eligible=()=>selected
      .filter(r=>r.owned&&r.state!=="trash"&&r.files?.length);
    function update(){
      const list=eligible(),count=list.reduce((n,r)=>n+r.files.length,0);
      $(".file-count",d).innerHTML=hint(count?`${list.length} 份报价共 ${count} 个文件`:"当前范围没有可导出的原始附件。");
      $("[data-cmd=accept]",d).disabled=!count||!$("[name=files]",d).checked;
    }
    d.onchange=update;update();
  }
  function openEdge(key){
    const [event,op]=key.split("-");
    return ruleCenter(op==="cc"?1:0,event,op);
  }
  async function ruleCenter(section=0,preset="",edge=""){
    let cfg;
    try{cfg=await readApi("/manage?rules=1");}catch(err){return toast(err.message);}
    if(disposed)return;
    activeRules=copy(cfg);showRoutingStatus();
    const rules=cfg.rules,types=["条件分支","自动抄送","跨表自动化"];
    const kind=r=>r.op==="cc"?1:cfg.cross.includes(r.op)?2:0;
    const subset=(dict,keys)=>Object.fromEntries(keys.map(k=>[k,dict[k]]));
    const memberName=k=>cfg.people[k]||cfg.dynamic[k]||cfg.audiences[k]||"成员已失效";
    const d=dialog("流程与自动化",'<div class="rule-hub"></div>',async()=>{
      const result=await commit("/manage",{action:"saveRules",version:cfg.version,rules});
      activeRules={...cfg,version:result.version};showRoutingStatus();
      toast("已保存，后续报价操作按新规则执行");
    },{ok:"保存并生效",cls:"record-view route-center",note:btn("tryRules","测试规则","","link")});
    const root=$(".rule-hub",d);
    function draw(){
      const items=rules.map((r,i)=>[r,i]).filter(([r])=>kind(r)===section);
      const notes=[
        "同一时机按顺序命中第一条分支，未命中时沿用原流程。指定分支优先于草稿选择，办理人须有本单权限。",
        "审核通过指最终批准。如需在初审转复审时抄送，请选进入复审。所有匹配规则都会执行。同一事件对同一成员仅抄送一次，只在成员当前有权查看报价时送达。",
        "所有匹配规则都会执行。按报价 ID 在目标表中匹配，只有负责人可查看本单时才写入。"
      ];
      root.innerHTML=seg(types,section,"ruleTab","side-tabs")+
        `<div class="row">${btn("addRoute","新建"+types[section],"plus","solid")}<span class="grow"></span>${btn("seeRuns",section===2?"跨表数据":"运行记录","","link")}</div>`+
        hint(notes[section])+items.map(([r,i],index)=>{
          const terms=r.conditions.map(c=>cfg.fields[c.field]+" "+cfg.operators[c.op]+" "+c.value).join(r.mode==="all"?" 且 ":" 或 ");
          const dest=(kind(r)===2&&r.dest?cfg.destinations[r.dest]+" · ":"")+(r.targets||[]).map(memberName).join("、");
          return `<section class="route-entry" data-index="${i}">
            <div class="rule-text"><strong>${index+1}. ${e(r.name)}</strong><div>${e(cfg.events[r.event])} <span aria-hidden="true">→</span> ${e(cfg.actions[r.op])}　${e(dest)}</div>
              ${hint(terms||"不设条件")}</div>
            <div class="row">${switcher("enableRoute",r.enabled,"启用"+r.name)}
              ${btn("upRoute","↑","","border",`aria-label="上移${e(r.name)}" ${index?"":"disabled"}`)}
              ${btn("downRoute","↓","","border",`aria-label="下移${e(r.name)}" ${index<items.length-1?"":"disabled"}`)}
              ${btn("editRoute","编辑","","link")}${btn("copyRoute","复制","","link")}${btn("delRoute","删除","","red")}</div></section>`;
        }).join("")+(!items.length?`<div class="empty-rules">暂无${types[section]}${hint("新建后可先测试，保存并生效后才开始执行。")}</div>`:"");
    }
    function editRule(index=-1,duplicate=false){
      const isNew=index===-1,cross=section===2,cc=section===1;
      const events=section?cfg.events:subset(cfg.events,keys(cfg.routes));
      const rule=isNew?{name:"",enabled:true,mode:"all",event:preset in events?preset:cross?"approve":"create",
        op:edge||(cross?"upsert":cc?"cc":cfg.routes[preset]?.[0]||"costing"),targets:cross?["owner"]:[],conditions:[],dest:"follow",title:"subject",summary:"stage",days:3}:copy(rules[index]);
      if(isNew&&edge)rule.name=cfg.events[preset]+" · "+cfg.actions[edge];
      if(duplicate){rule.enabled=false;rule.name=rule.name.slice(0,55)+" 副本";}
      const form=dialog((isNew||duplicate?"新建":"编辑")+types[section],'<div class="rule-editor"></div>',async()=>{
        if(!rule.name.trim())throw new Error("请填写规则名称。");
        if(!rule.targets.length&&[...cfg.cross,"cc","costing","reviewer","second","recheck"].includes(rule.op))throw new Error("请选择成员。");
        if(rule.conditions.some(c=>!["empty","filled"].includes(c.op)&&!c.value.trim()))throw new Error("请补充比较值。");
        if(isNew||duplicate)rules.push(rule);else rules[index]=rule;
        d.modified=true;draw();
      },{ok:"确定",cls:"record-view route-editor",note:hint("确定后需在上一级保存并生效")});
      const area=$(".rule-editor",form);
      const select=(key,name,choices,value=rule[key])=>label(name,`<select name="${key}" aria-label="${name}">${opt(choices,value)}</select>`);
      function render(){
        const actions=cc?["cc"]:cross?cfg.cross:cfg.routes[rule.event];
        if(!actions.includes(rule.op))rule.op=actions[0];
        const recipient=cc||cross||["costing","reviewer","second","recheck"].includes(rule.op);
        const modes=cc||cross?cfg.dynamic:rule.op==="recheck"?{costing:cfg.dynamic.costing}:{};
        const people=cc?{...modes,...cfg.people,...cfg.audiences}:cross?{...modes,...cfg.people}:
          {...modes,...cfg.assignees[["costing","recheck"].includes(rule.op)?"costing":"reviewer"]};
        const fields={...cfg.fields};
        if(!["reject","sendBack","returnCost"].includes(rule.event))delete fields.opinion;
        const sources={...cfg.fields};delete sources.opinion;
        area.innerHTML=`<div class="rule-grid">${label("规则名称",txt(rule.name,'name="name" aria-label="规则名称" maxlength="60" placeholder="填写规则用途"'))}
          ${select("event","触发时机",events)}</div>
          <section class="rule-block"><div class="row"><strong>触发条件</strong>满足
          <select name="mode" aria-label="条件关系">${opt({all:"所有",any:"任一"},rule.mode)}</select> 条件<span class="grow"></span>${btn("ruleTerm","添加条件","plus","link")}</div>
          ${rule.conditions.map((c,k)=>{
            const numeric=cfg.numbers.includes(c.field);
            const ops=subset(cfg.operators,["eq","ne",...(numeric?["gt","ge","lt","le"]:["contains","one"]),"empty","filled"]);
            return `<div class="rule-term" data-position="${k}"><select name="field" aria-label="条件字段">${opt(fields,c.field)}</select><select name="op" aria-label="比较方式">${opt(ops,c.op)}</select>`+
              txt(c.value,`name="value" aria-label="比较值" maxlength="300" placeholder="${c.op==="one"?"用逗号分隔":numeric?"请输入数字":"输入比较值"}" ${["empty","filled"].includes(c.op)?"disabled":""}`)+
              ib("rmTerm","移除条件","x")+"</div>";
          }).join("")||hint("未设置条件时，每次触发都会匹配。")}</section>
          <div class="rule-grid">${select("op","执行动作",subset(cfg.actions,actions))}${cross?select("dest","目标表单",cfg.destinations):""}
          ${recipient&&!cc?select("target",cross?"负责人":"指定办理人",{"":"请选择成员",...people},rule.targets[0]||""):""}
          ${cross?select("title","标题取自",sources)+select("summary","摘要取自",sources)+label("截止时间（触发后天数）",`<input type="number" aria-label="截止天数" name="days" min="0" max="3650" value="${e(rule.days)}">`):""}</div>
          ${cc?`<div class="row"><strong>抄送人</strong><span class="grow"></span>${findInput("搜索成员、角色、岗位或部门")}</div>
            <div class="cc-list">${[...new Set([...keys(people),...rule.targets])].map(k=>box(memberName(k),rule.targets.includes(k),`name="recipient" value="${e(k)}"`)).join("")}</div>`:""}
          ${hint(cross?"更新时按来源报价匹配所有关联行。仅更新不会补建缺失行，更新或新增会在查无匹配行时建一行。":
              cc?"按触发时组织关系取人，部门仅含本级。收件人在“抄送我的”中查看，原有字段和数据权限不变。":
              rule.op==="second"?"初审通过后转交复审，复审人必须与初审人不同。最终批准后才生成正式报价。":
              rule.op==="backReview"?"复审退回时保留本次送审金额和退回意见，交原初审人重新办理。":
              rule.op==="recheck"?"退回时清空旧核算值，由核算人重新核算，再交业务员调价送审。":"办理人按在职状态、办理组和已发布的操作权限校验。")}
          ${box("启用这条规则",rule.enabled,'name="enabled"')}`;
      }
      area.oninput=ev=>{
        const n=ev.target,key=n.name,row=n.closest("[data-position]"),value=n.value;
        if(n.type==="search"){
          for(const tag of all(".cc-list label",area))tag.hidden=!ui.searchMatch(tag.textContent,value.trim());
          return;
        }
        if(row){
          const cond=rule.conditions[+row.dataset.position];cond[key]=value;
          if(key==="field"){cond.op="eq";cond.value="";}
          if(key!=="value")render();
        }else if(key==="recipient")updateChoices(rule.targets,value,n.checked);
        else if(key==="target")rule.targets=value?[value]:[];
        else if(key){
          rule[key]=n.type==="checkbox"?n.checked:key==="days"?n.valueAsNumber:value;
          if(key==="event"||key==="op"){
            if(!section)rule.targets=[];
            if(!["reject","sendBack","returnCost"].includes(rule.event))rule.conditions=rule.conditions.filter(c=>c.field!=="opinion");
            render();
          }
        }
      };
      area.onclick=ev=>{
        const b=ev.target.closest("button");if(!b)return;
        if(b.dataset.cmd==="ruleTerm"){
          if(rule.conditions.length>=12)return toast("每条规则最多 12 个条件");
          rule.conditions.push({field:"subject",op:"contains",value:""});
        }else if(b.dataset.cmd==="rmTerm")rule.conditions.splice(+b.closest("[data-position]").dataset.position,1);
        else return;
        form.modified=true;render();
        if(b.dataset.cmd==="ruleTerm")all('[name="field"]',area).at(-1)?.focus();
      };
      render();$('[name="name"]',form).focus();
    }
    async function testRules(){
      const rows=(await readApi("/manage")).records.filter(r=>r.state==="active");
      if(!rows.length)return info("测试规则","暂无可供测试的日常报价。");
      const test=dialog("测试规则",hint("仅读取记录并检查条件，不会发起审批、抄送或写入目标表。")+
        label("测试报价",`<select name="quote">${opt(Object.fromEntries(rows.map(r=>[r.id,r.code+"　"+r.subject])),rows[0].id)}</select>`)+
        label("触发时机",`<select name="event">${opt(cfg.events,rules.find(r=>kind(r)===section)?.event)}</select>`)+
        label("模拟送审金额（元）",txt("",'name="amount" placeholder="留空使用原报价"'))+
        label("模拟退回意见",txt("",'name="opinion" maxlength="2000"'))+
        '<div class="test-out" aria-live="polite"></div>',async()=>{
          const get=k=>$(`[name="${k}"]`,test).value;
          const {items}=await readApi("/manage",{action:"previewRules",id:get("quote"),event:get("event"),amount:get("amount"),opinion:get("opinion"),rules});
          $(".test-out",test).innerHTML=items.length?simpleTable(["规则","动作","结果"],items.map(r=>[r.name,r.operation,r.result])):hint("该时机没有启用的规则。");
          test.modified=false;return false;
        },{ok:"开始测试"});
      test.oninput=()=>{$(".test-out",test).replaceChildren();queueMicrotask(()=>{test.modified=false;});};
    }
    $("[data-cmd=tryRules]",d).onclick=()=>testRules().catch(err=>toast(err.message));
    root.onclick=ev=>{
      const b=ev.target.closest("button");if(!b)return;
      const [cmd,key]=b.dataset.cmd.split(":"),i=Number(b.closest("[data-index]")?.dataset.index);
      if(cmd==="ruleTab"){section=+key;preset="";edge="";return draw();}
      if(cmd==="addRoute")return editRule();
      if(cmd==="seeRuns")return outputs("",section===2);
      if(cmd==="editRoute"||cmd==="copyRoute")return editRule(i,cmd==="copyRoute");
      if(cmd==="delRoute")return dialog("删除规则",hint("确定移除「"+rules[i].name+"」吗？历史记录会保留。"),()=>{
        rules.splice(i,1);d.modified=true;draw();
      },{ok:"删除"});
      if(cmd==="enableRoute")rules[i].enabled=!rules[i].enabled;
      else if(cmd==="upRoute"||cmd==="downRoute"){
        const order=rules.map((r,j)=>kind(r)===section?j:-1).filter(j=>j>=0);
        const j=order[order.indexOf(i)+(cmd==="upRoute"?-1:1)];
        if(j==null)return;
        [rules[i],rules[j]]=[rules[j],rules[i]];
      }else return;
      d.modified=true;draw();
    };
    draw();
    if(edge)editRule(rules.findIndex(r=>r.op===edge&&r.event===preset));
  }
  async function outputs(id="",cross=false){
    const d=dialog("自动化运行记录",`<div class="row">${findInput("搜索编号、项目、规则或成员")}<span class="grow"></span>${btn("reloadOut","刷新","","border")}</div>
      <div class="output-tabs"></div><div class="output-rows" aria-live="polite"></div>`,null,{cls:"record-view route-center"});
    const search=$("input",d),area=$(".output-rows",d);
    let data,tab=cross?1:0;
    const draw=()=>{
      if(!data)return;
      const keys=Object.keys(data.destinations);
      $(".output-tabs",d).innerHTML=seg(["运行记录",...Object.values(data.destinations)],tab,"outputTab","side-tabs");
      const list=(tab?data.items.filter(item=>item.destination===keys[tab-1]):data.logs).filter(r=>
        ui.searchMatch([r.code,r.title,r.rule,r.result,r.member,r.summary,r.recipients,r.event,r.operation].join(" "),search.value.trim()));
      area.innerHTML=hint((tab?"按最近更新排序":"显示最近 500 次执行")+" · 共 "+list.length+" 条")+list.map(item=>`<section class="route-entry">
        <div class="rule-text"><strong>${e(item.code)}　${e(tab?item.title||"未填写标题":item.rule)}</strong>
        ${tab?`<div>${e(item.summary||"—")}</div>${hint(item.member+" · 截止 "+item.due+" · "+(item.completed?"已完成":"待完成"))}`:
          `<div>${e(item.event)} → ${e(item.operation)}　${e(item.result)}</div>${item.recipients?hint(item.recipients):""}`}</div>
        <div class="out-actions">${hint(time(item.updated||item.at))}
          ${tab?btn("toggleTask:" + item.id,item.completed?"重新打开":"标记完成","","border"):""}
          ${!id?btn("source:"+item.quote_id,"查看报价","","link"):""}</div></section>`).join("")+
        (!list.length?'<div class="empty-rules">暂无匹配记录</div>':"");
    };
    const refresh=async()=>{
      try{data=await readApi("/manage?outputs=1"+(id?"&id="+encodeURIComponent(id):""));draw();}
      catch(err){area.innerHTML=hint(err.message);}
    };
    $(".dbody",d).onclick=ev=>{
      const [cmd,key]=ev.target.closest("button")?.dataset.cmd?.split(":")||[];
      if(cmd==="outputTab"){tab=+key;draw();}
      if(cmd==="reloadOut")refresh();
      if(cmd==="source")showRecord({id:key,title:"来源报价"});
      if(cmd==="toggleTask"){
        const task=data.items.find(i=>i.id===key);
        dialog(task.completed?"重新打开任务":"标记完成",hint(task.code+"　"+task.title),async()=>{
          await commit("/manage",{action:"task",task:key,version:task.version});
          await refresh();
        });
      }
    };
    search.oninput=draw;
    await refresh();
  }
  function fieldCodes(cfg){
    const d=dialog("字段代码对照表",`<div class="code-tabs"></div>
      <div class="row">${findInput("搜索字段名称或代码")}
      <select name="format" aria-label="显示方式">${opt({text:"普通文本",QR:"二维码",BAR:"条形码"},"text")}</select>
      <input type="number" aria-label="图片宽度" name="width" min="48" max="500" value="100" hidden><span class="pixels" hidden>像素</span></div>
      <p class="hint code-note"></p><div class="codes"></div>`,null,{cls:"record-view field-codes"});
    const format=$("[name=format]",d),width=$("[name=width]",d),search=$("[type=search]",d);
    let tab=0;
    const draw=()=>{
      $(".code-tabs",d).innerHTML=seg(["表单字段","系统字段"],tab,"codeTab","side-tabs");
      const fields=Object.entries(tab?cfg.system:cfg.fields).filter(([k,n])=>ui.searchMatch(n+" "+k,search.value.trim()));
      const picture=format.value!=="text";
      width.hidden=$(".pixels",d).hidden=!picture;
      $(".code-note",d).textContent=picture?"图片需单独放在一个单元格或段落中，宽度为 48 至 500 像素。条形码请选用英文或数字编号。":"复制代码，粘贴到 Excel 单元格或 Word 正文。报价明细按行填入。";
      $(".codes",d).innerHTML=fields.map(([key,name])=>{
        const code="${"+name+"#"+key+(picture?"|"+format.value+":"+width.value:"")+"}";
        return `<div class="code-item"><span>${e(name)}</span><code>${e(code)}</code>${btn("takeCode","复制","","link",`aria-label="复制${e(name)}"`)}</div>`;
      }).join("")||hint("没有匹配的字段");
    };
    $(".dbody",d).onclick=async ev=>{
      const b=ev.target.closest("button");if(!b)return;
      const [cmd,i]=b.dataset.cmd.split(":");
      if(cmd==="codeTab"){tab=+i;draw();}
      if(cmd==="takeCode"){
        if(!width.hidden&&!width.checkValidity())return width.reportValidity();
        const code=$("code",b.parentElement);
        try{await navigator.clipboard.writeText(code.textContent);toast("已复制字段代码");}
        catch{getSelection()?.selectAllChildren(code);toast("已选中，请按 Ctrl+C 复制");}
      }
    };
    search.oninput=width.oninput=draw;format.onchange=()=>{width.value=format.value==="BAR"?"200":"100";draw();};draw();
  }

  function editOffice(cfg,kind,item,after,duplicate=false){
    const excel=kind==="xlsx",title=excel?"本地搭建 Excel":"本地搭建 Word";
    const d=dialog(title,`<div class="row"><strong>打印模板设置</strong>${btn("codes","字段代码对照表","","link")}</div>
      <div class="rule-grid">${label("模板名称",txt((item?.name||"")+(duplicate?" 副本":""),'name="paperName" maxlength="60" placeholder="填写模板名称"'))}
      ${label("使用范围",'<div class="fake">表单数据管理</div>')}</div>
      <section class="rule-block"><strong>${item?"替换模板文件（可选）":"上传模板文件"}</strong>
        <input type="file" name="officeFile" aria-label="上传模板文件" accept=".${kind}">
        ${hint(`限一个 .${kind} 文件，最大 10 MB。${excel?"请只保留一张工作表，公式需转为静态值。":"字段代码请放在正文段落或表格内。"}请移除宏、外部链接和嵌入对象。`)}
      </section>
      <strong>批量打印设置</strong><div class="rule-grid">
        ${label(excel?"分 Sheet 打印":"分页面打印",`<select name="batch">${opt({merge:"合并成一个文件打印",split:"拆分成多个文件打印"},item?.batch||"merge")}</select>`)}
        ${label("生成文件名称",`<select name="naming">${opt({default:"默认名称（表单名称_打印时间）",title:"数据标题名称",custom:"自定义名称"},item?.naming||"default")}</select>`)}
        ${label("自定义名称",txt(item?.custom||"",'name="custom" maxlength="100" placeholder="支持文字和字段代码"'))}</div>
      <div class="row"><strong>预览报价</strong>${btn("sample","预览","","border")}</div>
      <select name="example" data-transient aria-label="预览报价"></select><div class="sample-result" aria-live="polite"></div>`,
      async()=>{
        await commit("/manage?upload=1",await payload("saveOffice"));
        await after();setTimeout(()=>toast("已保存打印模板"),0);
      },{ok:"保存",cls:"record-view paper-setup"});
    const get=k=>$(`[name="${k}"]`,d),source=get("officeFile"),sample=$(".sample-result",d);
    let rows=[],generation=0;
    const visibility=()=>{get("custom").closest("label").hidden=get("naming").value!=="custom";};
    visibility();
    d.oninput=()=>{visibility();generation++;sample.replaceChildren();};
    readApi("/manage").then(result=>{
      rows=result.records.filter(r=>r.state==="active");
      get("example").innerHTML=opt(Object.fromEntries(rows.map((r,i)=>[i,r.code+"　"+r.subject])),0);
      if(!rows.length)sample.innerHTML=hint("暂时没有可预览的日常报价。");
    }).catch(err=>{sample.textContent=err.message;});
    async function payload(action){
      const file=source.files[0];
      if(!file&&!item)throw new Error("请先选择模板文件。");
      if(file&&(!file.name.toLowerCase().endsWith("."+kind)||file.size>10*1024*1024))throw new Error(`请选择不超过 10 MB 的 .${kind} 文件。`);
      const name=get("paperName").value.trim()||(action==="previewOffice"?"打印预览":"");
      if(!name)throw new Error("请填写模板名称。");
      return {action,name,kind,batch:get("batch").value,naming:get("naming").value,custom:get("custom").value,
        template:item?.id,version:item?.version,duplicate,source:file?await readFile(file):""};
    }
    $("[data-cmd=codes]",d).onclick=()=>fieldCodes(cfg);
    $("[data-cmd=sample]",d).onclick=async ev=>{
      const b=ev.currentTarget,row=rows[get("example").value],current=++generation;
      if(!row)return;
      b.disabled=true;sample.innerHTML=hint("正在生成预览…");
      try{
        const request=await payload("previewOffice");
        const result=await readApi("/manage?upload=1",{...request,items:compactItems([row])});
        if(current!==generation)return;
        sample.innerHTML=officeSample(result,excel);
        sample.scrollIntoView({block:"nearest"});
      }catch(err){if(current===generation)sample.textContent=err.message;}
      finally{b.disabled=false;}
    };
  }
  function officeSample(result,excel){
    return `<div class="print-sample">${hint("文件名　"+result.filename)}${simpleTable([excel?"单元格":"段落","替换内容（前 100 项）"],result.sample)}</div>`;
  }
  function officeLibrary(d,draw){
    const area=$(".office-list",d);
    let cfg,serial=0;
    async function reload(){
      const token=++serial;
      try{
        const data=await readApi("/manage?office=1");
        if(token!==serial)return;
        cfg=data;
        area.innerHTML=cfg.templates.map((t,i)=>`<div class="library-item"><div><strong>${e(t.name)}</strong>
          ${hint((t.kind==="xlsx"?"Excel":"Word")+" · "+(t.batch==="merge"?"合并打印":"拆分打印")+" · 表单数据管理")}</div>
          <div class="row">${btn("fileEdit:"+i,"编辑","","link")}${btn("fileCopy:"+i,"复制","","link")}${btn("fileDelete:"+i,"删除","","red")}</div></div>`).join("");
      }catch(err){area.textContent=err.message;}
    }
    reload();
    return (b,cmd,index)=>{
      if(!cfg)return reload();
      if(cmd==="fileTable")return menu(b,[["本地搭建 Excel",()=>editOffice(cfg,"xlsx",null,reload)],["在线搭建表格",()=>editTool("print",null,false,draw)]]);
      if(cmd==="fileWord")return editOffice(cfg,"docx",null,reload);
      if(cmd==="fileCodes")return fieldCodes(cfg);
      const item=cfg.templates[index];if(!item)return;
      if(cmd==="fileDelete")return dialog("删除打印模板",hint(`确定删除「${item.name}」吗？`),async()=>{
        await commit("/manage",{action:"removeOffice",template:item.id,version:item.version});await reload();
      },{ok:"删除"});
      editOffice(cfg,item.kind,item,reload,cmd==="fileCopy");
    };
  }

  async function downloadOffice(item,rows){
    const response=await fetch(ledger+"/manage",{method:"POST",credentials:"same-origin",cache:"no-store",signal:ctl.signal,
      headers:{"X-NODO-Request":"sales-workspace","Content-Type":"application/json"},
      body:JSON.stringify({action:"renderOffice",template:item.id,version:item.version,items:compactItems(rows)})});
    if(!response.ok)throw new Error((await response.json().catch(()=>({}))).error||"文件生成失败。");
    const name=response.headers.get("Content-Disposition")?.split("UTF-8''")[1];
    saveBlob(name?decodeURIComponent(name):"报价管理."+item.kind,await response.blob());
  }
  async function printRows(rows){
    if(!rows.length)return toast("请先选择报价记录");
    if(rows.length>200)return toast("每次最多打印 200 份报价，请分批选择");
    const historical=rows.every(r=>r.state==="history");
    const templates=historical?[]:toolsFor("print");
    let files;
    try{files=historical?[]:(await readApi("/manage?office=1")).templates;}
    catch(err){return toast(err.message);}
    const titles=Object.fromEntries([...templates.map(t=>[t.key,t.name]),...files.map(t=>["file-"+t.id,t.name+" · "+(t.kind==="xlsx"?"Excel":"Word")])]);
    const d=dialog("选择打印模板",label("打印模板",`<select data-transient aria-label="打印模板">${opt({"":"系统打印",...titles},"")}</select>`)+
      '<div class="print-help"></div><div class="print-sample"></div>',async()=>{
        const item=selectedFile(),template=pref().tools[choose.value];
        if(item){await downloadOffice(item,rows);return;}
        await commit("/manage",{action:"printEvent",items:compactItems(rows),kind:template?"自定义模板":"系统打印"});
        printDocument(rows,template);
      },{ok:"打印",cls:"record-view",note:btn("showPage","预览","","link")});
    const choose=$("select",d),selectedFile=()=>files.find(t=>choose.value==="file-"+t.id),holder=$(".print-sample",d);
    choose.onchange=()=>{
      const item=selectedFile();
      holder.replaceChildren();
      $(".print-help",d).innerHTML=hint(`共 ${rows.length} 份报价，`+(item?
        (item.batch==="split"&&rows.length>1?"生成 ZIP，每条记录一个文件。":item.kind==="xlsx"?"每条记录一张工作表。":"每条记录单独分页。"):
        "每份单独分页，可在系统打印窗口选择另存为 PDF。"));
      $("[data-cmd=accept]",d).textContent=item?"生成文件":"打印";
    };
    choose.onchange();
    $("[data-cmd=showPage]",d).onclick=async()=>{
      const item=selectedFile(),key=choose.value;
      if(!item){
        holder.innerHTML=printMarkup(rows.slice(0,3),pref().tools[key])+(rows.length>3?hint("仅预览前 3 份。"):"");
        return;
      }
      try{
        const data=await readApi("/manage",{action:"previewOffice",...item,template:item.id,items:compactItems(rows.slice(0,1))});
        if(key===choose.value)holder.innerHTML=officeSample(data,item.kind==="xlsx");
      }catch(err){if(key===choose.value)holder.textContent=err.message;}
    };
  }
  function templateDocument(r,t){
    const render=(k,v)=>k==="lines"?r.lines?.map(l=>[l[4],l[6],l[7]+l[8]].filter(Boolean).join(" ")).join("\n"):
      k==="files"?r.files?.map(f=>f.name).join("、"):k==="unitPrices"?r.unitPrices?.map(money).join("、"):k==="state"?states[v]:
      k==="progress"&&Number.isInteger(v)?v+"%":k.endsWith("Cents")?money(v):k==="createdAt"||k==="submittedAt"?time(v):v;
    return window.quotePrint.markup(t,Object.fromEntries(t.fields.map(k=>[k,def().fields[k].name])),k=>render(k,r[k]),e);
  }
  function printImported(r){
    const groups=formSeed.map((group,i)=>{
      const facts=group.filter(f=>!isLine(f)&&r[f.key]!=null&&r[f.key]!=="").map(f=>[f.name,r[f.key]]);
      const lines=group.filter(f=>isLine(f)&&r[f.key]?.length).map(f=>simpleTable(f.options.map(s=>s.replace(/^\*/,"")),r[f.key]));
      if(!facts.length&&!lines.length)return "";
      return `<h2>${e(tabs[i])}</h2>`+(facts.length?simpleTable(["字段","内容"],facts):"")+lines.join("");
    });
    return `<article><h1>${e(detailTitle(r))}</h1>`+simpleTable(["报价编号","流程状态","当前节点","当前负责人"],[[r.code,r.stage,r.current,r.assignee]])+groups.join("")+"</article>";
  }
  function printMarkup(rows,template){
    if(rows[0]?.state==="history")return rows.map(printImported).join("");
    return rows.map(r=>template?templateDocument(r,template):`<article><h1>${e(r.code)}　${e(r.subject)}</h1>`+
      simpleTable(["客户全称","所属业务员","最迟报价日期","流程状态","报价（元）"],[[r.customer,r.owner,r.due,r.stage,r.amount]])+
      `<p>${e(r.requirement||"")}</p>`+(r.lines?.length?simpleTable(["产品","规格","数量","单位","单价（元）"],r.lines.map(l=>[l[4],l[6],l[7],l[8],l[9]])):"")+"</article>").join("");
  }
  function printDocument(rows,template,labels=""){
    if(!rows.length)return toast("请先选择报价记录");
    const frame=document.createElement("iframe");
    frame.title="打印报价";frame.style.cssText="position:fixed;width:0;height:0;border:0;left:-100vw";
    document.body.append(frame);
    const doc=frame.contentDocument;
    doc.title="销售报价";
    const style=doc.createElement("style");
    style.textContent="body{font:14px/1.6 'Microsoft YaHei',sans-serif}article+article{break-before:page}article{padding:20px}table{width:100%;border-collapse:collapse}th,td{padding:8px;border:1px solid #bbb;text-align:left;overflow-wrap:anywhere}h1{font-size:18px}";
    if(template)style.textContent+=window.quotePrint.page(template.layout);
    doc.head.append(style);
    if(labels)style.textContent+="body{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}article,article+article{break-before:auto;break-inside:avoid;padding:12px;border:1px dashed #aaa;text-align:center;overflow-wrap:anywhere}svg{max-width:100%;height:auto}";
    doc.body.innerHTML=labels||printMarkup(rows,template);
    frame.contentWindow.onafterprint=()=>frame.remove();
    frame.contentWindow.print();
    setTimeout(()=>frame.remove(),60000);
  }
  const comparisons={eq:"等于",ne:"不等于",has:"包含",lacks:"不包含",starts:"开头为",ends:"结尾为",gt:"大于",ge:"大于等于",lt:"小于",le:"小于等于",empty:"为空",filled:"不为空"};
  function matchesFilter(row,{key,op,value}){
    const actual=String(displayValue(row,key)).trim(),n=actual.toLocaleLowerCase(),v=value.toLocaleLowerCase();
    if(op==="empty")return !actual;
    if(op==="filled")return !!actual;
    if(op==="has"||op==="lacks")return ui.searchMatch(actual,value)===(op==="has");
    if(op==="starts")return n.startsWith(v);
    if(op==="ends")return n.endsWith(v);
    const numeric=numbers.has(key),num=s=>Number(s.replace(/[,，%￥]/g,""));
    if(numeric&&(!actual||!Number.isFinite(num(actual))))return op==="ne";
    const cmp=numeric?num(actual)-num(value):n.localeCompare(v,"zh-CN",{numeric:false});
    return {eq:cmp===0,ne:cmp!==0,gt:cmp>0,lt:cmp<0,ge:cmp>=0,le:cmp<=0}[op];
  }
  function setFilters(key){
    const fields=columnOptions();
    const d=dialog("筛选",`<div class="row">筛选出符合以下 <select name="filterMode" aria-label="条件关系">${opt({all:"所有",any:"任一"},filterMode)}</select> 条件的数据</div>
      <div class="filter-rows"></div>${btn("addFilter","添加过滤条件","plus","link")}`,()=>{
      const rules=[];
      for(const line of all(".criteria",d)){
        const key=$("[name=field]",line).value,op=$("[name=op]",line).value,input=$("input",line);
        const value=input.hidden?"":input.value.trim();
        if(!key&&!value&&!input.hidden)continue;
        if(!key||!value&&!input.hidden)throw new Error("请补全筛选条件或删除空行。");
        if(numbers.has(key)&&["eq","ne","gt","ge","lt","le"].includes(op)&&!Number.isFinite(Number(value.replace(/[,，%￥]/g,""))))throw new Error("请为"+fields[key]+"填写有效数字。");
        rules.push({key,op,value});
      }
      filters=rules;filterMode=$("[name=filterMode]",d).value;
      checkedRows.clear();pageNo=1;redraw();
    },{ok:"筛选",note:btn("resetFilters","清空","","link")});
    function add({key="",op="eq",value=""}={}){
      const row=document.createElement("div");row.className="row contains criteria";
      row.innerHTML=`<select name="field" aria-label="条件字段">${opt({"":"请选择字段",...fields},key)}</select>
        <select name="op" aria-label="比较方式">${opt(comparisons,op)}</select>
        ${txt(value,'maxlength="160" aria-label="筛选值" placeholder="输入筛选值"')}${ib("remove","删除条件","x")}`;
      const opSelect=$("[name=op]",row);
      opSelect.onchange=()=>{$("input",row).hidden=["empty","filled"].includes(opSelect.value);};
      opSelect.onchange();
      $("button",row).onclick=()=>{row.remove();d.modified=true;};
      $(".filter-rows",d).append(row);
    }
    filters.forEach(add);
    if(!filters.length||key&&!filters.some(r=>r.key===key))add({key});
    $("[data-cmd=addFilter]",d).onclick=()=>add();
    $("[data-cmd=resetFilters]",d).onclick=()=>{$(".filter-rows",d).replaceChildren();$("[name=filterMode]",d).value="all";d.modified=true;};
  }
  function groupDialog(){
    const rules=[...groupBy],fields=columnOptions();
    const d=dialog("分组",btn("addGroup","添加分组字段","plus","link")+'<div class="order-list"></div>',()=>{
      if(rules.some(k=>!k)||new Set(rules).size!==rules.length)throw new Error("请选择不同的分组字段。");
      groupBy=rules;pageNo=1;redraw();
    },{note:btn("clear","清空分组","","link")});
    function draw(){
      const list=$(".order-list",d);
      list.innerHTML=rules.map((key,i)=>`<div class="row contains"><select aria-label="分组字段 ${i+1}">${opt({"":"请选择字段",...fields},key)}</select>
        ${btn("up","上移","","link",i?"":"disabled")}${ib("remove","删除分组字段","x")}</div>`).join("");
      all(".row",list).forEach((row,i)=>{
        $("select",row).onchange=event=>{rules[i]=event.target.value;};
        $("[data-cmd=remove]",row).onclick=()=>{rules.splice(i,1);d.modified=true;draw();};
        $("[data-cmd=up]",row).onclick=()=>{rules.splice(i-1,0,rules.splice(i,1)[0]);d.modified=true;draw();};
      });
      $("[data-cmd=addGroup]",d).disabled=rules.length>=keys(fields).length;
    }
    $("[data-cmd=addGroup]",d).onclick=()=>{rules.push("");draw();all("select",d).at(-1).focus();};
    $("[data-cmd=clear]",d).onclick=()=>{rules.length=0;d.modified=true;draw();};
    draw();
  }
  function columnMenu(key,b){
    const sort=order=>{
      const others=sortRules.filter(r=>r.key!==key);
      if(order&&others.length>=5)return toast("最多设置 5 个排序规则。");
      sortRules=order?[...others,{key,order}]:others;pageNo=1;redraw();
    };
    const options=key.includes(".")?[]:memberColumns.has(key)?[["按相同值排序",()=>sort(1)]]:[["升序",()=>sort(1)],["降序",()=>sort(-1)]];
    menu(b,[...options,...(sortRules.some(r=>r.key===key)?[["取消排序",()=>sort(0)]]:[]),
      ["筛选",()=>setFilters(key)],[groupBy.includes(key)?"取消分组":"按此字段分组",()=>{updateChoices(groupBy,key,!groupBy.includes(key));pageNo=1;redraw();}],
      ["设置列宽",()=>dialog("设置列宽",label(columnOptions()[key],`<input type="number" min="80" max="600" value="${widths.get(key)||columns().find(c=>c[0]===key)[2]}">`),d=>{
        const w=$("input",d).valueAsNumber;
        if(!Number.isInteger(w)||w<80||w>600)throw new Error("请输入 80 至 600 之间的整数。");
        widths.set(key,w);fitColumns=false;redraw();
      })],
      ["隐藏字段",()=>{
        if(columns().filter(([k])=>!hiddenCols.has(k)).length<2)return toast("请至少显示一个字段");
        hiddenCols.add(key);redraw();
      }]]);
  }
  function bulkEdit(picked=selectedRecords(),range="选中数据"){
    if(!picked.length)return toast("该范围没有报价。");
    const drafts=picked.filter(r=>r.editable),scope=`${range}共 ${picked.length} 份，可修改 ${drafts.length} 份。`;
    const note=btn("batchHistory","查看修改记录","","link");
    const bindHistory=d=>{$("[data-cmd=batchHistory]",d).onclick=()=>eventList(null,false,"batch");};
    if(drafts.length!==picked.length){
      const d=dialog("批量修改",hint(scope+" 只允许修改本人可编辑的草稿。")+
        simpleTable(["报价编号","项目名称","核对结果"],picked.map(r=>[r.code,r.subject,r.editable?"可修改":r.locked||"无权修改此报价"])),
        drafts.length?()=>bulkEdit(drafts,range+"中可修改的草稿"):null,{ok:"仅修改可用草稿",note,cls:"record-view"});
      bindHistory(d);return;
    }
    if(drafts.length>50000)return toast("每次最多修改 5 万份草稿，请筛选或分批选择。");
    const fields={subject:"项目名称",projectType:"项目类型",due:"最迟报价日期",costing:"成本核算人员指定",reviewer:"报价批准人员指定",requirement:"报价要求",progress:"项目进度（%）"};
    let choices;
    const d=dialog("批量修改",hint(scope)+hint("一次最多修改 5 万条数据。只修改已选的字段，空白日期或报价要求将被清除。")+
      '<h3>请选择需要修改的字段</h3><div class="batch-fields"></div>'+btn("batchAdd","添加修改字段","plus","link"),async()=>{
      const values={};
      for(const row of all(".batch-field",d)){
        const k=$("[name=batchKey]",row).value;
        if(!k)throw new Error("请选择需要修改的字段。");
        if(Object.hasOwn(values,k))throw new Error("同一字段不能多次设置。");
        const v=$("[data-batch-value]",row).value.trim();
        if(!v&&["subject","costing","reviewer"].includes(k))throw new Error("请填写"+fields[k]+"。");
        values[k]=v;
      }
      if(!keys(values).length)throw new Error("请选择需要修改的字段。");
      const result=await commit("/manage?batch=1",{action:"edit",batch:true,items:compactItems(drafts),values});
      refreshSaved(`已修改 ${result.saved} 份报价`);
    },{cls:"record-view",ok:"确定",note});
    bindHistory(d);
    const rows=$(".batch-fields",d),plus=$("[data-cmd=batchAdd]",d),ok=$("[data-cmd=accept]",d);
    plus.disabled=ok.disabled=true;
    function add(){
      const row=document.createElement("div");row.className="batch-field";
      row.innerHTML=`<div class="row contains"><select name="batchKey" aria-label="选择修改字段">${opt({"":"请选择字段",...fields},"")}</select><span>修改为</span>${ib("removeBatch","移除修改字段","x")}</div><div class="batch-value"></div>`;
      rows.append(row);
      const select=$("select",row);
      select.onchange=()=>{
        const key=select.value;
        const control=key==="subject"?txt("",'maxlength="200"'):key==="due"?'<input type="date">':
          key==="progress"?'<input type="number" min="0" max="100" step="1">':key==="requirement"?'<textarea rows="3" maxlength="2000"></textarea>':
          key==="projectType"?`<select>${opt({"":"清空",...Object.fromEntries(choices.types.map(t=>[t,t]))},"")}</select>`:
          key?`<select>${opt({"":"请选择",...choices.assignments[key]},"")}</select>`:"";
        $(".batch-value",row).innerHTML=control?label("固定值",control.replace(">",` data-batch-value name="${key}" aria-label="${e(fields[key])}">`)):"";
      };
      $("[data-cmd=removeBatch]",row).onclick=()=>{row.remove();plus.disabled=false;d.modified=true;};
      plus.disabled=rows.children.length>=keys(fields).length;
    }
    readApi("/manage?options=1").then(options=>{
      if(!d.isConnected)return;
      choices=options;ok.disabled=false;add();plus.onclick=()=>{add();d.modified=true;};
    }).catch(err=>{if(d.isConnected)rows.textContent=err.message;});
  }
  function dataCmd(cmd,arg,b){
    if(cmd==="syncHistory")return checkSync(true);
    if(cmd==="syncInfo"){
      syncPanel=dialog("同步详情",'<section class="sync-body">'+syncDetails()+'</section>');
      return;
    }
    if(cmd==="add")editRecord();
    if(cmd==="import")importRows();
    if(cmd==="export")return checkedRows.size?exportRows():pickRange(b,exportRows);
    if(cmd==="log")return menu(b,[["全部操作记录",()=>eventList()],["导入记录",()=>importJobs()],...Object.entries(historyTypes).map(([k,v])=>[v,()=>eventList(null,false,k)])]);
    if(cmd==="expand")app.classList.toggle("focus-grid");
    if(cmd==="refresh"){checkedRows.clear();fetchGrid();}
    if(cmd==="state"){
      if((arg==="history")!==(rowState==="history")){
        ++generation;loaded=loading=false;records=[];
        const url=new URL(location.href);
        if(arg==="history")url.searchParams.set("source","history");else url.searchParams.delete("source");
        history.replaceState(history.state,"",url);
      }
      rowState=arg;filters=[];filterMode="all";query="";groupBy=groupBy.filter(k=>Object.hasOwn(columnOptions(),k));sortRules=sortRules.filter(r=>Object.hasOwn(sortColumns(),r.key));pageNo=1;checkedRows.clear();redraw();}
    if(cmd==="purge"&&rowState==="trash")return pickRange(b,purgeRows);
    if(cmd==="change")return checkedRows.size?changeRows(arg):pickRange(b,rows=>changeRows(arg,rows));
    if(cmd==="metric")return metricMenu(arg,b);
    if(cmd==="header")columnMenu(arg,b);
    if(cmd==="workflow")return workflowMenu(b);
    if(cmd==="batch")menu(b,[["批量修改",()=>checkedRows.size?bulkEdit():pickRange(b,bulkEdit)],["批量打印",()=>printRows(selectedRecords())],["导出附件",()=>checkedRows.size?exportFiles():pickRange(b,exportFiles)],["导入附件",()=>pickRange(b,attachmentWizard)],["打印二维码",()=>pickRange(b,printCodes,true)],["批量归档",()=>changeRows("archived")],["批量删除",()=>changeRows("trash")],["导出选中数据",()=>checkedRows.size?exportRows():toast("请先选择报价记录")]]);
    if(cmd==="prev"||cmd==="next"){pageNo+=cmd==="prev"?-1:1;paintGrid();$(".grid-wrap").scrollTop=0;}
    if(cmd==="density")menu(b,[["低",32],["中",40],["高",72],["自动",0]].map(([label,h])=>[label,()=>{dense=h;paintGrid();}]));
    if(cmd==="fit"){fitColumns=!fitColumns;redraw();}
    if(cmd==="columns"){
      const d=dialog("显示字段",findInput("搜索字段")+box("全选",false,"data-select-visible")+`<div class="col-list">${Object.entries(columnOptions()).map(([k,n])=>box(n,!hiddenCols.has(k),`value="${e(k)}"`)).join("")}</div>`,d=>{
        if(!$(".col-list input:checked",d))throw new Error("请至少显示一个字段");
        hiddenCols.clear();all(".col-list input:not(:checked)",d).forEach(n=>hiddenCols.add(n.value));redraw();
      });
      const selectAll=$("[data-select-visible]",d),visible=()=>all(".col-list label:not([hidden]) input",d);
      function count(){
        const inputs=visible(),checked=inputs.filter(n=>n.checked).length;
        selectAll.disabled=!inputs.length;selectAll.checked=!!inputs.length&&checked===inputs.length;
        selectAll.indeterminate=checked>0&&checked<inputs.length;
      }
      selectAll.onchange=()=>{for(const n of visible())n.checked=selectAll.checked;count();};
      $(".col-list",d).onchange=count;
      $("input[type=search]",d).oninput=ev=>{all(".col-list label",d).forEach(l=>l.hidden=!ui.searchMatch(l.textContent,ev.target.value));count();};
      count();
    }
    if(cmd==="filter")setFilters();
    if(cmd==="sort")sortDialog();
    if(cmd==="group")groupDialog();
  }

  function header(){
    return `<div class="bar">${ib("back","返回业务权限","back")}<h1 class="qtitle">${e(model.title||"报价管理")}</h1>
      <nav aria-label="报价管理">${Object.entries(panels).map(([k,v])=>btn("page:"+k,v,"",page===k?"on":"","aria-pressed="+(page===k))).join("")}</nav>
      <div class="grow"></div><div class="bar-end">${ib("alerts","消息","bell")}${ib("help","帮助","help")}${btn("account","管","","avatar",'aria-label="管理员"')}</div></div>`;
  }
  function redraw(){
    closeMenu();
    const scrolls=[".canvas",".parts",".flow-canvas",".publication-body",".prop-body",".matrix",".grid-wrap"];
    const old=scrolls.map(s=>[$(s)?.scrollTop||0,$(s)?.scrollLeft||0]);
    const keepInspector=page==="flow"&&diagram&&!!$(".right-open .gf-work");
    const display=page==="design"?design():page==="flow"?flowPage():page==="publish"?publication():dataPage();
    const box=document.createElement("div");
    box.innerHTML=header()+`<div class="card ${page}">${display}</div>`;
    $(".bar")?.remove();$(".card")?.remove();app.prepend(...box.children);
    scrolls.forEach((s,i)=>$(s)?.scrollTo(old[i][1],old[i][0]));
    if(keepInspector)$(".card").classList.add("right-open");
    if(page==="data")initGrid();
    if(page==="flow"){
      initFlow();
      const area=$(".flow-canvas");
      if(!diagram&&mode==="chart"&&area.clientWidth<720&&!old[2][1])area.scrollLeft=(area.scrollWidth-area.clientWidth)/2;
    }
  }
  function route(k){
    if(k===page)return;
    $(".toast")?.remove();clearTimeout(toastTimer);
    page=k;
    if(k==="flow"){activeRules=null;if(!editing){diagram=graphConfig=graphLoad=null;}}
    const u=new URL(location.href);
    u.searchParams.set("panel",page);
    u.searchParams.delete("editFlow");
    history.replaceState(history.state,"",u);
    redraw();
  }
  function handle(ev){
    const b=ev.target.closest("[data-cmd]");
    if(!b){
      if(page==="design"&&ev.target.closest(".paper")){
        const f=ev.target.closest("[data-field]");
        if(f)return selectField(f.dataset.field,ev);
        selected=[];updateCanvas();
      }
      return;
    }
    const [cmd,key]=b.dataset.cmd.split(":");
    if(cmd.startsWith("gf")||["version","newVersion"].includes(cmd)||cmd==="save"&&page==="flow")return graphCommand(cmd,key,b);
    if(cmd==="edge")return openEdge(key);
    if(cmd==="ruleCenter")return ruleCenter(+key,b.closest(".routing-status")?"":({0:"create",1:"cost",2:"submit",3:"approve",4:"approve",5:"dispatch",7:"second",8:"create"})[node()?.id]);
    if(cmd==="quick")return editCell(b.closest("td"));
    if(cmd==="quickSave")return flushQuick();
    if(cmd==="quickDiscard"&&!busy)return discardQuick();
    if(quick&&!b.closest("dialog"))return toast("请先完成快捷编辑。");
    if(cmd==="menu"){
      const run=menuActions[key];closeMenu();return run?.();
    }
    if(cmd==="side"){
      const card=$(".card");
      card.classList.remove(key==="left"?"right-open":"left-open");
      card.classList.toggle(key+"-open");return;
    }
    if(cmd==="back"){
      if(hasChanges()||localSave)return dialog("返回权限管理",hint("离开后将清除本页试填内容和未保存的流程图修改。已保存的权限组与报价不受影响。"),()=>ui.navigate("access"),{ok:"确认返回"});
      return ui.navigate("access");
    }
    if(cmd==="page"){
      if(key==="extra")return menu(b,[["打印模板",()=>toolLibrary("print")],["条件分支与抄送",()=>ruleCenter()],["跨表自动化",()=>ruleCenter(2)],["跨表数据",()=>outputs("",true)],["运行记录",()=>outputs()],["自定义按钮",()=>toolLibrary("button")],["权限组管理",()=>tools.showTools("groups")],["权限核验",()=>tools.showTools("verify")],["变更记录",()=>tools.showTools("log")]]);
      return route(key);
    }
    if(cmd==="demo")return toast("此控件仅供预览");
    if(cmd==="account")return menu(b,[["组织管理",()=>ui.navigate("access")],["员工账号",()=>ui.navigate("accounts")]]);
    if(cmd==="alerts")return dialog("消息",groups().filter(g=>g.draft).map(g=>hint(g.draft.name+" 有待发布的草稿")).join("")||hint("暂无待发布的修订"));
    if(cmd==="help")return info("报价管理","流程设定可添加新版本并保存草稿，启用后用于新送审的报价。表单设计保存在本页会话中。分支与抄送、跨表自动化规则保存并生效后用于实际报价。表单发布沿用组织管理的权限组，保存草稿后需核对成员并确认发布。数据管理保存后会同步到销售报价台账。");
    if(cmd==="share")return accessLink();
    if(cmd==="undo"||cmd==="redo")return undo(cmd==="redo");
    if(cmd==="save"){
      savedForm=copy(model);
      localSave=true;
      return toast("已保存到本页会话，未更改正式配置");
    }
    if(cmd==="revert"){
      snapshot();
      if(page==="design"){model=copy(savedForm);selected=[];section=0;}
      else{flow=copy(savedFlow);nodeIndex=0;}
      return redraw();
    }
    if(b.closest("dialog"))return;
    if(page==="design")return cmd==="preview"?previewForm():designCmd(cmd,key,b);
    if(page==="flow")return flowCmd(cmd,key,b);
    if(page==="publish")return publishCmd(cmd,key,b);
    if(page==="data")return dataCmd(cmd,key,b);
  }
  window.addEventListener("beforeunload",ev=>{if(quick||changedGraph()){ev.preventDefault();ev.returnValue="";}},{signal:ctl.signal});
  app.addEventListener("pointerdown",ev=>{if(!ev.target.closest(".pop"))closeMenu();});
  app.addEventListener("click",handle);
  app.addEventListener("change",ev=>{
    if(ev.target.closest("dialog"))return;
    if(page==="design")changeDesign(ev.target);
    if(page==="flow"&&!diagram)flowChange(ev.target);
  });
  document.addEventListener("keydown",ev=>{
    if(!el.isConnected||!app.isConnected||$("dialog[open]")||![document.body,el].includes(document.activeElement))return;
    const target=root.activeElement;
    if(page==="flow"&&ev.key==="Escape"&&linkFrom)return graphCommand("gfCancel");
    if(page==="flow"&&diagram&&ev.key==="Escape"&&!$(".pop"))$(".card").classList.remove("right-open");
    if(page==="flow"&&(ev.ctrlKey||ev.metaKey)){
      const key=ev.key.toLowerCase();
      if(key==="s"){ev.preventDefault();target?.blur();if(editing)graphCommand("save");return;}
      if(diagram&&["z","y"].includes(key)&&!target?.matches("input,textarea")){ev.preventDefault();return graphUndo(ev.shiftKey||key==="y");}
    }
    if(target?.matches("input,select,textarea")){
      if((ev.metaKey||ev.ctrlKey)&&ev.key.toLowerCase()==="s"&&["design","flow"].includes(page)){
        ev.preventDefault();target.blur();$('[data-cmd="save"]').click();
      }
      return;
    }
    if(ev.key==="Escape")closeMenu();
    if(!["design","flow"].includes(page))return;
    if((ev.metaKey||ev.ctrlKey)&&["s","y","z"].includes(ev.key.toLowerCase())){
      ev.preventDefault();
      if(ev.key.toLowerCase()==="s")return $('[data-cmd="save"]').click();
      return undo(ev.shiftKey||ev.key==="y");
    }
    if(page==="design"&&target?.matches(".field")){
      if(ev.key==="Delete")designCmd("delete");
      if(ev.key==="Enter"||ev.key===" "){ev.preventDefault();selectField(target.dataset.field,ev);}
    }
  },{signal:ctl.signal});
  app.addEventListener("dragstart",ev=>{
    const section=ev.target.closest(".pgroup");
    if(section&&ev.target.closest("[draggable=true]")){
      dragging={group:+section.dataset.groupPos};ev.dataTransfer.setData("text/plain",section.dataset.groupPos);return;
    }
    const n=ev.target.closest(".tool,.paper .field,.tabedit");if(!n)return;
    if(n.matches(".tabedit")){
      dragging={tab:+n.dataset.tabPos};ev.dataTransfer.setData("text/plain",n.dataset.tabPos);return;
    }
    dragging={type:n.dataset.cmd?.split(":")[1],move:n.dataset.field};
    ev.dataTransfer.setData("text/plain",dragging.type||dragging.move);
  });
  app.addEventListener("dragover",ev=>{
    if(!dragging)return;
    if(dragging.group!=null){if(ev.target.closest(".pgroup"))ev.preventDefault();return;}
    if(dragging.tab!=null){
      if(ev.target.closest(".tabedit"))ev.preventDefault();
      return;
    }
    if(!ev.target.closest(".canvas"))return;
    ev.preventDefault();$(".drop")?.classList.remove("drop");ev.target.closest(".field")?.classList.add("drop");
  });
  app.addEventListener("drop",ev=>{
    if(!dragging)return;
    if(dragging.group!=null){
      const dest=ev.target.closest(".pgroup");
      if(dest){ev.preventDefault();if(+dest.dataset.groupPos!==dragging.group)reorderGroups(dragging.group,+dest.dataset.groupPos);}
      dragging=null;return;
    }
    if(dragging.tab!=null){
      const line=ev.target.closest(".tabedit");
      if(!line)return;
      ev.preventDefault();
      const index=+line.dataset.tabPos,current=active();
      if(index!==dragging.tab){
        snapshot();
        const [moved]=sections().splice(dragging.tab,1);
        sections().splice(index,0,moved);section=sections().indexOf(current);updateCanvas();
      }
      dragging=null;
      return;
    }
    if(!ev.target.closest(".canvas"))return;
    ev.preventDefault();insert(dragging.type,ev.target.closest(".field")?.dataset.field,dragging.move);dragging=null;
  });
  app.addEventListener("dragend",()=>{dragging=null;$(".drop")?.classList.remove("drop");});
  const hasChanges=()=>changedGraph()||JSON.stringify(model)!==JSON.stringify(savedForm)||JSON.stringify(flow)!==JSON.stringify(savedFlow);
  return {
    render(){
      if(!el.isConnected)host.replaceChildren(el);
      if(!paused)redraw();
    },
    get dirty(){return !!quick||!!$("dialog[open]")||hasChanges();},
    get holdPreview(){return localSave||!!quick;},
    get busy(){return busy;},
    pause(){paused=true;held=all("dialog[open]");held.forEach(d=>d.close());},
    restore(){paused=false;held.forEach(d=>d.showModal());held=[];},
    destroy(){disposed=true;clearTimeout(syncTimer);clearTimeout(quick?.timer);clearTimeout(detailTimer);ctl.abort();clearTimeout(toastTimer);el.remove();}
  };
}

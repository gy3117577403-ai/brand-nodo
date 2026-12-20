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
  function renderTools(){
    const data=context().data, options=values(info().modules);
    const groups=values(info().groups).filter(g=>g.module===moduleKey);
    host.innerHTML=`<div class="sd-wrap">${header(action("返回报价管理","bg-return")+primary("新建权限组","bg-new"))}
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
  // Keep the original audit, template, version and publication tools available.
  let studio,toolsOpen=false;
  function showTools(which){
    toolsOpen=true;
    tab=which;
    renderTools();
  }
  function render(){
    if(toolsOpen)return renderTools();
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
  root.innerHTML='<link rel="stylesheet" href="/staff-business.css"><div class="qapp" tabindex="-1" style="display:none"></div>';
  const $=(s,n=root)=>n.querySelector(s), all=(s,n=root)=>[...n.querySelectorAll(s)];
  const app=$(".qapp"), copy=structuredClone;
  // Mount after the editor styles load so native controls don't flash on first paint.
  $("link").onload=()=>{
    app.style.display="";
    const area=$(".flow-canvas");
    if(area&&area.clientWidth<720)area.scrollLeft=(area.scrollWidth-area.clientWidth)/2;
  };
  $("link").onerror=()=>{
    if(el.isConnected){tools.showTools("groups");ui.fail("设计界面样式读取失败，请刷新重试。");}
  };
  const live=()=>context().data.business, def=()=>live().modules.quotes;
  const groups=()=>values(live().groups).filter(g=>g.module==="quotes");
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
    pop.innerHTML=entries.map(([name],i)=>btn("menu:"+i,name)).join("");
    (anchor.closest("dialog")||app).append(pop);
    const a=anchor.getBoundingClientRect(),b=pop.getBoundingClientRect();
    pop.style.left=Math.max(6,Math.min(innerWidth-b.width-6,a.right-b.width))+"px";
    pop.style.top=Math.max(6,Math.min(innerHeight-b.height-6,a.bottom+4))+"px";
    pop.addEventListener("keydown",ev=>{
      if(ev.key==="Escape"){ev.preventDefault();closeMenu();anchor.focus();}
      if(["ArrowUp","ArrowDown"].includes(ev.key)){
        ev.preventDefault();
        const buttons=all("button",pop);
        buttons[(buttons.indexOf(ev.target)+(ev.key==="ArrowUp"?-1:1)+buttons.length)%buttons.length].focus();
      }
    });
    $("button",pop)?.focus({preventScroll:true});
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
      if(busy)return;
      d.close();d.remove();
      opts.cancel?.();
    }
    function cancel(){
      if(busy)return;
      if(!d.modified)return leave();
      dialog("放弃修改",hint("有尚未保存的修改，确认放弃吗？"),leave,{ok:"放弃修改"});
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
  function accessLink(){
    const link=new URL("/project-workbench.html",location.origin);
    link.searchParams.set("role","sales");
    dialog("表单访问链接",hint("成员登录后按已发布权限访问销售报价。")+
      txt(link.href,'readonly aria-label="表单访问链接"'),async d=>{
        $("input",d).select();
        await navigator.clipboard.writeText(link.href);
        toast("已复制访问链接");
      },{ok:"复制链接"});
  }

const icons={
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
      field("requirement","报价要求","多行文本"),field("due","最迟报价时间","日期时间"),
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

function flowPage(){
    return `<div class="toolbar flow-tools"><div class="mini-tools">${ib("side:right","节点属性栏","columns")}</div>
      ${ib("undo","撤销","undo")}${ib("redo","重做","undo","flip")}<i></i>${ib("orient:0","纵向排列","align")}${ib("orient:1","横向排列","align","rotate")}<i></i>${ib("shortcuts","快捷键","keyboard")}
      <span class="grow"></span>${btn("version",`流程版本（V${flow.version}）`,"",flow.draft?"version draft":"version")}${ib("notes","流程批注","comment")}${ib("download","导出节点清单","upload")}
      ${btn("preview","预览","","outline")}${btn("test","测试","","outline")}${btn("save","保存","","solid")}</div>
      <div class="split workflow"><div class="workarea"><div class="flow-canvas">${chart()}</div>
        <div class="view-tools">${ib("list","节点列表","lines",mode==="list"?"on":"")}${ib("chart","流程图","org",mode==="chart"?"on":"")}</div>
        ${tip&&!flow.draft?`<div class="warning">${glyph("warn")}<div>当前为已启用版本，如需增删节点和连线，请 ${btn("newVersion","添加新版本","","link")}<br>或在「流程版本」中切换至设计中版本</div>${ib("hideTip","关闭提示","x")}</div>`:""}
        <div class="zoom"><div>${ib("zoom:-1","缩小","minus")}${btn("zoom:0",Math.round(zoom*100)+"%")}${ib("zoom:1","放大","plus")}</div>${ib("center","定位画布","target","border")}</div></div>
        <aside class="inspector">${inspector()}</aside></div>`;
  }
  function chart(preview=false){
    const nodes=flow.nodes;
    if(mode==="list"&&!preview)return `<div class="node-list">${allNodes().map((n,i)=>btn("node:"+i,n.name,"",i===nodeIndex?"on":"")).join("")}</div>`;
    const h=horizontal,w=h?nodes.length*198+50:720,height=h?420:64*nodes.length+48;
    const pos=nodes.map((_,i)=>h?[24+i*198,90]:[302,20+i*64]);
    const audit=nodes.findIndex(n=>n.id===3),cc=Math.max(0,audit);
    pos.push(h?[pos[cc][0],220]:[531,pos[cc][1]]);
    pos.push(h?[pos[cc][0]+185,290]:[531,pos[cc][1]+64]);
    function line(d,kind="gray"){
      return `<path d="${d}" fill="none" stroke="var(--${kind})" stroke-width="1.5" marker-end="url(#${preview?"p":""}${kind})"/>`;
    }
    let lines=nodes.slice(0,-1).map((n,i)=>{
      const [x,y]=pos[i];return line(h?`M${x+160} ${y+20}h36`:`M${x+80} ${y+40}v22`,[3,4].includes(n.id)?"purple":nodeIndex===i?"blue":"gray");
    }).join("");
    if(audit>=0){
      const [x,y]=pos[cc];
      lines+=line(h?`M${x+80} ${y+40}v88`:`M${x+160} ${y+20}h67`,"purple");
      for(const [from,to,offset] of [[3,1,20],[4,2,34]]){
        const a=nodes.findIndex(n=>n.id===from),b=nodes.findIndex(n=>n.id===to);
        if(a<0||b<0)continue;
        const [x1,y1]=pos[a],[x2,y2]=pos[b];
        lines+=line(h?`M${x1+80} ${y1}v-${offset}H${x2+80}v${offset-2}`:
          `M${x1+160} ${y1+26}h${offset-8}q8 0 8 -8V${y2+28}q0 -8 -8 -8H${x2+162}`,"purple");
      }
      if(pos[cc+1])lines+=line(h?`M${x+278} ${y+40}v158`:`M${x+160} ${y+84}h67`,"purple");
    }
    const scale=preview?1:zoom;
    return `<div class="chartbox" style="width:${w*scale}px;height:${height*scale}px"><div class="chart" style="width:${w}px;height:${height}px;transform:scale(${scale})">
      <svg width="${w}" height="${height}" aria-hidden="true"><defs>${["gray","blue","purple"].map(c=>`<marker id="${preview?"p":""}${c}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10Z" fill="var(--${c})"/></marker>`).join("")}</defs>${lines}</svg>
      ${allNodes().map((n,i)=>{
        const type=typeOf(n), [x,y]=pos[i];
        return `<button class="node ${type} ${i===nodeIndex?"active":""}" data-cmd="node:${i}" style="left:${x}px;top:${y}px" title="${e(n.name)}" aria-pressed="${i===nodeIndex}">
          <i>${glyph({start:"play",end:"stop",task:"clock",cc:"send"}[type])}</i><span>${e(n.name)}</span>${i===nodeIndex&&type==="task"?glyph("edit"):""}</button>`;
      }).join("")}</div></div>`;
  }
  function inspector(){
    const n=node(),tabs=seg(["节点属性","流程属性"],flowTab,"flowTab","side-tabs");
    if(flowTab)return tabs+`<div class="prop-body">${label("流程名称",txt(flow.name,'data-flow="name" maxlength="30"'))}
      <div class="row">流程版本 ${btn("version",`V${flow.version} · ${flow.draft?"设计中":"已启用"}`,"","link")}</div>
      ${box("允许发起人撤回",flow.withdraw,'data-flow="withdraw"')}${box("结束时通知发起人",flow.notify,'data-flow="notify"')}
      ${btn("newVersion","添加新版本","plus","outline")}${btn("revert","恢复已保存版本","undo","border")}${hint("此页只模拟流程配置，不会改变实际审批。")}</div>`;
    const type=typeOf(n);
    const pickOwner=(k,title)=>`<div class="owner-box">${n[k]?btn("owner:"+k,n[k],"user","tag"):btn("owner:"+k,title,"plus","link")}</div>`;
    return tabs+`<div class="prop-body">
      <label class="prop"><span><b class="req">*</b>节点名称<small class="muted">节点ID：${n.id}</small></span>${txt(n.name,'data-node="name" maxlength="16"')}</label>
      ${type==="task"?`<div class="prop"><span><b class="req">*</b>节点负责人</span><select aria-label="审批方式" data-node="mode">${listOptions(["常规审批","会签","或签"],n.mode)}</select>${pickOwner("owner","选择负责人")}</div>
        <div>${box("启用抄送",n.enabled,'data-node="enabled"')}${n.enabled?pickOwner("cc","选择抄送人"):""}</div>
        <div class="row">AI 流程助手 <small>Beta</small><span class="grow"></span>${switcher("assistant",n.assistant,"AI 流程助手")}</div>`:""}
      ${type==="cc"?`<div>抄送成员${pickOwner("owner","选择抄送人")}</div>`:""}
      ${seg(["字段权限","节点操作","流转规则"],nodeTab,"nodeTab")}
      ${nodeTab===0?matrix({view:"可见",edit:"可编辑",brief:"简报"},flowRows()):nodeTab===1?
        `<div class="node-options">${(type==="start"?["提交","暂存","撤回"]:["同意","退回","转交","加签","结束流程"]).map(x=>box(x,n.operations.includes(x),`data-operation="${x}"`)).join("")}</div>`:
        `<div>${label("流转方式",`<select data-node="rule">${listOptions(["满足条件时流转","依次流转","手动选择分支"],n.rule)}</select>`)}
        ${hint("下一节点　"+(flow.nodes[nodeIndex+1]?.name||"流程结束"))}${[3,4].includes(n.id)?hint("退回至　"+flow.nodes.find(f=>f.id===n.id-2)?.name):""}</div>`}
      ${flow.draft&&type!=="cc"?`<div class="row">${type==="end"?"":btn("addNode","添加节点","plus","link")}${n.id>=9?btn("removeNode","删除节点","trash","red"):""}</div>`:""}</div>`;
  }
  function initFlow(){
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
    const d=dialog("流程测试","",null,{cls:"simulation"});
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
    if(cmd==="version")return menu(b,[
      ["V3　已启用",()=>{snapshot();if(flow.draft)savedFlow=copy(flow);flow=copy(original);nodeIndex=0;redraw();}],
      [savedFlow.draft?"V"+savedFlow.version+"　设计中":"添加新版本",()=>{
        if(!savedFlow.draft)return flowCmd("newVersion");snapshot();flow=copy(savedFlow);nodeIndex=0;redraw();
      }]
    ]);
    if(cmd==="newVersion")return dialog("添加新版本",hint("复制当前节点和连线到设计中版本，仅在本页试用。"),()=>{
      snapshot();flow.version=Math.max(flow.version,savedFlow.version)+1;flow.draft=true;redraw();
    });
    if(cmd==="notes")return dialog("流程批注",flow.notes.map(hint).join("")+'<textarea aria-label="批注" placeholder="输入批注"></textarea>',d=>{
      const text=$("textarea",d).value.trim();if(text){snapshot();flow.notes.push(text);toast("已添加到本页批注");}
    });
    if(cmd==="download")return download("报价流程.html",`<!doctype html><meta charset="utf-8"><title>报价流程</title><ol>${flow.nodes.map(n=>`<li>${e(n.name)}　${e(n.owner)}</li>`).join("")}</ol><p>${flow.copies.map(n=>e(n.name)).join("　")}</p>`,"text/html");
    if(cmd==="shortcuts")return info("快捷键","Ctrl + Z　撤销\nCtrl + Y　重做\nCtrl + S　保存预览\nEsc　关闭弹窗");
    if(cmd==="owner")return menu(b,[...fields().filter(f=>f.type.includes("成员")).map(f=>f.name),...context().roles.map(x=>x.name),"清空"].map(v=>[v,()=>{
      snapshot();node()[arg]=v==="清空"?"":v;redraw();
    }]));
    if(cmd==="assistant"){snapshot();node().assistant=!node().assistant;toast("仅预览开关状态，未接入外部服务");}
    if(cmd==="node"){nodeIndex=i;flowTab=nodeTab=0;}
    if(cmd==="flowTab")flowTab=i;
    if(cmd==="nodeTab")nodeTab=i;
    if(cmd==="zoom")zoom=i?Math.min(1.8,Math.max(.5,zoom+i*.1)):1;
    if(cmd==="center"){zoom=1;$(".flow-canvas").scrollTo(0,0);}
    if(cmd==="orient"){horizontal=!!i;mode="chart";}
    if(cmd==="chart"||cmd==="list")mode=cmd;
    if(cmd==="hideTip")tip=false;
    if(cmd==="addNode"){snapshot();flow.nodes.splice(++nodeIndex,0,makeNode("审批节点",9+(++counter)));nodeTab=0;}
    if(cmd==="removeNode"){snapshot();flow.nodes.splice(nodeIndex--,1);}
    redraw();
    if(cmd==="node"){
      $(".inspector .prop-body").scrollTop=0;
      if(innerWidth<=980)$(".card").classList.add("right-open");
    }
    if(cmd==="center"||cmd==="orient")$(".node.active")?.scrollIntoView({block:"center",inline:"center"});
  }

let pubTab=0,hiddenGroups=new Set();
  const pubSections=["对成员发布","公开发布","视图"];
  const pubNotes=["设置成员权限，成员登录后根据权限访问","设置无需登录的表单访问方式","管理成员查看数据时的显示方式"];
  const targetKinds={units:"组织架构",roles:"角色",people:"成员",jobs:"岗位",teams:"办理组"};
  function chips(s,choices,removable=false){
    return keys(targetKinds).flatMap(t=>(s.targets[t]||[]).map(key=>{
      const match=choices[t].find(v=>v.key===key);
      const name=(t==="people"?ui.person(key)?.name:match?.name)||"已停用";
      return `<span class="chip" title="${e(match?.name||name)}"><i class="${t}">${glyph(t==="people"?"user":t==="units"?"org":"users")}</i>${e(name)}
        ${removable?ib("unpick","移除"+name,"x","").replace("<button",`<button data-kind="${t}" data-key="${e(key)}"`):""}</span>`;
    })).join("");
  }
  function publication(){
    const choices=tools.targets();
    const groupList=groups().map((g,i)=>{
      if(hiddenGroups.has(g.key))return "";
      const s=spec(g),pending=Object.keys(g.pending).length;
      const status=g.draft?g.published?"有修订":"草稿":!g.enabled?"已停用":s.until&&s.until<context().data.today?"已过期":"";
      return `<section class="pgroup"><div class="group-head"><div><strong>${e(s.name)}</strong>${status?`<small>${status}</small>`:""}
        ${pending?`<small>${pending} 人待核实</small>`:""}</div>
        <div class="group-buttons">${btn("editGroup:"+i,"编辑","","link")}${btn("copyGroup:"+i,"复制","","link")}
        ${btn("settings:"+i,"其他设置","down","link tail")}${btn("delGroup:"+i,"删除","","red")}
        ${switcher("enable:"+i,g.enabled,(g.enabled?"停用":"发布")+s.name)}</div></div>
        <p>${e(s.description||tools.scopeText(s)+"，"+s.actions.map(a=>def().actions[a]?.name).filter(Boolean).join("、"))}</p>
        <button class="audience" data-cmd="members:${i}" title="当前生效 ${g.effective.length} 人，点击编辑发布对象" aria-label="设置${e(s.name)}成员">${chips(s,choices)||"点击添加成员"}</button></section>`;
    }).join("");
    return `<div class="publication"><aside>${pubSections.map((v,i)=>(i===2?"<hr>":"")+btn("pub:"+i,v,["users","send","table"][i],i===pubTab?"on":"")).join("")}</aside>
      <div class="pub-right"><header><strong>${pubSections[pubTab]}</strong><small>${pubNotes[pubTab]}　${btn("doc","帮助文档","","link")}</small>
      <span class="grow"></span>${btn("share","表单访问链接","share","link")}</header>
      <div class="publication-body">${pubTab===0?`<div class="row add-member">${btn("members","添加成员","plus","solid")}${btn("disableAll","停用全部","","red")}</div>
        ${groupList||hint("暂无权限组")}<div class="row bottom-row">${btn("newGroup","新建权限组","plus","link")}
        ${hiddenGroups.size?btn("showGroups","恢复本页移除项","undo","link"):""}
        ${btn("multi","多个权限组生效规则","down","link tail")}</div>`:
        pubTab===1?`<div class="row"><strong>公开发布</strong>${switcher("public",false,"公开发布")}</div>${hint("报价含客户及价格信息。当前只支持登录后按成员权限访问。")}`:
          `<div class="row"><strong>表格视图</strong>${btn("gridView","查看数据","next","link")}</div>${hint("跟随当前数据管理的显示字段、筛选与排序。")}`}</div></div></div>`;
  }
  function freshSpec(){
    return {name:"",description:"",until:"",actions:["view"],view:[...def().defaults||[]],edit:[],export:[],
      targets:Object.fromEntries(keys(targetKinds).map(t=>[t,[]])),children:false,scope:"",ref:"",mode:"all",conditions:[]};
  }
  async function saveGroup(id,s){
    if(!s.name.trim())throw new Error("请填写权限组名称。");
    const previous=context().data;
    busy=true;
    try{
      const payload=await ui.submit({revision:previous.revision,action:"businessGroup",data:{module:"quotes",id,mode:"save",spec:s},reason:""});
      if(!payload||disposed||context().data!==previous)return false;
      ui.apply(payload);
      setTimeout(()=>{if(!disposed)toast("已保存草稿，核对名单后再发布");},0);
    }finally{busy=false;}
  }
  function updateChoices(array,key,on){
    const idx=array.indexOf(key);
    if(idx<0&&on)array.push(key);
    if(idx>=0&&!on)array.splice(idx,1);
  }
  function editGroup(g,duplicate=false){
    const s=g?copy(spec(g)):freshSpec(),id=duplicate?"":g?.key||"",module=def();
    if(duplicate)s.name=(s.name.slice(0,47)+"_拷贝");
    const pages=["名称信息","操作权限","字段权限","数据权限"];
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
  }
function memberPicker(g){
    const gs=groups(),choices=tools.targets(),{units,people}=context();
    if(!g&&!gs.length)return editGroup();
    const target=g||gs[0],s=copy(spec(target));
    const base=JSON.stringify(s.targets),expanded=new Set(units.filter(u=>u.parent==null).map(u=>u.key));
    let tab="units";
    const d=dialog("部门成员列表",`<div class="pick-selected"></div>${findInput("搜索 (多个关键词用空格隔开)")}
      <div class="pick-tabs">${keys(targetKinds).map(t=>btn("pickTab:"+t,targetKinds[t],"",tab===t?"on":"")).join("")}
      <div class="grow"></div>${box("含下级部门",s.children,"data-children")}</div><div class="pick-list"></div>`,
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
      all("[data-pick]",d).forEach(n=>n.checked=s.targets[n.dataset.pick].includes(n.value));
    }
    function draw(){
      const target=tab==="units"&&search.value?["units","people"]:[tab];
      list.innerHTML=(tab==="units"&&!search.value?units.filter(u=>u.parent==null).map(u=>tree(u)).join(""):
        target.flatMap(t=>choices[t].filter(x=>ui.searchMatch(x.name,search.value)).map(x=>item(t,x.key,x.name,0,false,x.note))).join(""))||hint("暂无匹配成员");
      showPicked();
    }
    search.oninput=draw;
    d.addEventListener("click",ev=>{
      const b=ev.target.closest("button");if(!b)return;
      const [cmd,key]=b.dataset.cmd.split(":");
      if(cmd==="pickTab"||cmd==="directory"){
        tab=key||"units";search.value="";
        all(".pick-tabs button",d).forEach(n=>n.classList.toggle("on",n.dataset.cmd==="pickTab:"+tab));draw();
      }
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
    if(cmd==="doc")info("对成员发布","点击权限组下方的成员框选择部门、成员或角色。确定只会保存草稿。点击“其他设置”核对名单后，填写原因并确认发布。");
    if(cmd==="gridView")route("data");
    if(cmd==="public")info("公开发布","此版本未接入匿名访问，未生成公开链接。");
    if(cmd==="multi")info("多个权限组生效规则","以组织岗位和已发布的权限组共同核定。请通过扩展功能中的权限核验查看指定成员对每张报价的实际权限。");
    if(cmd==="members")memberPicker(g);
    if(cmd==="newGroup"||cmd==="editGroup"||cmd==="copyGroup")editGroup(g,cmd==="copyGroup");
    if(cmd==="settings")menu(b,[
      ["设置成员",()=>memberPicker(g)],["核对名单并发布",()=>tools.publish(g.key,"publish")],
      ...(g.draft&&g.published?[["放弃修订",()=>tools.publish(g.key,"discard")]]:[]),
      ["权限核验",()=>tools.showTools("verify")],["变更记录",()=>tools.showTools("log")]
    ]);
    if(cmd==="enable")tools.publish(g.key,g.enabled?"disable":"publish");
    if(cmd==="disableAll"){
      const active=groups().filter(x=>x.enabled);
      if(!active.length)return toast("没有启用中的权限组");
      return menu(b,active.map(group=>["核对停用 · "+group.published.name,()=>tools.publish(group.key,"disable")]));
    }
    if(cmd==="delGroup")dialog("删除权限组",hint("此操作只在本页隐藏该组，不删除历史配置，也不改变已发布的权限。可在列表底部恢复。如需撤销授权，请使用停用开关。"),()=>{
      hiddenGroups.add(g.key);redraw();
    },{ok:"仅本页移除"});
    if(cmd==="showGroups"){hiddenGroups.clear();redraw();}
  }

// Read summaries through the authorized sales APIs. Trial edits never call ledger write routes.
  let records=[],loaded=false,loading=false,loadError="",rowState="active",filter="",query="",sortKey="",direction=1;
  let groupBy="",pageNo=1,pageSize=100,dense=40,fitColumns=false;
  const hiddenCols=new Set(),checkedRows=new Set(),trialEvents=[],trialChanges=new Map();
  const states={active:"数据管理",trash:"数据回收站",archived:"数据归档"};
  const stages={selection:"待选型",costing:"待核算",revision:"待修改",approval:"待审批",approved:"待发出",sent:"已发出"};
  const time=v=>v?new Date(v).toLocaleString("zh-CN",{hour12:false}):"";
  const ledger="/api/workspace/quote-ledger";
  async function readApi(path){
    const response=await fetch(path,{credentials:"same-origin",cache:"no-store",signal:ctl.signal,headers:{"X-NODO-Request":"sales-workspace"}});
    if(!response.ok)throw new Error("报价数据读取失败，请核对访问权限或刷新重试");
    return response.json();
  }
  function normalize(row){
    const stage=stages[row.stage]||row.stage||"";
    return {id:row.id||row.key,code:row.code,subject:row.subject,customer:row.customer,customerAlias:row.customerAlias,owner:row.owner,
      author:row.owner,cabinetQuantity:row.cabinetQuantity,type:row.projectType||"",state:row.state||"active",title:row.subject||row.code,
      amount:row.amountCents==null?"":(row.amountCents/100).toFixed(2),created:time(row.createdAt),updated:time(row.updated),
      submitted:time(row.submittedAt),stage,
      current:({"草稿":"报价备案","待选型":"报价备案","待核算":"成本核算","待审批":"报价审核","待修改":"商务报价","待发出":"项目跟踪","已发出":"项目跟踪"})[stage]||""};
  }
  async function fetchGrid(){
    if(loading)return;
    loading=true;loadError="";paintGrid();
    try{
      const [summary,other]=await Promise.all([readApi("/api/workspace/supervisor"),readApi(ledger+"?scope=all")]);
      if(disposed)return;
      const reviews=new Map(summary.reviews.map(r=>[r.id,r]));
      const versions=new Map();
      for(const v of summary.versions)if((versions.get(v.quoteId)?.number||0)<v.number)versions.set(v.quoteId,v);
      const map=new Map(summary.quotes.map(r=>{
        const review=reviews.get(r.key),version=versions.get(r.key);
        const status=review?.status||(version?(version.dispatch?"sent":"approved"):r.stage);
        return [r.key,normalize({...r,stage:status,submittedAt:review?.submittedAt,amountCents:review?.amountCents??version?.amountCents})];
      }));
      other.records.forEach(r=>map.set(r.id,normalize(r)));
      for(const [id,r] of trialChanges){
        if(r.trial)map.set(id,r);
        else if(map.has(id))map.get(id).state=r.state;
      }
      records=[...map.values()].reverse();
      loaded=true;
    }catch(err){if(!disposed){loadError=err.message;records=[];}}
    finally{loading=false;if(!disposed&&page==="data")paintGrid();}
  }
  function columns(){
    const fixed=[["title","标题",68]],sizes={generate:138,owner:110,costOwner:152,approvalOwner:152};
    const cols=fields().filter(f=>!["分割线","按钮","多标签页"].includes(f.type)).flatMap(f=>isLine(f)?
      f.options.map((v,i)=>[f.key+"."+i,v.replace(/^\*/,""),Math.max(112,v.length*14+26),f.name]):
      [[f.key,f.name,sizes[f.key]||Math.max(96,f.name.length*14+26)]]);
    return [...fixed,...cols,["author","提交人",110],["submitted","提交时间",170],["updated","更新时间",170],["stage","流程状态",110],["current","当前节点",110],["assignee","当前负责人",120]];
  }
  function displayValue(r,k){
    const [col,index]=k.split(".");
    const v=r[col];
    return Array.isArray(v)?(index!=null?v.map(line=>line[index]).filter(Boolean):v).join("、"):v??"";
  }
  const columnOptions=()=>Object.fromEntries(columns().map(([k,name,,group])=>[k,(group?group+" · ":"")+name]));
  function matching(){
    const match=records.filter(r=>r.state===rowState&&(!filter||r.stage===filter)&&(!query||ui.searchMatch([r.code,r.owner,r.subject,r.customer,r.customerAlias,r.type,r.stage].join(" "),query)));
    const compare=(a,b,k)=>String(displayValue(a,k)).localeCompare(String(displayValue(b,k)),"zh-CN",{numeric:true});
    if(sortKey)match.sort((a,b)=>direction*compare(a,b,sortKey));
    if(groupBy)match.sort((a,b)=>compare(a,b,groupBy));
    return match;
  }
  function dataPage(){
    return `<div class="data-tools">${rowState==="active"?btn("add","添加","plus","solid"):btn("state:active","返回","back","border")}<i></i>
      ${rowState==="active"?btn("import","导入","import")+btn("export","导出","upload")+btn("change:trash","删除","trash")+btn("batch","批量操作","table"):btn("change:active","恢复","undo")+btn("export","导出","upload")}
      ${btn("log","操作记录","clock")}${btn("state:trash","数据回收站","trash",rowState==="trash"?"on":"")}${btn("state:archived","数据归档","archive",rowState==="archived"?"on":"")}
      <span class="grow"></span>${findInput("搜索数据")}${btn("filter","筛选","filter",filter?"filter active":"filter")}<i></i>
      ${ib("columns","显示字段","columns",hiddenCols.size?"on":"")}${ib("sort","排序","sort",sortKey?"on":"")}${ib("group","分组","org",groupBy?"on":"")}${ib("refresh","刷新","refresh")}${ib("expand","全屏","scan")}</div>
      <div class="grid-wrap"></div><div class="grid-footer"></div>`;
  }
  function columnHeaders(cols){
    let top="",bottom="";
    for(let i=0;i<cols.length;){
      const [,name,,group]=cols[i];
      if(!group){top+=`<th rowspan="2">${e(name)}</th>`;i++;continue;}
      let width=0;
      while(i<cols.length&&cols[i][3]===group){
        bottom+=`<th>${e(cols[i++][1])}</th>`;width++;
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
  function paintGrid(){
    const grid=$(".grid-wrap");if(!grid)return;
    const list=matching(),totalPages=Math.max(1,Math.ceil(list.length/pageSize));
    pageNo=Math.max(1,Math.min(totalPages,pageNo));
    const rows=list.slice((pageNo-1)*pageSize,pageNo*pageSize),cols=columns().filter(([key])=>!hiddenCols.has(key));
    let last;
    const html=rows.map(r=>{
      let title="";
      if(groupBy&&last!==displayValue(r,groupBy)){
        last=displayValue(r,groupBy);title=`<tr class="grouping"><td colspan="${cols.length+1}">${e(last||"未填写")}</td></tr>`;
      }
      return title+`<tr data-id="${e(r.id)}" tabindex="0" aria-label="${e(r.code||r.title)}"><td>${box("",checkedRows.has(r.id),`aria-label="选择${e(r.code||r.title)}"`)}</td>
        ${cols.map(([k])=>{const v=displayValue(r,k);return `<td title="${e(v)}">${e(v)}</td>`;}).join("")}</tr>`;
    }).join("");
    grid.style.setProperty("--row",dense+"px");
    const cellWidths=cols.map(([k,,w])=>fitColumns?Math.min(320,Math.max(w,...rows.map(r=>String(displayValue(r,k)).length*14+24))):w);
    const width=cellWidths.reduce((a,x)=>a+x,36);
    grid.innerHTML=`<table class="records" style="width:${width}px"><colgroup><col style="width:36px">${cellWidths.map(w=>`<col style="width:${w}px">`).join("")}</colgroup>
      <thead>${columnHeaders(cols)}</thead><tbody>${html}</tbody></table>${rows.length?"":emptyTable()}`;
    const selectAll=$("[data-page-check]");
    function sync(){
      selectAll.checked=!!rows.length&&rows.every(r=>checkedRows.has(r.id));
      selectAll.indeterminate=!selectAll.checked&&rows.some(r=>checkedRows.has(r.id));
      $(".grid-footer").innerHTML=`${ib("density","行高","height","border")}${ib("fit","自适应列宽","columns",fitColumns?"border on":"border")}
        <select aria-label="每页条数">${opt({20:"20 条/页",50:"50 条/页",100:"100 条/页",200:"200 条/页"},pageSize)}</select>
        <span>${checkedRows.size?`已选 ${checkedRows.size} 条　`:""}${rows.length} 条 / 共 ${list.length} 条</span>
        <span class="grow"></span>${btn("prev","","back","sq",`aria-label="上一页" ${pageNo===1?"disabled":""}`)}
        <span>${pageNo} / ${totalPages}</span>${btn("next","","next","sq",`aria-label="下一页" ${pageNo===totalPages?"disabled":""}`)}`;
      $(".grid-footer select").onchange=ev=>{pageSize=+ev.target.value;pageNo=1;paintGrid();};
    }
    grid.onchange=ev=>{
      if(ev.target===selectAll)all("tbody input",grid).forEach(n=>n.checked=selectAll.checked);
      for(const tr of all("[data-id]",grid))checkedRows[$("input",tr).checked?"add":"delete"](tr.dataset.id);
      sync();
    };
    grid.onclick=ev=>{
      const tr=ev.target.closest("[data-id]");
      if(!tr||ev.target.closest("label,input"))return;
      showRecord(records.find(r=>r.id===tr.dataset.id));
    };
    grid.onkeydown=ev=>{if(ev.key==="Enter")ev.target.closest("[data-id]")?.click();};
    sync();
  }
  function initGrid(){
    const search=$(".data-tools input");
    search.value=query;
    search.oninput=()=>{query=search.value.trim();checkedRows.clear();pageNo=1;paintGrid();};
    if(!loaded&&!loading)fetchGrid();else paintGrid();
  }
  async function showRecord(r){
    const d=dialog(r.title||"报价详情",hint("正在读取…"),null,{cls:"record-view"});
    try{
      const detail=r.trial?r:await readApi(ledger+"/"+encodeURIComponent(r.id)+"?scope=all");
      if(!d.isConnected)return;
      const record=r.trial?r:{...r,...normalize(detail),lines:detail.lines.map(l=>["","","","",l.name,"",l.specification,l.quantity,l.unit,l.unitPriceCents==null?"":l.unitPriceCents/100])};
      const defs=[...fields(),...columns().slice(-6).map(([key,name])=>({key,name}))];
      $(".dbody",d).innerHTML=`<div class="facts">${defs.filter(f=>record[f.key]!=null&&record[f.key]!=="").map(f=>
        `<div class="${isLine(f)?"full":""}"><small>${e(f.name)}</small>${isLine(f)?lineTable(f,record[f.key],false):`<div>${e(displayValue(record,f.key))}</div>`}</div>`).join("")}</div>`;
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
  function exportRows(){
    const rows=matching().filter(r=>!checkedRows.size||checkedRows.has(r.id));
    if(!rows.length)return toast("没有可导出的记录");
    const cols=columns().filter(([key])=>!hiddenCols.has(key));
    dialog("导出数据",hint(`将当前可见的 ${cols.length} 个字段和 ${rows.length} 条记录导出到本机 CSV 文件。`),()=>{
      download("报价管理.csv",[cols.map(([,n,,group])=>csv(group?group+" · "+n:n)).join(","),
        ...rows.map(r=>cols.map(([k])=>csv(displayValue(r,k))).join(","))].join("\r\n"));
    },{ok:"导出"});
  }
  function addTrial(data){
    const r={...data,id:uid(),code:data.code||"试填-"+counter,trial:true,title:data.subject||"试填报价",state:"active",stage:"试填"};
    trialChanges.set(r.id,r);records.unshift(r);
    trialEvents.unshift({at:new Date(),action:"添加试填",code:r.code});
    pageNo=1;rowState="active";query=filter="";checkedRows.clear();
  }
  function importTrial(){
    const d=dialog("导入数据",hint("从表格复制报价编号、客户全称、项目名称三列，粘贴到下方。仅在本页预览，关闭后清除。")+
      '<textarea aria-label="粘贴表格" placeholder="报价编号　客户全称　项目名称"></textarea><div class="hint"></div>',d=>{
      const lines=$("textarea",d).value.trimEnd().split(/\r?\n/).filter(Boolean).map(s=>s.split("\t"));
      if(!lines.length||lines.length>200||lines.some(v=>v.length!==3||!v[1]||!v[2]))throw new Error("请提供 1 到 200 行制表符分隔的三列数据，客户和项目名称必填。");
      lines.forEach(([code,customer,subject])=>addTrial({code,customer,subject}));redraw();
    },{ok:"导入试填"});
    $("textarea",d).oninput=ev=>$(".dbody div.hint",d).textContent=`已粘贴 ${ev.target.value.split("\n").filter(Boolean).length} 行`;
  }
  function changeRows(state){
    const picked=matching().filter(r=>checkedRows.has(r.id));
    if(!picked.length)return toast("请先选择报价记录");
    const action={active:"恢复",trash:"移入回收站",archived:"归档"}[state];
    dialog(action,hint(`确定将 ${picked.length} 条报价${action}？本次操作只在页面内预览，不改动报价台账。`),()=>{
      for(const row of picked){
        row.state=state;
        trialChanges.set(row.id,row);
        trialEvents.unshift({at:new Date(),code:row.code,action:"本页预览 · "+action});
      }
      checkedRows.clear();paintGrid();
    },{ok:"确认预览"});
  }
  async function eventList(){
    const d=dialog("操作记录",hint("正在读取…"),null,{cls:"record-view"});
    try{
      const data=await readApi(ledger+"/history?scope=all");
      const events=[...trialEvents,...data.items];
      $(".dbody",d).innerHTML=events.length?`<table><thead><tr><th>操作时间</th><th>操作人</th><th>报价编号</th><th>操作</th></tr></thead>
        <tbody>${events.map(v=>`<tr><td>${e(time(v.at))}</td><td>${e(v.actor||"当前试用")}</td><td>${e(v.code)}</td><td>${e(v.action)}</td></tr>`).join("")}</tbody></table>${data.more?hint("仅展示最近 50 条台账操作"):""}`:hint("暂无操作记录");
    }catch(err){$(".dbody",d).textContent=err.message;}
  }
  function dataCmd(cmd,arg,b){
    if(cmd==="add")previewForm({},values=>{addTrial(values);redraw();});
    if(cmd==="import")importTrial();
    if(cmd==="export")exportRows();
    if(cmd==="log")eventList();
    if(cmd==="expand")app.classList.toggle("focus-grid");
    if(cmd==="refresh"){checkedRows.clear();fetchGrid();}
    if(cmd==="state"){rowState=arg;filter=query="";pageNo=1;checkedRows.clear();redraw();}
    if(cmd==="change")changeRows(arg);
    if(cmd==="batch")menu(b,[["批量归档",()=>changeRows("archived")],["批量删除",()=>changeRows("trash")],["导出选中数据",()=>checkedRows.size?exportRows():toast("请先选择报价记录")]]);
    if(cmd==="prev"||cmd==="next"){pageNo+=cmd==="prev"?-1:1;paintGrid();$(".grid-wrap").scrollTop=0;}
    if(cmd==="density")menu(b,[["紧凑",32],["标准",40],["宽松",56]].map(([label,h])=>[label,()=>{dense=h;paintGrid();}]));
    if(cmd==="fit"){fitColumns=!fitColumns;redraw();}
    if(cmd==="columns"){
      const d=dialog("显示字段",findInput("搜索字段")+`<div class="col-list">${Object.entries(columnOptions()).map(([k,n])=>box(n,!hiddenCols.has(k),`value="${e(k)}"`)).join("")}</div>`,d=>{
        if(!$(".col-list input:checked",d))throw new Error("请至少显示一个字段");
        hiddenCols.clear();all(".col-list input:not(:checked)",d).forEach(n=>hiddenCols.add(n.value));redraw();
      });
      $("input[type=search]",d).oninput=ev=>all(".col-list label",d).forEach(l=>l.hidden=!ui.searchMatch(l.textContent,ev.target.value));
    }
    if(cmd==="filter")dialog("筛选",label("流程状态",`<select>${opt({"":"全部",...Object.fromEntries(records.filter(r=>r.stage).map(r=>[r.stage,r.stage]))},filter)}</select>`),d=>{
      filter=$("select",d).value;checkedRows.clear();pageNo=1;redraw();
    });
    if(cmd==="sort"||cmd==="group"){
      const sort=cmd==="sort";
      dialog(sort?"排序":"分组",label("选择字段",`<select>${opt({"":"无",...columnOptions()},sort?sortKey:groupBy)}</select>`)+(sort?label("顺序",`<select>${opt({"1":"升序","-1":"降序"},direction)}</select>`):""),d=>{
        const [key,order]=all("select",d);
        if(sort){sortKey=key.value;direction=+order.value;}
        else groupBy=key.value;
        pageNo=1;redraw();
      });
    }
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
    const display=page==="design"?design():page==="flow"?flowPage():page==="publish"?publication():dataPage();
    const box=document.createElement("div");
    box.innerHTML=header()+`<div class="card ${page}">${display}</div>`;
    $(".bar")?.remove();$(".card")?.remove();app.prepend(...box.children);
    scrolls.forEach((s,i)=>$(s)?.scrollTo(old[i][1],old[i][0]));
    if(page==="data")initGrid();
    if(page==="flow"){
      initFlow();
      const area=$(".flow-canvas");
      if(mode==="chart"&&area.clientWidth<720&&!old[2][1])area.scrollLeft=(area.scrollWidth-area.clientWidth)/2;
    }
  }
  function route(k){
    if(k===page)return;
    $(".toast")?.remove();clearTimeout(toastTimer);
    page=k;
    const u=new URL(location.href);
    u.searchParams.set("panel",page);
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
    if(cmd==="menu"){
      const run=menuActions[key];closeMenu();return run?.();
    }
    if(cmd==="side"){
      const card=$(".card");
      card.classList.remove(key==="left"?"right-open":"left-open");
      card.classList.toggle(key+"-open");return;
    }
    if(cmd==="back"){
      if(hasChanges()||trialChanges.size||localSave)return dialog("返回权限管理",hint("离开后将清除本页的表单、流程和数据试填。已保存的权限组草稿不受影响。"),()=>ui.navigate("access"),{ok:"确认返回"});
      return ui.navigate("access");
    }
    if(cmd==="page"){
      if(key==="extra")return menu(b,[["权限组管理",()=>tools.showTools("groups")],["权限核验",()=>tools.showTools("verify")],["变更记录",()=>tools.showTools("log")]]);
      return route(key);
    }
    if(cmd==="demo")return toast("此控件仅供预览");
    if(cmd==="account")return menu(b,[["组织管理",()=>ui.navigate("access")],["员工账号",()=>ui.navigate("accounts")]]);
    if(cmd==="alerts")return dialog("消息",groups().filter(g=>g.draft).map(g=>hint(g.draft.name+" 有待发布的草稿")).join("")||hint("暂无待发布的修订"));
    if(cmd==="help")return info("报价管理","表单设计和流程设定保存在本页会话中。表单发布沿用组织管理的权限组，保存草稿后需核对成员并确认发布。数据管理中的试填和批量操作仅作本页预览。");
    if(cmd==="share")return accessLink();
    if(cmd==="undo"||cmd==="redo")return undo(cmd==="redo");
    if(cmd==="save"){
      if(page==="design")savedForm=copy(model);else savedFlow=copy(flow);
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
  app.addEventListener("pointerdown",ev=>{if(!ev.target.closest(".pop"))closeMenu();});
  app.addEventListener("click",handle);
  app.addEventListener("change",ev=>{
    if(ev.target.closest("dialog"))return;
    if(page==="design")changeDesign(ev.target);
    if(page==="flow")flowChange(ev.target);
  });
  document.addEventListener("keydown",ev=>{
    if(!el.isConnected||!app.isConnected||$("dialog[open]")||![document.body,el].includes(document.activeElement))return;
    const target=root.activeElement;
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
    const n=ev.target.closest(".tool,.paper .field,.tabedit");if(!n)return;
    if(n.matches(".tabedit")){
      dragging={tab:+n.dataset.tabPos};ev.dataTransfer.setData("text/plain",n.dataset.tabPos);return;
    }
    dragging={type:n.dataset.cmd?.split(":")[1],move:n.dataset.field};
    ev.dataTransfer.setData("text/plain",dragging.type||dragging.move);
  });
  app.addEventListener("dragover",ev=>{
    if(!dragging)return;
    if(dragging.tab!=null){
      if(ev.target.closest(".tabedit"))ev.preventDefault();
      return;
    }
    if(!ev.target.closest(".canvas"))return;
    ev.preventDefault();$(".drop")?.classList.remove("drop");ev.target.closest(".field")?.classList.add("drop");
  });
  app.addEventListener("drop",ev=>{
    if(!dragging)return;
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
  const hasChanges=()=>JSON.stringify(model)!==JSON.stringify(savedForm)||JSON.stringify(flow)!==JSON.stringify(savedFlow);
  return {
    render(){
      if(!el.isConnected)host.replaceChildren(el);
      if(!paused)redraw();
    },
    get dirty(){return !!$("dialog[open]")||hasChanges();},
    get holdPreview(){return localSave||trialChanges.size>0;},
    get busy(){return busy;},
    pause(){paused=true;held=all("dialog[open]");held.forEach(d=>d.close());},
    restore(){paused=false;held.forEach(d=>d.showModal());held=[];},
    destroy(){disposed=true;ctl.abort();clearTimeout(toastTimer);el.remove();}
  };
}

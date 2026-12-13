/* Local personnel tools. All record values are escaped. No storage or analytics. */
window.NodoStaffManagement = function(host,hooks) {
  "use strict";
  const {escape:e,icon,identity}=hooks;
  const sections={directory:"员工目录",tree:"组织架构",units:"部门管理",jobs:"岗位管理",roles:"角色与权限",
    access:"岗位与权限配置",accounts:"账号管理",plans:"业务预排",log:"变更记录"};
  const values = map => Object.entries(map).map(([key,v])=>({...v,key}));
  const ref = (arr,key) => arr.find(x=>x.key===key);
  const list = arr => arr.filter(Boolean).join("、")||"—";
  const items = obj => Object.entries(obj).map(([key,name])=>({name,key}));
  const empty = (msg,extra="") => `<div class="mg-empty"><strong>${e(msg)}</strong>${extra}</div>`;
  const tag = (s,tone="") => `<span class="mg-tag" data-tone="${tone}">${e(s)}</span>`;
  const action = (label,cmd,key="",cls="") => `<button type="button" class="sd-button ${cls}" data-mg="${cmd}" data-key="${e(key)}">${e(label)}</button>`;
  const link = (label,cmd,key="") => action(label,cmd,key,"mg-text");
  const primary = (label,cmd,key="") => action(label,cmd,key,"mg-primary");
  const field = (label,html,wide=false) => `<label class="mg-field ${wide?"mg-wide":""}"><span>${e(label)}</span>${html}</label>`;
  const input = (name,value="",placeholder="",max=60,attrs="") => `<input name="${name}" value="${e(value)}" maxlength="${max}" placeholder="${e(placeholder)}" autocomplete="off" ${attrs}>`;
  function options(rows,selected,placeholder) {
    const a=placeholder==null?[]:[{name:placeholder,key:""}];
    return [...a,...rows].map(x=>{
      const key=typeof x==="string"?x:x.key, label=typeof x==="string"?x:x.name;
      return `<option value="${e(key)}" ${key===selected?"selected":""} ${x.disabled?"disabled":""}>${e(label)}</option>`;
    }).join("");
  }
  const select=(name,rows,val="",blank=null,attrs="")=>`<select name="${name}" ${attrs}>${options(rows,val,blank)}</select>`;
  const search=(label,value="",key="query")=>`<label class="sd-search">${icon("search")}<input type="search" aria-label="${e(label)}" name="${key}" value="${e(value)}" placeholder="${e(label)}" autocomplete="off"></label>`;
  const date=s=>s?s.slice(0,16).replace("T"," "):"—";
  const reason=(required=false)=>field(required?"变更原因 *":"备注",input("reason","",required?"请填写原因":"选填",250,required?"required":""),true);
  const searchMatch=(str,q)=>q.trim().toLocaleLowerCase().split(/\s+/).every(word=>str.toLocaleLowerCase().includes(word));
  const table=(labels,rows,msg="没有匹配的记录")=>rows?`<table class="mg-table ${labels.length>3?"mg-dense":""}"><thead><tr>${labels.map(v=>`<th>${e(v)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>`:empty(msg);
  const facts=rows=>`<dl class="mg-facts">${rows.map(([label,v])=>`<div><dt>${e(label)}</dt><dd>${e(v||"—")}</dd></div>`).join("")}</dl>`;
  const ticks=(name,rows,selected=[])=>`<div class="mg-ticks">${rows.map(x=>`<label><input type="checkbox" name="${name}" value="${e(x.key)}" ${selected.includes(x.key)?"checked":""}>${e(x.name)}</label>`).join("")}</div>`;
  const checked=(el,name)=>[...el.querySelectorAll(`input[name="${name}"]:checked`)].map(x=>x.value);
  const val=(el,name)=>el.querySelector(`[name="${name}"]`)?.value??"";
  const tools={e,icon,identity,action,primary,link,tag,options,select,field,input,search,table,facts,values,ref,items,list,
    empty,date,reason,searchMatch,checked,val,ticks};
  let data,people,units,jobs,roles,section,focusKey="",query="",viewFilter="",chosen=new Set(),currentDialog,editor;
  let timer,saving=false,stale=false,displayed=[],orgFilter="";
  const find=q=>host.querySelector(q);
  const person=id=>ref(people,id);
  const deptList=()=>units.filter(u=>u.active).map(u=>({key:u.key,name:u.full}));
  const nameOf=p=>p?`${p.name} · ${p.dept.full}${p.number?" · "+p.number:""}`:"—";
  const jobNames=p=>list(p.extra.map(k=>ref(jobs,k)?.name));
  const roleNames=p=>list(p.roles.map(k=>ref(roles,k)?.name));
  const unitPeople=u=>people.filter(p=>u.parent==null||p.dept.path.includes(u));
  const context=()=>({data,people,units,jobs,roles});
  const review=window.NodoStaffAccess(host,{...tools,context,person,open,save,fail,notify,header,
    submit:hooks.submit,edit:staffEditor,bulkReview,dialog:()=>currentDialog});
  const accounts=window.NodoStaffAccounts(host,{...tools,context,person,open,save,fail,header,history,edit:staffEditor,
    submit:hooks.submit,dialog:()=>currentDialog});
  const planner=window.NodoStaffPlanner({...tools,context,navigate:hooks.navigate,deptList,person,open,save,fail,render,dirty:()=>{if(editor)editor.dirty=true;},focus:id=>{focusKey=id;},getFocus:()=>focusKey});
  function attach(payload,nodes,staff,key) {
    data=payload; units=nodes; people=staff;
    for (const u of units) { u.key=data.units[u.id].id;u.full=u.path.map(x=>x.name).join(" / ")||u.name; }
    for (const p of people) {p.key=data.people[p.id].id;p.profile=data.profiles[p.key];}
    jobs=values(data.jobs).sort((a,b)=>a.name.localeCompare(b.name,"zh-CN"));
    roles=values(data.roles);
    section=Object.hasOwn(sections,key)?key:"directory";
    chosen.clear();stale=false;review.attach();accounts.attach();
  }
  function reset() {
    clearTimeout(timer);
    for (const d of host.querySelectorAll("dialog[open]"))d.close();
    currentDialog=editor=data=units=people=jobs=roles=null;
    focusKey=query=viewFilter=orgFilter="";displayed=[];chosen.clear();
    saving=stale=false;planner.clear();review.clear();accounts.clear();
  }
  function notify(message) {
    find(".mg-toast")?.remove();
    const toast=document.createElement("div");
    toast.className="mg-toast";toast.setAttribute("role","status");toast.textContent=message;
    host.append(toast);clearTimeout(timer);timer=setTimeout(()=>toast.remove(),3200);
  }
  function fail(message) {
    const box=currentDialog?.querySelector(".mg-error");
    if(!box)return notify(message);
    box.hidden=false;box.textContent=message;
    if(stale)box.insertAdjacentHTML("beforeend",link("放弃当前修改并刷新","reload"));
    box.focus();
  }
  function close(force=false) {
    if(!currentDialog||saving&&!force)return;
    if(!force&&editor.dirty) {
      const b=currentDialog.querySelector(".mg-error");
      b.hidden=false;b.innerHTML=`有尚未保存的修改。${link("继续编辑","stay")} ${link("放弃修改","discard")}`;b.focus();return;
    }
    currentDialog.close();currentDialog.remove();currentDialog=editor=null;
  }
  function open(title,html,onSubmit,opts={}) {
    close(true);
    const dlg=document.createElement("dialog");
    editor={onSubmit,dirty:false,...opts};currentDialog=dlg;
    dlg.className=`mg-dialog ${opts.size||""}`;dlg.setAttribute("aria-label",title);
    dlg.innerHTML=`<form autocomplete="off"><header><h2>${e(title)}</h2><button type="button" class="sd-icon" data-mg="dismiss" aria-label="关闭编辑窗口">${icon("close")}</button></header>
      <div class="mg-formbody">${html}</div><div class="mg-error" tabindex="-1" role="alert" hidden></div>
      <footer><span>${e(opts.hint||"")}</span>${opts.actions||""}${action(onSubmit?"取消":"关闭","dismiss")}
        ${onSubmit?`<button type="submit" class="sd-button mg-primary">${e(opts.submit||"保存")}</button>`:""}</footer></form>`;
    host.append(dlg);labelTables(dlg);
    dlg.addEventListener("cancel",ev=>{ev.preventDefault();close();});
    dlg.addEventListener("click",ev=>{if(ev.target===dlg)close();});
    dlg.querySelector("form").addEventListener("input",ev=>{
      if(onSubmit&&ev.target.type!=="search"&&!ev.target.matches("[data-transient]"))editor.dirty=true;
      dlg.querySelector(".mg-error").hidden=true;
    });
    dlg.querySelector("form").addEventListener("submit",ev=>{
      ev.preventDefault(); if(!saving&&onSubmit)onSubmit(dlg);
    });
    dlg.showModal();
    dlg.querySelector("[autofocus],input:not([type=checkbox]):not([disabled]),select:not([disabled])")?.focus({preventScroll:true});
    return dlg;
  }
  async function save(action,dataToSend,reason="",after) {
    if(saving)return;
    if(stale)return fail("已有新版本，请核对最新资料。");
    const dlg=currentDialog, previous=data;
    const submit=dlg?.querySelector("[type=submit]");
    const label=submit?.textContent;
    saving=true;
    if(submit){submit.disabled=true;submit.textContent="正在保存…";}
    try {
      const payload=await hooks.submit({revision:data.revision,action,data:dataToSend,reason:reason.trim()});
      if(!payload||!data||data!==previous)return;
      saving=false;close(true);
      const item=payload.history[0];
      if(["unit","job","role","plan"].includes(item.kind))focusKey=item.ids[0];
      hooks.apply(payload);
      notify((item.kind==="account"?item.title+"完成，个人账号仍未开通":item.title+"已保存")+
        (item.affected?.length?"，"+item.affected.length+" 人权限需重审":"")+
        (item.expiredDrafts?.length?"，"+item.expiredDrafts.length+" 份账号准备已失效":""));
      if(after)after(item);
    }catch(err){
      if(data!==previous||!data)return;
      stale=err.status===409;
      fail(err.message||"连接中断，请刷新核对本次修改。");
    }finally{
      if(previous===data||currentDialog===dlg)saving=false;
      if(submit){submit.disabled=false;submit.textContent=label;}
    }
  }
  function header(extra="") {
    const latest=data.history[0];
    return `<header class="sd-heading mg-heading"><div><h1>${sections[section]}</h1><span class="sd-private">${icon("lock")}仅管理员可见</span></div>
      <div>${section==="directory"?`<span class="sd-asof">名单日期　${e(data.asOf)}</span>`:""}
      ${latest&&data.canUndo?link("撤销上次修改","undo"):""}${action("刷新","reload")}${extra}</div></header>`;
  }
  function history(rows,pid="") {
    return rows.length?`<ol class="mg-events">${rows.map(row=>{
      const delta=pid?row.changes[pid]||[]:Object.values(row.changes).flat();
      const scope=ids=>pid?ids?.filter(id=>id===pid):ids;
      return `<li><strong>${e(row.title)}</strong><small>${e(date(row.at))}　${e(row.actor)}</small>
        ${scope(row.affected)?.length?`<p>权限需重审　${e(list(scope(row.affected).map(id=>person(id)?.name)))}</p>`:""}
        ${scope(row.expiredDrafts)?.length?`<p>账号准备已失效　${e(list(scope(row.expiredDrafts).map(id=>person(id)?.name)))}</p>`:""}
        ${pid?"":`<p>${e(row.target)}</p>`}${row.reason?`<p>${e(row.reason)}</p>`:""}
        ${delta.length?`<details><summary>查看变更（${delta.length}）</summary>${Object.entries(row.changes).filter(([id])=>!pid||id===pid).map(([id,changes])=>
          `${!pid&&row.ids.length>1?`<b>${e(person(id)?.name)}</b>`:""}${changes.map(([k,a,b])=>`<p>${e(k)}　${e(a)} → ${e(b)}</p>`).join("")}`).join("")}</details>`:""}</li>`;
    }).join("")}</ol>`:empty("暂无变更记录");
  }
  function undo() {
    const last=data.history[0];
    open("撤销上次修改",`<p class="mg-callout">将恢复到本次保存前的状态。变更记录会保留，撤销后不能继续回退。</p>${history([last])}${reason()}`,
      d=>save("undo",{},val(d,"reason")),{size:"small",submit:"确认撤销"});
  }
  function access(p) {
    const selected=roles.filter(r=>r.active&&p.roles.includes(r.key));
    return `<p class="mg-callout">${p.profile.approved?"岗位权限已确认。":"仅预览配置。"}个人账号未开通。预览账号独立使用。</p>
      ${review.summary(p)}
      ${facts([["办理组",p.group?p.group+(p.team?" · 个人指定":" · 部门继承"):"未配置"],["个人账号","未开通"]])}
      ${selected.length?selected.map(r=>`<section class="mg-permissions"><h3>${e(r.name)}</h3><p>${e(r.desk)}　·　${e(r.scope)}</p>
      ${facts(Object.entries(r.rights).map(([m,ops])=>[m,["查看",...ops].join("、")]))}
      <p>敏感字段　${e(list(r.sensitive))}</p></section>`).join(""):empty("暂未分配业务角色")}`;
  }
  function detail(p,tab=0) {
    const tabs=["基本资料","任职信息","权限配置","变更记录"];
    const content=[
      ()=>facts([["姓名",p.name],["正式工号",p.number||"未填写"],["在职状态",p.status],["联系方式",p.contact||"未填写"],
        ["复核状态",p.review],["个人账号","未开通"],["名单日期",data.asOf]]),
      ()=>facts([["部门路径",p.dept.full],["主岗位",p.title||"待补充"],["兼任岗位",jobNames(p)],
        ["直属主管",person(p.manager)?.name||"未设置"],["办理组",p.group||"未配置"],["业务角色",roleNames(p)]]),
      ()=>access(p),()=>history(data.history.filter(row=>row.kind==="person"&&row.ids.includes(p.key)||row.affected?.includes(p.key)),p.key)
    ];
    return `<div class="mg-tabbar">${tabs.map((s,i)=>`<button type="button" data-profile-tab="${i}" aria-pressed="${tab===i}">${s}</button>`).join("")}</div>
      <div class="mg-details">${content[tab]()}</div>${tab!==3?primary(tab===2?"配置权限":tab===1?"调整任职":"编辑档案","edit",p.key):""}`;
  }


  function staffEditor(ids,mode="") {
    const bulk=ids.length>1,create=!ids.length;
    const p=bulk||create?{status:"在职",extra:[],roles:[],review:"待复核"}:person(ids[0]);
    const active=jobs.filter(j=>j.active||p.job===j.key||p.extra.includes(j.key));
    const allRoles=roles.filter(r=>r.active||p.roles.includes(r.key));
    const managers=people.filter(x=>!ids.includes(x.key)&&!x.profile.secondary&&(x.active||x.key===p.manager)).map(x=>({key:x.key,name:nameOf(x)}));
    if(!bulk)managers.unshift({key:"head",name:"无直属主管（已核实）"});
    const row=(key,title,control,wide=false)=>bulk?
      `<div class="mg-batch mg-wide"><label><input type="checkbox" name="change" value="${key}">${title}</label>
        <fieldset disabled>${control}</fieldset></div>`:field(title,control,wide);
    const startUnit=create?units[hooks.unit()]?.key:"";
    const reviewOptions=p.review==="暂无复核记录"?["暂无复核记录","待复核","已复核"]:["待复核","已复核"];
    const selectJob=select("job",active,p.job,"待补充");
    const teamPick=select("team",data.catalog.teams,p.team,"继承部门办理组");
    const chooseRoles=ticks("roles",allRoles,p.roles);
    const intro=bulk?`<p class="mg-callout">已选择 ${ids.length} 人。仅修改勾选项，角色将整体替换。${ids.map(id=>e(nameOf(person(id)))).join("，")}</p>`:
      `<h3>基本资料</h3><div class="mg-fields">${field("姓名 *",input("name",p.name,"请输入姓名",60,"required autofocus"))}
      ${field("正式工号",input("number",p.number||"","待人事确认",32))}
      ${field("联系方式",input("contact",p.contact,"选填",100))}
      ${row("status","在职状态",select("status",["在职","停用","离职"],p.status))}</div><h3>任职信息</h3>`;
    const body=`${p.profile?review.editHelp(p):""}${intro}<div class="mg-fields">
      ${row("department","所属部门",select("department",units.filter(u=>u.active||u===p.dept).map(u=>({key:u.key,name:u.full})),p.dept?.key||startUnit),true)}
      ${row("job","主岗位",selectJob)}${row("manager","直属主管",select("manager",managers,p.head?"head":p.manager,"未设置"))}
      ${bulk?row("status","在职状态",select("status",["在职","停用","离职"],p.status)):
        `<details class="mg-wide mg-extras"><summary>兼任岗位　${e(jobNames(p))}</summary>${search("查找兼任岗位","","extraSearch")}${ticks("extra",active,p.extra)}</details>`}
      ${row("review","复核状态",select("review",reviewOptions,p.review))}
      ${row("team","办理组",teamPick)}</div>
      <h3 id="mg-role-assign">业务角色</h3><p class="mg-sub">角色可用于业务预排。更改已确认的权限需重审，不会开通账号。</p>
      ${bulk?row("roles","业务角色",chooseRoles):chooseRoles}
      <div class="mg-fields mg-last">${reason()}</div>`;
    const submit=d=>{
      const keys=bulk?checked(d,"change"):["name","contact","number","status","job","department","manager","review","team","roles","extra"];
      if(!keys.length)return fail("请勾选需要修改的内容。");
      const patch=Object.fromEntries(keys.map(k=>[k,["roles","extra"].includes(k)?checked(d,k):val(d,k).trim()]));
      if(!bulk){patch.head=patch.manager==="head";if(patch.head)patch.manager="";}
      save("person",{ids,patch,create},val(d,"reason"));
    };
    const dlg=open(create?"新增员工":bulk?"批量修改":`编辑档案 · ${p.name}`,body,submit,
      {size:"wide",submit:bulk?`保存 ${ids.length} 人`:"保存档案",hint:"仅更新员工档案"});
    dlg.querySelectorAll("[name=change]").forEach(box=>box.onchange=()=>box.closest(".mg-batch").querySelector("fieldset").disabled=!box.checked);
    const searchJobs=dlg.querySelector("[name=extraSearch]");
    if(searchJobs)searchJobs.oninput=()=>dlg.querySelectorAll(".mg-extras .mg-ticks label").forEach(l=>l.hidden=!searchMatch(l.innerText||l.textContent,searchJobs.value));
    if(mode==="roles")dlg.querySelector("#mg-role-assign").scrollIntoView({block:"start"});
    if(mode==="post")dlg.querySelector("[name=department]").focus();
  }
  function catalogEditor(kind,key="") {
    const isUnit=kind==="unit", source=isUnit?units:jobs;
    const row=ref(source,key)||{name:"",parent:0,active:true,team:"",kind:"department"};
    const root=row.kind==="company",label=isUnit?"部门":"岗位";
    const up=units[row.parent];
    const possible=units.filter(x=>x.active&&x!==row&&!x.path.includes(row)).map(x=>({key:x.key,name:x.full}));
    const body=`<div class="mg-fields">
      ${field(label+"名称 *",input("name",row.name,"填写名称",60,root?"disabled":"required autofocus"),true)}
      ${isUnit&&!root?field("上级部门",select("parent",possible,up?.key),true):""}
      ${isUnit&&!root?field("组织类型",select("kind",items(data.kinds).filter(x=>x.key!=="company"),row.kind)):""}
      ${root?"":field("状态",select("active",items({yes:"启用",no:"停用"}),row.active?"yes":"no"))}
      ${isUnit?field("办理组",select("team",data.catalog.teams,row.team,root?"未配置":"继承上级办理组"),true):""}
      ${reason()}</div>${isUnit?'<p class="mg-callout">下级部门和员工默认继承办理组。个人指定优先，变更后受影响的已确认权限需重审。</p>':""}`;
    open((key?"编辑":"新增")+label,body,d=>{
      const obj={id:key,name:val(d,"name"),active:root||val(d,"active")==="yes"};
      if(isUnit)Object.assign(obj,{parent:root?"":val(d,"parent"),kind:root?"company":val(d,"kind"),team:val(d,"team")});
      save(kind,obj,val(d,"reason"));
    },{size:"medium"});
  }
  function roleEditor(key,copy=false) {
    const c=data.catalog;
    const r=ref(roles,key)||{name:"",desk:c.desks[0],scope:c.scopes[0],sensitive:[],active:true,rights:{}};
    const body=`<div class="mg-fields">
      ${field("角色名称 *",input("name",copy?r.name+"副本":r.name,"例如　交付协调员",60,"required autofocus"))}
      ${field("默认工作台",select("desk",c.desks,r.desk))}${field("数据范围",select("scope",c.scopes,r.scope))}
      ${field("状态",select("active",items({yes:"启用",no:"停用"}),r.active?"yes":"no"))}</div>
      <h3>菜单与操作</h3><p class="mg-sub">勾选菜单即允许查看。附加操作按需选择，仅在模拟中使用。</p>
      <div class="mg-matrix">${Object.entries(c.menus).map(([m,ops],i)=>`<div>
        <label><input type="checkbox" name="menu" value="${m}" ${r.rights[m]?"checked":""}>${m}</label>
        <fieldset ${r.rights[m]?"":"disabled"}>${ticks("ops"+i,items(Object.fromEntries(ops.map(s=>[s,s]))),r.rights[m]||[])}</fieldset>
      </div>`).join("")}</div>
      <h3>可见的敏感字段</h3>${ticks("sensitive",c.sensitive.map(s=>({key:s,name:s})),r.sensitive)}
      <div class="mg-last">${reason()}</div>`;
    const dlg=open(copy?"复制角色":key?"编辑角色":"新增角色",body,d=>{
      const rights={};
      const enabled=checked(d,"menu");
      Object.keys(c.menus).forEach((m,i)=>{if(enabled.includes(m))rights[m]=checked(d,"ops"+i);});
      save("role",{id:copy?"":key,name:val(d,"name"),desk:val(d,"desk"),scope:val(d,"scope"),
        active:val(d,"active")==="yes",sensitive:checked(d,"sensitive"),rights},val(d,"reason"));
    },{size:"wide",hint:"配置不会产生登录权限",submit:"保存角色"});
    dlg.querySelectorAll("[name=menu]").forEach(box=>box.onchange=()=>{
      const fs=box.parentElement.nextElementSibling;fs.disabled=!box.checked;
      if(!box.checked)fs.querySelectorAll("input").forEach(x=>x.checked=false);
    });
  }
  function bulkReview(ids) {
    const missing=ids.map(person).filter(x=>!x.job);
    const rows=ids.map(id=>person(id));
    const reviewed=rows.filter(x=>x.review==="已复核").length;
    const unknown=rows.some(x=>x.review==="暂无复核记录");
    const blocked=missing.length||unknown||reviewed===ids.length;
    open("批量复核",`<p class="mg-callout">${missing.length?`有 ${missing.length} 人缺少主岗位，请先补齐或取消选择。`:
      unknown?"缺少复核记录的员工需单独核实，并在编辑档案时填写复核依据。":blocked?"所选员工都已复核。":`请逐项核对姓名、部门和岗位。保存后将有 ${ids.length-reviewed} 人标记为已复核。`}</p>
      ${table(["姓名","部门","主岗位","复核状态"],rows.map(p=>`<tr><td>${e(p.name)}</td><td>${e(p.dept.full)}</td><td>${e(p.title||"待补充")}</td><td>${e(p.review)}</td></tr>`).join(""))}`,
      blocked?null:()=>save("person",{ids,patch:{review:"已复核"}}),{size:"wide",submit:"确认复核"});
  }
  function selection(rows) {
    displayed=rows;
    const bar=find(".mg-selected"),all=find("[data-select-all]");
    if(!bar||!all)return;
    const count=rows.filter(p=>chosen.has(p.key)).length;
    all.checked=rows.length>0&&count===rows.length;all.indeterminate=!!count&&!all.checked;all.disabled=!rows.length;
    bar.hidden=!chosen.size;
    const outside=chosen.size-hooks.rows().filter(p=>chosen.has(p.key)).length;
    if(chosen.size)bar.innerHTML=`<b>已选 ${chosen.size} 人</b>${outside?tag("含 "+outside+" 名筛选外人员","warm"):""}${link("选中全部筛选结果","match")}<span></span>${action("批量修改","batch")}${primary("批量复核","review")}${link("取消选择","none")}`;
    host.querySelectorAll("[data-select-person]").forEach(x=>x.checked=chosen.has(x.dataset.selectPerson));
  }
  function selectStaff() {
    return `<label class="mg-check"><input type="checkbox" aria-label="选择本页员工" data-select-all></label>`;
  }
  const checkbox=p=>`<label class="mg-check"><input type="checkbox" data-select-person="${p.key}" aria-label="选择${e(p.name)}，${e(p.dept.full)}"></label>`;
  host.addEventListener("change",ev=>{
    if(ev.target.hasAttribute("data-select-all")){
      for(const p of displayed) ev.target.checked?chosen.add(p.key):chosen.delete(p.key);
      selection(displayed);
    }
    if(ev.target.hasAttribute("data-select-person")){
      ev.target.checked?chosen.add(ev.target.dataset.selectPerson):chosen.delete(ev.target.dataset.selectPerson);
      selection(displayed);
    }
  });


  const badge=x=>tag(x.active?"启用":"停用",x.active?"good":"muted");
  function listing(rows,fn) {
    const active=ref(rows,focusKey)||rows[0];focusKey=active?.key||"";
    return `<div class="mg-picker-list">${rows.map(r=>`<button type="button" data-mg="focus" data-key="${e(r.key)}" aria-pressed="${r===active}">${fn(r)}</button>`).join("")||empty("没有匹配的记录")}</div>`;
  }
  function panel(rows,summary,content) {
    const left=listing(rows,summary);
    return `<div class="mg-split">${left}<div class="mg-info">${focusKey?content(ref(rows,focusKey)):empty("请选择左侧记录")}</div></div>`;
  }
  const heading=(title,description,buttons="")=>`<div class="mg-caption"><div><h2>${e(title)}</h2><p>${e(description)}</p></div><div>${buttons}</div></div>`;
  function staffTable(rows) {
    return table(["员工","部门与岗位","办理组","业务角色","复核状态",""],
      rows.map(p=>`<tr><td><button type="button" class="mg-who" data-mg="preview" data-key="${p.key}">${identity(p)}<b>${e(p.name)}${p.same?tag("同名"):""}</b></button>
      ${!p.active?tag(p.status,"muted"):""}</td>
      <td title="${e(p.dept.full)}">${e(p.dept.name)}<small>${e(p.title||"待补充")}</small></td><td>${e(p.group||"未配置")}</td>
      <td><span title="${e(roleNames(p))}">${e(ref(roles,p.roles[0])?.name||"—")}${p.roles.length>1?" "+tag("+"+(p.roles.length-1)):""}</span></td><td>${tag(p.review,p.review==="已复核"?"good":"warm")}</td>
      <td>${link("编辑档案","edit",p.key)}</td></tr>`).join(""),"当前范围暂无员工");
  }
  function inherited(u) {
    for(let x=u;x;x=units[x.parent])if(x.team)return x.team+(x===u?"":" · 继承");
    return "未配置";
  }
  function treePane() {
    const sorted=u=>[u,...u.children.flatMap(sorted)];
    const rows=sorted(units.find(u=>u.parent==null)).filter(u=>searchMatch(u.full,query));
    return panel(rows,u=>`<span class="mg-tree" style="--level:${Math.min(5,u.path.length)}">${icon("group")} ${e(u.name)}</span><small>${u.count}</small>`,
      u=>`${heading(u.name,`${data.kinds[u.kind]}　·　${u.count} 人，含下级　·　办理组 ${inherited(u)}`,action("编辑部门","unit",u.key))}
        ${u.path.length?`<nav class="mg-crumbs">${[units.find(x=>x.parent==null),...u.path].map(x=>link(x.name,"drill",x.key)).join(" / ")}</nav>`:""}
        ${u.children.length?`<div class="mg-children">${u.children.map(x=>`<button type="button" data-mg="drill" data-key="${x.key}">
        <b>${e(x.name)}</b><span>${x.count} 人 ${icon("right")}</span></button>`).join("")}</div>`:""}
        <div class="mg-section-line"><h3>员工分布</h3>${link(orgFilter?"查看含下级":"只看直属","direct")}</div>
        ${staffTable(orgFilter?people.filter(p=>p.dept===u):unitPeople(u))}`);
  }
  function unitPane() {
    const rows=units.filter(u=>searchMatch(u.full+" "+inherited(u),query));
    return table(["部门名称","上级部门","类型","直属 / 含下级","办理组","状态","操作"],
      rows.map(u=>`<tr><td>${link(u.name,"unit",u.key)}</td><td>${e(units[u.parent]?.full||"—")}</td>
        <td>${e(data.kinds[u.kind])}</td><td>${people.filter(p=>p.dept===u).length} / ${u.count}</td>
        <td>${e(inherited(u))}</td><td>${badge(u)}</td><td>${link("编辑","unit",u.key)}</td></tr>`).join(""));
  }
  function jobPane() {
    return panel(jobs.filter(j=>searchMatch(j.name,query)),j=>`<span>${e(j.name)}</span><small>${people.filter(p=>p.job===j.key||p.extra.includes(j.key)).length}</small>`,j=>{
      const members=people.filter(p=>p.job===j.key||p.extra.includes(j.key));
      return heading(j.name,`${j.active?"启用":"停用"}　·　主岗 ${members.filter(p=>p.job===j.key).length} 人，兼任 ${members.filter(p=>p.extra.includes(j.key)).length} 人`,action("编辑岗位","job",j.key))+
        staffTable(members);
    });
  }
  function rolePane() {
    return panel(roles.filter(r=>searchMatch([r.name,r.desk,r.scope,...Object.keys(r.rights)].join(" "),query)),
      r=>`<div><b>${e(r.name)}</b><small>${e(r.active?r.desk+" · "+r.scope:"已停用")}</small></div><span>${people.filter(p=>p.roles.includes(r.key)).length}</span>`,r=>{
      const rows=people.filter(p=>p.roles.includes(r.key));
      return heading(r.name,r.desk+"　/　"+r.scope+"　/　"+rows.length+" 人",action("复制角色","copy",r.key)+primary("编辑角色","role",r.key))+
        `<p class="mg-callout">每个角色的数据范围独立。修改角色后，相关人员已确认的权限需重审。</p>
        <h3>菜单与操作</h3>${table(["可见菜单","允许操作"],Object.entries(r.rights).map(([m,ops])=>`<tr><td>${e(m)}</td><td><div class="mg-tags">${["查看",...ops].map(s=>tag(s)).join("")}</div></td></tr>`).join(""))}
        <h3>敏感字段</h3><div class="mg-tags">${data.catalog.sensitive.map(s=>tag(s+" · "+(r.sensitive.includes(s)?"可见":"隐藏"),r.sensitive.includes(s)?"good":"muted")).join("")}</div>
        <h3>已配置员工</h3>${staffTable(rows)}`;
    });
  }
  function content() {
    if(section==="plans")return planner.content();
    if(section==="tree")return treePane();
    if(section==="roles")return rolePane();
    if(section==="units")return unitPane();
    if(section==="jobs")return jobPane();
    return `<div class="mg-info mg-history">${history(data.history.filter(r=>(!viewFilter||r.kind===viewFilter)&&searchMatch(r.title+" "+r.target+" "+r.reason+" "+r.actor,query)))}</div>`;
  }
  function redraw() {
    const pane=find(".mg-body");
    if(!pane)return;
    const top=pane.querySelector(".mg-picker-list")?.scrollTop||0;
    pane.innerHTML=content();labelTables(pane);
    const left=pane.querySelector(".mg-picker-list");
    if(left)left.scrollTop=top;
  }
  function labelTables(node){
    for(const table of node.querySelectorAll("table.mg-dense")){
      const labels=Array.from(table.querySelectorAll("th"),el=>el.textContent);
      for(const tr of table.querySelectorAll("tbody tr"))[...tr.cells].forEach((c,i)=>c.dataset.label=labels[i]||"");
    }
  }
  function render() {
    const add={directory:primary("新增员工","new"),tree:primary("新增部门","unit"),units:primary("新增部门","unit"),
      jobs:primary("新增岗位","job"),roles:primary("新增角色","role"),plans:primary("新建预排","plan")};
    if(section==="directory")return header(action("岗位与权限配置","configure")+add.directory);
    if(section==="access")return review.render();
    if(section==="accounts")return accounts.render();
    const counts={tree:`${units.length} 个组织节点　·　${people.length} 人`,units:`${units.length} 个组织节点`,
      jobs:`${jobs.length} 个岗位`,roles:`${roles.length} 个角色`,log:`${data.history.length} 次变更`};
    const optionsBySection={log:{person:"员工",account:"账号准备",unit:"部门",job:"岗位",role:"角色",rule:"匹配规则",plan:"业务预排"}};
    const filters=optionsBySection[section];
    const labels={tree:"搜索部门",units:"搜索部门或办理组",jobs:"搜索岗位",roles:"搜索角色、工作台或菜单",log:"搜索变更记录"};
    host.innerHTML=`<div class="sd-wrap">${header(add[section])}<section class="mg-layout sd-panel">
      ${section==="plans"?planner.toolbar():`<div class="mg-toolbar"><strong>${counts[section]}</strong>
        <div>${filters?select("viewFilter",items(filters),viewFilter,"全部", 'aria-label="筛选记录"'):""}${search(labels[section],query)}</div></div>`}
      <div class="mg-body">${content()}</div></section></div>`;
    labelTables(host);
    if(section==="plans")planner.ready();
  }
  function editFromList(id) {
    const p=person(id);
    open("权限预览",`<h2>${e(p.name)}</h2><p class="mg-sub">${e(p.dept.full)}　·　${e(p.title||"待补充")}</p>${access(p)}`,
      null,{actions:action("编辑档案","edit",id)});
  }
  host.addEventListener("input",ev=>{
    if(!data||!ev.target.closest(".mg-layout"))return;
    if(ev.target.name==="query"){query=ev.target.value;redraw();}
    if(ev.target.name==="planSearch"){planner.search(ev.target.value);redraw();}
  });
  host.addEventListener("change",ev=>{
    if(!data||!ev.target.closest(".mg-layout"))return;
    if(ev.target.name==="viewFilter"){viewFilter=ev.target.value;redraw();}
    if(ev.target.name==="planFilter"){planner.filter(ev.target.value);redraw();}
  });
  host.addEventListener("click",ev=>{
    const btn=ev.target.closest("[data-mg]");
    if(!btn||!data)return;
    const {mg:cmd,key}=btn.dataset;
    if(cmd==="reload")return hooks.reload();
    if(saving)return;
    if(cmd==="stay"){btn.closest(".mg-error").hidden=true;return;}
    if(cmd==="dismiss"||cmd==="discard")return close(cmd==="discard");
    if(cmd==="undo")return undo();
    if(cmd==="new")return staffEditor([]);
    if(cmd==="configure")return hooks.navigate("access");
    if(cmd.startsWith("acct-")){
      if(editor?.dirty)return close();
      return accounts.handle(cmd.slice(5),key,btn);
    }
    if(cmd.startsWith("ac-")){
      find(".sd-dialog[open]")?.close();
      return review.handle(cmd.slice(3),key,btn);
    }
    if(cmd==="edit"){
      const tab=host.querySelector("[data-profile-tab][aria-pressed=true]")?.dataset.profileTab;
      const dialog=find(".sd-dialog[open]");
      if(dialog)dialog.close();
      return staffEditor([key],tab==="1"?"post":tab==="2"?"roles":"");
    }
    if(cmd==="review")return bulkReview([...chosen]);
    if(cmd==="batch")return staffEditor([...chosen]);
    if(cmd==="match"||cmd==="none"){
      chosen=new Set(cmd==="match"?hooks.rows().map(p=>p.key):[]);
      selection(displayed);return;
    }
    if(cmd==="focus"||cmd==="drill"){
      focusKey=key;
      if(cmd==="drill"){query="";find("[name=query]").value="";}
      redraw();find(".mg-picker-list [aria-pressed=true]")?.focus({preventScroll:true});return;
    }
    if(cmd==="direct"){orgFilter=orgFilter?"":"direct";return redraw();}
    if(cmd==="unit"||cmd==="job")return catalogEditor(cmd,key);
    if(cmd==="role"||cmd==="copy")return roleEditor(key,cmd==="copy");
    if(cmd==="preview")return editFromList(key);
    planner.handle(cmd,key,btn);
  });
  return {attach,reset,render,detail,selectStaff,checkbox,selection,notice:notify,
    resetChosen(){chosen.clear();}, get section(){return section;},
    pauseEditor(){
      const picker=find(".mg-person-picker");
      if(picker){picker.close();picker.remove();}
      if(currentDialog){currentDialog.close();currentDialog.remove();}
    },
    restoreEditor(){
      if(currentDialog){host.append(currentDialog);currentDialog.showModal();}
    },
    go(key){close(true);query=viewFilter=focusKey=orgFilter="";chosen.clear();review.clear();accounts.clear();section=Object.hasOwn(sections,key)?key:"directory";},
    get title(){return sections[section];},get dirty(){return !!editor?.dirty;},get busy(){return saving;}};
};

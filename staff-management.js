/* Local personnel tools. All record values are escaped. No storage or analytics. */
window.NodoStaffManagement = function(host,hooks) {
  "use strict";
  const {escape:e,icon,identity}=hooks;
  const sections={tree:"组织架构",units:"部门管理",jobs:"岗位管理",roles:"角色模板",identity:"身份核对",match:"岗位建议",
    access:"权限管理",business:"业务权限",accounts:"员工账号",plans:"业务预排",log:"变更记录"};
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
  function projectPicker(person){
    const refs=[...new Set(Object.values(data.roleLimits[person.key]||{}).map(v=>v.project).filter(Boolean))];
    if(refs.length<2)return "";
    const rows=refs.map(key=>({key,name:data.catalog.sources.order.find(x=>x.id===key&&x.team===person.group)?.name||"项目已失效"}));
    return field("核验项目",select("checkProject",rows,refs[0]),true);
  }
  const entry=role=>data.entries[role.key||Object.keys(data.proposals).find(key=>data.proposals[key]===role)]||role.desk;
  const tools={projectPicker,entry,e,icon,identity,action,primary,link,tag,options,select,field,input,search,table,facts,values,ref,items,list,
    empty,date,reason,searchMatch,checked,val,ticks};
  let data,people,units,jobs,roles,section,focusKey="",query="",viewFilter="",currentDialog,editor;
  let timer,saving=false,stale=false,orgFilter="";
  const find=q=>host.querySelector(q);
  const person=id=>ref(people,id);
  const deptList=()=>units.filter(u=>u.active).map(u=>({key:u.key,name:u.full}));
  const nameOf=p=>p?`${p.name} · ${p.dept.full}${p.number?" · "+p.number:""}`:"—";
  const roleNames=p=>list(p.roles.map(k=>ref(roles,k)?.name));
  const unitPeople=u=>people.filter(p=>u.parent==null||p.dept.path.includes(u));
  const context=()=>({data,people,units,jobs,roles});
  const business=window.NodoBusinessGroups?.(host,{...tools,context,person,open,save,fail,header,history,
    nameOf,navigate:hooks.navigate,apply:hooks.apply,submit:hooks.submit,dialog:()=>currentDialog,labelTables,dirty:()=>{if(editor)editor.dirty=true;}});
  const review=window.NodoStaffAccess(host,{...tools,context,person,open,save,fail,notify,header,
    submit:hooks.submit,edit:staffEditor,bulkReview,assignRoles,dialog:()=>currentDialog});
  const accounts=window.NodoStaffAccounts(host,{...tools,context,person,open,save,fail,header,history,edit:staffEditor,bulkReview,
    submit:hooks.submit,dialog:()=>currentDialog});
  const planner=window.NodoStaffPlanner({...tools,context,navigate:hooks.navigate,deptList,person,open,save,fail,render,dirty:()=>{if(editor)editor.dirty=true;},focus:id=>{focusKey=id;},getFocus:()=>focusKey});
  function attach(payload,nodes,staff,key) {
    data=payload; units=nodes; people=staff;
    for (const u of units) { u.key=data.units[u.id].id;u.full=u.path.map(x=>x.name).join(" / ")||u.name; }
    for (const p of people) {p.key=data.people[p.id].id;p.profile=data.profiles[p.key];}
    jobs=values(data.jobs).sort((a,b)=>a.name.localeCompare(b.name,"zh-CN"));
    roles=values(data.roles);
    section=Object.hasOwn(sections,key)?key:"accounts";
    stale=false;review.attach();accounts.attach();
  }
  function reset() {
    clearTimeout(timer);endEditor();
    for (const d of host.querySelectorAll("dialog[open]"))d.close();
    currentDialog=editor=data=units=people=jobs=roles=null;
    focusKey=query=viewFilter=orgFilter="";
    saving=stale=false;planner.clear();review.clear();accounts.clear();business?.reset();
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
    const rights=["access","match","roles","business"].includes(section);
    const home=rights?"access":"accounts";
    const back=section===home?"":`<button type="button" class="sd-icon" data-mg="goto" data-key="${home}" aria-label="返回${sections[home]}">${icon("left")}</button>`;
    const links=(rights?["log"]:["tree","units","jobs","identity","plans","log"])
      .filter(x=>x!==section).map(x=>link(sections[x],"goto",x)).join("");
    return `<header class="sd-heading mg-heading"><div>${back}<h1>${sections[section]}</h1></div>
      <div><button type="button" class="sd-button" popovertarget="mg-more">更多${icon("down")}</button>
      <div id="mg-more" popover="auto" class="staff-pop staff-menu">${links}<hr>
        ${data.history.length&&data.canUndo?link("撤销上次修改","undo"):""}${link("刷新名单","reload")}</div>
      ${extra}</div></header>`;
  }
  // Keep menus above scrolling tables. Native popovers provide light dismissal and Escape.
  host.addEventListener("beforetoggle",ev=>{
    const panel=ev.target;
    if(ev.newState!=="open"||!panel.matches(".staff-pop"))return;
    const anchor=find('[popovertarget="'+panel.id+'"]');
    if(!anchor)return;
    panel.dataset.gridTop=String(anchor.closest(".ac-grid")?.scrollTop??0);
    const rect=anchor.getBoundingClientRect();
    const width=panel.classList.contains("aa-filters")?282:158;
    panel.style.right=Math.max(12,Math.min(innerWidth-width-12,innerWidth-rect.right))+"px";
    const above=innerHeight-rect.bottom<245 && rect.top>innerHeight-rect.bottom;
    panel.style.top=above?"auto":rect.bottom+6+"px";
    panel.style.bottom=above?innerHeight-rect.top+6+"px":"auto";
    panel.style.maxHeight=Math.max(90,(above?rect.top:innerHeight-rect.bottom)-20)+"px";
  },true);
  host.addEventListener("scroll",ev=>{
    if(!ev.target.matches(".ac-grid"))return;
    const panel=ev.target.querySelector(".staff-pop:popover-open");
    // Ignore a scroll event queued before the menu opened, e.g. just after filtering.
    if(panel&&Math.abs(ev.target.scrollTop-Number(panel.dataset.gridTop))>1)panel.hidePopover();
  },true);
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
      ${selected.length?selected.map(r=>`<section class="mg-permissions"><h3>${e(r.name)}</h3><p>${e(entry(r))}　·　${e(r.scope)}</p>
      ${facts(Object.entries(r.rights).map(([m,ops])=>[m,["查看",...ops].join("、")]))}
      <p>敏感字段　${e(list(r.sensitive))}</p></section>`).join(""):empty("暂未分配业务角色")}`;
  }
  let accountEditor,unmountEditor;
  function detachEditor() {
    unmountEditor?.();unmountEditor=null;
    find(".staff-mount")?.remove();
  }
  function endEditor() {
    const pending=accountEditor;
    accountEditor=null;detachEditor();
    if(pending?.origin?.isConnected)pending.origin.focus({preventScroll:true});
  }
  function showEditor() {
    const owner=accountEditor;
    const mount=document.createElement("div");
    mount.className="staff-mount";host.append(mount);
    unmountEditor=window.WorkbenchArcScope.mountStaffEditor(mount,{
      ...owner,
      thumbnail:data.thumbnails?.[owner.ids[0]]||"",
      async onRead(){
        const r=await hooks.submit({revision:data.revision,action:"portraitRead",data:{id:owner.ids[0]}});
        return r?.photo||"";
      },
      onPermissions(){
        if(saving||owner.dirty||owner!==accountEditor)return;
        endEditor();
        routeRights("roles-for",owner.ids[0]);
      },
      onChange(draft,dirty){owner.draft=draft;owner.dirty=dirty;},
      onClose(){if(owner===accountEditor)endEditor();},
      onReload(){if(owner===accountEditor)hooks.reload();},
      async onSave(draft) {
        if(saving||owner!==accountEditor)return;
        const {ids,create}=owner;
        const {reason,manager,portrait,...rest}=draft;
        const patch=Object.fromEntries(Object.entries(rest).filter(([key,value])=>
          create||JSON.stringify(value)!==JSON.stringify(owner.initial[key])));
        if(create||manager!==owner.initial.manager){
          patch.head=manager==="head";patch.manager=patch.head?"":manager;
        }
        if(portrait===undefined&&!Object.keys(patch).length)throw new Error("请先修改账号资料。备注会随修改一起保存。");
        saving=true;
        try{
          const payload=await hooks.submit({revision:data.revision,action:"accountEdit",data:{ids,create,patch,portrait},reason:reason.trim()});
          if(!payload||owner!==accountEditor)return;
          const event=payload.history[0];
          endEditor();
          hooks.apply(payload);
          notify((create?"已新增员工，个人登录未开通":"账号资料已保存")+
            (event.affected?.length?"，权限需重审":"")+(event.expiredDrafts?.length?"，账号准备已失效":""));
          const row=find('[data-mg="edit"][data-key="'+event.ids[0]+'"]');
          (row||find(".ac-grid"))?.focus({preventScroll:true});
        }finally{if(!accountEditor||owner===accountEditor)saving=false;}
      }
    });
  }
  function staffEditor(ids,focus="") {
    if(saving||accountEditor)return;
    if(ids.length>1)return bulkEditor(ids);
    close(true);
    const create=!ids.length,p=create?null:person(ids[0]);
    const initial={name:p?.name||"",number:p?.number||"",contact:p?.contact||"",department:p?.dept.key||"",
      status:p?.status||"在职",job:p?.job||"",extra:p?.extra||[],team:p?.team||"",
      review:p?.review||"待复核",manager:p?.head?"head":p?.manager||"",reason:""};
    const toChoice=(value,label)=>({value,label});
    accountEditor={ids,initial,draft:initial,dirty:false,create,focus,origin:document.activeElement,
      numbers:people.filter(x=>x!==p&&x.number).map(x=>x.number.normalize("NFKC").toLowerCase()),
      loginIssue:p?.number?data.accountChecks[p.key]?.loginIssue:"",
      confirmed:p?.profile.approved,staged:p&&data.accountChecks[p.key]?.prepared,
      departments:units.filter(u=>u.active||u===p?.dept).map(u=>toChoice(u.key,u.full)),
      jobs:jobs.filter(j=>j.active||p?.job===j.key||p?.extra.includes(j.key)).map(j=>toChoice(j.key,j.name)),
      teams:data.catalog.teams,managers:[toChoice("head","无直属主管（已核实）"),
        ...people.filter(x=>x!==p&&(!x.profile.secondary&&x.active||x.key===p?.manager)).map(x=>toChoice(x.key,nameOf(x)))]};
    showEditor();
  }
  function bulkEditor(ids){
    const row=(key,title,control)=>`<div class="mg-batch mg-wide"><label><input type="checkbox" name="change" value="${key}">${title}</label>
      <fieldset disabled>${control}</fieldset></div>`;
    const managers=people.filter(x=>!ids.includes(x.key)&&!x.profile.secondary&&x.active).map(x=>({key:x.key,name:nameOf(x)}));
    const body=`<p class="mg-callout">已选择 ${ids.length} 人。仅更新勾选项。</p>
      <details><summary>查看所选员工</summary>${ids.map(id=>e(nameOf(person(id)))).join("，")}</details><div class="mg-fields">
      ${row("department","所属部门",select("department",deptList()))}
      ${row("job","主岗位",select("job",jobs.filter(j=>j.active),"","待补充"))}
      ${row("manager","直属主管",select("manager",managers,"","未设置"))}
      ${row("status","在职状态",select("status",["在职","停用","离职"]))}
      ${row("review","复核状态",select("review",["待复核","已复核"]))}
      ${row("team","办理组",select("team",data.catalog.teams,"","继承部门办理组"))}${reason()}</div>`;
    const dlg=open("批量修改",body,d=>{
      const keys=checked(d,"change");
      if(!keys.length)return fail("请勾选需要修改的内容。");
      const patch=Object.fromEntries(keys.map(k=>[k,val(d,k)]));
      save("accountEdit",{ids,patch},val(d,"reason"));
    },{submit:`保存 ${ids.length} 人`});
    dlg.querySelectorAll("[name=change]").forEach(box=>box.onchange=()=>box.closest(".mg-batch").querySelector("fieldset").disabled=!box.checked);
  }
  function assignRoles(ids){
    const selected=ids.map(person);
    const single=ids.length===1?selected[0]:null;
    if(!ids.length||selected.some(p=>p.profile.secondary))return notify("请在主档案上分配角色。");
    const limits=single?data.roleLimits[single.key]||{}:{};
    const options=single?values(data.proposals):roles;
    const recommended=single?.profile.match.suggestions||[];
    const rank=r=>single?.roles.includes(r.key)?0:recommended.includes(r.key)?1:data.roles[r.key]?2:3;
    const available=options.filter(r=>r.active||single?.roles.includes(r.key)).sort((a,b)=>rank(a)-rank(b));
    const projects=data.catalog.sources.order.filter(o=>single?.group&&single.group===o.team)
      .map(o=>({key:o.id,name:o.name}));
    const personal=r=>{
      const v=limits[r.key]||{}, choices=projects.slice();
      if(v.project&&!choices.some(p=>p.key===v.project))choices.push({key:v.project,name:"原项目已不可用"});
      const requires=Object.keys(r.rights).some(m=>(r.scopes?.[m]||r.scope)==="指定项目");
      return `<fieldset class="mg-limit" data-role="${r.key}" hidden disabled>
        <legend>${e(r.name)}</legend>
        <div class="mg-limit-fields">
          ${field("指定项目"+(requires?" *":""),select("project",choices,v.project,requires?"请选择同组订单":"不限定项目",
            requires?"required":""))}
          ${field("有效期至",`<input name="until" type="date" min="${data.today}" value="${e(v.until)}">`)}
          <label><input type="checkbox" name="taskOnly" ${v.taskOnly?"checked":""}>仅限获派任务</label>
        </div>
        <small>${e(Object.keys(r.rights).map(m=>m+" · "+(r.scopes?.[m]||r.scope)).join("　"))}</small>
        ${r.sensitive.length?`<small class="mg-risk">可见敏感字段　${e(list(r.sensitive))}</small>`:""}
        ${requires&&!projects.length?'<small class="mg-risk">请先配置办理组及同组在办订单。</small>':""}
      </fieldset>`;
    };
    const body=`<div class="mg-assign">${single?`${identity(single,44)}<div><strong>${e(single.name)}</strong>
      <small>${e(single.dept.full)} · ${e(single.title||"待补岗位")}${single.group?" · "+e(single.group):""}</small></div>`:`<strong>已选 ${ids.length} 人</strong>`}</div>
      ${single?"":`<p class="mg-callout is-warning">本次将替换所选员工的全部业务角色。保留相同角色的个人限制。</p>${table(["员工","当前角色"],selected.map(p=>`<tr><td>${e(nameOf(p))}</td><td>${e(roleNames(p))}</td></tr>`).join(""))}`}
      <div class="mg-role-tools"><h3>业务角色 <span data-total></span></h3>${search("搜索角色或菜单","","findRole")}</div>
      <div class="mg-role-list">${available.map(r=>`<label data-choose-role title="${e(Object.keys(r.rights).join("、"))}">
        <input type="checkbox" name="roles" value="${r.key}" ${single?.roles.includes(r.key)?"checked":""}>
        <span>${e(r.name)}${!r.active?tag("已停用"):rank(r)===1?tag("建议","good"):""}<small>${e(r.scope)} · ${e(Object.keys(r.rights)[0])}</small></span></label>`).join("")}
        <p class="mg-sub" data-empty hidden>没有匹配的角色</p></div>
      ${single?`<details class="mg-limits" ${Object.keys(limits).length?"open":""}><summary>范围与有效期 <span data-limited></span></summary>
      <p class="mg-sub">按角色分别限制。项目按同组订单核对，截止日当天有效。</p>
      ${available.map(personal).join("")}</details>`:""}
      <div class="mg-last">${reason()}</div>`;
    const dlg=open("分配角色",body,d=>{
      const assigned=checked(d,"roles");
      if(!single&&!assigned.length)return fail("批量替换时请至少选择一个角色。");
      const payload={ids,roles:assigned};
      if(single){
        const next={};
        for(const box of d.querySelectorAll(".mg-limit:enabled")){
          const project=val(box,"project"),until=val(box,"until"),taskOnly=box.querySelector("[name=taskOnly]").checked;
          if(project||until||taskOnly)next[box.dataset.role]={project,taskOnly,until};
        }
        if(Object.keys(next).length||Object.keys(limits).length)payload.limits=next;
      }
      save("assignRoles",payload,val(d,"reason"));
    },{size:"wide mg-roles",hint:"保存为草案，个人登录未开通",submit:single?"保存角色":`替换 ${ids.length} 人的角色`});
    const picker=dlg.querySelector("[name=findRole]");
    const cards=[...dlg.querySelectorAll("[data-choose-role]")];
    picker.addEventListener("input",()=>{
      cards.forEach((card,i)=>card.hidden=!searchMatch([available[i].name,...Object.keys(available[i].rights)].join(" "),picker.value));
      dlg.querySelector("[data-empty]").hidden=cards.some(c=>!c.hidden);
    });
    picker.addEventListener("keydown",ev=>{if(ev.key==="Enter")ev.preventDefault();});
    function refresh(){
      const selected=checked(dlg,"roles");
      dlg.querySelector("[data-total]").textContent=`已选 ${selected.length} 项`;
      if(!single)return;
      const details=dlg.querySelector(".mg-limits");
      details.hidden=!selected.length;
      let count=0;
      for(const box of details.querySelectorAll(".mg-limit")){
        box.disabled=box.hidden=!selected.includes(box.dataset.role);
        const project=box.querySelector("[name=project]");
        const until=box.querySelector("[name=until]");
        until.required=!!project.value;
        if(!box.disabled){
          if(project.required&&!project.value||until.required&&!until.value)details.open=true;
          if(until.value||project.value||box.querySelector("[name=taskOnly]").checked)count++;
        }
      }
      details.querySelector("[data-limited]").textContent=count?count+" 项限制":"按角色默认范围";
    }
    dlg.addEventListener("change",refresh);
    dlg.addEventListener("invalid",event=>{if(event.target.closest(".mg-limit"))dlg.querySelector(".mg-limits").open=true;},true);
    refresh();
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
    const common=["新增","编辑","审批","导出"];
    function matrixRow(menu,ops,i){
      const visible=!!r.rights[menu],selected=r.rights[menu]||[];
      const opBox=op=>`<input type="checkbox" name="ops${i}" value="${op}" aria-label="${menu} · ${op}" ${selected.includes(op)?"checked":""}>`;
      const other=ops.filter(x=>!common.includes(x));
      return `<div class="mg-perm-row" data-menu="${menu}">
        <label><input type="checkbox" name="menu" value="${menu}" ${visible?"checked":""}>${menu}</label>
        <fieldset ${visible?"":"disabled"}>
          ${common.map(op=>ops.includes(op)?`<label>${opBox(op)}<span>${op}</span></label>`:'<span class="mg-na">—</span>').join("")}
          <div class="mg-ticks">${other.map(op=>`<label>${opBox(op)}${op}</label>`).join("")||"—"}</div>
          ${select("range"+i,c.scopes,r.scopes?.[menu],"继承默认",`aria-label="${menu}数据范围"`)}
        </fieldset>
      </div>`;
    }
    const body=`<div class="mg-fields">
      ${field("角色名称 *",input("name",copy?r.name+"副本":r.name,"例如　交付协调员",60,"required autofocus"))}
      ${field("默认工作台",select("desk",c.desks,r.desk))}${field("默认数据范围",select("scope",c.scopes,r.scope))}
      ${field("状态",select("active",items({yes:"启用",no:"停用"}),r.active?"yes":"no"))}</div>
      <div class="mg-role-tools"><h3>菜单与操作 <span data-total></span></h3>${search("筛选菜单或操作","","findMenu")}</div>
      <div class="mg-matrix mg-permissions-grid">
        <header><span>菜单 / 查看</span>${common.map(op=>`<span>${op}</span>`).join("")}<span>业务操作</span><span>数据范围</span></header>
        ${Object.entries(c.menus).map(([m,ops],i)=>matrixRow(m,ops,i)).join("")}
        <p data-empty hidden>未找到相关菜单或操作</p>
      </div>
      <h3>可见的敏感字段</h3>${ticks("sensitive",c.sensitive.map(s=>({key:s,name:s})),r.sensitive)}
      <p data-impact class="mg-sub" role="status"></p><div class="mg-last">${reason()}</div>`;
    const dlg=open(copy?"复制角色":key?"编辑角色":"新增角色",body,d=>{
      const rights={},scopes={},scope=val(d,"scope");
      const enabled=checked(d,"menu");
      if(!enabled.length)return fail("请至少勾选一个菜单。");
      Object.keys(c.menus).forEach((m,i)=>{
        if(enabled.includes(m)){
          rights[m]=c.menus[m].filter(op=>checked(d,"ops"+i).includes(op));
          if(val(d,"range"+i)&&val(d,"range"+i)!==scope)scopes[m]=val(d,"range"+i);
        }
      });
      save("role",{id:copy?"":key,name:val(d,"name"),desk:val(d,"desk"),scope,scopes,
        active:val(d,"active")==="yes",sensitive:checked(d,"sensitive"),rights},val(d,"reason"));
    },{size:"wide mg-role-config",hint:"保存模板不授予登录权限",submit:"保存角色"});
    const rows=[...dlg.querySelectorAll(".mg-perm-row")];
    const picker=dlg.querySelector("[name=findMenu]");
    picker.onkeydown=ev=>{if(ev.key==="Enter")ev.preventDefault();};
    picker.oninput=()=>{
      for(const row of rows)row.hidden=!searchMatch([row.dataset.menu,...c.menus[row.dataset.menu]].join(" "),picker.value);
      dlg.querySelector("[data-empty]").hidden=rows.some(row=>!row.hidden);
    };
    const affected=copy?0:people.filter(p=>p.roles.includes(key)).length;
    function refresh(){
      const scope=val(dlg,"scope");
      dlg.querySelector("[data-total]").textContent=checked(dlg,"menu").length+" / "+rows.length;
      const risks=[];
      if(checked(dlg,"sensitive").length)risks.push("可见敏感字段");
      for(const row of rows){
        const menu=row.querySelector("[name=menu]"), box=row.querySelector("fieldset");
        box.disabled=!menu.checked;
        const range=box.querySelector("select");
        range.options[0].textContent="默认 · "+scope;
        if(!box.disabled&&(range.value||scope)==="全公司")risks.push("全公司可见");
        if(!box.disabled&&[...box.querySelectorAll("input:checked")].some(x=>["导出","审批","冲正","配置权限","审核","发货"].includes(x.value)))risks.push("含关键操作");
      }
      const msg=dlg.querySelector("[data-impact]");
      msg.classList.toggle("mg-risk",!!risks.length);
      msg.textContent=[...new Set(risks),affected?`影响 ${affected} 人，已确认的权限需重审`:""].filter(Boolean).join(" · ");
    }
    dlg.addEventListener("change",refresh);refresh();
  }
  function bulkReview(ids) {
    const missing=ids.map(person).filter(x=>!x.job);
    const rows=ids.map(id=>person(id));
    const reviewed=rows.filter(x=>x.review==="已复核").length;
    const unknown=rows.some(x=>x.review==="暂无复核记录");
    const blocked=missing.length||unknown||reviewed===ids.length;
    open("批量复核",`<p class="mg-callout">${missing.length?`有 ${missing.length} 人缺少主岗位，请先补齐或取消选择。`:
      unknown?"缺少复核记录的员工需单独核实，并在编辑账号时填写复核依据。":blocked?"所选员工都已复核。":`请逐项核对姓名、部门和岗位。保存后将有 ${ids.length-reviewed} 人标记为已复核。`}</p>
      ${table(["姓名","部门","主岗位","复核状态"],rows.map(p=>`<tr><td>${e(p.name)}</td><td>${e(p.dept.full)}</td><td>${e(p.title||"待补充")}</td><td>${e(p.review)}</td></tr>`).join(""))}`,
      blocked?null:()=>save("accountEdit",{ids,patch:{review:"已复核"}}),{size:"wide",submit:"确认复核"});
  }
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
      <td>${link("编辑账号","edit",p.key)}</td></tr>`).join(""),"当前范围暂无员工");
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
    return panel(roles.filter(r=>searchMatch([r.name,entry(r),r.scope,...Object.keys(r.rights)].join(" "),query)),
      r=>`<div><b>${e(r.name)}</b><small>${e(r.active?entry(r)+" · "+r.scope:"已停用")}</small></div><span>${people.filter(p=>p.roles.includes(r.key)).length}</span>`,r=>{
      const rows=people.filter(p=>p.roles.includes(r.key));
      return heading(r.name,entry(r)+"　/　"+r.scope+"　/　"+rows.length+" 人",action("复制角色","copy",r.key)+primary("编辑角色","role",r.key))+
        `<p class="mg-callout">每个角色的数据范围独立。修改角色后，相关人员已确认的权限需重审。</p>
        <h3>菜单与操作</h3>${table(["可见菜单","允许操作","数据范围"],Object.entries(r.rights).map(([m,ops])=>`<tr><td>${e(m)}</td><td><div class="mg-tags">${["查看",...ops].map(s=>tag(s)).join("")}</div></td><td>${e(r.scopes?.[m]||r.scope)}</td></tr>`).join(""))}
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
    const add={tree:primary("新增部门","unit"),units:primary("新增部门","unit"),
      jobs:primary("新增岗位","job"),roles:primary("新增角色","role"),plans:primary("新建预排","plan")};
    if(["access","match","identity"].includes(section))return review.render(section==="access"?"verify":section);
    if(section==="accounts")return accounts.render();
    if(section==="business"){
      if(business&&data.business)return business.render();
      section="access";
      return review.render("verify");
    }
    const counts={tree:`${units.length} 个组织节点　·　${people.length} 人`,units:`${units.length} 个组织节点`,
      jobs:`${jobs.length} 个岗位`,roles:`${roles.length} 个角色`,log:`${data.history.length} 次变更`};
    const optionsBySection={log:{person:"员工",account:"账号准备",unit:"部门",job:"岗位",role:"角色",rule:"匹配规则",plan:"业务预排",businessGroup:"业务权限"}};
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
      null,{actions:action("编辑账号","edit",id)});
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
  function routeRights(cmd,key){
      const p=person(key);
      const target=p.profile.secondary?p.profile.identity.primary:key;
      hooks.navigate("access");
      // Route by section only. Resolve the employee by internal key, even for identical names.
      if(section==="access"){
        const control=find(`[data-mg="${cmd==="roles-for"?"assign":"ac-check"}"][data-key="${target}"]`);
        control?.scrollIntoView({block:"center"});control?.focus({preventScroll:true});control?.click();
      }
  }
  host.addEventListener("click",ev=>{
    const btn=ev.target.closest("[data-mg]");
    if(!btn||!data)return;
    const {mg:cmd,key}=btn.dataset;
    btn.closest(".staff-pop")?.hidePopover();
    if(cmd==="reload")return hooks.reload();
    if(saving)return;
    if(cmd==="stay"){btn.closest(".mg-error").hidden=true;return;}
    if(cmd==="dismiss"||cmd==="discard")return close(cmd==="discard");
    if(cmd==="undo")return undo();
    if(cmd==="new")return staffEditor([]);
    if(cmd==="goto")return hooks.navigate(key==="accounts"?"":key);
    if(cmd==="roles-for"||cmd==="verify-for")return routeRights(cmd,key);
    if(cmd==="assign")return assignRoles([key]);
    if(cmd.startsWith("bg-"))return business.handle(cmd.slice(3),key);
    if(cmd.startsWith("acct-")){
      if(editor?.dirty)return close();
      return accounts.handle(cmd.slice(5),key,btn);
    }
    if(cmd.startsWith("ac-"))return review.handle(cmd.slice(3),key,btn);
    if(cmd==="portrait")return staffEditor([key],"portrait");
    if(cmd==="edit")return staffEditor([key]);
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
  return {attach,reset,render,get section(){return section;},
    pauseEditor(){
      detachEditor();accounts.pause();business?.pause();
      const picker=find(".mg-person-picker");
      if(picker){picker.close();picker.remove();}
      if(currentDialog){currentDialog.close();currentDialog.remove();}
    },
    restoreEditor(){
      business?.restore();
      if(accountEditor)showEditor();
      if(currentDialog){host.append(currentDialog);currentDialog.showModal();}
    },
    go(key){
      if(section==="business")business?.reset();
      endEditor();close(true);query=viewFilter=focusKey=orgFilter="";
      review.clear();accounts.attach();
      section=Object.hasOwn(sections,key)?key:"accounts";
    },
    get title(){return section==="business"&&business?.visible?"报价管理":sections[section];},
    get holdPreview(){return !!business?.holdPreview;},get dirty(){return !!(accountEditor?.dirty||editor?.dirty||business?.dirty);},get busy(){return saving||!!business?.busy;}};
};

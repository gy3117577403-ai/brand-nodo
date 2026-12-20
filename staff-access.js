/* Local-only organization review. No user input is persisted outside the staff service. */
window.NodoStaffAccess = function(host,tools) {
  "use strict";
  const {context,person,e,identity,action,primary,link,tag,open,save,submit,header,
    reason,select,field,items,values,val,search,searchMatch,empty,facts,table,list,edit,fail}=tools;
  const find=s=>host.querySelector(s);
  const tabs={identity:"身份核对",match:"岗位匹配",verify:"权限核验"};
  const filters={
    identity:{all:"全部",special:"专项核对",same:"同名待核",vacant:"缺岗位",unknown:"缺复核记录",
      number:"缺工号",manager:"缺主管",group:"缺办理组",review:"待复核",linked:"兼任档案"},
    match:{all:"全部",todo:"待处理",bulk:"可批量采纳",single:"逐人核对",manual:"人工选择",blocked:"需先处理",done:"已配置"},
    verify:{all:"全部",draft:"角色草案",missing:"待分配",limited:"限期或限范围",pending:"待补齐",ready:"待确认",approved:"已确认",stale:"需重审",revoked:"已撤回"}
  };
  const statusFilter={"待补齐":"pending","待确认":"ready","已确认":"approved","需重审":"stale","已撤回":"revoked"};
  let tab="identity",dept="",query="",filter="all",selected=new Set(),rows=[],scroll=0;
  const ruleFor=p=>p.dept.key+"/"+p.job;
  const names=ids=>list(ids.map(i=>context().data.proposals[i]?.name));
  const status=a=>tag(a.status,a.approved?"good":a.status==="待补齐"?"muted":"warm");
  const hasIdentity=p=>p.profile.identity.ids;
  const label=p=>p.name+"，"+p.dept.full+(p.title?"，"+p.title:"");
  const none=p=>p.profile.special.length?"请先核实档案":"人工选择";
  const reviewButton=(title,cmd,p,major=false)=>(major?primary:action)(title,"ac-"+cmd,p.key);
  function clear() {
    dept=query="";filter="all";tab="identity";selected.clear();rows=[];scroll=0;
  }
  function attach() {
    scroll=find(".ac-grid")?.scrollTop||0;
    selected.clear();
    if(!context().units.some(u=>u.key===dept))dept="";
  }
  function relation(p) {
    const a=p.profile, id=a.identity;
    if(!id.ids)return "";
    return !id.primary?"同名待核":id.primary==="distinct"?"已区分":a.secondary?"兼任档案":"主档案";
  }
  function summary(p) {
    const a=p.profile;
    return `<div class="ac-mini">${status(a)}${link("核验权限","ac-check",p.key)}${hasIdentity(p)?link("核对同名","ac-same",p.key):""}</div>
      ${a.issues.length?`<p class="mg-sub">${e(list(a.issues))}</p>`:""}`;
  }
  function type(p){
    const m=p.profile.match;
    if(p.profile.approved&&!m.add.length)return "done";
    if(m.blocks.length)return "blocked";
    if(!m.add.length)return m.suggestions.length||p.roles.length?"done":"manual";
    return m.bulk?"bulk":"single";
  }
  function include(p,key) {
    if(key==="all")return true;
    const a=p.profile;
    if(tab==="match")return key==="todo"?type(p)!=="done"&&p.active&&!a.secondary:type(p)===key;
    if(tab==="verify"&&key==="draft")return p.roles.length&&a.status==="待补齐";
    if(tab==="verify"&&key==="missing")return !p.roles.length&&!a.secondary&&p.active;
    if(tab==="verify"&&key==="limited")return Object.keys(context().data.roleLimits[p.key]||{}).length;
    if(tab==="verify")return statusFilter[a.status]===key;
    return {special:a.special.length,same:a.identity.ids&&!a.identity.primary,vacant:!p.job,
      unknown:p.review==="暂无复核记录",number:!p.number&&!a.secondary,manager:!p.manager&&!p.head&&!a.secondary,
      group:!p.group&&!a.secondary,review:p.review==="待复核",linked:a.secondary}[key];
  }
  function filtered() {
    return context().people.filter(p=>(!dept||p.dept.path.some(u=>u.key===dept))&&
      searchMatch([p.search,p.group,names(p.roles),names(p.profile.match.suggestions),person(p.manager)?.name,
        ...p.profile.issues].join(" "),query.normalize("NFKC")));
  }
  function card(p) {
    return `<div class="ac-name">${identity(p)}<div><b>${e(p.name)}</b>${relation(p)?tag(relation(p),!p.profile.identity.primary?"warm":""):""}
      ${p.number?`<small>${e(p.number)}</small>`:""}</div></div>`;
  }
  function heading(p) {
    return `<div class="ac-profile">${card(p)}<div>${e(p.dept.full)}<small>${e(p.title||"岗位待补充")}${p.extra.length?"，兼任"+e(list(p.extra.map(j=>context().data.jobs[j]?.name))):""}</small></div></div>`;
  }
  const col=(title,content,cls="")=>`<td data-label="${e(title)}" class="${cls}">${content}</td>`;
  function cells(p) {
    const a=p.profile,m=a.match;
    const post=col("部门与岗位",`<span title="${e(p.dept.full)}">${e(p.dept.name)}</span><small>${e(p.title||"岗位待补充")}${p.extra.length?"　+"+p.extra.length:""}</small>`);
    if(tab==="identity"){
      const same=a.identity.ids&&!a.identity.primary;
      const pending=a.special.filter(s=>s!=="同名待核对");
      return post+col("直属主管 / 办理组",`${e(person(p.manager)?.name||(p.head?"无直属主管":"未指定"))}<small>${e(p.group||"未配置")}</small>`)
        +col("核对进度",`<div class="ac-flags">${p.active?tag(p.review,p.review==="已复核"?"good":"muted"):tag(p.status)}
        ${pending.filter(x=>x!=="缺复核记录").map(v=>tag(v,"warm")).join("")}</div>
        <small>${a.secondary?"权限随主档案维护":e(same?"核对身份后再确认权限":p.review==="暂无复核记录"?"需补充复核依据":pending.length?"先补充任职信息":a.issues.length?list(a.issues.filter(s=>s!==p.review).slice(0,2)):"资料已齐全")}</small>`)
        +col("操作",`${hasIdentity(p)?link(same?"核对同名":"身份关系","ac-same",p.key):""}${link("编辑账号","edit",p.key)}`,"ac-links");
    }
    if(tab==="match"){
      return post+col("建议角色",`<b>${e(m.suggestions.length?names(m.suggestions):m.reasons.length?"暂无建议":none(p))}</b>
        <small>${p.roles.length?"已有 "+e(names(p.roles)):Object.hasOwn(context().data.rules,ruleFor(p))?"指定规则":"当前未分配"}</small>`)
        +col("处理方式",tag(filters.match[type(p)],m.bulk||type(p)==="done"?"good":type(p)==="manual"?"muted":"warm")
        +`<small>${e(m.blocks[0]||m.alerts[0]||m.reasons[0]?.why||"")}</small>`)
        +col("操作",`${a.secondary?link("查看主档","ac-check",a.identity.primary):
          a.special.includes("同名待核对")?link("核对同名","ac-same",p.key):
          a.special.length?link("编辑账号","edit",p.key):
          type(p)==="manual"?link("分配角色","assign",p.key):
          type(p)==="done"?link("核验权限","ac-check",p.key):p.job?link("规则","ac-rule",p.key):""}${link("查看建议","ac-suggest",p.key)}`,"ac-links");
    }
    const draft=p.roles.length&&a.status==="待补齐";
    const limits=context().data.roleLimits[p.key]||{};
    const until=Object.values(limits).map(x=>x.until).filter(Boolean).sort()[0];
    const note=until?(until<context().data.today?"已到期 · ":"截至 ")+until:
      Object.keys(limits).length?"已限制范围":"";
    return post+col("当前角色",p.roles.length?e(names(p.roles))+(note?`<small>${e(note)}</small>`:""):
      `<span class="mg-sub">${e(m.blocks[0]||(m.suggestions.length?"建议 · "+names(m.suggestions):"人工选择"))}</span>`)+
      col("权限状态",draft?tag("角色草案","muted"):!p.roles.length&&a.status==="待补齐"?tag("待分配"):status(a))+
      col("操作",`${a.secondary?link("查看主档","ac-check",a.identity.primary):link("分配角色","assign",p.key)+link("核验权限","ac-check",p.key)}`,"ac-links");
  }
  const eligible=p=>tab==="verify"?!p.profile.secondary:tab==="identity"?p.active&&!p.profile.special.length&&!p.profile.secondary:p.profile.match.bulk;
  function draw() {
    const base=filtered();
    rows=base.filter(p=>include(p,filter));
    const pickable=rows.filter(eligible);
    const count=pickable.length;
    const all=find(".ac-filters");
    const left=all.scrollLeft;
    const totals=Object.entries(filters[tab]).map(([k,t])=>[k,t,base.filter(p=>include(p,k)).length]);
    const choices=totals.filter(([k,,count])=>tab==="identity"||k==="all"||k===filter||count>0&&!(tab==="verify"&&k==="pending"&&count===base.length));
    all.innerHTML=choices.map(([k,t,count])=>`<button type="button" data-mg="ac-filter" data-key="${k}"
      aria-pressed="${filter===k}">${t}<span>${count}</span></button>`).join("");
    all.scrollLeft=left;
    find(".ac-picker").innerHTML=choices.map(([k,t,count])=>
      `<option value="${k}" ${filter===k?"selected":""}>${t}　${count}</option>`).join("");
    const labels=["员工","部门与岗位",...(tab==="match"?["建议角色","处理方式"]:tab==="identity"?["直属主管 / 办理组","核对进度"]:["当前角色","权限状态"]),"操作"];
    const box=(p)=>`<input type="checkbox" ${p?`data-ac-row="${p.key}" aria-label="选择${e(label(p))}" ${eligible(p)?"":"disabled title='需逐人处理或无新增建议'"}`:
      `data-ac-all aria-label="选择筛选内可批量处理的档案" ${count?"":"disabled"}`}>`;
    find(".ac-grid").innerHTML=rows.length?`<table aria-label="${tabs[tab]}"><thead><tr>${labels.map((s,i)=>`<th>${i===0?box(null):""}${s}</th>`).join("")}</tr></thead>
      <tbody>${rows.map(p=>`<tr ${tab==="verify"?"data-permission-row":""}><td><div class="ac-who">${box(p)}${card(p)}</div></td>${cells(p)}</tr>`).join("")}</tbody></table>`:
      empty("当前筛选下没有档案",link("清除筛选","ac-reset"));
    selection();
    find(".ac-grid").scrollTop=scroll;
  }
  function selection(){
    const multi=tab==="match", pickable=rows.filter(eligible);
    const head=find("[data-ac-all]");
    if(head){
      head.checked=!!selected.size&&selected.size===pickable.length;
      head.indeterminate=!!selected.size&&!head.checked;
      host.querySelectorAll("[data-ac-row]").forEach(el=>{
        el.checked=selected.has(el.dataset.acRow);el.closest("tr").classList.toggle("ac-selected",el.checked);
      });
    }
    if(tab==="verify"){
      find(".ac-foot").innerHTML=`<span role="status">共 ${rows.length} 人${selected.size?"，已选 "+selected.size+" 人":""}</span><div>
        ${selected.size?link("取消选择","ac-none")+primary("分配角色","ac-assign"):dept||query||filter!=="all"?link("清除筛选","ac-reset"):""}</div>`;
      return;
    }
    find(".ac-foot").innerHTML=`<span role="status">共 ${rows.length} 份档案${multi?`，可批量采纳 ${pickable.length} 份`:selected.size?"，已选 "+selected.size+" 份":""}</span>
       ${multi?`<div>${selected.size?link("取消选择","ac-none"):link("选择可批量项","ac-all")}
         <button type="button" class="sd-button mg-primary" data-mg="ac-batch" ${selected.size?"":"disabled"}>核对所选（${selected.size}）</button></div>`:
       selected.size?`<div>${link("取消选择","ac-none")}${action("调整任职","ac-edit")}${primary("批量复核","ac-review")}</div>`:
       `<div>${tab==="identity"&&pickable.length?link("选择常规档案","ac-all"):""}${link("清除筛选","ac-reset")}</div>`}`;
  }
  function render(mode=tab){
    if(tab!==mode){filter="all";query=dept="";selected.clear();scroll=0;}
    tab=mode;
    const {units}=context();
    const deptList=units.filter(u=>u.parent!==null).map(u=>({key:u.key,name:u.full}));
    const business=window.NodoBusinessGroups&&context().data.business?action("业务权限","goto","business"):"";
    const tools=tab==="verify"?action("岗位建议","goto","match")+action("角色模板","goto","roles")+business:"";
    host.innerHTML=`<div class="sd-wrap">${header(tools)}<section class="sd-panel mg-layout ac-page">
      <div class="ac-tools"><div class="ac-find">${search("搜索员工、岗位或角色",query,"acSearch")}
        ${select("acDept",deptList,dept,"全部部门",'aria-label="按部门筛选"')}</div></div>
      <div class="ac-filters" role="group" aria-label="按状态筛选"></div>
      <select class="ac-picker" name="acFilter" aria-label="按状态筛选"></select>
      <div class="ac-grid" tabindex="0" aria-label="${tabs[tab]}列表"></div><div class="ac-foot"></div>
      </section></div>`;
    draw();
  }

  function same(p) {
    const {ids,primary:prior}=p.profile.identity;
    const group=ids.map(person);
    const choices=[{name:"暂不判断，继续核对",key:""},{name:"同名不同人，各自保留工号",key:"distinct"},
      ...group.map((r,i)=>({key:r.key,name:"同一人兼任，以第 "+(i+1)+" 份档案为主 · "+r.dept.full+" / "+(r.title||"岗位未填"),disabled:!r.active}))];
    const dialog=open("核对同名身份",`<p class="mg-callout">保留全部来源档案。兼任关系只使用主档案的工号和权限，不合并已有授权。</p>
      ${group.map((r,i)=>`<article class="ac-pair"><b>${i+1}</b><div>${heading(r)}<p class="mg-sub">${e(r.status)}　${e(r.review)}　${e(names(r.roles))}</p></div></article>`).join("")}
      <div class="mg-fields">${field("核对结论",select("primary",choices,prior),true)}
        <div class="ac-explain mg-wide" role="status"></div>${reason(true)}</div>`,
      d=>save("identity",{id:p.key,primary:val(d,"primary")},val(d,"reason")),
      {size:"wide",submit:"保存结论",hint:"请勿记录身份证号码"});
    const update=()=>{
      const next=val(dialog,"primary");
      const message=next==="distinct"?group.some(r=>!r.number)?"请先在员工档案中分别补齐不同的正式工号。":"":
        next&&group.some(r=>r.key!==next&&(r.number||r.roles.length))?"其他档案已配置工号或角色，请先核实并处理。":"";
      dialog.querySelector(".ac-explain").textContent=message||(next?"更改结论后需重新核对相关权限。":"未核实的同名员工无法确认权限。");
      dialog.querySelector("[type=submit]").disabled=!!message||prior===next;
    };
    dialog.querySelector("[name=primary]").onchange=update;update();
  }
  function roleScope(role) {
    return `<div class="ac-scope"><b>${e(role.name)}</b>${tag(role.scope)}
      <p>${e(tools.entry(role))}　${e(Object.entries(role.rights).map(([menu,ops])=>menu+(role.scopes?.[menu]?" · "+role.scopes[menu]:"")+"（"+["查看",...ops].join("、")+"）").join("，"))}</p>
      <small>敏感字段　${e(role.sensitive.length?list(role.sensitive):"全部隐藏")}</small></div>`;
  }
  function rule(p) {
    const {data,people}=context();
    const current=data.rules[ruleFor(p)]??"auto";
    const count=people.filter(q=>q.dept===p.dept&&(q.job===p.job||q.extra.includes(p.job))).length;
    const choices=[{key:"auto",name:"默认匹配"},{key:"",name:"人工选择，不建议角色"},
      ...values(data.proposals).filter(r=>r.active||r.key===current).map(r=>({...r,name:r.name+(data.roles[r.key]?"":"（待添加）")}))];
    const dialog=open("调整匹配规则",`<p class="mg-callout">只影响本部门该岗位的 ${count} 份档案。下级部门、已配置角色和已确认权限不变。</p>
      ${facts([["直属部门",p.dept.full],["岗位",p.title]])}
      <div class="mg-fields mg-last">${field("建议角色",select("proposed",choices,current),true)}
      <div class="ac-rule mg-wide"></div>${reason(true)}</div>`,d=>save("rule",{department:p.dept.key,job:p.job,role:val(d,"proposed")},val(d,"reason")),
      {submit:"保存规则"});
    const update=()=>{
      const key=val(dialog,"proposed"),r=data.proposals[key];
      dialog.querySelector(".ac-rule").innerHTML=r?roleScope(r):"";
      dialog.querySelector("[type=submit]").disabled=key===current;
    };
    dialog.querySelector("select").onchange=update;update();
  }
  const notes=arr=>arr.length?`<p class="mg-callout">${e(arr.join("。"))}</p>`:"";
  function adopt(group) {
    const {data}=context(),single=group.length===1,p=group[0],m=p.profile.match;
    const ready=!!m.add.length&&!m.blocks.length;
    const entries=group.map(v=>[v.key,v.profile.match.add]);
    const distinct=[...new Set(entries.flatMap(([,r])=>r))];
    const targets=group.map(v=>`<tr><td>${e(v.name)}</td><td>${e(v.dept.full)}<small>${e(v.title)}</small></td><td>${e(names(v.profile.match.add))}</td></tr>`).join("");
    const body=single?`${heading(p)}
      <h3>匹配依据</h3>${m.reasons.length?m.reasons.map(r=>`<div class="ac-reason"><div>${e(r.department)} / ${e(r.job)}<small>${e(r.why)}</small></div>
      <b>${r.role?e(data.proposals[r.role].name):"不自动匹配"}</b></div>`).join(""):notes(["请先补齐主岗位"])}
      ${facts([["保留角色",names(p.roles)],["建议追加",names(m.add)]])}${notes([...m.blocks,...m.alerts])}`:
      `<p class="mg-callout">将为 ${group.length} 份档案追加角色，原有任职和复核状态不变。不会确认权限或开通账号。</p>
      ${table(["员工","部门与岗位","建议追加"],targets)}`;
    const scope=distinct.map(key=>roleScope(data.proposals[key])).join("");
    const sub=ready?d=>save("adopt",{ids:group.map(r=>r.key),proposals:Object.fromEntries(entries)},val(d,"reason")):null;
    open(single?"岗位建议":"核对批量建议",body+(scope?`<h3>追加后的权限范围</h3>${scope}`:"")+
      (ready?`<div class="mg-fields mg-last">${reason(!m.bulk)}</div>`:""),sub,{size:"wide",
      actions:single?action("编辑账号","edit",p.key):"",hint:ready?"只追加角色，个人账号未开通":"保留现有配置",
      submit:single?"采纳建议":"采纳 "+group.length+" 份建议"});
  }
  function restrictions(p){
    const {data}=context();
    const entries=Object.entries(data.roleLimits[p.key]||{}).map(([rid,v])=>{
      const order=data.catalog.sources.order.find(o=>o.id===v.project&&o.team===p.group);
      return [data.roles[rid].name,[v.project?order?.name||"原项目已失效":"",v.taskOnly?"仅限获派任务":"",
        v.until?"截至 "+v.until:""].filter(Boolean).join(" · ")];
    });
    return entries.length?facts(entries):"";
  }
  function commit(p,mode) {
    const revoke=mode==="revoke",a=p.profile;
    const title=revoke?"撤回岗位权限":"确认岗位权限";
    open(title,heading(p)+notes(revoke?["撤回后，关联的在办预排需重新核对，原角色配置保留。"]:
      ["仅确认这份档案的权限方案，个人账号仍未开通。",...a.warnings])+
      facts([["主管",person(p.manager)?.name||(p.head?"无直属主管":"未配置")],["办理组",p.group],["正式工号",p.number]])+
      p.roles.map(k=>roleScope(context().data.roles[k])).join("")+restrictions(p)+
      `<div class="mg-fields mg-last">${reason(true)}</div>`,d=>save("authorize",{id:p.key,mode,stamp:a.stamp},val(d,"reason")),
      {size:"wide",submit:revoke?"确认撤回":"确认权限",hint:"记录本次操作与原因"});
  }
  function check(p) {
    const {data}=context();
    const a=p.profile,canConfirm=!a.approved&&!a.issues.length&&!a.expired.length,canRevoke=a.approved||a.status==="需重审";
    const dialog=open("权限核验",heading(p)+`<div class="ac-mini">${status(a)}<span>个人账号未开通</span></div>
      ${notes(a.issues.length?["请先补齐或核实以下内容",list(a.issues)]:a.warnings)}
      ${restrictions(p)}
      ${tools.projectPicker(p)}
      <div class="mg-fields">${field("核验场景",select("acCase",items(data.cases),"mine"))}
        ${field("办理组",`<span class="ac-context">${e(p.group?p.group+(p.team?"　个人指定":"　部门继承"):"未配置")}</span>`)}</div>
      <details class="ac-record"><summary>按业务单据核验</summary>
        <div class="mg-fields">${field("单据类型",select("acKind",items({order:"订单",quote:"报价",customer:"客户"}),"order"))}
        ${field("业务单据",'<select name="acRef"></select>')}</div><div data-decision role="status"></div></details>
      <div data-ac-result aria-live="polite"></div>`,null,{
      size:"wide",actions:action("编辑账号","edit",p.key)+(canRevoke?reviewButton("撤回权限","revoke",p):"")+
        (canConfirm?reviewButton("确认权限","confirm",p,true):"")});
    let seq=0,decisionId=0;
    const kind=dialog.querySelector("[name=acKind]"),target=dialog.querySelector("[name=acRef]");
    const decision=dialog.querySelector("[data-decision]");
    kind.onchange=()=>{
      decisionId++;decision.replaceChildren();
      const list=data.catalog.sources[kind.value];
      target.replaceChildren(new Option(list.length?"选择单据":"暂无可核验记录",""),...list.map(x=>new Option(x.name,x.id)));
      target.disabled=!list.length;
    };
    kind.onchange();
    target.onchange=async()=>{
      const n=++decisionId;
      decision.textContent="";
      if(!target.value)return;
      decision.textContent="正在读取业务归属…";
      try {
        const r=await submit({revision:data.revision,action:"businessCheck",data:{id:p.key,kind:kind.value,ref:target.value}});
        if(!r||n!==decisionId||!dialog.open)return;
        decision.innerHTML=`<p class="mg-sub">${r.linked?"":"尚未绑定个人账号，不视为单据负责人或获派人。"}${r.sameTeam?"同一办理组。":p.group?"办理组不同。":"尚未分配办理组。"}以下仅核对权限范围。</p>`+
          (r.items.length?facts(r.items.map(x=>[x.menu,x.visible?["查看",...x.actions].join("、")+(x.fields.length?" · 可见"+list(x.fields):""):"无权访问"])):empty("该角色没有相关菜单"));
      }catch(err){if(n===decisionId&&dialog.open)decision.textContent=err.message;}
    };
    const result=dialog.querySelector("[data-ac-result]");
    const show=async()=>{
      const index=++seq;
      result.innerHTML='<div class="ac-checking">正在核验权限…</div>';
      try{
        const r=await submit({revision:data.revision,action:"verify",data:{id:p.key,case:val(dialog,"acCase"),project:val(dialog,"checkProject")||undefined}});
        if(!r||index!==seq||dialog!==tools.dialog()||!dialog.open)return;
        const menus=r.confirmed?r.active:r.draft;
        const fields=ops=>e(ops.sensitive.length?list(ops.sensitive):"全部隐藏");
        const entries=menus.map(v=>`<details class="ac-menu">
          <summary><b>${e(v.menu)}</b><span>${e(["查看",...v.actions].join("、"))}</span><small>${fields(v)}</small></summary>
          <div>${v.operations.map(op=>`<div class="ac-op">
            <span>${e(op.op)}</span><span>${op.roles.map(id=>e(data.proposals[id].name+" / "+(data.proposals[id].scopes?.[v.menu]||data.proposals[id].scope))).join("<br>")}</span>
            <span>${fields(op)}</span></div>`).join("")}</div>
        </details>`).join("");
        const tasks=r.tasks.map(t=>`<li>${e(t.flow)}　${e(t.step)}　${e(t.due||"未定日期")}</li>`).join("");
        const desks=list([...new Set(menus.flatMap(m=>m.roles.map(k=>data.entries[k])))]);
        const configured=[...new Set(r.roles.flatMap(k=>Object.keys(data.proposals[k].rights)))];
        const hidden=configured.filter(k=>!menus.some(v=>v.menu===k));
        result.innerHTML=`<h3>${r.confirmed?"已确认权限":r.suggested?"建议角色推演":"角色草案推演"}</h3>
          <p class="mg-sub">${r.confirmed?"按当前权限方案核验。":"尚无已生效的员工授权。以下只展示假设结果。"}${menus.length?"建议入口　"+e(desks):""}</p>
          ${entries?`<p class="mg-sub">展开菜单可逐项核对操作来源、数据范围和可用字段。</p>
            <div class="ac-head"><span>可见菜单</span><span>允许操作</span><span>查看时可见的敏感字段</span></div>
            ${entries}`:empty("该场景没有可用菜单")}
          ${hidden.length?`<p class="mg-sub">范围外隐藏　${e(list(hidden))}</p>`:""}
          ${tasks?`<h3>获派的当前预排节点</h3><ul>${tasks}</ul>`:""}
          <p class="ac-fine">获派场景按已指派该任务核验。正式办理还需满足单据状态、同组和任务指派条件。</p>`;
      }catch(err){
        if(index===seq&&dialog===tools.dialog()&&dialog.open){
          result.textContent="";fail(err.message||"核验失败，请刷新后重试。");
          dialog.querySelectorAll("[data-mg=ac-confirm],[data-mg=ac-revoke]").forEach(el=>el.disabled=true);
        }
      }
    };
    dialog.querySelector("[name=acCase]").onchange=show;
    dialog.querySelector("[name=checkProject]")?.addEventListener("change",show);show();
  }
  function handle(cmd,key) {
    const p=person(key);
    if(cmd==="assign"&&selected.size)return tools.assignRoles([...selected]);
    if(cmd==="same")return same(p);
    if(cmd==="check")return check(p);
    if(cmd==="confirm"||cmd==="revoke")return commit(p,cmd);
    if(cmd==="rule")return rule(p);
    if(cmd==="suggest")return adopt([p]);
    if(cmd==="batch"&&selected.size)return adopt(rows.filter(q=>selected.has(q.key)));
    if(cmd==="review"&&selected.size)return tools.bulkReview([...selected]);
    if(cmd==="edit"&&selected.size)return edit([...selected]);
    if(cmd==="all"||cmd==="none"){
      selected=new Set(cmd==="all"?rows.filter(eligible).map(q=>q.key):[]);
      selection();find("[data-mg=ac-batch]:enabled,[data-mg=ac-edit],[data-mg=ac-all]")?.focus();return;
    }
    if(cmd==="reset"||cmd==="filter"){
      if(cmd==="reset")dept=query="";
      filter=cmd==="filter"?key:"all";
      scroll=0;selected.clear();
      if(cmd==="filter")draw();else render();
      find(cmd==="filter"?".ac-filters [aria-pressed=true]":"[name=acSearch]")?.focus({preventScroll:true});
    }
  }
  host.addEventListener("click",ev=>{
    if(ev.target.closest("input,button,dialog")||window.getSelection()?.toString())return;
    const editButton=ev.target.closest("[data-permission-row]")?.querySelector(".ac-links button");
    if(editButton){editButton.focus({preventScroll:true});editButton.click();}
  });
  host.addEventListener("input",ev=>{
    if(ev.target.name==="acSearch"){
      query=ev.target.value;scroll=0;selected.clear();draw();
    }
  });
  host.addEventListener("change",ev=>{
    const el=ev.target;
    if(el.name==="acFilter"){
      filter=el.value;scroll=0;selected.clear();draw();
    }else if(el.name==="acDept"){
      dept=el.value;scroll=0;selected.clear();draw();
    }else if(el.hasAttribute("data-ac-all")){
      selected=new Set(el.checked?rows.filter(eligible).map(q=>q.key):[]);selection();
    }else if(el.dataset.acRow){
      if(el.checked)selected.add(el.dataset.acRow);else selected.delete(el.dataset.acRow);
      selection();
    }
  });
  return {clear,attach,render,summary,handle};
};

/* Personal account preparation only. Selection and rehearsal are local to this view. */
window.NodoStaffAccounts = function(host,tools) {
  "use strict";
  const {context,person,identity,icon,e,open,save,submit,header,history,action,link,primary,
    field,select,searchMatch,empty,facts,list,tag,items,reason,val,fail}=tools;
  const find=s=>host.querySelector(s);
  const check=p=>context().data.accountChecks[p.key];
  const role=id=>context().data.proposals[id];
  const names=ids=>list(ids.map(id=>role(id)?.name));
  const proposed=p=>check(p).suggested?check(p).roles:[];
  const states=["全部员工","资料待完善","权限待确认","具备开通条件","暂不办理","待激活","已启用","已停用"];
  const flags={
    review:["待核对",p=>p.review!=="已复核"],approved:["已复核",p=>p.review==="已复核"],
    unknown:["暂无复核记录",p=>p.review==="暂无复核记录"],vacant:["岗位未填",p=>!p.job],
    identity:["同名待核",p=>p.profile.special.includes("同名待核对")],
    number:["工号待处理",p=>!!check(p).loginIssue&&!p.profile.secondary],manager:["未配置主管",p=>!p.manager&&!p.head],
    group:["未配置办理组",p=>!p.group],role:["未配置角色",p=>!p.roles.length],inactive:["非在职",p=>!p.active],
    multiple:["兼岗与多角色",p=>check(p).concurrent],sensitive:["含敏感权限",p=>check(p).guarded],
    staged:["已保存准备",p=>check(p).prepared],stale:["准备已失效",p=>check(p).hasDraft&&!check(p).prepared]
  };
  const defaults=()=>({dept:"",job:"",role:"",flag:"",query:"",state:states[0]});
  let filter=defaults(),page=1,size=20,rows=[],visible=[],selected=new Set(),scroll=0;
  function clear(){
    pause();sort="";direction=1;filter=defaults();page=1;size=20;rows=[];visible=[];selected.clear();scroll=0;
  }
  function attach(){
    pause();scroll=find(".aa-page .ac-grid")?.scrollTop??scroll;
    selected.clear();rows=[];visible=[];
  }
  function subset(){
    return context().people.filter(p=>
      (!filter.dept||p.dept.path.some(u=>u.key===filter.dept))&&
      (!filter.job||p.job===filter.job||p.extra.includes(filter.job))&&
      (!filter.role||p.roles.includes(filter.role)||proposed(p).some(k=>"suggest:"+k===filter.role))&&
      (!filter.flag||flags[filter.flag][1](p))&&
      searchMatch([p.search,p.group,names(p.roles),names(check(p).roles),check(p).entry].join(" "),filter.query.normalize("NFKC")));
  }
  const status=p=>context().data.personalAccounts[p.key]?.status||check(p).status;
  const accountStatus=p=>context().data.personalAccounts[p.key]?.status||"未开通";
  const tone=s=>s==="具备开通条件"||s==="已启用"?"good":s==="权限待确认"?"warm":"muted";
  const who=p=>`<div class="ac-name">${identity(p)}<div><b>${e(p.name)}</b>${p.profile.secondary?tag("兼任"):p.same?tag("同名"):""}
    <small>${e(p.number||"工号待核")}</small></div></div>`;
  const collator=new Intl.Collator("zh-CN",{numeric:true});
  let sort="",direction=1,unmountSearch;
  const pause=()=>{unmountSearch?.();unmountSearch=null;};
  const columns={name:"员工",number:"工号",dept:"所属部门",title:"岗位"};
  const order=(p,key)=>key==="dept"?p.dept.full:p[key]||"";
  function row(p,number){
    const a=check(p);
    const hint=!p.active?tag(p.status):p.profile.secondary?tag("兼任"):p.same?tag("同名"):a.prepared?
      tag("已准备","good"):a.hasDraft?tag("准备失效","warm"):"";
    const label=e(p.name)+"，"+e(p.dept.full);
    return `<tr data-employee="${p.key}">
      <td><div class="ac-who"><input type="checkbox" data-aa-id="${p.key}" aria-label="选择${label}">
      <button type="button" class="aa-picture" data-mg="portrait" data-key="${p.key}" aria-label="更换${label}的头像">${identity(p,36)}
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3 7h4l2-3h6l2 3h4v13H3Z"/><circle cx="12" cy="13" r="4"/></svg></button>
      <button type="button" class="aa-id" data-mg="edit" data-key="${p.key}" aria-label="编辑${label}的账号"><b>${e(p.name)}</b>${hint}${icon("edit")}</button></div></td>
      ${number?`<td data-label="工号" class="aa-code">${e(p.number||"—")}</td>`:""}
      <td data-label="部门" title="${e(p.dept.full)}">${e(p.dept.full)}</td>
      <td data-label="岗位">${e(p.title||"—")}${p.extra.length?`<span class="aa-extra" title="${e(list(p.extra.map(k=>context().data.jobs[k]?.name)))}">+${p.extra.length}</span>`:""}</td>
      ${Object.keys(context().data.personalAccounts).length?`<td data-label="账号状态">${tag(accountStatus(p),tone(accountStatus(p)))}</td>
      <td data-label="最近登录">${e(context().data.personalAccounts[p.key]?.lastLogin||"—")}</td>`:""}
      <td><button type="button" class="sd-icon" popovertarget="more-${p.key}" aria-label="${label}的更多操作">
        <svg viewBox="0 0 20 20" width="18" height="18" fill="currentColor" aria-hidden="true"><circle r="1.6" cx="4" cy="10"/><circle r="1.6" cx="10" cy="10"/><circle r="1.6" cx="16" cy="10"/></svg></button>
        <div id="more-${p.key}" popover="auto" class="staff-pop staff-menu">${link("管理权限","roles-for",p.key)}${link("开通检查","acct-detail",p.key)}
        ${a.roles.length?link("开通预演","acct-preview",p.key):""}${link("业务关系","acct-relations",p.key)}${link("变更记录","acct-history",p.key)}</div></td>
      </tr>`;
  }
  function draw(){
    const base=subset();
    rows=base.filter(p=>filter.state===states[0]||status(p)===filter.state);
    if(sort)rows.sort((a,b)=>direction*collator.compare(order(a,sort),order(b,sort)));
    const pages=Math.max(1,Math.ceil(rows.length/size));
    page=Math.min(Math.max(1,page),pages);
    const start=(page-1)*size;
    visible=rows.slice(start,start+size);
    const grid=find(".aa-page .ac-grid");
    const number=context().people.some(p=>p.number);
    const hasLogins=Object.keys(context().data.personalAccounts).length>0;
    const keys=Object.keys(columns).filter(k=>k!=="number"||number);
    const filters=Object.keys(filter).filter(k=>filter[k]!==defaults()[k]);
    const count=filters.filter(k=>k!=="query"&&k!=="dept").length;
    find(".aa-reset").hidden=!filters.length;
    find(".aa-count").textContent=count?" "+count:"";
    const state=find("[data-aa-filter=state]");
    state.innerHTML=tools.options(states.map((key,i)=>({key,name:key+" "+(i?base.filter(p=>status(p)===key).length:base.length)})),filter.state);
    grid.innerHTML=rows.length?`<table aria-label="员工账号名单"><thead><tr>
      ${keys.map(key=>`<th aria-sort="${key!==sort?"none":direction===1?"ascending":"descending"}">
      ${key==="name"?'<input type="checkbox" data-aa-all aria-label="选择本页员工">':""}<button type="button" data-mg="acct-sort" data-key="${key}">${columns[key]}${icon(key!==sort?"sort":direction===1?"up":"down")}</button></th>`).join("")}
      ${hasLogins?"<th>账号状态</th><th>最近登录</th>":""}
      <th aria-label="更多操作"></th>
      </tr></thead><tbody>${visible.map(p=>row(p,number)).join("")}</tbody></table>`:
      empty(["待激活","已启用","已停用"].includes(filter.state)?"暂无"+filter.state+"的个人账号":"没有符合条件的员工",
        filters.length?link("清除筛选","acct-reset"):primary("新增员工","new"));
    grid.scrollTop=scroll;
    find(".aa-pages").innerHTML=`${select("aaSize",[20,50,100].map(n=>({key:String(n),name:"每页 "+n+" 人"})),String(size),null,'aria-label="每页人数"')}
      <button type="button" class="sd-icon" data-mg="acct-prev" aria-label="上一页" ${page<=1?"disabled":""}>${icon("left")}</button>
      <span>${page} / ${pages}</span><button type="button" class="sd-icon" data-mg="acct-next" aria-label="下一页" ${page>=pages?"disabled":""}>${icon("right")}</button>`;
    selection();
  }
  function selection(){
    const count=selected.size,head=find("[data-aa-all]");
    if(head){
      const n=visible.filter(p=>selected.has(p.key)).length;
      head.checked=n===visible.length;head.indeterminate=n>0&&!head.checked;
      for(const el of host.querySelectorAll("[data-aa-id]")){
        el.checked=selected.has(el.dataset.aaId);el.closest("tr").classList.toggle("ac-selected",el.checked);
      }
    }
    find(".aa-actions").innerHTML=count?`<span role="status">已选 ${count} 人</span>${link("取消选择","acct-none")}
      ${count<rows.length?link("选择全部 "+rows.length+" 人","acct-all"):""}
      ${action(count===1?"编辑账号":"批量修改","acct-edit") }${action("批量复核","acct-review")}${action("开通检查","acct-batch")}`:
      `<span role="status">共 ${rows.length} 人</span>`;
  }
  function render(){
    pause();
    const {units,jobs,roles,people}=context();
    const opts=(name,rows,title)=>select("aa"+name,rows,filter[name],title,`aria-label="${title}" data-aa-filter="${name}"`);
    const depts=units.filter(u=>u.parent!==null).map(u=>({key:u.key,name:u.full}));
    const conditions=Object.entries(flags).map(([key,[name]])=>({key,name}));
    const suggestions=[...new Set(people.flatMap(proposed))].map(k=>({key:"suggest:"+k,name:"建议 · "+role(k).name}));
    if(filter.role.startsWith("suggest:")&&!suggestions.some(x=>x.key===filter.role))filter.role="";
    host.innerHTML=`<div class="sd-wrap">${header(primary("新增员工","new"))}
      <section class="sd-panel mg-layout ac-page aa-page">
        <div class="aa-tools">
          <div class="aa-search arc-workbench-theme"></div>${opts("dept",depts,"全部部门")}
          <button class="sd-button" type="button" popovertarget="aa-panel">
            <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.65" aria-hidden="true"><path d="M2 6h5m4 0h7M2 14h9m4 0h3"/><circle cx="9" cy="6" r="2"/><circle cx="13" cy="14" r="2"/></svg>筛选<span class="aa-count"></span></button>
          <div class="aa-reset">${link("重置","acct-reset")}</div>
          <div id="aa-panel" popover="auto" class="staff-pop aa-filters">
            ${field("岗位",opts("job",jobs,"全部岗位"))}
            ${field("角色",`<select name="aarole" aria-label="全部角色" data-aa-filter="role">
              <option value="">全部角色</option><optgroup label="已配置">${tools.options(roles,filter.role)}</optgroup>
              ${suggestions.length?`<optgroup label="尚未分配">${tools.options(suggestions,filter.role)}</optgroup>`:""}</select>`)}
            ${field("开通条件",opts("flag",conditions,"全部检查项"))}
            ${field("账号状态",'<select name="aaState" aria-label="按账号状态筛选" data-aa-filter="state"></select>')}
            <div>${link("重置","acct-reset")}<button type="button" class="sd-button mg-primary" popovertarget="aa-panel" popovertargetaction="hide">完成</button></div>
          </div>
        </div>
        <div class="ac-grid" tabindex="0" aria-label="员工名单"></div>
        <div class="ac-foot"><div class="aa-actions"></div><div class="aa-pages"></div></div>
      </section></div>`;
    unmountSearch=window.WorkbenchArcScope.mountStaffSearch(find(".aa-search"),filter.query,q=>{
      filter.query=q;resetPage();
    });
    draw();
  }
  const heading=p=>`<div class="ac-profile">${who(p)}<div>${e(p.dept.full)}<small>${e(p.title||"岗位待补充")}</small></div></div>`;
  const manager=p=>person(p.manager)?.name||(p.head?"无直属主管（已核实）":"未配置");
  function permissions(a){
    return a.roles.map(k=>{
      const r=role(k);
      return `<section class="ac-scope"><b>${e(r.name)}</b>${tag(r.scope)}
        <small>${e(tools.entry(r))}${r.active?"":" · 角色已停用"}</small>
        ${facts(Object.entries(r.rights).map(([m,ops])=>[m,["查看",...ops].join("、")]))}
        <p>敏感字段　${e(r.sensitive.length?list(r.sensitive):"全部隐藏")}</p></section>`;
    }).join("");
  }
  function info(p){
    const a=check(p),v=p.profile,id=v.identity;
    const why=a.loginIssue==="工号不符合登录格式"?"请以英文字母或数字开头，仅用英文字母、数字、点、短横线或下划线。":
      a.loginIssue==="工号已被现有账号占用"?"请核对工号归属，不能自动关联现有账号。":"";
    const summary=`<div class="aa-lead">${tag(a.status,tone(a.status))}${tag(a.prepared?"已保存准备":a.hasDraft?"准备已失效":"个人账号未开通",a.prepared?"good":a.hasDraft?"warm":"")}
      ${a.ready&&!a.prepared?tag(a.individual?"逐人核对":"可批量准备"):""}</div>
      ${facts([["拟用登录名",p.number||"待填写正式工号"],["关联档案",v.secondary?"随主档案维护":p.name+" · "+(p.same&&!id.primary?"身份待核对":"按内部编号识别")],
        ["个人账号",accountStatus(p)],["默认入口",a.entry?(a.suggested?"建议 · ":"")+a.entry:a.entries.length?"需手动选择":"待定"]])}`;
    if(v.secondary)return summary+`<p class="mg-callout">该档案为兼任记录，统一在主档案中维护账号。</p>${action("查看主档案","acct-detail",id.primary)}${link("身份关系","ac-same",p.key)}`;
    const mgrIssue=v.issues.includes("主管身份待核对");
    const checks=[
      ["身份与复核",p.review==="已复核"&&!!(!id.ids||id.primary)&&!v.issues.includes("主档案与兼任均需复核"),
        id.ids&&!id.primary?"同名待核对":v.issues.includes("主档案与兼任均需复核")?"兼任待复核":p.review,id.ids&&!id.primary?"ac-same":"review"],
      ["正式工号",!a.loginIssue,a.loginIssue||"格式与占用检查通过","number"],
      ["在职状态",p.active,p.status,"status"],["部门与岗位",!!(p.job&&p.dept.active),p.title||"缺主岗位","job"],
      ["直属主管",!!(p.manager||p.head)&&!mgrIssue,mgrIssue?"主管身份待核对":manager(p),mgrIssue?"ac-same":"manager",mgrIssue?p.manager:p.key],
      ["办理组",context().data.catalog.teams.includes(p.group),p.group?(v.issues.includes("办理组无效")?"办理组无效":p.group):"未配置","team"],
      ["业务角色",!!p.roles.length&&!v.issues.some(s=>s.includes("角色")),p.roles.length?names(p.roles):"未配置","roles"],
      ["权限核验",v.approved,v.status,"verify"]
    ];
    return summary+`<div class="mg-section-line"><h3>开通条件</h3><span>已满足 ${checks.filter(x=>x[1]).length} / ${checks.length} 项</span></div>
      <ol class="aa-checks">${checks.map(([label,ok,detail,cmd,key])=>`<li data-ok="${ok}"><span>${label}</span><span>${e(detail)}</span>
      ${ok?tag("通过","good"):cmd==="roles"?link("分配角色","roles-for",p.key):cmd==="verify"?link("核验权限","verify-for",p.key):cmd.startsWith("ac-")?link("核对",cmd,key||p.key):
        link("完善","acct-fix",cmd)}</li>`).join("")}</ol>
      ${why?`<p class="mg-callout is-warning">${why}</p>`:""}
      ${v.issues.includes("系统管理与业务角色须分开")?'<p class="mg-callout is-warning">系统管理与业务角色须分开。</p>':""}
      ${a.hasDraft&&!a.prepared?action("撤回准备","acct-withdraw",p.key):""}`;
  }
  function relations(p){
    const {data}=context();
    const plans=Object.values(data.plans).filter(x=>Object.values(x.slots).some(ids=>ids.includes(p.key)));
    const reviews=p.roles.flatMap(k=>Object.entries(role(k).rights).flatMap(([name,ops])=>
      ops.filter(op=>["审批","审核","复核"].includes(op)).map(op=>name+" · "+op+"（"+role(k).scope+"）")));
    return facts([["直属主管",manager(p)],["办理组",p.group?(p.group+(p.team?" · 个人指定":" · 部门继承")):"未配置"],
      ["审批职责",list(reviews)],["权限状态",p.profile.status]])+
      `<p class="mg-sub">直属主管不自动取得审批权。本人提交的内容不能自审。</p>
      <h3>业务预排 · ${plans.length}</h3>${plans.map(x=>{
        const slots=Object.keys(x.slots).filter(k=>x.slots[k].includes(p.key));
        return `<div class="ac-scope"><b>${e(x.flow)}</b>${tag(x.issues.length?"待调整":x.status)}<p>${e(list(slots))}</p>
          <small>${e(x.team)} · ${e(x.due||"未定日期")}</small></div>`;
      }).join("")||empty("尚未参与业务预排")}`;
  }
  function detail(p){
    const a=check(p);
    const d=open("开通检查",heading(p)+info(p),null,{
      actions:(a.roles.length?action("开通预演","acct-preview",p.key):"")+
        (a.prepared?action("撤回准备","acct-withdraw",p.key):a.ready?primary("核对准备方案","acct-prepare",p.key):"")});
    d.dataset.person=p.key;
  }

  const tips=a=>[a.concurrent?"兼任岗位或多角色":"",a.entries.length>1?"多入口":"",
    a.controls.length?list(a.controls):"",a.sensitive.length?"敏感字段含"+list(a.sensitive):"",
    a.guarded&&!a.controls.length&&!a.sensitive.length?"管理操作或较大数据范围":""].filter(Boolean);
  function overview(group){
    const ids=[...new Set(group.flatMap(a=>a.roles))];
    return ids.length?`<h3>涉及的菜单与数据范围</h3>${ids.map(id=>{
      const r=role(id);
      return `<details class="aa-range"><summary>${e(r.name)} · ${e(r.scope)}</summary>
        ${facts(Object.entries(r.rights).map(([m,ops])=>[m,["查看",...ops].join("、")]))}
        <p>敏感字段　${e(r.sensitive.length?list(r.sensitive):"全部隐藏")}</p></details>`;
    }).join("")}`:"";
  }
  function bundle(title,group,expanded){
    if(!group.length)return "";
    return `<details class="aa-group" ${expanded?"open":""}><summary>${title}<span>${group.length} 份</span></summary>
      ${group.map(a=>{
        const p=person(a.id),warnings=tips(a);
        return `<article><div><b>${e(p.name)}</b>　${e(p.number||"缺工号")}<small>${e(p.dept.full)} · ${e(p.title||"岗位未填")}</small></div>
          <div>${e(a.ready?("默认入口 · "+(a.entry||"逐人指定")):list(a.issues))}
          <small>${a.suggested?"建议角色 · ":""}${e(a.roles.length?names(a.roles):"角色待分配")}</small>
          ${warnings.length?`<small class="aa-alert">${e(list(warnings))}</small>`:""}</div>
          ${link("查看详情","acct-detail",p.key)}</article>`;
      }).join("")}</details>`;
  }
  async function prepare(group,single){
    const {data}=context(),ids=group.map(p=>p.key);
    const loading=open("检查开通条件",'<div class="ac-checking" role="status">正在检查资料、工号占用和权限…</div>',null,{size:"small"});
    try {
      const res=await submit({revision:data.revision,action:"accountCheck",data:{ids}});
      if(!res||!loading.open||tools.dialog()!==loading)return;
      const a=res.items[0],p=group[0];
      const valid=res.items.filter(x=>x.bulk||single&&x.ready&&!x.prepared);
      const review=res.items.filter(x=>x.individual&&x.ready&&!x.prepared&&!single);
      const blocked=res.items.filter(x=>!x.ready);
      const prepared=res.items.filter(x=>x.prepared);
      const individual=single&&a.individual;
      const body=single?heading(p)+`<p class="mg-callout">核对档案、拟用工号及默认入口。只保存这个人的准备方案，个人账号仍未开通。</p>
        ${facts([["拟用工号",p.number],["主岗位",p.title],["办理组",p.group],["权限状态",p.profile.status]])}
        ${individual?`<p class="mg-callout is-warning">须逐人核对　${e(list(tips(a)))}</p>`:""}
        ${valid.length?`<div class="mg-fields mg-last">${field("默认入口 *",select("entry",a.entries,a.entry,a.entry?null:"请选择入口","required"),true)}</div>${permissions(a)}`:
          `<p class="mg-callout is-warning">${a.prepared?"已保存准备":e(list(a.issues))}</p>`}`:
        `<p class="mg-callout">检查 ${ids.length} 份档案，拟保存 ${valid.length} 份。只保存下方可批量准备的方案，其他档案保持原样。未开通账号，不修改角色、权限或订单。</p>
          <div class="aa-totals">${[["可批量准备",valid],["需逐人核对",review],["暂不符合",blocked],["已保存准备",prepared]].map(([t,arr])=>`<div><b>${arr.length}</b><span>${t}</span></div>`).join("")}</div>
          ${bundle("可批量准备",valid,true)}${overview(valid)}
          ${bundle("需逐人核对",review,!valid.length)}${bundle("暂不符合",blocked,!valid.length&&!review.length)}
          ${bundle("已保存准备",prepared,!valid.length&&!review.length&&!blocked.length)}`;
      const commit=d=>{
        const items=valid.map(x=>({id:x.id,stamp:x.stamp,entry:single?val(d,"entry"):x.entry}));
        return save("accountDraft",{mode:single?"single":"batch",items},val(d,"reason"));
      };
      open(single?"核对准备方案":"批量检查",body+(valid.length?`<div class="mg-fields mg-last">${individual?
        field("逐人核对依据 *",tools.input("reason","","请填写已核实的职责和范围",250,"required"),true):reason()}</div>`:""),
        valid.length?commit:null,{size:"wide aa-batch",hint:"仅保存账号准备方案",submit:single?"保存准备方案":"保存 "+valid.length+" 份准备方案"});
    } catch(err){
      if(loading.open&&tools.dialog()===loading){
        loading.querySelector(".ac-checking").textContent="检查未完成，未保存任何记录。";
        fail(err.message||"检查失败，请重试。");
      }
    }
  }
  function withdraw(p){
    open("撤回账号准备",heading(p)+`<p class="mg-callout">仅撤回这份账号准备方案，岗位权限和历史记录保留。</p>
      <div class="mg-fields">${reason(true)}</div>`,d=>save("accountDraft",{mode:"withdraw",items:[{id:p.key}]},val(d,"reason")),
      {submit:"确认撤回"});
  }

  function preview(p){
    const {data}=context();
    const d=open("开通预演",heading(p)+`<div class="aa-sim-tools">
      <div><b>只读预演</b><small>不切换账号，不展示正式单据，不提交业务。</small></div>
      ${field("业务场景",select("aaCase",items(data.cases),"mine"))}</div>
      ${tools.projectPicker(p)}
      <section class="aa-simulation" aria-live="polite"></section>`,null,{size:"aa-simulator",
        hint:"个人账号未开通",actions:action("开通检查","acct-detail",p.key)});
    const scene=d.querySelector("[name=aaCase]"),body=d.querySelector(".aa-simulation");
    let seq=0,menu="",op="查看";
    function display(report){
      const {menus,entry,tasks}=report;
      const first=menus.find(m=>m.menu===menu)||menus.find(m=>m.menu===entry||
        (entry==="订单履约"&&["生产管理","质量管理","发货管理"].includes(m.menu)))||
        menus.find(m=>m.roles.some(k=>data.entries[k]===entry))||menus[0];
      const source=report.confirmed?"已确认权限":report.suggested?"建议角色推演":"角色草案推演";
      const scope=`<div class="aa-lead">${tag(source,report.confirmed?"good":"warm")}<span>默认入口　${e(entry||"待指定")}</span>
        <span>${menus.length} 个可见菜单</span></div>`;
      if(!first){
        body.innerHTML=scope+empty("此场景没有可见菜单","<p>当前角色的数据范围不覆盖所选对象。可切换到本人获派核对。</p>");return;
      }
      menu=first.menu;
      const active=first.operations.find(x=>x.op===op)||first.operations[0];op=active.op;
      const available=first.operations,fields=data.catalog.sensitive;
      const choose=(text,cmd,pressed)=>`<button type="button" data-aa-pick="${cmd}" aria-pressed="${pressed}">${e(text)}</button>`;
      const omitted=data.catalog.menus[menu].filter(o=>!available.some(x=>x.op===o));
      const hidden=[...new Set(check(p).roles.flatMap(id=>Object.keys(role(id).rights)))].filter(k=>!menus.some(x=>x.menu===k));
      body.innerHTML=scope+`<div class="aa-surface">
        <nav aria-label="可见菜单"><strong>NODO</strong>${menus.map(x=>choose(x.menu,"menu",menu===x.menu)).join("")}</nav>
        <div class="aa-viewport">
          <h3>${e(menu)}</h3><p class="mg-sub">选择操作查看授权范围</p>
          <div class="aa-ops" role="group" aria-label="预演操作">${available.map(x=>choose(x.op,"op",x.op===op)).join("")}</div>
          <h4>权限来源</h4>${active.roles.map(id=>`<div class="aa-grant"><b>${e(role(id).name)}</b>${tag(role(id).scopes?.[menu]||role(id).scope)}</div>`).join("")}
          <h4>${e(op)}时的敏感字段</h4><div class="aa-fields">${fields.map(name=>`<div>${e(name)}${active.sensitive.includes(name)?tag("可见","good"):tag("隐藏")}</div>`).join("")}</div>
          ${omitted.length?`<p class="aa-denied">不可操作　${e(list(omitted))}</p>`:""}
        </div></div>
        ${hidden.length?`<p class="mg-sub">此场景隐藏　${e(list(hidden))}</p>`:""}
        ${tasks.length?`<h3>当前获派的预排节点</h3>${tasks.map(t=>`<div class="aa-grant">${e(t.flow)} · ${e(t.step)}<span>${e(t.due||"未定日期")}</span></div>`).join("")}`:""}
        <p class="ac-fine">按所选场景推演。正式办理仍须满足指派、办理组及单据状态要求。${report.confirmed?"":"建议和草案未生效。"}</p>`;
      body.querySelectorAll("[data-aa-pick]").forEach(btn=>btn.onclick=()=>{
        const cmd=btn.dataset.aaPick;
        if(cmd==="menu"){menu=btn.textContent;op="查看";}else op=btn.textContent;
        const pos=body.querySelector("nav").scrollLeft;
        display(report);
        body.querySelector("nav").scrollLeft=pos;
        body.querySelector(`[data-aa-pick="${cmd}"][aria-pressed=true]`).focus({preventScroll:true});
      });
    }
    async function load(){
      const n=++seq,valid=()=>n===seq&&d.open&&tools.dialog()===d;
      body.setAttribute("aria-busy","true");
      body.innerHTML='<p class="ac-checking">正在核对可见范围…</p>';
      try{
        const res=await submit({revision:data.revision,action:"accountPreview",data:{id:p.key,case:scene.value,project:val(d,"checkProject")||undefined}});
        if(res&&valid())display(res);
      }catch(err){
        if(valid())body.innerHTML=empty(err.status===409?"资料已变化，请关闭预演并刷新。":"预演暂不可用",
          err.status===409?link("刷新资料","reload"):link("重新预演","acct-preview",p.key));
      }finally{if(valid())body.removeAttribute("aria-busy");}
    }
    scene.onchange=load;d.querySelector("[name=checkProject]")?.addEventListener("change",load);load();
  }
  function resetPage(){
    selected.clear();scroll=0;page=1;draw();
  }
  function handle(cmd,key,button){
    const p=person(key);
    switch(cmd){
      case "fix":return tools.edit([tools.dialog().dataset.person],key);
      case "detail":return detail(p);
      case "relations":return open("业务关系",heading(p)+relations(p),null);
      case "history":{
        const events=context().data.history.filter(x=>(["account","person"].includes(x.kind)&&x.ids.includes(p.key))||
          x.affected?.includes(p.key)||x.expiredDrafts?.includes(p.key));
        return open("变更记录",heading(p)+history(events,p.key),null);
      }
      case "review":return tools.bulkReview([...selected]);
      case "edit":return tools.edit([...selected]);
      case "sort":
        if(sort===key&&direction===-1)sort="";
        else {direction=sort===key?-1:1;sort=key;}
        page=1;scroll=0;draw();find('[data-mg="acct-sort"][data-key="'+key+'"]')?.focus({preventScroll:true});return;
      case "preview":return preview(p);
      case "prepare":return prepare([p],true);
      case "withdraw":return withdraw(p);
      case "batch":if(selected.size)return prepare(rows.filter(x=>selected.has(x.key)),false);return;
      case "all":case "none":
        selected=new Set(cmd==="all"?rows.map(x=>x.key):[]);selection();
        find(cmd==="all"?"[data-mg=acct-batch]":"[data-aa-all]")?.focus({preventScroll:true});return;
      case "reset":
        filter=defaults();page=1;selected.clear();scroll=0;render();requestAnimationFrame(()=>find("[name=aaSearch]")?.focus());return;
      case "prev":case "next":
        page+=cmd==="prev"?-1:1;scroll=0;draw();
        (find(`[data-mg="${button.dataset.mg}"]:enabled`)||find(".aa-pages button:enabled"))?.focus({preventScroll:true});
    }
  }
  host.addEventListener("click",ev=>{
    if(ev.target.closest("input,button,.staff-pop,dialog")||window.getSelection()?.toString())return;
    const row=ev.target.closest("[data-employee]");
    if(!row)return;
    row.querySelector(".aa-id").focus({preventScroll:true});
    tools.edit([row.dataset.employee]);
  });
  host.addEventListener("change",ev=>{
    const el=ev.target;
    if(el.dataset.aaFilter){
      filter[el.dataset.aaFilter]=el.value;resetPage();
    }else if(el.name==="aaSize"){
      size=Number(el.value);scroll=0;page=1;draw();find("[name=aaSize]").focus({preventScroll:true});
    }else if(el.hasAttribute("data-aa-all")){
      for(const p of visible)el.checked?selected.add(p.key):selected.delete(p.key);
      selection();
    }else if(el.dataset.aaId){
      if(el.checked)selected.add(el.dataset.aaId);else selected.delete(el.dataset.aaId);
      selection();
    }
  });
  return {attach,pause,clear,render,handle};
};

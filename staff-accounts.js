/* Personal account preparation only. Selection and rehearsal are local to this view. */
window.NodoStaffAccounts = function(host,tools) {
  "use strict";
  const {context,person,identity,icon,e,open,save,submit,header,history,action,link,primary,
    field,select,search,searchMatch,empty,facts,list,tag,items,reason,val,fail}=tools;
  const find=s=>host.querySelector(s);
  const check=p=>context().data.accountChecks[p.key];
  const role=id=>context().data.proposals[id];
  const names=ids=>list(ids.map(id=>role(id)?.name));
  const proposed=p=>check(p).suggested?check(p).roles:[];
  const tabs=["账号信息","岗位与角色","权限明细","业务关系","变更记录"];
  const states=["全部员工","资料待完善","权限待确认","具备开通条件","暂不办理","待激活","已启用","已停用"];
  const flags={
    review:["待核对",p=>p.review!=="已复核"],identity:["同名待核",p=>p.profile.special.includes("同名待核对")],
    number:["工号待处理",p=>!!check(p).loginIssue&&!p.profile.secondary],manager:["未配置主管",p=>!p.manager&&!p.head],
    group:["未配置办理组",p=>!p.group],role:["未配置角色",p=>!p.roles.length],inactive:["非在职",p=>!p.active],
    multiple:["兼岗与多角色",p=>check(p).concurrent],sensitive:["含敏感权限",p=>check(p).guarded],
    staged:["已保存准备",p=>check(p).prepared],stale:["准备已失效",p=>check(p).hasDraft&&!check(p).prepared]
  };
  const defaults=()=>({dept:"",job:"",role:"",flag:"",query:"",state:states[0]});
  let filter=defaults(),page=1,size=20,rows=[],visible=[],selected=new Set(),scroll=0;
  function clear(){
    filter=defaults();page=1;size=20;rows=[];visible=[];selected.clear();scroll=0;
  }
  function attach(){
    scroll=find(".aa-page .ac-grid")?.scrollTop||0;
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
  function row(p){
    const a=check(p),first=a.status==="暂不办理"?a.issues[0]:p.profile.special[0]||a.issues[0];
    const cue=a.prepared?"已保存准备":a.hasDraft?"准备已失效":a.ready?(a.individual?"须逐人核对":"可批量准备"):
      a.status==="暂不办理"?first:first+(a.issues.length>1?" 等 "+a.issues.length+" 项":"");
    return `<tr>
      <td><div class="ac-who"><input type="checkbox" data-aa-id="${p.key}" aria-label="选择${e(p.name)}，${e(p.dept.full)}">
      <button type="button" class="aa-id" data-mg="acct-detail" data-key="${p.key}" aria-label="查看${e(p.name)}的账号详情">${who(p)}</button></div></td>
      <td data-label="部门与岗位"><span title="${e(p.dept.full)}">${e(p.dept.name)}</span><small>${e(p.title||"岗位待补充")}${a.concurrent?" · 兼任":""}</small></td>
      <td data-label="角色与入口"><span class="aa-role" title="${e(names(a.roles))}">${a.suggested?"建议 · ":""}${e(a.roles.length?names(a.roles):"未配置")}</span>
        <small>${e(a.entry||(a.entries.length?"入口待选":"—"))}</small></td>
      <td data-label="准备状态"><button type="button" class="aa-status" data-mg="acct-detail" data-key="${p.key}"
        aria-label="检查${e(p.name)}的开通条件">${tag(status(p),tone(status(p)))}${icon("right")}</button>
        <small title="${e(list(a.issues))}">${e(cue)}</small></td>
      <td class="ac-links">${link("权限预览","acct-rights",p.key)}${a.roles.length?link("开通预演","acct-preview",p.key):link("查看详情","acct-detail",p.key)}</td></tr>`;
  }
  function draw(){
    const base=subset();
    const labels=states.map(key=>{
      const count=key===states[0]?base.length:base.filter(p=>status(p)===key).length;
      return {key,count,name:key+" "+count};
    });
    rows=base.filter(p=>filter.state===states[0]||status(p)===filter.state);
    find(".aa-page .ac-filters").innerHTML=labels.map(({key,count})=>`<button type="button" data-mg="acct-state" data-key="${key}"
      aria-pressed="${key===filter.state}">${key}<span>${count}</span></button>`).join("");
    find(".aa-page .ac-picker").innerHTML=tools.options(labels,filter.state);
    find(".aa-page [data-mg=acct-reset]").disabled=Object.keys(filter).every(k=>filter[k]===defaults()[k]);
    const pages=Math.max(1,Math.ceil(rows.length/size));
    page=Math.min(Math.max(1,page),pages);
    const start=(page-1)*size;
    visible=rows.slice(start,start+size);
    const grid=find(".aa-page .ac-grid");
    grid.innerHTML=rows.length?`<table aria-label="账号准备名单"><thead><tr>
      <th><input type="checkbox" data-aa-all aria-label="选择本页员工">员工与工号</th>
      <th>部门与岗位</th><th>角色与默认入口</th><th>准备状态</th><th>操作</th>
      </tr></thead><tbody>${visible.map(row).join("")}</tbody></table>`:
      empty(["待激活","已启用","已停用"].includes(filter.state)?"暂无"+filter.state+"的个人账号":"当前筛选下没有员工",
        (["待激活","已启用","已停用"].includes(filter.state)?"<p>个人账号未开放，预览账号不计入名单。</p>":"")+link("清除筛选","acct-reset"));
    grid.scrollTop=scroll;
    find(".aa-pages").innerHTML=`<span role="status">共 ${rows.length} 份档案</span>${select("aaSize",[20,50,100].map(n=>({key:String(n),name:"每页 "+n+" 人"})),String(size),null,'aria-label="每页人数"')}
      <button type="button" class="sd-icon" data-mg="acct-prev" aria-label="上一页" ${page<=1?"disabled":""}>${icon("left")}</button>
      <span>${page} / ${pages}</span><button type="button" class="sd-icon" data-mg="acct-next" aria-label="下一页" ${page>=pages?"disabled":""}>${icon("right")}</button>`;
    selection();
  }
  function selection(){
    const count=selected.size;
    const head=find("[data-aa-all]");
    if(head){
      const n=visible.filter(p=>selected.has(p.key)).length;
      head.checked=n===visible.length;head.indeterminate=n>0&&!head.checked;
      for(const el of host.querySelectorAll("[data-aa-id]")){
        el.checked=selected.has(el.dataset.aaId);el.closest("tr").classList.toggle("ac-selected",el.checked);
      }
    }
    find(".aa-actions").innerHTML=`${count?`<span role="status">已选 ${count} 份</span>${link("取消选择","acct-none")}`:""}
      ${count<rows.length?link("选择全部 "+rows.length+" 份","acct-all"):""}
      <button type="button" class="sd-button mg-primary" data-mg="acct-batch" ${count?"":"disabled"}>批量检查</button>`;
  }
  function render(){
    const {units,jobs,roles,people,data}=context();
    const opts=(name,rows,title)=>select("aa"+name,rows,filter[name],title,`aria-label="${title}" data-aa-filter="${name}"`);
    const depts=units.filter(u=>u.parent!==null).map(u=>({key:u.key,name:u.full}));
    const conditions=Object.entries(flags).map(([key,[name]])=>({key,name}));
    const loginCount=people.filter(flags.number[1]).length;
    const suggestions=[...new Set(people.flatMap(proposed))].map(k=>({key:"suggest:"+k,name:"建议 · "+role(k).name}));
    if(filter.role.startsWith("suggest:")&&!suggestions.some(x=>x.key===filter.role))filter.role="";
    const rolePicker=`<select name="aarole" aria-label="全部角色" data-aa-filter="role">
      <option value="">全部角色</option><optgroup label="已配置">${tools.options(roles,filter.role)}</optgroup>
      ${suggestions.length?`<optgroup label="尚未分配">${tools.options(suggestions,filter.role)}</optgroup>`:""}</select>`;
    host.innerHTML=`<div class="sd-wrap">${header(action("岗位与权限配置","configure"))}
      <section class="sd-panel mg-layout ac-page aa-page">
        <div class="aa-tools">
        ${search("搜索姓名、工号、岗位或角色",filter.query,"aaSearch")}
        ${opts("dept",depts,"全部部门")}${opts("job",jobs,"全部岗位")}${rolePicker}
        ${opts("flag",conditions,"全部检查项")}${link("重置","acct-reset")}</div>
        <div class="ac-filters" role="group" aria-label="按账号状态筛选"></div>
        <select class="ac-picker" aria-label="按账号状态筛选" data-aa-filter="state"></select>
        <div class="ac-info aa-context">${icon("lock")}<span>已开通 ${Object.keys(data.personalAccounts).length}</span><i></i>
          <span>已保存准备 ${people.filter(p=>check(p).prepared).length}</span>
          ${loginCount?`<i></i><button type="button" class="aa-number" data-mg="acct-number" title="查看全部工号缺失、格式不符或被占用的档案">工号待处理 ${loginCount}</button>`:""}
          <i></i><span>仅保存准备方案，个人账号未开放。</span></div>
        <div class="ac-grid" tabindex="0" aria-label="账号准备名单"></div>
        <div class="ac-foot"><div class="aa-pages"></div><div class="aa-actions"></div></div>
      </section></div>`;
    draw();
  }

  const heading=p=>`<div class="ac-profile">${who(p)}<div>${e(p.dept.full)}<small>${e(p.title||"岗位待补充")}</small></div></div>`;
  const manager=p=>person(p.manager)?.name||(p.head?"无直属主管（已核实）":"未配置");
  function permissions(a){
    return a.roles.map(k=>{
      const r=role(k);
      return `<section class="ac-scope"><b>${e(r.name)}</b>${tag(r.scope)}
        <small>${e(r.desk)}${r.active?"":" · 角色已停用"}</small>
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
      ["业务角色",!!p.roles.length&&!v.issues.some(s=>s.includes("角色")),p.roles.length?names(p.roles):"未配置",!p.roles.length&&a.suggested?"ac-suggest":"roles"],
      ["权限核验",v.approved,v.status,"ac-check"]
    ];
    return summary+`<div class="mg-section-line"><h3>开通条件</h3><span>已满足 ${checks.filter(x=>x[1]).length} / ${checks.length} 项</span></div>
      <ol class="aa-checks">${checks.map(([label,ok,detail,cmd,key])=>`<li data-ok="${ok}"><span>${label}</span><span>${e(detail)}</span>
      ${ok?tag("通过","good"):cmd.startsWith("ac-")?link(cmd==="ac-suggest"?"看建议":"核对",cmd,key||p.key):
        link("完善","acct-fix",cmd)}</li>`).join("")}</ol>
      ${why?`<p class="mg-callout is-warning">${why}</p>`:""}
      ${v.issues.includes("系统管理与业务角色须分开")?'<p class="mg-callout is-warning">系统管理与业务角色须分开。</p>':""}
      ${a.hasDraft&&!a.prepared?action("撤回准备","acct-withdraw",p.key):""}`;
  }
  function rolesTab(p){
    const {data}=context(),a=check(p),group=p.profile.identity;
    const others=group.primary===p.key?group.ids.map(person).filter(x=>x!==p&&x.active):[];
    return facts([["所属部门",p.dept.full],["主岗位",p.title],["兼任岗位",list(p.extra.map(k=>data.jobs[k].name))],
      ["跨部门兼任",list(others.map(x=>x.dept.full+" · "+x.title))],["已配角色",names(p.roles)],
      ["岗位建议",names(p.profile.match.suggestions)],["可选入口",list(a.entries)]])+
      `<p class="mg-callout">兼任岗位共用主档案。入口优先跟随主岗位，角色分别限定操作和数据范围。</p>
      ${!p.profile.secondary&&p.active?link("查看岗位建议","ac-suggest",p.key):""}`;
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
  function detail(p,tab=0){
    const a=check(p),{data}=context();
    const index=rows.indexOf(p);
    const events=data.history.filter(x=>(["account","person"].includes(x.kind)&&x.ids.includes(p.key))||
      x.affected?.includes(p.key)||x.expiredDrafts?.includes(p.key));
    const sections=[()=>info(p),()=>rolesTab(p),()=>`<p class="mg-callout">${p.profile.approved?"已确认岗位权限":"仅预览配置"}，个人账号未开通。${a.suggested?"当前展示建议角色。":""}</p>
      ${permissions(a)||empty("暂无可预览角色")}${p.active&&!p.profile.secondary?link("核验权限","ac-check",p.key):""}`,
      ()=>relations(p),()=>history(events,p.key)];
    const switcher=index<0?"":`<div class="aa-step"><span>${index+1} / ${rows.length}</span>
      ${[-1,1].map(n=>`<button type="button" class="sd-icon" aria-label="${n<0?"上一位":"下一位"}" data-offset="${n}" ${rows[index+n]?"":"disabled"}>${icon(n<0?"left":"right")}</button>`).join("")}</div>`;
    const d=open("账号详情",`<div class="aa-person">${heading(p)}${switcher}</div>
      <div class="mg-tabbar" role="tablist" aria-label="账号详情页签">${tabs.map((name,i)=>`<button type="button" role="tab" id="aa-tab-${i}" aria-controls="aa-panel" data-tab="${i}">${name}</button>`).join("")}</div>
      <section id="aa-panel" role="tabpanel" tabindex="0"></section>`,null,{size:"aa-drawer",
      actions:action("编辑档案","edit",p.key)+(a.roles.length?action("开通预演","acct-preview",p.key):"")+
        (a.prepared?action("撤回准备","acct-withdraw",p.key):a.ready?primary("核对准备方案","acct-prepare",p.key):"")});
    d.dataset.person=p.key;
    const panel=d.querySelector("#aa-panel"),buttons=[...d.querySelectorAll("[data-tab]")];
    function change(next,focus=true){
      tab=next;
      buttons.forEach((b,i)=>{b.tabIndex=i===tab?0:-1;b.setAttribute("aria-selected",i===tab);});
      panel.setAttribute("aria-labelledby",buttons[tab].id);
      panel.innerHTML=sections[tab]();panel.scrollTop=0;
      if(focus)buttons[tab].focus({preventScroll:true});
      buttons[tab].scrollIntoView({block:"nearest",inline:"nearest"});
    }
    buttons.forEach((b,i)=>{
      b.onclick=()=>change(i);
      b.onkeydown=ev=>{
        const next={ArrowRight:(i+1)%tabs.length,ArrowLeft:(i+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1}[ev.key];
        if(next!==undefined){ev.preventDefault();ev.stopPropagation();change(next);}
      };
    });
    function step(n){
      if(rows[index+n]){
        const dest=Math.floor((index+n)/size)+1;
        if(dest!==page){page=dest;scroll=0;draw();}
        const trigger=find(`.aa-page [data-mg="acct-detail"][data-key="${rows[index+n].key}"]`);
        trigger?.scrollIntoView({block:"nearest"});
        const next=detail(rows[index+n],tab);
        (next.querySelector(`[data-offset="${n}"]:enabled`)||next.querySelector("[data-offset]:enabled"))?.focus();
        next.addEventListener("close",()=>{
          if(!tools.dialog()&&trigger?.isConnected)trigger.focus({preventScroll:true});
        });
      }
    }
    d.querySelectorAll("[data-offset]").forEach(b=>b.onclick=()=>step(Number(b.dataset.offset)));
    d.addEventListener("keydown",ev=>{
      if(index<0||ev.altKey||ev.ctrlKey||ev.metaKey||ev.shiftKey||ev.target.closest('[role="tablist"]'))return;
      if(ev.key==="ArrowLeft"||ev.key==="ArrowRight"){
        ev.preventDefault();step(ev.key==="ArrowRight"?1:-1);
      }
    });
    change(tab,false);return d;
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
        valid.length?commit:null,{size:"wide aa-batch",hint:"仅保存本机准备方案",submit:single?"保存准备方案":"保存 "+valid.length+" 份准备方案"});
    } catch(err){
      if(loading.open&&tools.dialog()===loading){
        loading.querySelector(".ac-checking").textContent="检查未完成，未保存任何记录。";
        fail(err.message||"检查失败，请重试。");
      }
    }
  }
  function withdraw(p){
    open("撤回账号准备",heading(p)+`<p class="mg-callout">仅撤回这份本机准备方案，岗位权限和历史记录保留。</p>
      <div class="mg-fields">${reason(true)}</div>`,d=>save("accountDraft",{mode:"withdraw",items:[{id:p.key}]},val(d,"reason")),
      {submit:"确认撤回"});
  }

  function preview(p){
    const {data}=context();
    const d=open("开通预演",heading(p)+`<div class="aa-sim-tools">
      <div><b>只读预演</b><small>不切换账号，不展示正式单据，不提交业务。</small></div>
      ${field("业务场景",select("aaCase",items(data.cases),"mine"))}</div>
      <section class="aa-simulation" aria-live="polite"></section>`,null,{size:"aa-simulator",
        hint:"个人账号未开通",actions:action("账号详情","acct-detail",p.key)});
    const scene=d.querySelector("[name=aaCase]"),body=d.querySelector(".aa-simulation");
    let seq=0,menu="",op="查看";
    function display(report){
      const {menus,entry,tasks}=report;
      const first=menus.find(m=>m.menu===menu)||menus.find(m=>m.menu===entry||
        (entry==="订单履约"&&["生产管理","质量管理","发货管理"].includes(m.menu)))||
        menus.find(m=>m.roles.some(k=>role(k).desk===entry))||menus[0];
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
          <h4>权限来源</h4>${active.roles.map(id=>`<div class="aa-grant"><b>${e(role(id).name)}</b>${tag(role(id).scope)}</div>`).join("")}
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
        const res=await submit({revision:data.revision,action:"accountPreview",data:{id:p.key,case:scene.value}});
        if(res&&valid())display(res);
      }catch(err){
        if(valid())body.innerHTML=empty(err.status===409?"资料已变化，请关闭预演并刷新。":"预演暂不可用",
          err.status===409?link("刷新资料","reload"):link("重新预演","acct-preview",p.key));
      }finally{if(valid())body.removeAttribute("aria-busy");}
    }
    scene.onchange=load;load();
  }
  function resetPage(){
    selected.clear();scroll=0;page=1;draw();
  }
  function handle(cmd,key,button){
    const p=person(key);
    switch(cmd){
      case "fix":{
        const id=tools.dialog().dataset.person;
        tools.edit([id],key==="roles"?"roles":"");
        const target=tools.dialog().querySelector(`[name="${key}"]`);
        if(target){target.focus();target.scrollIntoView({block:"center"});}
        return;
      }
      case "detail":return detail(p);
      case "rights":return detail(p,2);
      case "preview":return preview(p);
      case "prepare":return prepare([p],true);
      case "withdraw":return withdraw(p);
      case "batch":if(selected.size)return prepare(rows.filter(x=>selected.has(x.key)),false);return;
      case "all":case "none":
        selected=new Set(cmd==="all"?rows.map(x=>x.key):[]);selection();
        find(cmd==="all"?"[data-mg=acct-batch]":"[data-mg=acct-all]")?.focus({preventScroll:true});return;
      case "state":
        filter.state=key;resetPage();
        find(".aa-page .ac-filters [aria-pressed=true]")?.focus({preventScroll:true});return;
      case "reset":
        clear();render();find("[name=aaSearch]").focus();return;
      case "number":
        clear();filter.flag="number";render();find("[data-aa-filter=flag]").focus({preventScroll:true});return;
      case "prev":case "next":
        page+=cmd==="prev"?-1:1;scroll=0;draw();
        (find(`[data-mg="${button.dataset.mg}"]:enabled`)||find(".aa-pages button:enabled"))?.focus({preventScroll:true});
    }
  }
  host.addEventListener("input",ev=>{
    if(ev.target.name==="aaSearch"){filter.query=ev.target.value;resetPage();}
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
  return {attach,clear,render,handle};
};

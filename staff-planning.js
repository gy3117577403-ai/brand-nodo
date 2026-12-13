/* An isolated rehearsal. Plans cannot issue invitations, send notifications or advance orders. */
window.NodoStaffPlanner=function(t){
  "use strict";
  const {e,icon,identity,action,link,primary,tag,select,field,input,search,table,values,items,empty,date,reason,
    searchMatch,val,context,deptList,person,open,save,fail,render,focus,getFocus}=t;
  let mode="list",filter="",query="",draft,picker;
  const labels={list:"预排列表",tasks:"模拟待办",workload:"人员负荷"};
  const names=ids=>ids.map(k=>person(k)?.name||"已变更").join("、");
  function participants(ids){
    if(!ids.length)return "待安排";
    const faces=ids.slice(0,3).map(k=>identity(person(k),26)).join("");
    const entries=ids.map(k=>{const p=person(k);
      return `<div>${identity(p,23)}${e([p.name,p.number,p.dept.name].filter(Boolean).join(" · "))}</div>`;
    }).join("");
    return `<span class="mg-stack"><details><summary aria-label="查看全部 ${ids.length} 名经办人">
      <span>${faces}</span><span>${ids.length>3?"+"+(ids.length-3):e(names(ids))}</span>
      </summary>${entries}</details></span>`;
  }
  const records=()=>values(context().data.plans).sort((a,b)=>b.updated.localeCompare(a.updated));
  const flowOf=p=>context().data.catalog.flows[p.flow];
  const stepOf=p=>flowOf(p).steps[p.index];
  const blocked=p=>!!p.issues?.length;
  const stateOf=p=>blocked(p)?"待调整":p.status;
  const pending=p=>p.status==="模拟中"&&!blocked(p);
  const assigned=p=>Object.values(p.slots).flat();
  const badge=p=>tag(stateOf(p),p.status==="已完成"?"good":blocked(p)?"warm":pending(p)?"accent":"");
  const workload=(key,live=false)=>records().filter(p=>live?pending(p)&&p.slots[stepOf(p).label].includes(key):
    ["草稿","模拟中"].includes(p.status)&&flowOf(p).steps.slice(p.index).some(s=>p.slots[s.label].includes(key)));
  const title=p=>p.label||p.flow;
  function toolbar(){
    const status=mode==="list"?["草稿","模拟中","待调整","已完成","已撤销"]:context().data.catalog.teams;
    return `<div class="mg-toolbar mg-planbar">
      <div class="mg-tabbar">${Object.entries(labels).map(([k,v])=>`<button type="button" data-mg="mode" data-key="${k}" aria-pressed="${mode===k}">${v}</button>`).join("")}</div>
      <div>${select("planFilter",status,filter,mode==="list"?"全部状态":"全部办理组",'aria-label="筛选预排"')}
        ${search(mode==="workload"?"搜索姓名、部门或岗位":"搜索业务、人员或流程",query,"planSearch")}</div></div>`;
  }
  function detail(p) {
    const edit=p.status==="草稿"||p.status==="模拟中";
    const steps=flowOf(p).steps, filled=steps.filter(s=>p.slots[s.label].length).length;
    const canStart=filled===steps.length&&!blocked(p);
    const tick=s=>`<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12l5 5L20 6"/></svg>`;
    return `<section class="mg-info"><div class="mg-caption"><div><h2>${e(title(p))}</h2><p>${e(p.flow)}　·　${e(p.team)}　·　${p.due?"计划 "+e(p.due):"未设计划日期"}</p></div>
      <div>${edit?link("撤销预排","cancelPlan",p.key)+action("调整分工","plan",p.key):badge(p)}</div></div>
      ${blocked(p)?`<p class="mg-callout is-warning">${e(p.issues.join(" "))}</p>`:""}
      <div class="mg-section-line"><h3>模拟流程</h3><span>${filled} / ${steps.length} 个节点已安排</span></div>
      <ol class="mg-steps">${steps.map((s,i)=>{
        const ids=p.slots[s.label],current=pending(p)&&i===p.index;
        return `<li class="${i<p.index?"done":current?"now":""}"><span>${i<p.index?tick():i+1}</span>
          <div><b>${e(s.label)}</b><div>${ids.map(k=>`<button type="button" data-mg="preview" data-key="${k}" title="${e(person(k).dept.full)}">${identity(person(k),22)}${e(person(k).name)}${person(k).same?" · "+e(person(k).dept.name):""}</button>`).join("")||tag("待安排","warm")}</div></div>
          ${current?tag("模拟待办","accent"):""}</li>`;
      }).join("")}</ol>
      ${edit?`<div class="mg-run"><span>${canStart?"仅推进模拟记录，不发送任务":blocked(p)?"请调整分工后继续":"可先存草稿，补齐人员后再模拟"}</span>
      ${pending(p)&&p.index>0?action("退回上一步","back",p.key):""}
      ${canStart?primary(p.status==="草稿"?"开始模拟":p.index+1===steps.length?"完成模拟":"模拟通过","advance",p.key):""}</div>`:""}
      <h3>流转记录</h3><ol class="mg-events">${p.trace.map(row=>`<li><strong>${e(row.title)}</strong><small>${date(row.at)}</small>
        <p>${e(row.note)}</p>${row.reason?`<p>${e(row.reason)}</p>`:""}</li>`).join("")}</ol></section>`;
  }
  function content(){
    const plans=records();
    const match=p=>searchMatch([p.label,p.flow,p.team,names(assigned(p))].join(" "),query);
    const intro=`<div class="mg-hintline">${tag("模拟","accent")}<span>仅管理员可见。预排使用已复核的在职员工，不写入正式单据或个人待办。</span></div>`;
    if(mode==="workload"){
      const rows=context().people.filter(p=>(!filter||p.group===filter)&&searchMatch(p.search,query)).map(p=>{
        const load=workload(p.key),now=workload(p.key,true);
        return {p,load,now};
      }).sort((a,b)=>b.now.length-a.now.length||b.load.length-a.load.length);
      const max=Math.max(1,...rows.map(x=>x.load.length));
      return intro+`<div class="mg-scroll">${table(["员工","部门及岗位","办理组","未结束预排","模拟待办","相关业务"],
        rows.map(({p,load,now})=>`<tr><td>${identity(p,24)}${link(p.name,"preview",p.key)}</td><td>${e(p.dept.full)}<small>${e(p.title||"待补充")}</small></td><td>${e(p.group||"未配置")}</td>
          <td><div class="mg-load"><progress max="${max}" value="${load.length}"></progress>${load.length}</div></td><td>${now.length}</td>
          <td>${load.map(x=>link(x.label,"viewPlan",x.key)).join("")||"—"}</td></tr>`).join(""))}</div>`;
    }
    if(mode==="tasks"){
      const rows=plans.filter(p=>pending(p)&&(!filter||p.team===filter)&&match(p));
      return intro+`<div class="mg-scroll">${table(["关联业务","流程","当前节点","计划负责人","计划日期",""],
        rows.map(p=>`<tr><td>${e(title(p))}</td><td>${e(p.flow)}</td><td>${tag(stepOf(p).label,"accent")}</td>
          <td>${participants(p.slots[stepOf(p).label])}</td><td>${e(p.due||"—")}</td><td>${link("查看流程","viewPlan",p.key)}</td></tr>`).join(""),"暂无模拟待办")}</div>`;
    }
    const rows=plans.filter(p=>(!filter||stateOf(p)===filter)&&match(p));
    const eligibleCount=context().people.filter(p=>p.active&&p.review==="已复核"&&p.group&&p.job&&p.roles.length&&!p.profile.planningBlocked).length;
    if(!rows.length&&!plans.length&&!eligibleCount)return intro+empty("先配置首批计划负责人",
      `<p>先在员工账号核对岗位和办理组，再到权限管理分配角色。预排无需开通账号。</p>
      ${primary("前往员工账号","directory")} ${link("前往权限管理","goto","access")}`);
    if(!rows.length)return intro+empty(plans.length?"没有符合条件的预排":"还没有业务预排",plans.length?link("清除筛选","mode","list"):
      `<p>选择客户、报价或订单，按流程安排负责人。也可以先建立独立的预排。</p>${primary("创建第一份预排","plan")}`);
    const selected=rows.find(x=>x.key===getFocus())||rows[0];
    return intro+`<div class="mg-split"><div class="mg-picker-list mg-plans">${rows.map(p=>`<button type="button" data-mg="focus" data-key="${p.key}" aria-pressed="${p===selected}">
      <div><b>${e(title(p))}</b><small>${e(p.flow)}　·　${date(p.updated)}</small></div>${badge(p)}</button>`).join("")}</div>
      ${detail(selected)}</div>`;
  }
  function eligible(p,step) {
    if(p.profile.secondary)return "请使用主档案";
    if(p.profile.planningBlocked)return "权限已撤回或需重审";
    if(!p.active)return "非在职";
    if(p.review!=="已复核")return "待复核";
    if(!p.title)return "岗位未填";
    if(!p.group)return "未配置办理组";
    if(p.group!==draft.team)return "其他办理组";
    if(!p.roles.length)return "未配置角色";
    const match=p.roles.some(key=>{
      const r=context().data.roles[key];
      const limit=context().data.roleLimits[p.key]?.[key]||{};
      const scope=r.scopes?.[step.menu]||r.scope;
      if(limit.until&&limit.until<context().data.today)return false;
      if(limit.project&&(flowOf(draft).type!=="order"||limit.project!==draft.ref))return false;
      if(scope==="本班组"&&!p.profile.crew||scope==="指定项目"&&!(limit.project&&limit.until))return false;
      return r.active&&r.rights[step.menu]?.includes(step.op);
    });
    if(!match)return "缺少"+step.op+"权限";
    for(const s of flowOf(draft).steps){
      if((s.avoid===step.label||step.avoid===s.label)&&draft.slots[s.label]?.includes(p.key))return "制单与审核须分开";
    }
    return "";
  }
  function choose(step,btn){
    const {people,units,data}=context(),chosen=new Set(draft.slots[step.label]||[]);
    const recent=[...new Set(records().flatMap(p=>p.slots[step.label]||[]))].slice(0,5);
    const original=btn.closest(".mg-dialog");
    picker=document.createElement("dialog");picker.className="mg-dialog mg-person-picker";
    picker.setAttribute("aria-label","选择计划负责人");
    picker.innerHTML=`<div class="mg-pick-inner"><header><h2>选择人员 · ${e(step.label)}</h2><button type="button" class="sd-icon" data-cancel aria-label="关闭选人">${icon("close")}</button></header>
      <div class="mg-pick-filters">${search("姓名、工号、部门或岗位","","lookup")}
        ${select("department",deptList(),"","全部部门",'aria-label="按部门选择"')}
        ${select("eligible",items({yes:"可选人员",all:"全部人员",recent:"最近选择"}),"yes",null,'aria-label="候选范围"')}</div>
      <div class="mg-pick-info"><span>${e(draft.team)}　/　${e(step.menu+" · "+step.op)}　/　${step.multi?"可多选":"单选"}</span><b></b></div>
      <div class="mg-candidates"></div>
      <footer><span></span><button type="button" class="sd-button" data-cancel>取消</button><button type="button" class="sd-button mg-primary" data-confirm>确认选择</button></footer></div>`;
    host().append(picker);
    const scope=picker;
    const candidates=scope.querySelector(".mg-candidates");
    const map=people.map(p=>({p,reason:eligible(p,step),load:workload(p.key).length}));
    function draw(){
      const dept=val(scope,"department"),q=val(scope,"lookup"),kind=val(scope,"eligible");
      const result=map.filter(({p,reason})=> (!dept||p.dept.key===dept||p.dept.path.some(u=>u.key===dept))
        &&searchMatch(p.search,q)&&(kind==="all"||(!reason&&(kind!=="recent"||recent.includes(p.key)))))
        .sort((a,b)=>Number(!!a.reason)-Number(!!b.reason)||Number(recent.includes(b.p.key))-Number(recent.includes(a.p.key))||a.load-b.load);
      scope.querySelector(".mg-pick-info b").textContent=`${result.length} 人`;
      candidates.innerHTML=result.map(({p,reason,load})=>`<label class="mg-candidate ${reason?"blocked":""}">
        <input type="${step.multi?"checkbox":"radio"}" name="candidate" value="${p.key}" ${chosen.has(p.key)?"checked":""} ${reason?"disabled":""}>
        ${identity(p)}<span><b>${e(p.name)} ${p.same?tag("同名","warm"):""}${p.number?`<small>${e(p.number)}</small>`:""}</b>
        <small>${e(p.dept.full)}　·　${e(p.title||"待补充")}</small></span>
        <span>${reason?tag(reason):`${recent.includes(p.key)?tag("最近选择"):""}<small>预排 ${load} 项</small>`}</span></label>`).join("")||
        empty("暂无匹配人员",`<p>可切换到「全部人员」查看原因。请先核对员工岗位、角色和办理组。</p>`);
      update();
    }
    function update(){
      scope.querySelector("footer span").textContent=`已选 ${chosen.size} 人　${names([...chosen])}`;
      scope.querySelector("[data-confirm]").disabled=[...chosen].some(id=>eligible(person(id),step));
    }
    scope.addEventListener("input",ev=>{if(ev.target.name==="lookup")draw();});
    scope.addEventListener("change",ev=>{
      if(ev.target.name==="candidate"){
        if(!step.multi)chosen.clear();
        if(ev.target.checked)chosen.add(ev.target.value);else chosen.delete(ev.target.value);
        update();
      }else draw();
    });
    scope.addEventListener("click",ev=>{
      if(ev.target.closest("[data-cancel]")||ev.target===scope)scope.close();
      if(ev.target.closest("[data-confirm]")){
        draft.slots[step.label]=[...chosen];
        scope.close();slotRows(original);t.dirty();
      }
    });
    scope.addEventListener("close",()=>{scope.remove();picker=null;});
    draw();scope.showModal();scope.querySelector("input[type=search]").focus();
  }
  const host=()=>document.getElementById("staff-directory");


  function slotRows(dlg) {
    const steps=flowOf(draft).steps;
    dlg.querySelector(".mg-slot-list").innerHTML=steps.map((s,i)=>{
      const ids=draft.slots[s.label]||[],locked=i<draft.index;
      return `<div class="mg-slot"><div><b>${e(s.label)}</b><small>${e(s.menu)} · ${e(s.op)}</small></div>
        <div>${ids.map(k=>`<span class="mg-person-token" title="${e(person(k).dept.full)}">${identity(person(k),22)}${e(person(k).name)}
          ${person(k).same?" · "+e(person(k).dept.name):""}${locked?"":`<button type="button" aria-label="移除${e(person(k).name)}" data-remove="${k}" data-step="${i}">${icon("close")}</button>`}</span>`).join("")||'<small>待安排</small>'}</div>
        ${locked?tag("已完成"):`<button class="sd-button" type="button" aria-label="选择${e(s.label)}" data-choose="${i}" ${draft.team?"":"disabled"}>${ids.length?"调整":s.multi?"选择多人":"选择"}</button>`}</div>`;
    }).join("");
  }
  function edit(key="",source={}){
    const {catalog:c,plans}=context().data;
    const existing=plans[key],flow=Object.hasOwn(c.flows,source.flow)?source.flow:"订单全流程";
    const sourceRows=c.sources[c.flows[flow].type];
    const target=source.ref&&sourceRows.find(r=>r.id===source.ref||r.code===source.ref);
    draft=existing?structuredClone(existing):{flow,label:"",ref:target?.id||"",team:target?.team||"",due:"",slots:{},index:0};
    const attrs=existing?"disabled":"";
    const html=`<p class="mg-callout">${source.ref&&!target?"当前单据不可用，请核对来源后再预排。":"人员安排只用于模拟，不会修改业务数据、开户或发送任务。"}</p>
      <div class="mg-fields">${field("业务流程",select("flow",Object.keys(c.flows),draft.flow,null,attrs))}
      ${field("计划完成日",input("due",draft.due,"",10,'type="date"'))}
      ${field("关联来源",select("ref",[],"","独立预排",attrs),true)}
      ${field("预排名称 *",input("label",draft.label,"例如　下周交付安排",100))}
      ${field("办理组 *",select("team",c.teams,draft.team,"请选择办理组",attrs))}
      </div><h3>按节点选择人员</h3><div class="mg-slot-list"></div><div class="mg-last">${reason(!!existing)}</div>`;
    const dlg=open(existing?"调整预排":"新建业务预排",html,d=>{
      const payload={id:key,flow:draft.flow,team:draft.team,ref:draft.ref,slots:draft.slots,label:val(d,"label").trim(),due:val(d,"due")};
      if(!payload.team)return fail("请先选择办理组。");
      if(!payload.ref&&!payload.label)return fail("请填写独立预排的名称。");
      if(!Object.values(payload.slots).some(ids=>ids.length))return fail("请至少选择一名计划负责人。");
      save("plan",payload,val(d,"reason"),item=>show(item.ids[0]));
    },{size:"wide",submit:existing?"保存调整":"保存预排",hint:"未选完可先保存为草稿"});
    const ref=dlg.querySelector("[name=ref]"),team=dlg.querySelector("[name=team]"),label=dlg.querySelector("[name=label]");
    function setup(reset=false){
      const type=flowOf(draft).type;
      const targets=c.sources[type];
      const selected=targets.find(r=>r.id===draft.ref);
      ref.innerHTML=t.options(targets.map(r=>({key:r.id,name:r.name,disabled:!c.teams.includes(r.team)})),draft.ref,"独立预排");
      if(selected)draft.team=selected.team||"";
      team.value=draft.team;
      team.disabled=!!existing||!!selected;
      label.disabled=!!selected;
      if(selected)label.value=selected.name;
      else if(reset)label.value="";
      slotRows(dlg);
    }
    dlg.addEventListener("change",ev=>{
      const f=ev.target;
      if(!["flow","ref","team"].includes(f.name))return;
      const was=draft[f.name];
      const newTeam=f.name==="ref"?c.sources[flowOf(draft).type].find(x=>x.id===f.value)?.team:f.value;
      if((f.name!=="ref"||newTeam&&newTeam!==draft.team)&&Object.values(draft.slots).some(arr=>arr.length)){
        f.value=was;fail("更换流程或办理组前，请先移除已选人员，以免丢失分工。");return;
      }
      draft[f.name]=f.value;
      if(f.name==="flow"){draft.ref="";draft.slots={};}
      setup(f.name!=="team");
    });
    dlg.addEventListener("click",ev=>{
      const btn=ev.target.closest("button");
      if(!btn)return;
      if(btn.hasAttribute("data-choose"))choose(flowOf(draft).steps[Number(btn.dataset.choose)],btn);
      if(btn.dataset.remove){
        const key=flowOf(draft).steps[Number(btn.dataset.step)].label;
        draft.slots[key]=draft.slots[key].filter(x=>x!==btn.dataset.remove);
        slotRows(dlg);t.dirty();
      }
    });
    setup();
  }
  function show(key) {
    mode="list";filter=query="";focus(key);render();
  }
  function handle(cmd,key){
    if(cmd==="directory"){
      t.navigate("");
      return;
    }
    if(cmd==="mode"){mode=key;query=filter="";render();}
    if(cmd==="plan")edit(key);
    if(cmd==="viewPlan")show(key);
    if(cmd==="advance"){
      const p=context().data.plans[key];
      save("move",{id:key,move:p.status==="草稿"?"start":"next"},"",()=>show(key));
    }
    if(cmd==="back"||cmd==="cancelPlan"){
      const label=cmd==="back"?"退回上一步":"撤销预排";
      open(label,`<p class="mg-callout">${e(context().data.plans[key].label)}　·　只影响本次模拟，保留流转记录。</p>${reason(true)}`,
        d=>save("move",{id:key,move:cmd==="back"?"back":"cancel"},val(d,"reason"),()=>show(key)),{submit:label,size:"small"});
    }
  }
  function clear(){filter=query="";mode="list";draft=null;picker=null;}
  function ready(){
    const source=window.NodoStaffIntent;
    if(source){
      delete window.NodoStaffIntent;
      if(source.overview){mode="workload";render();return;}
      edit("",source);
    }
  }
  return {clear,handle,content,toolbar,ready,search:v=>query=v,filter:v=>filter=v};
};

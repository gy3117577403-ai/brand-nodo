/* Bound employees share the quote ledger. Only projected fields enter this page. */
"use strict";
const base="/api/workspace/quote-ledger";
const $=selector=>document.querySelector(selector);
const d=$("dialog"), form=$("#edit"), body=$(".body"), footer=$("footer");
const e=value=>String(value??"").replace(/[&<>"']/g,x=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[x]));
const button=(label,attrs="",main=false)=>`<button type="button" ${attrs} ${main?'class="primary"':""}>${e(label)}</button>`;
const option=(v,label)=>`<option value="${e(v)}">${e(label)}</option>`;
const label=(name,control,wide=false)=>`<label ${wide?'class="wide"':""}>${e(name)}${control}</label>`;
const input=(name,value="",attrs="")=>`<input name="${name}" value="${e(value)}" ${attrs}>`;
const money=new Intl.NumberFormat("zh-CN",{style:"currency",currency:"CNY"});
const format=(k,v)=>{
  if(v==null||v==="")return "—";
  if(k.endsWith("Cents"))return money.format(v/100);
  if(k==="progress")return v+"%";
  if(k==="unitPrices")return v.map((p,i)=>"第 "+(i+1)+" 项　"+(p==null?"—":money.format(p/100))).join("\n");
  if(["createdAt","updated","submittedAt"].includes(k))return v.slice(0,16).replace("T"," ");
  if(k==="lines")return v.map(l=>[l.name,l.model,l.material,l.specification,l.quantity+l.unit].filter(Boolean).join(" · ")).join("\n");
  if(k==="files")return v.map(x=>x.name).join("、")||"—";
  return v;
};
let state,record,operation="",dirty=false,pending=false,generation=0,opening=0,clearTimer;
const scheme=matchMedia("(prefers-color-scheme:dark)");
function theme(){document.documentElement.dataset.theme=scheme.matches?"dark":"light";}
theme();scheme.addEventListener("change",theme);
let group="",view="";
function endpoint(suffix){
  const url=new URL(base+suffix,location.origin);
  if(group)url.searchParams.set("group",group);
  return url.href;
}
async function api(suffix="",data){
  const response=await fetch(endpoint(suffix),{cache:"no-store",credentials:"same-origin",...(data?{
    method:"POST",headers:{"Content-Type":"application/json","X-NODO-Request":"sales-workspace"},body:JSON.stringify(data)
  }:{})});
  const result=await response.json();
  if(!response.ok)throw Object.assign(new Error(result.error||"报价暂不可用"),{status:response.status});
  return result;
}
function clear(){
  $("#records").onclick=null;batchSources=[];
  generation++;opening++;state=record=null;dirty=false;
  if(d.open)d.close();
  $("#query").value="";
  for(const select of [$("#group"),$("#view")]){select.replaceChildren();select.hidden=true;}
  for(const key of ["#records","#count","#person","#stage","#print",".body","footer","#error","#message"])$(key).textContent="";
  $("#inbox").replaceChildren();$("#inbox").hidden=$("#stage").hidden=$("#create").hidden=true;
}
function report(err){
  if(err.status===401||err.status===403||err.status===404){clear();group=view="";}
  const notice=d.open?$("#error"):$("#message");
  notice.hidden=false;notice.textContent=err.message;
  if(d.open)notice.focus();
}
const smallScreen=matchMedia("(max-width:800px)");
  smallScreen.addEventListener("change",()=>{if(state)list();});
  function displayCards(items,cols,style,kind,pivot){
    const mobile=kind==="card",titles=mobile?style.mobileTitles:style.titles;
    const heading=style.label&&cols.includes(style.label)?style.label:cols[0];
    const size={small:210,mid:270,large:338}[style.size]||270;
    const card=r=>`<article class="q-tile">${window.quotePanels.cover(r,style.cover,endpoint("/"+r.id+"?mode=cover&source="+style.cover),e)}<header><strong>${e(format(heading,r.values[heading]))}</strong>
      ${button("查看",`data-open="${e(r.id)}"`)}</header>${rowActions(r)}<dl style="--cols:${mobile?style.span||1:1}">${cols.filter(k=>k!==heading).map(k=>
        `<div>${titles===false?"":`<dt>${e(state.fields[k])}</dt>`}<dd>${e(format(k,r.values[k]))}</dd></div>`).join("")}</dl>`+
      (mobile&&style.byline?`<p class="note">${["owner","submittedAt"].filter(k=>cols.includes(k)&&r.values[k]).map(k=>e(format(k,r.values[k]))).join(" · ")}</p>`:"")+"</article>";
    if(kind!=="board")return `<div class="q-gallery" style="--size:${size}px">${items.map(card).join("")}</div>`;
    const buckets=new Map();
    if(style.emptyGroups&&["stage","state"].includes(pivot))for(const name of state.options?.[pivot]||[])buckets.set(name,[]);
    for(const item of items){
      const name=item.values[pivot]?format(pivot,item.values[pivot]):"未分类";
      if(!style.unclassified&&name==="未分类")continue;
      if(!buckets.has(name))buckets.set(name,[]);
      buckets.get(name).push(item);
    }
    return `<div class="q-board" style="--size:${size}px">${[...buckets].map(([n,rows])=>`<section><h3>${e(n)} <small>${rows.length}</small></h3>${rows.map(card).join("")}</section>`).join("")}</div>`;
  }
  function gantt(items,cols,s){
    const day=v=>{const stamp=Date.parse(String(v||"").slice(0,10));return Number.isFinite(stamp)?stamp/86400000:null;};
    const rows=items.map(r=>({r,a:day(r.values[s.start]),b:day(r.values[s.end])}));
    const pts=rows.flatMap(x=>[x.a,x.b]).filter(n=>n!==null);
    const start=pts.reduce((a,b)=>Math.min(a,b),pts[0]||0),end=pts.reduce((a,b)=>Math.max(a,b),pts[0]||0);
    const scale={day:46,week:16,month:5,quarter:2}[s.scale]||16;
    const total=Math.max(1,end-start+1),width=Math.min(48000,Math.max(640,total*scale));
    const ticks=Math.min(total,Math.floor(width/116)),name=s.label||cols[0];
    const dates=Array.from({length:ticks},(_,i)=>new Date((start+Math.floor(i*total/ticks))*86400000).toISOString().slice(0,10));
    const head=pts.length?dates.map(v=>`<span>${v}</span>`).join(""):"开始或结束时间待填写";
    return `<div class="q-gantt" style="--axis:${width}px"><div class="q-project">项目</div><div class="q-axis">${head}</div>${rows.map(({r,a,b})=>{
      const valid=a!==null&&b!==null&&b>=a;
      const progress=window.quotePanels.progress(r.values,s);
      const caption=valid?`${format(s.start,r.values[s.start])} 至 ${format(s.end,r.values[s.end])}`:a!==null&&b!==null?"结束时间早于开始时间":"待补日期";
      return `<div class="q-project">${button(format(name,r.values[name]),`data-open="${e(r.id)}"`)}${rowActions(r)}</div><div class="q-period" title="${e(caption)}">`+
        (valid?`<i style="left:${(a-start)/total*100}%;width:${(b-a+1)/total*100}%;${progress?"--done:"+progress:""}"></i>`:"")+`<span>${e(caption)} ${e(progress)}</span></div>`;
    }).join("")}</div>`;
  }
  function viewSummary(list,fields,style){
    const rules=window.quotePanels.summaryRules(style,fields);
    const totals=window.quotePanels.summarize(list,rules,state.fields,r=>r.values,format,e);
    return totals?'<p class="q-total">'+totals+'</p>':"";
  }
function shortcutButton(id,t,attrs){
  return button(t.name,`${attrs}="${e(id)}" data-tone="${e(t.tone||"normal")}"`,t.tone==="primary");
}
function approvalState(status,brief=false){
   if(!status)return "";
   const label=`${status.name} · ${status.mode}${status.mode==="会签"?` ${status.done}/${status.total}`:""}`;
   if(brief)return `<span class="stage">${e(label)}</span>`;
   return `<p class="wide note">V${status.version}　${e(label)}${status.pending?.length?"　待办理　"+e(status.pending.join("、")):""}</p>`;
 }
 function branchChoice(info,hidden=false){
   if(!info.manual&&!info.branches?.length)return "";
   const choices=(info.branches||[]).map(a=>option(a.id,a.name)).join("");
   return `<label class="wide" ${hidden?"hidden":""}>手动选择分支<select name="branch" required ${hidden?"disabled":""}>
     ${option("",choices?"请选择下一分支":"没有可用分支，请联系管理员")}${choices}</select></label>`;
 }
function rowActions(r){
  const markup=Object.entries(r.buttons||{}).filter(([,t])=>t.position==="list")
    .map(([key,t])=>shortcutButton(key,t,`data-source="${e(r.id)}" data-custom`)).join("");
  return approvalState(r.approval,true)+(r.copies?button("抄送"+(r.copies.unread?" · "+r.copies.unread:"记录"),`data-inbox="${e(r.id)}"`):"")+
    (r.tasks?.length?button("跟进任务",`data-inbox="${e(r.id)}"`):"")+
    (r.mentions?button("@我 "+r.mentions,`data-mentions="${e(r.id)}"`):"")+(markup?`<div class="q-shortcuts">${markup}</div>`:"");
}
let batchSources=[];
function startButton(key,rows){
  const config=rows[0]?.tools?.[key]||rows[0]?.buttons?.[key];
  if(!config)throw new Error("权限或配置已变化，请刷新列表。");
  if(config.action==="edit")return setup(false,key);
  shortcut=key;
  batchSources=rows.map(({id,revision})=>({id,revision}));
  const pick=config.position==="batch";
  const entries=rows.map(({values},i)=>{
    const caption=e([values.code,values.subject].filter(Boolean).join(" · ")||"报价 "+(i+1));
    return `<label class="q-source">${pick?`<input type="checkbox" name="source" value="${i}">`:""}${caption}</label>`;
  }).join("");
  show("fromSources",config.name,`<p class="note">根据所选报价新增草稿，复用已有客户、项目和产品规格。不会复制价格、附件和审批记录。</p>`+
    (pick?`<p class="note">请选择 1 至 50 条来源报价。</p>`:"")+entries,"确认新增");
}
function list(){
  if(!state)return;
  const text=$("#query").value.toLocaleLowerCase().trim(),stage=$("#stage").value;
  const active=state.views[view], match=(field,value,q)=>String(format(field,value)).toLocaleLowerCase().includes(q.toLocaleLowerCase());
  const box=$("#inbox").value;
  const visible=state.records.filter(r=>(!box||({cc:r.copies,unread:r.copies?.unread,tasks:r.tasks?.length,todo:r.tasks?.some(t=>!t.completed)})[box])&&(!stage||r.values.stage===stage)&&
    window.quotePanels.passes(r.values,active?.where,active?.logic)&&
    Object.entries(active?.filters||{}).every(([k,v])=>Object.hasOwn(r.values,k)&&match(k,r.values[k],v))&&
    (!text||Object.entries(r.values).some(([k,v])=>match(k,v,text))));
  const common=["code","customer","subject","owner","stage","amountCents","state"];
  const style=active?.style||{},mobile=smallScreen.matches;
  const fields=mobile&&style.mobileFields?.length?style.mobileFields:active?.columns||[...new Set([...common,...Object.keys(state.fields)])].filter(k=>visible.some(r=>Object.hasOwn(r.values,k))).slice(0,7);
  if(active){
    const rules=[{key:active.sort,order:active.descending?"desc":"asc"},...(active.sorts||[])];
    if((mobile?style.mobile:style.desktop)!=="table")rules.unshift({key:active.group,order:"asc"});
    if(rules.some(rule=>rule.key))visible.sort((a,b)=>window.quotePanels.compare(a.values,b.values,rules));
  }
  const kind=mobile&&!(style.desktop==="tree"&&style.treeSource==="parent")?style.mobile:style.desktop;
  if(kind==="board"&&!style.unclassified){
    for(let i=visible.length-1;i>=0;i--)if([null,undefined,""].includes(visible[i].values[active.group]))visible.splice(i,1);
  }
  const grouping=window.quotePanels.groupRules(style,active?.group,fields);
  $("#count").textContent="共 "+visible.length+" 份报价";
  $("#records").style.setProperty("--table-width",(115*fields.length+105)+"px");
  $("#records").dataset.height=(mobile?style.mobileHeight:style.height)||"auto";
  $("#records").classList.toggle("mobile-grid",!!active&&mobile&&kind==="table");
  $("#records").innerHTML=!visible.length?`<p class="empty">${state.records.length?"没有匹配的报价":"当前范围内暂无报价"}</p>`:
    ["board","gallery","card"].includes(kind)?displayCards(visible,fields,style,kind,active.group):
kind==="gantt"?gantt(visible,fields,style):
    kind==="tree"?window.quotePanels.levels(visible,{...style,head:fields[0],label:fields.includes(style.label)?style.label:""},state.fields,(r,k)=>format(k,r.values[k]),r=>{
      const head=fields.includes(style.label)?style.label:fields[0],tail=fields.filter(k=>k!==head&&!style.levels.includes(k));
      return `<article><strong>${e(format(head,r.values[head]))}</strong><small>${tail.map(k=>e(format(k,r.values[k]))).join("　")}</small>
        ${button("查看",`data-open="${e(r.id)}"`)}${rowActions(r)}</article>`;
    },e):
    `<table><thead><tr>${fields.map(k=>`<th scope="col">${e(state.fields[k])}</th>`).join("")}<th scope="col">操作</th></tr></thead>
    <tbody>${window.quotePanels.grouped(visible,grouping,state.options,(r,k)=>format(k,r.values[k]),
      (k,n,depth,items)=>`<tr class="group-title"><th colspan="${fields.length+1}" style="padding-left:${12+depth*18}px">
        ${e(state.fields[k])}　${e(n)}　${items.length} 条 ${window.quotePanels.summarize(items,window.quotePanels.summaryRules(style,fields),state.fields,r=>r.values,format,e)}</th></tr>`,
      items=>items.map(r=>`<tr>${fields.map(k=>`<td data-label="${e(state.fields[k])}"><span ${k==="stage"&&r.values[k]?'class="stage"':""}>${e(format(k,r.values[k]))}</span></td>`).join("")}
        <td>${button("查看",`data-open="${e(r.id)}"`)}${rowActions(r)}</td></tr>`).join(""))}</tbody></table>`;
  const batch=new Map();
  for(const r of visible)for(const [key,t] of Object.entries(r.buttons||{}))if(t.position==="batch")batch.set(key,t);
  if(batch.size)$("#records").insertAdjacentHTML("afterbegin",`<div class="q-shortcuts q-batch">${[...batch].map(([key,t])=>shortcutButton(key,t,"data-batch")).join("")}</div>`);
  $("#records").onclick=ev=>{
    const control=ev.target.closest("button");if(!control)return;
    const {open,source,custom,batch}=control.dataset;
    if(control.dataset.inbox)return openRecord(control.dataset.inbox,"",false,true);
    if(control.dataset.mentions)return openRecord(control.dataset.mentions,"",true);
    if(open||source)return openRecord(open||source,custom);
    if(batch){record=null;startButton(batch,visible.filter(r=>r.buttons?.[batch]?.position==="batch"));}
  };
  if(visible.length)$("#records").insertAdjacentHTML("beforeend",viewSummary(visible,fields,style));
}
async function load(message=""){
  const serial=++generation;
  $("#refresh").disabled=true;$("#message").textContent="正在核对报价权限…";
  try{
    const data=await api();
    if(generation!==serial)return;
    state=data;$("#person").textContent=data.name;$("#create").hidden=!data.create.length;
    group=data.group||"";
    data.groups??={};
    data.views??={};
    const groups=$("#group"),views=$("#view");
    groups.innerHTML=Object.entries(data.groups).map(([k,v])=>option(k,v)).join("");
    groups.value=group;groups.hidden=groups.options.length<2;
    views.innerHTML=option("","默认表格")+Object.entries(data.views).map(([k,v])=>option(k,v.name)).join("");
    if(!Object.hasOwn(data.views,view))view="";
    views.value=view;views.hidden=views.options.length<2;
    const inbox=$("#inbox"),previous=inbox.value;
    const unread=data.records.reduce((n,item)=>n+(item.copies?.unread||0),0);
    const todo=data.records.reduce((n,item)=>n+(item.tasks?.filter(t=>!t.completed).length||0),0);
    inbox.innerHTML=option("","全部报价")+(data.records.some(r=>r.copies)?option("cc","抄送我的")+option("unread",`未读抄送（${unread}）`):"")+
      (data.records.some(r=>r.tasks)?option("tasks","我的跟进任务")+option("todo",`待完成（${todo}）`):"");
    inbox.hidden=inbox.options.length===1;
    if([...inbox.options].some(o=>o.value===previous))inbox.value=previous;
    inbox.onchange=list;
    const stage=$("#stage"),last=stage.value;
    const choices=[...new Set(data.records.map(x=>x.values.stage).filter(Boolean))];
    stage.innerHTML=option("","全部阶段")+choices.map(v=>option(v,v)).join("");
    stage.hidden=!choices.length;if(choices.includes(last))stage.value=last;
    $("#message").textContent=message||(data.create.length&&!data.customers.length?"当前没有本人负责的可用客户，暂时无法发起报价。":"");
    $("#create").disabled=!!data.create.length&&!data.customers.length;
    list();
  }catch(err){if(generation===serial){clear();report(err);}}
  finally{$("#refresh").disabled=false;}
}
function facts(values,id){
  return `<dl class="facts">${Object.entries(values).map(([k,v])=>`<div ${["files","lines","costNote","opinion"].includes(k)?'class="wide"':""}>
    <dt>${e(state.fields[k])}</dt><dd>${k==="files"&&v.length&&id?`<span class="files">${v.map(f=>f.id?
      `<a href="${e(endpoint("/"+encodeURIComponent(id)+"?mode=download&file="+encodeURIComponent(f.id)))}" download>${e(f.name)}</a>`:e(f.name)).join("")}</span>`:e(format(k,v))}</dd></div>`).join("")}</dl>`;
}
function show(action,title,html,confirm,buttons=""){
  operation=action;dirty=false;$("#heading").textContent=title;
  $("#error").hidden=true;body.innerHTML=html;body.scrollTop=0;
  footer.innerHTML=buttons+(confirm?button("取消","data-back")+`<button class="primary" type="submit">${e(confirm)}</button>`:"");
  if(!d.open)d.showModal();
  (body.querySelector("input,select,textarea")||footer.querySelector("button")||$("[data-back]")).focus({preventScroll:true});
}
let shortcut="";
function detail(){
  shortcut="";batchSources=[];
  const keys=Object.keys(record.rights).filter(k=>!["view","download","comment"].includes(k));
  const buttons=Object.entries(record.tools||{}).filter(([,t])=>t.kind==="button"&&t.position==="detail").map(([id,t])=>shortcutButton(id,t,"data-tool")).join("")+
    keys.map(k=>button(state.actions[k],`data-do="${k}"`,["submit","review","cost","dispatch"].includes(k))).join("");
show("view",(record.values.code||"报价详情")+(record.approvalStep?" · "+record.approvalStep:""),approvalState(record.approval)+facts(record.values,record.id),"",
    (hasInbox(record.id)?button("抄送与任务","data-show-inbox"):"")+
    (record.rights.comment?button("评论","data-discuss"):"")+buttons);
}
function showDiscussion(){
  const id=record.id,path="/"+id+"?mode=comments";
  show("comments","评论 · "+(record.values.code||"报价详情"),'<section class="quote-notes"></section>',"",button("返回详情","data-back"));
  window.quoteDiscussion($(".quote-notes"),{id,escape:e,
    read:before=>api(path+"&before="+encodeURIComponent(before)),
    write:data=>api(path,data),href:key=>endpoint(path+"&file="+encodeURIComponent(key)),
    modified:value=>{dirty=value;},lock:value=>{pending=value;},
    onRead:count=>{const r=state?.records.find(r=>r.id===id);if(r){r.mentions=count;list();}}
  });
}
function hasInbox(id){
  return state.records.some(r=>r.id===id&&(r.copies||r.tasks?.length));
}
async function showInbox(){
  const id=record.id,source=state.records.find(r=>r.id===id);
  if(!source)return;
  const {items}=await api("/"+id+"?mode=inbox",{id,action:"readCopies"});
  if(record?.id!==id)return;
  if(source.copies){
    source.copies.unread=0;
    const unread=$("#inbox").querySelector('[value="unread"]');
    if(unread)unread.textContent="未读抄送（"+state.records.reduce((n,r)=>n+(r.copies?.unread||0),0)+"）";
    list();
  }
  show("inbox","抄送与任务 · "+(record.values.code||"报价"),(source.tasks||[]).map(task=>
    `<div class="q-assignment"><strong>${e(task.destination)}</strong><span>截止 ${e(task.due)} · ${task.completed?"已完成":"待完成"}</span>
    ${button(task.completed?"重新打开":"标记完成",`data-finish="${e(task.id)}"`)}</div>`).join("")+
    items.map(item=>`<div class="q-assignment"><strong>${e(item.event)}</strong><span>${e(format("updated",item.at))} · 已读</span></div>`).join(""),
    "",button("查看报价","data-back"));
}
async function openRecord(id,key,notes=false,inbox=false){
  const token=++opening;
  try{
    const data=await api("/"+encodeURIComponent(id));
    if(token!==opening)return;
    record=data;
    if(inbox){await showInbox();return;}
    if(key){
      if(data.tools?.[key]?.position!=="list")throw new Error("按钮已失效，请刷新后重试。");
      startButton(key,[record]);
    }else if(notes&&data.rights.comment)showDiscussion();else detail();
  }catch(err){if(token===opening)report(err);}
}
const line=()=>`<div class="line"><div class="subhead"><h3>产品明细</h3>${button("移除","data-remove")}</div>
  <div class="formgrid">${label("产品名称",input("name","","maxlength=150 required"),true)}
  ${label("系列",'<select name="series"><option>JA</option><option>JE</option></select>')}
  ${label("材质",input("material","","placeholder=如SECC required maxlength=60"))}
  ${label("数量（台）",input("quantity",1,"type=number min=1 max=999999 required"))}
  ${["宽","高","深"].map((k,n)=>label(k+"（mm）",input(["width","height","depth"][n],"","type=number min=1 max=100000 required"))).join("")}</div></div>`;
function setup(create,tool=""){
  shortcut=tool;
  const fields=create?state.create:tool?record.tools[tool].fields:record.rights.edit, values=create?{}:{...record.values,...record.tools[tool]?.preset}, choices=create?state.choices:record.choices;
  const control=(k,html,wide=false)=>fields.includes(k)?label(state.fields[k],html,wide):"";
  let html=create?control("customer",`<select name="customer" required>${option("",state.customers.length?"选择已有客户":"暂无本人负责的可用客户")}${state.customers.map(c=>option(c.id,c.name)).join("")}</select>`,true):"";
  html+=control("subject",input("subject",values.subject,"required maxlength=200"),true)+control("due",input("due",values.due,"type=date"),true);
html+=control("projectType",`<select name="projectType">${option("","请选择")}${["钣金","成套","起重","配件与服务"].map(n=>`<option ${values.projectType===n?"selected":""}>${e(n)}</option>`).join("")}</select>`)+
    control("progress",input("progress",values.progress,"type=number min=0 max=100 step=1"))+
    control("requirement",`<textarea name="requirement" maxlength="2000">${e(values.requirement)}</textarea>`,true);
  for(const [k,items] of Object.entries(choices)){
    const choices=Object.entries(items);
    const auto=state.automatic?.includes(k);
    const required=k==="reviewer"&&choices.length>1&&!auto;
    html+=control(k,`<select name="${k}" ${required?"required":""}>${option("",auto?"按生效分支分派":required?"选择审批人":"暂不指定")}${choices.map(([key,name])=>
      `<option value="${e(key)}" ${create&&!auto&&choices.length===1?"selected":""}>${e(name)}</option>`).join("")}</select>`);
  }
  show(create?"create":"edit",create?"发起报价":tool?record.tools[tool].name:"编辑草稿",`<div class="formgrid">${html}</div>`+
    (create?`<div class="subhead"><h3>报价产品</h3>${button("添加明细","data-add")}</div><div id="lines">${line()}</div>`:""),"保存草稿");
  if(create)qRemove();
}
function qRemove(){
  const rows=form.querySelectorAll(".line");
  rows.forEach((el,i)=>{el.querySelector("h3").textContent="产品 "+(i+1);el.querySelector("button").hidden=rows.length<=1;});
}
function download(values){
  const safe=v=>`"${String(v).replace(/^\s*[=+@-]/,s=>"'"+s).replaceAll('"','""')}"`;
  const rows=Object.entries(values).map(([k,v])=>[state.fields[k],format(k,v)].map(safe).join(","));
  const href=URL.createObjectURL(new Blob(["\uFEFF"+rows.join("\r\n")],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=href;a.download="销售报价.csv";a.click();setTimeout(()=>URL.revokeObjectURL(href),1000);
}
async function action(k,template=null){
  const current=record, title=state.actions[k];
  if(k==="edit")return setup(false);
  if(k==="print"&&template===null){
    const choices=Object.entries(record.tools||{}).filter(([,v])=>v.kind==="print");
    if(choices.length)return show("choosePrint","选择打印模板",
      '<div class="formgrid">'+(record.systemPrint===false?"":button("系统打印",'data-template=""'))+choices.map(([id,t])=>button(t.name,`data-template="${e(id)}"`)).join("")+"</div>","",button("返回","data-back"));
  }
  if(k==="print"||k==="export"||k==="submit"){
    const data=await api("/"+record.id+"?mode="+(k==="submit"?"calculate":k)+(template?"&tool="+encodeURIComponent(template):""));
    if(current!==record||!d.open)return;
    if(k==="export")return download(data.values);
    if(k==="print"){
const tool=template?record.tools[template]:null;
      if(tool){
        const print={...tool,fields:tool.fields.filter(k=>Object.hasOwn(data.values,k))};
        $("#print").innerHTML=window.quotePrint.markup(print,state.fields,k=>format(k,data.values[k]),e);
        const style=document.createElement("style");style.textContent=window.quotePrint.page(tool.layout);$("#print").prepend(style);
      }else $("#print").innerHTML="<h1>销售报价</h1>"+facts(data.values);
      d.close();
      try{window.print();}finally{$("#print").textContent="";if(current===record)d.showModal();}
      return;
    }
    if(data.revision!==record.revision||!Number.isSafeInteger(data.amountCents))throw new Error("报价已变化或金额无效，请重新打开。");
    return show(k,title,`<p class="note">请确认本次送审金额。送审后草稿将锁定。</p>
      ${facts({amountCents:data.amountCents})}${input("amountCents",data.amountCents,'type="hidden"')}
      ${data.graphVersion?input("graphVersion",data.graphVersion,'type="hidden"'):""}${data.branches?.length?`<div class="formgrid">${branchChoice(data)}</div>`:""}`,"确认送审");
  }
  let content="";
  if(["transfer","stop","resume"].includes(k)){
    const check=await api("/"+current.id+"?mode="+k);
    if(current!==record||!d.open)return;
    if(check.revision!==current.revision)throw new Error("报价已变更，请重新打开。");
    const hint=k==="stop"?"结束后将从当前负责人的待办中移除，不会生成正式报价。":k==="resume"?"从结束前的节点继续办理。":"仅能转交给本节点已获授权的人员。";
    content=`<p class="wide note">${e(check.node)}　${e(hint)}</p>`;
    if(k==="transfer")content+=label("原负责人",e(check.name)+input("from",check.owner,"type=hidden"))+
      label("新负责人",`<select name="to" required>${option("","请选择")}${Object.entries(check.choices).map(([id,n])=>option(id,n)).join("")}</select>`);
    content+=label("变更原因",'<textarea name="reason" maxlength="200" rows="3" required></textarea>',true);
  }else if(k==="revise"){
    content='<p class="wide note">退回意见　'+e(current.values.opinion)+'</p>'+
      current.values.unitPrices.map((p,i)=>label((i+1)+" · "+current.values.lines[i].name+"　单价（元）",
        input("unitPrices",p==null?"":(p/100).toFixed(2),"type=number required step=0.01 min=0 max=1000000000"),true)).join("");
  }else if(k==="review"){
    content=approvalState(current.approval)+label("审批结果",`<select name="decision" required>${option("","请选择")}${option("approve","批准")}${option("return","退回修改")}</select>`,true)+branchChoice(current.approval||{},true)+
      `<label class="wide" hidden>退回意见<textarea name="opinion" maxlength="1000" rows="3" disabled></textarea></label>`;
  }else if(k==="cost"){
    content=label("核算成本（元）",input("cost","","type=number required min=0 step=0.01 max=1000000000"),true);
    if(current.rights.cost.includes("costNote"))content+=label("核算说明",'<textarea name="costNote" maxlength="1000" rows="3"></textarea>',true);
  }else if(k==="dispatch"){
    const now=new Date(),local=new Date(now-now.getTimezoneOffset()*60000).toISOString().slice(0,23);
    content=label("收件人",input("recipient","","maxlength=200 required"),true)+label("发出渠道",`<select name="channel" required>
      ${option("","请选择")}${option("email","邮件")}${option("wechat","微信")}${option("wecom","企业微信")}${option("platform","平台")}${option("other","其他")}</select>`)+
      label("实际发出时间",input("occurredAt",local,"type=datetime-local step=0.001 required"),true)+
      '<p class="note wide">仅登记已发生的发出记录，不会发送文件。</p>';
  }else content=`<p class="wide">确认对这份报价执行「${e(title)}」？</p>`;
  show(k,title,`<div class="formgrid">${content}</div>`,"确认"+title);
}
function back(force=false){
  if(pending)return;
  if(dirty&&!force){
    $("#error").hidden=false;$("#error").innerHTML="有尚未保存的修改。"+button("继续编辑","data-stay")+button("放弃修改","data-discard");
    $("[data-stay]").focus();return;
  }
  if(record&&operation!=="view")return detail();
  record=null;d.close();body.replaceChildren();footer.replaceChildren();dirty=false;
}
function dataForSave(){
  const values=Object.fromEntries(new FormData(form));
  if(operation==="create"){
    values.lines=Array.from(form.querySelectorAll(".line"),el=>{
      const row={};
      for(const c of el.querySelectorAll("input,select")){
        row[c.name]=c.type==="number"?c.valueAsNumber:c.value;
        delete values[c.name];
      }
      return row;
    });
  }
  if(operation==="cost"){values.costCents=Math.round(Number(values.cost)*100);delete values.cost;}
  if(operation==="revise")values.unitPrices=new FormData(form).getAll("unitPrices").map(v=>Math.round(Number(v)*100));
  if(operation==="submit"){
    values.amountCents=Number(values.amountCents);
    if(values.graphVersion)values.graphVersion=Number(values.graphVersion);
  }
  if(operation==="dispatch")values.occurredAt=new Date(values.occurredAt).toISOString();
  return values;
}
d.oncancel=ev=>{ev.preventDefault();back();};
form.oninput=()=>{if(operation==="comments")return;dirty=true;$("#error").hidden=true;};
form.onchange=ev=>{
  if(ev.target.name==="decision"){
    const input=form.elements.opinion,enabled=ev.target.value==="return";
    input.required=enabled;input.disabled=input.parentElement.hidden=!enabled;
    const branch=form.elements.branch;
    if(branch)branch.disabled=branch.parentElement.hidden=ev.target.value!=="approve";
  }
};
form.onclick=async ev=>{
  const button=ev.target.closest("button");
  if(!button||pending)return;
  if(button.hasAttribute("data-show-inbox"))return showInbox().catch(report);
  if(button.dataset.finish){
    const id=record.id,task=state.records.find(r=>r.id===id).tasks.find(t=>t.id===button.dataset.finish);
    pending=button.disabled=true;
    try{
      await api("/"+id+"?mode=inbox",{action:"task",id,task:task.id,version:task.version});
      d.close();record=null;
      await load(task.completed?"已重新打开任务":"已完成跟进任务");
    }catch(err){report(err);}
    finally{pending=button.disabled=false;}
    return;
  }
  if(button.hasAttribute("data-discuss"))return showDiscussion();
  if(button.hasAttribute("data-back"))return back();
  if(button.hasAttribute("data-stay")){$("#error").hidden=true;return;}
  if(button.hasAttribute("data-discard"))return back(true);
  if(button.hasAttribute("data-add")){
    $("#lines").insertAdjacentHTML("beforeend",line());
    qRemove();dirty=true;$(".line:last-child input").focus();return;
  }
  if(button.hasAttribute("data-remove")){button.closest(".line").remove();qRemove();dirty=true;return;}
  if(button.dataset.tool)return startButton(button.dataset.tool,[record]);
  if(button.dataset.do||button.hasAttribute("data-template")){
    pending=button.disabled=true;
    try{await action(button.dataset.do||"print",button.dataset.template??null);}catch(err){report(err);}
    finally{pending=button.disabled=false;}
  }
};
form.onsubmit=async ev=>{
  ev.preventDefault();
  if(pending||operation==="inbox"||operation==="comments"||operation==="view"||operation==="choosePrint")return;
  const submit=form.querySelector("[type=submit]"), serial=generation;
  pending=submit.disabled=true;
  try{
    let title=state.actions[operation];
    if(operation==="fromSources"){
      const items=record?batchSources:Array.from(form.querySelectorAll("[name=source]:checked"),n=>batchSources[+n.value]);
      if(!items.length||items.length>50)throw new Error("请选择 1 至 50 条来源报价。");
      const saved=await api("/create?tool="+encodeURIComponent(shortcut),{items});
      title="新增 "+saved.ids.length+" 份草稿";
      batchSources=[];
    }else{
      const values=dataForSave(),create=operation==="create";
      const saved=await api(create?"/create":"/"+record.id+(shortcut?"?tool="+encodeURIComponent(shortcut):""), create?values:{id:record.id,revision:record.revision,action:operation,values});
      if(saved.step==="second")title="转交复审";
      if(saved.step==="returnCost")title="退回核算";
      if(saved.step==="backReview")title="退回上一审批节点";
      if(saved.step==="waiting")title="本次会签";
      if(saved.step==="approve"&&record?.approval)title="报价审批";
      if(saved.step==="next")title="转交下一审批节点";
    }
    if(serial!==generation)return;
    d.close();dirty=false;record=null;body.replaceChildren();footer.replaceChildren();
    await load(title+"已完成");
  }catch(err){if(serial===generation)report(err);}
  finally{pending=submit.disabled=false;}
};

$("#query").oninput=list;
$("#stage").onchange=list;
$("#group").onchange=ev=>{group=ev.target.value;view="";clear();load();};
$("#view").onchange=ev=>{view=ev.target.value;list();};
$("#refresh").onclick=()=>load();
$("#create").onclick=()=>{record=null;setup(true);};
document.addEventListener("visibilitychange",()=>{
  clearTimeout(clearTimer);
  if(document.hidden){
    if(!dirty&&!pending)clear();
    else clearTimer=setTimeout(clear,300000);
  }else if(!pending){
    if(!dirty)return void load();
    const serial=generation;
    // Recheck draft visibility when resuming an unsaved form after a tab switch.
    (async()=>{
      try{
        const live=await api(record?"/"+record.id:"");
        if(generation!==serial||!dirty)return;
        if(record?(JSON.stringify(live.rights)!==JSON.stringify(record.rights)||record.revision!==live.revision):
            JSON.stringify(live.create)!==JSON.stringify(state.create)){
          clear();await load("权限或单据已变更，请重新核对。");
        }
      }catch(err){if(generation===serial){clear();report(err);}}
    })();
  }
});
window.addEventListener("pagehide",clear);
window.addEventListener("pageshow",ev=>{if(ev.persisted)load();});
load().then(()=>{
  if(!state)return;
  const params=new URLSearchParams(location.hash.slice(1)),id=params.get("quote"),target=params.get("view");
  if(params.get("action")==="create"){
    if(state.create.length&&!$("#create").disabled)$("#create").click();
    else $("#message").textContent="当前权限组无法新建报价，请核对发起权限和可用客户。";
    return;
  }
  if(target){
    if(!Object.hasOwn(state.views,target)){$("#message").textContent="当前权限组不能访问该视图。";return;}
    $("#view").value=view=target;list();
  }
  if(target||params.get("action")==="query")$("#query").focus();
  if(id&&state){
    if(state.records.some(item=>item.id===id))openRecord(id);
    else $("#message").textContent="当前权限组不能访问此报价。";
  }
});

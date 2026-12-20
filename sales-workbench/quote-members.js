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
  if(k==="unitPrices")return v.map((p,i)=>"第 "+(i+1)+" 项　"+(p==null?"—":money.format(p/100))).join("\n");
  if(k==="createdAt")return v.slice(0,16).replace("T"," ");
  if(k==="lines")return v.map(l=>[l.name,l.model,l.material,l.specification,l.quantity+l.unit].filter(Boolean).join(" · ")).join("\n");
  if(k==="files")return v.map(x=>x.name).join("、")||"—";
  return v;
};
let state,record,operation="",dirty=false,pending=false,generation=0,opening=0,clearTimer;
const scheme=matchMedia("(prefers-color-scheme:dark)");
function theme(){document.documentElement.dataset.theme=scheme.matches?"dark":"light";}
theme();scheme.addEventListener("change",theme);
async function api(suffix="",data){
  const response=await fetch(base+suffix,{cache:"no-store",credentials:"same-origin",...(data?{
    method:"POST",headers:{"Content-Type":"application/json","X-NODO-Request":"sales-workspace"},body:JSON.stringify(data)
  }:{})});
  const result=await response.json();
  if(!response.ok)throw Object.assign(new Error(result.error||"报价暂不可用"),{status:response.status});
  return result;
}
function clear(){
  generation++;opening++;state=record=null;dirty=false;
  if(d.open)d.close();
  $("#query").value="";
  for(const key of ["#records","#count","#person","#stage","#print",".body","footer","#error","#message"])$(key).textContent="";
  $("#stage").hidden=$("#create").hidden=true;
}
function report(err){
  if(err.status===401||err.status===403||err.status===404)clear();
  const notice=d.open?$("#error"):$("#message");
  notice.hidden=false;notice.textContent=err.message;
  if(d.open)notice.focus();
}
function list(){
  if(!state)return;
  const text=$("#query").value.toLocaleLowerCase().trim(),stage=$("#stage").value;
  const visible=state.records.filter(r=>(!stage||r.values.stage===stage)&&(!text||
    Object.entries(r.values).some(([k,v])=>String(format(k,v)).toLocaleLowerCase().includes(text))));
  const common=["code","customer","subject","owner","stage","amountCents","state"];
  const fields=[...new Set([...common,...Object.keys(state.fields)])].filter(k=>visible.some(r=>Object.hasOwn(r.values,k))).slice(0,7);
  $("#count").textContent="共 "+visible.length+" 份报价";
  $("#records").innerHTML=!visible.length?`<p class="empty">${state.records.length?"没有匹配的报价":"当前范围内暂无报价"}</p>`:
    `<table><thead><tr>${fields.map(k=>`<th scope="col">${e(state.fields[k])}</th>`).join("")}<th scope="col">操作</th></tr></thead>
    <tbody>${visible.map(r=>`<tr>${fields.map(k=>`<td data-label="${e(state.fields[k])}"><span ${k==="stage"&&r.values[k]?'class="stage"':""}>${e(format(k,r.values[k]))}</span></td>`).join("")}
    <td>${button("查看",`data-open="${e(r.id)}"`)}</td></tr>`).join("")}</tbody></table>`;
}
async function load(message=""){
  const serial=++generation;
  $("#refresh").disabled=true;$("#message").textContent="正在核对报价权限…";
  try{
    const data=await api();
    if(generation!==serial)return;
    state=data;$("#person").textContent=data.name;$("#create").hidden=!data.create.length;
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
      `<a href="${base}/${encodeURIComponent(id)}?mode=download&file=${encodeURIComponent(f.id)}" download>${e(f.name)}</a>`:e(f.name)).join("")}</span>`:e(format(k,v))}</dd></div>`).join("")}</dl>`;
}
function show(action,title,html,confirm,buttons=""){
  operation=action;dirty=false;$("#heading").textContent=title;
  $("#error").hidden=true;body.innerHTML=html;body.scrollTop=0;
  footer.innerHTML=buttons+(confirm?button("取消","data-back")+`<button class="primary" type="submit">${e(confirm)}</button>`:"");
  if(!d.open)d.showModal();
  (body.querySelector("input,select,textarea")||footer.querySelector("button")||$("[data-back]")).focus({preventScroll:true});
}
function detail(){
  const keys=Object.keys(record.rights).filter(k=>!["view","download"].includes(k));
  const buttons=keys.map(k=>button(state.actions[k],`data-do="${k}"`,["submit","review","cost","dispatch"].includes(k))).join("");
  show("view",record.values.code||"报价详情",facts(record.values,record.id),"",buttons);
}
async function openRecord(id){
  const token=++opening;
  try{
    const data=await api("/"+encodeURIComponent(id));
    if(token!==opening)return;
    record=data;detail();
  }catch(err){if(token===opening)report(err);}
}
const line=()=>`<div class="line"><div class="subhead"><h3>产品明细</h3>${button("移除","data-remove")}</div>
  <div class="formgrid">${label("产品名称",input("name","","maxlength=150 required"),true)}
  ${label("系列",'<select name="series"><option>JA</option><option>JE</option></select>')}
  ${label("材质",input("material","","placeholder=如SECC required maxlength=60"))}
  ${label("数量（台）",input("quantity",1,"type=number min=1 max=999999 required"))}
  ${["宽","高","深"].map((k,n)=>label(k+"（mm）",input(["width","height","depth"][n],"","type=number min=1 max=100000 required"))).join("")}</div></div>`;
function setup(create){
  const fields=create?state.create:record.rights.edit, values=create?{}:record.values, choices=create?state.choices:record.choices;
  const control=(k,html,wide=false)=>fields.includes(k)?label(state.fields[k],html,wide):"";
  let html=create?control("customer",`<select name="customer" required>${option("",state.customers.length?"选择已有客户":"暂无本人负责的可用客户")}${state.customers.map(c=>option(c.id,c.name)).join("")}</select>`,true):"";
  html+=control("subject",input("subject",values.subject,"required maxlength=200"),true)+control("due",input("due",values.due,"type=date"),true);
  for(const [k,items] of Object.entries(choices)){
    const choices=Object.entries(items);
    const required=k==="reviewer"&&choices.length>1;
    html+=control(k,`<select name="${k}" ${required?"required":""}>${option("",required?"选择审批人":"暂不指定")}${choices.map(([key,name])=>
      `<option value="${e(key)}" ${create&&choices.length===1?"selected":""}>${e(name)}</option>`).join("")}</select>`);
  }
  show(create?"create":"edit",create?"发起报价":"编辑草稿",`<div class="formgrid">${html}</div>`+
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
async function action(k){
  const current=record, title=state.actions[k];
  if(k==="edit")return setup(false);
  if(k==="print"||k==="export"||k==="submit"){
    const data=await api("/"+record.id+"?mode="+(k==="submit"?"calculate":k));
    if(current!==record||!d.open)return;
    if(k==="export")return download(data.values);
    if(k==="print"){
      $("#print").innerHTML="<h1>销售报价</h1>"+facts(data.values);
      d.close();
      try{window.print();}finally{$("#print").textContent="";if(current===record)d.showModal();}
      return;
    }
    if(data.revision!==record.revision||!Number.isSafeInteger(data.amountCents))throw new Error("报价已变化或金额无效，请重新打开。");
    return show(k,title,`<p class="note">请确认本次送审金额。送审后草稿将锁定。</p>
      ${facts({amountCents:data.amountCents})}${input("amountCents",data.amountCents,'type="hidden"')}`,"确认送审");
  }
  let content="";
  if(k==="revise"){
    content='<p class="wide note">退回意见　'+e(current.values.opinion)+'</p>'+
      current.values.unitPrices.map((p,i)=>label((i+1)+" · "+current.values.lines[i].name+"　单价（元）",
        input("unitPrices",p==null?"":(p/100).toFixed(2),"type=number required step=0.01 min=0 max=1000000000"),true)).join("");
  }else if(k==="review"){
    content=label("审批结果",`<select name="decision" required>${option("","请选择")}${option("approve","批准")}${option("return","退回修改")}</select>`,true)+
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
  if(operation==="submit")values.amountCents=Number(values.amountCents);
  if(operation==="dispatch")values.occurredAt=new Date(values.occurredAt).toISOString();
  return values;
}
d.oncancel=ev=>{ev.preventDefault();back();};
form.oninput=()=>{dirty=true;$("#error").hidden=true;};
form.onchange=ev=>{
  if(ev.target.name==="decision"){
    const input=form.elements.opinion,enabled=ev.target.value==="return";
    input.required=enabled;input.disabled=input.parentElement.hidden=!enabled;
  }
};
form.onclick=async ev=>{
  const button=ev.target.closest("button");
  if(!button||pending)return;
  if(button.hasAttribute("data-back"))return back();
  if(button.hasAttribute("data-stay")){$("#error").hidden=true;return;}
  if(button.hasAttribute("data-discard"))return back(true);
  if(button.hasAttribute("data-add")){
    $("#lines").insertAdjacentHTML("beforeend",line());
    qRemove();dirty=true;$(".line:last-child input").focus();return;
  }
  if(button.hasAttribute("data-remove")){button.closest(".line").remove();qRemove();dirty=true;return;}
  if(button.dataset.do){
    pending=button.disabled=true;
    try{await action(button.dataset.do);}catch(err){report(err);}
    finally{pending=button.disabled=false;}
  }
};
form.onsubmit=async ev=>{
  ev.preventDefault();
  if(pending||operation==="view")return;
  const submit=form.querySelector("[type=submit]"), serial=generation;
  pending=submit.disabled=true;
  try{
    const values=dataForSave(), create=operation==="create";
    await api(create?"/create":"/"+record.id, create?values:{id:record.id,revision:record.revision,action:operation,values});
    if(serial!==generation)return;
    const title=state.actions[operation];
    d.close();dirty=false;record=null;body.replaceChildren();footer.replaceChildren();
    await load(title+"已完成");
  }catch(err){if(serial===generation)report(err);}
  finally{pending=submit.disabled=false;}
};
$("#records").onclick=ev=>{const id=ev.target.closest("[data-open]")?.dataset.open;if(id)openRecord(id);};
$("#query").oninput=list;
$("#stage").onchange=list;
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
load();

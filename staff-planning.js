/* Read-only workload report. Existing plans remain in the staff directory. */
window.NodoStaffWorkload=function(tools){
  "use strict";
  const {e,identity,link,tag,select,search,table,values,searchMatch,context}=tools;
  let filter="",query="";
  const records=()=>values(context().data.plans).sort((a,b)=>b.updated.localeCompare(a.updated));
  const flowOf=p=>context().data.catalog.flows[p.flow];
  const stepOf=p=>flowOf(p).steps[p.index];
  const blocked=p=>!!p.issues?.length;
  const pending=p=>p.status==="模拟中"&&!blocked(p);
  const workload=(key,live=false)=>records().filter(p=>live?pending(p)&&p.slots[stepOf(p).label].includes(key):
    ["草稿","模拟中"].includes(p.status)&&flowOf(p).steps.slice(p.index).some(s=>p.slots[s.label].includes(key)));
  function toolbar(){
    return `<div class="mg-toolbar mg-planbar">
      <strong>人员负荷</strong>
      <div>${select("planFilter",context().data.catalog.teams,filter,"全部办理组",'aria-label="筛选办理组"')}
        ${search("搜索姓名、部门或岗位",query,"planSearch")}</div></div>`;
  }
  function content(){
    const intro=`<div class="mg-hintline">${tag("模拟","accent")}<span>仅统计模拟数据，不影响正式单据和个人待办。</span></div>`;
    const rows=context().people.filter(p=>(!filter||p.group===filter)&&searchMatch(p.search,query)).map(p=>{
      const load=workload(p.key),now=workload(p.key,true);
      return {p,load,now};
    }).sort((a,b)=>b.now.length-a.now.length||b.load.length-a.load.length);
    const max=Math.max(1,...rows.map(x=>x.load.length));
    return intro+`<div class="mg-scroll">${table(["员工","部门及岗位","办理组","未结束预排","模拟待办","相关业务"],
      rows.map(({p,load,now})=>`<tr><td>${identity(p,24)}${link(p.name,"preview",p.key)}</td><td>${e(p.dept.full)}<small>${e(p.title||"待补充")}</small></td><td>${e(p.group||"未配置")}</td>
        <td><div class="mg-load"><progress max="${max}" value="${load.length}"></progress>${load.length}</div></td><td>${now.length}</td>
        <td>${load.map(x=>e(x.label)).join("、")||"—"}</td></tr>`).join(""))}</div>`;
  }
  return {clear(){filter=query="";},content,toolbar,search:v=>query=v,filter:v=>filter=v};
};

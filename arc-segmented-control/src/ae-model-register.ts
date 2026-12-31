import type {AssemblyState,Directory,ModelIndexRecord} from "./mount-directory-data";
import type {PriceRecord} from "./price-library-api";
import {doors,doorName} from "./material-hub-data";
import {normalize} from "./price-list-data";
import {aeKits,kitWords} from "./ae-kits";

export type ModelMember=ModelIndexRecord&{
  p:PriceRecord;states:Record<string,AssemblyState>;stale:boolean;
};
const valid=new Set(["select","default","linked"]);
const unique=(values:string[])=>Array.from(new Set(values.filter(Boolean)));
const version=(v:number|null)=>v?"V"+String(v).padStart(2,"0"):"—";
const physical=(p:ModelMember)=>!p.host;
const usable=(state:AssemblyState)=>valid.has(state.kind)&&!!state.technical;
export const modelTitle=(m:ModelMember)=>[m.model||m.code,version(m.version)].join(" · ");
export const complete=(r:ModelMember)=>r.present&&!r.issue&&!r.stale;
export const aligned=(s:AssemblyState)=>usable(s)&&s.configured&&s.sales&&!s.nameIssue;
const rank={issue:0,pending:1,trial:2,default:3,select:4,linked:5};

function groupOf(id:string,items:ModelMember[],keys:string[]){
  const entries=items.filter(physical).sort((a,b)=>Number(a.p.selectable===false)-Number(b.p.selectable===false)||
    a.code.localeCompare(b.code,"zh-CN",{numeric:true}));
  const head=entries[0]??items[0];
  const removed=!!head.removed;
  const kit=aeKits.find(k=>head.group==="kit:ae:"+k.id);
  const name=kit?.name??(entries.length>1&&entries.every(r=>r.code.startsWith("FJ.AE.KZG."))?"AE 箱深度扩展轨":head.name);
  const models=unique(entries.filter(m=>m.present).map(m=>m.model));
  const missing=entries.some(p=>!p.present)||!entries.length;
  const errors=unique(items.flatMap(item=>[item.issue,item.stale?"物料版本已变化，请刷新":"" ]));
  const gap=!!kit&&kit.codes.some(code=>!entries.some(row=>row.code===code));
  if(gap)errors.push("套件缺件");
  const names=entries.some(m=>m.nameIssue);
  const cells=keys.map(key=>{
    const states=entries.flatMap(m=>m.states[key]?[m.states[key]]:[]);
    const expected=entries.filter(m=>m.p.targets?.some(t=>t==="AE"||t===key.split(":")[0])).length;
    const state=states.slice().sort((a,b)=>rank[a.kind]-rank[b.kind])[0];
    const count=states.filter(usable).length;
    const absent=removed||(!state&&!expected);
    const done=!absent&&!!state&&states.length===count&&states.length===expected&&!errors.length&&!missing&&(!kit||expected===2);
    const mixed=count>0&&(count<expected||!!kit&&expected!==2);
    const kind=absent?"none":mixed||errors.length||missing||!state?"issue":state.kind;
    const label=absent?"不适用":mixed?"部分匹配":errors[0]||(missing?"缺少模型":state?.label??"待同步");
    const why=unique(states.map(s=>s.why)).join(" / ");
    return {key,kind,label,why,state,done,shown:!absent,aligned:done&&states.every(aligned)};
  });
  const visible=cells.filter(c=>c.shown);
  const problem=!!errors.length||names||cells.some(c=>c.kind==="issue");
  const matched=!!visible.length&&visible.every(c=>c.done);
  const method=removed?(items.some(m=>m.removed?.retained)?"留有匹配记录":"已移出"):
    missing?"缺少模型":names?"名称异常":errors.length?"关联异常":unique(visible.map(c=>c.label)).join(" / ")||"不适用";
  const terms=normalize([name,...items.flatMap(m=>[m.name,m.code,m.model,m.p.specification,m.p.section,
    m.p.material,m.p.sectionGroup,kitWords(m.code)])].join(" "));
  const configs=unique(entries.flatMap(r=>keys.map(k=>r.states[k]?.config??"")));
  const guard=entries.flatMap(m=>Object.values(m.states)).find(s=>s.guard)?.guard;
  return {id,name,items,entries,head,kit,models,cells,method,configs,missing,problem,names,matched,errors,terms,
    guard,removed,retained:items.some(v=>v.removed?.retained),protected:!!guard||!!kit};
}
export type ModelGroup=ReturnType<typeof groupOf>;

export function modelRegister(items:PriceRecord[],directory:Directory|undefined,scope:string,hand=""){
  if(!directory?.modelIndex||!directory.materialAssembly)return;
  const keys=doors(scope,hand);
  const groups=new Map<string,ModelMember[]>();
  const records=new Map(items.map(p=>[p.id,p]));
  let stale=false;
  for(const [key,info] of Object.entries(directory.modelIndex)){
    const p=records.get(key);
    if(!p){stale=true;continue;}
    const row=directory.materialAssembly[key];
    const changed=p.code!==info.code||(p.version??null)!==info.version||
       !info.removed&&row?.version!==(p.managementVersion??0);
    stale||=changed;
    const id=(info.removed?"removed/":"")+info.group;
    const list=groups.get(id)??[];
    list.push({...info,p,stale:changed,states:row?.doors??{}});
    groups.set(id,list);
  }
  const all=[...groups].map(([id,members])=>groupOf(id,members,keys)).sort((a,b)=>
    (a.head.p.sectionRank??99)-(b.head.p.sectionRank??99)||a.name.localeCompare(b.name,"zh-CN",{numeric:true}));
  const active=all.filter(r=>!r.removed&&r.cells.some(c=>c.shown));
  const removed=all.filter(r=>r.removed);
  const parts=active.flatMap(g=>g.entries.filter(p=>keys.some(k=>p.states[k]||p.p.targets?.some(t=>t==="AE"||t===k.split(":")[0]))));
  const projected=active.flatMap(g=>g.items.filter(m=>!!m.host));
  const cells=active.flatMap(r=>r.cells.filter(c=>c.shown));
  const physicalScopes=parts.flatMap(r=>keys.flatMap(k=>r.states[k]?[r.states[k]]:[]));
  const counts=keys.map(key=>{
    const available=cells.filter(c=>c.key===key);
    return {key,total:available.length,done:available.filter(c=>c.done).length,
      parts:parts.filter(r=>r.states[key]?.technical).length};
  });
  const intact=active.filter(g=>!g.errors.length&&!g.missing);
  const metrics=[
    {label:"模型完整率",value:intact.length,total:active.length,unit:"组",detail:"组内全部实物都有当前版模型，套件两件齐全且归属唯一。"},
    {label:"装配匹配率",value:cells.filter(c=>c.done).length,total:cells.length,unit:"组次",detail:"每组按适用门型分别计数。全部在用规格具备有效装配才算匹配。"},
    {label:"四端一致率",value:cells.filter(c=>c.aligned).length,total:cells.length,unit:"组次",detail:"核对物料库、标准配置、销售选型及技术装配的有效关联和名称。价格完整性另计。"}
  ];
  return {active,removed,keys,parts,projected,metrics,counts,stale,
    models:unique(parts.filter(m=>m.present).map(m=>m.model)).length,
    matched:physicalScopes.filter(s=>s.technical).length,
    released:unique(parts.flatMap(r=>r.matches.some(s=>keys.some(k=>k===s))?[r.model]:[])).length,
    retained:removed.filter(g=>g.retained).length};
}
export type ModelRegister=NonNullable<ReturnType<typeof modelRegister>>;

export function exportModels(groups:ModelGroup[],keys:string[]){
  const clean=(text="")=>'"'+(/^\s*[=+\-@]/.test(text)?"'":"")+text.replace(/"/g,'""')+'"';
  const rows=[["物料","管理单位","结构分类","物料编码","规格","模型编号","版本","实物 / 位置",
    ...keys.map(doorName),"装配方式","配置属性","四端差异","装配依据","价格引用","移出批次","保留匹配记录"]];
  for(const g of groups)for(const m of g.kit?[g.head]:g.entries.length?g.entries:g.items){
    const members=g.kit?g.entries:[m];
    const states=keys.flatMap(k=>members.flatMap(r=>r.states[k]?[{door:doorName(k),s:r.states[k]}]:[]));
    const issues=unique([...g.errors,...states.flatMap(({door,s})=>[
      s.nameIssue?door+"名称差异":"",s.technical?"":door+"技术未匹配",
      s.configured?"":door+"未配置",s.sales?"":door+"销售关联缺失"
    ])]);
    rows.push([g.name,g.kit?"套":m.p.unit,m.p.section??"",
      g.kit?g.entries.map(r=>r.code).join(" / "):m.code,g.kit?"1 套":m.p.specification,
      g.kit?g.entries.map(r=>r.model).join(" / "):m.model,g.kit?g.entries.map(r=>version(r.version)).join(" / "):version(m.version),
      g.kit?g.kit.labels.join(" / "):m.name,
      ...keys.map(k=>g.kit?g.cells.find(c=>c.key===k)?.label??"—":m.states[k]?.label??"—"),g.method,g.configs.join("、"),
      g.removed?"":issues.join("、")||(states.length?"无":"未关联"),
      unique(states.map(({door,s})=>door+" · "+s.why)).join(" / "),
      g.items.filter(v=>v.host===m.p.id).map(v=>v.code).join("、"),unique(members.map(r=>String(r.removed?.batch??""))).join(" / "),members.some(r=>r.removed?.retained)?"有":""]);
  }
  const file=new Blob(["\uFEFF"+rows.map(row=>row.map(clean).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"});
  const url=URL.createObjectURL(file),a=document.createElement("a");
  a.href=url;a.download="AE箱模型明细-"+new Date().toISOString().slice(0,10)+".csv";
  a.click();window.setTimeout(()=>URL.revokeObjectURL(url),3000);
}

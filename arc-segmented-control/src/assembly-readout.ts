import { materialRequest } from "./price-library-api";
import type { ConfigBook, ConfigNode, ConfigSpec, Condition } from "./standard-api";
import profile from "./ae-linkage.json" with {type:"json"};

export const doors = {left:"左单门",right:"右单门",both:"双开门"};
export type Hand = keyof typeof doors;
export const hands = Object.keys(doors) as Hand[];
export const modelOf = (hand:string)=>hand==="both"?"AE-202":"AE-101";
export const family:Record<string,string> = {steel:"冷轧板",galvanized:"镀锌板",stainless:"不锈钢"};
export function forDoor(spec:ConfigSpec,hinge:string):ConfigSpec {
  const doors=hinge==="both"?2:1;
  const rule=profile.outerDoorRule;
  return {...spec,hinge,doors,door:doors===2?"double":"single",measurements:{},selected:[],
    doorWidth:(spec.width-rule.sideGap*2-(doors===2?rule.middleGap:0))/doors,
    doorHeight:spec.height-rule.endGap*2};
}
export const caption=(s:ConfigSpec)=>[s.width+" × "+s.height+" × "+s.depth+" mm",family[s.material],s.thickness+" mm"].join(" · ");
export type Match={
  id:string; name:string; code:string; model:string; version:number; present:boolean; structural:string;
  issue:string; plate:boolean; kind:string; label:string; why:string; technical:boolean; configured:boolean;
  sales:boolean; nameIssue:boolean; usage:string; guard?:string; section:string; sectionRank:number;
};
type Part={id:string; name:string; code:string; qty:number; unit:string; standard:boolean; mode:string;
  spec:string;parents:string[];version:number;route:string[]};
export type Choice={id:string;perUnit:number;parentItemId?:string;conflicts?:string[]};
export type Report={scope:string; source:string; revision:number; configured:boolean; records:Match[];
  actual:Part[];processes:{id:string;code:string;name:string;inner:boolean;parent:string;qty:number;ready:boolean}[];
  drawings:Record<string,string>; drawingIssues:string[]; issues:string[]; plate:boolean; stamp:string;
  parents: Record<string,string>; innerId?:string;
  positions:{name:string;code:string;perUnit:number;unit:string;kind:string}[]};
export type Input = {target:string;spec:ConfigSpec;picks:string[];stamp?:string};
export const failed = (e:unknown)=>e instanceof Error?e.message:"读取装配数据失败，请重试。";
export async function inspect<T>(inspection:"report"|"choices"|"model",input:Input,signal:AbortSignal) {
  const timeout=new AbortController();
  const stop=()=>timeout.abort();
  signal.addEventListener("abort",stop,{once:true});
  const timer=setTimeout(stop,inspection==="model"?45000:30000);
  try {
    if(signal.aborted)throw new Error("已切换柜型");
    return await materialRequest<T>("configuration-preview",{inspection,...input},timeout.signal);
  } catch(e) {
    if(timeout.signal.aborted)throw new Error("装配读取超时，请重试。");
    throw e;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort",stop);
  }
}
export const modes = {standard:"随柜标配",conditional:"条件标配",optional:"选配",linked:"跟随主件"};
export type Role=keyof typeof modes;
export type UnitRow = {
  id:string;name:string;qty:string;role:Role;section:string;rank:number;node?:string;spec:string;
  parts:Match[];modelKeys:string[];parents:string[];why:string;route:string[];errors:string[];
  sales:string;mount:string;drawing:string;installed:boolean;extra:boolean;temporary?:string;
};
export const nodeKeys=(n:ConfigNode)=>n.rules.length?n.rules.map(r=>r.itemId||n.itemId):[n.itemId];
const fields:Record<string,string>={width:"柜宽",height:"柜高",depth:"柜深",doorWidth:"门宽",doorHeight:"门高",
  hinge:"开向",material:"材质",door:"门型",doors:"门数",thickness:"料厚",parentCode:"主件",has:"已选"};
export function condition(c:Condition,nodes:ConfigNode[]){
  const values:Record<string,string>={...family,...doors,single:"单门",double:"双门"};
  const label=c.field==="has"?nodes.find(n=>n.id===c.value)?.name:values[c.value];
  return (fields[c.field]||c.field)+" "+c.op+" "+(label||String(c.value));
}
function roleFor(n?:ConfigNode):Role {return !n||n.mode==="group"?"standard":n.mode;}
const distinct=(s:string[])=>[...new Set(s.filter(Boolean))];
export function problems(m:Match|undefined) {
  if(!m)return ["缺少当前门型物料关联"];
  return distinct([m.issue,m.nameIssue?"物料与模型名称不一致":"",!m.present?"缺少当前版模型":"",
    !m.technical||m.kind==="issue"?m.why||"未匹配装配规则":""]);
}
const qty=(count:number,unit:string)=>Number.isFinite(count)?String(count)+" "+unit:"待核";
export function rowsFor(book:ConfigBook,r:Report,picks:string[],choices?:Choice[]) {
  const catalog=new Map(book.items.map(i=>[i.id,i]));
  const index=new Map(r.records.map(m=>[m.id,m]));
  const kits=new Map(book.items.flatMap(k=>(k.parts??[]).map(p=>[p.id,k] as const)));
  const actual=new Map(r.actual.map(p=>[p.id,p]));
  const nodes=book.liveNodes;
  const byId=new Map(nodes.map(n=>[n.id,n]));
  const lookup=(key:string)=>nodes.find(n=>n.enabled&&nodeKeys(n).includes(key));
  const result:UnitRow[]=[];
  const done=new Set<string>();
  const belongsToPick=(id:string,visited=new Set<string>()):boolean=>{
    if(visited.has(id))return false;
    visited.add(id);
    return picks.includes(id)||(actual.get(id)?.parents??[]).some(k=>belongsToPick(k,visited));
  };
  for(const item of r.actual){
    const kit=kits.get(item.id);
    const key=kit?.id||item.id;
    if(done.has(key))continue;
    done.add(key);
    const ids=kit?.parts?.map(p=>p.id)??[item.id];
    const parts=ids.flatMap(k=>index.get(k)??[]);
    const matches=ids.flatMap(k=>actual.get(k)??[]);
    const errors=ids.flatMap(k=>problems(index.get(k)));
    if(kit&&(matches.length!==2||matches.some(p=>p.qty!==item.qty)))errors.push("套件分件缺失或数量不一致");
    if(matches.some(p=>p.version&&index.get(p.id)?.version!==p.version))errors.push("技术图号版次与清单不符");
    const node=lookup(key);
    const linked=!!item.parents.length&&!picks.includes(key);
    const role=picks.includes(key)?"optional":linked?"linked":roleFor(node);
    const m=parts[0], sku=catalog.get(key);
    const extra=ids.some(k=>belongsToPick(k))||!item.standard;
    const route=distinct(matches.flatMap(p=>p.route));
    if(matches.some(p=>!p.route.length))errors.push("技术清单缺件");
    const drawing=errors.length||r.drawingIssues.length?"待复核":route[1]||"随总装";
    const parent=node?.parent?byId.get(node.parent):undefined;
    const basis=linked?"随"+(item.parents.map(k=>index.get(k)?.name).filter(Boolean).join("、")||parent?.name||"主件")+"带入":
      node?.rules.length?"按当前门型、尺寸和材质匹配":role==="optional"?"本次临时试装":"随当前柜型带入";
    result.push({id:key,name:kit?.name||m?.name||item.name,qty:qty(item.qty,kit?"套":item.unit),role,
      section:sku?.section||m?.section||"其他组件",rank:sku?.sectionRank??m?.sectionRank??90,
      node:node?.id,spec:kit?kit.parts?.map(p=>p.name).join("、")||"":item.spec,parts,
      modelKeys:ids,parents:item.parents,why:basis,route,errors:distinct(errors),sales:linked?"跟随带入":extra?"已试装":"自动带入",
      mount:errors.length?"待核对":linked?"跟随主件":"已匹配",drawing,installed:true,extra,temporary:picks.includes(key)?key:undefined});
  }
  const plates=r.records.filter(m=>m.plate);
  const plate=plates[0];
  if(!plates.some(m=>actual.has(m.id))){
    const errors=problems(plate);
    if(plates.length>1)errors.push("安装板关联不唯一");
    if(!r.plate)errors.push("缺少柜内安装板结构依据");
    if(plate?.kind!=="default")errors.push("安装板或螺柱规则未生效");
    result.push({id:"@mount",name:plate?.name||"安装板",qty:r.plate?"1 块":"待核",role:"standard",section:"柜体组件",
      rank:plate?.sectionRank??3,spec:"AE03",parts:plate?[plate]:[],modelKeys:["@mount"],parents:[],
      why:"柜体结构自带，沿用安装板和螺柱规则，不追加附件用量",route:[r.drawings.formed_mount,r.drawings.assembly].filter(Boolean),
      errors,sales:r.plate?"柜体自带":"待核对",mount:errors.length?"待核对":"随柜自动",
      drawing:errors.length||r.drawingIssues.length?"待复核":"安装板零件图",installed:r.plate,extra:false});
  }
  for(const process of r.processes) {
    const inner=process.inner;
    result.push({id:inner?"@innerFoam":"@foam",node:process.id,name:process.name,qty:qty(process.qty,"圈"),
      section:inner?"内门组件":"外门组件",rank:inner?2:1,spec:process.code,role:inner?"linked":"standard",
      parts:[],parents:process.parent?[process.parent]:[],modelKeys:inner?[process.parent]:["@foam"],
      why:inner?"随内门板带入，按内门轨迹取量":"按门板轨迹取量，沿用原工艺计价",
      errors:process.ready?[]:["发泡轨迹未确认"],route:process.ready?["发泡轨迹"]:[],sales:inner?"跟随带入":"自动带入",
      mount:process.ready?"工艺轨迹":"待核对",drawing:process.ready&&!r.drawingIssues.length?"随门板":"待复核",
      installed:true,extra:inner&&belongsToPick(process.parent)});
  }
  if(r.innerId)for(const position of r.positions) {
    const slot=position.kind==="hinge"?"hinges":position.kind;
    const node=lookup("inner:"+slot),id="@inner/"+position.kind;
    result.push({id,name:position.name,qty:qty(position.perUnit,position.unit),role:"linked",section:"内门组件",rank:2,
      node:node?.id,spec:position.code,parts:[],modelKeys:[id,r.innerId],parents:[r.innerId],why:"内门板专用位置，随内门配套清单带入",
      route:["内门板配套清单"],errors:[],sales:"跟随带入",mount:"内门联动",drawing:r.drawingIssues.length?"待复核":"随总装",
      installed:true,extra:belongsToPick(r.innerId)});
  }
  for(const choice of choices??[]){
    const key=choice.id;
    if(actual.has(key)||kits.has(key)||done.has(key))continue;
    const m=index.get(key),sku=catalog.get(key),node=lookup(key);
    const errors=problems(m);
    result.push({id:key,name:m?.name||sku?.name||"未关联物料",qty:qty(choice.perUnit,sku?.unit||"件"),role:"optional",
      section:m?.section||sku?.section||"其他组件",rank:m?.sectionRank??90,node:node?.id,spec:sku?.specification||"",
      parts:m?[m]:[],modelKeys:[key],parents:choice.parentItemId?[choice.parentItemId]:[],why:"当前销售选型可添加，试装后核对图纸范围",
      route:[],errors,sales:"可选配",mount:errors.length?"待核对":"已匹配",drawing:"未选用",installed:false,extra:false,temporary:key});
  }
  return result.sort((a,b)=>a.rank-b.rank||Number(!a.installed)-Number(!b.installed));
}

export function withoutPick(r:Report,picks:string[],key:string) {
  const drop=new Set([key]);
  for(const parent of drop)for(const [k,v] of Object.entries(r.parents))if(v===parent)drop.add(k);
  return picks.filter(k=>!drop.has(k));
}
export function exportRows(name:string,columns:string[],rows:string[][]){
  const quote=(s:string)=>'"'+(/^\s*[=+@\-\t\r]/.test(s)?"'":"")+s.replaceAll('"','""')+'"';
  const blob=new Blob(["\uFEFF"+[columns,...rows].map(row=>row.map(quote).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"});
  const link=document.createElement("a");
  link.href=URL.createObjectURL(blob);link.download=name+".csv";link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1500);
}

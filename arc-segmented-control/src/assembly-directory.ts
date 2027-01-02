import type {ConfigBook, ConfigItem, ConfigNode, Quantity, StockRef} from "./standard-api";
import {nodeKeys, problems, type Hand, type Match, type UnitRow} from "./assembly-readout";

export const kindTitle=(k:string)=>k==="auxiliary"?"采购件":k==="accessory"?"自制件":
  k==="process"?"工艺辅材":k==="kit"?"套件":k==="inner"?"配套件":"结构件";
export const scopeOf=(hand:Hand)=>hand==="both"?"AE-202":"AE-101:"+hand;
export const unique=<T,>(values:T[])=>[...new Set(values)];
export type Line=UnitRow & {items:ConfigItem[]; stock:StockRef[]; paths:ConfigNode[]; owner?:string; rule?:boolean};
export function typeName(r:Line) {
  if(r.id==="@mount"||r.parts.some(p=>p.plate))return r.stock.length?kindTitle(r.stock[0].kind):"结构件";
  const kinds=unique(r.stock.map(s=>s.kind));
  return kinds.length>1?"多种类型":kindTitle(kinds[0]||r.items[0]?.kind||(r.id.startsWith("@inner/")?"inner":"process"));
}
export function canMove(r:Line){
  return r.stock.length>0&&r.stock.length===r.items.length&&r.items.every(i=>["accessory","auxiliary"].includes(i.kind))
    &&r.stock.every(s=>!s.plate&&!s.fixed);
}
export const detailKey=(r:Line)=>r.node||r.id;
export function quantity(q:Quantity,doors:number,unit:string) {
  if(q.type==="length")return "按轨迹";
  if(q.type==="model")return "按模型";
  if(q.type==="follow")return q.value===1?"同主件":"主件 × "+q.value;
  return q.value*(q.type==="door"?doors:1)+" "+unit;
}
function refs(book:ConfigBook,items:ConfigItem[]) {
  return unique(items.flatMap(i=>i.parts?.map(p=>p.id)??[i.id])).flatMap(id=>book.references?.[id]??[]);
}
export function readiness(s:StockRef,kind=s.kind){
  if(s.plate)return "";
  if(kind==="accessory")return s.bound||s.fixed?"":"待补公式";
  return s.priceReady?"":"待补单价";
}
export function actualLines(book:ConfigBook,rows:UnitRow[]):Line[]{
  const items=new Map([...book.items,...book.structure??[]].map(i=>[i.id,i]));
  return rows.map(r=>{
    const paths=book.liveNodes.filter(n=>n.id===r.node);
    const item=items.get(r.id)??items.get(r.parts[0]?.id)??items.get(paths[0]?.itemId);
    const products=item?[item]:[];
    const stock=refs(book,products);
    const missing=stock.filter(s=>s.kind==="auxiliary"&&!s.priceReady&&!s.plate);
    const missingRate=item?.kind==="process"&&!item.priced;
    const formula=stock.some(s=>!s.plate&&s.kind==="accessory"&&!s.fixed&&!s.bound);
    const costStatus=missing.length||missingRate?"待补单价":r.costStatus||(formula?"待补公式":undefined);
    const errors=unique([...r.errors,...(costStatus?.startsWith("待")?[costStatus]:[])]);
    return {...r,items:products,stock,paths,costStatus,errors,owner:r.parents[0]};
  });
}

// One visible line per effective position. An option with several stock variants
// stays selectable per SKU in a fitting, never expanded into paid lines here.
export function directory(book:ConfigBook,hand:Hand):Line[] {
  const doors=hand==="both"?2:1,scope=scopeOf(hand);
  const index=new Map(book.items.map(i=>[i.id,i]));
  const nodes=new Map(book.liveNodes.map(n=>[n.id,n]));
  const byHand=book.branches?.[hand];
  const lines=new Map<string,Line>();
  const ids=new Map<string,string>();
  const enabled=(n:ConfigNode)=>{
    const seen=new Set<string>();
    for(let current:ConfigNode|undefined=n;current;current=nodes.get(current.parent)){
      if(seen.has(current.id)||!current.enabled||(current.rules.length&&byHand?.[current.id]?.length===0))return false;
      seen.add(current.id);
    }
    return true;
  };
  for(const n of book.liveNodes){
    if(n.mode==="group"||!enabled(n))continue;
    const path={...n,rules:n.rules.filter((_,i)=>!byHand||byHand[n.id]?.includes(i))};
    const keys=unique(nodeKeys(path));
    const products=keys.flatMap(k=>index.get(k)??[]);
    const primary=products[0],stock=refs(book,products);
    const parents:ConfigNode[]=[];
    for(let p=nodes.get(n.parent);p;p=nodes.get(p.parent))if(p.mode!=="group")parents.push(p);
    const owner=parents[0],extra=n.mode==="optional"||parents.some(p=>p.mode==="optional");
    const role=n.mode==="optional"?"optional":owner?"linked":n.mode;
    const process=primary?.kind==="process",inner=primary?.kind==="inner";
    if(stock.some(s=>s.plate))continue; // projected once below, as a cabinet structure
    const group=unique(stock.map(s=>s.group));
    const key=role==="optional"&&group.length===1?"choice/"+(owner?.id||"")+"/"+group[0]:
      process?(owner?"@innerFoam":"@foam"):primary?.kind==="kit"?primary.id:"position/"+n.id;
    ids.set(n.id,key);
    const parts:Match[]=stock.map(s=>{
      const m=s.scopes[scope],i=index.get(s.id)??primary;
      return Object.assign({id:s.id,code:primary?.parts?.find(p=>p.id===s.id)?.code||i.code,name:i.name,
        version:s.version,model:s.model,plate:false,present:s.present,issue:s.issue,structural:"",
        section:i.section||"",sectionRank:i.sectionRank??90,kind:"issue",why:"当前门型未关联模型",
        technical:false,sales:false,configured:false,nameIssue:false,usage:"",label:"未关联"},m);
    });
    const errors=unique([...parts.flatMap(problems),...stock.map(s=>readiness(s)).filter(Boolean),
      ...parts.filter(p=>p.technical&&!p.configured).map(p=>p.why||"当前门型未配置装配规则"),
      ...keys.filter(k=>!index.has(k)).map(()=>"物料已失效或未绑定"),
      ...(primary?.kind==="kit"&&primary.parts?.length!==2?["套件缺少分件"]:[]),
      ...(process&&!primary.priced?["待补单价"]:[])]);
    const unit=primary?.unit||"件";
    const counts=unique((path.rules.length?path.rules:[path]).map(c=>quantity(c.qty,doors,unit)));
    const nums=counts.map(t=>Number(t.split(" ")[0])).sort((a,b)=>a-b);
    const qty=process?(owner?1:doors)+" 圈":inner?"随内门":counts.length===1?counts[0]:
      nums.every(Number.isFinite)?nums.join(" / ")+" "+unit:"按条件";
    const costs=unique(stock.map(s=>s.kind==="accessory"?(s.fixed?"材料成本":"材料及辅材成本"):"辅材成本"));
    const cost=process?"辅材成本":inner?"按配套明细":extra?"附件成本":costs.length===1?costs[0]:"按规格核算";
    const prev=lines.get(key);
    if(prev){
      prev.paths.push(path);
      prev.items=unique([...prev.items,...products]);
      prev.stock=refs(book,prev.items);
      prev.parts.push(...parts.filter(p=>!prev.parts.some(other=>other.id===p.id)));
      prev.modelKeys=prev.parts.map(p=>p.id);
      prev.errors=unique([...prev.errors,...errors]);
      prev.costStatus=prev.errors.find(e=>e.startsWith("待补"));
      if(qty!==prev.qty)prev.qty="按规格";
      if(prev.items.length>1)prev.spec=prev.items.length+" 个规格";
      continue;
    }
    const names=unique(products.map(i=>i.name));
    const variants=unique(names.flatMap(label=>label.match(/MS\d+/g)??[]));
    const name=primary&&(primary.kind==="kit"||names.length===1)?primary.name:
      n.id==="lock"&&variants.length?n.name+" · "+variants.join(" / "):n.name;
    const by=unique(path.rules.flatMap(r=>r.groups.flat().map(c=>c.field)));
    const why=owner?"随"+owner.name+"带入":process?"按外门板发泡轨迹取量":by.length?
      "根据"+by.map(k=>fieldName[k]||k).join("、")+"确定":extra?"选用后装配":"随柜带入";
    lines.set(key,{id:key,name,role,qty,node:n.id,items:products,stock,paths:[path],rule:true,
      spec:products.length>1?products.length+" 个规格":primary?.specification||"",parts,modelKeys:process?[key]:stock.map(s=>s.id),
      section:primary?.section||owner?.name||(process?"外门组件":"其他组件"),rank:primary?.sectionRank??90,
      parents:owner?[owner.id]:[],owner:owner?.id,why,cost,route:[],drawing:"",errors,
      costStatus:errors.find(e=>e.startsWith("待补")),mount:process?"工艺轨迹":inner?"随内门":"装配规则",
      sales:extra?"按需选配":"按规则带入",extra,installed:false});
  }
  const plate=book.structure??book.items.filter(i=>book.references?.[i.id]?.plate);
  const stock=refs(book,plate),scopeData=stock[0]?.scopes[scope];
  lines.set("@mount",{id:"@mount",name:plate[0]?.name||"安装板",role:"standard",qty:"1 块",rule:true,paths:[],stock,items:plate,
    spec:plate[0]?.specification||"",parts:[],modelKeys:["@mount"],parents:[],section:"柜体组件",rank:3,why:"随柜体结构生成，按板件规则确定尺寸",
    cost:"材料成本",route:[],drawing:"",errors:stock.length!==1?["安装板关联缺失或不唯一"]:scopeData?.kind==="default"&&scopeData.technical?[]:
      [scopeData?.why||"缺少安装板装配规则"],mount:"随柜自动",sales:"柜体自带",extra:false,installed:false});
  for(const r of lines.values())if(r.owner)r.owner=ids.get(r.owner);
  return order([...lines.values()]);
}
const fieldName:Record<string,string>={width:"柜宽",height:"柜高",depth:"柜深",doorWidth:"门宽",doorHeight:"门高",
  thickness:"板厚",doors:"门数",material:"材质",has:"已选附件",parentCode:"主件型号",hinge:"开向",door:"门型"};
export function order(rows:Line[]) {
  const result:Line[]=[],seen=new Set<string>();
  function add(row:Line){
    if(seen.has(row.id))return;
    seen.add(row.id);result.push(row);
    rows.filter(v=>v.owner===row.id).forEach(add);
  }
  const sorted=[...rows].sort((a,b)=>a.rank-b.rank);
  sorted.filter(r=>!r.owner||!rows.some(p=>p.id===r.owner)).forEach(add);
  sorted.forEach(add);
  return result;
}

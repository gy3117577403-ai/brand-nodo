import type {Condition,ConfigBook,ConfigNode,ConfigRule,ConfigItem,Quantity,ConfigSpec} from "./standard-api";
import {condition,family,nodeKeys} from "./assembly-readout";

export const axes={height:"柜高",doorHeight:"门板高",depth:"柜深",width:"柜宽",doorWidth:"门板宽",thickness:"板厚"};
export type Axis=keyof typeof axes;
export const names={standard:"固定标配",conditional:"条件标配",optional:"选配",linked:"随主件",group:"分组"};
export const symbol:Record<string,string>={"<=":"≤",">=":"≥","!=":"≠"};
export const byId=(items:ConfigItem[])=>new Map(items.map(i=>[i.id,i]));
type Index=ReturnType<typeof byId>;
const distinct=(items:string[])=>[...new Set(items.filter(Boolean))];
export function primary(n:ConfigNode,list:ConfigNode[]){
  const owner=list.find(p=>p.id===n.parent);
  return owner?.mode==="group"?undefined:owner;
}
export function role(n:ConfigNode){
  return n.mode==="conditional"&&n.rules.length&&n.rules.every(r=>r.groups.length&&r.groups.every(g=>g.some(c=>c.field==="parentCode")))?"linked":n.mode;
}
export function dependencies(n:ConfigNode){
  return distinct([n.parent,...n.rules.flatMap(r=>r.groups.flat().filter(c=>c.field==="has").map(c=>String(c.value)))]);
}
export function scope(target:string){
  return target==="AE-101"?"左单门、右单门共用":target==="AE-202"?"仅双开门":"";
}
export function specName(i:ConfigItem|undefined){
  if(!i)return "物料待绑定";
  return [i.name,i.specification?.replace(/配置$/,"")].filter(Boolean).join(" · ");
}
function perUnit(q:Quantity,item?:ConfigItem) {
  const unit=item?.unit||"件",v=q.value;
  if(q.type==="fixed")return v+" "+unit;
  if(q.type==="door")return "每扇 "+v+" "+unit;
  if(q.type==="follow")return "每个主件 "+v+" "+unit;
  return (q.type==="model"?"按模型取量":"按实际米数")+(v===1?"":" × "+v);
}
function testText(c:Condition,nodes:ConfigNode[],items:Index){
  const op=symbol[c.op]||c.op,v=c.value;
  if(c.field in axes)return axes[c.field as Axis]+" "+op+" "+(v===""?"待填写":v)+" mm";
  if(c.field==="has")return (c.op==="="?"已选":"未选")+(nodes.find(n=>n.id===v)?.name||"缺失的物料");
  if(c.field==="parentCode")return (c.op==="="?"跟随":"未用")+([...items.values()].find(i=>i.code===v)?.name||v);
  if(c.field==="material")return (c.op==="!="?"非":"")+(family[v]||v);
  return condition(c,nodes).replace(c.op,op);
}
export function describeRule(r:ConfigRule,n:ConfigNode,nodes:ConfigNode[],items:Index){
  const item=items.get(r.itemId||n.itemId);
  return r.groups.map(g=>g.map(c=>testText(c,nodes,items)).join(" 且 ")).join(" 或 ")+" → "+
    specName(item)+" × "+perUnit(r.qty,item);
}
// Lift only a single numeric axis. Multi-group and cross-field conditions stay intact.
export function tierAxis(n:ConfigNode):Axis|undefined {
  if(!n.rules.length)return;
  const axis=n.rules[0].groups[0]?.find(c=>c.field in axes)?.field as Axis;
  if(!axis)return;
  for(const r of n.rules){
    const terms=r.groups[0]||[],bounds=terms.filter(c=>c.field===axis);
    if(r.groups.length!==1||r.qty.type!=="fixed"||!bounds.length||bounds.length>2||
      terms.some(c=>c.field!==axis&&c.field!=="material")||terms.length-bounds.length>1)return;
  }
  const groups=distinct(n.rules.map(materialGroup));
  if(groups.length>1){
    const scopes=new Set<string>();
    for(const group of groups){
      const c=n.rules.find(r=>materialGroup(r)===group)?.groups[0].find(test=>test.field==="material");
      if(!c)return;
      for(const key of Object.keys(family))if(c.op==="="?key===c.value:key!==c.value){
        if(scopes.has(key))return;
        scopes.add(key);
      }
    }
  }
  return axis;
}
export const materialGroup=(r:ConfigRule)=>{
  const c=r.groups[0].find(v=>v.field==="material");
  return c?(c.op==="!="?"非":"")+(family[c.value]||c.value):"所有材质";
};
export function formula(n:ConfigNode,nodes:ConfigNode[],items:Index) {
  const parent=primary(n,nodes);
  const source=items.get(n.itemId);
  const prefix=parent?"选用"+parent.name+"后":"";
  const axis=tierAxis(n);
  const own=n.rules.length?n.rules.map(r=>perUnit(r.qty,items.get(r.itemId||n.itemId))):[perUnit(n.qty,source)];
  let when=prefix||(n.mode==="optional"?"销售选用时装配":"每台自动带入");
  if(n.mode==="optional"&&prefix)when+="可选";
  if(n.mode==="group")when="管理下级装配规则";
  if(n.rules.length) {
    if(axis){
      const models=distinct(n.rules.map(r=>items.get(r.itemId||n.itemId)?.name||""));
      const rows=n.rules.map((r,i)=>{
        const parts=r.groups[0].filter(c=>c.field===axis);
        const ranges=parts.map(c=>(symbol[c.op]||c.op)+" "+(c.value===""?"…":c.value)).join(" 且 ");
        const model=items.get(r.itemId||n.itemId)?.name;
        return ranges+" → "+(model&&models.length>1&&model!==n.name?model+" ":"")+own[i];
      });
      const groups=distinct(n.rules.map(materialGroup));
      const shared=groups.every(key=>JSON.stringify(rows.filter((_,i)=>materialGroup(n.rules[i])===key))===
        JSON.stringify(rows.filter((_,i)=>materialGroup(n.rules[i])===groups[0])));
      const base=(models.length===1&&models[0]!==n.name?models[0]+" · ":"")+axes[axis]+" (mm) ";
      when=(prefix?prefix+"，":"")+(shared?(groups.length===1&&groups[0]!=="所有材质"?groups[0]+" · ":"")+base+distinct(rows).join("，"):
        base+groups.map(key=>key+" "+rows.filter((_,i)=>materialGroup(n.rules[i])===key).join("，")).join("，"));
    }else if(n.rules.length===1) {
      when=n.rules[0].groups.map(g=>g.map(c=>testText(c,nodes,items)).join(" 且 ")).join(" 或 ");
      if(parent&&!n.rules[0].groups.every(g=>g.some(c=>c.field==="parentCode")))when=prefix+"，"+when;
    }else when=n.rules.map(r=>describeRule(r,n,nodes,items)).join("，");
  }else if(n.qty.type==="length")when=(prefix||"随门板")+"，按密封路径取量";
  if(n.itemId==="inner:strip")when="选用安装条时自动带入弯角件";
  const amount=n.mode==="group"?"":distinct(own).length===1?own[0]:distinct(own).length<=3?distinct(own).join(" / "):"按条件取量";
  return {when,amount};
}

// Keep a rule-family name only when it resolves to several different materials.
export function ruleLabel(n:ConfigNode,items:Index){
  const labels=distinct(nodeKeys(n).map(k=>items.get(k)?.name||""));
  return labels.length===1?labels[0]:n.name;
}

export function ruleSentence(n:ConfigNode,nodes:ConfigNode[],items:Index){
  const source=items.get(n.itemId),owner=primary(n,nodes);
  const label=owner?ruleLabel(owner,items):"";
  const shown=ruleLabel(n,items);
  if(source?.kind==="inner")return n.itemId==="inner:strip"?"随内门板选用，带入弯角件":"随内门板选用，按模型取量";
  if(n.rules.length){
    const {when,amount}=formula({...n,name:shown},nodes,items);
    return tierAxis(n)||n.rules.length>1?when:when+"，"+amount;
  }
  if(n.qty.type==="length"&&source?.kind==="process")return "按"+(label||"外门板")+"密封路径取量";
  const amount=perUnit(n.qty,source);
  if(n.qty.type==="follow"&&label)return "每个"+label+" "+n.qty.value+" "+(source?.unit||"件");
  return (label?"选用"+label+"后，":"")+amount;
}

export function arranged(nodes:ConfigNode[],items:Index){
  const groups=new Map<string,{rank:number;rows:{n:ConfigNode;depth:number;off:boolean}[]}>();
  const visited=new Set<string>();
  function visit(n:ConfigNode,owner?:string,depth=0,off=false,section=""){
    if(visited.has(n.id))return;
    visited.add(n.id);
    const folder=n.mode==="group",children=nodes.filter(p=>p.parent===n.id);
    const place=folder?({外门板:"外门组件",顶板:"顶部组件",内门板:"内门组件"} as Record<string,string>)[n.name]||section:section;
    const i=items.get(nodeKeys(n)[0]);
    const name=owner||place||i?.section||(folder&&children.length?items.get(nodeKeys(children[0])[0])?.section:"")||"其他组件";
    const rank=i?.section===name?i.sectionRank:undefined;
    if(!groups.has(name))groups.set(name,{rank:rank??[...items.values()].find(s=>s.section===name)?.sectionRank??100,rows:[]});
    const group=groups.get(name)!;
    if(!folder)group.rows.push({n,depth,off:off||!n.enabled});
    for(const p of children)visit(p,folder?owner:name,folder?depth:depth+1,off||!n.enabled,place);
  }
  for(const n of nodes)if(!n.parent)visit(n);
  for(const n of nodes)if(!visited.has(n.id))visit(n);
  return [...groups].sort((a,b)=>a[1].rank-b[1].rank);
}

export function sampling(n:ConfigNode|undefined,nodes:ConfigNode[],spec:ConfigSpec){
  if(!n)return spec;
  const selected=new Set(spec.selected),path=new Set([n.id]);
  for(const id of path){
    const p=nodes.find(r=>r.id===id);
    if(!p)continue;
    if(p.mode==="optional")selected.add(id);
    if(p.parent)path.add(p.parent);
  }
  return {...spec,selected:[...selected]};
}
export function localIssues(nodes:ConfigNode[],book:ConfigBook) {
  const items=byId(book.items);
  const messages=new Map<string,string>();
  const path=new Set<string>(),done=new Set<string>(),index=new Map(nodes.map(n=>[n.id,n]));
  function check(id:string){
    if(done.has(id))return;
    if(path.has(id)){
      const chain=[...path].slice([...path].indexOf(id));
      for(const part of chain)messages.set(part,"循环关联 · "+chain.map(k=>index.get(k)?.name).join(" → "));
      return;
    }
    const n=index.get(id);
    if(!n)return;
    path.add(id);
    if(!n.name.trim())messages.set(id,"请填写规则名称");
    if(n.enabled&&n.mode!=="group"&&nodeKeys(n).some(k=>!items.has(k)))messages.set(id,"请绑定当前柜型可用的物料");
    for(const dep of dependencies(n)){
      if(!index.has(dep))messages.set(id,"上级或关联物料已移除");
      else check(dep);
    }
    path.delete(id);done.add(id);
  }
  nodes.forEach(n=>check(n.id));
  return messages;
}
export function errorOwners(error:string,nodes:ConfigNode[],catalog:Index){
  const prefix=error.split("：")[0].split("、");
  return nodes.filter(n=>prefix.includes(n.name||"未命名")||error.startsWith(n.name+" ")||
    nodeKeys(n).some(k=>{const i=catalog.get(k);return i&&error.startsWith(i.name+" ");}));
}

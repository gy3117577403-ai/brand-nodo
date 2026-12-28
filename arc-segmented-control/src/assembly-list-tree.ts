import type {BomRow,Sheet} from "./bom-data";
import type {Mount} from "./fitting-layout";
import profile from "./ae-linkage.json" with {type:"json"};

type Item={id?:string;guide?:Mount["guide"];row?:BomRow;parts:Mount[];structure?:{id:string;parent?:string;owner?:string}};
const inner=profile.innerDoor.codes;
const postCodes=[inner.post03,inner.post0301];
const innerPrefix="structure/inner-panel/";
const parentKit:Record<string,string>={
  stud:"lift",nut:"lift",sleeve:"lift",pin:"hinge",tube:"hinge",
  upper:"lock",lower:"lock",guide:"lock",brace:"strip",
};

type SectionEntry=Item&{source?:string;roleItem?:BomRow;related?:boolean};
export function assemblySection(entry:SectionEntry){
  const item=entry.row??entry.roleItem;
  if(item){
    if(item.innerFollower||item.lockFollower||entry.related||item.source==="关联")return "hardware";
    return item.standard?"standard":"optional";
  }
  if(entry.id==="foam")return entry.source==="自选"?"optional":"standard";
  if(entry.structure&&!entry.structure.owner)return "structure";
  if(entry.related||entry.structure?.owner||entry.guide||entry.source==="联动")return "hardware";
  return entry.source==="标配"||entry.source==="随门"?"standard":"optional";
}

// Display names and per-cabinet quantities follow the same installation as
// sales. Keep the underlying lengths, mesh targets and fasteners untouched.
export function assemblyCaption(id:string,name:string,qty:string,sheet:Sheet){
  const seal=id==="foam"?sheet.linkage?.foam?.perUnit:
    id===innerPrefix+"foam"?sheet.fixingPlan?.innerDoor?.kits?.find(k=>k.kind==="foam")?.length:undefined;
  if(id===innerPrefix+"hinge")name="内门铰链";
  if(id.startsWith("control/lift/")&&!name.startsWith("外门"))name="外门"+name.replace(/^门/,"");
  if(id==="foam"&&!name.startsWith("外门"))name="外门 "+name;
  return {name,qty:seal&&seal>0?Number((seal/1000).toFixed(5))+" 米":qty};
}

// This is a projection for the assembly inspector only. The BOM order, quantities,
// edit permissions and the distinction between manual and automatic rows stay intact.
export function assemblyTree<T extends Item>(entries:readonly T[],fix?:Sheet["fixingPlan"]){
  const byId=new Map<string,T>(),byInstance=new Map<string,T>();
  for(const e of entries){
    if(e.row)byId.set(e.row.id,e);
    for(const m of e.parts)byInstance.set(m.id,e);
  }
  function unique(ids:(string|undefined)[]){
    const keys=new Set(ids.filter((id):id is string=>!!id));
    return keys.size===1?byId.get([...keys][0]):undefined;
  }
  function byCode(code:string){
    return unique(entries.filter(e=>e.row?.code===code).map(e=>e.row!.id));
  }
  function instanceOwner(id:string){
    return byInstance.get(id)?.row?.id??(byId.has(id)?id:id.replace(/\/\d+$/,""));
  }

  function resolve(e:T){
    const r=e.row;
    if(e.guide)return byId.get(e.guide.owner);
    if(e.parts.length&&e.parts.every(m=>m.interior?.linked))return entries.find(owner=>owner.id==="control/light/0");
    if(e.id?.startsWith(innerPrefix)){
      const role=parentKit[e.id.slice(innerPrefix.length)];
      // Resolve within the same inner leaf, even if both doors use the same SKU.
      const owners=role&&entries.filter(v=>v.id===innerPrefix+role&&v.structure?.owner===e.structure?.owner);
      if(owners&&owners.length===1)return owners[0];
    }
    if(e.structure?.owner)return byId.get(e.structure.owner);
    if(e.id?.startsWith("support/control/"))return entries.find(owner=>owner.id===e.id!.slice(8));
    if(e.id==="foam-lap")return entries.find(owner=>owner.id==="foam");
    if(e.id?.startsWith("lift-kit/"))return entries.find(owner=>owner.id==="control/lift/"+e.id?.split("/")[1]);
    if(e.id?.startsWith("stay-guide")){
      const ownerId=e.id.replace("stay-guide","control/stop/0");
      return entries.find(owner=>owner.id===ownerId);
    }
    if(e.id==="foam")return entries.find(owner=>owner.structure?.id==="structure/door");
    if(e.structure?.parent)return entries.find(owner=>owner.structure?.id===e.structure!.parent);
    if(!r)return;
    // A specific mounting surface takes priority over any quantity rule.
    const p=r.mountEdition?.placement;
    if(p?.kind==="panel"&&p.host)return byId.get(p.host.id);
    if(p?.kind==="window")return byId.get(p.parent);
    const hosts=[
      ...e.parts.map(m=>m.outfit?.parent??m.carrier?.material.id),
      ...fix?.outfit?.parts.filter(part=>part.item===r.id).map(part=>part.parent)??[],
      ...e.parts.map(m=>m.rule?.frame?.parent).filter((v):v is string=>!!v).map(instanceOwner),
      ...r.mountLink?.instances?.map(v=>v.frame?.parent).filter((v):v is string=>!!v).map(instanceOwner)??[]
    ];
    if(hosts.some(Boolean))return unique(hosts);

    // A post can have been selected before the leaf. It is still installed on
    // the same assembly, but it must not gain the automatic follower flag.
    if(r.innerFollower||postCodes.includes(r.code)){
      const kit=fix?.innerDoor?.parts;
      if(kit?.length){
        if(!kit.some(v=>v.item===r.id&&v.kind!=="leaf"))return;
        return unique(kit.filter(v=>v.kind==="leaf").map(v=>v.item));
      }
      return byCode(inner.leaf);
    }
    if(r.lockFollower||e.parts.some(m=>m.direction)){
      const family=profile.followerFamilies.find(f=>f.slots.some(slot=>slot.code===r.code));
      if(family)return byCode(family.code);
    }
    const pair=fix?.liftingRule??profile.liftingRule;
    if(r.code===pair.plate){
      const points=fix?.stations?.filter(s=>s.kind==="ring")??[];
      if(points.length)return unique(points.map(s=>s.item));
    }
    if(r.companions?.length)return unique(r.companions.map(c=>c.id));
    if(r.rule?.qty.type==="follow"&&r.rule.qty.source)return byId.get(r.rule.qty.source);
    if(r.code===pair.plate)return byCode(pair.code);
  }

  const parents=new Map<T,T>();
  for(const e of entries){
    const parent=resolve(e);
    if(parent&&parent!==e)parents.set(e,parent);
  }
  // Broken, shared or cyclic links must never hide or duplicate a row.
  const checked=new Set<T>();
  for(const entry of entries){
    const path=new Set<T>();
    let next:T|undefined=entry;
    while(next&&!checked.has(next)){
      if(path.has(next)){
        const start=next;
        do{
          const parent:T=parents.get(next)!;
          parents.delete(next);
          next=parent;
        }while(next!==start);
        break;
      }
      path.add(next);
      next=parents.get(next);
    }
    for(const member of path)checked.add(member);
  }
  const children=new Map<T,T[]>(),roots:T[]=[];
  for(const e of entries){
    const parent=parents.get(e);
    if(!parent){roots.push(e);continue;}
    if(!children.has(parent))children.set(parent,[]);
    children.get(parent)!.push(e);
  }
  const ordered:{entry:T;branches:boolean[]}[]=[];
  function visit(entry:T,branches:boolean[]){
    ordered.push({entry,branches});
    const group=children.get(entry);
    if(!group)return;
    if(entry.row?.code===inner.leaf)
      group.sort((a,b)=>postRank(a)-postRank(b));
    group.forEach((item,i)=>visit(item,[...branches,i<group.length-1]));
  }
  function postRank(e:T){
    const rank=postCodes.indexOf(e.row?.code??"");
    return rank<0?postCodes.length:rank;
  }
  for(const root of roots)visit(root,[]);
  return {ordered,parents,children};
}

// Collapse only the inspector's presentation. Keep the original rows available
// for mesh selection, property editing, BOM quantities and conflict resolution.
export function branchView<T extends {id:string},Issue>(
  ordered:{entry:T;branches:boolean[]}[],parents:Map<T,T>,open:ReadonlySet<string>,
  selected:T|undefined,conflicts:Map<T,Issue>
){
  const path:string[]=[];
  for(let p=selected&&parents.get(selected);p;p=parents.get(p))path.push(p.id);
  const visible:typeof ordered=[];
  const hiddenIssues=new Map<T,Issue>();
  let folded:T|undefined,depth=0;
  for(const row of ordered){
    if(folded&&row.branches.length>depth){
      const issue=conflicts.get(row.entry);
      if(issue&&!hiddenIssues.has(folded))hiddenIssues.set(folded,issue);
      continue;
    }
    visible.push(row);
    folded=open.has(row.entry.id)?undefined:row.entry;
    depth=row.branches.length;
  }
  return {visible,path,hiddenIssues};
}

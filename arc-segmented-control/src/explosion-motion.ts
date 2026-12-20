import {Vector3} from "three";
import {canOpen,contains,pathTo,type AssemblyTree,type Unit} from "./explosion-tree";

export type Branches=ReadonlySet<string>;
export function reveal(open:Branches,node:Unit,including=false){
  const result=new Set(open);
  for(const u of pathTo(node))if((u!==node||including)&&canOpen(u))result.add(u.id);
  return result;
}
export function collapse(tree:AssemblyTree,open:Branches,node:Unit){
  return new Set([...open].filter(id=>!contains(node,tree.nodes.get(id)!)));
}
export function nextLevel(tree:AssemblyTree,open:Branches){
  const candidates=tree.order.filter(u=>canOpen(u)&&!open.has(u.id)&&(!u.parent||open.has(u.parent.id)));
  const level=Math.min(...candidates.map(u=>u.depth));
  return new Set([...open,...candidates.filter(u=>u.depth===level).map(u=>u.id)]);
}

// Progress belongs to a joint between a parent and all of its direct children.
// A reversal reuses the current time on that joint. No geometry is integrated.
export type Progress=Map<string,number>;
export function advance(tree:AssemblyTree,progress:Progress,open:Branches,ms:number){
  let busy=false;
  for(const u of tree.order){
    if(!canOpen(u))continue;
    const a=progress.get(u.id)??0,b=open.has(u.id)?1:0;
    if(a===b)continue;
    const blocked=b?u.parent&&progress.get(u.parent.id)!==1:u.children.some(c=>progress.get(c.id));
    if(blocked&&ms!==Infinity){busy=true;continue;}
    const delta=ms/(u===tree.root?940:640);
    const t=b?Math.min(1,a+delta):Math.max(0,a-delta);
    progress.set(u.id,t);
    if(t!==b)busy=true;
  }
  return busy;
}
export const ease=(t:number)=>t*t*(3-2*t);
export function positions(tree:AssemblyTree,progress:Progress,distance:number){
  const result=new Map<Unit,Vector3>();
  for(const u of tree.order){
    const p=u.parent;
    let fraction=p?ease(progress.get(p.id)??0)*distance:0;
    if(u.interval){
      const [start,end]=u.interval;
      fraction=ease(Math.max(0,Math.min(1,(fraction-start)/(end-start))));
    }
    const offset=p?result.get(p)!.clone().addScaledVector(u.offset,fraction):new Vector3();
    result.set(u,offset);
  }
  return result;
}

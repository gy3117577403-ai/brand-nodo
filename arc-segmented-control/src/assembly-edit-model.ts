import { summaryRows, type MaterialLine } from "./cabinet-materials";
import type { Sheet } from "./bom-data";
import type { CabinetBoard } from "./engineering-api";

export type ChangeKind="added"|"removed"|"changed";
export type Difference={id:string;name:string;kind:ChangeKind;before?:string;after?:string};
export type Comparison={original:boolean;show:(original:boolean)=>void;rows:Difference[];revision?:number};

// A position is one physical installation. The head is a navigation aid only,
// never a source for the BOM, pricing, or the mount count.
export const stayHead="display/door-stops";
export function stopPosition(id:string,dual:boolean) {
  const m=/^control\/stop\/(\d+)(?:\/(bottom))?$/.exec(id);
  return m?(dual?(m[1]==="1"?"左门":"右门"):"")+(m[2]?"下框":"上框"):"";
}
export function groupStops(items:MaterialLine[],dual:boolean) {
  const pieces=items.filter(item=>stopPosition(item.id,dual));
  if(!pieces.length)return items;
  const first=pieces[0];
  const unit=first.qty.replace(/^[\d.]+\s*/,"")||"套";
  const head:MaterialLine={id:stayHead,name:"门限位器",qty:pieces.length+" "+unit,standard:first.standard,
    specification:first.specification,code:first.code,section:first.section,owner:first.owner,meshId:first.entry?.target,
    risk:pieces.find(v=>v.risk)?.risk};
  return items.flatMap(item=>{
    const pos=stopPosition(item.id,dual);
    if(!pos)return [item];
    const line={...item,owner:stayHead,name:pos};
    return item===first?[head,line]:[line];
  });
}

export function assemblyDiff(before:Sheet,after:Sheet,originalBoards?:readonly CabinetBoard[],draftBoards?:readonly CabinetBoard[]):Difference[] {
  // Derive both lists using the same frozen-row projection. Live mesh names or
  // a partially loaded catalogue must not introduce changes.
  const getRows=(sheet:Sheet)=>{
    const projected=groupStops(summaryRows({sheet}),sheet.spec.model==="AE-202");
    return new Map(projected.map(row=>[row.id,row]));
  };
  const a=getRows(before),b=getRows(after);
  const result:Difference[]=[];
  for(const id of new Set([...a.keys(),...b.keys()])){
    const left=a.get(id),right=b.get(id);
    const describe=(row:MaterialLine|undefined,all:Map<string,MaterialLine>)=>row&&[
      row.name,row.specification,row.qty,id===stayHead?[...all.values()].filter(r=>r.owner===id).map(v=>v.name).join("、"):""
    ].filter(Boolean).join(" · ");
    const x=describe(left,a),y=describe(right,b);
    if(x===y&&left?.code===right?.code&&left?.owner===right?.owner)continue;
    result.push({id,name:(right??left)!.name,kind:!left?"added":!right?"removed":"changed",before:x,after:y});
  }
  // The material list omits stock panels. Compare the resolved boards by key,
  // using the same fields as the sales approval summary, even at equal gauge.
  const boardChanges:Difference[]=[];
  const detail=(board:CabinetBoard)=>[board.material,board.grade,board.condition,board.finish,
    board.thickness+" mm"].filter(Boolean).join(" · ");
  if(originalBoards?.length&&draftBoards?.length){
    for(const board of draftBoards){
      const prior=originalBoards.find(other=>other.key===board.key);
      if(prior&&detail(prior)!==detail(board))boardChanges.push({id:"board/"+board.key,
        name:board.name,kind:"changed",before:detail(prior),after:detail(board)});
    }
  }else{
    const gauge=(sheet:Sheet)=>[["body","柜体",sheet.spec.thickness],
      ["door","门板",sheet.structurePlan?.gauge?.door],["mount","安装板",sheet.structurePlan?.gauge?.mount]] as const;
    const previous=gauge(before);
    gauge(after).forEach(([key,label,thickness],index)=>{
      const prior=previous[index][2];
      if(prior!=null&&thickness!=null&&prior!==thickness)boardChanges.push({id:"board/"+key,
        name:label,kind:"changed",before:prior+" mm",after:thickness+" mm"});
    });
  }
  result.unshift(...boardChanges);
  const spec=(s:Sheet)=>[s.spec.model,[s.spec.width,s.spec.height,s.spec.depth].join(" × ")+" mm",
    s.spec.hinge==="right"?"右开门":s.spec.hinge==="left"?"左开门":"",s.spec.material].filter(Boolean).join(" · ");
  if(spec(before)!==spec(after))result.unshift({id:"spec",name:"基础规格",before:spec(before),after:spec(after),kind:"changed"});
  return result;
}
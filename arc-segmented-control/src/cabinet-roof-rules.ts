import type {Sheet} from "./bom-data";
import type {CabinetDraft} from "./engineering-api";
import type {CabinetEntry} from "./cabinet-selection";
import {checkedRoof,projectRoof,roofModel,roofScope} from "./cabinet-roof-choice";
import {bases,edgeDistances,evaluate,matches,rounded,type Formula,type Parameters} from "./mount-parameter-data";

type Values=Record<"side"|"rear"|"low"|"rise"|"inset"|"subtract"|"datum"|"frontGap"|"rearGap"|
  "steel"|"gauge"|"diameter"|"slotX"|"slotY",number>&{seat:string};
export type RoofBook={scopes:string[];history:{revision:number;created:string;values:Values}[]};
export type RuleField="spanX"|"spanY"|"pitchX"|"pitchY"|"support"|"front"|"rear"|"seat"|"postDepth"|"postHeight"|"postPitch"|"postClearance"|"postWidth"|"postRecess";
export type FieldLine={key:RuleField;name:string;formula:string;value:number};
type Dims={width:number;height:number;depth:number};

export function formulaCaption(formula:Formula,d:Dims){
  const t=formula.when&&matches(formula.when,d)?formula.when.use:formula;
  if(t.source==="fixed")return "固定值";
  return bases[t.source]+(t.times===1?"":" × "+t.times)+(t.over===1?"":" ÷ "+t.over)
    +(t.add===0?"":(t.add<0?" − ":" + ")+Math.abs(t.add));
}

export function fittedRoofChange(d:CabinetDraft,e:CabinetEntry){
  const match=d.parts.filter(p=>p.code===e.p.code);
  const old=match[0];
  if(match.length!==1||!roofModel(e.p)||!projectRoof(d,e.roofMount)||old.id!==e.p.id||
    old.version!==e.p.version||old.perUnit!==1||old.fitOverrides||old.placement||
    (e.roofMode==="fitted"?!projectRoof(d,old.cabinetMount):e.roofMode!=="compare"||old.cabinetMount))
    throw Error("已装的防雨顶或规则版次已变化，请重新打开选配。");
  return e.roofMode==="fitted"?{}:{parts:d.parts.map(p=>p===old?{...old,cabinetMount:e.roofMount}:p)};
}

// Bind the visible formulas to the exact rule that produced the assembled
// geometry. A newer saved edition must never relabel an existing project.
export function readRoofRules(sheet:Sheet,d:CabinetDraft,id:string,book:RoofBook,previous?:Sheet){
  const top=checkedRoof(sheet,id);
  const mount=d.parts.find(p=>p.id===id)?.cabinetMount;
  const revision=mount&&"roofRevision" in mount?mount.roofRevision:undefined;
  const record=book.history.find(r=>r.revision===revision);
  const row=sheet.rows.find(r=>!r.depth&&r.id===id);
  const edition=row?.mountEdition as (NonNullable<typeof row>["mountEdition"]&{local?:boolean;roofRevision?:number;parameters?:Parameters})|undefined;
  const params=edition?.parameters, values=record?.values;
  if(!record||!values||values.seat!=="plate"||!book.scopes.includes(roofScope(d))||
    !edition?.local||edition.roofRevision!==record.revision||top.roofRevision!==record.revision||
    !edition.moves?.[0]||!params?.formulas||params.schema!=="weld/1"||!top.structure||!top.roofSeat)
    throw Error("装配规则与整柜引用的版本不一致，请重新读取。");
  const dims={width:Number(d.dimensions.width),depth:Number(d.dimensions.depth),height:Number(d.dimensions.height)};
  const calculated=evaluate(params,dims);
  const pose=edition.moves[0];
  const edges=edgeDistances({parameters:params,moves:edition.moves},dims);
  const plates=top.structure.plates;
  const same=(x:number,y:number)=>Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x-y)<.011;
  if(pose[5]!==2||pose.slice(0,5).some(n=>n!==0)||!same(top.width,calculated.spanX)||!same(top.depth,calculated.spanY)||
     !same(top.height,rounded(calculated.low+calculated.rise))||!same(top.low!,calculated.low)||
     !same(top.pitchX,calculated.pitchX)||!same(top.pitchY,calculated.pitchY)||!same(top.supportLength!,calculated.support)||
     !same(edges.left,values.side)||!same(edges.right,values.side)||!same(edges.front,0)||!same(edges.back,values.rear)||
     !same(top.left!+pose[0],-edges.left)||!same(top.front+pose[1],-edges.front)||
     !same(values.steel,top.gauge)||!same(values.low,top.low!)||!same(values.rise,calculated.rise)||
     !same(params.diameter,values.diameter)||!top.kit||top.kit!==params.kit||top.kitQty!==params.quantity||
     !plates.some(p=>p.role==="left")||!plates.some(p=>p.role==="right")||
     plates.some(p=>p.bearing!=="top"||!same(p.first,p.localFirst)||!same(p.gauge,values.gauge)||!same(p.slotLength,values.slotY)||!same(p.slotWidth,values.slotX)||
       !same(p.front,values.rearGap)||!same(p.end,values.frontGap)||!same(p.pitch,top.pitchY)))
    throw Error("本柜尺寸、固定板或配套与规则库不一致，请核对试装版。");
  // The drawing starts at the low edge. The saved half-turn maps its slots
  // to cabinet coordinates; compare the actual centers, not just the count.
  const slots=plates.flatMap(p=>[0,p.pitch].map(delta=>({
    x:top.width-edges.left-p.left-p.slotX, y:top.depth-edges.front-p.front-p.localFirst-delta
  })));
  const holes=[...top.points];
  const aligned=slots.every(s=>{
    const i=holes.findIndex(p=>same(p.x,s.x)&&same(p.y,s.y)&&same(p.diameter,values.diameter));
    if(i<0)return false;
    holes.splice(i,1);
    return true;
  });
  if(!aligned||holes.length||!same(top.pitchX,dims.width-2*values.inset)||!same(top.pitchY,dims.depth-values.subtract)||
    !same(Math.min(...slots.map(p=>p.x)),values.inset)||!same(top.depth-Math.max(...slots.map(p=>p.y)),values.datum))
    throw Error("固定板槽孔与柜顶拟开孔未对齐，请在三维装配规则核对。");
  const prior=previous?.fixingPlan?.outfit?.parts.find(p=>p.kind==="weld"&&p.item===id);
  if(previous&&!Number.isFinite(prior?.pitchY))
    throw Error("未取得现装防雨顶的孔距，无法比较新版。");
  const line=(key:"spanX"|"spanY"|"support"|"pitchX"|"pitchY",name:string,value:number):FieldLine=>
    ({key,name,value,formula:formulaCaption(params.formulas[key],dims)});
  const lines:FieldLine[]=[
    line("spanX","顶盖宽度",top.width),line("spanY","顶盖深度",top.depth),
    {key:"front",name:"前端高度",formula:"固定值",value:top.height},
    {key:"rear",name:"后端高度",formula:formulaCaption(params.formulas.low,dims),value:top.low!},
    line("support","固定板长度",top.supportLength!),line("pitchX","横向孔距",top.pitchX),line("pitchY","纵向孔距",top.pitchY)
  ];
  const plan=sheet.fixingPlan!.outfit!;
  const machining=top.points.every(p=>p.source==="off")?"未启用开孔":
    plan.approved&&!plan.pending&&top.points.every(p=>p.source==="new"||p.source==="manual")?"已核孔":"孔位待核";
  return {top,lines,edges,record,plates,values,params,dims,prior,scope:roofScope(d),machining,drop:top.roofSeat.drop,
    totalHeight:plan.totalHeight};
}
export type RoofRules=ReturnType<typeof readRoofRules>;

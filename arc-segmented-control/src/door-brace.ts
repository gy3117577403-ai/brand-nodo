import profile from "./ae-linkage.json" with {type:"json"};

export type LockBraceRule=typeof profile.lockBraceRule;
export type DoorBraceRule=typeof profile.doorBraceRule;
export const braceStandard=profile.doorBraceRule;
export const braceVariants=profile.doorBraceVariants;
// The original adjustable part and both fixed sections can be 940 mm long.
// Only an explicitly selected drawing number identifies a fixed section.
export function braceVariant(code?:string){
  return braceVariants.find(v=>v.code===code);
}

// The Z section shares the original drilling line, not the centre of its
// asymmetric profile. Both distances below are measured from the same edge.
export function braceLockOverlap(code:string|undefined,edge:number,centre:number,large:boolean){
  const v=braceVariant(code),radius=large?16.7:13;
  if(v?.profile!=="Z")return Math.abs(edge-centre)<=8+radius;
  const start=centre+braceStandard.holeOffset-v.frontX;
  return edge+radius>=start&&edge-radius<=start+v.width;
}
// Positions run from the hinge edge to the latch edge on a finished leaf.
// The two profiles face one another. Their inner flanges face the door centre.
export function hitsDoorBrace(code:string|undefined,width:number,inset:number,seam:number,left:number,right:number,clearance=1){
  const v=braceVariant(code);
  const offset=v?braceStandard.holeOffset-v.frontX:-braceStandard.width/2;
  const lo=offset-clearance,hi=offset+(v??braceStandard).width+clearance;
  return left<inset+hi&&right>inset+lo||left<width-seam-lo&&right>width-seam-hi;
}
export const braceStayNote="2519.000 限位座与弯角件安装面深度相差 2 mm，贴合待核";
export const isBraceStayNote=(note:string)=>note.includes("2519.000")&&note.includes("弯角件");
export function braceSideLabel(v:ReturnType<typeof braceVariant>,side:"铰链侧"|"锁侧"|"中缝侧"){
  return side+(v?.profile==="Z"?"基准边距":"边距");
}

export function braceFitError(code:string|undefined,height:number,end?:number){
  if(!code)return "";
  const v=braceVariant(code);
  if(!v)return "弯角件图号无效，请重新选择。";
  if(!Number.isFinite(height)||height<v.length+40||height>v.length+1000)
    return v.code+" 需要柜高 "+(v.length+40)+"–"+(v.length+1000)+" mm，请调整柜高或改用可调弯角件。";
  if(end!=null&&Math.abs(height-2*end-v.length)>1e-6)
    return v.code+" 长度固定为 "+v.length+" mm，请重新选择。";
  return "";
}

// Distances are to the near edge of each rail. The two centre lines are
// independent even on a single leaf. Preserve the V1 datum for saved drawings.
export function lockRails(dual:boolean,kind:string,rule:LockBraceRule=profile.lockBraceRule,brace=braceStandard) {
  if(kind!=="MS813"&&kind!=="MS821")return;
  const row=rule[dual?"double":"single"][kind],half=brace.width/2;
  return {inset:row.hinge+half,seam:row.latch+half,end:brace.end};
}

// H and end are cabinet dimensions. The rail centre and actual drilling
// line are measured from the same edge of the finished door, not the lap.
export function doorBraces(height:number,dual:boolean,rule=braceStandard,placement:Pick<DoorBraceRule,"end"|"inset">&{seam?:number}=rule,code?:string){
  const {end,inset}=placement;
  const v=braceVariant(code);
  const length=v?.length??height-2*end,perUnit=rule.perLeaf*(dual?2:1);
  const count=v?.count??Math.max(0,Math.floor((length-2*rule.minMargin)/rule.pitch)+1);
  const first=v?.first??(count?(length-(count-1)*rule.pitch)/2:0);
  const seam=placement.seam??inset+(dual?rule.seamExtra:0);
  return {length,perUnit,count,first,inset,end,endBore:v?.endBore??rule.endBore,seam,
    hole:inset+rule.holeOffset,seamHole:seam+rule.holeOffset};
}

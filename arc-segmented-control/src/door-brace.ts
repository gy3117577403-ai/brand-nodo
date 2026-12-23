import profile from "./ae-linkage.json" with {type:"json"};

export type LockBraceRule=typeof profile.lockBraceRule;
export type DoorBraceRule=typeof profile.doorBraceRule;
export const braceStandard=profile.doorBraceRule;

// Distances are to the near edge of each rail. The two centre lines are
// independent even on a single leaf. Preserve the V1 datum for saved drawings.
export function lockRails(dual:boolean,kind:string,rule:LockBraceRule=profile.lockBraceRule,brace=braceStandard) {
  if(kind!=="MS813"&&kind!=="MS821")return;
  const row=rule[dual?"double":"single"][kind],half=brace.width/2;
  return {inset:row.hinge+half,seam:row.latch+half,end:brace.end};
}

// H and end are cabinet dimensions. The rail centre and actual drilling
// line are measured from the same edge of the finished door, not the lap.
export function doorBraces(height:number,dual:boolean,rule=braceStandard,placement:Pick<DoorBraceRule,"end"|"inset">&{seam?:number}=rule){
  const {end,inset}=placement;
  const length=height-2*end,perUnit=rule.perLeaf*(dual?2:1);
  const count=Math.max(0,Math.floor((length-2*rule.minMargin)/rule.pitch)+1);
  const first=count?(length-(count-1)*rule.pitch)/2:0;
  const seam=placement.seam??inset+(dual?rule.seamExtra:0);
  return {length,perUnit,count,first,inset,end,endBore:rule.endBore,seam,
    hole:inset+rule.holeOffset,seamHole:seam+rule.holeOffset};
}

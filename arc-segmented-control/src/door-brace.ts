import profile from "./ae-linkage.json" with {type:"json"};

export type DoorBraceRule=typeof profile.doorBraceRule;
export const braceStandard=profile.doorBraceRule;

// H and end are cabinet dimensions. The rail centre and actual drilling
// line are measured from the same edge of the finished door, not the lap.
export function doorBraces(height:number,dual:boolean,rule=braceStandard,placement:Pick<DoorBraceRule,"end"|"inset">=rule){
  const {end,inset}=placement;
  const length=height-2*end,perUnit=rule.perLeaf*(dual?2:1);
  const count=Math.max(0,Math.floor((length-2*rule.minMargin)/rule.pitch)+1);
  const first=count?(length-(count-1)*rule.pitch)/2:0;
  const seam=inset+(dual?rule.seamExtra:0);
  return {length,perUnit,count,first,inset,end,endBore:rule.endBore,seam,
    hole:inset+rule.holeOffset,seamHole:seam+rule.holeOffset};
}

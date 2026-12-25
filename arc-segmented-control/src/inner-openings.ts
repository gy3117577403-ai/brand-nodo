import profile from "./ae-linkage.json" with {type:"json"};
import type {CabinetDraft,CabinetFace,CabinetHole,CutContour,DoorHinge} from "./engineering-api";
import type {CabinetMesh} from "./engineering-board-geometry";
import {dimensionsOf,openingCapacity,openingCapacityMessage,sameOpening} from "./engineering-hole-placement";

const panel=profile.innerDoor;
export const hasInnerPanel=(draft:Pick<CabinetDraft,"model"|"parts">)=>
  draft.model==="AE-101"&&draft.parts.some(p=>p.code===panel.codes.leaf);

export function innerBoard(width:number,height:number,gauge:number):CabinetFace{
  return {id:"inner",part:"inner",name:"内门板",axes:"正面 · 左下角为原点",width,height,margin:gauge,
    origin:[0,0,0],uAxis:[1,0,0],vAxis:[0,0,1],normal:[0,-1,0]};
}

// The accessory uses the same front-view coordinates for both hinge directions.
export function innerBlankMesh({width:w,height:h}:CabinetFace):CabinetMesh{
  return {parts:[{id:"inner",vertices:[[0,0,0],[w,0,0],[w,0,h],[0,0,h]],triangles:[[0,1,2],[0,2,3]]}]};
}

export function innerPatterns(width:number,height:number,hand:DoorHinge){
  const base={id:"",face:"inner",anchor:"left",anchorV:"bottom"} as const;
  const [ww,wh]=panel.window;
  const windows:CabinetHole[]=Array.from({length:4},(_,i)=>({...base,type:"rectangle",width:ww,height:wh,
    u:width/2,v:height-panel.windowTop-wh/2-i*panel.pitch,innerTemplate:"window"+i}));
  // Four flats, four concentric R11.25 arcs. Bulges belong to the outgoing edge.
  const half=20.1/2,r=11.25,t=Math.sqrt(r*r-half*half),b=Math.tan((Math.PI/2-2*Math.acos(half/r))/4);
  const contour:CutContour=[[half,-t,0],[half,t,b],[t,half,0],[-t,half,b],[-half,t,0],[-half,-t,b],[-t,-half,0],[t,-half,b]];
  const lock:CabinetHole={...base,type:"profile",width:2*half,height:2*half,contour,
    u:hand==="left"?width-panel.lockEdge:panel.lockEdge,v:height/2,innerTemplate:"lock"};
  return {windows,lock};
}

export function rebaseInner(next:CabinetDraft){
  const w=+next.dimensions.width-panel.edge*2,h=+next.dimensions.height-panel.edge*2;
  if(!(w>0&&h>0&&next.doorHinge)||!next.holes.some(c=>c.face==="inner"))return;
  const {windows,lock}=innerPatterns(w,h,next.doorHinge);
  next.holes=next.holes.map(c=>{
    if(c.face!=="inner")return c;
    const shape=c.innerTemplate&&[...windows,lock].find(x=>x.innerTemplate===c.innerTemplate);
    if(shape)return {...shape,id:c.id};
    const p=c.manualPlacement;
    return p&&p.board.doorHinge!==next.doorHinge?{...c,manualPlacement:{...p,board:{...p.board,doorHinge:next.doorHinge}}}:c;
  });
}

export function appendInner(holes:CabinetHole[],cuts:CabinetHole[],face:CabinetFace,reserved:CabinetHole[]=[]){
  const unique=cuts.filter(c=>!holes.some(h=>h.face==="inner"&&sameOpening(h,c)));
  if(!unique.length)return {error:"本板已有相同孔位"};
  if(holes.length+unique.length>openingCapacity)return {error:openingCapacityMessage};
  const ids=new Set([...holes,...reserved].map(h=>h.id));
  let n=1;
  for(const c of unique){
    const [w,h]=dimensionsOf(c);
    if(Math.min(c.u-w/2,c.v-h/2,face.width-c.u-w/2,face.height-c.v-h/2)<=face.margin)
      return {error:"模板超出内门板可开孔范围"};
    while(ids.has("H"+n))n++;
    c.id="H"+n++;
  }
  return {holes:[...holes,...unique]};
}

export function mirrorInner(holes:CabinetHole[],width:number){
  return holes.map(h=>{
    if(h.face!=="inner"||h.innerTemplate)return h;
    const q={...h,u:width-h.u};
    if(q.type==="profile")q.contour=q.contour.map(([x,y,b])=>[-x,y,-b]);
    if(h.sourceDatum)q.sourceDatum={...h.sourceDatum,to:{...h.sourceDatum.to,x:width-h.sourceDatum.to.x},flip:!h.sourceDatum.flip};
    if(h.manualPlacement)q.manualPlacement={board:h.manualPlacement.board};
    return q;
  });
}

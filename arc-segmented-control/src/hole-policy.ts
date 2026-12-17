import type {CabinetDraft,CabinetHole} from "./engineering-api";

export type HoleReview={mode:"smart"|"free"|"release";disabled:string[];accepted:string[]};
export type Finding={key:string;code:string;point:string;face:string;title:string;level:"risk"|"advice";
  ignored:boolean;gap?:number;limit?:number;at?:[number,number];other?:string;target?:string};
export const defaultReview:HoleReview={mode:"smart",disabled:[],accepted:[]};

export function activeHoles(d:Pick<CabinetDraft,"holes"|"holeReview">){
  const paused=new Set(d.holeReview?.disabled);
  return paused.size?d.holes.filter(h=>!paused.has(h.id)):d.holes;
}

// The server signs process risks. Client-only inspection hints have their own namespace.
export function contactHint(h:CabinetHole,text:string,other?:CabinetHole,reference?:unknown):Finding{
  const shape=(v:CabinetHole)=>[v.id,v.face,v.type,v.u,v.v,v.type==="circle"?[v.diameter]:[v.width,v.height],v.type==="profile"?v.contour:null];
  const value=JSON.stringify([shape(h),text,other&&shape(other),reference]);
  let x=2166136261,y=0x9e3779b9;
  for(let i=0;i<value.length;i++){
    x=Math.imul(x^value.charCodeAt(i),16777619);
    y=Math.imul(y^value.charCodeAt(i),2246822519);
  }
  return {key:"v1-"+[x,y].map(n=>(n>>>0).toString(16).padStart(8,"0")).join(""),code:"contact",
    point:h.id,face:h.face,title:text,level:"advice",ignored:false,other:other?.id,at:other?[other.u,other.v]:undefined};
}

export function measure(f:Finding){
  if(f.gap==null)return "";
  if(f.gap<0)return f.code==="fold"?"跨过折边":"轮廓相交";
  const kind=/螺柱|种焊|焊钉|焊点/.test(f.title)?"孔边距轴线 ":"净距 ";
  return kind+f.gap+" mm"+(f.limit!=null?" · "+(f.level==="advice"?"建议 ":"参考 ")+f.limit+" mm":"");
}
export const focusText=(h:CabinetHole)=>h.id+" · "+(h.type==="circle"?"Ø"+h.diameter:h.width+" × "+h.height)+" mm";

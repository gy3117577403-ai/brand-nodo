import type {Dims,RecordEntry,Edition} from "./mount-review";
import type {OutfitPart} from "./outfit-layout";
import type {Changes} from "./review-pose";

export const bases={fixed:"固定值",width:"柜宽",depth:"柜深",height:"柜高",spanX:"顶盖宽",spanY:"顶盖深"};
export type Source=keyof typeof bases;
export type Term={source:Source;times:number;over:number;add:number};
export type Branch={by:keyof Dims;op:"gte"|"lte";cut:number;use:Term};
export type Formula=Term&{when?:Branch};
export const matches=(w:Branch,d:Dims)=>w.op==="gte"?d[w.by]>=w.cut:d[w.by]<=w.cut;
export type Metric="spanX"|"spanY"|"low"|"rise"|"x"|"y"|"pitchX"|"pitchY"|"support";
export type Parameters={
  schema:string;formulas:Record<Metric,Formula>;
  anchorX:string;anchorY:string;gauge:number;supportGauge:number;diameter:number;
  kit:string;quantity:number;limits:Record<keyof Dims,[number,number]>;excludes:string[];
};
export type ParameterTemplate={edges?:Record<string,string>;items:Record<string,string>;defaults:Parameters;fields:Record<Metric,{name:string;sources:Source[]}>};
export type RuleDraft=RecordEntry;
export type WorkingRule={parameters:Parameters;moves:Changes;samples:Dims[]};
export type Sample={dims:Dims;edges?:number[];issues:string[];width?:number;depth?:number;height?:number;pitchX?:number;pitchY?:number;points?:OutfitPart["points"]};
export type CheckResult={candidate:Edition;selected:string[];remaining:boolean;check:string;change:boolean;results:Sample[];missing:string[]};
export const dimsText=(d:Dims)=>[d.width,d.height,d.depth].join(" × ");
export const rounded=(n:number)=>Math.round(n*100)/100;
export const matchSize=(d:Dims,e:Dims)=>d.width===e.width&&d.height===e.height&&d.depth===e.depth;
export function initialSamples(d:Dims,dual:boolean){
  const examples=[d,{width:dual?1000:400,height:dual?1000:600,depth:250},
    {width:dual?1200:700,height:1000,depth:300},{width:dual?1268:668,height:dual?1536:936,depth:dual?368:268}];
  return examples.filter((row,i)=>examples.findIndex(v=>matchSize(v,row))===i);
}
export const edges=["left","right","front","back"] as const;
export type Edge=typeof edges[number];
export const edgeNames={left:"左侧",right:"右侧",front:"前沿",back:"后沿"};
export const xEdges=["left","right"] as const,yEdges=["front","back"] as const;
export const axisOf=(key:Edge)=>key==="left"||key==="right"?xEdges:yEdges;
export const edgeText=(v:number)=>v===0?"齐平":(v<0?"内缩 ":"伸出 ")+Math.abs(v)+" mm";
export const edgeMode=(v:number)=>v===0?"flush":v<0?"in":"out";
export const fixed=(add:number):Formula=>({source:"fixed",times:1,over:1,add});
export function evaluate(p:Parameters,d:Dims){
  const values={...d,fixed:0} as Record<Source|Metric,number>;
  for(const k of ["spanX","spanY","low","rise","x","y","pitchX","pitchY","support"] as const){
    const def=p.formulas[k],term=def.when&&matches(def.when,d)?def.when.use:def;
    const v=values[term.source]*term.times/term.over+term.add;
    values[k]=Math.sign(v)*rounded(Math.abs(v));
  }
  return values;
}
type Installation=Pick<WorkingRule,"parameters"|"moves">;
const factor=(a:string)=>a==="center"?.5:a==="right"||a==="back"?1:0;
export function edgeDistances(rule:Installation,d:Dims){
  const p=rule.parameters,v=evaluate(p,d),pose=rule.moves[0];
  const w=rounded(v.spanX-d.width),h=rounded(v.spanY-d.depth);
  const left=rounded(w*factor(p.anchorX)-v.x-(pose?.[0]??0));
  const front=rounded(h*factor(p.anchorY)-v.y-(pose?.[1]??0));
  return {left,right:rounded(w-left),front,back:rounded(h-front)};
}
export function customAxis(p:Parameters,k:Edge){
  const x=axisOf(k)===xEdges;
  const size=p.formulas[x?"spanX":"spanY"],offset=p.formulas[x?"x":"y"];
  return !!size.when||!!offset.when||size.source!==(x?"width":"depth")||size.times!==size.over||offset.source!=="fixed";
}
// Keep the stored correction. Only translate cabinet-relative distances into template values here.
export function withEdges(rule:Installation,k:Edge,values:Record<Edge,number>){
  const p=rule.parameters,axis=axisOf(k),x=axis===xEdges;
  const [a,b]=axis,total=rounded(values[a]+values[b]);
  const anchorKey=x?"anchorX":"anchorY";
  let anchor=p[anchorKey];
  if(anchor==="center"&&rounded(total/2)!==total/2)anchor=a;
  const offset=rounded(total*factor(anchor)-values[a]-(rule.moves[0]?.[x?0:1]??0));
  return {...p,[anchorKey]:anchor,formulas:{...p.formulas,
    [x?"spanX":"spanY"]:{...fixed(total),source:x?"width":"depth"},[x?"x":"y"]:fixed(offset)}};
}

export function fieldNames(template:ParameterTemplate|undefined,keys:string[]){
  return keys.map(k=>template?.items?.[k]??template?.edges?.[k]??edgeNames[k as Edge]??k).join("、");
}

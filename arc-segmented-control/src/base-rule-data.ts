import {zero,type Changes,type Correction} from "./review-pose";
import type {Member} from "./welded-assemblies";
import type {Dims,Edition} from "./mount-review";
export const axes={width:"底座宽",depth:"底座深",height:"底座高",pitchX:"横向孔距",pitchY:"纵向孔距"};
export type Metric=keyof typeof axes;
export type Measure={mode:"inherit"}|{mode:"fixed"|"inset"|"deduct";value:number};
export type WeldProfile={flange:number;windowWidth:number;windowHeight:number};
export type WeldPair={front:Member;one:WeldProfile;two:WeldProfile};
export const originalPair:WeldPair={front:"one",one:{flange:50,windowWidth:150,windowHeight:50},
  two:{flange:50,windowWidth:150,windowHeight:50}};
export function samePair(a:WeldPair,b:WeldPair){
  return a.front===b.front&&(["one","two"] as const).every(k=>a[k].flange===b[k].flange&&
    a[k].windowWidth===b[k].windowWidth&&a[k].windowHeight===b[k].windowHeight);
}
export type BaseRule=Record<Metric,Measure>&{schema:1;members?:WeldPair;x:"left"|"center"|"right";y:"front"|"center"|"back";sample:boolean};
export type BaseInput={coverTrial?:import("./window-attachment").CoverTrial;baseRule:BaseRule;moves:Changes};
export type BaseCheck={covers?:import("./window-attachment").CoverCheck;token:string;members:WeldPair;memberSources:Record<Member,boolean>;checked:Member[];issues:string[];differences:Partial<Record<Metric,number>>|null;
  changed:boolean;sample:boolean;drawing:(Record<Metric,number>&{square:number})|null;original:Record<Metric,number>|null};
export type Mode="place"|"size"|"check";
export type View="mount"|"full"|"width"|"depth"|"holes";
export const basis:BaseRule={schema:1,x:"center",y:"back",sample:false,width:{mode:"inherit"},depth:{mode:"inherit"},
  height:{mode:"inherit"},pitchX:{mode:"inherit"},pitchY:{mode:"inherit"}};
export const release=(e?:Edition):BaseInput=>({baseRule:e?.plinth??basis,moves:e?.moves??{}});
export const pose=(input:BaseInput):Correction=>input.moves[0]??zero;
export function equal(a:BaseInput,b:BaseInput){
  return samePair(a.baseRule.members??originalPair,b.baseRule.members??originalPair)&&pose(a).every((n,i)=>n===pose(b)[i])&&a.baseRule.x===b.baseRule.x&&a.baseRule.y===b.baseRule.y&&
    a.baseRule.sample===b.baseRule.sample&&(Object.keys(axes) as Metric[]).every(k=>{
      const x=a.baseRule[k],y=b.baseRule[k];return x.mode===y.mode&&(x.mode==="inherit"||y.mode!=="inherit"&&x.value===y.value);
    });
}
export const sample=(d:Dims)=>d.width===500&&d.depth===250;
export const mm=(n:number)=>Number(n.toFixed(3))+" mm";
export const sizeText=(d:Dims)=>[d.width,d.height,d.depth].join(" × ")+" mm";
export const directions=["原向","转 90°","前后调转","转 270°"];

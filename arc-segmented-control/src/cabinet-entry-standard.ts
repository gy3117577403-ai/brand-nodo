import profile from "./ae-linkage.json" with {type:"json"};
import {defaultFixing} from "./fixing-layout";
import {coreDefault} from "./structure-layout";
import type {CabinetDraft,CabinetPart} from "./engineering-api";
import type {EntryRule,Template,Config,Plan} from "./entry-layout";
import type {FieldLine,RuleField} from "./cabinet-roof-rules";
import type {CabinetEntry} from "./cabinet-selection";
import type {Callout} from "./cabinet-measure";

export type Bottom={rule:EntryRule;template:Template;count:number};
const prefix="formed/";
export const isBottomId=(id?:string)=>!!id?.startsWith(prefix);
const quantity=(model:string,w:number,r:EntryRule)=>model==="AE-202"&&w>=r.pairAt?2:1;
const title=(t:Template)=>"凸台底盖板 "+t.no+" 号";
const size=(t:Template)=>t.width+" × "+t.depth+" mm";

export function bottomPart(config:Config|undefined,model:string,w:number):CabinetPart|undefined{
  const rule=profile.entryRule,t=rule.templates.find(t=>t.code===config?.standard);
  if(!t)return;
  return {id:prefix+t.code,kind:"accessory",name:title(t),code:t.code,specification:size(t),unit:"块",
    origin:"engineering",state:"placeable",partId:null,perUnit:quantity(model,w,rule),version:config!.revision??null,
    note:"向柜内成形 · 总高 "+rule.formedHeight+" mm · 开口距底板后沿 "+rule.rear+" mm · "+rule.reviewOffset+" mm 待核"};
}

export function bottomChoices(rule:EntryRule|undefined,d:CabinetDraft,replace?:string):CabinetEntry[]{
  if(!rule||replace&&!isBottomId(replace))return [];
  const scope=d.model==="AE-101"?d.model+":"+d.doorHinge:d.model;
  if(!rule.scopes.includes(scope))return [];
  const w=+d.dimensions.width,depth=+d.dimensions.depth,count=quantity(d.model,w,rule);
  const old=d.fixingSettings?.structure?.entry,category="底座";
  const candidates=rule.templates.map((t):CabinetEntry=>{
    const installed=old?.standard===t.code?{perUnit:count,unit:"块",version:old.revision??null}:undefined;
    const bottom={rule,template:t,count};
    const p={name:title(t),id:prefix+t.code,modelCode:t.code,code:t.code,specification:size(t),
      unit:"块",kind:"accessory" as const,category,measure:"",price:null,basis:"参考价" as const,note:"",
      version:rule.revision,revision:rule.revision,effectiveFrom:"",modelStatus:"",meshUrl:null,imageUrl:null,
      image2x:null,selectable:true,editable:false};
    const item={p,category,bottom,caption:"底部进线板",sort:t.no,installed};
    if(installed)return {...item,state:"已装配",reason:""};
    if(old&&!old.standard)return {...item,state:"互斥",reason:"本柜已有自定义进线板，请先移除原板。"};
    const front=depth-rule.steel-.1-rule.rear-(t.opening[1]+t.depth)/2;
    if(front<22.5+profile.entry.bend||w/count-t.width<(count===2?profile.entry.minGap:2*(profile.entry.bend+rule.steel)))
      return {...item,state:"尺寸不符",reason:"柜宽或柜深不足，无法留出折边空间。"};
    return {...item,state:"可试装",swap:!!old,reason:"",hint:old?"替换 "+old.standard:undefined};
  });
  const fit=candidates.filter(x=>x.state==="可试装");
  const preferred=fit.find(x=>count===2&&x.bottom?.template.no===2)??fit.at(-1);
  return candidates.sort((a,b)=>Number(b===preferred)-Number(a===preferred));
}

export function changeBottom(d:CabinetDraft,choice?:Bottom){
  const fixing=d.fixingSettings??defaultFixing,structure={...d.fixingSettings?.structure??coreDefault} as import("./structure-layout").Core;
  if(choice)structure.entry={standard:choice.template.code,revision:choice.rule.revision,plates:[],sync:true,cut:false};
  else delete structure.entry;
  return {fixingSettings:{...fixing,structure}};
}

export function bottomLines(p:Plan):FieldLine[]{
  const t=p.standard!,r=p.rule!;
  return [
    {key:"spanX",name:"盖板宽",formula:"图纸",value:t.width},
    {key:"spanY",name:"盖板深",formula:"图纸",value:t.depth},
    {key:"pitchX",name:"开口宽",formula:"R"+t.opening[2],value:t.opening[0]},
    {key:"pitchY",name:"开口深",formula:"R"+t.opening[2],value:t.opening[1]},
    {key:"rear",name:"后沿距",formula:"底板后沿",value:r.rear},
    {key:"seat",name:"凸台总高",formula:"向柜内",value:r.formedHeight}
  ];
}

export function measureBottom(p:Plan,key:RuleField):Callout{
  const line=bottomLines(p).find(v=>v.key===key)??bottomLines(p)[0];
  const q=p.plates[0],r=p.rule!,{x,y}=q;
  const w=q.width/2,d=q.depth/2,u=q.clearWidth/2,v=q.clearDepth/2;
  const edge=y+v+r.rear;
  type P=Callout["a"];
  const spans:Partial<Record<RuleField,[P,P]>>={
    spanX:[[x-w,y-d,0],[x+w,y-d,0]],spanY:[[x+w,y-d,0],[x+w,y+d,0]],
    pitchX:[[x-u,y,r.formedHeight],[x+u,y,r.formedHeight]],pitchY:[[x,y-v,r.formedHeight],[x,y+v,r.formedHeight]],
    rear:[[x,y+v,r.formedHeight],[x,edge,r.formedHeight]],seat:[[x+w,y,0],[x+w,y,r.formedHeight]]
  };
  const [a,b]=spans[line.key]!;
  const section=key==="seat",supports=section||key==="rear"||key.startsWith("pitch");
  const box:P[]=section?[[x+w-36,y-24,-9],[x+w+36,y+24,14]]:
    [[x-w-12,y-d-12,-5],[p.plates.at(-1)!.x+w+12,edge+5,12]];
  return {key,a,b,bottomCut:supports,label:line.name+" "+line.value+" mm",supports,box,
    angle:section?[.44,-.21]:[.03,-1.42],dots:section?[]:p.plates.flatMap(o=>o.points.map(k=>[k.x,k.y,0] as P))};
}

import type {Sheet} from "./bom-data";
import type {CabinetDraft} from "./engineering-api";
import type {CabinetEntry} from "./cabinet-selection";
import type {Directory} from "./mount-directory-data";
import {defaultSettings,refs,rule,type Settings,type Light} from "./control-layout";
import {getSpec} from "./fitting-layout";
import {trialFixings} from "./fixing-layout";
import {rails} from "./interior-layout";

export type ControlChoice={
  item:"sensor"|"light";count:number;ids:string[];core:NonNullable<Sheet["structurePlan"]>;
  settings:Settings;mount:Light["mount"];
};

// Price rows select devices. Their geometry and dependent items belong to the
// cabinet controls plan, never a second free-standing price-catalog mesh.
export function controlChoices(list:CabinetEntry[],d:CabinetDraft,sheet:Sheet|undefined,
                               book:Directory,scope:string,replaceId?:string){
  const records=book.adaptations!;
  const core=sheet?.structurePlan;
  const top=sheet?.fixingPlan?.interior?.parts.filter(k=>k.position.face==="top")??[];
  const mount=top.some(k=>k.code===refs.holder)?"weld":
    top.filter(k=>rails[k.code]).length>=2?"rail":top.some(k=>k.code===refs.strip)?"strip":"weld";
  const ready=(key:"holder"|"bracket")=>Object.values(records).filter(r=>
    (r.control===key||r.support===key)&&r.version===1&&r.scopes.includes(scope)).length===1;
  for(let i=list.length-1;i>=0;i--){
    const e=list[i],p=e.p,role=records[p.id]?.control;
    if(!role||e.installed)continue;
    if(!core||replaceId||role==="bracket"){list.splice(i,1);continue;}
    const settings=core.controls?.config??core.config.controls??defaultSettings(getSpec(d));
    const lamp=role==="lamp",item=lamp?"light":"sensor";
    const on=lamp?settings.light.enabled&&settings.light.original:settings.leaves.some(q=>q.sensor);
    const ids=lamp?["control/light/0"]:settings.leaves.flatMap((q,j)=>!on||q.sensor?["control/sensor/"+j]:[]);
    e.control={item,ids,count:ids.length,core,settings,mount};
    e.reason="";e.state=on?"已装配":"可试装";
    e.hint=lamp?"顶部 · 原长 "+rule.lightSize[0]+" mm":"每扇 1 件 · 联动行程开关支架";
    if(on)e.installed={perUnit:ids.length,version:p.version!,unit:"件"};
    else if(lamp&&settings.light.enabled){
      e.state="互斥";e.reason="请先移除现有短灯";
    }else if(lamp&&Number(d.dimensions.width)-2*core.wrap<rule.lightSize[0]){
      e.state="尺寸不符";e.reason="原长灯需要柜内净宽至少 "+rule.lightSize[0]+" mm";
    }else if(lamp?mount==="weld"&&!ready("holder"):!ready("bracket")){
      e.state="缺少配套";e.reason="请先在价格库为本柜型匹配"+(lamp?"灯支架":"行程开关支架")+"的装配规则";
    }
  }
}

export function changeControl(d:CabinetDraft,c:ControlChoice,on:boolean){
  const {settings,core,item,mount}=c;
  if(on&&(item==="light"?settings.light.enabled:settings.leaves.some(q=>q.sensor)))return {};
  const controls:Settings={...settings,approved:undefined};
  if(item==="light")controls.light={...settings.light,enabled:on,...(on?{original:true,mount}:{})};
  else controls.leaves=settings.leaves.map(q=>({...q,sensor:on,...(on?{fit:"jp"}:{})}));
  return {fixingSettings:{...d.fixingSettings??trialFixings(),structure:{...core.config,controls}}};
}

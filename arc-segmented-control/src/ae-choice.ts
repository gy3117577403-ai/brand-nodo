import profile from "./ae-linkage.json" with {type:"json"};
import type {Sheet,Step} from "./bom-data";
import {rails,zone} from "./interior-layout";
import {inner,innerCodes} from "./inner-door-layout";
import {eyeCode,plateCode} from "./fixing-layout";
import type {Spec} from "./fitting-layout";

export type Choice={state:"ok"|"adjust"|"blocked";reason:string;alternative?:string};
const no=(reason:string,alternative?:string):Choice=>({state:"blocked",reason,alternative});
const tune=(reason:string,alternative?:string):Choice=>({state:"adjust",reason,alternative});
const fits:Choice={state:"ok",reason:""};

// Nominal size check only. The assembly preview also evaluates actual mounting positions.
export function choice(sheet:Sheet,code:string,replacing?:string):Choice|undefined{
  const {model,width,height,depth,hinge,thickness}=sheet.spec;
  if(model!=="AE-101"&&model!=="AE-202")return;
  const wrap=sheet.structurePlan?.wrap??thickness;
  const s:Spec={model,width,height,depth,hinge:hinge==="left"?"left":"right",frameGauge:wrap};
  const has=(k:string)=>sheet.rows.some(r=>!r.depth&&r.code===k&&r.id!==replacing);
  const {base,cover,slope,weld}=profile.outfitCodes;
  if(model==="AE-202"&&[eyeCode,plateCode,weld,slope,base,cover].includes(code))
    return no("这一款仅适用于 AE 单门");
  if(code in rails){
    const {clear,last,recommended}=zone(s,"left");
    // A full-height post leaves a shorter continuous run than the bare side
    // panel. Reserve the 1 mm separation used by the coordinated preview.
    if(sheet.fixingPlan?.innerDoor?.complete){
      const seat=inner.fold+inner.gap+inner.postDepth;
      const max=last-24-seat-1;
      const shorter=Object.keys(rails).filter(k=>rails[k]<=max&&!has(k)).sort((a,b)=>rails[b]-rails[a])[0];
      const reason="内门立柱占用轨道空间"+(shorter?"，建议试装 "+rails[shorter]+" mm":"，请核对内门进深");
      if(rails[code]>clear)return no("侧板净深 "+clear+" mm，"+reason,shorter);
      if(rails[code]>max)return tune(reason,shorter);
      if(rails[code]>last-sheet.fixingPlan.innerDoor.config.recess-seat-1)return tune("装入后预览扩展轨与内门联动调位");
    }
    const alt=Object.keys(rails).find(k=>rails[k]===recommended&&!has(k));
    if(rails[code]>clear)return no("侧板净深 "+clear+" mm"+(recommended?"，最长可装 "+recommended+" mm":"，最短轨为 187 mm"),alt);
    return fits;
  }
  if(innerCodes.includes(code)){
    if(model!=="AE-101")return no("本套内门适用于 AE 单门");
    if(width<inner.minLeaf[0]+2*inner.edge||height<inner.minLeaf[1]+2*inner.edge)
      return no("保留四窗需柜宽 ≥ "+(inner.minLeaf[0]+2*inner.edge)+"、高 ≥ "+(inner.minLeaf[1]+2*inner.edge)+" mm");
    if(depth<24+inner.fold+inner.gap+inner.postDepth+27.5)return no("前框与安装板之间放不下内门");
    if(code!==inner.codes.leaf&&!has(inner.codes.leaf))return tune("建议先选内门板，配齐两侧立柱",inner.codes.leaf);
    if(has("JN-ATT-010")||has("FJ.A4")||sheet.structurePlan?.controls?.config.leaves.some(l=>l.sensor))
      return tune("装入后核对内门进深");
    return fits;
  }
  if(code===profile.crossbars.panel||code===profile.crossbars.bracket){
    if(width-2*wrap<profile.crossbars.width)return no("柜内净宽 "+(width-2*wrap)+" mm，横装件需 498 mm");
  }
  if(code===base||code===cover){
    if(width<431||depth<225)return no("底座需柜宽 ≥ 431、深 ≥ 225 mm");
    if(code===cover&&!has(base))return tune("建议先加底座",base);
  }
  if(code===weld||code===slope){
    const [w,d]=code===slope?[350,220]:[330,238];
    if(width<w||depth<d)return no("此顶盖需柜宽 ≥ "+w+"、深 ≥ "+d+" mm");
    if(has(eyeCode))return no("防雨顶与吊环互斥，保留防雨顶需先移除吊环");
    if(has(code===weld?slope:weld))return no("已有防雨顶，请使用替换");
  }
  if(code===eyeCode&&(has(weld)||has(slope)))return no("吊环与防雨顶互斥，请先确认保留哪一项");
  if(["30104000002","30199000155","30199000156"].includes(code)&&height<=550)return tune("装入后检查上下锁杆，可预览锁轴调整");
  if(code==="JN-ATT-009-LIGHT"&&width-2*wrap<profile.controls.lightSize[0])return no("原长灯需要 987 mm，可在门控与照明中选短灯");
  if((code==="JN-ATT-010"||code==="FJ.A4")&&sheet.structurePlan?.config.panels?.vents.length)
    return tune("装入后检查门板通风位置");
  if(code==="30209000002")return tune("替代对应焊接管，出图前核对焊接凸点");
  return fits;
}

// Both the picker and the installation toolbar can preview a mutually exclusive change. The ordinary compatibility
// test continues to reject both options together, including stale / imported builds.
export function exchange(sheet:Sheet,code:string){
  const {slope,weld}=profile.outfitCodes;
  const remove=code===eyeCode?[slope,weld]:[slope,weld].includes(code)?[eyeCode,plateCode]:[];
  const old=sheet.rows.filter(r=>!r.depth&&remove.includes(r.code));
  if(!old.length||!old.some(r=>r.code!==plateCode))return;
  const remaining=sheet.rows.filter(r=>!old.includes(r));
  if(choice({...sheet,rows:remaining},code)?.state!=="ok")return;
  return old;
}
export function exchangeSteps(sheet:Sheet,code:string,request:Step):Step[]|undefined{
  const old=request.type==="add"?exchange(sheet,code):undefined;
  if(!old)return;
  const reason=("顶部换装 · "+(request.reason||"防雨顶与吊环互斥")).slice(0,180);
  // Removing the lifting eye already removes the dependent plates. An extra
  // removal either fails or leaves an unwanted override when the eye returns.
  const steps:Step[]=old.filter(r=>r.code!==plateCode).map(r=>({type:"remove",id:r.id,reason}));
  const slot="part:"+request.id;
  const restore=sheet.edits[slot]?.type==="remove"?slot:code===eyeCode&&sheet.edits["group:吊环"]?"group:吊环":undefined;
  if(restore){
    steps.push({type:"restore",id:restore,reason});
    if(request.qty!==undefined&&request.qty!==(code===eyeCode?2:1))
      steps.push({type:"quantity",id:request.id,qty:request.qty,reason});
  }else steps.push({...request,reason});
  return steps;
}

export function selection(sheet:Sheet,code:string,replacing?:string){
  const swap=!replacing&&exchange(sheet,code);
  if(swap)return tune("换装将移除"+swap.map(r=>r.name+" × "+r.perUnit).join("、")+"。取消预览可保留原配置。");
  return choice(sheet,code,replacing);
}

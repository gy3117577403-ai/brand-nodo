import {refs,stayEnds,type Plan,type Spot} from "./control-layout";
import type {Library} from "./control-rig";
import {rails} from "./interior-layout";

// Only the parts drawn by buildRig need a reference mesh. The lift, short
// light and extended switch supports are constructed from their dimensions.
export function controlMeshPlan(plan?:Plan,detail?:Spot){
  const needed:Partial<Record<keyof Library,string>>={};
  if(!plan)return needed;
  const {config:{leaves,light},support}=plan;
  for(const [index,leaf] of leaves.entries()){
    if(detail&&detail.index!==index)continue;
    if((!detail||detail.item==="stop")&&stayEnds(leaf).length)
      needed[leaf.stopR1?"stop":"originalStop"]=refs.stop;
    if((!detail||detail.item==="sensor")&&leaf.sensor){
      needed.sensor=refs.sensor;
      if(!leaf.fit||leaf.fit==="jp")needed.bracket=refs.bracket;
    }
  }
  if(light.enabled&&support&&(!detail||detail.item==="light")){
    if(light.original)needed.lamp=refs.lamp;
    // The regular assembly already renders a reused support. In a close-up
    // the rig stands alone and must supply that support itself.
    if(!support.reuse||detail){
      if(light.mount==="weld")needed.holder=refs.holder;
      else if(light.mount==="strip")needed.strip=refs.strip;
      else for(const [code,length] of Object.entries(rails))
        if(support.rails?.some(r=>r.length===length))needed[`rail${length}`]=code;
    }
  }
  return needed;
}

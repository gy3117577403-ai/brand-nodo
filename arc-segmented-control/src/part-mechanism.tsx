import {useMemo,useState} from "react";
import {DoorOpen,RotateCcw} from "lucide-react";
import Button from "./arc/button/button";
import {NumberField} from "./arc/number-field/number-field";
import Segments from "./arc/segmented-control/segmented-control";
import {FittingStage} from "./fitting-stage";
import {defaultSettings,hands,moved,plan,refs,rule,type Settings,type Spot} from "./control-layout";
import {type CameraMode} from "./control-rig";
import {presets,type Spec} from "./fitting-layout";
import {type Subject,type Dims} from "./mount-review";
import {mm} from "./part-review-data";

export const mechanismFor=(code:string)=>code===refs.stop?"stop":
  code===refs.bracket||code===refs.sensor?"sensor":code===refs.lamp?"light":undefined;
type Mechanism=NonNullable<ReturnType<typeof mechanismFor>>;

// Candidate mechanisms use the engineering rig without creating a new commercial assignment.
export function MechanismTrial({item,s,dims}:{item:Mechanism;s:Subject;dims:Dims}){
  const spec=useMemo<Spec>(()=>({...presets[s.scope==="AE-202"?"AE-202":"AE-101"],...dims,
    hinge:s.scope.endsWith("right")?"right":"left"}),[s.scope,dims]);
  const init=()=>{
    const cfg=defaultSettings(spec);
    if(item==="light")cfg.light={...cfg.light,enabled:true,original:true};
    else cfg.leaves[0][item]=true;
    return cfg;
  };
  const [settings,set]=useState(init),[mode,view]=useState<CameraMode>("detail"),[open,toggle]=useState(false);
  const [index,choose]=useState(0);
  const active=useMemo<Spot>(()=>({item,index}),[item,index]);
  const scene=useMemo(()=>plan(spec,settings),[settings,spec]);
  const leaf=settings.leaves[index],light=settings.light,stop=item==="stop",lamp=item==="light";
  const goals={left:0,right:0};
  if(open)goals[scene.leaves[index].hand]=stop?Math.max(0,Math.min(leaf.angle,scene.leaves[index].limit)):90;
  const controls:{key:keyof typeof rule.limits;name:string;val:number;unit?:string}[]=stop?[
    {key:"pivot",name:"门侧转轴",val:leaf.pivot},{key:"seat",name:"支座横距",val:leaf.seat},
    {key:"back",name:"支座进深",val:leaf.back},{key:"down",name:"距柜顶",val:leaf.down},
    {key:"angle",name:"限位角度",val:leaf.angle,unit:"°"}
  ]:lamp?[{key:"offset",name:"左右偏移",val:light.offset},{key:"at",name:"前后位置",val:light.at,unit:"%"}]:
    [{key:"sense",name:"距铰链侧",val:leaf.sense},{key:"press",name:"预压量",val:leaf.press}];
  function update(key:string,n:number){
    set(current=>lamp?{...current,light:{...current.light,[key]:n}}:
      {...current,leaves:current.leaves.map((l,i)=>i===index?{...l,[key]:n}:l)});
  }
  function changeHand(i:number){
    choose(i);toggle(false);
    set(current=>({...current,leaves:current.leaves.map((l,k)=>({...l,[item]:i===k}))}));
  }
  const options=[{value:"detail",label:"局部"},{value:"whole",label:"整柜"}];
  if(scene.marks.length)options.push({value:"marks",label:"焊接点"});
  return <>
    <div className="roof-bar part-bar">
      <Segments label="机构视图" options={options} value={mode} onValueChange={v=>view(v as CameraMode)}/>
      {spec.model==="AE-202"&&!lamp&&<Segments label="选择门扇" value={String(index)}
        options={hands(spec).map((h,i)=>({value:String(i),label:h==="left"?"左门":"右门"}))}
        onValueChange={v=>changeHand(Number(v))}/>}
      <small>{spec.model} · {spec.width} × {spec.height} × {spec.depth} mm</small>
    </div>
    <div className="part-rig">
      <div className="mr-scene">
        <FittingStage spec={spec} mounts={[]} assets={{}} compact automatic linked open={open}
          setOpen={toggle} angles={goals} select={()=>{}} hideDoorButton
          controls={{plan:scene,mode,active,drag:(spot,dx,dy)=>set((cfg:Settings)=>moved(cfg,spec,spot,dx,dy))}}/>
      </div>
      <div className="part-settings">
        <div className="roof-bar"><strong>{stop?"限位机构":lamp?"原长灯与支架":"行程开关与支架"}</strong>
          <Button size="sm" variant="ghost" onClick={()=>{set(init());choose(0);toggle(false);}}><RotateCcw/>复位</Button>
        </div>
        {controls.map(({key,name,val,unit})=><div className="part-setting" key={key}>
          <span>{name}</span><div className="roof-number">
            <NumberField label={name} value={val} step={.1} largeStep={1} suffix={unit??" mm"} size="sm" limitHint={false}
              min={rule.limits[key][0]} max={rule.limits[key][1]} onValueChange={n=>update(key,n)}/>
          </div>
        </div>)}
        {scene.marks.map((p,i)=><div className="part-setting" key={i}>
          <span>焊点 {i+1}</span><span>距左 {mm(p.x)} · 距前 {mm(p.y)} mm</span></div>)}
        <div className="roof-actions"><Button variant="secondary" disabled={mode==="marks"} onClick={()=>toggle(!open)}>
          <DoorOpen/>{open?"关门":"开门"}</Button></div>
        {scene.issues.map(q=><p className="mr-callout" key={q}>{q}</p>)}
      </div>
    </div>
    <small className="part-note">按门控与照明预设试装，关闭后复位。仅供核对，不绑定物料、不加工。</small>
  </>;
}

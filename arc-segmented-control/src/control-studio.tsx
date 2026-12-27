import {bridge} from "./door-motion";
import {previewLimit} from "./hinge-layout";
import {swing} from "./lock-motion";
import {avoidLight,avoidDoors,bracketName} from "./ae-smart";
import {useEffect,useMemo,useRef,useState} from "react";
import {AlertTriangle,ArrowUpFromLine,Check,ChevronLeft,ChevronRight,DoorOpen,Lightbulb,MapPin,Play,Plus,Square,ToggleRight,Undo2} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {CabinetBar,Switch,Value} from "./fitting-controls";
import {FittingStage} from "./fitting-stage";
import {planAssembly} from "./assembly-layout";
import {useAssemblyMeshes} from "./fitting-data";
import {defaultFixing,type Fixing} from "./fixing-layout";
import type {OpenBom} from "./panel-studio";
import type {Draft,Sheet} from "./bom-data";
import type {Spec,Mount} from "./fitting-layout";
import type {PriceRecord} from "./price-library-api";
import type {LinkSettings} from "./ae-linkage";
import type {CabinetHole} from "./engineering-api";
import type {Angles} from "./hinge-layout";
import type {CameraMode} from "./control-rig";
import {defaultSettings,presetStay,stayEnds,setStayEnd,presetLift,liftAvailable,stay,plan,enabled,moved,lit,contact,rule,label,mechanism,liftStroke,reach,
  combinations as ruleSet,type Spot,type Item,type Settings,type Leaf,type Light} from "./control-layout";
import "./control.css";

type Props={device?:string;spec:Spec;source:Sheet;records:PriceRecord[];assembly?:Mount[];sheet?:Sheet;resize:(s:Spec)=>void;
  close:()=>void;requestError:string;apply?:(settings:LinkSettings,controls?:boolean)=>Promise<void>;
  toBom?:OpenBom;technical?:(f:Fixing)=>void;manual?:CabinetHole[]};
const info={stop:["门限位器",DoorOpen],lift:["门提升器",ArrowUpFromLine],sensor:["行程开关",ToggleRight],light:["照明灯",Lightbulb]} as const;
const devices=Object.keys(info) as Item[];
const options:[CameraMode,string][]=[["whole","整柜"],["detail","看局部"],["marks","固定点"]];
const empty:CabinetHole[]=[];
const closed={left:0,right:0};
const fmt=(x:number)=>Math.round(x*10)/10;
const asDevice=(id:string):Spot|undefined=>{
  const [kind,item,index,end]=id.split("/");
  return kind==="control"&&devices.includes(item as Item)?{item:item as Item,index:+index,end:end==="bottom"?"bottom":undefined}:undefined;
};
export function ControlEditor({device,spec:input,source,records,assembly,sheet,resize,close,requestError,apply,toBom,technical,manual=empty}:Props){
  const core=source.structurePlan!,link=source.linkage!,dual=input.model==="AE-202";
  const spec=useMemo(()=>({...input,structure:core,gauge:core.gauge.door,hingeAxis:source.hingePlan?.axis}),[input,core,source.hingePlan?.axis]);
  const trialMax=previewLimit(spec,swing);
  const lift=source.liftRule;
  const recommended=!!lift&&liftAvailable(spec,lift),canLift=recommended||!!lift?.specialOrder;
  const liftReason=!lift?"未匹配门提升器规则":recommended?"TS015 · 每扇 1 件":canLift?"特殊订单可选":"柜宽 ≥ "+lift.minWidth+" 或柜高 ≥ "+lift.minHeight+" mm";
  const original=core.config.controls??defaultSettings(spec);
  const [cfg,set]=useState<Settings>(original),state=useRef(cfg);
  const history=useRef<Settings[]>([]),opener=useRef(document.activeElement);
  const [active,select]=useState<Spot|undefined>(()=>asDevice(device??""));
  const [mode,view]=useState<CameraMode>(active?"detail":"whole");
  const [refs,loaded]=useState<import("./control-rig").Library>({});
  const [draft,transfer]=useState<Draft>();
  const [busy,wait]=useState(false),[error,fail]=useState("");
  const [actual,observe]=useState<Angles>(closed);
  const [target,pose]=useState<Angles>(closed);
  const [demo,play]=useState<"idle"|"start"|"open"|"inside"|"return"|"close">("idle");
  const [manualLight,force]=useState<boolean>();
  const mounts=useMemo(()=>assembly??planAssembly(source,records).mounts,[assembly,source,records]);
  const {assets,errors,reload}=useAssemblyMeshes(mounts);
  const [innerAngle,turn]=useState(0);
  const [proposal,compare]=useState<NonNullable<ReturnType<typeof avoidDoors>>>();
  const [before,prior]=useState(false);
  const preview=!!proposal&&!before;
  const scene0=useMemo(()=>plan(spec,cfg,source,manual,mounts),[spec,cfg,source,manual,mounts]);
  const scene=preview?proposal.plan:scene0;
  const inner=source.fixingPlan?.innerDoor,sequence=scene.sequence;
  const paired=!!inner?.complete&&inner.fits&&!dual;
  const {leaves,light}=scene.config,index=active?.index??0,leaf=leaves[index],hand=scene.leaves[index].hand;
  const pilots=scene.pilots??[];
  const canCycle=paired&&!scene.issues.length&&sequence?.minimum!=null&&sequence.minimum<=trialMax;
  const controlHit=paired&&(leaf.stop||leaf.sensor)&&scene0.issues.some(s=>/限位|内门|开关|传动片|侧装/.test(s));
  const itemPinned=(leaf.pinSwitch&&leaf.sensor)||(leaf.pinStop&&leaf.stop);
  const canTurn=canCycle&&mode==="whole"&&actual[hand]>=(sequence?.minimum??180)&&actual[hand]===Math.min(target[hand],trialMax,leaf.stop?Math.min(scene.leaves[0].limit,leaf.angle):swing);
  const degree=actual[hand],status=contact(spec,leaf,degree);
  const dirty=JSON.stringify(cfg)!==JSON.stringify(original);
  const editable=!sheet||!!technical||!!apply;
  const ready=sheet||source.spec.width===spec.width&&source.spec.height===spec.height&&source.spec.depth===spec.depth&&
    (dual||source.spec.hinge===spec.hinge);
  const issue=error||requestError||scene.issues[0];
  const on=light.enabled&&(manualLight??lit(spec,scene.config,actual));
  const max=(i:number)=>leaves[i].stop?Math.min(trialMax,leaves[i].angle,scene.leaves[i].limit):trialMax;
  const opened=(angle=trialMax)=>Object.fromEntries(scene.leaves.map((side,i)=>[side.hand,Math.min(angle,max(i))]));
  const goals:Angles={...closed};
  scene.leaves.forEach(({hand:h},i)=>goals[h]=Math.min(max(i),target[h]));
  const anyOpen=goals.left>0||goals.right>0;
  const openBoth=(angle?:number)=>pose({...closed,...opened(angle)});
  const idle=()=>{play("idle");force(undefined);};
  const done=actual.left===goals.left&&actual.right===goals.right;
  useEffect(()=>{
    if(demo==="idle"||!done)return;
    if(demo==="inside"||demo==="return"){
      const start=performance.now(),reverse=demo==="return";
      const quick=matchMedia("(prefers-reduced-motion: reduce)").matches;
      let frame=0;
      const tick=(now:number)=>{
        const t=quick?1:Math.min(1,(now-start)/950);
        const a=Math.round(90*t*t*(3-2*t));
        turn(reverse?90-a:a);
        if(t<1)frame=requestAnimationFrame(tick);
        else timer=window.setTimeout(()=>play(reverse?"close":"return"),reverse?330:1150);
      };
      let timer=0;frame=requestAnimationFrame(tick);
      return ()=>{cancelAnimationFrame(frame);window.clearTimeout(timer);};
    }
    const timer=window.setTimeout(()=>{
      if(demo==="start"){play("open");openBoth();}
      else if(demo==="open"&&canCycle&&mode==="whole"){play("inside");}
      else if(demo==="open"||demo==="close"&&anyOpen){play("close");pose(closed);}
      else play("idle");
    },demo==="open"?canCycle?560:1300:460);
    return ()=>window.clearTimeout(timer);
  },[demo,done,canCycle,mode,anyOpen]);
  useEffect(()=>{if(!canTurn)turn(0);},[canTurn]);
  useEffect(()=>{compare(undefined);prior(false);turn(0);play("idle");},[source,spec.width,spec.depth,spec.height,spec.hinge]);
  useEffect(()=>{if(requestError)play("idle");},[requestError]);
  const choose=(spot?:Spot,next:CameraMode=spot?"detail":"whole")=>{
    idle();turn(0);select(spot);view(next);
  };
  function go(next:CameraMode){
    if(next!=="detail"){choose(undefined,next);return;}
    const item=devices.find(k=>k==="light"?light.enabled:leaves.some(l=>l[k]))??"stop";
    choose(active??{item,index:item==="light"?0:Math.max(0,leaves.findIndex(q=>q[item]))});
  }
  const change=(next:Settings,first=true)=>{
    if(!editable||busy)return;
    turn(0);compare(undefined);prior(false);
    const {approved:_,...value}=next;
    if(first){history.current.push(state.current);if(history.current.length>64)history.current.shift();}
    if(paired&&value.leaves[0].pinSwitch&&value.leaves[0].fit&&value.leaves[0].fit!=="jp"){
      const entry=value.leaves[0],last=state.current.leaves[0];
      if(!entry.fixedStroke||!last.pinSwitch||last.offsetY!==entry.offsetY||last.fit!==entry.fit){
        const fixedStroke=bridge(inner,{...entry,pinSwitch:false},spec.gauge).stroke;
        value.leaves=[{...entry,fixedStroke}];
      }
    }
    idle();state.current=value;set(value);fail("");
  };
  const patch=(i:number,v:Partial<Leaf>)=>{
    const lock=Object.keys(v).some(k=>["sense","offsetY"].includes(k))?{pinSwitch:true}:
      Object.keys(v).some(k=>["seat","back","down","guideDrop","pivot"].includes(k))?{pinStop:true}:{};
    change({...cfg,leaves:leaves.map((l,k)=>i===k?{...l,...(!dual?lock:{}),...v}:l)});
  };
  const patchLight=(v:Partial<Light>)=>change({...cfg,light:{...cfg.light,...v}});
  const setup=()=>{
    const next=defaultSettings(spec,true);
    if(source.stayRule)next.leaves=next.leaves.map(l=>presetStay(l,true,source.stayRule));
    next.leaves=next.leaves.map(l=>presetLift(l,recommended,lift));
    change(next);choose();pose({left:trialMax,right:trialMax});
  };
  const pan=(spot:Spot,dx:number,dy:number,first:boolean)=>{
    if(spot.item==="lift"&&leaves[spot.index]?.liftR1)return;
    if(spot.item==="light"&&scene.support?.reuse||spot.item!=="light"&&!leaves[spot.index]?.[spot.item])return;
    if(mode==="detail")select(spot);
    change(moved(state.current,spec,spot,dx,dy),first);
  };
  const show=(id:string)=>{
    const target=asDevice(id);
    if(target&&!proposal)choose(target);
  };
  function leave(){
    if(!busy&&(!sheet||!dirty||window.confirm("放弃这次门控与照明调整？")))close();
  }
  async function save(){
    if(!dirty||!ready||busy||requestError||scene.issues.length)return;
    const structure={...core.config};
    if(enabled(cfg))structure.controls=cfg;else delete structure.controls;
    const fixing={...(source.fixingPlan?.settings??link.settings.fixing??defaultFixing),structure};
    const settings={...link.settings,fixing};
    idle();
    if(toBom&&!sheet){
      const s=source.spec;
      transfer({document:crypto.randomUUID(),revision:0,title:"",spec:s,units:1,steps:[{
        type:"linkage",id:s.model,settings,spec:s,units:1,reason:"从门控与照明带入",performed:new Date().toISOString()}]});
      return;
    }
    wait(true);
    try{if(technical)technical(fixing);else if(apply)await apply(settings,true);close();}
    catch(e){fail(e instanceof Error?e.message:"请核对安装尺寸");}
    finally{wait(false);}
  }
  if(draft&&toBom)return toBom(draft,()=>transfer(undefined));
  const field=(name:string,key:keyof typeof rule.limits,units="mm")=>{
    const target=key==="length"||key==="at"||key==="offset"||key==="drop"||key==="clip"?light:leaf;
    const value=({...rule.fittings.light,...rule.fittings.leaf,...target} as Record<string,unknown>)[key] as number;
    return <label>{name}<span><Value label={name} value={value} min={rule.limits[key][0]} max={rule.limits[key][1]}
      change={n=>target===light?patchLight({[key]:n}):patch(index,{[key]:n})}/>{units}</span></label>;
  };
  const item=active?.item,applied=item&&(item==="light"?light.enabled:leaf[item]);
  const title=item?info[item][0]:"门控与照明";
  const toggle=(item:Item,i:number,v:boolean,both=false)=>item==="light"?patchLight({enabled:v}):
    item==="lift"?change({...cfg,leaves:leaves.map((q,j)=>both||j===i||v&&q.lift&&!q.liftR1?presetLift(q,v,lift):q)}):
    item==="stop"&&source.stayRule?change({...cfg,leaves:leaves.map((q,j)=>
      i===j||v&&!leaves.some(l=>l.stopR1)&&!leaves.some(l=>l.stopTop!==undefined)?presetStay(q,v,source.stayRule):q)}):patch(i,{[item]:v});
  const reason=scene.issues[0];
  const linkLight=leaves.some(v=>v.sensor);
  const trialBack=rule.limits.back[0];
  const suggest=item==="stop"&&!leaf.stopR1&&leaf.stop&&leaf.angle>scene.leaves[index].limit&&leaf.back!==trialBack&&
    reach(spec,{...leaf,back:trialBack})>=leaf.angle;
  const hint=(k:Item)=>{
    if(k==="light")return light.enabled?(light.original?"原长 987 mm":"短灯 "+light.length+" mm"):"短灯 / 原长灯";
    const names=leaves.flatMap((l,i)=>l[k]?[label(spec,scene.leaves[i].hand)]:[]);
    if(!names.length)return k==="lift"?liftReason:k==="stop"?"2519.000":k==="sensor"?"含开关支架":"选配";
    if(k==="lift"&&leaves.some(l=>l.lift&&l.liftR1))return (names.length===2?"双门":names[0])+" · TS015";
    if(k==="stop")return (names.length===2?"双门":names[0])+" · "+[...new Set(leaves.filter(l=>l.stop).map(q=>q.angle+"°"))].join(" / ");
    const states=leaves.flatMap((l,i)=>{
      const side=scene.leaves[i].hand;
      if(!l[k])return [];
      const status=k==="sensor"?contact(spec,l,actual[side]).state:liftStroke(spec,l,actual[side])>0?"已搭接":"已脱开";
      return [{name:label(spec,side),status}];
    });
    if(states.length===2&&states[0].status===states[1].status)return "双门 · "+states[0].status;
    return states.reverse().map(q=>q.name+q.status).join(" · ");
  };

  const back=()=>choose();
  const showItem=(k:Item,add=false)=>{
    const i=k==="light"?0:Math.max(0,leaves.findIndex(l=>l[k]));
    if(add&&editable){toggle(k,i,true,k==="lift");if(k!=="light")pose(closed);}
    choose({item:k,index:i});
  };
  const tryMove=()=>{
    const hit=avoidDoors(spec,cfg,source,manual,mounts);
    if(!hit){
      fail(itemPinned?"已锁定位置，可在对应部件中切回自动定位":scene0.issues[0]||"当前尺寸无可用位置");
      return;
    }
    choose();turn(0);fail("");prior(false);compare(hit);openBoth();
  };
  function discard(){
    idle();turn(0);compare(undefined);prior(false);
  }
  const toggleLock=(key:"pinSwitch"|"pinStop")=>
    <Switch label="定位方式" items={[["auto","自动定位"],["pin","锁定位置"]]}
      active={leaf[key]?"pin":"auto"} pick={x=>patch(0,{[key]:x==="pin"})}/>;
  const lights=light.enabled&&<button type="button" className="device-lamp" aria-pressed={on}
    title="切换试灯或联动" onClick={()=>{play("idle");force(manualLight==null?!on:undefined);}}>
    <Lightbulb/>{on?"灯亮":"灯灭"} · {manualLight!=null?"回到自动":linkLight?"开关联动":"试灯"}</button>;
  return <Dialog open onOpenChange={v=>{if(!v)leave();}}>
    <DialogContent className="arc-workbench-theme fit-dialog" title="门控与照明" closeLabel="关闭门控与照明"
      onCloseAutoFocus={e=>{if(opener.current instanceof HTMLElement&&opener.current.isConnected){
        e.preventDefault();opener.current.focus({preventScroll:true});
      }}}>
      <div className="fit-layout inner-layout core-layout panels-layout controls-layout">
        <section className="fit-main" inert={busy}>
          <CabinetBar spec={spec} update={sheet?undefined:resize}/>
          <div className="fit-work">
            <FittingStage spec={spec} mounts={mounts} assets={assets} compact automatic linked open={anyOpen}
              setOpen={v=>{idle();if(v)openBoth();else pose(closed);}} angles={goals} select={()=>{}} onFace={show}
              linkage={link.settings} manualHoles={manual}
              controls={{loaded,plan:scene,previous:preview?scene0:undefined,
                swing:paired&&inner?{mode:"cabinet",angle:innerAngle,pivot:inner.pivot}:undefined,
                mode:mode==="detail"&&!applied||mode==="marks"&&!scene.marks.length&&!pilots.length?"whole":mode,
                active,drag:editable&&!proposal&&!(item==="stop"&&leaf.stopR1||item==="lift"&&leaf.liftR1)?pan:undefined,motion:observe,forceLight:manualLight}}/>
            {!proposal&&<Switch label="门控视图" items={options} active={mode} pick={go}/>}
            {lights}
          </div>
          <div className="inner-play device-play">
            <button type="button" disabled={!enabled(cfg)||!!(paired&&scene.issues.length)} onClick={()=>{
              if(demo==="idle"){force(undefined);turn(0);pose(closed);play("start");}else{idle();pose({left:actual.left,right:actual.right});}
            }}>{demo==="idle"?<><Play/>{canCycle&&mode==="whole"?"联动演示":"演示"}</>:<><Square/>暂停</>}</button>
            <button type="button" onClick={()=>{idle();if(innerAngle)turn(0);else if(anyOpen)pose(closed);else openBoth();}}>{innerAngle?"先关内门":anyOpen?"关闭柜门":"打开柜门"}</button>
            {[...scene.leaves].reverse().map(({hand:h},j)=>{
              const name=dual?label(spec,h):paired?"外门":"开门",i=leaves.length-1-j;
              return <label key={h}>{name}
                <input type="range" min={0} max={max(i)} step={.1} value={goals[h]} disabled={innerAngle>0} aria-label={name+"角度"}
                  onChange={e=>{idle();pose({...goals,[h]:Number(e.target.value)});}}/>
                <output>{fmt(actual[h])}°</output></label>;
            })}
            {paired&&mode==="whole"&&<label>内门
              <input type="range" aria-label="内门角度" value={innerAngle} min={0} max={90} step={.5}
                disabled={!canTurn} onChange={e=>{idle();turn(+e.target.value);}}/>
              <output>{fmt(innerAngle)}°</output></label>}
          </div>
        </section>
        <aside className="fit-side">
          <div className="fit-controls" inert={busy}>
            <div className="inner-head">
              {mode==="whole"&&!item?<strong>门控与照明</strong>:<button type="button" onClick={back}><ChevronLeft/>{mode==="marks"?"顶板固定点":title}</button>}
              {editable&&!proposal&&<button type="button" disabled={!history.current.length} onClick={()=>{
                const last=history.current.pop();
                if(last){idle();state.current=last;set(last);fail("");}
              }}><Undo2/>撤销</button>}
            </div>
            {paired&&mode==="whole"&&<div className="joint-state" data-conflict={!!scene.issues.length}>
              <strong>{canCycle?"外门 "+sequence!.minimum+"° 起 · 内门可开 90°":scene.issues.length?"开门路径受阻":"内门已安装"}</strong>
              {canCycle&&<button type="button" onClick={()=>{idle();turn(0);openBoth(sequence!.minimum!);}}>开到位</button>}
              {controlHit&&editable&&!proposal&&<button type="button" onClick={tryMove}>智能避让</button>}
              {proposal&&<><small>{proposal.label} · 试装待核</small>
                <Switch label="避让对比" items={[["old","原位置"],["new","避让后"]]}
                  active={before?"old":"new"} pick={v=>{idle();turn(0);prior(v==="old");}}/></>}
            </div>}
            {!item&&mode==="whole"&&<>
              {!sheet&& !enabled(cfg)&&<button type="button" aria-label="试装门控与照明示例" className="device-sample" onClick={setup}>
                <Play/>一键试装示例</button>}
              <div className="device-parts">
                {devices.map(k=>{
                  const [name,Icon]=info[k];
                  const used=k==="light"?light.enabled:leaves.some(l=>l[k]);
                  return <button type="button" key={k} disabled={!!proposal||k==="lift"&&!used&&!canLift} aria-label={(used?"调整":editable?"添加":"查看")+name}
                    data-used={used} onClick={()=>showItem(k,!used)}>
                    <Icon/><span>{name}<small>{hint(k)}</small></span>{used||!editable?<ChevronRight/>:<Plus/>}</button>;
                })}
              </div>
              <button type="button" className="device-marks" disabled={!!proposal} onClick={()=>go("marks")}>
                <MapPin/>{pilots.length?"门控固定点":"顶板固定点"}<span>{scene.marks.length+pilots.length} 点</span><ChevronRight/></button>
              {!proposal&&<small className="panels-note">{enabled(cfg)?"点选部件看局部，拖动定位":"点 + 单独添加部件"}</small>}
            </>}
            {item&&active&&<>
              {dual&&item!=="light"&&<Switch label="安装门扇" items={[["1","左门"],["0","右门"]]} active={String(index)}
                pick={i=>choose({item,index:Number(i)})}/>}
              <fieldset disabled={!editable} key={item+index}>
                <label className="panels-toggle"><input type="checkbox" checked={!!applied} disabled={item==="lift"&&!applied&&!canLift}
                  onChange={e=>toggle(item,index,e.target.checked)}/>安装{title}</label>
                {item==="lift"&&!applied&&!canLift&&<small className="panels-note">{liftReason}</small>}
                {applied&&<small className="panels-note">{item==="stop"?leaf.stopR1?"2519.000 · 固定孔位、锁止配合待核":refs.originalStop||refs.stop?"2519.000 图纸模型 · 上座试装":"限位器示意":
                  item==="sensor"?[refs.sensor?"开关原模型":"开关示意",leaf.fit&&leaf.fit!=="jp"?bracketName(leaf):refs.bracket?"JP 图纸支架":"支架示意"].join(" · "):
                  item==="lift"?leaf.liftR1&&lift?"TS015 · "+lift.review.join("、")+"待核":"提升座与滚轮试装 · 不开孔":light.original&&refs.lamp?"原长灯模型 · 灯夹试装":"灯具示意 · 灯夹试装"}</small>}
                {applied&&item==="stop"&&leaf.stopR1&&<>
                  {source.stayRule&&source.stayRule.revision>=2&&(["top","bottom"] as const).map(end=>
                    <label key={end} className="panels-toggle"><input type="checkbox" checked={stayEnds(leaf).includes(end)}
                      onChange={e=>{
                        const next=setStayEnd(leaf,end,e.target.checked,source.stayRule);
                        change({...cfg,leaves:leaves.map((q,j)=>j===index?next:q)});
                        select({item:"stop",index,end:e.target.checked?end:stayEnds(next)[0]});
                      }}/>{end==="top"?"上框":"下框"}</label>)}
                  <label>距铰链侧<span>{stay.side} mm</span></label>
                  <label>开门限位<span>{leaf.angle}°</span></label>
                  <label>滑销距门销<span>{mechanism(spec,leaf,actual[hand]).span.toFixed(2)} mm</span></label>
                </>}
                {applied&&item==="stop"&&!leaf.stopR1&&<>
                  <Switch label="限位角" items={[["90","90°"],["110","110°"],["120","120°"]]}
                    active={String(leaf.angle)} pick={a=>patch(index,{angle:+a})}/>
                  {!dual&&<>
                    {paired&&toggleLock("pinStop")}
                    <Switch label="限位导向" items={[["standard","原滑块"],["low","低矮导向座"]]}
                      active={leaf.low?"low":"standard"} pick={v=>patch(0,{low:v==="low"})}/>
                    {leaf.low&&<small>保留 2519.000 长槽臂 · 导向座待核</small>}
                  </>}
                  {field("目标开角","angle","°")}
                  <div className="device-state">槽内行程 {fmt(mechanism(spec,leaf,degree).span-24)} / 96 mm
                    <small>按当前支座位置最多开到 {scene.leaves[index].limit}°</small></div>
                  {suggest&&editable&&<button className="device-try" type="button" onClick={()=>patch(index,{back:trialBack})}>试用支座进深 {trialBack} mm</button>}
                  {field("门销距轴","pivot")}{field("支座距轴","seat")}{field("支座进深","back")}{field("距柜顶",leaf.low?"guideDrop":"down")}
                  {field("上支座宽","saddle")}
                </>}
                {applied&&item==="lift"&&leaf.liftR1&&lift&&<>
                  <label>中心距自由边<span>{leaf.liftX} mm</span></label>
                  <label>孔排距门底<span>{leaf.rise} mm</span></label>
                  <label>距门内面<span>{lift.standOff} mm · 试装</span></label>
                  <label>安装孔<span>{lift.slot?lift.bore+" × "+lift.slot+" 长圆孔":"2 × Ø"+lift.bore} · 孔距 {lift.pitch} mm</span></label>
                  <label>孔排至轮底<span>{lift.drop} mm</span></label>
                </>}
                {applied&&item==="lift"&&!leaf.liftR1&&<>
                  {!dual&&<Switch label="提升座" items={[["standard","原斜座"],["compact","低矮座 · 试装"]]}
                    active={leaf.compact?"compact":"standard"} pick={v=>patch(index,{compact:v==="compact"})}/>}
                  {leaf.compact&&<small>下置滚轮轴高 {rule.compactLift.axis} mm · 待核价 · 不开孔</small>}
                  <div className="device-state">抬升 {fmt(liftStroke(spec,leaf,degree))} mm
                    <small>滚轮搭接示意 · 待核实物</small></div>
                  {field("距锁边","liftX")}{field("距柜底","rise")}{field("配合间隙","gap")}{field("滚轮半径","roller")}
                </>}
                {applied&&item==="sensor"&&<>
                  <div className="device-state">{status.state} · 压入 {fmt(status.depth)} mm
                    <small>{bracketName(leaf)} · 试装待核</small></div>
                  {!dual&&<>
                    {toggleLock("pinSwitch")}
                    <Switch label="开关支架" items={[["jp","原支架"],["bridge","紧凑"],["side","侧装"]]}
                      active={leaf.fit??"jp"} pick={fit=>patch(index,{fit})}/>
                    {leaf.fit&&leaf.fit!=="jp"&&field("后移余量","offsetY")}
                  </>}
                  {field("距铰链侧","sense")}{field("关门压入","press")}{field("触发行程","trip")}{field("允许行程","travel")}{field("触片厚度","pad")}
                </>}
                {applied&&item==="light"&&<>
                  <Switch label="灯具规格" items={[["short","可调短灯"],["long","原长 987"]]} active={light.original?"long":"short"}
                    pick={v=>patchLight({original:v==="long"})}/>
                  {!light.original&&field("灯长","length")}
                  <Switch label="灯具固定" items={[["weld","灯支架"],["strip","安装条"],["rail","扩展轨"]]}
                    active={light.mount} pick={mount=>patchLight({mount})}/>
                  {light.mount!=="rail"&&field("灯夹间距","clip","mm · 0 自动")}
                  {field("灯夹下伸","drop")}
                  {source.lampStrip&&cfg.light.mount==="rail"&&<small className="panels-note">避让 MS813 锁舌，照明灯改用安装条</small>}
                  {!scene.support?.reuse&&field("左右偏移","offset")}
                  {light.enabled&&spec.depth===ruleSet.lightWithSwitch.depth&&leaves.some(l=>l.sensor)?
                    <small className="panels-note">随行程开关联动，灯位距前 {light.at}%</small>:
                    scene.support?.reuse&&light.mount!=="rail"?<small className="panels-note">跟随柜内安装的已有支承</small>:
                    field("距前占比","at",light.mount==="rail"?"% · 就近孔位":"%")}
                  {light.mount==="rail"&&scene.support?.rails?.length&&!scene.support.reuse?
                    <small className="panels-note">试用 L{scene.support.rails[0].length} 双轨 · 灯夹待核</small>:null}
                  <div className="device-state">{linkLight?"任一开关释放即亮灯":"常亮 · 添加行程开关可联动"}
                    <small>{light.original?"原长仅核对空间":"短灯为可调示意"} · 单列待核价</small></div>
                </>}
                {dual&&item!=="light"&&item!=="lift"&&!(item==="stop"&&source.stayRule)&&editable&&<button type="button" className="core-go" onClick={()=>{
                  const keys=item==="stop"?["stop","stopR1","low","pinStop","pivot","back","down","seat","angle"] as const:
                    ["sensor","sense","press","trip","travel"] as const;
                  patch(1-index,Object.fromEntries(keys.map(k=>[k,leaf[k]])));
                }}>同步到{index===1?"右门":"左门"}</button>}
              </fieldset>
              <button type="button" className="core-go" onClick={back}>返回整柜</button>
            </>}
            {mode==="marks"&&<>
              {pilots.length>0&&<div className="device-points"><small>试装定位 · 不加工 · X / Y / Z</small>
                {pilots.map((p,i)=><button key={i} type="button" onClick={()=>choose({item:p.owner==="低矮导向座"?"stop":"sensor",index:0})}>
                  {p.owner}<span>{[p.x,p.y,p.z].map(fmt).join(" / ")}</span></button>)}</div>}
              {scene.marks.length>0?<fieldset disabled={!editable}>
                <label className="panels-toggle"><input type="checkbox" checked={cfg.mark} onChange={e=>change({...cfg,mark:e.target.checked})}/>
                  M6×16 种焊</label>
                <small>{cfg.mark?"技术核对后出中心标记 · 不开孔":"仅定位 · 不出标记"}</small>
                <div className="device-points"><small>距左 × 距前 · mm</small>
                  {scene.marks.map((p,n)=><button type="button" key={n} onClick={()=>choose({item:p.owner==="灯支架"?"light":"sensor",index:p.owner.startsWith("左门")?1:0})}>
                    <i data-lamp={p.owner==="灯支架"}/>{p.owner}<span>{fmt(p.x)} × {fmt(p.y)}</span></button>)}
                </div>
              </fieldset>:pilots.length?null:<p>安装行程开关或灯支架后显示固定点</p>}
              <button type="button" className="core-go" onClick={back}>返回整柜</button>
            </>}
          </div>
          <div className="fit-actions">
            {issue?<span role="alert" className="fit-warning"><AlertTriangle/>{issue}</span>:
              Object.keys(errors).length?<span className="fit-warning">部分模型未载入<button onClick={reload} type="button">重试</button></span>:
              <span role="status" className="fit-ok">{!ready?"正在匹配规格…":!sheet?"仅试装 · 不改已有清单":!editable?"查看已存版本":
                scene.pending&&(dirty||core.controls?.pending)?"种焊标记须在技术岗核对":core.controls?.check&&!dirty?"本版种焊标记已核对":"选配件单列待核价"}</span>}
            {!proposal&&controlHit&&editable&&mode!=="whole"&&<button type="button" className="core-go" onClick={tryMove}>智能避让</button>}
            {!proposal&&!controlHit&&editable&&light.enabled&&scene.issues.length>0&&<button type="button" className="core-go" disabled={busy} onClick={()=>{
              const hit=avoidLight(spec,cfg,source,manual,mounts);
              if(hit)change(hit.next);else fail("未找到合适位置，请检查灯具支承和门控位置");
            }}>{light.original&&spec.width-2*(spec.frameGauge??1.5)<987?"试用短灯":light.mount==="rail"&&spec.depth<237?"试用灯支架":"自动避让"}</button>}
            {proposal?<div><button type="button" onClick={discard}>取消预览</button>
              <button type="button" className="fit-primary" disabled={before} onClick={()=>{change(proposal.next);choose();}}>应用避让</button>
            </div>:<div><button type="button" disabled={busy} onClick={leave}>返回</button>
              {(sheet||toBom)&&editable&&<button type="button" className="fit-primary" disabled={busy||!dirty||!ready||!!reason||!!requestError} onClick={save}>
                <Check/>{busy?"正在应用…":!sheet?"带到非标 BOM":technical?"应用到工程":"应用到清单"}</button>}</div>}
          </div>
        </aside>
      </div>
    </DialogContent>
  </Dialog>;
}

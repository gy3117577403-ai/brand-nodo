import { useState } from "react";
import { DoorClosed, DoorOpen, LockKeyhole, LockKeyholeOpen, RotateCcw, SlidersHorizontal, TriangleAlert, X } from "lucide-react";
import { defaultMotion, type TrialMotion } from "./lock-motion";
import type { Reading } from "./lock-playback";
import "./lock-motion.css";

export type LockView="whole"|"front"|"inside"|"section"|"holes";
type Controls={
  kind:"MS813"|"MS821"; pairedFrame?:boolean; rods:number; view:LockView; choose:(v:LockView)=>void;
  reading:Reading; trial:TrialMotion; change:(cfg:TrialMotion)=>void;
  open:boolean; released:boolean; action:(open:boolean,free:boolean)=>void;
};

export function LockTools({kind,pairedFrame,rods,view,choose,reading,trial,change,open,released,action}:Controls) {
  const [tune,setTune]=useState(false);
  const large=kind==="MS821", unlocked=open||released;
  const slider=(key:"turn"|"stroke",label:string,max:number)=>
    <label><span>{label}</span>
      <input type="range" aria-label={label} min={key==="turn"?0:1} max={max} value={trial[key]}
        onChange={e=>change({...trial,[key]:Number(e.target.value)})}/>
      <output>{trial[key]}{key==="stroke"?" mm":"°"}</output>
    </label>;
  return <>
    <div className="lock-views drive-views" role="group" aria-label="门锁视图">
      {([["whole","整柜"],["front","门外"],["inside","门内"],["section","侧面剖视"],["holes","看孔"]] as const).map(([side,name])=>
        <button type="button" key={side} aria-pressed={view===side} onClick={()=>{setTune(false);choose(side);}}>{name}</button>)}
    </div>
    <div className="lock-dock" onKeyDown={e=>{if(e.key==="Escape"&&tune){e.preventDefault();e.stopPropagation();setTune(false);}}}>
      {tune&&<div className="lock-adjust" role="group" aria-label="试装参数">
        <div><b>{kind} · 试装参数</b>
          <button type="button" onClick={()=>change(defaultMotion)} title="恢复试装值" aria-label="恢复试装值"><RotateCcw/></button>
          <button type="button" onClick={()=>setTune(false)} aria-label="收起试装参数"><X/></button>
        </div>
        {large?<><div><span>锁芯转角</span><output>90°</output></div>
          {rods>0?slider("stroke","单杆行程",24):<p>当前无锁杆</p>}</>:
          <>{slider("turn","锁舌转角",110)}
            <div><span>收舌方向</span>{pairedFrame?<output>铰链侧</output>:["向上","向下"].map((d,i)=><button key={d} type="button"
              aria-pressed={trial.down===!!i} onClick={()=>change({...trial,down:!!i})}>{d}</button>)}</div></>}
        <small>{large?"锁芯仅显示起止位 · 行程为试装值":"转角为试装值 · 不写入工程或图纸"}</small>
      </div>}
      <div className="lock-play" role="group" aria-label="锁具联动">
        <span role="status" className="lock-phase">{reading.phase}</span>
        <button type="button" aria-pressed={!unlocked} title="先合门再锁闭" onClick={()=>{setTune(false);action(false,false);}}><LockKeyhole/>锁闭</button>
        <button type="button" aria-pressed={unlocked} title="单独试转锁具" onClick={()=>{setTune(false);action(open,true);}}><LockKeyholeOpen/>解锁</button>
        <button type="button" className="lock-swing" title={open?"合门后自动锁闭":"解锁后自动开门"} onClick={()=>{setTune(false);action(!open,false);}}>
          {open?<DoorClosed/>:<DoorOpen/>}{open?"关门":"开门"}</button>
        <button type="button" aria-expanded={tune} title="试装参数" aria-label="试装参数" onClick={()=>setTune(!tune)}><SlidersHorizontal/></button>
      </div>
    </div>
  </>;
}

export function Risk({reading}:{reading:Reading}) {
  if(!reading.warning)return null;
  return <div role="alert" className="lock-risk">
    <TriangleAlert/><span>{reading.warning}{reading.tip&&<small>{reading.tip}</small>}</span>
  </div>;
}

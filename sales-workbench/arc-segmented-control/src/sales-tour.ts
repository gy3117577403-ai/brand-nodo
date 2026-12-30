import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { initialView, type Options, type createStage } from "./sales-model-stage";

export type Viewer=ReturnType<typeof createStage>;
const seconds=[4,3,4,5,6,4];
export const captions=["整柜外观","外形尺寸","开启柜门","内部结构","装配分层","整柜复原"];
type Step={ index:number; playing:boolean };
type Update=Dispatch<SetStateAction<Options>>;

// A single timeline drives the existing stage. Keep time out of the quote tree:
// rotating, pausing and continuing must not submit a new assembly request.
export function useTour(set:Update, viewer:Viewer|undefined, active:boolean) {
  const [step,show]=useState<Step>();
  const timer=useRef(0), until=useRef(0), left=useRef(0);
  const running=useRef(false), touched=useRef(false);
  const cancel=useCallback(()=>{
    window.clearTimeout(timer.current);
    running.current=false;
    left.current=0;
    touched.current=false;
    show(undefined);
  },[]);
  const pause=useCallback((manual=false)=>{
    if(running.current) {
      left.current=Math.max(1,until.current-performance.now());
      running.current=false;
      window.clearTimeout(timer.current);
      show(old=>old?{...old,playing:false}:old);
    }
    if (manual) touched.current=true;
    set(old=>({...old,still:!manual,spin:false}));
  },[set]);
  function play(index:number,resume=false) {
    if (!viewer || !active) return;
    window.clearTimeout(timer.current);
    if(index>=seconds.length) {cancel();return;}
    const mount=viewer.details.find(d=>d.layer==="inner") ?? viewer.details.find(d=>d.layer==="mount");
    const cue:Partial<Options>=[
      {spin:true}, {dimensions:true},
      {open:true,direction:"front",dimensions:true},
      {open:true,direction:"front",detail:mount?.name,dimensions:true,clear:!mount},
      {spread:1,guides:true,names:true}, {},
    ][index] as Partial<Options>;
    const continuing=resume && !touched.current;
    const duration=continuing?left.current:seconds[index]*1000;
    const spin=!!cue.spin && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    touched.current=false;
    set(old=>continuing ? {...old,still:false,spin} :
      {...initialView,...cue,spin,frame:old.frame+1});
    show({index,playing:true});
    running.current=true;
    until.current=performance.now()+duration;
    timer.current=window.setTimeout(()=>play(index+1),duration);
  }
  useEffect(()=>{
    cancel();
    set(old=>old.still || old.spin?{...old,still:false,spin:false}:old);
    return ()=>{window.clearTimeout(timer.current);running.current=false;};
  },[viewer,active,cancel,set]);
  useEffect(()=>{
    const hide=()=>{if(document.hidden && running.current) pause();};
    document.addEventListener("visibilitychange",hide);
    return ()=>document.removeEventListener("visibilitychange",hide);
  },[pause]);
  return {step,play,pause,cancel,caption:step?captions[step.index]:"",total:seconds.length};
}

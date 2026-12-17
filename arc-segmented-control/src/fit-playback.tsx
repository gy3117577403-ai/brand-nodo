import {useEffect,useState} from "react";
import {Pause,Play,LocateFixed,ChevronLeft,ChevronRight} from "lucide-react";
import {advance,closed,type Pose} from "./lock-motion";
import type {Contact} from "./lock-clearance";

// Interpolate on the same sequenced path as the lock player. Keeping the
// explicit contact as a node makes "回到干涉处" lossless, including unlock.
export function replayPath(hit:Contact,end:Pose){
  const nodes=[closed,...advance(closed,end,Infinity)];
  const weights=nodes.map((p,i)=>{
    const a=nodes[i-1];
    return i?Math.max(Math.abs(p.left-a.left),Math.abs(p.right-a.right),Math.abs(p.release-a.release)*65):0;
  });
  const outer=weights.reduce((a,b)=>a+b,0),total=outer+(hit.inner!=null?90:0);
  let at=hit.inner==null?0:outer+hit.inner,sum=0;
  if(hit.inner==null)for(let i=1;i<nodes.length;i++){
    const a=nodes[i-1],b=nodes[i],axis=Math.abs(b.release-a.release)>0?"release":Math.abs(b.left-a.left)>Math.abs(b.right-a.right)?"left":"right";
    const f=(hit.pose[axis]-a[axis])/(b[axis]-a[axis]);
    if(f>=0&&f<=1&&["left","right","release"].every(k=>{
      const key=k as keyof Pose;
      return Math.abs(hit.pose[key]-a[key]-(b[key]-a[key])*f)<.01;
    })){at=sum+f*weights[i];break;}
    sum+=weights[i];
  }
  function sample(n:number):Contact{
    if(Math.abs(n-at)<.0001)return hit;
    let r=n;
    for(let i=1;i<nodes.length;i++){
      if(r<=weights[i]){
        const a=nodes[i-1],b=nodes[i],f=r/weights[i];
        const blend=(axis:keyof Pose)=>a[axis]+(b[axis]-a[axis])*f;
        return {...hit,pose:{left:blend("left"),right:blend("right"),release:blend("release")},inner:hit.inner==null?undefined:0};
      }
      r-=weights[i];
    }
    return {...hit,pose:end,inner:hit.inner==null?undefined:Math.min(90,r)};
  }
  return {sample,total,at};
}

export function useReplay(key:string|undefined,contact:Contact|undefined,end:Pose,paused:boolean){
  const [pos,seek]=useState<number>(),[speed,run]=useState(0);
  const path=contact&&replayPath(contact,end),total=path?.total??0,at=path?.at??0;
  const value=pos==null?at:Math.min(total,pos);
  function reset(){run(0);seek(undefined);}
  useEffect(reset,[key,paused]);
  useEffect(()=>{
    if(!speed||paused)return;
    let last=performance.now(),frame=0,current=value;
    function tick(time:number){
      const target=speed>0?total:0;
      const next=current+Math.max(0,Math.min(80,time-last))*speed*.04;
      if((target-next)*speed<=0){seek(target);run(0);return;}
      last=time;
      current=next;seek(next);frame=requestAnimationFrame(tick);
    }
    frame=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(frame);
  },[key,speed,total,paused]);
  if(!path||!contact||paused||!total)return;
  const here=path.sample(value),p=here.pose,landed=Math.abs(value-at)<.01;
  const text=here.inner!=null&&(here.inner>0||landed||value>=total-90)?"内门 "+here.inner.toFixed(1)+"°":p.left||p.right?
    [p.left&&"左 "+p.left.toFixed(1)+"°",p.right&&"右 "+p.right.toFixed(1)+"°"].filter(Boolean).join(" · "):
    "解锁 "+Math.round(p.release*100)+"%";
  const step=(by:number)=>{run(0);seek(Math.min(total,Math.max(0,value+by)));};
  return {here,landed,reset,ui:<div className="fr-motion" role="group" aria-label="干涉回放">
    <div><span>{text}</span><button type="button" onClick={reset}><LocateFixed size={14}/>干涉位置</button></div>
    <input type="range" min={0} max={total} step="any" value={value} aria-valuetext={text} aria-label="开合行程"
      style={{"--fr-stop":at/total*100+"%"} as React.CSSProperties}
      onChange={e=>{run(0);seek(Number(e.target.value));}}/>
    <div><button type="button" onClick={()=>step(-total)}>关闭</button>
      <button type="button" aria-label="上一步" onClick={()=>step(-1)}><ChevronLeft size={16}/></button>
      <button type="button" onClick={()=>run(speed?0:value===total?-1:1)}>{speed?<Pause size={14}/>:<Play size={14}/>}{speed?"暂停":value===total?"慢关":"慢放"}</button>
      <button type="button" aria-label="下一步" onClick={()=>step(1)}><ChevronRight size={16}/></button>
      <button type="button" onClick={()=>step(total)}>全开</button>
    </div>
  </div>};
}

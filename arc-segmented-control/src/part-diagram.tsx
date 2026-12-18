import {useRef,useState} from "react";
import {ArrowLeft,RefreshCw,RotateCcw} from "lucide-react";
import Button from "./arc/button/button";
import Segments from "./arc/segmented-control/segmented-control";
import {FittingStage} from "./fitting-stage";
import {useTrialData} from "./mount-trial";
import {ZoomPane} from "./roof-viewers";
import type {ReviewProps} from "./roof-review";
import {mm,formatSize,type DatumPanel,type DatumPoint} from "./part-review-data";

type XY=[number,number];

// Dimension leaders sit outside the contours, even for double bores and close hole groups.
function leaders(points:XY[]){
  const placed:XY[]=[];
  const near=([x,y]:XY,[u,v]:XY)=>Math.hypot(x-u,y-v);
  for(const [x,y] of points){
    let target:XY=[x,y];
    search:for(const r of [44,64,86,110]){
      for(const a of [0,-1,1,2,-2,3,-3,4]){
        const q:XY=[x+(x>=310?1:-1)*r*Math.cos(a*Math.PI/4),y+r*Math.sin(a*Math.PI/4)];
        if(q[0]<18||q[0]>602||q[1]<21||q[1]>320||placed.some(p=>near(q,p)<38)||points.some(p=>near(q,p)<33))continue;
        target=q;break search;
      }
    }
    placed.push(target);
  }
  return placed;
}

function profile(p:DatumPoint,x:number,y:number,scale:number){
  const path=p.contour!,sign=p.mirror?-1:1;
  return path.map(([u,v],i)=>{
    const prev=path[i-1];
    const r=prev?.[2]?scale*Math.hypot(u-prev[0],v-prev[1])/2:0;
    return (r?"A "+r+" "+r+" 0 0 "+(p.mirror?1:0):i?"L":"M")+" "+(x+sign*u*scale)+" "+(y-v*scale);
  }).join(" ")+" Z";
}

function Drawing({face,index,pick,crop}:{face:DatumPanel;index:number;pick:(i:number)=>void;crop:boolean}){
  const {points,width,height}=face,point=points[index];
  const left=crop?point.u-108:Math.min(0,...points.map(p=>p.u));
  const right=crop?point.u+108:Math.max(width,...points.map(p=>p.u));
  const bottom=crop?point.v-86:Math.min(0,...points.map(p=>p.v));
  const top=crop?point.v+86:Math.max(height,...points.map(p=>p.v));
  const scale=Math.min(402/(right-left),252/(top-bottom));
  const x=(n:number)=>310+scale*(n-(left+right)/2),y=(n:number)=>184-scale*(n-(bottom+top)/2);
  const coords:XY[]=points.map(p=>[x(p.u),y(p.v)]);
  const tags=leaders(coords);
  const cx=x(point.u),cy=y(point.v);
  return <svg className="roof-plan part-plan" viewBox="0 0 620 400" role="group" aria-label={face.name+"定位图"}>
    <rect className="roof-plate" x={x(0)} y={y(height)} width={width*scale} height={height*scale} rx="1"/>
    {!crop&&<g className="roof-dim">
      <path d={`M${x(0)} ${y(height)-14}v-10m0 5H${x(width)}m0 -5v10`}/>
      <text x="310" y={y(height)-27}>{mm(width)}</text>
      <path d={`M${x(0)-64} ${y(0)}h-10m5 0V${y(height)}m-5 0h10`}/>
      <text transform={`translate(${x(0)-80} 184) rotate(-90)`}>{mm(height)}</text>
    </g>}
    {face.windows?.map(([u,v,w,h],i)=><rect key={i} x={x(u)} y={y(v+h)} width={w*scale} height={h*scale} fill="white" stroke="#a8b4c2"/>)}
    <path className="roof-dashed" d={`M${Math.max(5,x(0))} ${cy}H${Math.min(615,x(width))} M${cx} ${Math.max(0,y(height))}V${Math.min(395,y(0))}`}/>
    {points.map((p,i)=>{
      const [u,v]=coords[i],[a,b]=tags[i],color=p.conflict?"#be3036":i===index?"#6941c6":"#657895";
      const w=(p.width??0)*scale,h=(p.height??0)*scale;
      return <g key={i} className="roof-mark" role="button" aria-label={i+1+" 号 · "+p.label}
        tabIndex={0} aria-pressed={index===i} data-bad={p.conflict||undefined} onClick={()=>pick(i)}
        onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();pick(i);}}}>
        {p.pad&&<rect className="roof-dashed" x={x(p.pad[0]-p.pad[2]/2)} y={y(p.pad[1]+p.pad[3]/2)}
          width={p.pad[2]*scale} height={p.pad[3]*scale}/>}
        <path d={`M${u} ${v}L${a} ${b}`} stroke={color}/>
        <g fill={i===index?"#e0d6ff":"white"} stroke={color} strokeWidth="1.8">
          {p.contour?<path d={profile(p,u,v,scale)}/>:w&&h?<rect x={u-w/2} y={v-h/2} width={w} height={h}/>:
          p.diameter?<circle cx={u} cy={v} r={Math.max(2.25,p.diameter*scale/2)}/>:
          <path d={`M${u-6} ${v}h12m-6 -6v12`}/>}
        </g>
        <rect x={u-8} y={v-8} width="16" height="16" fill="transparent"/>
        <circle className="roof-halo" cx={a} cy={b} r="22"/>
        <circle cx={a} cy={b} r="15"/><text x={a} y={b+5}>{i+1}</text>
      </g>;
    })}
  </svg>;
}

type Props=Pick<ReviewProps,"s"|"items"|"dims"|"moves">&{instance:number;initialOriginal:boolean;adjust?:(index:number)=>void};
export function PartDiagram({s,items,dims,moves,instance,initialOriginal,adjust}:Props){
  const [original,compare]=useState(initialOriginal),[selected,pick]=useState<number>();
  const [group,switchTo]=useState(0),[camera,reset]=useState(0);
  const target=useRef<HTMLDivElement>(null);
  const changed=Object.keys(moves).length>0;
  const {trial,assets,busy,error,retry,failed}=useTrialData(s,items,dims,original||!changed?undefined:moves);
  const view=trial?.sheet.reviewView,face=view?.panels[group];
  const tabs=changed?<Segments label="位置对比" options={[{value:"base",label:"原位"},{value:"current",label:"校正后"}]}
    value={original?"base":"current"} onValueChange={v=>compare(v==="base")}/>:null;
  if(busy)return <div className="mr-message" role="status"><span className="mr-spin"/>正在核对位置…</div>;
  if(error||!trial||!view||!face?.points.length)return <>
    <div className="roof-bar">{tabs}</div>
    <div className="mr-message" role="alert">{error||"当前规格未生成定位点"}
      <Button variant="secondary" size="sm" onClick={retry}><RefreshCw/>重试</Button>
      {adjust&&<Button size="sm" onClick={()=>adjust(instance)}>返回调整</Button>}
    </div></>;
  const points=face.points;
  const index=Math.min(selected??Math.max(0,points.findIndex(q=>q.slot===instance)),points.length-1);
  const p=points[index],mount=trial.pieces[p.slot]??trial.pieces[0];
  const crop=view.kind==="lock"||view.kind==="seal";
  // The side panel datums are viewed from inside, looking toward the named wall.
  const mode=({front:"oblique",top:"roof",bottom:"under",left:"side",side:"left"} as Record<string,string>)[face.camera]??face.camera;
  const inside=["inner","rod","box","strip","lamp","bar","rail","plate","tube","seal","hinge"].includes(view.kind);
  const tight=["tube","hinge","lock","bar","seal"].includes(view.kind);
  const pins=tight?[p]:points;
  const secondary=face.horizontal==="距柜前"?"距柜后":face.horizontal==="距柜后"?"距柜前":"距右边";
  const far=face.vertical==="距底边"?"距顶边":face.vertical==="距柜前"?"距柜后":"距后沿";
  const distances=[p.u,face.width-p.u,p.v,face.height-p.v];
  const caption=p.source==="native"?" · 原孔":p.source==="manual"?" · 复用孔":"";
  return <>
    <div className="roof-bar part-bar">
      {view.panels.length>1?<Segments label="安装面" options={view.panels.map((m,i)=>({label:m.name.split(" · ")[0],value:String(i)}))}
        value={String(group)} onValueChange={v=>{switchTo(+v);pick(0);}}/>:!tabs&&<strong>{view.action}</strong>}
      {tabs}<small>仅核对 · 未执行加工</small>
    </div>
    <div className="roof-views">
      <div className="roof-drawing">
        <div className="roof-caption"><strong>{face.name}{crop?" · 局部":""}</strong><span>{formatSize([face.width,face.height])}</span></div>
        <ZoomPane key={group+"-"+original} label="点位图查看区"><Drawing face={face} index={index} pick={pick} crop={crop}/></ZoomPane>
      </div>
      <div className="roof-model">
        <div className="roof-caption"><strong>三维定位</strong>
          <Button size="sm" variant="ghost" onClick={()=>reset(n=>n+1)}><RotateCcw/>重置视角</Button>
        </div>
        <div className="mr-scene">
          <FittingStage key={camera+"-"+group} spec={trial.plan.spec} mounts={trial.plan.mounts} selected={mount} assets={assets} automatic compact hideDoorButton
            reviewPose={{moves:{},camera:mode,pins:{target,points:pins,margin:tight?view.kind==="bar"?170:85:70},onError:failed}}
            inspection={{ids:[mount.id],through:inside,isolate:false,focus:0,locate:()=>{}}}
            open={false} setOpen={()=>{}} select={()=>{}} linkage={trial.sheet.linkage?.settings}/>
          <div className="roof-pins" ref={target}>
            {pins.map(pin=>{
              const i=points.indexOf(pin);
              return <button key={i} type="button" aria-label={"三维 "+(i+1)+" 号"} aria-pressed={index===i}
                data-bad={pin.conflict||undefined} onClick={()=>pick(i)}>{i+1}</button>;
            })}
          </div>
        </div>
      </div>
    </div>
    <div className="part-selector">
      <div role="group" aria-label="点位编号">{points.map((q,i)=>
        <button type="button" key={i} aria-pressed={i===index} data-bad={q.conflict||undefined}
          onClick={()=>pick(i)} title={q.label}>{i+1}</button>)}</div>
      {adjust&&!original&&<Button variant="ghost" size="sm" onClick={()=>adjust(p.slot)}><ArrowLeft/>返回调整</Button>}
    </div>
    <div className="roof-measure part-measure">
      <strong>{index+1} 号{caption}<span>{p.label}{p.pad?" · "+formatSize([p.width!,p.height!]):p.width||p.diameter?" mm":""}</span></strong>
      <dl>{[face.horizontal,secondary,face.vertical,far].map((label,i)=>
        <div key={label}><dt>{label}</dt><dd>{mm(distances[i])} mm</dd></div>)}</dl>
    </div>
    <small className="part-note" data-bad={p.conflict||undefined}>{p.conflict?(p.pad?"密封胶与槽口待核对":"孔位靠近折边，请调整位置"):view.note}</small>
  </>;
}

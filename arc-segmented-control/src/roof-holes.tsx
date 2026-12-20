import {useRef,useState} from "react";
import {AlertCircle,RefreshCw,RotateCcw} from "lucide-react";
import Button from "./arc/button/button";
import Segments from "./arc/segmented-control/segmented-control";
import type {PriceRecord} from "./price-library-api";
import type {Changes} from "./review-pose";
import type {Dims,Subject} from "./mount-review";
import {FittingStage} from "./fitting-stage";
import {useTrialData} from "./mount-trial";
import {ZoomPane} from "./roof-viewers";

const mm=(v:number)=>Math.round(v*100)/100;
type Plate={width:number;depth:number;conflicts:number[]};
type Mark={left:number;top:number;diameter:number};
type DiagramProps={plate:Plate;marks:Mark[];index:number;pick:(i:number)=>void};
function Diagram({plate,marks,index,pick}:DiagramProps){
  const xs=marks.map(p=>p.left),ys=marks.map(p=>p.top);
  const x1=Math.min(...xs),x2=Math.max(...xs),y1=Math.min(...ys),y2=Math.max(...ys);
  // Include out-of-bounds points in the view, without changing the actual plate or the signed edge distances.
  const left=Math.min(0,x1),top=Math.min(0,y1),right=Math.max(plate.width,x2),bottom=Math.max(plate.depth,y2);
  const scale=Math.min(460/(right-left),238/(bottom-top));
  const w=plate.width*scale,h=plate.depth*scale,x0=310-(right+left)*scale/2,y0=200-(bottom+top)*scale/2;
  const x=(u:number)=>x0+scale*u,y=(v:number)=>y0+scale*v;
  const edge=x(left),back=y(top);
  const selected=marks[index];
  return <svg className="roof-plan" viewBox="0 0 620 400" role="group" aria-label="从柜体上方向下看，门侧在下">
    <rect className="roof-plate" x={x0} y={y0} width={w} height={h} rx="2"/>
    <path className="roof-front" d={"M"+x0+" "+(y0+h)+"h"+w}/>
    <g className="roof-dim">
      <path d={`M${x(x1)} ${back-16} V${back-36} M${x(x2)} ${back-16} V${back-36} M${x(x1)} ${back-27} H${x(x2)}
        M${edge-16} ${y(y1)} H${edge-36} M${edge-16} ${y(y2)} H${edge-36} M${edge-27} ${y(y1)} V${y(y2)}`}/>
      <text x={x((x1+x2)/2)} y={back-36}>{mm(x2-x1)}</text>
      <text transform={"translate("+(edge-36)+" "+y((y1+y2)/2)+") rotate(-90)"}>{mm(y2-y1)}</text>
    </g>
    <text x="310" y="20">背侧</text>
    <text x="310" y={y(bottom)+36}>门侧</text>
    <text x={x0+w/2} y={y0+h/2+6} className="roof-center">顶板</text>
    <path className="roof-dashed" d={`M${x0} ${y(selected.top)} h${w} M${x(selected.left)} ${y0} v${h}`}/>
    {marks.map((p,i)=><g key={i} className="roof-mark" role="button" tabIndex={0}
      transform={`translate(${x(p.left)} ${y(p.top)})`} data-bad={plate.conflicts.includes(i)||undefined}
      aria-pressed={index===i} aria-label={"平面图 "+(i+1)+" 号孔"} onClick={()=>pick(i)}
      onKeyDown={e=>{if(e.key===" "||e.key==="Enter"){e.preventDefault();pick(i);}}}>
      <circle r="21" className="roof-halo"/><circle r="14"/><text y="5">{i+1}</text>
    </g>)}
  </svg>;
}

export function RoofHoles({s,parameters,items,dims,moves,initialOriginal,adjust}:{
  parameters?:import("./mount-parameter-data").Parameters;
  s:Subject;items:PriceRecord[];dims:Dims;moves:Changes;initialOriginal:boolean;adjust?:(index:number)=>void
}){
  const [original,compare]=useState(initialOriginal);
  const [selected,pick]=useState<number>();
  const [camera,reset]=useState(0);
  const target=useRef<HTMLDivElement>(null);
  const changed=Object.keys(moves).length>0;
  const {trial,assets,busy,error,retry,failed}=useTrialData(parameters?{...s,tryScope:true}:s,items,dims,
    original||!changed?undefined:moves,false,parameters);
  const m=trial?.pieces[0],part=m?.outfit,plate=trial?.sheet.reviewPlate;
  function content(){
    if(busy)return <div role="status" className="mr-message"><span className="mr-spin"/>正在核对孔位…</div>;
    if(error||!trial||!m||!part?.points.length||!plate)return <div className="mr-message" role="alert">
      {error||"当前规格没有可查看的孔位"}<Button variant="secondary" size="sm" onClick={retry}><RefreshCw/>重试</Button></div>;
    // u is a manufacturing coordinate mirrored for a right hinge. Display distances in the viewer's physical frame.
    const marks=part.points.map(p=>({
      left:trial.sheet.spec.hinge==="right"?plate.width-p.u:p.u,top:p.v,diameter:p.diameter
    }));
    const index=selected??plate.conflicts[0]??0;
    const pt=marks[index];
    const distances=[pt.left,plate.width-pt.left,pt.top,plate.depth-pt.top];
    const side=["左侧","右侧","背侧","门侧"][distances.indexOf(Math.min(...distances))];
    const gap=mm(Math.min(...distances)-pt.diameter/2);
    return <>
      <div className="roof-views">
        <div className="roof-drawing">
          <div className="roof-caption"><strong>顶板俯视</strong><span>{plate.width} × {plate.depth} mm</span></div>
          <ZoomPane label="孔位图查看区" key={original?"base":"current"}>
            <Diagram plate={plate} marks={marks} index={index} pick={pick}/>
          </ZoomPane>
        </div>
        <div className="roof-model">
          <div className="roof-caption"><strong>三维定位</strong>
            <Button size="sm" variant="ghost" onClick={()=>reset(n=>n+1)}><RotateCcw/>重置视角</Button>
          </div>
          <div className="mr-scene">
            <FittingStage key={camera} spec={trial.plan.spec} mounts={trial.plan.mounts} selected={m} assets={assets} automatic compact hideDoorButton
              reviewPose={{moves:{},camera:"roof",pins:{target,points:part.points},onError:failed}}
              inspection={{ids:[m.id],through:false,isolate:false,focus:0,locate:()=>{}}}
              open={false} setOpen={()=>{}} select={()=>{}} linkage={trial.sheet.linkage?.settings}/>
            <div className="roof-pins" ref={target}>
              {marks.map((_,i)=><button key={i} type="button" aria-label={"三维 "+(i+1)+" 号孔"} aria-pressed={index===i}
                data-bad={plate.conflicts.includes(i)||undefined} onClick={()=>pick(i)}>{i+1}</button>)}
            </div>
          </div>
        </div>
      </div>
      <div className="roof-measure">
        <strong>{index+1} 号孔 <span>Ø{pt.diameter} mm</span></strong>
        <dl>{distances.map((n,i)=><div key={i}><dt>{["距左边","距右边","距背侧","距门侧"][i]}</dt><dd>{mm(n)} mm</dd></div>)}</dl>
      </div>
      {!!plate.conflicts.length&&<div role="alert" className="roof-conflict">
        <AlertCircle/>{plate.conflicts.includes(index)?side+(gap<0?"孔边超出 "+(-gap):"孔边净距 "+gap)+" mm，需留 "+plate.clearance+" mm。":"有孔靠近折边。"}
        {plate.conflicts.map(i=><button key={i} type="button" onClick={()=>pick(i)}>{i+1} 号孔</button>)}
        {adjust&&!original&&<button type="button" className="roof-return"
          onClick={()=>adjust(Math.min(...distances.slice(0,2))<=Math.min(...distances.slice(2))?0:1)}>返回调整</button>}
      </div>}
    </>;
  }
  return <>
    <div className="roof-bar">
      {parameters?<strong>草稿孔位</strong>:changed?<Segments label="孔位对比" options={[{value:"base",label:"原位"},{value:"current",label:"校正后"}]}
        value={original?"base":"current"} onValueChange={v=>{compare(v==="base");pick(selected??plate?.conflicts[0]??0);}}/>:<strong>安装孔位</strong>}
      <small>仅预览 · 未执行开孔</small>
    </div>
    {content()}
  </>;
}

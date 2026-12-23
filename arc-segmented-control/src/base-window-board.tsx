import {useEffect,useState} from "react";
import {Crosshair,Trash2} from "lucide-react";
import {Button} from "./arc/button/button";
import {loadPrices,type PriceRecord} from "./price-library-api";
import type {CabinetDraft,CabinetFace} from "./engineering-api";
import {outfitCodes,windowPattern as rule,type BaseCut} from "./outfit-layout";
import {plinthModel,windowChange} from "./base-windows";
import "./base-window-board.css";

const round=(v:number)=>Math.round(v*100)/100;
const corners=["左下角","右下角","左上角","右上角"];
function dimensions(w:number,h:number,legacy=false){
  if(legacy)return rule;
  const grow=(v:number,margin:number)=>round(v+2*margin);
  return {pitchX:grow(w,rule.cornerOffset),pitchY:grow(h,rule.cornerOffset),
    coverWidth:grow(w,rule.coverMargin),coverHeight:grow(h,rule.coverMargin)};
}
export function cutProblem(face:CabinetFace,q:BaseCut,legacy=false){
  const {width:w,height:h,u,v}=q;
  if(![w,h,u,v].every(Number.isFinite)||Math.min(w,h)<=0)return "请输入有效的开口尺寸与中心坐标";
  const {pitchX,pitchY,coverWidth,coverHeight}=dimensions(w,h,legacy);
  const dx=(coverWidth-w)/2,dy=(coverHeight-h)/2;
  if(Math.min(dx,dy)<=0||Math.hypot(Math.max(0,3-dx),Math.max(0,3-dy))>3)return "开口超出盖板覆盖范围";
  if(Math.hypot(Math.max(0,pitchX-w),Math.max(0,pitchY-h))<=Math.max(rule.bore,rule.coverBore))
    return "开口与固定孔相交，请缩小开口";
  const edge=face.id==="base-left"||face.id==="base-right"?2:0;
  if(coverWidth>face.width-2*edge||coverHeight>face.height)
    return "盖板超出板面，开口最大 "+round(face.width-2*edge-2*rule.coverMargin)+" × "+round(face.height-2*rule.coverMargin)+" mm";
  if(Math.min(u,face.width-u)<coverWidth/2+edge||Math.min(v,face.height-v)<coverHeight/2)
    return "盖板超出底座板面，请移动开口中心";
  if(Math.min(v,face.height-v)-h/2<=2)return "开口碰到底座折边";
  return "";
}
type Props={legacy?:boolean;face:CabinetFace;cut?:BaseCut;draft?:CabinetDraft;apply:(patch:Partial<CabinetDraft>)=>void;
  start?:()=>void;dirty:(v:boolean)=>void};
export function BaseWindowBoard({legacy,face,cut,draft,apply,start,dirty}:Props){
  const {width:W,height:H}=face,side=face.id.slice(5);
  const [datum,setDatum]=useState(0),[custom,setCustom]=useState([0,0]),[pin,pick]=useState(false);
  const [zoom,zoomTo]=useState(false);
  const [square,shape]=useState(!!cut&&cut.width===cut.height);
  const [size,resize]=useState([String(cut?.width??rule.width),String(cut?.height??rule.height)]);
  const [point,place]=useState([String(cut?.u??round(W/2)),String(cut?.v??round(H/2))]);
  const [record,loaded]=useState<PriceRecord>(),[failure,fail]=useState(""),[attempt,retry]=useState(0);
  const needs=!!draft&&!draft.parts.some(p=>p.code===outfitCodes.cover);
  useEffect(()=>{
    if(!needs)return;
    const ac=new AbortController();
    fail("");
    loadPrices("accessory",undefined,ac.signal).then(res=>{
      if(ac.signal.aborted)return;
      const rows=res.items.filter(r=>r.code===outfitCodes.cover&&plinthModel(r));
      if(rows.length!==1)throw Error("未找到唯一匹配的底座盖板");
      loaded(rows[0]);
    }).catch(e=>{if(!ac.signal.aborted)fail(e.message||"盖板读取失败");});
    return ()=>ac.abort();
  },[needs,attempt]);
  const origin=(n:number)=>n===4?custom:[n%2?W:0,n>=2?H:0];
  const [a,b]=origin(datum),sx=datum===1||datum===3?-1:1,sy=datum===2||datum===3?-1:1;
  const [x,y]=point.map(Number),u=round(a+sx*x),v=round(b+sy*y);
  const w=round(+size[0]),h=square?w:round(+size[1]);
  const {pitchX,pitchY,coverWidth,coverHeight}=dimensions(w,h,legacy);
  const offsets=[-1,1].flatMap(i=>[-1,1].map(j=>[i*pitchX/2,j*pitchY/2]));
  const q={side,u,v,width:w,height:h};
  const changed=!cut||cut.u!==u||cut.v!==v||cut.width!==w||cut.height!==h;
  const [touched,touch]=useState(false);
  useEffect(()=>{dirty(!!draft&&touched&&changed);return ()=>dirty(false);},[touched,changed,dirty,!!draft]);
  const error=point.includes("")?"请补全开口中心坐标":cutProblem(face,q,legacy);
  function anchor(n:number,base=origin(n)){
    setDatum(n);pick(false);if(n===4)setCustom(base);
    place([String(round((u-base[0])*(n===1||n===3?-1:1))),String(round((v-base[1])*(n===2||n===3?-1:1)))]);
  }
  function commit(next?:BaseCut){
    if(!draft)return;
    try{apply(windowChange(draft,side,next,record));}
    catch(e){fail(e instanceof Error?e.message:"请重新核对底座");}
  }
  function field(title:string,value:string,set:(s:string)=>void){
    return <label>{title}<input type="number" step="0.1" value={value} onChange={e=>{set(e.target.value);touch(true);}}/></label>;
  }
  const show=!!cut||!!draft,detail=zoom&&show&&Number.isFinite(u+v);
  const pad=Math.max(W,H)*.055,ink=error?"#b74c29":"#087979";
  const dw=Math.max(coverWidth,0)+50,dh=Math.max(coverHeight,0)+56;
  const box=detail&&Number.isFinite(dw+dh)?[u-dw/2,H-v-dh/2,dw,dh]:[-pad,-pad,W+2*pad,H+2*pad];
  return <section className="base-board" aria-label="底座侧面开孔">
    <div className="base-plot">
      <div className="base-plot-label"><b>{face.name} · 外侧</b><span>{W} × {H} mm</span></div>
      <svg viewBox={box.join(" ")} role="img" aria-label={face.name+"开口和固定孔"} onClick={e=>{
        if(!draft)return;
        const m=e.currentTarget.getScreenCTM();if(!m)return;
        const pt=new DOMPoint(e.clientX,e.clientY).matrixTransform(m.inverse());
        if(pt.x<0||pt.x>W||pt.y<0||pt.y>H)return;
        if(pin)anchor(4,[round(pt.x),round(H-pt.y)]);
        else {place([String(round((pt.x-a)*sx)),String(round((H-pt.y-b)*sy))]);touch(true);}
      }}>
        <g transform={"translate(0 "+H+") scale(1 -1)"}>
          <rect width={W} height={H} fill="#c7d5df" stroke="#627887"/>
          {[2,H-2].map(z=><path key={z} d={"M0 "+z+"h"+W} stroke="#849aae"/>)}
          {show&&w>0&&h>0&&[u,v,w,h].every(Number.isFinite)&&<g transform={"translate("+u+" "+v+")"} stroke={ink}>
            <rect x={-coverWidth/2} y={-coverHeight/2} rx="3" width={coverWidth} height={coverHeight} fill={ink} fillOpacity=".09" strokeDasharray="4 3"/>
            <rect x={-w/2} y={-h/2} width={w} height={h} fill="white"/>
            {offsets.map(([i,j])=><circle key={[i,j].join()} cx={i} cy={j} r={rule.bore/2} fill={ink}/>)}
            <path d="M-6 0H6M0 -6V6" strokeWidth="1.5"/>
          </g>}
          {draft&&<circle cx={a} cy={b} r={pad*.13} stroke="white" fill="#7951b5"/>}
        </g>
      </svg>
      <div className="base-legend">{draft&&<span>{pin?"点击板面指定基点":"点击板面定位开口中心"}</span>}
        {show&&<><span>虚线为盖板轮廓</span>
          <button type="button" aria-pressed={zoom} onClick={()=>zoomTo(!zoom)}>{zoom?"查看整面":"放大开口"}</button></>}</div>
    </div>
    <aside>
      <header><strong>{!draft?"开口尺寸":cut?"编辑开口":"新增开口"}</strong><span>mm</span></header>
      {draft?<><div className="base-toggle">{["矩形","正方形"].map((s,i)=><button type="button" key={s} aria-pressed={square===!!i}
        onClick={()=>{if(i&&!square)resize([size[1],size[1]]);shape(!!i);touch(true);}}>{s}</button>)}</div>
        <div className="base-grid">{field(square?"边长":"宽度",size[0],n=>resize([n,size[1]]))}
          {!square&&field("高度",size[1],n=>resize([size[0],n]))}</div>
        <div className="base-anchor"><label>定位基点<select value={datum} onChange={e=>anchor(+e.target.value)}>
          {corners.map((name,i)=><option key={name} value={i}>{name}</option>)}{datum===4&&<option value="4">自选点</option>}</select></label>
          <button type="button" aria-pressed={pin} onClick={()=>pick(!pin)}><Crosshair size={15}/>取点</button></div>
        <div className="base-grid">{field("中心 X",point[0],n=>place([n,point[1]]))}{field("中心 Y",point[1],n=>place([point[0],n]))}</div>
        </>:<p>{cut?cut.width+" × "+cut.height+" mm · 中心 ("+cut.u+", "+cut.v+")":"完整板面"}</p>}
      {show&&<dl><dt>固定孔</dt><dd>4 × Ø{rule.bore}</dd><dt>孔距</dt><dd>{pitchX} × {pitchY}</dd>
        <dt>底座盖板</dt><dd>{coverWidth} × {coverHeight} × {rule.coverGauge}</dd></dl>}
      {show&&(error||failure)&&<div className="base-error" role="alert">{error||failure}
        {failure&&<button type="button" onClick={()=>retry(v=>v+1)}>重试</button>}</div>}
      <footer>{draft?<>{cut&&<Button type="button" size="sm" variant="secondary" onClick={()=>commit()}><Trash2 size={15}/>删除开口</Button>}
        <Button type="button" size="sm" disabled={!changed||!!error||needs&&!record} onClick={()=>commit(q)}>{cut?"应用调整":"添加开口"}</Button></>:
        start&&<Button size="sm" type="button" onClick={start}>编辑配置</Button>}</footer>
    </aside>
  </section>;
}

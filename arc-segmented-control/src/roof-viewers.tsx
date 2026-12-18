import {useEffect,useRef,useState,type ReactNode} from "react";
import {Maximize2,Minimize2,Minus,Plus,RefreshCw,Scan} from "lucide-react";
import Button from "./arc/button/button";
import Segments from "./arc/segmented-control/segmented-control";
import Table,{type DataColumn} from "./arc/sortable-data-table/sortable-data-table";
import {assetUrl} from "./price-library-api";
import type {Trial} from "./mount-trial";

type Drawing={id:string;title:string};
export type Originals={sheets:Drawing[];included:{name:string;quantity:number}[]};
const home={x:0,y:0,scale:1};
type Transform=typeof home;
function clamp(view:Transform,width:number,height:number){
  const limit=(n:number,size:number)=>Math.max(-size*(view.scale-1)/2,Math.min(n,size*(view.scale-1)/2));
  return {...view,x:limit(view.x,width),y:limit(view.y,height)};
}

// Keep the point under the cursor stable when zooming. Never pan the CAD viewport behind the dialog.
export function ZoomPane({label,children,action}:{label:string;children:ReactNode;action?:ReactNode}){
  const [view,move]=useState(home);
  const drag=useRef<{x:number;y:number;id:number}|null>(null);
  const area=useRef<HTMLDivElement>(null);
  function zoom(factor:number,px=0,py=0){
    const box=area.current?.getBoundingClientRect();
    if(!box)return;
    move(old=>{
      const scale=Math.max(1,Math.min(16,old.scale*factor)),ratio=scale/old.scale;
      return clamp({scale,x:px+(old.x-px)*ratio,y:py+(old.y-py)*ratio},box.width,box.height);
    });
  }
  useEffect(()=>{
    const el=area.current!;
    function wheel(event:WheelEvent){
      event.preventDefault();
      const r=el.getBoundingClientRect();
      zoom(Math.exp(-Math.sign(event.deltaY)*.19),event.clientX-r.left-r.width/2,event.clientY-r.top-r.height/2);
    }
    const resize=new ResizeObserver(()=>move(v=>clamp(v,el.clientWidth,el.clientHeight)));
    resize.observe(el);
    el.addEventListener("wheel",wheel,{passive:false});
    return ()=>{el.removeEventListener("wheel",wheel);resize.disconnect();};
  },[]);
  return <div className="roof-zoom">
    <div ref={area} tabIndex={0} role="group" aria-label={label} data-pan={view.scale>1||undefined}
      onKeyDown={e=>{
        if(e.target!==e.currentTarget)return;
        if(e.key==="+"||e.key==="=")zoom(1.4);
        else if(e.key==="-")zoom(1/1.4);
        else if(e.key==="0")move(home);
        else if(e.key.startsWith("Arrow"))move(v=>clamp({...v,x:v.x+({ArrowLeft:35,ArrowRight:-35}[e.key]??0),
          y:v.y+({ArrowUp:35,ArrowDown:-35}[e.key]??0)},area.current!.clientWidth,area.current!.clientHeight));
        else return;
        e.preventDefault();
      }}
      onPointerDown={e=>{
        if(view.scale===1||e.button||(e.target as Element).closest("[role=button]"))return;
        drag.current={x:e.clientX-view.x,y:e.clientY-view.y,id:e.pointerId};
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e=>{
        const d=drag.current;
        if(!d||d.id!==e.pointerId)return;
        move(clamp({...view,x:e.clientX-d.x,y:e.clientY-d.y},e.currentTarget.clientWidth,e.currentTarget.clientHeight));
      }}
      onLostPointerCapture={()=>{drag.current=null;}}>
      <div className="roof-paper" style={{transform:"translate("+view.x+"px,"+view.y+"px) scale("+view.scale+")"}}>{children}</div>
    </div>
    <div className="roof-zoom-bar">
      <Button variant="ghost" size="sm" aria-label="缩小" disabled={view.scale<=1} onClick={()=>zoom(1/1.4)}><Minus/></Button>
      <span>{Math.round(view.scale*100)}%</span>
      <Button variant="ghost" size="sm" aria-label="放大" disabled={view.scale>=16} onClick={()=>zoom(1.4)}><Plus/></Button>
      <Button variant="ghost" size="sm" title="适应窗口" aria-label="适应窗口" onClick={()=>move(home)}><Scan/></Button>
      {action}
    </div>
  </div>;
}

function DrawingImage({url,title}:{url:string;title:string}){
  const [state,change]=useState("loading"),[retry,again]=useState(0);
  return <>
    {state==="loading"&&<div role="status" className="mr-message">载入图纸…</div>}
    {state==="failed"?<div role="alert" className="mr-message">图纸暂时不可用
      <Button variant="secondary" size="sm" onClick={()=>{again(retry+1);change("loading");}}><RefreshCw/>重试</Button></div>:
    <img alt={title} src={url+"&retry="+retry} draggable={false} onLoad={()=>change("loaded")} onError={()=>change("failed")}/>}
  </>;
}
export function RoofDrawings({sheets,query,wide,enlarge,name="防雨顶"}:{sheets:Drawing[];query:string;wide:boolean;enlarge:(v:boolean)=>void;name?:string}){
  const [id,change]=useState(sheets[0].id),sheet=sheets.find(f=>f.id===id)??sheets[0];
  return <>
    <div className="roof-bar">
      <Segments label="图纸" options={sheets.map(f=>({value:f.id,label:f.title}))} value={id} onValueChange={change}/>
      <small>原图尺寸 · 仅供核对</small>
    </div>
    <ZoomPane key={id} label={sheet.title+"查看区"} action={
      <Button variant="ghost" size="sm" aria-label={wide?"退出全屏":"全屏查看"} title={wide?"退出全屏":"全屏查看"}
        onClick={()=>enlarge(!wide)}>{wide?<Minimize2/>:<Maximize2/>}</Button>}>
      <DrawingImage title={name+sheet.title} url={assetUrl("/api/price-library/materials/review-sheets?"+query+"&sheet="+encodeURIComponent(sheet.id))}/>
    </ZoomPane>
  </>;
}

type Material={name:string;source:string;quantity:string};
export const listColumns:DataColumn<Material>[]=[
  {key:"name",label:"物料名称",sortable:false,width:"51%"},
  {key:"source",label:"来源",sortable:false,width:"30%"},
  {key:"quantity",label:"每柜数量",sortable:false,numeric:true,width:"19%"}
];
export function RoofList({trial,quantity,included}:{trial:Trial;quantity:number;included:Originals["included"]}){
  const part=trial.pieces[0].outfit;
  const source=trial.pieces[0].material.kind==="accessory"?"自制件":"采购件";
  const rows:Material[]=[{name:"防雨顶",source,quantity:quantity+" 件"}];
  for(const item of included)rows.push({name:item.name,source:"总成内含",quantity:item.quantity*quantity+" 件"});
  for(const kit of trial.sheet.fixingPlan?.outfit?.kits??[]){
    rows.push({name:kit.name,source:"安装配套",quantity:kit.perUnit+" 套"});
  }
  return <div className="roof-list">
    <div className="roof-bar"><strong>防雨顶</strong>{part&&<span>{[part.width,part.height,part.depth].join(" × ")} mm</span>}</div>
    <div className="roof-table"><Table rows={rows} rowKey="name" columns={listColumns} caption="防雨顶配套清单"/></div>
    <small>{included.length?"总成内含件已计入防雨顶，不重复计价。":"仅显示已核对的总成与配套件。"}</small>
  </div>;
}

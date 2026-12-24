import {useId, useLayoutEffect, useRef, useState, type ReactNode} from "react";
import {ChevronDown,ChevronUp,X} from "lucide-react";
import {NumberField} from "./arc/number-field/number-field";
import {Select} from "./arc/select/select";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import type {LockOption} from "./assembly-locks";
import {assemblySide} from "./assembly-layout";
import {positionName} from "./hinge-layout";
import type {Mount} from "./fitting-layout";

const minShare=35;
const minPanelHeight=128;

// Measure the natural field height, not the scroll viewport. A short selection
// can give space back to the list without a cycle of resize notifications.
export function InspectorSplit({list,name,views,fields,actions,minimized,toggle,clear}:{
  list:ReactNode;name?:string;views:ReactNode;fields:ReactNode;actions:ReactNode;
  minimized:boolean;toggle:()=>void;clear:()=>void;
}){
  const root=useRef<HTMLDivElement>(null), panel=useRef<HTMLElement>(null);
  const [manual,setManual]=useState<number>();
  const [{height,natural},measure]=useState({height:0,natural:0});
  const top=useId(), bottom=useId();
  const open=!!name&&!minimized;
  const drag=useRef<{pointer:number;y:number;share:number;height:number}|null>(null);
  const [moving,move]=useState(false);
  useLayoutEffect(()=>{
    drag.current=null;move(false);
    if(!open)return;
    const parent=root.current!,box=panel.current!;
    const items=box.querySelectorAll<HTMLElement>(".asm-title,.asm-fields,.asm-actions");
    const update=()=>{
      const height=parent.clientHeight-11;
      const natural=Array.from(items).reduce((sum,el)=>sum+el.offsetHeight,0);
      measure(prev=>prev.height===height&&prev.natural===natural?prev:{height,natural});
    };
    update();
    const observer=new ResizeObserver(update);
    observer.observe(parent);
    items.forEach(el=>observer.observe(el));
    return ()=>observer.disconnect();
  },[name,open,!!actions]);
  const maxShare=height>0?Math.max(minShare,Math.min(86,Math.floor(100-minPanelHeight*100/height))):72;
  const clampShare=(n:number)=>Math.max(minShare,Math.min(maxShare,Math.round(n)));
  const share=clampShare(manual??(height>0?Math.floor(100-natural*100/height):minShare));
  const size=open?Math.floor(height*(100-share)/100):name?40:0;
  return <div ref={root} className="asm-split" data-moving={moving||undefined}
    style={{gridTemplateRows:"minmax(0,1fr) "+(open?11:0)+"px "+size+"px"}}>
    <section id={top} className="asm-catalog" aria-label="装配清单"
      onClick={e=>{if(e.target===e.currentTarget)clear();}}>{list}</section>
    <div className="asm-divider" role="separator" aria-orientation="horizontal" aria-label="调整清单和属性高度"
      aria-controls={top+" "+bottom} aria-valuemin={minShare} aria-valuemax={maxShare} aria-valuenow={share}
      aria-valuetext={"清单 "+share+"%，属性 "+(100-share)+"%"} hidden={!open} tabIndex={open?0:-1}
      title="上下拖动调整高度，双击自动适应内容"
      onPointerDown={e=>{
        if(!e.isPrimary||e.button!==0||height<=0)return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current={pointer:e.pointerId,y:e.clientY,share,height};
        move(true);
      }}
      onPointerMove={e=>{
        const a=drag.current;
        if(a?.pointer===e.pointerId)setManual(clampShare(a.share+(e.clientY-a.y)*100/a.height));
      }}
      onLostPointerCapture={()=>{drag.current=null;move(false);}}
      onDoubleClick={()=>setManual(undefined)}
      onKeyDown={e=>{
        if(e.key==="Enter"){e.preventDefault();setManual(undefined);return;}
        const by=e.shiftKey?10:2;
        const next=({ArrowUp:share-by,ArrowDown:share+by,Home:minShare,End:maxShare} as Record<string,number>)[e.key];
        if(next!==undefined){e.preventDefault();setManual(clampShare(next));}
      }}/>
    <section ref={panel} className="asm-properties" aria-label="装配属性" aria-hidden={!name} inert={!name}
      data-minimized={minimized||undefined}>
      {name&&<>
        <div className="asm-title">
          <strong>属性</strong><span className="asm-name" title={name}>{name}</span>
          {open&&views}
          <button type="button" className="asm-fold" aria-controls={bottom} aria-expanded={open}
            aria-label={open?"收起属性":"展开属性"} title={open?"收起属性":"展开属性"} onClick={toggle}>
            {open?<ChevronDown/>:<ChevronUp/>}
          </button>
          <button type="button" className="asm-close" aria-label="关闭属性并取消选择" title="关闭属性并取消选择" onClick={clear}><X/></button>
        </div>
        <div id={bottom} className="asm-body-panel" hidden={!open}>
          <div className="asm-content" key={name}><div className="asm-fields">{fields}</div></div>
          {actions}
        </div>
      </>}
    </section>
  </div>;
}

export function PositionChooser({parts,current,group,select}:{parts:Mount[];current:Mount;group:boolean;select:(key:string,group?:boolean)=>void}) {
  const hinge=parts.every(m=>m.rank!==undefined);
  const ordered=hinge?[...parts].sort((a,b)=>b.y-a.y||a.index-b.index):parts;
  const both=ordered.some(m=>m.hand!==ordered[0].hand);
  const choices=ordered.map((m,i)=>{
    const count=parts.filter(p=>p.hand===m.hand).length;
    const side=both?(m.hand==="left"?"左":"右"):"";
    const label=hinge&&count>1?side+positionName(m.rank!,count):m.hardware==="seal"?(m.index?"下":"上"):
      m.profile==="lock"&&parts.length===2?(m.y>parts[1-i].y?"上":"下"):String(i+1);
    return {value:m.id,label,title:assemblySide(m)+" · "+label};
  });
  return <SegmentedControl className={hinge&&both&&parts.length===6?"asm-members asm-six-hinges":"asm-members"} label="选择装配位置" fullWidth
    options={[{value:"all",label:"全部"},...choices]}
    value={group?"all":current.id} onValueChange={v=>v==="all"?select(parts[0].id,true):select(v)}/>;
}

export function LockChoice({value,variants,choose}:{value:string;variants:LockOption[];choose:(value:string)=>void}) {
  // Choosing a value requests the usual BOM and machining preview; only its Apply button edits the draft.
  const options=variants.map(({kind,count,label,caption,value})=>({
    value,label:kind==="trial"?label:kind==="stock"?"恢复随规格选锁":kind==="MS813"?(count===2?"MS813 双锁":"MS813 小方锁"):
      kind==="MS821"?"MS821 大锁":kind==="none"?label:kind+" · "+caption
  }));
  return <div className="asm-pair"><span>锁具型号</span>
    <Select className="asm-select" label="更换锁型" hideLabel align="end"
      popupClassName="arc-workbench-theme eng-theme eng-select-popup asm-select-menu"
      value="" placeholder={value} options={options} onValueChange={choose}/>
  </div>;
}

export function Millimetres({label,value,min=0,max,change}:{label:string;value:number;min?:number;max:number;change?:(v:number)=>void}) {
  if(!change)return <div className="asm-pair"><span>{label}</span><span>{value} mm</span></div>;
  return <div className="asm-distance">
    <NumberField label={label} value={value} onValueChange={change} min={min} max={max} step={0.1}
      size="sm" suffix=" mm" locale="zh-CN" formatOptions={{useGrouping:false,minimumFractionDigits:0,maximumFractionDigits:2}}
      limitHint={(edge,n)=>(edge==="min"?"最小 ":"最大 ")+n+" mm"}/>
  </div>;
}

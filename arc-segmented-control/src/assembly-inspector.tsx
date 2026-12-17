import {useId, useRef, useState, type ReactNode} from "react";
import {NumberField} from "./arc/number-field/number-field";
import {Select} from "./arc/select/select";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import {variants} from "./assembly-actions";
import {assemblySide} from "./assembly-layout";
import {positionName} from "./hinge-layout";
import type {Mount} from "./fitting-layout";

const initial = 55;
const clampShare = (value:number) => Math.max(28, Math.min(72, Math.round(value)));

// The divider moves locally. Never put view preferences in a cabinet revision.
export function InspectorSplit({list,properties}:{list:ReactNode;properties:ReactNode}) {
  const [share,setShare]=useState(initial);
  const top=useId(), bottom=useId();
  const drag=useRef<{pointer:number; y:number; share:number; height:number} | null>(null);
  return <div className="asm-split" style={{gridTemplateRows:share+"fr 11px "+(100-share)+"fr"}}>
    <section id={top} className="asm-catalog" aria-label="装配清单">{list}</section>
    <div className="asm-divider" role="separator" aria-orientation="horizontal" aria-label="调整清单和属性高度"
      aria-controls={top+" "+bottom} aria-valuemin={28} aria-valuemax={72} aria-valuenow={share}
      aria-valuetext={"清单 "+share+"%，属性 "+(100-share)+"%"} tabIndex={0}
      title="上下拖动调整高度，双击还原"
      onPointerDown={e=>{
        if(!e.isPrimary||e.button!==0)return;
        const el=e.currentTarget;
        drag.current={pointer:e.pointerId,y:e.clientY,share,height:Math.max(1,el.parentElement!.clientHeight-el.offsetHeight)};
        el.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e=>{
        const a=drag.current;
        if(a&&a.pointer===e.pointerId)setShare(clampShare(a.share+(e.clientY-a.y)*100/a.height));
      }}
      onLostPointerCapture={()=>{drag.current=null;}}
      onDoubleClick={()=>setShare(initial)}
      onKeyDown={e=>{
        const by=e.shiftKey?10:2;
        const next=({ArrowUp:share-by,ArrowDown:share+by,Home:28,End:72,Enter:initial} as Record<string,number>)[e.key];
        if(next!==undefined){e.preventDefault();setShare(clampShare(next));}
      }}/>
    <section id={bottom} className="asm-properties" aria-label="装配属性">{properties}</section>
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
  return <SegmentedControl className="asm-members" label="选择装配位置" fullWidth
    options={[{value:"all",label:"全部"},...choices]}
    value={group?"all":current.id} onValueChange={v=>v==="all"?select(parts[0].id,true):select(v)}/>;
}

export function LockChoice({value,choose}:{value:string;choose:(index:string)=>void}) {
  // Choosing a value requests the usual BOM and machining preview; only its Apply button edits the draft.
  const options=variants.map(([kind,n,label,caption],i)=>({
    value:String(i),label:kind==="stock"?"恢复随规格选锁":kind==="MS813"?(n===2?"MS813 双锁":"MS813 小方锁"):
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

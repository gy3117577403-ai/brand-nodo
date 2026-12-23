import {ArrowDown,ArrowUp,Plus,RotateCcw,Trash2} from "lucide-react";
import {sizing} from "./structure-layout";
import type {CheckView} from "./cabinet-selection-check";
import type {StripChoice} from "./door-strip";

type Props={test:CheckView;choice:StripChoice;rows:number[][];change:(next:number[][])=>void};
export function StripPanel({test,choice,rows,change}:Props){
  const {rule:r}=choice;
  const result=test.result,core=result?.sheet.structurePlan,strip=core?.panels?.strips;
  const all=rows.flat().length,height=result?sizing(result.sheet.spec,core?.outerDoorRule).leaf[1]:0;
  const count=core?.panels?.brace.count??0,mid=Math.floor((count-1)/2);
  const low=-mid,high=count-1-mid;
  const faults=test.error?[test.error]:result?.problems??[];
  const label=!test.ready&&!test.error?"核对中":faults.length?"需调整":all?"可选配":"已移除";
  const set=(leaf:number,next:number[])=>change(rows.map((old,i)=>i===leaf?next:old));
  return <div className="cpr-panel">
    <header><div><h3>{r.name}</h3><div className="cp-code">{r.code} · R{r.revision}</div></div>
      <span className="cp-status" data-tone={faults.length?"red":test.ready?"green":"gray"}>{label}</span>
    </header>
    {rows.map((list,leaf)=>{
      const title=rows.length===1?"门板":leaf?"右门":"左门";
      const free=Array.from({length:count},(_,i)=>i-mid).filter(k=>!list.includes(k));
      const next=free.sort((a,b)=>Math.abs(a)-Math.abs(b)||b-a)[0];
      return <section key={leaf}>
        <div className="cpr-heading"><h4>{title} · {list.length} 根</h4>
          <button className="cp-strip-add" type="button" disabled={next==null||test.adjusting}
            aria-label={title+"增加安装条"} onClick={()=>set(leaf,[...list,next])}><Plus size={15}/>增加一根</button></div>
        {list.map((step,index)=>{
          const pos=step+mid,z=height/2+(pos-(count-1)/2)*r.pitch;
          const action=(by:number)=>set(leaf,list.map((value,i)=>i===index?value+by:value));
          const key=title+"第"+(index+1)+"根";
          return <div key={index} className="cp-strip-row">
            <span>{count?"第 "+(pos+1)+" 排":"定位中"}<small>{count?"距门底 "+Number(z.toFixed(3))+" mm":""}</small></span>
            <div>{[1,-1].map(by=><button type="button" key={by}
              title={(by>0?"上移":"下移")+r.pitch+" mm"} aria-label={key+(by>0?"上移":"下移")+r.pitch+"毫米"}
              disabled={(by>0?step>=high:step<=low)||list.includes(step+by)}
              onClick={()=>action(by)}>{by>0?<ArrowUp/>:<ArrowDown/>}</button>)}
              <button type="button" title="移除" aria-label={"移除"+key} onClick={()=>set(leaf,list.filter((_,i)=>i!==index))}><Trash2/></button>
            </div>
          </div>;
        })}
      </section>;
    })}
    {faults.length>0&&<div role="alert" className="cp-warn">{faults.map(v=><div key={v}>{v}</div>)}</div>}
    {test.error&&<button type="button" className="cp-brace-restore" onClick={test.retry}>重新检查</button>}
    <button className="cp-brace-restore" type="button" onClick={()=>change(rows.map(()=>r.defaultRows))}><RotateCcw size={15}/>恢复每扇居中一根</button>
    {strip&&!!all&&<section><div className="cpr-heading"><h4>装配规则</h4><span>每台 {all} 根</span></div>
      <dl className="cpr-facts">
        <div><dt>单根长度</dt><dd>{strip.length} mm</dd></div>
        <div><dt>两列孔距 ＋ 两端留距</dt><dd>{strip.span} + 2 × {r.end} mm</dd></div>
        <div><dt>上下调位</dt><dd>每档 {r.pitch} mm</dd></div>
        <div><dt>中间排孔</dt><dd>{strip.count} × Ø{r.bore} · 间距 {r.pitch} mm</dd></div>
        <div><dt>两端固定槽</dt><dd>{r.slot} × {r.slotWidth} mm</dd></div>
        <div><dt>截面 / 板厚</dt><dd>{r.width} × {r.depth} / {r.thickness} mm</dd></div>
        <div><dt>材质</dt><dd>{r.material}</dd></div>
        <div><dt>单重</dt><dd/></div><div><dt>合计重量</dt><dd/></div>
      </dl>
    </section>}
  </div>;
}

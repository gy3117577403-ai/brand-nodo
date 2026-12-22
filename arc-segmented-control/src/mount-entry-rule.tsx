import {useState} from "react";
import {ScanLine} from "lucide-react";
import type {EntryRule} from "./entry-layout";

export function EntryLibrary({rule,alone}:{rule:EntryRule;alone:boolean}){
  const [index,select]=useState(0),flat="frameGap" in rule;
  const item=rule.templates[index],{width:w,depth:d,opening:[a,b,r]}=item;
  return <details className="stud-result" name="mount-structure-rule" open={alone}>
    <summary><ScanLine size={16}/>{rule.name} · {rule.code}</summary>
    <div className="stud-library">
      {!flat&&<div className="entry-rule-sizes" role="group" aria-label="盖板规格">
        {rule.templates.map((t,i)=><button type="button" key={t.code} aria-pressed={index===i} onClick={()=>select(i)}>
          <b>{t.no} 号</b><span>{t.width} × {t.depth} mm</span>
        </button>)}
      </div>}
      <div className="stud-library-main">
        <figure className="entry-rule-diagram">
          <svg role="img" aria-label={item.code+" 盖板、开口与固定孔，后沿在上"} viewBox={[-w/2-12,-d/2-12,w+24,d+24].join(" ")}>
            <rect x={-w/2} y={-d/2} width={w} height={d} rx={item.radius} fill="currentColor" fillOpacity=".09" stroke="currentColor"/>
            <rect x={-a/2} y={-b/2-(flat?rule.openingShift:0)} width={a} height={b} rx={r} stroke="currentColor" strokeDasharray="4 2" fill="var(--surface)"/>
            {item.offsets.map(([x,y],i)=><circle key={i} cx={x} cy={y} r={rule.bore/2} fill="currentColor"/>)}
          </svg>
          <figcaption>实线为盖板，虚线为进线口 · 后沿在上</figcaption>
        </figure>
        <aside><h3>{flat?w+" × "+d+" × "+rule.gauge+" mm":item.code}</h3>
          <dl className="cpr-facts">
            {flat?<><div><dt>净开口</dt><dd>{a} × {b} mm · 中心偏后 {rule.openingShift} mm</dd></div>
              <div><dt>无底座</dt><dd>盖板距底板后沿 {rule.rear} mm</dd></div>
              <div><dt>有底座</dt><dd>距后翻边内缘 {rule.frameGap} mm</dd></div>
              <div><dt>贴合面</dt><dd>底板外侧</dd></div>
              <div><dt>向柜外种焊</dt><dd>{item.offsets.length} × {rule.thread}</dd></div>
              <div><dt>盖板通孔</dt><dd>Ø{rule.bore} mm · 底板不穿孔</dd></div></>:<>
            <div><dt>净开口</dt><dd>{a} × {b} mm · R{r}</dd></div>
            <div><dt>底板向柜内成形</dt><dd>总高 {rule.formedHeight} mm</dd></div>
            <div><dt>开口距底板后沿</dt><dd>{rule.rear} mm</dd></div>
            <div><dt>盖板 / 密封垫</dt><dd>{rule.gauge} / {rule.seal} mm</dd></div>
            <div><dt>每块固定</dt><dd>{item.offsets.length} × {rule.thread}</dd></div>
            <div><dt>盖板孔 / 底孔</dt><dd>Ø{rule.bore} / Ø{rule.pilot} mm</dd></div></>}
          </dl>
          <p className="entry-rule-usage">双开门柜宽 ≥ {rule.pairAt} mm 时，两块左右对称。其余一块居中。</p>
          {flat&&<p className="entry-rule-usage">开口、焊点与盖板整组移动。双开带底座仅核空间。</p>}
          <p className="fit-warning">{flat?rule.hold:"平面与剖面差 "+rule.reviewOffset+" mm · 待核"}</p>
        </aside>
      </div>
    </div>
  </details>;
}

import { useState } from "react";
import { ArrowDownUp, ArrowUpDown, Check, RotateCcw } from "lucide-react";
import { automaticRod, balancedLift, defaultLink, foamPath, mm, ranges, rodNote, type DimensionKey, type LinkSettings } from "./ae-linkage";
import { panelSize, type Mount } from "./fitting-layout";
import { Switch } from "./fitting-controls";
import type { Plan } from "./assembly-layout";

export type Tuner = {value?:LinkSettings; edit:(settings?:LinkSettings)=>void; apply:()=>void; busy?:boolean; global?:boolean; start?:LinkPage};
export type LinkPage = "hinges"|"rods"|"seal"|"foam";

function NumberField({value,field,label,update}:{
  value:number;field:DimensionKey;label:string;update:(v:number)=>void;
}) {
  const [text,setText]=useState<string>();
  const [min,max]=ranges[field];
  return <label>{label}<input type="number" inputMode="decimal" aria-label={label} step="0.01" min={min} max={max}
    value={text??value} onFocus={e=>e.target.select()} onChange={e=>{
      const {value:v,valueAsNumber:n}=e.target;
      setText(v);
      if (n>=min&&n<=max) update(mm(n));
    }} onBlur={()=>setText(undefined)} onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}/></label>;
}

export function LinkControls({plan,lock,open,tune,pick,go,page,selected,hinges}:{
  plan:Plan;lock?:Mount;open:boolean;tune:Tuner;pick:(id:string)=>void;go:(page:LinkPage)=>void;page:LinkPage;selected?:Mount;hinges?:React.ReactNode;
}) {
  const {spec,mounts,checks}=plan, c=tune.value!, double=spec.model==="AE-202";
  const panel=panelSize(spec), foam=foamPath(panel.width,panel.height,c,spec.model==="AE-202");
  const rods=mounts.filter(m=>m.direction).sort((a,b)=>b.direction!-a.direction!);
  const seals=mounts.filter(m=>m.hardware==="seal");
  const failures=checks.filter(k=>["30199000155","30199000156"].includes(k.row.code));
  const lift=lock&&!lock.issue&&!tune.global&&rods.length+failures.length===2
    ?balancedLift(lock.y,lock.rotation,panel.height,c):undefined;
  const sealError=checks.find(k=>k.row.code==="30215000004");
  const tabs:[LinkPage,string][]=[["rods","锁杆"]];
  if(hinges)tabs.unshift(["hinges","铰链"]);
  if(double)tabs.push(["seal","密封胶"]);
  tabs.push(["foam","发泡条"]);
  const patch=(fields:Partial<LinkSettings>)=>tune.edit({...c,...fields});
  function resetPage(){
    const entries=Object.entries(defaultLink).filter(([key])=>{
      const group=key.startsWith("hinge")?"hinges":key.startsWith("seal")?"seal":["inset","radius","corner","foam"].includes(key)?"foam":"rods";
      return group===page;
    });
    patch({...Object.fromEntries(entries),...(page==="rods"?{topAutomatic:undefined,bottomAutomatic:undefined}:{})});
  }
  const field=(key:DimensionKey,label:string)=><NumberField key={key} field={key} value={c[key]} label={label} update={v=>patch({[key]:v})}/>;
  const geometryIssue=plan.mounts.find(m=>m.hardware==="hinge"&&m.issue)?.issue;
  const invalid=c.corner<=c.radius||c.inset<c.radius;
  const note=(message?:string)=>message&&<small className="link-alert" role="status">{message}</small>;
  const nextLength=(dir:1|-1,fallback:number)=>rods.find(m=>m.direction===dir)?.rod?.length??fallback;
  return <aside className="link-panel" aria-label="联动尺寸" inert={tune.busy}>
    <Switch items={tabs} label="联动件" active={page} pick={go}/>
    <div key={page} className="link-body">
      {page==="hinges"?hinges:page==="rods"?<>
        <div className="link-title"><b>MS821 · mm</b>
          {!lock?null:open||selected!==lock?<button type="button" onClick={()=>go("rods")}>回到大锁</button>:
            <span><ArrowUpDown/>上下拖动大锁</span>}</div>
        <div className="link-grid">{field("lift","大锁上下偏移")}
          <button type="button" className="link-swap" onClick={()=>patch({reverse:!c.reverse})}>
            <ArrowDownUp/>互换上下杆</button>
        </div>
        {(["top","bottom"] as const).map(side=>{
          const auto=automaticRod(c,side),top=side==="top",name=top?"上杆":"下杆";
          const key=`${side}Length` as const;
          return <div key={side}>
            <Switch items={[["auto",name+"随动"],["manual",name+"固定"]]} label={name+"长度"} active={auto?"auto":"manual"}
              pick={v=>{if((v==="auto")!==auto)patch({[`${side}Automatic`]:v==="auto",
                ...(auto?{[key]:nextLength(top?1:-1,c[key])}:{})});}}/>
            {auto?field(`${side}Gap`,top?"距门顶":"距门底"):field(key,name+"长度")}
          </div>;
        })}
        {note(lock?.issue || (!lock?"需一把 MS821 · 按门板净高选锁":undefined))}
        {lock&&!rods.length&&!failures.length&&note("清单无联动锁杆")}
        {failures.map(f=><div key={f.row.id}>{note(f.row.code.slice(-3)+" · "+f.reason)}</div>)}
        {lift!==undefined&&<button className="link-swap" type="button" onClick={()=>patch({lift})}>
          <ArrowUpDown/>试装 · 大锁{lift>c.lift?"上移":"下移"} {Math.abs(mm(lift-c.lift))} mm
        </button>}
        {rods.map(m=><div key={m.id}>
          <button className="link-part" type="button" aria-pressed={selected?.id===m.id} onClick={()=>pick(m.id)}>
            <span>{m.direction===1?"上杆":"下杆"} · {m.material.code.slice(-3)}</span><strong>{m.rod?.length} mm</strong>
          </button>
          {note(m.issue||rodNote(m.rod))}
        </div>)}
        {(automaticRod(c,"top")||automaticRod(c,"bottom"))&&<details><summary>长度补偿</summary>
          <div className="link-grid">{automaticRod(c,"top")&&field("topExtra","上杆补偿")}{automaticRod(c,"bottom")&&field("bottomExtra","下杆补偿")}</div></details>}
      </>:page==="seal"?<>
        <div className="link-title"><b>双门中缝</b><span>示意 · mm</span></div>
        <div className="link-grid">{seals.map(m=><button type="button" className="link-part" key={m.id}
          onClick={()=>pick(m.id)} aria-pressed={selected?.id===m.id}>{m.index?"底部":"顶部"} × 1</button>)}</div>
        {note(sealError?.reason || seals[0]?.issue || (!seals.length?"清单无双门密封胶":undefined))}
        <div className="link-grid">{field("sealTop","距箱顶")}{field("sealBottom","距箱底")}
          {field("sealX","左右偏移")}{field("sealDepth","距前面")}</div>
        <div className="link-grid link-three">{field("sealWidth","宽度")}{field("sealHeight","高度")}{field("sealThickness","厚度")}</div>
      </>:<>
        <div className="link-title"><b>门板内侧</b><span>{foam.pair?.leftOpen?"双门 · 各三边":foam.pair?.rightOpen?"左门一圈 · 右门三边":double?"双门 · 各一圈":"单门 · 一圈"}</span></div>
        <Switch items={[["on","随门生成"],["off","关闭"]]} label="发泡条" active={c.foam?"on":"off"} pick={v=>patch({foam:v==="on"})}/>
        {(c.foam||invalid)&&<>
          {c.foamRule?<div className="link-title"><b>截面 R{c.foamRule.radius} · 外角 R{c.foamRule.outer}</b>
            <span>过渡 {c.foamRule.blend} mm · 试装待核</span></div>:
            <div className="link-grid">{field("inset","中心线距边")}{field("radius","截面 R")}{field("corner","转角 R")}</div>}
          {foam.issue ? note(foam.issue) : <div className="link-title"><b>{foam.pair?(foam.pair.rightOpen?"含纵条共 ":"两圈 + 纵条 ")+mm(foam.pair.total):"每扇 "+mm(foam.length)} mm</b><span>仅计长度</span></div>}
        </>}
      </>}
      {page!=="hinges"&&geometryIssue&&note(geometryIssue)}
      {page!=="foam"&&invalid&&note("请检查发泡条边距与转角")}
    </div>
    <div className="link-foot">
      <button type="button" title="恢复本页示例尺寸" aria-label="恢复本页示例尺寸" onClick={resetPage}><RotateCcw/></button>
      <button type="button" onClick={()=>tune.edit()}>{tune.global?"返回":"取消"}</button>
      <button type="button" disabled={invalid||!!geometryIssue||tune.busy} onClick={tune.apply}><Check/>{tune.global?"保存柜型默认":"应用到清单"}</button>
    </div>
  </aside>;
}

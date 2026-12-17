import {useEffect,useMemo,useState} from "react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {Button} from "./arc/button/button";
import {Checkbox} from "./arc/checkbox/checkbox";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import {cabinetFaceName} from "./engineering-cabinet-holes";
import {activeHoles} from "./hole-policy";
import {previewAssembly,type CabinetHole,type CabinetDraft,type CabinetFace} from "./engineering-api";
import {profilePoints} from "./engineering-hole-placement";
import type {Sheet} from "./bom-data";
import {existing,groupsFor,shifted,translations,withCuts,type Operation} from "./ae-machining";
import {blocks,problems} from "./ae-issues";
import {mm} from "./ae-linkage";

function Outline({hole:h}:{hole:CabinetHole}){
  if(h.type==="circle")return <circle cx={h.u} cy={h.v} r={h.diameter/2}/>;
  if(h.type==="profile")return <polygon points={profilePoints(h.contour).map(a=>[a.x+h.u,a.y+h.v].join(",")).join(" ")}/>;
  return <rect x={h.u-h.width/2} y={h.v-h.height/2} width={h.width} height={h.height}
    rx={h.type==="slot"?Math.min(h.width,h.height)/2:0}/>;
}
export function CutDialog({project,sheet,draft,faces,face,close,apply}:{
  project:string;sheet:Sheet;draft:CabinetDraft;faces:CabinetFace[];face:string;
  close:()=>void;apply:(d:Partial<CabinetDraft>,review:boolean)=>void;
}){
  const groups=useMemo(()=>groupsFor(draft,sheet),[draft,sheet]);
  const [selected,choose]=useState(face),[scope,sort]=useState("face");
  const [ops,set]=useState<Record<string,Operation>>({});
  const [result,show]=useState<{ops:typeof ops;sheet?:Sheet;message?:string}>();
  const name=(id:string)=>{const b=faces.find(f=>f.id===id);return b?cabinetFaceName(b,draft.model,draft.doorHinge==="right"):id;};
  const rows=groups.filter(g=>scope==="all"||g.face===face);
  const current=faces.find(b=>b.id===selected)??faces[0];
  const active=groups.filter(g=>ops[g.id]?.on??g.on);
  const changed=groups.filter(g=>ops[g.id]&&(ops[g.id].on!==g.on||ops[g.id].shift));
  const candidate=useMemo(()=>withCuts(draft,groups,ops),[ops,groups,draft]);
  useEffect(()=>{
    if(!changed.length)return;
    const ac=new AbortController();
    const timer=setTimeout(()=>previewAssembly(project,candidate,ac.signal)
      .then(sheet=>{if(!ac.signal.aborted)show({ops,sheet});})
      .catch(e=>{if(!ac.signal.aborted)show({ops,message:e.message});}),160);
    return ()=>{ac.abort();clearTimeout(timer);};
  },[ops,candidate,project]);
  const pending=changed.length>0&&result?.ops!==ops;
  const after=!changed.length?sheet:result?.ops===ops?result.sheet:undefined;
  const feedback=after?problems(after,[],activeHoles(draft),"","",draft.holeReview).filter(q=>!q.finding?.ignored):[];
  const shiftedRows=changed.filter(g=>ops[g.id].shift);
  const lost=shiftedRows.some(g=>{
    const next=after&&groupsFor(candidate,after).find(a=>a.id===g.id);
    return next&&existing(next.holes,activeHoles(draft)).length!==g.holes.length;
  });
  const error=lost?"无法精确对齐，请保留原孔并手动核对":!pending&&changed.length?result?.message:undefined;
  const reverse=draft.doorHinge==="right"&&(current.uAxis?.[0]??0)<0;
  const marks=active.filter(g=>g.face===current.id).flatMap(g=>shifted(g.holes,ops[g.id]?.shift));
  const tip=feedback[0]?.title;
  const counts=active.flatMap(g=>shifted(g.holes,ops[g.id]?.shift));
  const reused=existing(counts,activeHoles(draft)).length;
  const concerns=feedback.some(blocks);
  return <Dialog open onOpenChange={v=>{if(!v)close();}}><DialogContent
    className="arc-workbench-theme eng-theme eng-config-dialog ae-issue-dialog ae-cuts" title="配件开孔"
    description="仅处理勾选的配件孔组。客户图纸孔、手工孔和结构孔单独保留。" closeLabel="关闭配件开孔">
    <div className="ae-cut-tools">
      <SegmentedControl label="选择范围" value={scope} onValueChange={v=>{sort(v);if(v==="face")choose(face);}}
        options={[{value:"face",label:"本板 · "+name(face)},{value:"all",label:"整柜"}]}/>
      <Button size="sm" variant="secondary" disabled={!rows.some(g=>g.holes.length&&!g.requiresChoice&&!active.includes(g))}
        onClick={()=>set({...ops,...Object.fromEntries(rows.filter(g=>g.holes.length&&!g.requiresChoice&&!active.includes(g)).map(g=>[g.id,{on:true}]))})}>
        {scope==="all"?"勾选整柜可开孔组":"勾选本板可开孔组"}</Button>
    </div>
    <div className="ae-cut-grid">
      <div className="ae-issues">
        {!rows.length&&<p>当前范围没有配件孔组。可切换至整柜或在板面手工开孔。</p>}
        {rows.map(g=>{
          const op=ops[g.id],on=op?.on??g.on;
          const matches=g.align?translations(g.holes,activeHoles(draft)):[];
          const used=existing(shifted(g.holes,op?.shift),activeHoles(draft));
          const first=shifted(g.holes,op?.shift)[0],board=faces.find(b=>b.id===g.face);
          const flip=draft.doorHinge==="right"&&board&&(board.uAxis?.[0]??0)<0;
          return <div className="ae-cut-row" key={g.id} data-current={g.face===current.id||undefined}>
            <Checkbox label={g.name} checked={on} disabled={!g.holes.length||!faces.some(b=>b.id===g.face)}
              onCheckedChange={v=>{choose(g.face);set({...ops,[g.id]:{on:v===true}});}}/>
            <button type="button" className="ae-link" onClick={()=>choose(g.face)}>{name(g.face)}</button>
            <small>{g.note||""}{g.native?" 原孔 "+g.native+" · ":" "}{g.holes.length?"配件孔 "+g.holes.length:""}
              {used.length?" · 复用 "+used.join("、"):""}{first?(g.holes.length>1?" · 首孔距左 / 底 ":" · 孔心距左 / 底 ")+mm(flip?board.width-first.u:first.u)+" / "+mm(first.v)+" mm":""}</small>
            {matches.length>0&&<div className="ae-match">{matches.map(s=><button key={s.refs.join()} type="button" className="ae-link"
              aria-pressed={op?.shift?.refs.join()===s.refs.join()} onClick={()=>{
                choose(g.face);set({...ops,[g.id]:op?.shift?.refs.join()===s.refs.join()?{on:g.on}:{on:true,shift:s}});
              }}>对齐 {s.refs[0]} · Δ {mm(flip?-s.u:s.u)} / {mm(s.v)} mm</button>)}</div>}
          </div>;
        })}
      </div>
      <div className="ae-cut-map"><strong>{name(current.id)}</strong>
        <svg role="img" aria-label="板面孔位预览" viewBox={[-5,-5,current.width+10,current.height+10].join(" ")}>
          <g transform={"translate("+(reverse?current.width:0)+" "+current.height+") scale("+(reverse?-1:1)+" -1)"}>
            <rect width={current.width} height={current.height} fill="none" stroke="currentColor" opacity=".5"/>
            <g fill="currentColor" stroke="currentColor">{activeHoles(draft).filter(h=>h.face===current.id).map(h=><Outline key={h.id} hole={h}/>)}</g>
            <g fill="currentColor" fillOpacity=".25" stroke="currentColor" className="ae-cut-new">
              {marks.map((h,i)=><Outline key={i} hole={h}/>)}</g>
          </g>
        </svg><small>原孔 · <span className="ae-cut-new">勾选孔组</span></small></div>
    </div>
    <div className="ae-cut-summary" role="status">
      <strong>整柜新增配件孔 {counts.length-reused} 个 · 复用 {reused} 孔{shiftedRows.length?" · 调位 "+shiftedRows.length+" 组":""}</strong>
      <small>{pending?"正在检查尺寸与冲突…":error||tip&&(tip+(feedback.length>1?" 等 "+feedback.length+" 项":""))||
        (changed.length?"已核对孔组 · 应用到本柜草稿":"取消勾选仅撤销该配件生成的孔")}</small>
    </div>
    <div className="eng-config-dialog-actions">
      <Button size="sm" variant="ghost" onClick={close}>取消</Button>
      <Button size="sm" variant="primary" className="eng-primary-action" disabled={!changed.length||!after||!!error} loading={pending}
        onClick={()=>apply({lockRules:candidate.lockRules,fixingSettings:candidate.fixingSettings},draft.holeReview?.mode!=="free"&&!!feedback.length)}>
        {concerns?"暂存并处理冲突":feedback.length?"应用并核对":"应用到草稿"}</Button>
    </div>
  </DialogContent></Dialog>;
}

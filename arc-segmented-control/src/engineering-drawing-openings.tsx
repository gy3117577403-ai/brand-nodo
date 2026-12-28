import { useEffect, useState } from "react";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import { engineeringSelectPopup } from "./engineering-project-picker";
import type { DrawingCapture } from "./engineering-original-tools";
import { pageSize } from "./engineering-original-source";
import { pdfPaths } from "./engineering-pdf-paths";
import { dxf, gridFor, patternGroups, solvePattern, type Cut } from "./engineering-pdf-pattern";
import { WorkProgress } from "./task-center";
import "./engineering-drawing-openings.css";

type Props = {
  capture: DrawingCapture;
  faceId?: string;
  boards: { id:string; name:string; width:number; height:number }[];
  disabledReason?: string;
  onCancel: () => void;
  onApply: (file:File, faceId:string) => void;
};
const empty = { width:"", height:"", distance:"", columns:"", rows:"" };

export function DrawingOpeningDialog({capture, boards, faceId, disabledReason, onCancel, onApply}: Props) {
  const [board, setBoard] = useState(faceId ?? boards[0]?.id ?? "");
  const [preview, setPreview] = useState("");
  const [groups, setGroups] = useState<Cut[][]>();
  const [group, setGroup] = useState(0);
  const [spec, setSpec] = useState(empty);
  const [excluded, setExcluded] = useState<number[]>([]);
  const [measuring, setMeasuring] = useState(false);
  const [pair, setPair] = useState<number[]>([]);
  const { pageSource: page, rotation, region } = capture;
  const size = page && pageSize(page,rotation);
  const w = size ? size.width*region.width : 1, h = size ? size.height*region.height : 1;
  useEffect(() => {
    const url = URL.createObjectURL(capture.png);
    setPreview(url);
    let live = true;
    if (page && "getViewport" in page) {
      void pdfPaths(page,rotation,region).then(paths => {
        if (live) setGroups(patternGroups(paths.map(p => ({
          ...p, x:p.x*w, y:p.y*h, width:p.width*w, height:p.height*h
        }))));
      }).catch(() => { if (live) setGroups([]); });
    } else setGroups([]);
    return () => { live = false; URL.revokeObjectURL(url); };
  }, [capture.png, page, rotation, region, w, h]);
  const paths = groups?.[group] ?? [];
  const cuts = paths.filter((_,i) => !excluded.includes(i));
  const grid = gridFor(cuts);
  const [a,b] = pair.length ? pair : [grid.a, grid.b];
  const {error, columns, rows, holes} = solvePattern(cuts, grid, a, b, spec);
  const vector = paths.length > 0;
  const unverified = (columns.length > 0 && !spec.columns.trim()) || (rows.length > 0 && !spec.rows.trim());
  const round = paths[0]?.type === "circle";
  function reset() {
    setMeasuring(false);
    setPair([]);
    setSpec(empty);
    setExcluded([]);
  }
  function select(i:number) {
    const index = cuts.indexOf(paths[i]);
    if (measuring) {
      if (index < 0 || pair[0] === index) return;
      setPair([...pair,index]);
      if (pair.length) setMeasuring(false);
    } else {
      setExcluded(index < 0 ? excluded.filter(n => n !== i) : [...excluded,i]);
      setPair([]);
    }
    setSpec({...spec, distance:"", columns:"", rows:""});
  }
  function apply() {
    if (!board || disabledReason || !groups || vector && (error || measuring || unverified)) return;
    if (!vector) return onApply(capture.png, board);
    const base = capture.name.replace(/\.[^.]+$/,"").slice(0,55);
    const origin = { page:capture.page, rotation,
      x:region.x + region.width * cuts[0].x/w, y:region.y + region.height * cuts[0].y/h };
    const file = new File([dxf(holes,origin)], base + "-P" + capture.page + "-" + rotation + "°-孔组.dxf", {type:"application/dxf"});
    onApply(file, board);
  }
  const field = (key:keyof typeof spec, label:string, hint?:number[]) =>
    <Input label={label+"（mm）"} aria-label={label} value={spec[key]} inputMode={hint?"text":"decimal"}
      placeholder={hint ? hint.join("  ") : "按原图标注填写"}
      onChange={e => setSpec({...spec, [key]:e.target.value})}/>;
  return <Dialog open onOpenChange={open=>{ if (!open) onCancel(); }}>
    <DialogContent className="arc-workbench-theme eng-theme eng-pattern-dialog" title="框选开孔" closeLabel="返回原图">
      <div className="eng-pattern">
        <div className="eng-pattern-head">
          <Select label="目标板面" value={board} popupClassName={engineeringSelectPopup} onValueChange={setBoard}
            options={boards.map(f=>({value:f.id,label:f.name+" · "+f.width+" × "+f.height+" mm"}))}/>
          {groups?.length ? <Select label="识别轮廓" value={String(group)} popupClassName={engineeringSelectPopup}
            onValueChange={value=>{ reset(); setGroup(Number(value)); }} options={[
              ...groups.map((g,i)=>({value:String(i),label:(g[0].type==="circle"?"圆孔":"矩形孔")+" · "+g.length+" 个"+(groups.length>1?"（组 "+(i+1)+"）":"")})),
              {value:"-1",label:"按图片标定"}]}/> : null}
        </div>
        {preview && <div className="eng-pattern-figure">
          <img src={preview} alt="原图选区"/>
          {paths.map((p,i)=>{
            const index = cuts.indexOf(p);
            const tag = index<0 || cuts.length<2 || measuring&&!pair.length ? "" : index===a ? "A" : index===b ? "B" : "";
            return <button key={i} type="button" aria-label={"孔位 "+(i+1)+(tag?" · "+tag:"")} aria-pressed={index>=0}
              className={round?"is-circle":""} onClick={()=>select(i)}
              style={{left:p.x/w*100+"%", top:p.y/h*100+"%", width:p.width/w*100+"%", height:p.height/h*100+"%"}}>
              {tag && <b>{tag}</b>}
            </button>;
          })}
        </div>}
        {!groups ? <WorkProgress delayed label="识别原图孔位"/> : vector ? <>
          <div className="eng-pattern-options">
            <strong>已选 {cuts.length} / {paths.length}</strong>
            <span>{measuring ? (pair.length?"点选 B 孔":"点选 A 孔") : "点选孔位可排除或恢复"}</span>
            {excluded.length>0 && <Button size="sm" variant="ghost" onClick={reset}>全选</Button>}
            {cuts.length>1 && <Button size="sm" variant="secondary" onClick={()=>{
              setMeasuring(!measuring); setPair([]); setSpec({...spec,distance:"",columns:"",rows:""});
            }}>{measuring?"取消":"重选 A、B"}</Button>}
          </div>
          <div className="eng-pattern-inputs">
            {field("width",round?"孔径":"孔宽")}
            {!round && field("height","孔高")}
            {cuts.length>1 && field("distance","中心距")}
          </div>
          {(columns.length>0 || rows.length>0) && <>
            <div className="eng-pattern-inputs">
              {!!columns.length && field("columns","列间距",columns)}
              {!!rows.length && field("rows","行间距",rows)}
            </div>
            <div className="eng-pattern-options">
              <span>按标注核对孔距。等距填一个数，不等距用空格分隔。</span>
              {unverified && <Button size="sm" variant="secondary" onClick={()=>setSpec({...spec,
                columns:spec.columns.trim() || columns.join(" "), rows:spec.rows.trim() || rows.join(" ")})}>采用图面估算</Button>}
            </div>
          </>}
        </> : <span>使用选区图片，在下一步选取两点并填写实距。</span>}
        <footer><span role="status">{disabledReason || (vector && !measuring && (error || (unverified && "请确认灰色估算值")))}</span>
          <Button variant="secondary" onClick={onCancel}>重新框选</Button>
          <Button onClick={apply} disabled={!groups || !board || !!disabledReason || vector && (!!error || measuring || unverified)}>
            {vector?"按基准定位":"标定图片"}</Button></footer>
      </div>
    </DialogContent>
  </Dialog>;
}

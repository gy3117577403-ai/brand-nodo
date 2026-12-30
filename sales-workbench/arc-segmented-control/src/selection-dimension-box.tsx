import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { LoaderCircle, ScanLine, X } from "lucide-react";
import { SizeOrder } from "./selection-size-order";
import { TimedLoad } from "./quote-cost-progress";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { turn } from "./drawing-notes";
import { readDrawingCrop, type Candidate, type Crop, type DrawingSource, type Size } from "./selection-dimension-crop";
import type { Point } from "./selection-api";
import "./selection-dimension-box.css";

export type DimensionAction = {
  active: boolean;
  values: Size;
  start: () => void;
  cancel: () => void;
  apply: (value: Size, point: Point) => void;
};

type Location = [number, number];
type Evidence = { matches: Candidate[]; point: Point; preview: string };
const display = (v: Size) => [v.width || "—", v.height || "—", v.depth || "—"].join(" × ");
const crop = ([x,y]: Location, [u,v]: Location): Crop => ({
  x: Math.min(x,u), y: Math.min(y,v), width: Math.abs(x-u), height: Math.abs(y-v),
});
function hasPrior(values: Size) {
  return !!(values.width || values.height || values.depth);
}

function AssessSize({ reading, picker, retry, fullscreen }: {
  reading: Evidence; picker: DimensionAction; retry: () => void; fullscreen: boolean;
}) {
  const [choice, choose] = useState<number | null>(reading.matches.length === 1 ? 0 : null);
  const [mapped,remap]=useState<Size>();
  const modal = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (!fullscreen || !modal.current) return;
    const el = modal.current;
    el.showModal();
    return () => el.close();
  }, [fullscreen]);
  const title = reading.matches.length > 1 ? "选择一组尺寸" : hasPrior(picker.values) ? "确认替换尺寸" : "核对识别结果";
  const content = <div className="dimension-check-body">
    <img src={reading.preview} alt="原图框选区域" />
    {hasPrior(picker.values) && <p>原尺寸　{display(picker.values)} mm</p>}
    <strong>原图数值（mm）</strong>
    <div role="group" aria-label="候选尺寸">
      {reading.matches.map((option,i) => <button key={i} type="button" aria-pressed={choice === i}
        onClick={() => {if(choice!==i)remap(undefined);choose(i);}}>{display(option)}</button>)}
    </div>
    {choice!==null&&<SizeOrder key={choice} size={reading.matches[choice]} update={remap}/>}
    <footer>
      <Button type="button" variant="secondary" size="sm" onClick={retry}>重新框选</Button>
      <Button type="button" variant="primary" size="sm" disabled={choice === null}
        onClick={() => choice !== null && picker.apply(mapped??reading.matches[choice],reading.point)}>
        {hasPrior(picker.values) ? "确认替换" : "确认填入"}
      </Button>
    </footer>
  </div>;
  // A body portal would sit behind the top-layer full-screen viewer.
  return fullscreen
    ? <dialog ref={modal} aria-label={title} className="dimension-check arc-workbench-theme"
        onCancel={picker.cancel}>
        <header><strong>{title}</strong><button type="button" onClick={picker.cancel} aria-label="取消"><X size={16}/></button></header>
        {content}
      </dialog>
    : <Dialog open onOpenChange={open => { if (!open) picker.cancel(); }}>
        <DialogContent title={title} className="dimension-check arc-workbench-theme" closeLabel="取消">{content}</DialogContent>
      </Dialog>;
}

export function DimensionBox({ source, page, angle, file, picker, host }: {
  source: DrawingSource; page: number; angle: number; file: string; picker: DimensionAction; host: HTMLElement;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const start = useRef<{ xy: Location; pointer: number } | null>(null);
  const job = useRef<AbortController | null>(null);
  const latest = useRef(picker);
  const [rect, setRect] = useState<Crop | null>(null);
  const [reading, setReading] = useState<Evidence | null>(null);
  const [hint, setHint] = useState("");
  const [working, setWorking] = useState(false);
  useLayoutEffect(() => { latest.current = picker; });
  useLayoutEffect(() => {
    surface.current?.focus({preventScroll:true});
    return () => job.current?.abort();
  }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !reading && !event.defaultPrevented) {
        event.preventDefault();
        event.stopImmediatePropagation();
        latest.current.cancel();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [reading]);

  function retry(message = "") {
    setRect(null);
    setReading(null);
    setHint(message);
    surface.current?.focus({preventScroll:true});
  }
  async function recognize(area: Crop) {
    const controller = new AbortController();
    job.current = controller;
    setWorking(true);
    try {
      const {matches,preview} = await readDrawingCrop(source,page,angle,area,controller.signal);
      if (controller.signal.aborted) return;
      if (!matches.length) {
        retry("未读到完整尺寸，请重新框选宽 × 高 × 深");
        return;
      }
      const [x,y] = turn(area.x + area.width/2,area.y + area.height/2,-angle/90);
      const point = { file, page, x, y };
      // Recognition confidence is not evidence of which axis came second.
      setReading({matches,preview,point});
    } catch {
      if (!controller.signal.aborted) retry("识别失败，请重新框选或手动输入");
    } finally {
      if (!controller.signal.aborted) {
        job.current = null;
        setWorking(false);
      }
    }
  }
  function point(e: ReactPointerEvent<HTMLDivElement>): Location {
    const r = e.currentTarget.getBoundingClientRect();
    const clamp = (n:number) => Math.min(1,Math.max(0,n));
    return [clamp((e.clientX-r.x)/r.width),clamp((e.clientY-r.y)/r.height)];
  }
  function cancelDrag() {
    if (start.current) { start.current = null; setRect(null); }
  }
  return <>
    <div ref={surface} className="dimension-box" aria-label="在原图框选尺寸" tabIndex={-1}
      aria-busy={working} role="group"
      onPointerDown={e => {
        if (e.button || !e.isPrimary || start.current || job.current || reading) return;
        e.preventDefault();
        start.current = {xy: point(e), pointer:e.pointerId};
        e.currentTarget.setPointerCapture(e.pointerId);
        setHint("");
      }}
      onPointerMove={e => {
        if (start.current?.pointer === e.pointerId) setRect(crop(start.current.xy,point(e)));
      }}
      onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag}
      onPointerUp={e => {
        if (e.pointerId !== start.current?.pointer) return;
        const area = crop(start.current.xy,point(e));
        start.current = null;
        if (area.width*e.currentTarget.clientWidth < 4 || area.height*e.currentTarget.clientHeight < 2) {
          retry("请按住并拖动，框住完整的一组尺寸");
          return;
        }
        setRect(area);
        void recognize(area);
      }}>
      {rect && <span style={{left:rect.x*100+"%",top:rect.y*100+"%",width:rect.width*100+"%",height:rect.height*100+"%"}} />}
    </div>
    {!reading && createPortal(<div className="dimension-guide drawing-glass" data-dragging={!!rect && !working}>
      {working ? <LoaderCircle size={16}/> : <ScanLine size={16}/>}
      {working ? <TimedLoad compact label="正在读取尺寸" /> : <span role="status">{hint || "框选宽 × 高 × 深"}</span>}
      <button type="button" aria-label="取消框选" onClick={picker.cancel}>取消</button>
    </div>,host)}
    {reading && <AssessSize picker={picker} reading={reading} retry={() => retry()} fullscreen={host.dataset.expanded==="true"}/>}
  </>;
}

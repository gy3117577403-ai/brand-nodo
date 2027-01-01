import { useCallback, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Box, ChevronLeft, Columns2, DoorClosed, DoorOpen, Eye, FileText, Layers,
  MonitorPlay, RotateCcw, Orbit, Route, Tags, X, Ruler, Share2, Play, Pause, ScanSearch, ChevronDown, Redo2 } from "lucide-react";
import { TimedLoad } from "./quote-cost-progress";
import { cabinetCategory, cabinetLabel, isSalesAE } from "./selection-mount-material";
import type { SelectionLine, Specs } from "./selection-api";
import { onSnapshotClear } from "./workspace-snapshot";
import { materialsChanged } from "./material-management";
import { ScenePool, type SalesModel } from "./sales-scene";
import type { Surface } from "./sales-inspection";
import { createStage, initialView, type Direction, type Options } from "./sales-model-stage";
import { useTour, type Viewer } from "./sales-tour";
import "./sales-preview.css";
import { StudioDialog } from "./studio-dialog";
import { SalesShare, ExportStatus } from "./sales-output";

type Layout = "inline" | "compare" | "show";
type Props = {
  quote: string; lines:SelectionLine[]; customer:string; seller:string; actor:string; line: SelectionLine; fields: Specs; draft: boolean; active: boolean; enabled: boolean;
  adopt?: (f: Specs) => void; inbox?: boolean;
  models?: Map<string, import("./sales-model-stage").StageMemory>;
  drawing: boolean; configure: () => void; children: ReactNode;
};
const sizes = (f: Specs) => [f.width, f.height, f.depth].join(" × ") + " mm";
const faces = [["home", "立体"], ["front", "正面"], ["side", "侧面"], ["top", "俯视"]] as const;

function guidance(f: Specs) {
  if (!f.series && !f.model && f.kind !== "accessory") return ["选择产品系列", "选择 AE 箱后可查看单门或双门模型。"];
  if (!isSalesAE(f)) return ["待开发", "目前支持 AE 单门箱和双门箱。"];
  const needs: string[] = [];
  if (!f.model || !f.frontDoor) needs.push("门型");
  if (![f.width, f.height, f.depth].every(v => Number(v) > 0)) needs.push("宽、高、深");
  if (!cabinetCategory(f)) needs.push("柜体材质");
  if (f.cabinetMaterial === undefined && !f.mountMaterial) needs.push("安装板材质");
  if (!Number(f.thickness)) needs.push("料厚");
  return needs.length ? ["补全选型", "请先填写" + needs.join("、") + "。"] : null;
}

// Keep names, quote prices, notes and the current drawing out of the modelling dependencies.
function geometryKey(line: SelectionLine, f: Specs) {
  const items = Object.entries(f.catalogParts ?? {}).map(([group, rows]) =>
    [group, rows?.map(row => [row.id, row.version, row.perUnit])]);
  return JSON.stringify([line.key, line.revision, line.engineering?.version, line.engineering?.drawingRevision,
    line.engineering?.change?.state, f.model, f.series, f.variantCode, f.width, f.height, f.depth, f.baseHeight,
    f.frontDoor, f.doorHinge, f.doorLock, f.rearDoor, f.thickness, f.cabinetMaterial, f.cabinetGrade,
    f.material, f.mountMaterial, f.innerEquipment, f.structure, f.sheetStock, f.panelChoices, items]);
}

function useController(props: Props, pool: ScenePool) {
  const { quote, line, fields, active } = props;
  const [studioKey, setStudio] = useState(props.inbox ? line.key : "");
  const studio = studioKey === line.key && active;
  useEffect(() => { if (!studio) setStudio(""); }, [line.key, active]);
  const [layout, setLayout] = useState<Layout>("inline");
  const [options, set] = useState<Options>(initialView);
  const [free, setFree] = useState(false);
  const [viewer,connect]=useState<Viewer>();
  const [sharing,share]=useState<Viewer>();
  const tour=useTour(set,viewer,active);
  const orbit = useCallback(() => {
    setFree(true);
    tour.pause(true);
  }, [tour.pause]);
  function openShare() {
    if (!viewer) return;
    if (tour.step?.playing) tour.pause();
    else set(old=>({...old,spin:false}));
    share(viewer);
  }
  const [attempt, retry] = useState(0);
  const [result, receive] = useState<{key: string; pool: ScenePool; model?: SalesModel; error?: string}>();
  const prompt = guidance(fields);
  const key = !prompt ? JSON.stringify([quote, geometryKey(line, fields), attempt]) : "";
  const resolved = result?.pool === pool && result.key === key;
  const model = resolved ? result.model : undefined;
  const error = resolved ? result.error : undefined;
  const [sizing,measure]=useState("");
  const [axis,highlight]=useState<number>();
  const measuring=!!sizing&&sizing===line.key&&!active&&props.enabled&&isSalesAE(fields)&&!error;
  useEffect(()=>{if(!measuring&&sizing)measure("");},[measuring,sizing]);
  const visibleOptions=useMemo(()=>measuring?{...initialView,dimensions:true,measureAxis:axis}:options,[measuring,axis,options]);
  const show = active && !!model || measuring;
  const current = useRef(props);
  current.current = props;
  useEffect(() => {
    if (!props.enabled || !key || resolved) return;
    let stopped = false;
    const timer = window.setTimeout(() => {
      const input = current.current;
      pool.load(key, quote, line.key, line.revision, input.draft ? input.fields : undefined)
        .then(model => { if (!stopped) receive({key, pool, model}); })
        .catch(reason => {
          if (!stopped) receive({key, pool, error: reason instanceof Error ? reason.message : "三维资料暂不可用。"});
        });
    }, active ? 0 : 650);
    return () => { stopped = true; clearTimeout(timer); };
  }, [key, quote, line.key, line.revision, active, resolved, pool, props.enabled]);
  useLayoutEffect(() => {
    pool.pin(model);
    const saved = props.models?.get(key);
    setLayout("inline");
    set(saved?.options ?? initialView);
    share(undefined);
    setFree(!!saved?.orbit);
    return () => pool.pin();
  }, [model, pool]);
  useLayoutEffect(() => { if (!active) {setLayout("inline");share(undefined);} }, [active]);
  useEffect(() => {
    if (!active || !line.engineering || !key || sharing) return;
    // Recheck a linked task on return from the engineering workspace. A signature hit reuses the same object.
    const resume = () => { if (!document.hidden && layout === "inline") retry(n => n + 1); };
    document.addEventListener("visibilitychange", resume);
    return () => document.removeEventListener("visibilitychange", resume);
  }, [active, key, layout, line.engineering, sharing]);
  function view(direction: Direction, reset = false) {
    tour.cancel();
    setFree(false);
    set(old => ({ ...(reset ? initialView : old), direction, detail:undefined, still:false, spin:false,frame:old.frame+1 }));
  }
  function change(next: Partial<Options>) {
    tour.cancel();
    if (next.spin || next.detail) setFree(true);
    set(old => ({...old, spin:false, still:false, detail:undefined,...next}));
  }
  const configure = () => { setLayout("inline"); props.configure(); };
  return { quote, lines:props.lines, pool, proof:pool.shareProof(key), customer:props.customer, seller:props.seller, actor:props.actor, line, fields, draft: props.draft, active, drawing: props.drawing, configure, model, error, show, prompt, layout, setLayout,
    studio, setStudio, inbox:props.inbox, adopt:props.adopt, models: props.models, modelKey: key,
    keyFor:(f:Specs)=>JSON.stringify([quote,geometryKey(line,f),0]),
    openStudio:()=>{ change({spin:false}); setStudio(line.key); },
    measuring,measure,highlight,options:visibleOptions, change, view, free:free && !tour.step?.playing, orbit, viewer, connect, tour,
    sharing, openShare, closeShare:()=>share(undefined), retry: () => retry(n => n + 1) };
}
type Controller = ReturnType<typeof useController>;
const Context = createContext<Controller | null>(null);
const usePreview = () => useContext(Context)!;

export function useSizing(){
  const ctx=useContext(Context);
  if(!ctx)return;
  const box=ctx.model?.bounds;
  const outline=box&&!box.isEmpty()?[box.max.x-box.min.x,box.max.z-box.min.z,box.max.y-box.min.y].map(v=>Math.ceil(v-1e-5)).join(" × "):"";
  return {measuring:ctx.measuring,ready:!!ctx.model,outline,reason:ctx.prompt?.[1]||ctx.error,
    toggle:()=>ctx.measure(ctx.measuring?"":ctx.line.key),close:()=>ctx.measure(""),
    highlight:ctx.highlight};
}

export function SalesPreview(props: Props) {
  const [epoch, invalidate] = useState(0);
  const pool = useMemo(() => new ScenePool(), [props.quote, epoch]);
  useEffect(() => {
    const refresh = () => invalidate(n => n + 1);
    const off = onSnapshotClear(refresh);
    window.addEventListener(materialsChanged, refresh);
    return () => {
      window.removeEventListener(materialsChanged, refresh);
      off();
      pool.dispose();
    };
  }, [pool]);
  const value = useController(props, pool);
  return <Context.Provider value={value}>{props.children}</Context.Provider>;
}

function PreviewNotice() {
  const { prompt, error, retry, configure } = usePreview();
  return <div className="sp-notice" role="status">
    <Box size={29} strokeWidth={1.45}/>
    {prompt || error ? <>
      <strong>{prompt?.[0] || "暂时无法预览"}</strong><p>{prompt?.[1] || error}</p>
      <button onClick={error ? retry : configure}>{error ? "重新读取" : "返回选型"}</button>
    </> : <TimedLoad label="读取三维装配" />}
  </div>;
}

function ViewButtons() {
  const { options, free, view } = usePreview();
  return <div className="sp-faces" role="group" aria-label="模型视角">
    {faces.map(([dir, name]) => <button key={dir} aria-pressed={!free && options.direction === dir}
      onClick={() => view(dir)}>{name}</button>)}
  </div>;
}

function ShowActions() {
  const { setLayout, drawing } = usePreview();
  return <div className="sp-actions">
    <button disabled={!drawing} title={drawing ? "原图与模型并排查看" : "上传图纸后可对照"}
      onClick={() => setLayout("compare")}><Columns2/>图模对照</button>
    <button data-primary onClick={() => setLayout("show")}><MonitorPlay/>客户演示</button>
  </div>;
}

function surfaceFor(fields: Specs): Surface {
  if (/橘纹|桔纹/.test(fields.finish)) return "texture";
  if (/平光|高光|哑光/.test(fields.finish)) return "smooth";
  const material = cabinetCategory(fields);
  return material === "stainless" || material === "galvanized" ? material : "steel";
}

function Spread({ compact = false }: {compact?: boolean}) {
  const { options, change, view, free } = usePreview();
  const level = Math.round(100 * options.spread);
  function adjust(n: number) {
    if (n && !level && !free && options.direction === "front") view("home");
    change({spread:n/100, scrub:true, open:false});
  }
  return <section className={"sp-spread" + (compact ? " sp-mini" : "")}>
    <div className="sp-level"><h4>结构展开</h4><output>{level}%</output></div>
    <input type="range" min={0} max={100} value={level} aria-label="结构展开程度" aria-valuetext={level+"%"}
      style={{backgroundSize:level+"% 3px, 100% 3px"}} onChange={e => adjust(Number(e.target.value))}/>
    {!compact && <div className="sp-ticks">
      {([[0,"合拢"],[50,"分层"],[100,"展开"]] as const).map(([n,title]) =>
        <button key={n} onClick={() => {
          if (n && !level && !free && options.direction === "front") view("home");
          change({spread:n/100, scrub:false, open:false});
        }}>{title}</button>)}
    </div>}
  </section>;
}

const switches = [
  ["dimensions","智能尺寸",Ruler],["names","部件名称",Tags],["guides","装配引导线",Route],["spin","自动旋转",Orbit],
] as const;
function DisplaySettings({compact = false}: {compact?: boolean}) {
  const {options, change} = usePreview();
  return <div className={compact ? "sp-quick" : "sp-switches"} role="group" aria-label="展示设置">
    {switches.map(([key, text, Icon]) => {
      const on = options[key];
      return <button role="switch" aria-checked={on} aria-label={text} key={key}
        title={key === "guides" && !options.spread ? "结构展开时显示装配引导线" : text}
        onClick={() => change({[key]:!on})}>
        <Icon aria-hidden="true"/>{!compact && <><span>{text}</span><i aria-hidden="true"/></>}
      </button>;
    })}
  </div>;
}

export function SalesPreviewPanel() {
  const { fields, line, model, drawing, viewer, openShare, actor, quote, openStudio } = usePreview();
  if (!model) return <div className="sp-ui"><PreviewNotice/></div>;
  const hand = model.spec.model === "AE-202" ? "双开门" : model.spec.hinge === "left" ? "左单门" : "右单门";
  const material = cabinetCategory(fields) === "stainless" ? fields.cabinetGrade || fields.material || "不锈钢板" :
    cabinetLabel(cabinetCategory(fields)) || fields.material;
  return <div className="sp-ui sp-panel">
    <header>
      <strong title={line.name}>{line.name}</strong>
      <div className="sp-spec"><span>AE 箱 · {hand}</span><span>{material}</span></div>
      <small>{sizes(fields)}</small>
    </header>
    <div className="sp-actions-block">
      <ShowActions/>
      {!!actor&&<button className="sp-share-button" onClick={openStudio} aria-haspopup="dialog">
        <Columns2/>方案演示
      </button>}
      <button className="sp-share-button" onClick={openShare} disabled={!viewer} aria-haspopup="dialog">
        <Share2/><ExportStatus actor={actor} quote={quote} line={line.key}/>
      </button>
    </div>
    {!drawing && <p className="sp-tip">上传图纸后可并排核对原图。</p>}
    <section className="sp-views"><h4>观察视角</h4><ViewButtons/></section>
    <Spread/>
    <section className="sp-settings"><h4>展示设置</h4><DisplaySettings/></section>
    {model.missing.length > 0 && <details><summary>有 {model.missing.length} 项需核对</summary>
      <p>{model.missing.join("、")}</p></details>}
  </div>;
}

function DetailMenu() {
  const {viewer,options,change}=usePreview();
  const [open,toggle]=useState(false);
  const wrap=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!open)return;
    const outside=(e:Event)=>{if(!wrap.current?.contains(e.target as Node)) toggle(false);};
    const key=(e:KeyboardEvent)=>{
      if(e.key==="Escape"){e.preventDefault();e.stopPropagation();toggle(false);wrap.current?.querySelector("button")?.focus();}
    };
    document.addEventListener("pointerdown",outside);
    document.addEventListener("focusin",outside);
    document.addEventListener("keydown",key,true);
    return ()=>{
      document.removeEventListener("pointerdown",outside);
      document.removeEventListener("focusin",outside);
      document.removeEventListener("keydown",key,true);
    };
  },[open]);
  return <div ref={wrap} className="sp-detail">
    <button aria-expanded={open} aria-label="局部特写" title="局部特写" disabled={!viewer?.details.length}
      onClick={()=>toggle(v=>!v)}><ScanSearch/><span>特写</span><ChevronDown className="sp-caret"/></button>
    {open && <div className="sp-parts" role="group" aria-label="按部件特写">
      <h4>局部特写</h4>
      {viewer?.details.map(item=><button key={item.index} onClick={()=>{
        change({detail:item.name,frame:options.frame+1,clear:false});toggle(false);
      }}>{item.name}</button>)}
    </div>}
  </div>;
}

function ModelTools() {
  const { options, view, change, free, viewer, tour, openShare } = usePreview();
  const step=tour.step;
  return <div className="sp-dock">
    {step && <div className="sp-timeline">
      <small>{step.index+1} / {tour.total}</small>
      <span aria-live="polite">{tour.caption}</span>
      <div className="sp-stops">{Array.from({length:tour.total},(_,i)=>
        <button key={i} aria-label={"第 "+(i+1)+" 段"} data-at={i<=step.index} onClick={()=>tour.play(i)}/>)}</div>
      <button aria-label="从头播放" title="从头播放" onClick={()=>tour.play(0)}><Redo2/></button>
      <button aria-label="结束演示" title="结束演示" onClick={()=>view("home",true)}><X/></button>
    </div>}
    <div className="sp-mini-tools"><Spread compact/><DisplaySettings compact/></div>
    <div className="sp-tools" role="group" aria-label="展示工具">
      <button aria-pressed={options.open} aria-label={options.open ? "关门" : "开门"} title={options.open ? "关门" : "开门"}
        onClick={() => change({open:!options.open,spread:0,scrub:false})}>
        {options.open ? <DoorOpen/> : <DoorClosed/>}<span>{options.open?"关门":"开门"}</span>
      </button>
      <button aria-pressed={options.spread > 0} title={options.spread ? "合拢" : "分组展开至 75%"} onClick={() => {
        if (!options.spread && !free && options.direction === "front") view("home");
        change({spread:options.spread ? 0 : .75,open:false,scrub:false});
      }}><Layers/><span>爆炸图</span></button>
      <button aria-pressed={options.clear} title="透明透视" onClick={() => change({clear:!options.clear})}>
        <Eye/><span>透视</span>
      </button>
      <DetailMenu/>
      <button title={step?.playing?"暂停演示":step?"继续演示":"一键自动演示"} data-primary={!step || undefined}
        aria-label={step?.playing?"暂停演示":step?"继续演示":"自动演示"} disabled={!viewer}
        onClick={()=>step?.playing?tour.pause():tour.play(step?.index??0,!!step)}>
        {step?.playing?<Pause/>:<Play/>}<span>{step?.playing?"暂停":step?"继续":"自动演示"}</span>
      </button>
      <button className="sp-quick-share" onClick={openShare} disabled={!viewer} aria-label="分享给客户" title="分享给客户"><Share2/></button>
      <button title="恢复初始展示" onClick={() => view("home",true)}><RotateCcw/><span>复位</span></button>
    </div>
  </div>;
}

function ModelCanvas({model,visible}: {model: SalesModel; visible:boolean}) {
  const { options, fields, orbit, connect, tour, models, modelKey, measuring } = usePreview();
  const transient = useRef(false);
  transient.current = !!tour.step || measuring;
  const dimensions=useRef<HTMLCanvasElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const marks = useRef<SVGSVGElement>(null);
  const renderer = useRef<ReturnType<typeof createStage> | undefined>(undefined);
  const [lost, fail] = useState(false);
  const [focus, focusOn] = useState("");
  const [attempt, retry] = useState(0);
  const surface = surfaceFor(fields);
  useLayoutEffect(() => {
    const element = canvas.current!;
    const lostContext = (e: Event) => { e.preventDefault(); fail(true);connect(undefined); };
    element.addEventListener("webglcontextlost", lostContext);
    focusOn("");
    try {
      const saved = models?.get(modelKey);
      renderer.current = createStage(element,marks.current!,dimensions.current!,model,saved?.options ?? options,surface,orbit,focusOn);
      if (saved) renderer.current.resume(saved);
      connect(renderer.current);
    } catch { fail(true); }
    return () => {
      element.removeEventListener("webglcontextlost",lostContext);
      connect(undefined);
      const saved = !transient.current && renderer.current?.remember();
      if (saved && models && modelKey) {
        models.delete(modelKey);
        models.set(modelKey, saved);
        if (models.size > 16) models.delete(models.keys().next().value!);
      }
      renderer.current?.dispose();
      renderer.current = undefined;
    };
  }, [model,attempt,orbit,connect,models,modelKey]);
  useLayoutEffect(() => renderer.current?.change(options,surface,visible && !lost),
    [options,surface,visible,lost,model,attempt]);
  return <>
    <div className="sp-field">
      <canvas key={attempt} ref={canvas} aria-label="AE 箱三维模型，可拖动旋转，滚轮缩放，单击聚焦附件，双击聚焦板件"/>
      <svg ref={marks} className="sp-marks" aria-hidden="true"/>
      <canvas className="sp-dim-layer" ref={dimensions} aria-hidden="true"/>
      {focus && <button className="sp-unfocus" onClick={() => {tour.pause(true);renderer.current?.unfocus();}} title="退出聚焦">
        <span>{focus}</span><X aria-hidden="true"/></button>}
    </div>
    {lost && <div className="sp-notice" role="alert"><strong>三维显示暂不可用</strong><p>请检查浏览器的硬件加速。</p>
      <button onClick={() => { fail(false); retry(n => n + 1); }}>重新显示</button></div>}
  </>;
}

function Divider({ ratio, resize }: { ratio: number; resize: (v: number) => void }) {
  const set = (n: number) => resize(Math.max(30, Math.min(70, Math.round(n))));
  return <div className="sp-divider" role="separator" aria-label="调整原图和模型比例" aria-orientation="vertical"
    tabIndex={0} aria-valuemin={30} aria-valuemax={70} aria-valuenow={ratio}
    onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
    onPointerMove={e => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const rect = e.currentTarget.parentElement!.getBoundingClientRect();
      set(100 * (e.clientX - rect.left) / rect.width);
    }} onDoubleClick={() => set(50)}
    onKeyDown={e => {
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
        e.preventDefault();
        set(e.key === "Home" ? 30 : e.key === "End" ? 70 : ratio + (e.key === "ArrowRight" ? 2 : -2));
      }
    }} />;
}

export function SalesCanvas({ children }: {children: ReactNode}) {
  const { model, active, show, measuring, measure, prompt, setLayout, layout, configure, fields, line, viewer, sharing, closeShare, quote, actor, customer, seller, proof, lines, pool, studio, setStudio, keyFor, adopt, inbox } = usePreview();
  const [host] = useState(() => document.createElement("div"));
  const pane = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [ratio, resize] = useState(50);
  const [onPaper, paper] = useState(false);
  const [started, start] = useState<SalesModel>();
  const wide = layout !== "inline" && show;
  const compare = wide && layout === "compare";
  const presenting = wide && layout === "show";
  useLayoutEffect(() => { if (show) start(model); else if (model !== started) start(undefined); }, [show, model, started]);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    const container = pane.current!;
    host.className = "sp-host";
    if (!wide) { container.append(host); return () => host.remove(); }
    // Move one persistent portal. Resizing the PDF and WebGL viewport must not remount either viewer.
    modal.append(host);
    const origin = document.activeElement as HTMLElement | null;
    modal.showModal();
    close.current?.focus({preventScroll: true});
    const screen = stage.current!;
    const exit = () => { if (!document.fullscreenElement) setLayout("inline"); };
    if (presenting) {
      document.addEventListener("fullscreenchange", exit);
      if (!document.fullscreenElement && screen.requestFullscreen)
        void screen.requestFullscreen({ navigationUI: "hide" }).catch(() => { /* modal already fills the page */ });
    }
    return () => {
      document.removeEventListener("fullscreenchange", exit);
      if (document.fullscreenElement === screen) void document.exitFullscreen().catch(() => {});
      modal.close();
      host.remove();
      if (origin?.isConnected) origin.focus({preventScroll: true});
    };
  }, [host, wide, presenting, setLayout]);
  const back = () => { setLayout("inline"); paper(false); };
  return <>
    {studio && show && model && <StudioDialog key={line.key+":"+line.revision} ctx={{quote,actor,line,fields,pool,model,keyFor,adopt,inbox,exit:()=>setStudio("")}}/>}
    <div className="sp-place" ref={pane}/>
    <dialog ref={dialog} className="sp-wide" aria-label={presenting ? "客户演示" : "图模对照"}
      onCancel={e => { e.preventDefault(); back(); }}/>
    {createPortal(<div className="sp-viewport" data-mode={show ? layout : "drawing"} data-paper={compare && onPaper || undefined}>
      {compare && <div className="sp-ui sp-top">
        <strong><Columns2/>图模对照</strong><span>{line.name}</span>
        <div className="sp-switch">
          <button aria-pressed={onPaper} onClick={() => paper(true)}><FileText/>图纸</button>
          <button aria-pressed={!onPaper} onClick={() => paper(false)}><Box/>模型</button>
        </div>
        <button ref={close} onClick={back}><X/>退出</button>
      </div>}
      <div className="sp-split" style={compare ? { gridTemplateColumns: "minmax(0, " + ratio + "fr) 12px minmax(0, " + (100-ratio) + "fr)" } : undefined}>
        <div className="sp-paper" inert={show && !compare} aria-hidden={show && !compare}>{children}</div>
        {compare && <Divider ratio={ratio} resize={resize}/>}
        <div ref={stage} className="sp-stage sp-ui" aria-hidden={!show} inert={!show}>
          {model && (show || model === started) && <ModelCanvas model={model} visible={show&&!studio}/>}
          {measuring&&!model&&<div className="sp-stage-head">
            <strong role="status">{prompt?.[1]||"正在同步尺寸…"}</strong>
            <button type="button" onClick={()=>measure("")}><FileText/>返回图纸</button>
          </div>}
          {show && model && <>
            <div className="sp-stage-head">
              <div><strong>{presenting ? line.name : model!.spec.model + (model!.spec.model === "AE-202" ? " · 双门" : " · 单门")}</strong>
                {wide && <small>{sizes(fields)}</small>}</div>
              {measuring?<button type="button" onClick={()=>measure("")}><FileText/>返回图纸</button>:wide ? <ViewButtons/> : <ShowActions/>}
              {presenting && <button ref={close} onClick={back} aria-label="退出客户演示"><X/>退出</button>}
            </div>
            {!measuring&&<ModelTools/>}
            {sharing && sharing===viewer && <SalesShare model={model!} capture={viewer.capture} close={closeShare}
              source={{quote,line:line.key,revision:line.revision,proof,actor,customer,seller,fields,studio:viewer.showcase,
                collection:lines.map((row,index)=>{
                  const current=row.key===line.key;
                  const f=current?fields:row.fields;
                  const prompt=current?null:guidance(f);
                  return {key:row.key,index,label:row.name,revision:row.revision,fields:f,
                    blocked:prompt?prompt[0]:"",
                    async load(){
                      if(current)return {model:model!,proof};
                      const key=JSON.stringify([quote,geometryKey(row,f),0]);
                      const other=await pool.load(key,quote,row.key,row.revision);
                      return {model:other,proof:pool.shareProof(key)};
                    }};
                })}}/>}
            {presenting && <p className="sp-caption">{model!.missing.length ? "部分附件未展示 · 以确认图纸为准" : "效果示意 · 以确认图纸为准"}</p>}
            {!wide && <button className="sp-back" onClick={configure}><ChevronLeft/>返回选型</button>}
          </>}
        </div>
        {active && !model && <div className="sp-ui sp-compact-notice"><PreviewNotice/></div>}
      </div>
    </div>, host)}
  </>;
}

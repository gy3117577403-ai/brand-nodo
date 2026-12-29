import { duration, followTask, snapshot as taskSnapshot, subscribe } from "./work-progress";
import { useClock, WorkProgress } from "./task-center";
import * as Popover from "@radix-ui/react-popover";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { EngineeringBom, type EngineeringBomSource } from "./engineering-bom";
import { drawingReviews } from "./engineering-bom-summary";
import {IndexRail,MarkerLayer,type DeliveryActions,type Projection} from "./engineering-delivery";
import { ListTree, Check, ChevronDown, Download, FileArchive, FileText, Focus, History, Layers2, Minus, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { CabinetTakeoff } from "./engineering-cabinet-takeoff";
import { useProductionForms } from "./engineering-production";
import { hasPrintBook, isEngineeringPage } from "./engineering-print-book";
import { PrintBookDialog } from "./engineering-print-dialog";
import type { FormKind } from "./production-data";
import {
  generateCabinetDrawings, getCabinetDrawings, upgradeProjectLayout, type ModelProjectConfiguration, type CabinetDrawingLink, type CabinetDrawingSheet, type CabinetDrawingStatus,
  type CabinetDrawingVersion, type ModelProject,
} from "./engineering-api";
import { assetUrl } from "./price-library-api";
import { readDrawingFile, saveDrawingFile, type DrawingFormat } from "./engineering-drawing-file";
import { explain } from "./selection-api";
import "./engineering-cabinet-drawings.css";

const modes = [
  { value: "drawings", label: "本版图纸" },
  { value: "reference", label: "基础原图" },
  { value: "model", label: "本版三维" },
];
const categories = [
  { name: "装配与定位", includes: ["installation"] },
  { name: "自制件图", includes: ["component"] },
  { name: "柜体总装", includes: ["assembly"] },
  { name: "零件图", includes: ["formed", "weld"] },
  { name: "展开图", includes: ["flat"] },
  { name: "附表", includes: ["bom", "schedule"] },
];
const fit = { scale: 1, x: 0, y: 0 };
const drawingStates = {
  idle: "未归档图包", queued: "等待出图", running: "正在出图", failed: "出图失败", ready: "图包已归档", reference: "复用基础原图",
};
const archiveTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

function zoomed(view: typeof fit, multiplier: number, x = 0, y = 0) {
  const scale = Math.min(12, Math.max(1, view.scale * multiplier));
  if (scale === 1) return fit;
  const ratio = scale / view.scale;
  return { scale, x: x - (x - view.x) * ratio, y: y - (y - view.y) * ratio };
}

function DrawingSurface({ sheet, children, page, actions, local }: {
  sheet: Pick<CabinetDrawingSheet, "name" | "preview" | "hiddenPreview">;
  children?: ReactNode; page?: Projection; actions?: DeliveryActions; local?: boolean;
}) {
  const [view, setView] = useState(fit);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [lines, setLines] = useState<"off" | "loading" | "on" | "cached" | "failed">("off");
  const canvas = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; x: number; y: number } | null>(null);
  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    function wheel(event: WheelEvent) {
      if (!loaded || !node) return;
      event.preventDefault();
      const bounds = (paper.current ?? node).getBoundingClientRect();
      setView(before => zoomed(before, Math.exp(-Math.max(-120, Math.min(120, event.deltaY)) * .0028),
        event.clientX - bounds.left - bounds.width / 2, event.clientY - bounds.top - bounds.height / 2));
    }
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [loaded]);
  const preview = local ? sheet.preview : assetUrl(sheet.preview + (attempt ? "?retry=" + attempt : ""));

  const transform = "translate(" + view.x + "px, " + view.y + "px) scale(" + view.scale + ")";
  return <>
    {(children != null || sheet.hiddenPreview) && <header className="eng-draw-caption">
      {children}
      {sheet.hiddenPreview && <div className="eng-line-tools">
        {lines === "failed" && <span role="alert">隐藏线读取失败，请重新开启。</span>}
        {lines === "loading" && <span role="status">正在读取隐藏线…</span>}
        <button type="button" role="switch" className="eng-line-toggle" aria-checked={lines === "on"}
          disabled={!loaded || lines === "loading"} title="仅在预览中显示对面板件的开孔投影，DWG 内保留独立图层"
          onClick={() => setLines(lines === "on" ? "cached" : lines === "cached" ? "on" : "loading")}>
          显示隐藏线<i aria-hidden="true" />
        </button>
      </div>}
    </header>}
    <div className="eng-draw-surface">
    <div ref={canvas} className="eng-draw-canvas" role="region" aria-label={local ? "清单打印预览" : "图纸画布"} tabIndex={0}
      onKeyDown={event => {
        if (event.key === "Home") setView(fit);
        else if (event.key === "+" || event.key === "=") setView(before => zoomed(before, 1.25));
        else if (event.key === "-") setView(before => zoomed(before, .8));
        else return;
        event.preventDefault();
      }}
      onPointerDown={event => {
        if (!loaded || event.button !== 0) return;
        canvas.current?.setPointerCapture(event.pointerId);
        drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
      }}
      onPointerMove={event => {
        const before = drag.current;
        if (!before || before.pointer !== event.pointerId) return;
        const dx = event.clientX - before.x;
        const dy = event.clientY - before.y;
        drag.current = { ...before, x: event.clientX, y: event.clientY };
        setView(value => ({ ...value, x: value.x + dx, y: value.y + dy }));
      }}
      onLostPointerCapture={() => { drag.current = null; }}>
      <div ref={paper} className="eng-draw-paper">
        <img key={preview} src={preview} alt={sheet.name} draggable={false} hidden={!loaded || lines === "on"}
          onLoad={() => setLoaded(true)} onError={() => { setLoaded(false); setError(true); }}
          style={{ transform }} />
        {page && actions && loaded && <MarkerLayer actions={actions} page={page} transform={transform}/>}
        {sheet.hiddenPreview && lines !== "off" && lines !== "failed" &&
          <img src={assetUrl(sheet.hiddenPreview)} alt={sheet.name + "（含隐藏线）"} draggable={false}
            hidden={lines !== "on"} style={{ transform }} onLoad={() => setLines("on")} onError={() => setLines("failed")} />}
      </div>
      {!loaded && !error && <span role="status">正在读取矢量图纸…</span>}
      {error && <div role="alert" className="eng-draw-load-error">
        <span>图纸预览暂时无法读取。</span>
        <Button type="button" size="sm" variant="secondary" onClick={() => { setError(false); setAttempt(value => value + 1); }}>重试</Button>
      </div>}
    </div>
    <div className="eng-draw-zoom" aria-label="图纸查看工具">
      <Button type="button" size="sm" variant="secondary" aria-label="缩小图纸" disabled={!loaded || view.scale <= 1}
        onClick={() => setView(before => zoomed(before, .8))}><Minus size={14} aria-hidden="true" /></Button>
      <strong>{Math.round(view.scale * 100)}%</strong>
      <Button type="button" size="sm" variant="secondary" aria-label="放大图纸" disabled={!loaded || view.scale >= 12}
        onClick={() => setView(before => zoomed(before, 1.25))}><Plus size={14} aria-hidden="true" /></Button>
      <Button type="button" size="sm" variant="secondary" disabled={!loaded} onClick={() => setView(fit)}>
        <Focus size={14} aria-hidden="true" />适应窗口
      </Button>
    </div>
    </div>
  </>;
}

function DrawingVersions({ project, label, revision, versions, disabled, onRevision }: {
  project: ModelProject;
  label: string;
  revision: number;
  versions: CabinetDrawingVersion[];
  disabled: boolean;
  onRevision: (value: string) => void;
}) {
  return <Popover.Root>
    <Popover.Trigger asChild><Button size="sm" type="button" variant="secondary"
      aria-label="图纸与版本" className="eng-draw-version-trigger" disabled={disabled || !versions.length}>
      <History size={15} aria-hidden="true" />图纸与版本
      <span className="eng-draw-revision">{label}</span><ChevronDown size={13} aria-hidden="true" />
    </Button></Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="arc-workbench-theme eng-theme eng-draw-versions" align="start" sideOffset={6}
        collisionPadding={12} aria-label="图纸与版本">
        <header><strong>{project.name}</strong><small>{project.detail}</small></header>
        <div className="eng-draw-version-list">
          {versions.map(item => <Popover.Close asChild key={item.revision}>
            <button type="button" aria-pressed={item.revision === revision}
              onClick={() => onRevision(String(item.revision))}>
              <span className="eng-draw-version-main">
                <strong>V{String(item.revision).padStart(2, "0")}</strong>
                <small>{item.current ? "当前" : "历史"}</small>
              </span>
              <span className="eng-draw-version-meta">
                <span data-state={item.state}>{item.state === "idle" && item.hasTakeoff ? "仅有展开与取量"
                  : drawingStates[item.state]}{item.sheetCount > 0 && " · " + item.sheetCount + " 张"}</span>
                {item.archivedAt && <time dateTime={item.archivedAt}>{archiveTime.format(new Date(item.archivedAt))}</time>}
              </span>
              {item.revision === revision && <Check size={15} aria-hidden="true" />}
            </button>
          </Popover.Close>)}
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

function DrawingProgressLabel({ view, requesting }: { view: CabinetDrawingStatus; requesting: boolean }) {
  const { items } = useSyncExternalStore(subscribe, taskSnapshot);
  const job = !requesting && view.jobId ? items.find(item => item.id === view.jobId) : undefined;
  useClock(true);
  const percent = requesting ? 0 : Math.max(view.progress, job?.percent ?? 0);
  const [started, setStarted] = useState(Date.now);
  useEffect(() => {
    if (job) setStarted(previous => Math.min(previous, Date.now() - job.elapsed * 1000));
  }, [job]);
  const elapsed = (Date.now() - started) / 1000;
  const stage = requesting ? "提交出图" : view.state === "queued" ? "排队出图" : "出图中";
  return <>{stage} {percent}% · {duration(elapsed)}</>;
}

type Transfer = { format: DrawingFormat; url: string; phase: "fetching" | "sent" | "failed"; message: string };

function DrawingDownloads({ sheet, downloads, label }: { sheet?: CabinetDrawingSheet; downloads: CabinetDrawingLink[]; label: string }) {
  const [state, setState] = useState<Transfer | null>(null);
  const [showLink, setShowLink] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); active.current = null; }, []);
  useEffect(() => {
    if (state?.phase !== "sent" || showLink) return;
    const timer = window.setTimeout(() => setState(null), 8500);
    return () => window.clearTimeout(timer);
  }, [state, showLink]);

  async function download(url: string, format: DrawingFormat) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 90_000);
    setShowLink(false);
    setState({ format, url, phase: "fetching", message: "正在获取 " + label + " " + format + "…" });
    try {
      const { file, name } = await readDrawingFile(assetUrl(url), format, controller.signal);
      if (active.current !== controller) return;
      controller.signal.throwIfAborted();
      saveDrawingFile(file, name);
      setState({ format, url, phase: "sent", message: "已发起下载 · " + name });
    } catch (error) {
      if (active.current !== controller) return;
      const message = controller.signal.aborted ? "下载超时，请重试。" : error instanceof TypeError
        ? "网络异常，未能下载文件。" : error instanceof Error ? error.message : "下载失败，请重试。";
      setState({ format, url, phase: "failed", message });
    } finally {
      window.clearTimeout(timeout);
      if (active.current === controller) active.current = null;
    }
  }

  const bundle = downloads.find(item => item.url.endsWith("/bundle.zip"));
  const groups = [
    { name: "当前图纸", links: sheet?.cut ? [{ name: "当前切割轮廓", url: sheet.cut, format: "DXF" }] : [] },
    { name: "本版成果", links: downloads.filter(item => item !== bundle)
      .map(item => ({ ...item, format: item.url.split(".").at(-1)?.toUpperCase() })) },
  ];
  if (!sheet && !downloads.length) return null;
  const busy = state?.phase === "fetching";
  const currentFiles: { format: DrawingFormat; url: string }[] = [];
  const pdf=sheet?.pdf??(sheet?.category==="installation"
    ? downloads.find(item=>item.url===sheet.dwg.replace(/\.dwg$/,".pdf"))?.url : undefined);
  if (pdf) currentFiles.push({ format: "PDF", url: pdf });
  if (sheet) currentFiles.push({ format: "DWG", url: sheet.dwg });
  return <div className="eng-file-actions" data-pdf={pdf ? "" : undefined}>
    {currentFiles.map(({ format, url }) => <Button key={format} type="button" size="sm" variant="secondary" disabled={busy}
      aria-label={"下载当前 " + format} title={["下载当前 " + format, sheet?.name, sheet?.code, label].filter(Boolean).join(" · ")}
      onClick={() => void download(url, format)}>
      <Download size={14} aria-hidden="true" /><span className="eng-file-prefix">下载当前</span> {format}
    </Button>)}
    {bundle && <Button type="button" size="sm" className="eng-primary-action" disabled={busy}
      aria-label="下载整包 ZIP" onClick={() => void download(bundle.url, "ZIP")} title={label + " 全部图纸及配套文件"}>
      <FileArchive size={14} aria-hidden="true" /><span className="eng-file-prefix">下载整包</span> ZIP
    </Button>}
    {groups.some(group => group.links.length) && <Popover.Root>
      <Popover.Trigger asChild><Button size="sm" type="button" variant="secondary" aria-label="更多下载" title="更多下载">
        更多<ChevronDown size={12} aria-hidden="true" />
      </Button></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="arc-workbench-theme eng-theme eng-draw-downloads" align="end" sideOffset={6}
          collisionPadding={12} aria-label="更多下载">
          {groups.map(group => group.links.length > 0 && <div key={group.name} role="group" aria-label={group.name}>
            <div className="eng-draw-download-heading"><span>{group.name}</span><span>{label}</span></div>
            {group.links.map(item => <Popover.Close asChild key={item.url}>
              {item.format === "PDF"
                ? <button type="button" disabled={busy} onClick={() => void download(item.url, "PDF")}>
                  <span>{item.name}</span><small>PDF</small>
                </button>
                : <a href={assetUrl(item.url)} download><span>{item.name}</span><small>{item.format}</small></a>}
            </Popover.Close>)}
          </div>)}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>}
    {state && <div className="eng-draw-transfer" data-phase={state.phase}>
      <div>
        <span role={state.phase === "failed" ? "alert" : "status"}>{state.message}</span>
        {state.phase === "failed" && <button type="button" onClick={() => void download(state.url, state.format)}>重试</button>}
        {!busy && <button type="button" aria-expanded={showLink} onClick={() => setShowLink(!showLink)}>下载帮助</button>}
        <button type="button" aria-label={busy ? "取消下载" : "关闭下载提示"} onClick={() => {
          active.current?.abort(); active.current = null; setState(null);
        }}><X size={14} aria-hidden="true" /></button>
      </div>
      {showLink && <section>
        <p>未收到文件？可用<a href={assetUrl(state.url)}>原链接下载</a>，或在已登录 NODO 的浏览器中打开以下地址。</p>
        <input aria-label="本版下载地址" readOnly value={new URL(assetUrl(state.url), location.href).href}
          onFocus={event => event.currentTarget.select()} onClick={event => event.currentTarget.select()} />
      </section>}
    </div>}
  </div>;
}

export function CabinetDrawings({ project, revision, workspace, label, historical, draftGeometry, pendingDraft,
  model, disabled, onRevision, onViewArchive, go, restore, onRestore, snapshot, bomSource, onArchive, onUpgrade }: {
  onUpgrade?:(next:ModelProjectConfiguration)=>void;
  bomSource: EngineeringBomSource;
  onArchive?: () => void;
  snapshot?:import('./bom-data').Sheet;
  go:DeliveryActions["go"]; restore?:{no:string;key:string};onRestore:(no:string,key:string)=>void;
  project: ModelProject; revision: number; workspace: boolean; label: string;
  historical: boolean; draftGeometry: boolean; pendingDraft: boolean; model: ReactNode; disabled: boolean;
  onRevision: (value: string) => void;
  onViewArchive?: () => void;
}) {
  const [tab, setTab] = useState("drawings");
  const [active,pick]=useState(restore?.no??"");
  const [bill,setBill]=useState<"engineering"|"review">();
  const billTrigger=useRef<HTMLButtonElement>(null);
  const [confirmUpgrade,confirm]=useState(false);
  const [upgrading,setUpgrading]=useState(false);
  const [upgradeError,upgradeFailure]=useState("");
  const upgradePending=useRef(false);
  const [listOpen,display]=useState(true);
  const [paperTab, setPaperTab] = useState("drawings");
  const [loadedView, setView] = useState<CabinetDrawingStatus | null>(null);
  const submitting = useRef(false);
  const directory = useRef<HTMLElement>(null);
  const [error, setError] = useState("");
  const [requesting, setRequesting] = useState(false);
  const [refresh, reload] = useState(0);
  const [chosen, choose] = useState<Record<string, string>>({});
  const signal = useRef<AbortSignal | null>(null);
  const task = project.id;
  const production = tab === "production";
  const forms = useProductionForms(task, revision, workspace, production, !draftGeometry && revision > 0);
  const view = !draftGeometry && loadedView?.revision === revision ? loadedView : null;
  useEffect(()=>{
    const archive=bomSource.archive;
    if(archive && view && !draftGeometry && archive.task===task && archive.revision===view.revision)
      archive.view=view.state==="ready" ? view : undefined;
  },[bomSource.archive,view,draftGeometry,task]);
  const notified = useRef(false);
  useEffect(() => {
    if (view?.state !== "ready" || notified.current || !onArchive) return;
    notified.current = true;
    onArchive();
  }, [view?.state, onArchive]);
  useEffect(() => {
    submitting.current = false;
    setRequesting(false);
    setError("");
    if (draftGeometry) return;
    const controller = new AbortController();
    signal.current = controller.signal;
    let timer: number | undefined;
    async function read() {
      try {
        const next = await getCabinetDrawings(task, revision, workspace, controller.signal);
        if (controller.signal.aborted) return;
        setView(next);
        setError("");
        if (next.state === "queued" || next.state === "running") followTask(next.jobId, controller.signal, read);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(explain(cause));
          if (cause instanceof TypeError) timer = window.setTimeout(read, 4200);
        }
      }
    }
    void read();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [task, revision, workspace, draftGeometry, refresh]);

  async function generate() {
    const active = signal.current;
    if (!active || active.aborted || submitting.current || !canGenerate) return;
    submitting.current = true;
    pickTab("drawings");
    setRequesting(true);
    setError("");
    try {
      const next = await generateCabinetDrawings(task, revision, workspace, active);
      if (!active.aborted) {
        setRequesting(false);
        setView(next);
        reload(count => count + 1);
      }
    } catch (cause) {
      if (!active.aborted) {
        submitting.current = false;
        setRequesting(false);
        setError(explain(cause));
      }
    }
  }

  const measuring = tab === "takeoff";
  const modeling = tab === "model" && !draftGeometry;
  const showingPaper = !measuring && !modeling;
  const reference = paperTab === "reference" && !draftGeometry;
  const sheets = (reference ? view?.base?.sheets : view?.sheets) ?? [];
  const engineeringSheets = sheets.filter(isEngineeringPage);
  const groups = [
    { name: "工程图", rows: engineeringSheets },
    ...categories.map(group => ({
      name: group.name,
      rows: sheets.filter(sheet => !isEngineeringPage(sheet) && group.includes.includes(sheet.category)),
    })),
  ];
  const paperKey = revision + ":" + paperTab;
  const data=view?.delivery;
  const reviews=useMemo(()=>data&&drawingReviews(data,snapshot,bomSource.revision),[data,snapshot,bomSource.revision]);
  const assemblySheet=view?.sheets.find(sheet=>sheet.category==="installation"&&sheet.code==="AZ-01");
  const chosenKey = chosen[paperKey] ?? (reference ? undefined
    : restore?.key ?? assemblySheet?.key ?? engineeringSheets[0]?.key ?? data?.pages?.[0]?.key);
  const current = sheets.find(sheet => sheet.key === chosenKey) ?? sheets[0];
  const page=reference?undefined:data?.pages?.find(p=>p.key===current?.key);
  const backPage=data?.pages?.find(p=>p.nos.includes(active));
  const actions:DeliveryActions|undefined=data&&view?{data,active,sheets:view.sheets,pick:no=>{pick(no);display(true);},
    go:(mode,id,face)=>{onRestore(active,current?.key??"");go(mode,id,face);},
    open:(key,no)=>{setTab("drawings");setPaperTab("drawings");display(true);
      choose(before=>({...before,[revision+":drawings"]:key}));pick(no);}
  }:undefined;
  const running = view?.state === "running" || view?.state === "queued" || requesting;
  const failure = !running && view?.state === "failed" && !view.cancelled ? view.message : "";
  const reuse = view?.state === "reference";
  const base = view?.base;
  const version = view?.versions?.find(item => item.revision === revision);
  const archived = view?.state === "ready" || reuse;
  const block = draftGeometry ? "草稿需先保存修订或完成销售审批"
    : !view ? (error ? "请重新读取图纸状态" : "正在读取图纸状态")
    : archived || running ? ""
    : historical ? "历史修订只读，请切换至当前版本"
    : pendingDraft ? "保存修订或完成审批后可出图"
    : disabled ? "正在切换或保存修订"
    : view.generationBlock || (!view.engineAvailable ? "完整 CAD 出图资源尚未配置"
      : !view.canGenerate ? "当前修订暂不可出图" : "");
  const canGenerate = !block && !running && !!view?.canGenerate && (view.state === "idle" || view.state === "failed");

  const canUpgrade=!!onUpgrade && !!view?.layoutUpgrade && view.state==="ready"
    && !historical && !draftGeometry && !pendingDraft && !disabled && !running;
  async function upgrade() {
    const active=signal.current;
    if(!active || active.aborted || !canUpgrade || !onUpgrade || upgradePending.current)return;
    upgradePending.current=true;
    setUpgrading(true);
    upgradeFailure("");
    try {
      const next=await upgradeProjectLayout(task,revision,active);
      if(active.aborted)return;
      if(next.project.id!==task || !next.activeRevision || next.activeRevision<=revision ||
        !next.previews.some(item=>item.revision===next.activeRevision))throw new Error("新版修订未返回，请重新读取工程。");
      onUpgrade(next);
    } catch(cause) {
      if(!active.aborted)upgradeFailure(explain(cause));
    } finally {
      upgradePending.current=false;
      if(!active.aborted)setUpgrading(false);
    }
  }

  function showOutput() {
    const first = assemblySheet ?? view?.sheets.find(isEngineeringPage) ?? view?.sheets[0];
    if (!first) return;
    pickTab("drawings");
    pick("");
    choose(before => ({ ...before, [revision + ":drawings"]: first.key }));
    requestAnimationFrame(() => directory.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus());
  }

  function pickTab(value: string) {
    setTab(value);
    if (value === "drawings" || value === "reference") setPaperTab(value);
  }

  function showForm(kind: FormKind) {
    pick("");
    forms.choose(kind);
    setTab("production");
    setPaperTab("drawings");
  }

  return <section className="eng-drawings" aria-label="本版出图" onKeyDown={e=>{if(!bill&&!confirmUpgrade&&e.key==="Escape"&&active){pick("");e.stopPropagation();}}}>
    <div className="eng-draw-toolbar">
      <div className="eng-draw-tabs">
        {!draftGeometry && <DrawingVersions project={project} label={label} revision={revision}
          versions={loadedView?.versions ?? []} disabled={disabled||upgrading} onRevision={onRevision} />}
        <SegmentedControl options={draftGeometry ? modes.slice(0, 1) : modes} value={measuring ? "" : production ? "drawings" : tab}
          onValueChange={pickTab} label="出图视图" />
        {reuse && showingPaper && !reference && !production && <span className="eng-draw-origin">复用基础原图</span>}
        {!current && showingPaper && !reference && <Button type="button" variant={production ? "secondary" : "ghost"} size="sm"
          aria-pressed={production} onClick={() => production ? pickTab("drawings") : showForm(forms.kind)}>生产清单</Button>}
        {data&&<Button type="button" ref={billTrigger} variant="ghost" size="sm" aria-haspopup="dialog" onClick={()=>setBill("engineering")}><ListTree size={15}/>BOM 清单</Button>}
        {reviews?.label&&<button type="button" className="ae-review-link" onClick={()=>setBill("review")}>{reviews.label}</button>}
        {!production && !data&&!reference && showingPaper && view?.state === "ready" && <span className="eng-draw-origin">工程核对版</span>}
      </div>
      <div className="eng-draw-actions">
        {onViewArchive && <Button type="button" size="sm" variant="secondary" onClick={onViewArchive}>查看已归档图纸</Button>}
        <Button type="button" size="sm" variant={measuring ? "secondary" : "ghost"} aria-pressed={measuring}
          onClick={() => pickTab(measuring ? paperTab : "takeoff")}><Layers2 size={14} aria-hidden="true" />取量</Button>
        {showingPaper && !reference && !production && view && hasPrintBook(view) &&
          <PrintBookDialog task={task} workspace={workspace} view={view} Surface={DrawingSurface} />}
        {production ? forms.toolbar : <DrawingDownloads key={[task, revision, tab, current?.preview].join(":")} label={label} sheet={showingPaper ? current : undefined}
          downloads={showingPaper && reference ? [] : view?.downloads ?? []} />}
        {canUpgrade && <Button type="button" size="sm" variant="secondary" disabled={upgrading}
          onClick={()=>{upgradeFailure("");confirm(true);}}>新版出图</Button>}
        {block && !error && <small className="eng-draw-note" role="status">{block}</small>}
        <Button type="button" size="sm" className="eng-primary-action eng-draw-submit"
          title={block || label + (archived ? " · 查看本版出图成果" : running ? " · 出图处理中" : " · 生成本版图纸")}
          disabled={archived ? disabled || !view?.sheets.length : !canGenerate} aria-busy={running}
          onClick={() => archived ? showOutput() : void generate()}>
          <FileText size={14} aria-hidden="true" />
          {running && view ? <DrawingProgressLabel view={view} requesting={requesting} />
            : archived ? "查看出图" : view?.state === "failed" || (error && canGenerate) ? "重试出图" : "生成本版图纸"}
        </Button>
      </div>
    </div>
    {confirmUpgrade&&<Dialog open onOpenChange={open=>{if(!upgrading)confirm(open);}}>
      <DialogContent className="arc-workbench-theme eng-theme eng-config-dialog" title="按新版格式出图" closeLabel="取消新版出图"
        description={project.name+" · "+label}>
        <p>沿用当前模型、开孔和配置，生成新修订的图纸与 BOM。原 {label} 图纸和模型保留。</p>
        {upgrading&&<WorkProgress label="创建出图修订"/>}
        {upgradeError&&<p role="alert" className="eng-config-error">{upgradeError}</p>}
        <div className="eng-config-dialog-actions">
          <Button type="button" size="sm" variant="secondary" disabled={upgrading} onClick={()=>confirm(false)}>取消</Button>
          <Button type="button" size="sm" variant="primary" disabled={!canUpgrade||upgrading} loading={upgrading}
            onClick={()=>void upgrade()}>确认新版出图</Button>
        </div>
      </DialogContent>
    </Dialog>}
    {(error || failure) && <div className="eng-cabinet-message" role="alert">
      <span>{error || failure}</span>
      {error && <Button type="button" size="sm" variant="secondary" onClick={() => reload(value => value + 1)}>重新读取</Button>}
    </div>}
    {actions&&view&&bill&&<Dialog open onOpenChange={open=>{if(!open)setBill(undefined);}}>
      <EngineeringBom sheet={snapshot} source={bomSource} preview={false} trigger={billTrigger}
        archive={view} actions={actions} review={bill==="review"} close={()=>setBill(undefined)}/>
    </Dialog>}
    {measuring && <CabinetTakeoff key={revision + ":" + draftGeometry} task={task} workspace={workspace || draftGeometry}
      revision={revision} label={label} draft={pendingDraft} />}
    {modeling && <section className="eng-draw-model" aria-label="本版三维">{model}</section>}
    {current || production ? <div className="eng-draw-layout" data-rail={!production&&!!page&&listOpen} hidden={!showingPaper}>
        <nav ref={directory} className="eng-draw-directory" aria-label="图纸目录">
          {!reference && forms.directory(production, showForm)}
          {groups.map(({ name, rows }) => rows.length > 0 && <div key={name} role="group" aria-label={name}>
            <h3>{name}<small>{rows.length}</small></h3>
            {rows.map(sheet => <button type="button" key={sheet.key}
              title={sheet.code ? sheet.name + " · " + sheet.code : sheet.name}
              aria-pressed={!production && sheet.key === current?.key} onClick={() => {
                if (production) setTab("drawings");
                pick("");choose(before => ({ ...before, [paperKey]: sheet.key }));
              }}>
              <FileText size={14} aria-hidden="true" />
              <span>{sheet.name.replace('（图纸版）','')}
                {(sheet.pdf || sheet.category==="installation") && sheet.code && <small aria-hidden="true">{sheet.code}</small>}
              </span>
            </button>)}
          </div>)}
        </nav>
        <div className="eng-draw-workspace">
          {production && !forms.preview ? <header className="eng-draw-caption">{forms.caption}</header>
          : production ? <DrawingSurface key={forms.kind} sheet={{ name: forms.title, preview: forms.preview }} local>
            {forms.caption}
          </DrawingSurface> : current && <DrawingSurface key={current.preview} sheet={current} actions={actions} page={page}>
            <div><h3>{current.name}</h3>
              <p>{[current.code, label, current.paper, current.scale && "比例 " + current.scale,
                (reference || reuse) && base?.label].filter(Boolean).join(" · ")}</p>
            </div>
            {page&&<Button type="button" size="sm" variant="ghost" aria-pressed={listOpen} onClick={()=>display(!listOpen)}><ListTree size={14}/>{listOpen?"收起明细":"装配明细"}</Button>}
            {!page&&active&&!reference&&actions&&backPage&&<Button type="button" size="sm" variant="ghost" onClick={()=>actions.open(backPage.key,active)}>返回装配图</Button>}
            {(reference || reuse) && base && <small>{[base.dimensions.width, base.dimensions.height, base.dimensions.depth].join(" × ")} mm</small>}
          </DrawingSurface>}
          {!production && pendingDraft && !reference && <small className="eng-draw-note">图纸对应已保存的 {label}。</small>}
        </div>
        {!production&&actions&&page&&showingPaper&&listOpen&&<IndexRail actions={actions} page={page}/>}
      </div> : showingPaper && <div className="eng-draw-empty">
        <FileText size={28} aria-hidden="true" />
        <h3>{draftGeometry ? "草稿三维" : reference && view ? "基础原图暂不可用" : running ? "正在生成本版图纸"
          : view?.cancelled ? "已取消排队" : view?.state === "failed" ? "本版出图未完成" : view ? "本版未归档图包" : error ? "图纸读取失败" : "正在读取图纸"}</h3>
        {running && !reference && <WorkProgress title="出图进度" id={requesting ? undefined : view?.jobId}
          label={requesting ? "提交出图请求" : view?.message || "准备 CAD 出图参数"} value={requesting ? 0 : view?.progress} />}
        {!view && !draftGeometry && !running && !reference && !error && <WorkProgress label="读取工程图和清单" delayed />}
        {draftGeometry && <p>草稿可查看取量。保存本地配置或完成销售审批后，按生效修订出图。</p>}
        {!running && !reference && view?.state === "idle" && <p>{version?.hasTakeoff ? "可查看本版已归档的展开与取量。"
          : canGenerate && snapshot ? label+" · "+snapshot.rows.filter(row=>!row.depth).length+" 项选料，同步生成装配图、加工图和物料清单。"
          : canGenerate ? "将从已归档的 " + label + " 生成总装、零件和展开图。"
            : "可查看本版三维和基础原图。"}</p>}
        {!reference && view?.state === "idle" && version?.hasTakeoff && <Button type="button" size="sm" variant="secondary"
          onClick={() => pickTab("takeoff")}>查看已归档展开</Button>}
      </div>}
  </section>;
}

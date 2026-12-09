import * as Popover from "@radix-ui/react-popover";
import { ChevronDown, Download, FileText, Focus, Layers2, Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { CabinetTakeoff } from "./engineering-cabinet-takeoff";
import {
  generateCabinetDrawings, getCabinetDrawings, type CabinetDrawingLink, type CabinetDrawingSheet, type CabinetDrawingStatus,
} from "./engineering-api";
import { assetUrl } from "./price-library-api";
import { explain } from "./selection-api";
import "./engineering-cabinet-drawings.css";

const modes = [
  { value: "drawings", label: "本版图纸" },
  { value: "reference", label: "基础原图" },
];
const categories = [
  { name: "总装图", includes: ["assembly"] },
  { name: "零件图", includes: ["formed", "weld"] },
  { name: "展开图", includes: ["flat"] },
  { name: "附表", includes: ["bom", "schedule"] },
];
const fit = { scale: 1, x: 0, y: 0 };

function zoomed(view: typeof fit, multiplier: number, x = 0, y = 0) {
  const scale = Math.min(12, Math.max(1, view.scale * multiplier));
  if (scale === 1) return fit;
  const ratio = scale / view.scale;
  return { scale, x: x - (x - view.x) * ratio, y: y - (y - view.y) * ratio };
}

function DrawingSurface({ sheet }: { sheet: CabinetDrawingSheet }) {
  const [view, setView] = useState(fit);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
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
  const preview = assetUrl(sheet.preview + (attempt ? "?retry=" + attempt : ""));

  return <div className="eng-draw-surface">
    <div ref={canvas} className="eng-draw-canvas" role="region" aria-label="图纸画布" tabIndex={0}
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
        <img src={preview} alt={sheet.name} draggable={false} hidden={!loaded}
          onLoad={() => setLoaded(true)} onError={() => { setLoaded(false); setError(true); }}
          style={{ transform: "translate(" + view.x + "px, " + view.y + "px) scale(" + view.scale + ")" }} />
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
  </div>;
}

function DrawingDownloads({ sheet, downloads }: { sheet: CabinetDrawingSheet; downloads: CabinetDrawingLink[] }) {
  const links = [
    { name: "当前图纸", url: sheet.dwg, format: "DWG" },
    ...(sheet.cut ? [{ name: "当前切割轮廓", url: sheet.cut, format: "DXF" }] : []),
    ...downloads.map(item => ({ ...item, format: item.url.split(".").at(-1)?.toUpperCase() })),
  ];
  return <Popover.Root>
    <Popover.Trigger asChild><Button size="sm" type="button" variant="secondary">
      <Download size={14} aria-hidden="true" />下载<ChevronDown size={12} aria-hidden="true" />
    </Button></Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="arc-workbench-theme eng-theme eng-draw-downloads" align="end" sideOffset={6}
        collisionPadding={12} aria-label="下载图纸">
        {links.map(item => <Popover.Close asChild key={item.url}>
          <a href={assetUrl(item.url)} download><span>{item.name}</span><small>{item.format}</small></a>
        </Popover.Close>)}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

export function CabinetDrawings({ task, revision, workspace, label, historical, draftGeometry, pendingDraft }: {
  task: string; revision: number; workspace: boolean; label: string;
  historical: boolean; draftGeometry: boolean; pendingDraft: boolean;
}) {
  const [tab, setTab] = useState("drawings");
  const [view, setView] = useState<CabinetDrawingStatus | null>(null);
  const [error, setError] = useState("");
  const [requesting, setRequesting] = useState(false);
  const [refresh, reload] = useState(0);
  const [chosen, choose] = useState("");
  const signal = useRef<AbortSignal | null>(null);
  useEffect(() => {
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
        if (next.state === "queued" || next.state === "running") timer = window.setTimeout(read, 1500);
      } catch (cause) {
        if (!controller.signal.aborted) setError(explain(cause));
      }
    }
    void read();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [task, revision, workspace, draftGeometry, refresh]);

  async function generate() {
    const active = signal.current;
    if (!active || requesting) return;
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
        setRequesting(false);
        setError(explain(cause));
      }
    }
  }

  const reference = tab === "reference";
  const measuring = tab === "takeoff";
  const sheets = reference ? view?.base?.sheets : view?.sheets;
  const current = measuring ? undefined : sheets?.find(sheet => sheet.key === chosen) ?? sheets?.[0];
  const running = view?.state === "running" || view?.state === "queued" || requesting;
  const reuse = view?.state === "reference" && !reference;
  const base = view?.base;
  const canGenerate = !reference && !measuring && view?.canGenerate && !running &&
    (view.state === "idle" || view.state === "failed");

  function pickTab(value: string) {
    setTab(value);
    choose("");
  }

  return <section className="eng-drawings" aria-label="本版出图">
    <div className="eng-draw-toolbar">
      <div className="eng-draw-tabs">
        <SegmentedControl options={draftGeometry ? modes.slice(0, 1) : modes} value={measuring ? "" : tab}
          onValueChange={pickTab} label="图纸来源" />
        {reuse && <span className="eng-draw-origin">复用基础原图</span>}
        {!reference && !measuring && view?.state === "ready" && <span className="eng-draw-origin">工程核对版</span>}
      </div>
      <div className="eng-draw-actions">
        <Button type="button" size="sm" variant={measuring ? "secondary" : "ghost"} aria-pressed={measuring}
          onClick={() => pickTab(measuring ? "drawings" : "takeoff")}><Layers2 size={14} aria-hidden="true" />取量</Button>
        {current && <DrawingDownloads sheet={current} downloads={reference ? [] : view?.downloads ?? []} />}
        {canGenerate && <Button type="button" size="sm" className="eng-primary-action" onClick={() => void generate()}>
          <FileText size={14} aria-hidden="true" />{view.state === "failed" ? "重试出图" : "生成本版图纸"}
        </Button>}
      </div>
    </div>
    {error && <div className="eng-cabinet-message" role="alert">
      <span>{error}</span>
      <Button type="button" size="sm" variant="secondary" onClick={() => reload(value => value + 1)}>重新读取</Button>
    </div>}
    {measuring ? <CabinetTakeoff task={task} workspace={workspace || draftGeometry} revision={revision}
      label={label} draft={pendingDraft} />
      : current && sheets ? <div className="eng-draw-layout">
        <nav className="eng-draw-directory" aria-label="图纸目录">
          {categories.map(group => {
            const rows = sheets.filter(sheet => group.includes.includes(sheet.category));
            return rows.length > 0 && <div key={group.name} role="group" aria-label={group.name}>
              <h3>{group.name}<small>{rows.length}</small></h3>
              {rows.map(sheet => <button type="button" key={sheet.key} title={sheet.name}
                aria-pressed={sheet.key === current.key} onClick={() => choose(sheet.key)}>
                <FileText size={14} aria-hidden="true" /><span>{sheet.name}</span>
              </button>)}
            </div>;
          })}
        </nav>
        <div className="eng-draw-workspace">
          <header className="eng-draw-caption">
            <div><h3>{current.name}</h3><p>{[current.code, reference || reuse ? base?.label : label].filter(Boolean).join(" · ")}</p></div>
            <small>{[(reference || reuse) && base
              ? [base.dimensions.width, base.dimensions.height, base.dimensions.depth].join(" × ") + " mm" : "",
              "横版 A4"].filter(Boolean).join(" · ")}</small>
          </header>
          <DrawingSurface key={current.preview} sheet={current} />
          {pendingDraft && !reference && <small className="eng-draw-note">图纸对应已保存的 {label}。</small>}
        </div>
      </div> : <div className="eng-draw-empty">
        <FileText size={28} aria-hidden="true" />
        <h3>{draftGeometry ? "草稿三维" : reference && view ? "基础原图暂不可用" : running ? "正在生成本版图纸"
          : view?.state === "failed" ? "本版出图未完成" : view ? "本版未归档图包" : "正在读取图纸"}</h3>
        {running && !reference && <>
          <progress value={view?.progress || undefined} max={100} aria-label="出图进度" />
          <p role="status">{view?.message || "准备 CAD 出图参数。"}</p>
        </>}
        {draftGeometry && <p>草稿可查看取量。保存本地配置或完成销售审批后，按生效修订出图。</p>}
        {!reference && view?.state === "failed" && <p role="alert">{view.message}</p>}
        {!reference && view?.state === "idle" && <p>{historical ? "可查看本版已归档的展开与取量。"
          : view.canGenerate ? "将从已归档的 " + label + " 生成总装、零件和展开图。"
            : "当前修订可查看基础原图和已有取量。"}</p>}
        {!reference && view?.state === "idle" && historical && <Button type="button" size="sm" variant="secondary"
          onClick={() => pickTab("takeoff")}>查看已归档展开</Button>}
        {!reference && !historical && view?.state === "idle" && !view.engineAvailable && <p>完整 CAD 出图资源尚未配置。</p>}
      </div>}
  </section>;
}

import { ArrowLeft, ArrowUpRight, Box, FileText } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "./arc/button/button";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Textarea } from "./arc/textarea/textarea";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { actOnEngineering, configurationChangeLabel, engineeringTaskReference, getCabinetConfiguration,
  getEngineeringQueue, hingeName, hinges, initializeCabinet, submitCabinetChange,
  type CabinetBoard, type CabinetConfiguration, type CabinetDimensions, type CabinetFace, type CabinetHole,
  type CabinetModel, type CabinetPart, type CabinetPreview, type CabinetStock, type DoorHinge,
  type EngineeringTask, type SheetKey } from "./engineering-api";
import { CabinetHolePanel, useCabinetHoleEditor } from "./engineering-cabinet-holes";
import { CabinetParts } from "./engineering-cabinet-parts";
import { CabinetBoardList, resolveDraftBoards, SheetStockDialog } from "./engineering-cabinet-stock";
import { CabinetTakeoff } from "./engineering-cabinet-takeoff";
import { MeshViewport } from "./price-model-viewer";
import { explain } from "./selection-api";
import "./engineering-cabinet.css";

const dimensionFields = [
  ["width", "宽"], ["height", "高"], ["depth", "深"],
] as const;
const previewStates = {
  queued: "等待计算", running: "正在生成", ready: "已归档", failed: "生成失败",
};
const revisionLabel = (revision: number) => "V" + String(revision).padStart(2, "0");
const inProgress = (preview?: CabinetPreview) => preview?.state === "queued" || preview?.state === "running";
const modelModes = [{ value: "cabinet", label: "整柜" }, { value: "holes", label: "板面开孔" }, { value: "takeoff", label: "同版取量" }];
const noFaces: CabinetFace[] = [];

export function canOpenCabinet(task: EngineeringTask) {
  return task.assignedToMe && task.specs.kind === "cabinet" && ["AE-101", "AE-202"].includes(String(task.specs.model).trim().toUpperCase())
    && (task.state === "working" || task.state === "done" || task.state === "superseded");
}

async function getCabinetProjects(signal: AbortSignal) {
  const queue = await getEngineeringQueue(signal);
  return queue.tasks.filter(task => canOpenCabinet(task) && task.state !== "superseded");
}

function cabinetProjectLabel(task: EngineeringTask) {
  const reference = [task.name, task.quoteCode, "明细 " + String(task.lineNumber).padStart(2, "0")];
  if (task.customer) reference.push(task.customer);
  return reference.join(" · ");
}

export function cabinetHref(task?: string) {
  const address = new URL(location.pathname, location.origin);
  address.searchParams.set("view", task ? "models" : "dashboard");
  if (task) address.searchParams.set("cabinetTask", task);
  const filter = new URLSearchParams(location.search).get("reviewStatus");
  if (filter) address.searchParams.set("reviewStatus", filter);
  return address.href;
}

export function CabinetEntry({ catalogHref, navigate }: {
  catalogHref: string;
  navigate: (href: string, replace?: boolean) => boolean;
}) {
  const [entries, setEntries] = useState<EngineeringTask[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const request = new AbortController();
    async function read() {
      try {
        const projects = await getCabinetProjects(request.signal);
        if (request.signal.aborted) return;
        if (projects.length === 1 && navigate(cabinetHref(projects[0].id), true)) return;
        setEntries(projects);
      } catch (cause) {
        if (!request.signal.aborted) setError(explain(cause));
      }
    }
    void read();
    return () => request.abort();
  }, [attempt, navigate]);

  return <section className="engineering-card eng-cabinet-start" aria-labelledby="engineering-entry-title">
    <h1 id="engineering-entry-title" ref={heading} tabIndex={-1}>工程配置</h1>
    {error ? <div className="eng-cabinet-message" role="alert">
      <span>{error}</span><Button type="button" variant="secondary" size="sm"
        onClick={() => { setError(""); retry(value => value + 1); }}>重新读取</Button>
    </div> : entries ? entries.length ? <ul className="eng-cabinet-entries" aria-label="可打开的工程">
      {entries.map(task => <li key={task.id}><a href={cabinetHref(task.id)}>
        <Box size={17} aria-hidden="true" />
        <span><strong>{task.name}</strong><small>{engineeringTaskReference(task)}{task.customer && " · " + task.customer}</small></span>
        <small>{task.state === "working" ? "处理中" : "已核对"}</small>
        <ArrowUpRight size={15} aria-hidden="true" />
      </a></li>)}
    </ul> : <p role="status">暂无可打开的工程。接收 AE-101 或 AE-202 明细后，可从这里进入核对。</p>
      : <p role="status">正在查找你的工程…</p>}
    <div>
      <a className="eng-cabinet-link" href={cabinetHref()}><ArrowLeft size={15} aria-hidden="true" />返回技术待办</a>
      <a className="eng-cabinet-link" href={catalogHref}>查看价格库模型<ArrowUpRight size={15} aria-hidden="true" /></a>
    </div>
  </section>;
}

type Draft = {
  model: CabinetModel;
  doorHinge: DoorHinge;
  dimensions: Record<keyof CabinetDimensions, string>;
  sheetStock: CabinetStock;
  parts: CabinetPart[];
  holes: CabinetHole[];
  reason: string;
};
const cabinetModels = [{ value: "AE-101", label: "AE-101 · 单开门" }, { value: "AE-202", label: "AE-202 · 双开门" }];
const specTabs = [{ value: "spec", label: "基础规格" }, { value: "stock", label: "用料" }];

export function CabinetWorkspace({ taskId, navigate, onDrawing, specTab, onSpecTab }: {
  taskId: string;
  navigate: (href: string) => boolean;
  onDrawing: (task: EngineeringTask, opener: HTMLButtonElement) => void;
  specTab: string;
  onSpecTab: (value: string) => void;
}) {
  const [configuration, setConfiguration] = useState<CabinetConfiguration | null>(null);
  const [projects, setProjects] = useState<EngineeringTask[] | null>(null);
  const [projectError, setProjectError] = useState("");
  const [projectRead, reloadProjects] = useState(0);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [selectedRevision, selectRevision] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [modelMode, setModelMode] = useState("cabinet");
  const [geometryFaces, setGeometryFaces] = useState<{ url: string; faces: CabinetFace[] } | null>(null);
  const [doorsOpen, setDoorsOpen] = useState(false);
  const [inspectDoor, setInspectDoor] = useState(0);
  const [selectedPart, setSelectedPart] = useState<string | null>(null);
  const [stockDetail, setStockDetail] = useState<{ board: CabinetBoard; key: SheetKey; opener: HTMLButtonElement } | null>(null);
  const [action, setAction] = useState<"change" | "complete" | null>(null);
  const [conclusion, setConclusion] = useState("");
  const [actionError, setActionError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const task = configuration?.task;
  const current = configuration?.previews.find(preview => preview.revision === configuration.activeRevision);
  const selected = configuration?.previews.find(preview => preview.revision === (selectedRevision ?? current?.revision));
  const source = configuration?.source;
  const spec = selected ?? source;
  const change = task?.change;
  const waitingApproval = change?.state === "pending" || change?.state === "applying";
  const historical = Boolean(task?.state === "superseded" || (selected && selected.revision !== current?.revision));
  const busy = submitting || inProgress(current);
  const canRequest = Boolean(configuration?.editable && !historical && !waitingApproval && !busy);
  const takeoffMode = modelMode === "takeoff" && selected?.doorHinge !== "right";
  const holeMode = modelMode === "holes";
  const visibleFaces = selected?.meshUrl && geometryFaces?.url === selected.meshUrl ? geometryFaces.faces : noFaces;
  const holes = draft?.holes ?? selected?.holes ?? [];
  const items = draft?.parts ?? selected?.parts ?? configuration?.sourceParts ?? [];
  const canEditHoles = Boolean(draft && canRequest && selected?.state === "ready");
  const holeEditor = useCabinetHoleEditor({ faces: visibleFaces, holes, editable: canEditHoles,
    onChange: next => { setDraft(previous => previous && { ...previous, holes: next }); } });
  const receiveFaces = useCallback((url: string, faces: CabinetFace[]) => setGeometryFaces({ url, faces }), []);
  const chooseMeshPart = useCallback((id: string | null) => setSelectedPart(id), []);
  const meshParts = selected?.state === "ready" ? (selected.parts ?? []).flatMap(item => item.partId ? [item.partId] : []) : [];

  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const request = new AbortController();
    void getCabinetProjects(request.signal).then(
      entries => { if (!request.signal.aborted) setProjects(entries); },
      cause => { if (!request.signal.aborted) setProjectError(explain(cause)); },
    );
    return () => request.abort();
  }, [projectRead]);
  useEffect(() => {
    if (draft) return;
    const onFocus = () => setRefresh(value => value + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [Boolean(draft)]);
  useEffect(() => {
    const request = new AbortController();
    let timer: number | undefined;
    async function read() {
      try {
        const view = await getCabinetConfiguration(taskId, request.signal);
        if (request.signal.aborted) return;
        setConfiguration(view);
        setError("");
        if (inProgress(view.previews[0]) || view.task.change?.state === "applying") timer = window.setTimeout(read, 1400);
        else if (view.task.change?.state === "pending") timer = window.setTimeout(read, 4000);
      } catch (cause) {
        if (!request.signal.aborted) setError(explain(cause));
      }
    }
    void read();
    return () => { request.abort(); window.clearTimeout(timer); };
  }, [taskId, refresh]);

  function edit(patch: Partial<Draft>) {
    setDraft(previous => previous && { ...previous, ...patch });
  }

  function startChange() {
    if (!configuration || !source || !canRequest || draft) return;
    const returned = configuration.returnedDraft;
    const initial = returned ?? {
      ...source, parts: current?.parts ?? configuration.sourceParts, holes: current?.holes ?? [], reason: "",
    };
    setDraft({
      model: initial.model, doorHinge: initial.doorHinge, sheetStock: { ...initial.sheetStock },
      dimensions: { width: String(initial.dimensions.width), height: String(initial.dimensions.height),
        depth: String(initial.dimensions.depth) },
      parts: initial.parts, holes: initial.holes, reason: initial.reason,
    });
    setError("");
  }

  function discard() {
    if (!window.confirm("放弃本次未送审的修改？")) return;
    setDraft(null);
    holeEditor.reset();
    setError("");
  }

  function requestReview() {
    if (holeEditor.draft) {
      setModelMode("holes");
      holeEditor.remindDraft();
      return;
    }
    setActionError("");
    setAction("change");
  }

  async function initialize() {
    setSubmitting(true);
    setError("");
    try {
      setConfiguration(await initializeCabinet(taskId));
      selectRevision(null);
      setRefresh(value => value + 1);
    } catch (cause) { setError(explain(cause)); }
    finally { setSubmitting(false); }
  }

  async function saveReview() {
    if (!task || !action || submitting) return;
    setSubmitting(true);
    setActionError("");
    try {
      if (action === "change" && draft) {
        const { model, doorHinge, dimensions, sheetStock, parts, holes: newHoles, reason } = draft;
        const next = await submitCabinetChange(taskId, {
          model, doorHinge, sheetStock, reason,
          dimensions: { width: Number(dimensions.width), depth: Number(dimensions.depth), height: Number(dimensions.height) },
          parts: parts.map(({ id, kind, version, perUnit, placement }) => ({ id, kind, version, perUnit, placement })),
          holes: newHoles, version: task.version, baseRevision: configuration?.activeRevision ?? null,
        });
        setConfiguration(next);
        setDraft(null);
      }
      if (action === "complete") {
        await actOnEngineering(task, "complete", conclusion);
        setConclusion("");
      }
      setAction(null);
      setRefresh(value => value + 1);
    } catch (cause) { setActionError(explain(cause)); }
    finally { setSubmitting(false); }
  }

  function openTask(next: string) {
    if (next === taskId) return;
    if (draft && !window.confirm("切换会放弃当前未送审的修改，继续吗？")) return;
    navigate(cabinetHref(next));
  }

  function openRevision(value: string) {
    holeEditor.reset();
    setSelectedPart(null);
    setDoorsOpen(false);
    setInspectDoor(0);
    selectRevision(value === "source" ? null : Number(value));
  }

  const projectId = configuration?.drawingVersions.find(version => !version.historical)?.id ?? taskId;
  const projectOptions = (projects ?? []).map(project => ({ value: project.id, label: cabinetProjectLabel(project) }));
  if (task && !projectOptions.some(option => option.value === projectId)) {
    projectOptions.unshift({ value: projectId, label: cabinetProjectLabel(task) });
  }
  const primary = task && [...task.drawings, ...task.supplements].find(file => file.id === task.originalFileId);
  const workerHint = configuration?.worker === "unconfigured" ? "尚未配置 CAD 计算进程。"
    : configuration?.worker === "offline" ? "CAD 计算进程离线。" : "";
  const viewerHint = configuration && !configuration.viewerAvailable ? "三维查看器未配置。" : "";
  const boardRows = draft ? resolveDraftBoards(draft.sheetStock, draft.model === "AE-202") : spec?.boards ?? [];
  const badDimensions = Boolean(draft && Object.values(draft.dimensions).some(value => !(Number(value) > 0)));
  const revisionOptions = configuration?.previews.map(preview => ({
    value: String(preview.revision), label: revisionLabel(preview.revision),
  })) ?? [];
  if (configuration && !current) revisionOptions.unshift({ value: "source", label: "交接配置" });
  const notice = change && !historical ? configurationChangeLabel[change.state] : "";
  const displayedMode = modelMode === "takeoff" && !takeoffMode ? "cabinet" : modelMode;
  const showGenerate = Boolean(configuration?.editable && !historical && !draft && !waitingApproval
    && (!current || current.state === "failed"));
  const retry = <Button variant="secondary" size="sm" onClick={() => setRefresh(value => value + 1)}>重新读取</Button>;

  const workflow = !historical && task && <div className="eng-config-workflow">
    {notice && <div className="eng-config-notice" role="status">
      <strong>{notice}</strong>
      {change?.decisionNote && <small>{change.decisionNote}</small>}
      {configuration?.changeError && <small>{configuration.changeError}</small>}
    </div>}
    {error && <div className="eng-cabinet-message" role="alert"><span>{error}</span>{retry}</div>}
    {draft ? <div className="eng-config-actions">
      <Button variant="secondary" size="sm" onClick={discard} disabled={submitting}>取消变更</Button>
      <Button variant="primary" size="sm" className="eng-primary-action" onClick={requestReview}
        disabled={submitting || badDimensions || (draft.model === "AE-101" && !draft.doorHinge)}>保存并送审</Button>
    </div> : <>
      {showGenerate && <Button variant="secondary" size="sm" onClick={() => void initialize()}
        disabled={Boolean(workerHint || viewerHint || busy || source?.model === "AE-101" && !source.doorHinge)}>
        {current?.state === "failed" ? "重新生成三维" : "生成核对三维"}
      </Button>}
      {canRequest && <div className="eng-config-actions">
        <Button variant="secondary" size="sm" onClick={startChange}>{configuration?.returnedDraft ? "修改变更" : "申请变更"}</Button>
        {change?.state !== "failed" && <Button variant="primary" size="sm" className="eng-primary-action" onClick={() => {
          setConclusion(""); setActionError(""); setAction("complete");
        }}>完成核对</Button>}
      </div>}
    </>}
  </div>;

  return <div className="eng-cabinet">
    <header className="eng-cabinet-header" aria-label="工程工具栏">
      <div className="eng-cabinet-project">
        <h1 className={task ? "sr-only" : undefined} ref={heading} tabIndex={-1}>{task?.name ?? "工程核对"}</h1>
        {task && <Select className="eng-cabinet-control" label="工程选择" value={projectId}
          options={projectOptions} disabled={projects === null || submitting} onValueChange={openTask} />}
      </div>
      {configuration && task && <div className="eng-cabinet-tools">
        <Select className="eng-cabinet-control" label="客户图版" value={taskId} disabled={submitting}
          options={configuration.drawingVersions.map(version => ({
            value: version.id, label: version.label + (version.historical ? " · 历史" : ""),
          }))} onValueChange={openTask} />
        <Select className="eng-cabinet-control" label="工程修订" value={selected ? String(selected.revision) : "source"}
          disabled={Boolean(draft) || submitting || revisionOptions.length <= 1}
          options={revisionOptions} onValueChange={openRevision} />
        <Button className="eng-cabinet-original" variant="secondary" size="sm"
          title={primary?.name ?? task.original.name} onClick={event => onDrawing(task, event.currentTarget)}>
          <FileText size={15} aria-hidden="true" />查看 {task.drawingRevision} 原图
        </Button>
      </div>}
      {projectError && <div className="eng-cabinet-project-error" role="status">
        <span>工程清单读取失败。{projectError}</span>
        <Button variant="secondary" size="sm" onClick={() => { setProjectError(""); reloadProjects(x => x + 1); }}>重新读取</Button>
      </div>}
    </header>
    {!configuration || !task || !spec ? <section className="engineering-card eng-cabinet-loading" role={error ? "alert" : "status"}>
      <span>{error || "正在读取交接配置…"}</span>{error && retry}
    </section> : <div className="engineering-model-layout eng-cabinet-columns">
      {takeoffMode ? null : <div className="eng-cabinet-side">
        {holeMode ? <CabinetHolePanel editor={holeEditor} faces={visibleFaces} holes={holes}
          editable={canEditHoles} busy={Boolean(busy)}
          message={selected?.message || workerHint || viewerHint}
          onRemove={id => edit({ holes: holes.filter(hole => hole.id !== id) })} />
        : <>
          <section className="engineering-card eng-cabinet-spec" aria-label="基础规格和用料">
            <SegmentedControl label="核对资料" options={specTabs} value={specTab} onValueChange={onSpecTab} fullWidth />
            {historical && <small className="eng-config-note">历史只读</small>}
            {specTab === "spec" ? <div className="eng-config-basics">
              {draft ? <>
                <Select label="柜型" value={draft.model} options={cabinetModels} onValueChange={value => edit({
                  model: value as CabinetModel, doorHinge: value === "AE-101" ? draft.doorHinge : "",
                })} />
                {draft.model === "AE-101" && <Select label="单开门方向" value={draft.doorHinge}
                  placeholder="选择铰链位置" options={hinges} onValueChange={value => edit({ doorHinge: value as DoorHinge })} />}
              </> : <strong className="eng-config-model">{spec.model} · {spec.model === "AE-202" ? "双开门" : hingeName(spec.doorHinge)}</strong>}
              <div className="eng-config-caption"><strong>外形尺寸</strong><small>mm</small></div>
              {draft ? <div className="eng-cabinet-fields">
                {dimensionFields.map(([key, label]) => <Input key={key} label={label} type="number" step="any"
                  min={1} max={10000} value={draft.dimensions[key]}
                  onChange={event => edit({ dimensions: { ...draft.dimensions, [key]: event.target.value } })} />)}
              </div> : <dl className="eng-config-dimensions">
                {dimensionFields.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{spec.dimensions[key]}</dd></div>)}
              </dl>}
            </div> : <div className="eng-config-stock">
              {draft && <Button variant="secondary" size="sm" onClick={event => {
                const body = draft.sheetStock.body;
                const wrap = boardRows.find(board => board.key === "wrap");
                if (wrap) setStockDetail({ board: { ...wrap, ...body, name: "箱体分组" }, key: "body", opener: event.currentTarget });
              }}>调整箱体用料</Button>}
              <CabinetBoardList boards={boardRows} onOpen={(board, opener) => setStockDetail({ board, key: board.key, opener })} />
            </div>}
          </section>
          <CabinetParts items={items} standard={selected?.standardParts ?? task.parts.standard} editing={Boolean(draft)}
            canRequest={canRequest} disabled={submitting} meshParts={meshParts} selectedPart={selectedPart}
            onSelect={part => { setSelectedPart(part); setDoorsOpen(true); setInspectDoor(value => value + 1); }}
            onRequest={startChange} onChange={parts => edit({ parts })} />
        </>}
        {workflow}
      </div>}
      <section className="engineering-card eng-cabinet-model" data-mode={displayedMode} aria-labelledby="engineering-viewport-title">
        <header className="eng-cabinet-model-header">
          <div>
            <h2 id="engineering-viewport-title">{takeoffMode ? "展开与取量" : "整柜三维"}</h2>
            <p>{dimensionFields.map(([key]) => spec.dimensions[key]).join(" × ") + " mm"}</p>
          </div>
          <div className="eng-cabinet-model-state">
            {selected?.state === "ready" && <SegmentedControl label="工程视图"
              options={modelModes.filter(option => option.value !== "takeoff" || selected.doorHinge !== "right")}
              value={displayedMode} onValueChange={setModelMode} />}
            <span role="status" className="eng-cabinet-state" data-state={selected?.state}>
              {selected ? previewStates[selected.state] : "待生成"}
            </span>
          </div>
        </header>
        {takeoffMode && selected?.state === "ready" ? <CabinetTakeoff key={selected.revision}
          task={task.id} revision={selected.revision} label={revisionLabel(selected.revision)} draft={Boolean(draft)} />
        : <MeshViewport key={selected?.meshUrl ?? "empty"} name={task.name + " " + task.drawingRevision}
          doorsOpen={doorsOpen} onToggleDoors={() => setDoorsOpen(open => !open)} inspectDoor={inspectDoor}
          selectedPart={selectedPart && meshParts.includes(selectedPart) ? selectedPart : null}
          onPartPick={chooseMeshPart} onFaces={receiveFaces} drillView={holeMode ? holeEditor.drillView : undefined}
          meshUrl={configuration.viewerAvailable ? selected?.meshUrl ?? null : null}
          emptyLabel={selected?.message || (busy ? "正在生成核对三维" : workerHint || viewerHint ||
            (spec.model === "AE-101" && !spec.doorHinge ? "请销售确认单开门方向" : "暂无归档三维"))} />}
        {takeoffMode && workflow}
      </section>
    </div>}
    {stockDetail && <SheetStockDialog key={stockDetail.key} board={stockDetail.board} editable={Boolean(draft)} catalog
      choice={draft?.sheetStock[stockDetail.key]} onClose={() => setStockDetail(null)}
      onCloseFocus={event => { event.preventDefault(); stockDetail.opener.focus({ preventScroll: true }); }}
      restore={draft?.sheetStock[stockDetail.key] && stockDetail.key !== "body" ? () => {
        const sheetStock = { ...draft.sheetStock };
        delete sheetStock[stockDetail.key];
        edit({ sheetStock });
        setStockDetail(null);
      } : undefined}
      onApply={choice => {
        if (draft) edit({ sheetStock: { ...draft.sheetStock, [stockDetail.key]: choice } });
        setStockDetail(null);
      }} />}
    <Dialog open={Boolean(action)} onOpenChange={open => { if (!open && !submitting) setAction(null); }}>
      <DialogContent className="arc-workbench-theme eng-theme eng-config-dialog"
        title={action === "change" ? "送销售审批" : "完成技术核对"}>
        <div className="eng-config-dialog-body">
          {action === "change" && draft
            ? <Textarea label="变更原因" value={draft.reason} maxLength={1600}
                onChange={event => edit({ reason: event.target.value })} />
            : <Textarea label="核对结论" value={conclusion} maxLength={1600}
                onChange={event => setConclusion(event.target.value)} />}
          {actionError && <p role="alert" className="eng-config-error">{actionError}</p>}
        </div>
        <div className="eng-config-dialog-actions">
          <Button variant="secondary" size="sm" disabled={submitting} onClick={() => setAction(null)}>取消</Button>
          <Button variant="primary" size="sm" className="eng-primary-action" loading={submitting}
            disabled={submitting || !(action === "change" ? draft?.reason : conclusion)?.trim()}
            onClick={() => void saveReview()}>{action === "change" ? "确认送审" : "保存结论"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}

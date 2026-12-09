import { ArrowLeft, ArrowUpRight, Box, FileText } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "./arc/button/button";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { engineeringTaskReference, generateCabinetPreview, getCabinetConfiguration, getEngineeringQueue,
  type CabinetConfiguration, type CabinetDimensions, type CabinetFace, type CabinetHole,
  type CabinetPart, type CabinetPreview, type EngineeringTask } from "./engineering-api";
import { CabinetHolePanel, useCabinetHoleEditor } from "./engineering-cabinet-holes";
import { CabinetParts } from "./engineering-cabinet-parts";
import { CabinetTakeoff } from "./engineering-cabinet-takeoff";
import { MeshViewport } from "./price-model-viewer";
import { explain } from "./selection-api";
import "./engineering-cabinet.css";

const dimensionFields = [
  ["width", "柜宽"], ["depth", "柜深"], ["height", "柜高"],
] as const;
const previewStates = {
  queued: "等待计算", running: "正在生成", ready: "已归档", failed: "生成失败",
};
const revisionLabel = (revision: number) => "V" + String(revision).padStart(2, "0");
const inProgress = (preview?: CabinetPreview) => preview?.state === "queued" || preview?.state === "running";
const modelModes = [{ value: "cabinet", label: "整柜" }, { value: "holes", label: "板面开孔" }, { value: "takeoff", label: "同版取量" }];
const noFaces: CabinetFace[] = [];

export function canOpenCabinet(task: EngineeringTask) {
  return task.assignedToMe && task.specs.kind === "cabinet" && String(task.specs.model).trim().toUpperCase() === "AE-202"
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
    </ul> : <p role="status">暂无可打开的工程。接收 AE-202 明细后，可从这里进入工程配置。</p>
      : <p role="status">正在查找你的工程…</p>}
    <div>
      <a className="eng-cabinet-link" href={cabinetHref()}><ArrowLeft size={15} aria-hidden="true" />返回技术待办</a>
      <a className="eng-cabinet-link" href={catalogHref}>查看价格库模型<ArrowUpRight size={15} aria-hidden="true" /></a>
    </div>
  </section>;
}

export function CabinetWorkspace({ taskId, navigate, onDrawing }: {
  taskId: string;
  navigate: (href: string) => boolean;
  onDrawing: (task: EngineeringTask, opener: HTMLButtonElement) => void;
}) {
  const [configuration, setConfiguration] = useState<CabinetConfiguration | null>(null);
  const [projects, setProjects] = useState<EngineeringTask[] | null>(null);
  const [projectError, setProjectError] = useState("");
  const [projectRead, reloadProjects] = useState(0);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [selectedRevision, selectRevision] = useState(0);
  const [edited, setEdited] = useState<Partial<Record<keyof CabinetDimensions, string>>>({});
  const [editedParts, setEditedParts] = useState<CabinetPart[] | null>(null);
  const [holeEdit, setHoleEdit] = useState<{ baseRevision: number; holes: CabinetHole[] } | null>(null);
  const [modelMode, setModelMode] = useState("cabinet");
  const holeMode = modelMode === "holes";
  const takeoffMode = modelMode === "takeoff";
  const [geometryFaces, setGeometryFaces] = useState<{ url: string; faces: CabinetFace[] } | null>(null);
  const [doorsOpen, setDoorsOpen] = useState(false);
  const [inspectDoor, setInspectDoor] = useState(0);
  const [selectedPart, setSelectedPart] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const current = configuration?.previews[0];
  const selected = configuration?.previews.find(preview => preview.revision === selectedRevision) ?? current;
  const working = inProgress(current);
  const pastRevision = Boolean(selected && current && selected.revision !== current.revision);
  const editable = Boolean(configuration?.editable && !pastRevision);
  const trialBusy = working || submitting;
  const latestReady = configuration?.previews.find(preview => preview.state === "ready");
  const shownMesh = holeMode && editable && selected?.state === "failed" ? latestReady : selected;
  const visibleFaces = shownMesh?.meshUrl && shownMesh.meshUrl === geometryFaces?.url ? geometryFaces.faces : noFaces;
  const holes = (editable ? holeEdit?.holes ?? current?.holes : selected?.holes) ?? [];
  const changeHoles = (next: CabinetHole[]) => setHoleEdit(previous => ({
    baseRevision: previous?.baseRevision ?? current?.revision ?? 0, holes: next,
  }));
  const holeEditor = useCabinetHoleEditor({ faces: visibleFaces, holes, editable: editable && !trialBusy, onChange: changeHoles });
  const preserveTrial = Boolean(holeEditor.draft || holeEdit);
  const receiveFaces = useCallback((url: string, faces: CabinetFace[]) => setGeometryFaces({ url, faces }), []);
  const items = editable ? editedParts ?? current?.parts ?? configuration?.sourceParts ?? [] : selected?.parts ?? [];
  const meshParts = selected?.state === "ready" ? (selected.parts ?? []).flatMap(item => item.partId ? [item.partId] : []) : [];
  const chooseMeshPart = useCallback((id: string | null) => setSelectedPart(id), []);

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
    if (preserveTrial) return;
    const onFocus = () => setRefresh(value => value + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [preserveTrial]);
  useEffect(() => {
    const request = new AbortController();
    let timer: number | undefined;
    async function read() {
      try {
        const view = await getCabinetConfiguration(taskId, request.signal);
        if (request.signal.aborted) return;
        setConfiguration(view);
        setError("");
        if (inProgress(view.previews[0])) timer = window.setTimeout(read, 1100);
      } catch (cause) {
        if (!request.signal.aborted) setError(explain(cause));
      }
    }
    void read();
    return () => { request.abort(); window.clearTimeout(timer); };
  }, [taskId, refresh]);

  const dimensions = current?.dimensions ?? configuration?.source.dimensions;
  function fieldValue(key: keyof CabinetDimensions) {
    return edited[key] ?? (dimensions ? String(dimensions[key]) : "");
  }

  async function generate(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!editable || submitting || working) return;
    if (holeEditor.draft) {
      setModelMode("holes");
      holeEditor.remindDraft();
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const requested = { width: Number(fieldValue("width")), depth: Number(fieldValue("depth")), height: Number(fieldValue("height")) };
      setConfiguration(await generateCabinetPreview(taskId, holeEdit?.baseRevision ?? current?.revision ?? 0, requested,
        items.map(({ id, kind, version, perUnit }) => ({ id, kind, version, perUnit })), holes));
      setEdited({});
      setEditedParts(null);
      setHoleEdit(null);
      setSelectedPart(null);
      selectRevision(0);
      setRefresh(value => value + 1);
    } catch (cause) {
      setError(explain(cause));
    } finally {
      setSubmitting(false);
    }
  }

  const task = configuration?.task;
  const currentProjectId = configuration?.drawingVersions.find(version => !version.historical)?.id ?? taskId;
  const projectOptions = (projects ?? []).map(project => ({ value: project.id, label: cabinetProjectLabel(project) }));
  if (task && !projectOptions.some(option => option.value === currentProjectId)) {
    projectOptions.unshift({ value: currentProjectId, label: cabinetProjectLabel(task) });
  }
  const archived = task?.state === "superseded" || pastRevision;
  const primary = task && [...task.drawings, ...task.supplements].find(file => file.id === task.originalFileId);
  const worker = configuration?.worker;
  const workerHint = worker === "unconfigured" ? "尚未配置 CAD 计算进程。"
    : worker === "offline" ? "CAD 计算进程离线。" : "";
  const viewerHint = configuration && !configuration.viewerAvailable ? "三维查看器未配置。" : "";
  const selectedLabel = selected ? previewStates[selected.state] : "待生成";
  const retryRefresh = <Button type="button" variant="secondary" size="sm"
    onClick={() => setRefresh(value => value + 1)}>重新读取</Button>;
  const hasPreview = Boolean(latestReady);
  const canGenerate = !trialBusy && worker === "online" && !viewerHint;
  const hasTrialChanges = Boolean(preserveTrial || editedParts || Object.keys(edited).length);
  function openTask(next: string) {
    if (next === taskId) return;
    if (hasTrialChanges && !window.confirm("切换会放弃当前未保存的工程试案，继续吗？")) return;
    navigate(cabinetHref(next));
  }

  function openRevision(value: string) {
    if (holeEditor.draft) {
      setModelMode("holes");
      holeEditor.remindDraft();
      return;
    }
    holeEditor.reset();
    setSelectedPart(null);
    setDoorsOpen(false);
    setInspectDoor(0);
    selectRevision(Number(value));
  }

  const assemblyPanel = task && <CabinetParts items={items} standard={task.parts.standard}
    editable={editable} disabled={submitting || working} pending={editable && editedParts !== null}
    meshParts={meshParts} selectedPart={selectedPart}
    onSelect={part => { setSelectedPart(part); setDoorsOpen(true); setInspectDoor(value => value + 1); }}
    onChange={parts => { setSelectedPart(null); setEditedParts(parts); }} />;

  return <div className="eng-cabinet">
    <header className="eng-cabinet-header" aria-label="工程工具栏">
      <a href={cabinetHref()} className="eng-cabinet-back"><ArrowLeft size={16} aria-hidden="true" />返回技术待办</a>
      <div className="eng-cabinet-project">
        <h1 className={task ? "sr-only" : undefined} ref={heading} tabIndex={-1}>{task?.name ?? "工程配置"}</h1>
        {task && <Select className="eng-cabinet-control" label="工程选择"
          value={currentProjectId} options={projectOptions} disabled={projects === null || submitting}
          onValueChange={openTask} />}
      </div>
      {configuration && task && <div className="eng-cabinet-tools">
        <Select className="eng-cabinet-control" label="客户图版" value={taskId} disabled={submitting}
          options={configuration.drawingVersions.map(version => ({
            value: version.id, label: version.label + (version.historical ? " · 历史" : ""),
          }))} onValueChange={openTask} />
        <Select className="eng-cabinet-control" label="工程修订" value={selected ? String(selected.revision) : ""}
          placeholder="待生成" disabled={!selected || submitting}
          options={configuration.previews.map(preview => ({ value: String(preview.revision), label: revisionLabel(preview.revision) }))}
          onValueChange={openRevision} />
        <Button className="eng-cabinet-original" type="button" variant="secondary" size="sm"
          title={primary?.name ?? task.original.name}
          onClick={event => onDrawing(task, event.currentTarget)}>
          <FileText size={15} aria-hidden="true" />查看 {task.drawingRevision} 原图
        </Button>
      </div>}
      {projectError && <div className="eng-cabinet-project-error" role="status">
        <span>工程清单读取失败。{projectError}</span>
        <Button type="button" variant="secondary" size="sm"
          onClick={() => { setProjectError(""); reloadProjects(value => value + 1); }}>重新读取</Button>
      </div>}
    </header>
    {!configuration || !task ? <section className="engineering-card eng-cabinet-loading" role={error ? "alert" : "status"}>
      <span>{error || "正在读取工程配置…"}</span>{error && retryRefresh}
    </section> : <div className="engineering-model-layout eng-cabinet-columns">
      {takeoffMode ? null : holeMode ? <CabinetHolePanel editor={holeEditor} faces={visibleFaces} holes={holes}
        editable={editable} busy={trialBusy} canGenerate={canGenerate} dirty={Boolean(editable && holeEdit)}
        message={error || (selected?.state === "failed" ? selected.message : workerHint || viewerHint)}
        onGenerate={() => void generate()} onRemove={id => changeHoles(holes.filter(hole => hole.id !== id))} />
      : <div className="eng-cabinet-side">
      <section key="specs" className="engineering-card eng-cabinet-spec" aria-labelledby="engineering-config-title">
        <h2 id="engineering-config-title">工程配置 {archived && <small>历史只读</small>}</h2>
        <dl className="eng-cabinet-stock">
          <div><dt>原单尺寸</dt><dd>{dimensionFields.map(([key]) => configuration.source.dimensions[key]).join(" × ")} mm</dd></div>
          <div><dt>围板用料</dt><dd>{configuration.source.material} · {configuration.source.thickness} mm</dd></div>
        </dl>
        {editable && <form className="eng-cabinet-form" onSubmit={generate}>
          <h3>工程试案 <small>单位 mm</small></h3>
          <div className="eng-cabinet-fields">
            {dimensionFields.map(([key, label]) => <Input key={key} label={label} type="number"
              min={1} max={10000} step="any" required value={fieldValue(key)}
              disabled={working || submitting} onChange={event => setEdited({ ...edited, [key]: event.target.value })} />)}
          </div>
          <p>{holeEditor.draft ? "板面开孔中还有待确认的孔位。" : "试案尺寸随工程修订保存。"}</p>
          <Button className="eng-primary-action" variant="primary" size="md" type="submit"
            disabled={working || worker !== "online" || Boolean(viewerHint)}
            loading={submitting}><Box size={16} aria-hidden="true" />
            {working ? "生成中" : current?.state === "failed" ? "重新生成"
              : holes.length || holeEdit ? "生成并保存工程" : items.length ? "生成并保存装配" : "生成柜体三维"}
          </Button>
        </form>}
        {(workerHint || viewerHint) && editable && <p className="eng-cabinet-message" role="status">{workerHint || viewerHint}</p>}
        {error && <div className="eng-cabinet-message" role="alert"><span>{error}</span>{retryRefresh}</div>}
      </section>
      {assemblyPanel}
      </div>}
      <section className="engineering-card eng-cabinet-model" data-mode={modelMode} aria-labelledby="engineering-viewport-title">
        <header className="eng-cabinet-model-header">
          <div>
            <h2 id="engineering-viewport-title">{takeoffMode ? "展开与取量" : "整柜三维"}</h2>
            <p>{shownMesh ? dimensionFields.map(([key]) => shownMesh.dimensions[key]).join(" × ") + " mm" : "双门基础柜"}
              {shownMesh && shownMesh !== selected && " · " + revisionLabel(shownMesh.revision) + " 上次成功的三维"}</p>
          </div>
          <div className="eng-cabinet-model-state">
            {hasPreview && <SegmentedControl label="工程视图" options={modelModes} value={modelMode}
              onValueChange={setModelMode} />}
            <span role="status" className="eng-cabinet-state" data-state={selected?.state}>
              {takeoffMode && selected?.state === "ready" ? "三维已归档" : selectedLabel}
            </span>
          </div>
        </header>
        {takeoffMode ? selected?.state === "ready" ? <CabinetTakeoff key={selected.revision}
          task={task.id} revision={selected.revision} label={revisionLabel(selected.revision)}
          draft={editable && hasTrialChanges} />
          : <p className="eng-cabinet-message" role="status">整柜三维归档后，可为该修订生成取量。</p>
        : <MeshViewport key={shownMesh?.meshUrl ?? "empty"} name={task.name + " " + task.drawingRevision}
          doorsOpen={doorsOpen} onToggleDoors={() => setDoorsOpen(open => !open)} inspectDoor={inspectDoor}
          selectedPart={selectedPart && meshParts.includes(selectedPart) ? selectedPart : null}
          onPartPick={chooseMeshPart}
          onFaces={receiveFaces} drillView={holeMode ? holeEditor.drillView : undefined}
          meshUrl={configuration.viewerAvailable ? shownMesh?.meshUrl ?? null : null}
          emptyLabel={selected?.message || (selected?.meshUrl ? viewerHint
            : selected && inProgress(selected) && workerHint ? workerHint
            : selected?.state === "running" ? "CAD 正在计算柜体几何"
            : selected?.state === "queued" ? "已提交，等待 CAD 计算"
            : "暂无已归档的柜体模型")} />}
      </section>
    </div>}
  </div>;
}

import {pickedJoint,pickedLifter,pickedStay} from "./purchase-selection";
import {pickedFoam} from "./cabinet-foam";
import {pickedPlate} from "./cabinet-plate";
import {pickedStrip} from "./door-strip";
import {pickedBrace,resizeBrace} from "./cabinet-brace";
import {braceVariant} from "./door-brace";
import {bottomPart} from "./cabinet-entry-standard";
import { WorkbenchTable } from "./workbench-table";
import { followTask } from "./work-progress";
import { WorkProgress } from "./task-center";
import { OrderElapsed, OrderOriginal, OrderTools, orderTaskUrl } from "./engineering-order";
import {missingRecord,planAssembly} from "./assembly-layout";
import {inspectCabinet} from "./cabinet-review";
import type {PriceRecord} from "./price-library-api";
import {loadModelCatalog} from "./fitting-data";
import {installedTrialIds} from "./door-lock-policy";
import type {Sheet} from "./bom-data";
import {CutDialog} from "./ae-cut-dialog";
import {liftingParts,panelCount,resizePanels,syncCrossRemoval,trialFixings,wallCodes} from "./fixing-layout";
import {resizeFilters} from "./cabinet-filters";
import {appendInner,hasInnerPanel,innerBlankMesh,innerBoard,innerPatterns,mirrorInner,rebaseInner} from "./inner-openings";
import {inner as innerProfile} from "./inner-door-layout";
import {activeHoles,defaultReview} from "./hole-policy";
import {useHoleFlow} from "./hole-flow";
import {WorkContext,IssueList,IssueButton,type Origin,type ViewMemory} from "./ae-workflow";
import {problems,blocks,redIssue,type Problem} from "./ae-issues";
import type {Note} from "./cabinet-review";
import { ArrowLeft, ArrowUpRight, Box, ChevronDown, CircleAlert, CircleCheck, Clock3, FileText, History, PanelRightClose, PanelRightOpen, Plus, Redo2, Save, Undo2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Button } from "./arc/button/button";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Textarea } from "./arc/textarea/textarea";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { actOnEngineering, configurationChangeLabel, generateProjectModel, getModelProject, getModelProjects, previewLocalBom, previewProjectPlates,
  hingeName, hinges, initializeCabinet, submitCabinetChange,
  type CabinetBoard, type CabinetDraft, type CabinetFace, type CabinetHole, type CabinetModel, type CabinetPreview, type DoorHinge,
  type EngineeringTask, type ModelProject, type ModelProjectConfiguration, type ModelProjectSaveDecision,
  type SavedCabinetDraft, type SheetKey } from "./engineering-api";
import {baseBoards,syncPlinth} from "./base-windows";
import {BaseWindowBoard} from "./base-window-board";
import { CabinetHolePanel, cabinetFaceName, useCabinetPlate } from "./engineering-cabinet-holes";
import { linkedCabinetHoles } from "./engineering-board-geometry";
import { useCabinetMesh } from "./engineering-cabinet-mesh";
import { FitStudio, LiveTrial } from "./fitting-studio";
import { EngineeringAssembly, assemblyKey, usePlateLocks } from "./engineering-assembly";
import { CabinetMaterialSummary } from "./cabinet-material-list";
import { EngineeringOriginal } from "./engineering-original";
import { recent } from "./workspace-snapshot";
import { isAE } from "./fitting-layout";
import { BomSnapshot } from "./bom-snapshot";
import { CabinetParts } from "./engineering-cabinet-parts";
import { assemblyStock, CabinetBoardList, resolveDraftBoards, SheetStockDialog } from "./engineering-cabinet-stock";
import { CabinetDrawings } from "./engineering-cabinet-drawings";
import { CabinetViews, GenerateDialog, type CabinetView, type GeneratedView } from "./engineering-cabinet-views";
import type { DrawingCapture } from "./engineering-original-tools";
import { DrawingOpeningDialog } from "./engineering-drawing-openings";
import { HoleImportDialog } from "./engineering-hole-import";
import { openingCapacity, openingCapacityMessage, sameOpening } from "./engineering-hole-placement";
import { boardRect, mountKey, pinHoles } from "./mount-layout";
import { manualHoleBoard, sameManualBoard } from "./engineering-manual-opening";
import { newManualOpening, hasManualPoint, type ManualOpeningForm } from "./engineering-manual-opening-panel";
import { CabinetPlateView } from "./engineering-plate-view";
import { restoreCabinet, useUpdateGuard } from "./workspace-update";
import { useCabinetDraft } from "./engineering-project-draft";
import { draftScope, recoverable } from "./draft-journal";
import {dropLockChoices} from "./assembly-choices";
import { engineeringSelectPopup, LocalProjectDialog, ProjectPicker } from "./engineering-project-picker";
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
type PendingView = { target: GeneratedView; revision: number; workspace: boolean };
const noFaces: CabinetFace[] = [];

export function canOpenCabinet(task: EngineeringTask) {
  return task.assignedToMe && task.specs.kind === "cabinet" && ["AE-101", "AE-202"].includes(String(task.specs.model).trim().toUpperCase())
    && (task.state === "working" || task.state === "done" || task.state === "superseded");
}

export function cabinetHref(task?: string, source: ModelProject["source"] = "sales") {
  const address = new URL(location.pathname, location.origin);
  address.searchParams.set("view", task ? "models" : "dashboard");
  if (task) address.searchParams.set(source === "local" ? "cabinetProject" : "cabinetTask", task);
  const filter = new URLSearchParams(location.search).get("reviewStatus");
  if (filter) address.searchParams.set("reviewStatus", filter);
  return address.href;
}

export function CabinetEntry({ catalogHref, navigate }: {
  catalogHref: string;
  navigate: (href: string, replace?: boolean) => boolean;
}) {
  const [entries, setEntries] = useState<{ sales: ModelProject[]; local: ModelProject[] } | null>(
    ()=>recent<Awaited<ReturnType<typeof getModelProjects>>>("projects",15000)??null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [creating, setCreating] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const request = new AbortController();
    let reconnect:number|undefined;
    async function read() {
      try {
        const projects = await getModelProjects(request.signal);
        if (request.signal.aborted) return;
        setError("");
        const only = [...projects.sales, ...projects.local];
        if (only.length === 1 && navigate(cabinetHref(only[0].id, only[0].source), true)) return;
        setEntries(projects);
      } catch (cause) {
        if (!request.signal.aborted) {
          setError(explain(cause));
          if(recoverable(cause)&&draftScope("cabinet","projects"))reconnect=window.setTimeout(read,3200);
        }
      }
    }
    void read();
    return () => {request.abort();clearTimeout(reconnect);};
  }, [attempt, navigate]);

  return <section className="engineering-card eng-cabinet-start" aria-labelledby="engineering-entry-title">
    <div className="eng-cabinet-entry-title">
      <h1 id="engineering-entry-title" ref={heading} tabIndex={-1}>工程配置</h1>
      <Button variant="secondary" type="button" size="sm" onClick={() => setCreating(true)}>
        <Plus size={15} aria-hidden="true" />新建本地
      </Button>
    </div>
    {error ? <div className="eng-cabinet-message" role="alert">
      <span>{error}</span><Button type="button" variant="secondary" size="sm"
        onClick={() => { setError(""); retry(value => value + 1); }}>重新读取</Button>
    </div> : entries ? entries.sales.length || entries.local.length
      ? (["sales", "local"] as const).filter(source => entries[source].length).map(source => <section key={source}>
        <h2>{source === "sales" ? "销售交接" : "本地工程"}</h2>
        <ul className="eng-cabinet-entries">
          {entries[source].map(project => <li key={project.id}><a href={cabinetHref(project.id, project.source)}>
            <Box size={17} aria-hidden="true" />
            <span><strong>{project.name}</strong><small>{project.detail}</small></span>
            <small>{project.status}</small><ArrowUpRight size={15} aria-hidden="true" />
          </a></li>)}
        </ul>
      </section>) : <p role="status">暂无可打开的工程。可从技术待办接单，或新建本地工程。</p>
      : <p role="status">正在查找你的工程…</p>}
    <div>
      <a className="eng-cabinet-link" href={cabinetHref()}><ArrowLeft size={15} aria-hidden="true" />返回技术待办</a>
      <a className="eng-cabinet-link" href={catalogHref}>查看价格库模型<ArrowUpRight size={15} aria-hidden="true" /></a>
    </div>
    {creating && <LocalProjectDialog onClose={() => setCreating(false)}
      onCreated={project => { setCreating(false); navigate(cabinetHref(project.id, project.source)); }} />}
  </section>;
}

const cabinetModels = [{ value: "AE-101", label: "AE-101 · 单开门" }, { value: "AE-202", label: "AE-202 · 双开门" }];
const specTabs = [{ value: "spec", label: "基础规格" }, { value: "stock", label: "用料" }];
const foldingSpecTabs = specTabs.map(tab => ({ ...tab, accessory: <ChevronDown size={13} aria-hidden="true" /> }));
type RevisionReview = Extract<ModelProjectSaveDecision, { state: "confirm" }> & { version: number; target?: GeneratedView };
type ManualUndo = { after: CabinetHole; before?: CabinetHole; base: number | null };

function matchingPlateSpecs(preview: CabinetPreview | undefined | null, draft: CabinetDraft) {
  const config=draft.fixingSettings?.structure,plan=preview?.structurePlan;
  const keys=["edge","end","earthFront","earthBase","fold","lip","door","mount"] as const;
  if(config&&(!plan||keys.some(k=>plan.config[k]!==config[k])))return false;
  if(mountKey(config?.mounting)!==mountKey(plan?.config.mounting))return false;
  if(config&&plan){
    const a=config.panels?.brace??{inset:31,end:30},b=plan.config.panels?.brace??{inset:31,end:30};
    if(a.inset!==b.inset||a.end!==b.end||a.seam!==b.seam||
      config.panels?.braceVariant!==plan.config.panels?.braceVariant||
      !!config.panels?.braceDisabled!==!!plan.config.panels?.braceDisabled)return false;
  }
  if(plan&&preview){
    const sheets=Object.keys({...preview.sheetStock,...draft.sheetStock}) as SheetKey[];
    if(sheets.some(k=>preview.sheetStock[k]?.thickness!==draft.sheetStock[k]?.thickness))return false;
  }
  return Boolean(preview && preview.model === draft.model && preview.doorHinge === draft.doorHinge
    && dimensionFields.every(([axis]) => preview.dimensions[axis] === Number(draft.dimensions[axis])));
}

function manualFormKey(meshUrl: string | null | undefined, face: string) {
  return meshUrl + "|" + face;
}

type DraftHistory = Pick<ReturnType<typeof useCabinetDraft>,"status"|"canUndo"|"canRedo"|"connection">;

function DraftToolbar({sync,retained,replay}:{
  sync:DraftHistory; retained:boolean; replay?: (redo:boolean)=>void;
}) {
  const keyboardStep=useRef<HTMLButtonElement|null>(null);
  useLayoutEffect(()=>{
    const from=keyboardStep.current;
    keyboardStep.current=null;
    if(from?.disabled&&from.isConnected&&(document.activeElement===document.body||document.activeElement===from))
      from.parentElement?.querySelector<HTMLButtonElement>("button:enabled")?.focus({preventScroll:true});
  });
  const pending=sync.status==="dirty"||sync.status==="saving";
  const state=sync.connection==="offline"?"offline":sync.status==="failed"?"failed":retained?"retained":pending?"saving":sync.status;
  const Icon=state==="failed"?CircleAlert:state==="retained"?History:state==="saving"?Clock3:CircleCheck;
  const text=state==="offline"?"离线暂存":state==="failed"?"暂存失败":state==="retained"?"已保留原版草稿":
    state==="saving"?"正在暂存…":state==="saved"?"草稿已暂存":"";
  return <div className="eng-draft-toolbar">
    <span role="status" aria-atomic="true" data-state={state}>
      {text&&<><Icon size={15} aria-hidden="true"/>{text}</>}
    </span>
    {replay&&<div className="eng-draft-history" role="group" aria-label="草稿操作"
      onKeyDownCapture={event=>{
        if(event.target instanceof HTMLButtonElement&&(event.key==="Enter"||event.key===" "||event.ctrlKey||event.metaKey))
          keyboardStep.current=event.target;
      }}>
      <Button type="button" size="sm" variant="ghost" title="撤销 (Ctrl+Z)" aria-label="撤销"
        aria-keyshortcuts="Control+Z Meta+Z" disabled={!sync.canUndo} onClick={()=>replay(false)}>
        <Undo2 size={15} aria-hidden="true"/><span>撤销</span>
      </Button>
      <Button type="button" size="sm" variant="ghost" title="重做 (Ctrl+Y)" aria-label="重做"
        aria-keyshortcuts="Control+Y Control+Shift+Z Meta+Shift+Z" disabled={!sync.canRedo} onClick={()=>replay(true)}>
        <Redo2 size={15} aria-hidden="true"/><span>重做</span>
      </Button>
    </div>}
  </div>;
}

export function CabinetWorkspace({ taskId, navigate, specTab, onSpecTab }: {
  taskId: string;
  navigate: (href: string, replace?: boolean) => boolean;
  specTab: string;
  onSpecTab: (value: string) => void;
}) {
  const [restoredView] = useState(()=>restoreCabinet(taskId));
  const [specsOpen, setSpecsOpen] = useState((restoredView?.specTab ?? specTab) === "stock");
  const [panelFolded, setPanelFolded] = useState(false);
  const [configuration, setConfiguration] = useState<ModelProjectConfiguration | null>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [selectedRevision, selectRevision] = useState<number | null>(() => {
    if (restoredView?.selectedRevision !== undefined) return restoredView.selectedRevision;
    const link = new URLSearchParams(location.search);
    return (link.get("cabinetTask") === taskId || link.get("cabinetProject") === taskId)
      ? Number(link.get("jobRevision")) || null : null;
  });
  const draftSync = useCabinetDraft(taskId, configuration?.workingDraft);
  const { draft: storedDraft, setDraft } = draftSync;
  const [editPanel, setEditPanel] = useState<"options" | "holes" | undefined>(restoredView?.editPanel);
  const [originalOpen, setOriginalOpen] = useState(restoredView?.originalOpen===true);
  const [materialHost, setMaterialHost] = useState<HTMLDivElement | null>(null);
  const [showDraftModel, setShowDraftModel] = useState(restoredView?.showDraftModel??true);
  const [requestedMode, setModelMode] = useState<CabinetView>(() =>
    restoredView?.mode??(new URLSearchParams(location.search).get("cabinetView") === "drawings" ? "drawings" : "cabinet"));
  const [generateFor, setGenerateFor] = useState<GeneratedView>();
  const [pendingView, setPendingView] = useState<PendingView>();
  const [generationError, setGenerationError] = useState("");
  const reviewOrigin = useRef<CabinetView>("cabinet");
  const [doorsOpen, setDoorsOpen] = useState(restoredView?.doorsOpen??false);
  const [inspectDoor, setInspectDoor] = useState(0);
  const [trial,setTrial] = useState<string>();
  const [automatic,setAutomatic] = useState(true);
  const [trialSelection,selectTrial] = useState("");
  const [locateRequest,requestLocate]=useState(0);
  const [paperPosition,rememberPaper]=useState<{ref:string;no:string;key:string}>();
  useEffect(()=>{
    selectTrial(restoredView?.id===taskId?restoredView.part:"");
    if (restoredView?.id===taskId && restoredView.specTab==="stock") onSpecTab("stock");
  },[taskId]);
  const replaceRef=useRef<(id:string,restore?:boolean)=>void>(null);
  const [selectedPart, setSelectedPart] = useState<string | null>(null);
  const [stockDetail, setStockDetail] = useState<{ board: CabinetBoard; key: SheetKey; opener: HTMLButtonElement } | null>(null);
  const [action, setAction] = useState<"change" | "complete" | null>(null);
  const [revisionReview, setRevisionReview] = useState<RevisionReview | null>(null);
  const [holeImport, setHoleImport] = useState<{ opener?: HTMLButtonElement; meshUrl: string; capture?: File } | null>(null);
  const [manualForms, setManualForms] = useState<Record<string, ManualOpeningForm | undefined>>({});
  const [manualUndo, setManualUndo] = useState<ManualUndo>();
  const [saveNotice, setSaveNotice] = useState("");
  const [conclusion, setConclusion] = useState("");
  const [actionError, setActionError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const returnToEdit = useRef<HTMLButtonElement>(null);
  const task = configuration?.task;
  const project = configuration?.project;
  const order = configuration?.order;
  const orderLine = order?.products.find(item => item.projectId === taskId);
  const [orderOriginal, setOrderOriginal] = useState(false);
  const [splitOriginal, setSplitOriginal] = useState(false);
  const [capture, setCapture] = useState<DrawingCapture>();
  useEffect(() => { setCapture(undefined); setSplitOriginal(false); setOrderOriginal(false); },
    [taskId, order?.fileId, order?.drawingVersion]);
  const approved = order?.canGenerate && orderLine?.change?.state === "approved" ? orderLine.change : undefined;
  const hasOrderDraft = !!order && (!!draftSync.draft || draftSync.pending());
  const requiresChange = hasOrderDraft && (draftSync.requiresChange() ?? !!order?.requiresChange);
  const [requestChange, askSales] = useState(0);
  const local = project?.source === "local";
  const current = configuration?.previews.find(preview => preview.revision === configuration.activeRevision);
  const revision = configuration?.previews.find(preview => preview.revision === (selectedRevision ?? current?.revision));
  const working = configuration?.workingPreview ?? undefined;
  const source = configuration?.source;
  const spec = revision ?? source;
  const change = task?.change;
  const waitingApproval = change?.state === "pending" || change?.state === "applying";
  const historicalRevision = Boolean(revision && revision.revision !== current?.revision);
  const historical = task?.state === "superseded" || historicalRevision;
  // A saved draft is not the approved configuration. Only a new local project
  // has to start in the editor, because it has no saved model to inspect.
  const newLocal = local && !current;
  const draft = !historical && !waitingApproval && (newLocal || editPanel) ? storedDraft : null;
  const visibleDraft = draft;
  const parkedDraft = !historical && !draft && !!storedDraft;
  useEffect(() => {
    if (configuration && !configuration.workingDraft.value && !storedDraft) setEditPanel(undefined);
  }, [configuration, storedDraft]);
  const roofMount = useMemo(()=>local && visibleDraft?.model
    ? {model:visibleDraft.model,roofRevision:2 as const} : undefined, [local,visibleDraft?.model]);
  // A discarded draft can still have a cached preview. Never bind that mesh
  // or its machining faces to a newer revision of the working configuration.
  const draftModel = !local && visibleDraft && showDraftModel && working?.draftVersion === draftSync.version
    && draftSync.status === "saved" ? working : undefined;
  const mainPreview = draftModel ?? revision ?? (local && !historicalRevision ? working : undefined);
  const busy = submitting || inProgress(current) || (local && inProgress(working));
  const currentBase = { taskVersion: task?.version ?? null, revision: configuration?.activeRevision ?? null };
  const stale = Boolean(draft && draftSync.base &&
    (draftSync.base.taskVersion !== currentBase.taskVersion || draftSync.base.revision !== currentBase.revision));
  const canRevise = Boolean(configuration?.editable && !historical && !waitingApproval && !busy);
  const canRequest = canRevise && !parkedDraft;
  const editing = Boolean(visibleDraft && canRequest && !stale && !switching);
  const modelMode = requestedMode === "audit" || (requestedMode === "drawings" && mainPreview?.state !== "ready")
    ? "cabinet" : requestedMode;
  const drawingMode = modelMode === "drawings";
  const holeMode = modelMode === "holes";
  const showOriginal = Boolean(originalOpen && task && !task.restricted && requestedMode === "cabinet");
  const needsPlateReview = Boolean(visibleDraft && !matchingPlateSpecs(mainPreview, visibleDraft));
  const plateReview = configuration?.plateReview;
  const verifiedPlate = !historical && needsPlateReview && visibleDraft && plateReview?.state === "ready"
    && matchingPlateSpecs(plateReview, visibleDraft) ? plateReview : undefined;
  const usingPlateReview = Boolean(holeMode && verifiedPlate);
  const selected = holeMode && verifiedPlate ? verifiedPlate : mainPreview;
  const showingDraft = Boolean(draftModel && selected === draftModel);
  // Follow only the job the user requested. A previous revision may still be visible while CAD is running.
  const followed = pendingView?.workspace ? working : current;
  useEffect(() => {
    if (!pendingView) return;
    if (historical || followed?.revision !== pendingView.revision) {
      setPendingView(undefined);
      return;
    }
    if (inProgress(followed)) return;
    setPendingView(undefined);
    if (followed.state === "ready" && (mainPreview === followed ||
        (local && mainPreview?.revision === followed.revision && mainPreview.state === "ready"))) {
      setModelMode(pendingView.target);
    } else if (followed.state === "failed" && !followed.cancelled) {
      setGenerationError(followed.message || "三维生成失败，请核对配置后重试。");
      setGenerateFor(pendingView.target);
    }
  }, [pendingView, followed, historical, mainPreview, local]);
  const archiveMesh = useCabinetMesh(mainPreview?.meshUrl);
  const reviewMesh = useCabinetMesh(verifiedPlate?.meshUrl);
  const modelMesh = usingPlateReview ? reviewMesh : archiveMesh;
  const enclosureFaces = modelMesh.mesh?.faces ?? noFaces;
  const innerLeaf=selected?.fixingPlan?.innerDoor;
  const hasInner=visibleDraft?hasInnerPanel(visibleDraft):!!innerLeaf?.complete;
  const innerPlate=useMemo(()=>{
    if(!hasInner)return;
    const width=visibleDraft?+visibleDraft.dimensions.width-2*innerProfile.edge:innerLeaf!.width;
    const height=visibleDraft?+visibleDraft.dimensions.height-2*innerProfile.edge:innerLeaf!.height;
    if(width>0&&height>0)return innerBoard(width,height,visibleDraft?.sheetStock.door?.thickness??innerLeaf?.gauge??innerProfile.doorGauge);
  },[hasInner,visibleDraft?.dimensions.width,visibleDraft?.dimensions.height,visibleDraft?.sheetStock.door?.thickness,innerLeaf]);
  const innerMesh=useMemo(()=>innerPlate&&innerBlankMesh(innerPlate),[innerPlate]);
  const panelFaces = innerPlate&&enclosureFaces.length?[...enclosureFaces,innerPlate]:enclosureFaces;
  const [pendingWindow,markWindow]=useState(false);
  const [moving,isMoving]=useState(false);
  const camera=useRef<ViewMemory>({startup:restoredView?.camera}).current;
  useLayoutEffect(()=>{
    if(!camera.startup) return;
    // The catalogue, draft and CAD geometry may mount the scene in stages.
    // Retain the pose through those rebuilds until the user takes control.
    const events=["pointerdown","keydown","wheel"];
    const release=()=>{
      delete camera.startup;
      for(const name of events) window.removeEventListener(name,release,true);
    };
    for(const name of events) window.addEventListener(name,release,true);
    return release;
  },[taskId,camera]);
  const [cutting,setCutting]=useState(false);
  const [checking,check]=useState(0);
  const enough=visibleDraft&&dimensionFields.every(([key])=>+visibleDraft.dimensions[key]>=1&&+visibleDraft.dimensions[key]<=10000)&&
    (visibleDraft.model!=="AE-101"||visibleDraft.doorHinge);
  const checkedChoice=useRef<{key:string;sheet:Sheet}|undefined>(undefined);
  const [choosing,setChoosing]=useState(false);
  const locks=usePlateLocks(taskId,enough?visibleDraft:undefined,checking,checkedChoice);
  const lockPlan=visibleDraft ? locks?.groups : selected?.lockPlan;
  const savedFixings=useMemo(()=>[...selected?.fixingPlan?.holes??[],...selected?.structurePlan?.panels?.holes??[],
    ...selected?.structurePlan?.entry?.holes??[],...selected?.structurePlan?.fastening?.holes??[]],[selected]);
  const fixingHoles=visibleDraft?locks?.fixings:savedFixings;
  const innerLocks=(visibleDraft?locks?.sheet?.fixingPlan?.innerDoor:innerLeaf)?.lockCuts;
  const owned = useMemo(()=>[...(lockPlan?.flatMap(g=>g.holes)??[]),...(fixingHoles??[]),...innerLocks??[]],[lockPlan,fixingHoles,innerLocks]);
  const oldLockHoles=useMemo(()=>[...(selected?.lockPlan?.flatMap(g=>g.holes)??
    (visibleDraft&&lockPlan?.length?selected?.templateHoles??[]:[])),...savedFixings,...selected?.fixingPlan?.innerDoor?.lockCuts??[]],
    [selected,savedFixings,!!visibleDraft,lockPlan?.length]);
  const archivedHoles=useMemo(()=>[...(selected?.holes??[]),...oldLockHoles],[selected,oldLockHoles]);
  const linkedHoles = useMemo(() => new Set([...linkedCabinetHoles(archiveMesh.mesh),...owned.map(h=>h.id)]), [archiveMesh.mesh,owned]);
  const legacyInner=innerLeaf&&innerLeaf.version<2&&innerLeaf.complete?innerPatterns(innerLeaf.width,innerLeaf.height,innerLeaf.config.hand):null;
  const archiveIds=new Set([...selected?.holes??[],...selected?.suspendedHoles??[],...owned].map(h=>h.id));
  let legacyId=8501;
  const archivedCuts=legacyInner?[...legacyInner.windows,legacyInner.lock].map(c=>{
    while(archiveIds.has("H"+legacyId))legacyId++;
    return {...c,id:"H"+legacyId++};
  }):[];
  const holes = visibleDraft?.holes ?? [...selected?.holes??[],...selected?.suspendedHoles??[],...archivedCuts];
  const policy=(visibleDraft??selected)?.holeReview??defaultReview;
  const machining=activeHoles({holes,holeReview:policy}).filter(h=>h.face!=="inner"||hasInner);
  const items = visibleDraft?.parts ?? revision?.parts ?? configuration?.sourceParts ?? [];
  const canEditHoles = editing && selected?.state === "ready";
  const baseHost=(visibleDraft?locks?.sheet:selected)?.fixingPlan?.outfit?.parts.find(p=>p.kind==="base");
  // Append optional base faces only after the regular cabinet boards are available.
  const extraFaces = panelFaces.length ? baseBoards(visibleDraft, baseHost) : [];
  const visibleFaces=extraFaces.length?[...panelFaces,...extraFaces]:panelFaces;
  const windows=visibleDraft?visibleDraft.fixingSettings?.outfit?.windows:baseHost?.windows;
  const plate = useCabinetPlate(visibleFaces, [...holes,...owned]);
  const baseFace=extraFaces.find(f=>f.id===plate.face?.id);
  for(const cut of windows??[])plate.counts.set("base-"+cut.side,1);
  const baseCut=windows?.find(cut=>"base-"+cut.side===baseFace?.id);
  const rightHand = selected?.doorHinge === "right";
  const plateName = plate.face ? cabinetFaceName(plate.face, selected?.model, rightHand) : "";
  const matchingGeometry = !visibleDraft || matchingPlateSpecs(selected, visibleDraft);
  const canManagePlate = Boolean(!baseFace && canRequest && !stale && !switching && plate.face && selected?.state === "ready" && matchingGeometry);
  const canImport = canManagePlate;
  useEffect(()=>{if(!holeMode)setCutting(false);},[holeMode,taskId]);
  const currentBoard = !baseFace && selected && plate.face ? manualHoleBoard(plate.face, selected.model, selected.doorHinge) : undefined;
  const formKey = manualFormKey(selected?.meshUrl, plate.face?.id ?? "");
  const pendingManual = Object.values(manualForms).some(form => form && hasManualPoint(form));
  const canReplay=editing&&!showOriginal&&!moving&&!pendingManual&&(requestedMode==="holes"||requestedMode==="cabinet"&&automatic)&&!trial;
  const replay=useCallback((redo:boolean)=>{
    setManualUndo(undefined);setError("");setSaveNotice("");selectTrial("");
    draftSync.replay(redo);
  },[draftSync.replay]);
  useEffect(()=>{
    if(!canReplay)return;
    function shortcut(e:KeyboardEvent){
      if(e.defaultPrevented||e.isComposing||e.altKey||!(e.ctrlKey||e.metaKey)||
          document.querySelector('[role="dialog"],[role="alertdialog"],[role="listbox"],.auto-shell[data-exploding]')||
          (e.target instanceof Element&&e.target.closest("input,textarea,select,[contenteditable]")))return;
      const key=e.key.toLowerCase();
      if(key!=="z"&&key!=="y")return;
      e.preventDefault();replay(key==="y"||e.shiftKey);
    }
    window.addEventListener("keydown",shortcut);
    return ()=>window.removeEventListener("keydown",shortcut);
  },[canReplay,replay]);
  const pendingFaces = visibleFaces.flatMap(face => {
    const form = manualForms[manualFormKey(selected?.meshUrl, face.id)];
    return form && hasManualPoint(form) ? [face.id] : [];
  });
  const reviewGeometry = verifiedPlate ? reviewMesh : archiveMesh;
  // While replacing the preview mesh, an empty face list isn't evidence of a changed board.
  const awaitingFaces = reviewGeometry.loading || (!verifiedPlate && inProgress(mainPreview));
  const reviewFaces = [...reviewGeometry.mesh?.faces??noFaces,...innerPlate?[innerPlate]:[]];
  const pendingReviews = visibleDraft && !awaitingFaces ? machining.filter(hole => {
    if (!hole.manualPlacement) return false;
    const face = reviewFaces.find(item => item.id === hole.face);
    return !face || !sameManualBoard(hole.manualPlacement.board, manualHoleBoard(face, visibleDraft.model, visibleDraft.doorHinge));
  }) : [];
  const missingHoles = usingPlateReview && modelMesh.mesh ? pendingReviews.filter(hole => !visibleFaces.some(face => face.id === hole.face)) : [];
  const undoHole = manualUndo && visibleDraft?.holes.find(hole => hole.id === manualUndo.after.id);
  const canUndoManual = Boolean(canManagePlate && manualUndo && undoHole && manualUndo.base === currentBase.revision
    && undoHole.face === plate.face?.id && sameOpening(undoHole, manualUndo.after, 0));
  const lastRemoved = visibleDraft?.lastHoleRemoval;
  const removedFace = visibleFaces.find(face => face.id === lastRemoved?.holes[0]?.face);
  const deletionUndo = lastRemoved && removedFace ? {
    name: cabinetFaceName(removedFace, selected?.model, rightHand), count: lastRemoved.holes.length,
  } : undefined;
  const importOpen = Boolean(holeImport && holeMode && canImport && holeImport.meshUrl === selected?.meshUrl);
  useEffect(() => {
    if (holeImport && !importOpen) setHoleImport(null);
  }, [holeImport, importOpen]);
  const chooseMeshPart = useCallback((id: string | null) => setSelectedPart(id), []);
  const meshParts = selected?.state === "ready" ? (selected.parts ?? []).flatMap(item => item.partId ? [item.partId] : []) : [];

  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const onFocus = () => setRefresh(value => value + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  useEffect(() => {
    const request = new AbortController();
    let timer: number | undefined;
    async function read() {
      try {
        const view = await getModelProject(taskId, request.signal);
        if (request.signal.aborted) return;
        selectRevision(value=>value && !view.previews.some(p=>p.revision===value)?null:value);
        setConfiguration(view);
        setError("");
        const calculation = [view.workingPreview, view.plateReview, view.previews[0]].find(v => inProgress(v ?? undefined));
        const product = view.order?.products.find(item => item.projectId === taskId);
        if (product?.state === "waiting" || product?.state === "queued") timer = window.setTimeout(read, 1800);
        else if (calculation) followTask(calculation.jobId, request.signal, read);
        else if (product?.change?.state === "pending") timer = window.setTimeout(read, 4000);
        else if (view.task?.change?.state === "applying") timer = window.setTimeout(read, 1400);
        else if (view.task?.change?.state === "pending") timer = window.setTimeout(read, 4000);
      } catch (cause) {
        if (!request.signal.aborted) {
          setError(explain(cause));
          if (cause instanceof TypeError) timer = window.setTimeout(read, 4200);
        }
      }
    }
    void read();
    return () => { request.abort(); window.clearTimeout(timer); };
  }, [taskId, refresh]);

  // Number inputs pass through blank and partial heights while typing 800 → 1000.
  const heightSource=useRef("");
  // Keep incomplete/invalid dimensions out of the draft. A resized cabinet
  // and its vent anchors must share one undo step and one saved revision.
  const [incompleteSize,holdSize]=useState<{draft:CabinetDraft;key:string;value:string;error:string}>();
  function dimension(key:typeof dimensionFields[number][0],value:string){
    if(!draft)return;
    const dimensions={...draft.dimensions,[key]:value};
    const result=resizeFilters(draft,{...draft,dimensions},locks?.sheet);
    if(result.error){holdSize({draft,key,value,error:result.error});return;}
    const brace=key==="height"?resizeBrace({...draft,dimensions,...result.patch}):undefined;
    if(brace?.error){holdSize({draft,key,value,error:brace.error});return;}
    holdSize(undefined);
    const parts=key==="height"?resizePanels(draft.parts,draft.model,heightSource.current||draft.dimensions.height,
      value,draft.fixingSettings):draft.parts;
    if(key==="height"&&panelCount(draft.model,value))heightSource.current=value;
    edit({dimensions,...result.patch,...brace?.patch,...(parts!==draft.parts?{parts}:{})});
  }
  function changeHinge(doorHinge:DoorHinge){
    if(!draft)return;
    const result=resizeFilters(draft,{...draft,doorHinge},locks?.sheet);
    if(result.error){setSaveNotice(result.error);return;}
    edit({doorHinge,...result.patch});
  }
  function edit(patch: Partial<CabinetDraft>) {
    if (parkedDraft || historical || waitingApproval) return;
    setDraft(previous=>{
      if(!previous)return previous;
      const linked=local||task?.salesAssembly;
      const next={...previous,...syncCrossRemoval(previous,linked?syncPlinth(previous,patch):patch)};
      if (patch.sheetStock && previous.cabinetMaterial) {
        next.cabinetMaterial = patch.sheetStock.body?.category ?? previous.cabinetMaterial;
        next.mountMaterial = patch.sheetStock.mount?.category ?? "galvanized";
      }
      if(linked&&(patch.parts||patch.dimensions)&&isAE(next.model))
        next.parts=liftingParts(next.parts,next.dimensions.depth);
      if(linked&&patch.parts&&next.fixingSettings?.wallDirection&&!next.parts.some(p=>wallCodes.includes(p.code))){
        next.fixingSettings={...next.fixingSettings};
        delete next.fixingSettings.wallDirection;
      }
      const m=next.fixingSettings?.structure?.mounting;
      if(!patch.holes&&m?.fixed&&(patch.fixingSettings||patch.dimensions)){
        const rect=(d:CabinetDraft)=>boardRect({width:+d.dimensions.width,height:+d.dimensions.height},d.fixingSettings?.structure?.mounting);
        const a=rect(previous),b=rect(next);
        if([a.width,a.height,b.width,b.height].every(n=>Number.isFinite(n)&&n>0))
          next.holes=pinHoles(previous.holes,a,b,next.model==="AE-101"&&next.doorHinge==="right");
      }
      if(next.model==="AE-101"&&(patch.doorHinge||patch.dimensions||patch.parts))rebaseInner(next);
      if(next.holeReview&&next.holes!==previous.holes){
        const kept=new Set(next.holes.map(h=>h.id));
        const moved=new Set(previous.holes.filter(h=>!next.holes.some(v=>v===h)).map(h=>h.id));
        const expired=new Set(problemRows.flatMap(p=>p.finding&&(moved.has(p.finding.point)||moved.has(p.finding.other??""))?[p.finding.key]:[]));
        next.holeReview={...next.holeReview,disabled:next.holeReview.disabled.filter(id=>kept.has(id)),
          accepted:next.holeReview.accepted.filter(key=>!expired.has(key))};
      }
      const fixing=next.fixingSettings,core=fixing?.structure,config=core?.fastening;
      if(patch.parts&&fixing&&core&&config){
        const keep=config.boxes.filter(b=>patch.parts!.some(p=>p.id===b.id&&p.perUnit>b.index));
        const mark=config.mark&&patch.parts.some(p=>p.code==="AE04.600.800.02");
        if(keep.length!==config.boxes.length||mark!==config.mark)
          next.fixingSettings={...fixing,structure:{...core,fastening:{...config,boxes:keep,mark,approved:undefined}}};
      }
      return next;
    });
  }

  function startChange() {
    if (!configuration || !source || !canRequest || storedDraft) return;
    setEditPanel(holeMode ? "holes" : "options");
    setOriginalOpen(false);
    setPanelFolded(false);
    const returned = configuration.returnedDraft;
    const initial = returned ?? {
      ...source, parts: current?.parts ?? configuration.sourceParts, holes: [...current?.holes??[],...current?.suspendedHoles??[],...archivedCuts], reason: "",
    };
    setDraft({
      model: initial.model, doorHinge: initial.doorHinge, sheetStock: { ...initial.sheetStock },
      cabinetMaterial: source.cabinetMaterial && (initial.sheetStock.body?.category ?? source.cabinetMaterial),
      mountMaterial: source.mountMaterial && (initial.sheetStock.mount?.category ?? source.mountMaterial),
      dimensions: { width: String(initial.dimensions.width), height: String(initial.dimensions.height),
        depth: String(initial.dimensions.depth) },
      fitReview:(returned??current)?.fitReview,
      holeReview:(returned??current)?.holeReview,
      positionPins:returned?returned.positionPins:current?.positionPins,
      fixingSettings:returned?returned.fixingSettings:current?.fixingSettings,
      assemblyOptions:returned?returned.assemblyOptions:local?current?.assemblyOptions:undefined,
      mountUpdates:returned?.mountUpdates,
      parts: local&&isAE(initial.model)?liftingParts(initial.parts,String(initial.dimensions.depth)):initial.parts, holes: initial.holes, hingeSettings:returned?returned.hingeSettings:current?.hingeSettings, lockRules:returned?returned.lockRules:current?.lockRules, reason: initial.reason,
    }, currentBase);
    setError("");
    setSaveNotice("");
  }

  function editConfiguration() {
    if (!canRevise || switching || moving) return;
    setOriginalOpen(false);
    setPanelFolded(false);
    setAutomatic(true);
    setShowDraftModel(true);
    if (!storedDraft) startChange();
    else setEditPanel("options");
    if (!holeMode) setModelMode("cabinet");
    setSaveNotice("");
  }

  async function returnToReview() {
    if (busy || switching || moving || !discardPendingManual()) return;
    setSwitching(true);
    try {
      if (await draftSync.flush() === null) return;
      setEditPanel(undefined);
      setOriginalOpen(false);
      setShowDraftModel(false);
      setAutomatic(true);
      setModelMode("cabinet");
      selectTrial("");
      setSaveNotice("");
      setManualUndo(undefined);
      plate.reset();
    } finally { setSwitching(false); }
  }

  function toggleOriginal() {
    if (moving || switching || submitting || !discardPendingManual()) return;
    if (!showOriginal && visibleDraft && (incomplete || stale)) {
      setError(stale ? "工程已更新，请先返回核对生效版。" : "请先补全柜体规格和开门方向。");
      return;
    }
    setPendingView(undefined);
    setPanelFolded(false);
    if (visibleDraft) setShowDraftModel(true);
    setOriginalOpen(!showOriginal);
    setAutomatic(true);
    setModelMode("cabinet");
  }

  function discard() {
    if (order && !order.editable) return;
    if (!window.confirm("放弃本次草稿？")) return;
    setDraft(null);
    setEditPanel(undefined);
    setOriginalOpen(false);
    setManualForms({});
    setManualUndo(undefined);
    setShowDraftModel(false);
    plate.reset();
    setError("");
    void draftSync.flush();
  }

  function showAppliedHoles(saved: SavedCabinetDraft, count: number) {
    setConfiguration(previous => previous && previous.workingDraft.version <= saved.version
      ? { ...previous, workingDraft: saved } : previous);
    setSaveNotice("已应用 " + count + " 个孔位。");
    setHoleImport(null);
  }

  const recentIds = new Set(visibleDraft?.lastHoleGroup);
  const recent = holes.filter(h=>recentIds.has(h.id) && !linkedHoles.has(h.id) && h.face === plate.face?.id);
  const lastGroup: string[] = [];
  const last = recent.at(-1);
  if (last) {
    for (let i=recent.length-1; i>=0; i--) {
      const item = recent[i];
      if (item.sourceId !== last.sourceId || JSON.stringify(item.sourceDatum) !== JSON.stringify(last.sourceDatum)) break;
      lastGroup.push(item.id);
    }
  }
  function undoHoleGroup() {
    if (canEditHoles && removePlateHoles(lastGroup)) setSaveNotice("已撤销本板上次导入，可恢复孔组。");
  }

  function removePlateHoles(ids: string[]) {
    if (!canManagePlate || !plate.face || !ids.length) return false;
    const requested = new Set(ids);
    const draftHoles = visibleDraft?.holes ?? configuration?.returnedDraft?.holes ?? holes;
    const removed = draftHoles.filter(hole => requested.has(hole.id) && hole.face === plate.face?.id && !linkedHoles.has(hole.id));
    if (removed.length !== requested.size) return false;
    const lastHoleGroup = visibleDraft?.lastHoleGroup;
    if (!draft) {
      setShowDraftModel(false);
      startChange();
    }
    edit({ holes: draftHoles.filter(hole => !requested.has(hole.id)),
      lastHoleGroup: lastHoleGroup?.filter(id => !requested.has(id)), lastHoleRemoval: { holes: removed, lastHoleGroup } });
    setSaveNotice("");
    return true;
  }

  function undoPlateRemoval() {
    if (!canEditHoles || !lastRemoved) return;
    const restored = [...holes, ...lastRemoved.holes].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
    edit({ holes: restored, lastHoleGroup: lastRemoved.lastHoleGroup, lastHoleRemoval: undefined });
    setSaveNotice("已撤销删除。");
  }

  function updateManualForm(form?: ManualOpeningForm) {
    setManualForms(previous => ({ ...previous, [formKey]: form }));
  }

  function saveManualHole(hole: CabinetHole) {
    if (!canManagePlate || hole.face !== plate.face?.id || !hole.manualPlacement || !currentBoard
        || !sameManualBoard(hole.manualPlacement.board, currentBoard)) return;
    const currentHoles = visibleDraft?.holes ?? configuration?.returnedDraft?.holes ?? holes;
    const before = currentHoles.find(item => item.id === hole.id);
    if (hole.id && (!before?.manualPlacement || before.face !== hole.face || linkedHoles.has(hole.id))) return;
    if (currentHoles.some(item => item.id !== hole.id && item.face === hole.face && sameOpening(item, hole, 1e-6))) return;
    if (!before && currentHoles.length >= openingCapacity) {
      setSaveNotice(openingCapacityMessage);
      return;
    }
    if (before && sameOpening(before, hole, 0) && JSON.stringify(before.manualPlacement) === JSON.stringify(hole.manualPlacement)) return before.id;
    const reserved = new Set([...currentHoles, ...(current?.holes ?? []), ...(lastRemoved?.holes ?? [])]
      .map(item => Number(item.id.slice(1))));
    let number = Math.max(0, ...reserved) % 9999 + 1;
    while (reserved.has(number)) number = number % 9999 + 1;
    const after = { ...hole, id: before?.id ?? "H" + number };
    if (!draft) {
      setShowDraftModel(false);
      startChange();
    }
    edit({ holes: before ? currentHoles.map(item => item.id === before.id ? after : item) : [...currentHoles, after] });
    setManualUndo({ before, after, base: currentBase.revision });
    setSaveNotice(before ? "孔位已更新到草稿。" : "已加入草稿 · " + after.id);
    return after.id;
  }

  function changeInnerOpenings(action:"windows"|"lock"|"mirror"){
    if(!canManagePlate||!innerPlate||plate.face?.id!=="inner"||!selected||pendingManual)return;
    const {width,height}=innerPlate;
    const {windows,lock}=innerPatterns(width,height,visibleDraft?.doorHinge??selected.doorHinge);
    const result=action==="mirror"?{holes:mirrorInner(holes,width)}:
      appendInner(holes,action==="windows"?windows:[lock],innerPlate,[...lastRemoved?.holes??[],...owned]);
    if(!result.holes){setSaveNotice(result.error??"请检查内门板尺寸");return;}
    if(!draft){setShowDraftModel(false);startChange();}
    edit({holes:result.holes,lastHoleRemoval:undefined});
    setManualUndo(undefined);
    setSaveNotice(action==="mirror"?"已左右镜像自定义孔位":"已加入内门板 · "+(result.holes.length-holes.length)+" 孔");
  }

  function undoManualHole() {
    if (!canUndoManual || !manualUndo) return;
    const before = manualUndo.before;
    edit({ holes: before ? holes.map(hole => hole.id === before.id ? before : hole) : holes.filter(hole => hole.id !== manualUndo.after.id) });
    setManualUndo(undefined);
    setSaveNotice("已撤销手动孔位操作。");
  }

  function removeMissingHole(hole: CabinetHole) {
    if (!canManagePlate || linkedHoles.has(hole.id) || !missingHoles.includes(hole)) return;
    if (!window.confirm("从当前草稿移除 " + hole.id + "？旧修订可继续回查。")) return;
    edit({ holes: holes.filter(item => item.id !== hole.id) });
    setSaveNotice("已从草稿移除 " + hole.id + "。");
  }

  function discardPendingManual() {
    if (pendingManual && !window.confirm("还有手动孔位未添加到草稿。放弃本次定位并继续切换？")) return false;
    setManualForms({});
    return true;
  }

  function checkManualWork() {
    if (pendingManual) {
      beginProblems("save");setModelMode("holes");
      if (pendingFaces[0]) plate.selectFace(pendingFaces[0]);
      setSaveNotice("请先添加或退出尚在预览的手动孔位。");
      return false;
    }
    if (awaitingFaces && machining.some(hole => hole.manualPlacement)) {
      setSaveNotice("正在读取板面，完成后可继续核对孔位。");
      return false;
    }
    if (pendingReviews.length || (needsPlateReview && machining.some(hole => hole.manualPlacement||hole.sourceId) && !verifiedPlate)) {
      setModelMode("holes");
      beginProblems("save");
      if (pendingReviews[0]) plate.selectFace(pendingReviews[0].face);
      setSaveNotice("请先预览当前规格板面并核对孔位。");
      return false;
    }
    return true;
  }

  async function previewNewPlates() {
    if (!editing || submitting || !discardPendingManual()) return;
    setSubmitting(true);
    setError("");
    try {
      const version = await draftSync.flush();
      if (version === null) return;
      setConfiguration(await previewProjectPlates(taskId, version));
      setRefresh(value => value + 1);
    } catch (cause) { setError(explain(cause)); }
    finally { setSubmitting(false); }
  }

  function currentAssemblyBlocked(){
    if(!visibleDraft||!locks?.sheet||!library.current.length)return problemRows.some(q=>q.fit&&blocks(q));
    // A fast Save can arrive before the debounced viewer report. Use the
    // geometry that will be submitted, never the last rendered frame.
    const latest=inspectDraft(visibleDraft,locks.sheet);
    const rows=problems(locks.sheet,latest,activeHoles(visibleDraft),"","",visibleDraft.holeReview,locks.sheet.holeFindings,visibleDraft.fitReview);
    const keys=new Set(rows.flatMap(row=>row.fit?.decision?[row.fit.key]:[]));
    const decisions=visibleDraft.fitReview;
    if(decisions&&Object.keys(decisions).some(key=>!keys.has(key))){
      const fitReview=Object.fromEntries(Object.entries(decisions).filter(([key])=>keys.has(key)));
      setDraft(prev=>prev===visibleDraft?{...prev,fitReview}:prev,undefined,true);
    }
    report(latest);
    return rows.some(q=>q.fit&&blocks(q));
  }

  function requestReview() {
    if(currentAssemblyBlocked()||problemRows.some(q=>!q.fit&&blocks(q))){beginProblems("change");return;}
    if (!checkManualWork()) return;
    setActionError("");
    setAction("change");
  }

  function followGeneration(target: GeneratedView, preview: CabinetPreview | undefined, workspace: boolean) {
    if (!preview) {
      setGenerationError("未取得生成任务，请重新读取工程。");
      return;
    }
    setGenerateFor(undefined);
    setPendingView({ target, revision: preview.revision, workspace });
  }

  async function initialize(target?: GeneratedView) {
    if (submitting) return;
    setSubmitting(true);
    setError("");
    setGenerationError("");
    try {
      const result = await initializeCabinet(taskId);
      setConfiguration(before => before && { ...before, ...result });
      selectRevision(null);
      if (target) followGeneration(target, result.previews.find(item => item.revision === result.activeRevision), false);
      setRefresh(value => value + 1);
    } catch (cause) { (target ? setGenerationError : setError)(explain(cause)); }
    finally { setSubmitting(false); }
  }

  async function generate(confirmed?: RevisionReview, target = confirmed?.target) {
    const startLocal = target && local && !draft && canRequest && !switching;
    if (choosing || submitting || (!confirmed && !editing && !startLocal && !approved)) return;
    if(!confirmed&&!approved&&visibleDraft&&(!incomplete&&!locks||currentAssemblyBlocked()||problemRows.some(p=>!p.fit&&blocks(p)&&p.title!==fault))){
      setGenerateFor(undefined);beginProblems(target??"save");return;
    }
    if (!confirmed && !checkManualWork()) { setGenerateFor(undefined); return; }
    if (startLocal) startChange();
    setSubmitting(true);
    setError("");
    setGenerationError("");
    setActionError("");
    try {
      const savedVersion = confirmed?.version ?? await draftSync.flush();
      if (savedVersion === null) {
        if (target) setGenerationError("草稿暂存未完成，请确认连接后重试。");
        return;
      }
      if (order && !approved && (draftSync.requiresChange() ?? order.requiresChange)) {
        setGenerateFor(undefined);
        askSales(serial=>serial+1);
        return;
      }
      if (approved && approved.version !== savedVersion) throw new Error("已确认草稿版本有变化，请重新读取工程。");
      const next = await generateProjectModel(taskId, savedVersion, confirmed?.confirmation);
      if (next.saveDecision?.state === "confirm") {
        setGenerateFor(undefined);
        setRevisionReview({ ...next.saveDecision, version: savedVersion, target });
        return;
      }
      setRevisionReview(null);
      setConfiguration(next);
      setRefresh(value => value + 1);
      if (next.saveDecision?.state === "unchanged") {
        draftSync.clearAfterSubmit();
        setEditPanel(undefined);
        setGenerateFor(undefined);
        if (target) setModelMode(target);
        setSaveNotice("配置未变更，沿用 " + revisionLabel(next.saveDecision.revision) + "。");
        return;
      }
      setShowDraftModel(true);
      selectRevision(null);
      setModelMode("cabinet");
      if (target) followGeneration(target, next.workingPreview ?? undefined, true);
      setManualForms({});
      setManualUndo(undefined);
    } catch (cause) {
      if(confirmed)setRevisionReview(null);
      beginProblems(target??"save");
      (target ? setGenerationError : setError)(explain(cause));
    }
    finally { setSubmitting(false); }
  }

  async function saveReview() {
    if (!task || !action || submitting) return;
    setSubmitting(true);
    setActionError("");
    try {
      if (action === "change" && draft) {
        const savedVersion = await draftSync.flush();
        if (savedVersion === null) {
          setActionError("草稿暂存未完成，请确认连接后重试。");
          return;
        }
        const next = await submitCabinetChange(taskId, savedVersion);
        setConfiguration(before => before ? { ...before, ...next } : before);
        draftSync.clearAfterSubmit();
        selectRevision(null);
        setEditPanel(undefined);
        setOriginalOpen(false);
        setAutomatic(true);
        selectTrial("");
        setModelMode("cabinet");
        setShowDraftModel(false);
      }
      if (action === "complete") {
        await actOnEngineering(task, "complete", conclusion);
        setConclusion("");
      }
      setAction(null);
      setRefresh(value => value + 1);
    } catch (cause) { if(action==="change"){setAction(null);setError(explain(cause));}else setActionError(explain(cause)); }
    finally { setSubmitting(false); }
  }

  async function beforeSwitch() {
    if (moving || switching || !discardPendingManual()) return false;
    setSwitching(true);
    try {
      return await draftSync.flush() !== null;
    } finally { setSwitching(false); }
  }

  async function openTask(next: string, nextSource: ModelProject["source"] = "sales") {
    if (next === taskId || !(await beforeSwitch())) return;
    navigate(cabinetHref(next, nextSource));
  }

  function leaveDeletedProject(id: string) {
    if (id !== taskId) return;
    draftSync.clearAfterSubmit();
    const address = new URL(cabinetHref());
    address.searchParams.set("view", "models");
    if (!navigate(address.href, true)) location.replace(address.href);
  }

  function alignDrawingLink(value:number|null) {
    const address=new URL(location.href);
    const query=address.searchParams;
    if(!query.has("jobRevision") || (query.get("cabinetProject")!==taskId && query.get("cabinetTask")!==taskId))return;
    if(value)query.set("jobRevision",String(value));
    else query.delete("jobRevision");
    window.history.replaceState(window.history.state,"",address);
  }

  function openRevision(value: string) {
    if (!discardPendingManual()) return;
    setEditPanel(undefined);
    setOriginalOpen(false);
    setAutomatic(true);
    selectTrial("");
    setPendingView(undefined);
    setGenerateFor(undefined);
    if (requestedMode === "audit") setModelMode("cabinet");
    plate.reset();
    setSelectedPart(null);
    setDoorsOpen(false);
    setInspectDoor(0);
    const next=value === "source" ? null : Number(value);
    selectRevision(next);
    if(drawingMode)alignDrawingLink(next);
  }

  const primary = task && [...task.drawings, ...task.supplements].find(file => file.id === task.originalFileId);
  const workerHint = configuration?.worker === "unconfigured" ? "尚未配置 CAD 计算进程。"
    : configuration?.worker === "offline" ? "CAD 计算进程离线。" : "";
  const viewerHint = configuration && !configuration.viewerAvailable ? "三维查看器未配置。" : "";
  const panelStock=(visibleDraft??revision)?.fixingSettings?.structure?.panels;
  const fixedBrace=!panelStock?.braceDisabled&&braceVariant(panelStock?.braceVariant);
  const boards = visibleDraft ? resolveDraftBoards(visibleDraft.sheetStock, visibleDraft.model === "AE-202",
    locks?.structure, !!visibleDraft.cabinetMaterial) : spec?.boards ?? [];
  // Display the drawing stock without overwriting the adjustable part's stock.
  const boardRows:CabinetBoard[]=fixedBrace?boards.map(board=>board.key==="brace"?{
    key:board.key,group:board.group,name:board.name,category:"stainless",material:"不锈钢板",
    grade:fixedBrace.material.match(/^SUS\d+/)?.[0],thickness:fixedBrace.thickness,
    materialSource:fixedBrace.code,thicknessSource:fixedBrace.code,override:true,note:"按弯角件图纸，试装待核"
  }:board):boards;
  const badDimensions = Boolean(draft && Object.values(draft.dimensions).some(value => !(Number(value) >= 1 && Number(value) <= 10000)));
  const incomplete = badDimensions || (draft?.model === "AE-101" && !draft.doorHinge);
  const captureError = !order?.canEdit || !order.editable || !configuration?.editable || historical || waitingApproval
    ? "此版本只读" : stale || switching || moving || pendingManual || pendingWindow || incomplete
    ? "请先完成正在编辑的内容" : !matchingGeometry
    ? "规格已变更，请先在板面开孔中更新板面" : !canRequest || !selected?.meshUrl || !panelFaces.length || selected.state !== "ready"
    ? "正在准备加工板面" : undefined;
  function importCapture(file: File, faceId: string) {
    if (captureError || !selected?.meshUrl || !panelFaces.some(f=>f.id === faceId)
        || !capture || capture.fileId !== order?.fileId) return;
    setOrderOriginal(false);
    setCapture(undefined);
    setSplitOriginal(false);
    selectView("holes");
    plate.selectFace(faceId);
    if (!draft) { setShowDraftModel(false); startChange(); }
    setHoleImport({ meshUrl: selected.meshUrl, capture: file });
  }


  const bodyStock = (visibleDraft ?? spec)?.sheetStock.body;
  const templateBody = task?.specs?.mountMaterial && !task.specs.material && !bodyStock?.id && !bodyStock?.grade &&
    bodyStock?.category === source?.sheetStock.body?.category;
  const displayBoards = templateBody ? boardRows.map(board => board.group === "body" && !board.override
    ? { ...board, name: board.name + "（预览）", materialSource: "原图模板，柜体材质待定" }
    : board) : boardRows;
  const originalBom=selected?.materialBom ?? (!historicalRevision ? task?.materialBom : undefined);
  const frozenBom=useMemo(()=>originalBom&&selected?.fitFindings?{...originalBom,fitFindings:selected.fitFindings}:originalBom,[originalBom,selected?.fitFindings]);
  const library=useRef<PriceRecord[]>([]);
  useEffect(()=>{library.current=[];},[taskId,visibleDraft?.model??selected?.model]);
  function inspectDraft(d:Pick<CabinetDraft,"parts"|"holes"|"sheetStock"|"lockRules"|"hingeSettings"|"holeReview">,s:Sheet){
    const plan=planAssembly(s,library.current,d.parts,false,d.sheetStock.door?.thickness,s.linkage?.settings,d.lockRules,activeHoles(d),false,d.hingeSettings);
    const rows=inspectCabinet(s,plan,activeHoles(d)).notes;
    return library.current.length?rows:rows.filter(n=>!n.text.includes(missingRecord)&&!/已装 0 \//.test(n.text));
  }
  const [notes,report]=useState<Note[]>([]);
  const [revealed,reveal]=useState(false);
  const [fault,setFault]=useState("");
  const [focusIssue,focusProblem]=useState<Problem>();
  const [repairing,setRepairing]=useState<Problem>();
  const sourceView=useRef<Origin|undefined>(undefined);
  const returnHole=useRef<Problem|undefined>(undefined);
  const field=dimensionFields.find(([key])=>visibleDraft&&!(Number(visibleDraft.dimensions[key])>=1&&Number(visibleDraft.dimensions[key])<=10000));
  const invalid=field?field[1]+"度应在 1–10000 mm 之间":incomplete?"请选择开门方向":"";
  const reviewSheet=visibleDraft?locks?.sheet:frozenBom;
  const [snapshot,rememberSheet]=useState<{project:string;revision:number;sheet:Sheet}>();
  const sideSheet=reviewSheet??(!visibleDraft&&snapshot?.project===taskId&&snapshot?.revision===revision?.revision?snapshot?.sheet:undefined);
  const structureMode=!holeMode&&isAE((visibleDraft??spec)?.model??"");
  const assemblyView = structureMode && !drawingMode;
  const [catalogProject,setCatalogProject]=useState("");
  useEffect(()=>{if(!visibleDraft)setCatalogProject("");},[taskId,!!visibleDraft]);
  const showCatalog=!!visibleDraft && catalogProject===taskId;
  const activeSheet=frozenBom??(snapshot?.project===taskId&&snapshot.revision===revision?.revision?snapshot.sheet:undefined);
  const question=order&&!historical && orderLine?(name:string)=>window.dispatchEvent(new CustomEvent("nodo:order-chat",{
    detail:{ref:order.number,task:order.task,line:orderLine.line,ask:true,prefill:name}
  })):undefined;
  const materialsVisible = assemblyView && (!showCatalog || showOriginal || editPanel === "holes" && !newLocal);
  const showSpecs = !structureMode || specsOpen;
  const specToCheck = visibleDraft ?? spec;
  const needsSpecs = assemblyView && !!specToCheck && (
    (specToCheck.model === "AE-101" && !specToCheck.doorHinge) ||
    dimensionFields.some(([key]) => !(Number(specToCheck.dimensions[key]) >= 1 && Number(specToCheck.dimensions[key]) <= 10000))
  );
  useLayoutEffect(() => {
    if (!needsSpecs) return;
    setPanelFolded(false);
    setSpecsOpen(true);
    onSpecTab("spec");
  }, [needsSpecs, onSpecTab]);
  const liveBom=visibleDraft&&(structureMode||local&&
    (visibleDraft.fixingSettings?.outfit?.windows||revision?.fixingSettings?.outfit?.windows));
  // Keep the drawing result scoped to this mounted project and revision.
  // Draft and plate-review BOMs never consume an archived material list.
  const bomArchive=useMemo(()=>selected?.state==="ready"
    ? {task:taskId,workspace:local,revision:selected.revision} : undefined,
    [taskId,local,selected?.revision,selected?.state]);
  const bomSource={
    archive:bomArchive,
    openDrawing:(key:string,no:string)=>{
      if(!selected)return;
      rememberPaper({ref:taskId+":"+selected.revision,no,key});
      selectView("drawings");
    },
    openHoles:(point?:string,face?:string)=>{
      selectView("holes");
      if(point)selectTrial(point);
      if(face&&visibleFaces.some(f=>f.id===face))plate.selectFace(face);
    },
    revision: selected?.revision, draftPreview: showingDraft || usingPlateReview, items: selected?.parts ?? [],
    braceGauge: assemblyStock(selected ?? spec)?.brace?.thickness,
    mesh: modelMesh.mesh, loading: modelMesh.loading, error: modelMesh.error,
  };
  const draftBomSource=visibleDraft ? {
    ...bomSource, draft: visibleDraft, items: visibleDraft.parts,
    braceGauge: assemblyStock(visibleDraft)?.brace?.thickness,
    mesh: matchingGeometry ? modelMesh.mesh : undefined,
  } : undefined;
  // A confirmed handoff can precede CAD generation. Never attach a working
  // preview (even one of the same dimensions) to a different, confirmed BOM.
  const boundSource=bomSource.draftPreview && !selected?.materialBom
    ? {items: [], loading: false, error: "已确认清单暂无对应的三维网格"} : bomSource;
  const problemRows=problems(reviewSheet,notes,machining,fault||locks?.error||"",invalid,policy,
    visibleDraft?reviewSheet?.holeFindings:selected?.holeFindings??reviewSheet?.holeFindings,(visibleDraft??selected)?.fitReview).filter(redIssue);
  const quantity=machining.length+owned.length;
  if(quantity>300)problemRows.unshift({title:"本次加工 "+quantity+" 孔，超过 300 孔",detail:"可分批停用，原孔保留",go:"board",level:"阻断",face:machining[0]?.face,action:"选择孔位"});
  if(visibleDraft){
    for(const hole of pendingReviews)problemRows.push({title:"重新核对 "+hole.id+" 的板面尺寸",level:"阻断",
      detail:"柜型、尺寸或基准已变化",go:"board",face:hole.face,point:hole.id});
    for(const face of pendingFaces)problemRows.push({title:"有尚未添加的手动孔位",level:"阻断",detail:face,go:"board",face});
  }
  const sign=policy.mode==="free"?"":problemRows.filter(q=>blocks(q)&&q.detail!=="本次操作未完成").map(q=>q.fit?.key??q.finding?.key??q.title).join("\n");
  const announced=useRef("");
  useEffect(()=>{
    if(!editing||moving||!locks?.sheet||revealed||repairing||pendingManual||!sign||submitting||stale||holeImport||revisionReview){
      if(!sign&&locks?.sheet)announced.current="";
      return;
    }
    if(announced.current===sign)return;
    const timer=setTimeout(()=>{
      if(document.querySelector('[role="dialog"],[role="alertdialog"],[role="listbox"],[role="menu"]'))return;
      // Do not steal focus during entry. The inline count and Save remain actionable.
      if(document.activeElement?.matches("input,textarea,[contenteditable]"))return;
      announced.current=sign;beginProblems();
    },550);
    return ()=>clearTimeout(timer);
  },[editing,moving,locks,sign,revealed,repairing,pendingManual,submitting,stale,holeImport,revisionReview]);
  const saveConflict=draftSync.connection==="conflict"&&draftSync.pending();
  const sourceError=error||generationError||(!saveConflict&&draftSync.error)||locks?.error||modelMesh.error||
    (working?.state==="failed"&&!working.cancelled&&working.draftVersion===draftSync.version?working.message:"")||
    (holeMode&&needsPlateReview&&plateReview?.state==="failed"&&!plateReview.cancelled?plateReview.message:"")||"";
  useLayoutEffect(() => {
    if (sourceError || saveConflict) setPanelFolded(false);
  }, [sourceError, saveConflict]);
  const [showIgnored,setShowIgnored]=useState(false);
  function beginProblems(reason?:Origin["action"],archived=false){
    setShowIgnored(archived);
    announced.current=sign;
    if(!sourceView.current||reason)sourceView.current={camera:camera.capture?.(),point:holeMode?document.querySelector<SVGGElement>('.hr-marks [data-mark="selected"]')?.dataset.point:undefined,list:document.querySelector(".asm-scroll")?.scrollTop,view:requestedMode,face:plate.face?.id,part:trialSelection,action:reason,spec:specTab,
      scroll:document.querySelector(".eng-cabinet-side")?.scrollTop??0};
    reveal(true);
  }
  function failWork(message:string){
    if(!message)return;
    setFault(message);setGenerateFor(undefined);
    beginProblems(generateFor);
  }
  useEffect(()=>{if(sourceError&&configuration&&!action&&!revisionReview&&!holeImport)failWork(sourceError);},[sourceError,action,!!revisionReview,!!holeImport]);
  useEffect(()=>{setFault("");},[draft,selectedRevision]);
  useEffect(()=>{report([]);},[taskId,selectedRevision]);
  useEffect(()=>{
    if(!holeMode||!visibleDraft||library.current.length)return;
    const ctl=new AbortController();
    loadModelCatalog({model:visibleDraft.model},ctl.signal,installedTrialIds(visibleDraft.parts)).then(catalog=>{
      if(ctl.signal.aborted)return;
      library.current=catalog;
      check(n=>n+1);
    }).catch(()=>{/* The assembly panel supplies its own retry if the catalog is offline. */});
    return ()=>ctl.abort();
  },[holeMode,!!visibleDraft,visibleDraft?.model,taskId]);
  useEffect(()=>{
    if(!locks?.sheet||!visibleDraft||!holeMode&&!revealed)return;
    report(inspectDraft(visibleDraft,locks.sheet));
  },[locks?.sheet,holeMode,revealed]);
  useEffect(()=>{
    if(visibleDraft||!holeMode||!selected?.holes.length||selected.state!=="ready")return;
    const ctl=new AbortController();
    const lookup=frozenBom?Promise.resolve(frozenBom):local?previewLocalBom(taskId,selected.revision,ctl.signal):undefined;
    lookup?.then(s=>{
      if(!ctl.signal.aborted)report(inspectDraft({...selected,parts:selected.parts??[]},s));
    }).catch(()=>{/* Keep the archived checks available when the reference BOM is unavailable. */});
    return ()=>ctl.abort();
  },[taskId,!!visibleDraft,holeMode,selected?.revision,selected?.state]);
  useEffect(()=>{returnHole.current=undefined;sourceView.current=undefined;setRepairing(undefined);focusProblem(undefined);reveal(false);},[taskId,selectedRevision,mainPreview?.revision]);
  function recheck(){
    setFault("");setError("");setGenerationError("");check(n=>n+1);
    if(draftSync.error)void draftSync.flush();
    if(modelMesh.error)modelMesh.retry();
    if(!draft||workerHint)setRefresh(n=>n+1);
  }
  function handleIssue(q:Problem){
    setOriginalOpen(false);
    if(q.go==="retry"){recheck();return;}
    if(q.fit&&!sourceView.current)sourceView.current={camera:camera.capture?.(),list:document.querySelector(".asm-scroll")?.scrollTop,
      view:requestedMode,face:plate.face?.id,part:trialSelection,spec:specTab,scroll:document.querySelector(".eng-cabinet-side")?.scrollTop??0};
    if(holeMode&&q.go!=="board"&&q.point&&q.finding)returnHole.current={...q,go:"board"};
    else if(q.go==="board")returnHole.current=undefined;
    reveal(false);setRepairing(q);setAutomatic(true);
    if(!draft&&canRequest&&!historical&&q.go!=="audit"&&q.go!=="board")startChange();
    if(q.go==="board"&&q.point&&!q.face){
      const h=[...holes,...owned].find(row=>row.id===q.point);
      if(h)q={...q,face:h.face};
    }
    if(q.go==="board"){
      if(q.face)plate.selectFace(q.face);
      setModelMode("holes");focusProblem(q);
      if(editing&&needsPlateReview&&!verifiedPlate&&!inProgress(plateReview??undefined)&&!pendingManual)void previewNewPlates();
      return;
    }
    if(q.go==="audit"){reviewOrigin.current=modelMode;setModelMode("audit");focusProblem(q);return;}
    setModelMode("cabinet");
    if(q.go==="dimensions"){
      setPanelFolded(false);
      setSpecsOpen(true);
      onSpecTab("spec");
      requestAnimationFrame(()=>{const inputs=document.querySelectorAll<HTMLInputElement>(".eng-cabinet-spec input[type=number]");
        if (!field && specToCheck?.model === "AE-101" && !specToCheck.doorHinge) {
          document.querySelectorAll<HTMLElement>('.eng-cabinet-spec [role="combobox"]')[1]?.focus();
          return;
        }
        const item=inputs[Math.max(0,dimensionFields.findIndex(k=>k===field||q.title.includes(k[1])))];item?.focus();item?.select();});
    }else focusProblem(q);
  }
  function returnToIssues(){
    if(returnHole.current){
      const hole=returnHole.current;
      returnHole.current=undefined;
      recheck();
      handleIssue(problemRows.find(q=>q.finding?.key===hole.finding?.key)??hole);
      return;
    }
    const origin=sourceView.current;
    if(origin){
      camera.restore=origin.camera;
      plate.selectFace(origin.face??"");selectTrial(origin.part);onSpecTab(origin.spec);
      setModelMode(origin.view==="drawings"&&mainPreview?.state!=="ready"?"cabinet":origin.view);
      requestAnimationFrame(()=>{
        document.querySelector(".eng-cabinet-side")?.scrollTo(0,origin.scroll);
        document.querySelector(".asm-scroll")?.scrollTo(0,origin.list??0);
      });
    }
    const point=origin?.view==="holes"&&origin.point;
    const prev=point&&holes.find(h=>h.id===point);
    focusProblem(prev?{go:"board",face:prev.face,point:prev.id,level:"提醒",title:prev.id,detail:"已返回"}:undefined);
    setRepairing(undefined);recheck();reveal(true);
  }
  useEffect(()=>{
    if(!focusIssue?.face||focusIssue.go!=="board"||!holeMode||modelMesh.loading||!modelMesh.mesh)return;
    if(!visibleFaces.some(f=>f.id===focusIssue.face)){
      setSaveNotice("当前模型没有对应板面，请先核对柜型或预览新规格。");focusProblem(undefined);
    }else if(plate.face?.id!==focusIssue.face)plate.selectFace(focusIssue.face);
  },[focusIssue,holeMode,modelMesh.loading,modelMesh.mesh,plate.face?.id]);
  const resume=sourceView.current?.action;
  function continueWork(){
    reveal(false);sourceView.current=undefined;
    if(resume==="save")void generate();
    else if(resume==="change")requestReview();
    else if(resume)selectView(resume);
  }
  function revise(patch:Partial<CabinetDraft>){
    if(!canRequest||stale||submitting||switching)return;
    if(!draft)startChange();
    setError("");setSaveNotice("");edit(patch);
  }
  const inspectOptions=(d:CabinetDraft,s:Sheet)=>problems(s,inspectDraft(d,s),activeHoles(d),"","",d.holeReview,s.holeFindings,d.fitReview);
  const flow=useHoleFlow({policy,sheet:reviewSheet,inspect:inspectOptions,manual:holes,linked:owned,draft:visibleDraft??undefined,decisions:(visibleDraft??selected)?.fitReview,issues:problemRows,current:repairing,
    canEdit:Boolean(canRequest&&!historical&&!stale&&!submitting&&!switching),busy:!!visibleDraft&&!incomplete&&!locks||submitting,
    opened:revealed,active:holeMode,save:revise,visit:handleIssue,
    exit:()=>{returnHole.current=undefined;setRepairing(undefined);focusProblem(undefined);sourceView.current=undefined;}});
  const context={flow,camera,visit:handleIssue,finish:()=>{
    const origin=sourceView.current;
    setRepairing(undefined);focusProblem(undefined);
    if(origin){
      camera.restore=origin.camera;selectTrial(origin.part);onSpecTab(origin.spec);
      setModelMode(origin.view==="drawings"&&mainPreview?.state!=="ready"?"cabinet":origin.view);
      if(origin.face)plate.selectFace(origin.face);
      requestAnimationFrame(()=>document.querySelector(".asm-scroll")?.scrollTo(0,origin.list??0));
      if(origin.action)reveal(true);else sourceView.current=undefined;
    }
  },track:(q?:Problem)=>{focusProblem(undefined);setRepairing(q);},openPlate:()=>selectView("holes"),moving:isMoving,show:()=>beginProblems(),showIgnored:()=>beginProblems(undefined,true),issues:problemRows,fixing:repairing,next:focusIssue,
    report:(rows:Note[],records:PriceRecord[])=>{library.current=records;report(rows);},error:failWork,ready:()=>focusProblem(undefined),back:returnToIssues};

  const previewOnly = local && !historical && !stale && (inProgress(working) || submitting);
  const trialSource = visibleDraft && (editing || previewOnly) && !incomplete && (local || !working || showDraftModel)
    ? {...visibleDraft,gauge:visibleDraft.sheetStock.door?.thickness} : undefined;
  const hasAssembly=isAE((trialSource ?? mainPreview ?? spec)?.model) &&
    !!(trialSource || (revision?.state==="ready" && (local || frozenBom)));
  const available=!drawingMode && !holeMode && hasAssembly;
  const viewSpec = available && automatic && trialSource ? trialSource : selected ?? spec;
  useUpdateGuard("cabinet",()=>{
    if (!configuration || switching || busy || inProgress(working) || inProgress(plateReview??undefined) ||
        moving || holeImport || waitingApproval || pendingView)
      return {hold:"当前任务完成后更新"};
    if (pendingWindow || pendingManual || trial!==undefined || repairing || cutting || action || revisionReview || stockDetail)
      return {hold:"新版就绪，完成当前操作后更新"};
    if (stale) return {error:"工程基线已变化，已保留本页"};
    if (draftSync.status==="failed" && !draftSync.retryable)
      return {error:"暂存失败，已暂停更新"};
    if (draftSync.status==="saving") return {hold:"等待草稿暂存"};
    const version=draftSync.version;
    const view={id:taskId,version,mode:requestedMode,specTab,doorsOpen,showDraftModel,editPanel,selectedRevision,originalOpen:showOriginal,
      part:trialSelection,camera:camera.capture?.()};
    return {view,verify:async (signal:AbortSignal)=>{
      if (!storedDraft && !draftSync.pending()) return;
      const server=await getModelProject(taskId,signal);
      if (server.workingDraft.version!==version || server.workingDraft.stale ||
          server.activeRevision!==configuration.activeRevision)
        return "另一页已更新工程，已保留本页";
      if (draftSync.pending() && (await draftSync.flush()===null || draftSync.pending()))
        return "暂存未完成，已暂停更新";
    }};
  });
  function openTrial(id?:string) {
    setShowDraftModel(true);
    setModelMode("cabinet");
    setAutomatic(true);
    setTrial(id ?? trialSelection);
  }
  const revisionOptions = configuration?.previews.map(preview => ({
    value: String(preview.revision), label: revisionLabel(preview.revision),
  })) ?? [];
  if (configuration && !current) revisionOptions.unshift({ value: "source", label: local ? "基础配置" : "交接配置" });
  const notice = change && !historical ? configurationChangeLabel[change.state] : "";
  const showGenerate = Boolean(task && configuration?.editable && !historical && !storedDraft && !waitingApproval
    && (!current || current.state === "failed"));
  const generationBlock = historical || !configuration?.editable ? "当前工程只读，请切换到可编辑的工程。"
    : waitingApproval ? "变更正在审批，请等待审批完成。"
    : parkedDraft ? "请先继续编辑或放弃暂存草稿。"
    : stale ? "工程基线已更新，请先核对保留的草稿。"
    : incomplete || (!draft && source?.model === "AE-101" && !source.doorHinge) ? "请先补全柜体尺寸和开门方向。"
    : workerHint || viewerHint || (!local && !draft && !showGenerate ? "请先返回生效三维或编辑配置。" : "");
  const running = (local || draft) && inProgress(working) ? working : inProgress(current) ? current : undefined;
  function selectView(view: CabinetView) {
    setOrderOriginal(false);
    if(moving){document.querySelector<HTMLButtonElement>(".ae-position [data-fbg-item]")?.focus();return;}
    setOriginalOpen(false);
    setPendingView(undefined);
    setGenerationError("");
    if(repairing?.go==="board"&&view!=="holes")flow.exit();
    if((view==="holes"||view==="drawings")&&visibleDraft&&incomplete){beginProblems(view);return;}
    if(view==="cabinet" && holeMode && baseFace) plate.reset();
    if(view==="cabinet" && visibleDraft) setShowDraftModel(true);
    // Fresh drafts use the same bare-sheet preview as a resized cabinet.
    if(view==="holes"&&editing&&!incomplete&&needsPlateReview&&!verifiedPlate){
      setModelMode("holes");
      if(!inProgress(plateReview??undefined)&&!pendingManual)void previewNewPlates();
      return;
    }
    if(view==="drawings"&&visibleDraft&&(!locks||problemRows.some(blocks))){beginProblems("drawings");return;}
    if (view === "cabinet" || view === "audit") {
      if (view === "audit" && requestedMode !== "audit") reviewOrigin.current = modelMode;
      setAutomatic(true);
      setModelMode(view);
    } else if (mainPreview?.state === "ready" || (view === "holes" && verifiedPlate)) {
      setModelMode(view);
    } else if (running) {
      setShowDraftModel(true);
      followGeneration(view, running, running === working);
    } else if (!order) {
      setGenerateFor(view);
    }
  }
  function generateAndOpen() {
    if (!generateFor || submitting || switching) return;
    if (running || mainPreview?.state === "ready") {
      setGenerateFor(undefined);
      selectView(generateFor);
    } else if (!generationBlock) {
      if (showGenerate) void initialize(generateFor);
      else void generate(undefined, generateFor);
    }
  }
  const retry = <Button variant="secondary" size="sm" onClick={() => setRefresh(value => value + 1)}>重新读取</Button>;
  function locateMeshPart(part:string) {
    setAutomatic(false);
    setSelectedPart(part);
    const inside = !selected?.parts?.find(p=>p.partId===part)?.note.startsWith("外侧");
    setDoorsOpen(inside);
    if (inside) setInspectDoor(value => value+1);
  }
  const editLabel = parkedDraft ? "继续编辑" : local ? "编辑配置" : configuration?.returnedDraft ? "修改变更" : "申请变更";
  const editAction = canRevise && !visibleDraft && <Button variant="secondary" size="sm"
    onClick={editConfiguration} disabled={switching || moving || choosing}
    title={parkedDraft ? "有未完成的修订，当前显示生效版" : undefined}>{editLabel}</Button>;
  const model = modelMesh.error ? <div className="eng-plate-empty" role="alert">
    <span>{modelMesh.error}</span><Button size="sm" variant="secondary" onClick={modelMesh.retry}>重试</Button>
  </div> : <MeshViewport key={selected?.meshUrl ?? "empty"}
    name={[project?.name, task?.drawingRevision, drawingMode && selected && revisionLabel(selected.revision)].filter(Boolean).join(" ")}
    doorsOpen={doorsOpen} onToggleDoors={() => setDoorsOpen(open => !open)} inspectDoor={inspectDoor}
    selectedPart={selectedPart && meshParts.includes(selectedPart) ? selectedPart : null}
    onPartPick={chooseMeshPart} mesh={modelMesh.mesh}
    meshUrl={configuration?.viewerAvailable && modelMesh.mesh ? selected?.meshUrl ?? null : null}
    emptyLabel={selected?.message || (modelMesh.loading ? "正在读取 CAD 网格…" : busy ? "正在生成核对三维" : workerHint || viewerHint ||
      (spec?.model === "AE-101" && !spec.doorHinge ? "请确认单开门方向" : "暂无归档三维"))} />;

  const workflow = !historicalRevision && project && <div className={visibleDraft?"eng-config-workflow eng-draft-card":"eng-config-workflow"}>
    {notice && <div className="eng-config-notice" role="status">
      <strong>{notice}</strong>
      {change?.decisionNote && <small>{change.decisionNote}</small>}
      {configuration?.changeError && <small>{configuration.changeError}</small>}
    </div>}
    {error && <div className="eng-cabinet-message" role="alert"><span>{error}</span>{retry}</div>}
    {saveNotice && <p className="eng-draft-status" role="status">{saveNotice}</p>}
    {draftSync.error && !saveConflict && <div className="eng-cabinet-message" role="alert"><span>{draftSync.error}</span>
      <Button size="sm" variant="secondary" onClick={() => void draftSync.flush()}>重试暂存</Button>
    </div>}
    {holeMode && needsPlateReview && editing && !verifiedPlate && <div className="eng-manual-board-review">
      <Button size="sm" variant="secondary" onClick={() => void previewNewPlates()}
        disabled={incomplete || Boolean(workerHint) || inProgress(plateReview ?? undefined)}>
        {inProgress(plateReview ?? undefined) ? "正在生成新规格板面" : "预览新规格板面"}
      </Button>
      {plateReview?.state === "failed" && <span className="eng-config-error" role="alert">{plateReview.message}</span>}
    </div>}
    {missingHoles.length > 0 && <div className="eng-manual-board-review" aria-label="缺失加工面的手动孔位">
      <strong>新规格缺少原加工面</strong>
      {missingHoles.map(hole => <div key={hole.id}><span>{hole.id}</span>
        {linkedHoles.has(hole.id) ? <span>请先核对装配</span> : <Button size="sm" variant="ghost"
          onClick={() => removeMissingHole(hole)}>移除此孔</Button>}</div>)}
    </div>}
    {draftSync.recovery}
    {visibleDraft ? <>
      <DraftToolbar sync={draftSync} retained={!!(stale || historical)} replay={canReplay ? replay : undefined}/>
      {working?.state === "failed" && working.draftVersion===draftSync.version && <p className="eng-config-error" role="alert">{working.message}</p>}
      {!historical && <div className="eng-config-actions" data-local={local || undefined}>
        <Button variant="secondary" size="sm" onClick={discard} disabled={busy || switching || !!order && !order.editable}>放弃草稿</Button>
        {!local && !stale && <Button variant="secondary" size="sm" onClick={() => void generate()}
          disabled={!editing || choosing || incomplete || Boolean(workerHint) || inProgress(working)}>
          {inProgress(working) ? "草稿生成中" : "生成草稿三维"}
        </Button>}
        {local ? <Button ref={saveButton} variant="primary" size="sm" className="eng-primary-action" onClick={() => void generate()}
          loading={submitting && !revisionReview}
          disabled={!editing || choosing || Boolean(!current && workerHint)}>
          {inProgress(working) ? "正在生成三维" : <><Save size={15} aria-hidden="true"/>{requiresChange ? "申请变更" : "保存修订"}</>}
        </Button>
          : !stale && <Button variant="primary" size="sm" className="eng-primary-action" onClick={requestReview}
            disabled={!editing||choosing}>保存并送审</Button>}
      </div>}
    </> : !historical && <>
      {showGenerate && <Button variant="secondary" size="sm" onClick={() => void initialize()}
        disabled={Boolean(workerHint || viewerHint || busy || source?.model === "AE-101" && !source.doorHinge)}>
        {current?.state === "failed" ? "重新生成三维" : "生成核对三维"}
      </Button>}
      {holeMode && parkedDraft && <small>有暂存草稿，继续编辑后可调整孔位。</small>}
      {canRevise && (!assemblyView || task && canRequest && change?.state !== "failed") && <div className="eng-config-actions">
        {!assemblyView && editAction}
        {canRequest && task && change?.state !== "failed" && <Button variant="primary" size="sm" className="eng-primary-action" onClick={() => {
          setConclusion(""); setActionError(""); setAction("complete");
        }}>完成核对</Button>}
      </div>}
    </>}
  </div>;

  return <WorkContext.Provider value={context}><div className="eng-cabinet">
    <header className="eng-cabinet-header" aria-label="工程工具栏">
      <div className="eng-cabinet-project">
        <h1 className="sr-only" ref={heading} tabIndex={-1}>{project?.name ?? "工程配置"}</h1>
        {order ? <OrderTools order={order} history={historical} modelBusy={busy}
          hasHoles={!!revision?.holes?.length}
          issues={problemRows.filter(item=>!item.fit?.decision && !item.finding?.ignored).length}
          disabled={switching || submitting || choosing || !!moving || pendingWindow}
          drafting={hasOrderDraft} requestChange={requestChange}
          summary={draftSync.changeSummary() ?? order.changeSummary}
          canChange={requiresChange && !stale && !incomplete && !pendingManual && !draftSync.error}
          openOriginal={orderOriginal} onOriginal={()=>{setSplitOriginal(false); setOrderOriginal(value=>!value);}}
          onSwitch={id=>void openTask(id,"local")} onReturn={async ()=>{
            if (await beforeSwitch()) location.assign(orderTaskUrl(order));
          }}
          onApplied={updated=>{
            setConfiguration(previous=>previous?.order?.projectId===updated.projectId
              ? {...previous,order:updated,editable:updated.editable} : previous);
            setRefresh(value=>value+1);
          }}
          onView={selectView} flush={draftSync.flush}/> :
          <ProjectPicker current={project} disabled={submitting || switching} beforeCreate={beforeSwitch} onDeleted={leaveDeletedProject}
            onPick={next => { void openTask(next.id, next.source); }} />}
      </div>
      {configuration && project && (task || !drawingMode) && <div className="eng-cabinet-tools" data-local={local || undefined} data-assembly={assemblyView || undefined}>
        {task && <Select className="eng-cabinet-control" label="客户图版" value={taskId} disabled={submitting || switching}
          popupClassName={engineeringSelectPopup}
          options={configuration.drawingVersions.map(version => ({
            value: version.id, label: version.label + (version.historical ? " · 历史" : ""),
          }))} onValueChange={next => { void openTask(next); }} />}
        {!drawingMode && <Select className="eng-cabinet-control" label="工程修订" value={revision ? String(revision.revision) : "source"}
          disabled={Boolean(draft) || submitting || revisionOptions.length <= 1}
          popupClassName={engineeringSelectPopup}
          options={revisionOptions} onValueChange={openRevision} />}
        {task && !task.restricted && <Button className="eng-cabinet-original" variant="secondary" size="sm"
          title={primary?.name ?? task.original.name} onClick={toggleOriginal} aria-pressed={showOriginal}
          disabled={moving || switching || submitting || pendingWindow || choosing}>
          {showOriginal ? <><Box size={15} aria-hidden="true"/>返回三维</>
            : <><FileText size={15} aria-hidden="true"/>核对原图</>}
        </Button>}
        {assemblyView && editAction}
        {assemblyView && editing && editPanel === "holes" && !newLocal && <Button variant="secondary" size="sm"
          disabled={moving || choosing || pendingWindow} onClick={editConfiguration}>编辑配置</Button>}
        {assemblyView && visibleDraft && !newLocal && <Button variant="secondary" size="sm"
          disabled={busy || choosing || moving || switching || pendingWindow}
          onClick={() => void returnToReview()} title="暂存草稿并返回当前生效版">返回核对</Button>}
      </div>}
    </header>
    {!configuration || !project || !spec ? <section className="engineering-card eng-cabinet-loading" role={error ? "alert" : "status"}>
      {error ? <><span>{error}</span>{retry}</> : <OrderElapsed label="正在读取工程配置"/>}
    </section> : <div className="engineering-model-layout eng-cabinet-columns" data-config-folded={assemblyView && panelFolded || undefined}
        data-materials={materialsVisible || undefined}>
      {drawingMode ? null : <div id="eng-cabinet-settings" className="eng-cabinet-side" data-structure={structureMode||undefined} inert={moving}>
        {holeMode ? <CabinetHolePanel plate={plate} faces={visibleFaces} project={taskId} model={selected?.model}
          quickMount={canManagePlate?()=>{
            const key=manualFormKey(selected?.meshUrl,"mount");
            plate.selectFace("mount");
            setManualForms(prev=>({...prev,[key]:prev[key]??newManualOpening()}));
          }:undefined}
          rightHand={rightHand} editable={!baseFace&&canEditHoles} canImport={canImport} busy={Boolean(busy)}
          pendingFaces={pendingFaces} accessory={canManagePlate&&plate.face?.id==="inner"?
            <div className="eng-inner-patterns" role="group" aria-label="内门板快速开孔">
              <strong>快速开孔</strong>
              <Button type="button" variant="secondary" size="sm" disabled={!!busy||pendingManual}
                title="362 × 48 mm · 排距 150 mm · 距顶 46 mm" onClick={()=>changeInnerOpenings("windows")}>四排窗口</Button>
              <Button type="button" variant="secondary" size="sm" disabled={!!busy||pendingManual}
                title="原图四平边孔 · 对边 20.1 mm · 距自由边 50 mm" onClick={()=>changeInnerOpenings("lock")}>原图锁孔</Button>
              {plate.faceHoles.some(h=>!h.innerTemplate)&&<Button type="button" variant="ghost" size="sm"
                disabled={!!busy||pendingManual} onClick={()=>changeInnerOpenings("mirror")}>镜像自定义孔</Button>}
            </div>:canManagePlate?<Button type="button" size="sm" variant="secondary"
            disabled={!!busy||pendingManual||!!draft&&!locks?.sheet} onClick={()=>{if(!draft)startChange();setCutting(true);}}>配件开孔</Button>:null}
          lastBatchSize={lastGroup.length}
          message={baseFace?locks?.error:selected?.message || workerHint || viewerHint || locks?.error || locks?.issue ||
            lockPlan?.find(g=>g.issue)?.issue || (!matchingGeometry&&!!mainPreview&&!submitting&&!inProgress(plateReview??undefined) ? "规格已改变，请先预览新规格板面。" : "")}
          onImport={opener => {
            if (!selected?.meshUrl || !plate.face) return;
            if (!draft) { setShowDraftModel(false); startChange(); }
            setHoleImport({ opener, meshUrl: selected.meshUrl });
          }}
          onUndo={undoHoleGroup} />
        : <>
          <section className="engineering-card eng-cabinet-spec" aria-label="基础规格和用料">
            <div className="eng-spec-head">
              <SegmentedControl label="核对资料" options={structureMode ? foldingSpecTabs : specTabs}
                value={showSpecs ? specTab : ""} controls="eng-cabinet-spec-detail" fullWidth
                onValueChange={value => {
                  const collapse = structureMode && specsOpen && value === specTab;
                  if (structureMode) setSpecsOpen(!collapse);
                  onSpecTab(collapse ? "spec" : value);
                }} />
            {liveBom?<div className="eng-spec-bom">
              {reviewSheet?<BomSnapshot engineering={draftBomSource} sheet={reviewSheet} label="草稿物料 BOM" compact/>:
                <Button size="sm" variant="secondary" type="button" disabled>BOM</Button>}
            </div>:materialsVisible && frozenBom ? <div className="eng-spec-bom">
              <BomSnapshot engineering={bomSource} sheet={frozenBom} label="本版物料 BOM" compact/>
            </div>:local && revision && <div className="eng-spec-bom">
              <BomSnapshot key={taskId+"-"+revision.revision} engineering={bomSource} label="预览物料 BOM" compact modelRevision={revision.revision}
                preview={()=>previewLocalBom(taskId,revision.revision)}/>
            </div>}
            </div>
            {historical && <small className="eng-config-note">历史只读</small>}
            <div id="eng-cabinet-spec-detail" hidden={!showSpecs}>
            {specTab === "spec" ? <div className="eng-config-basics" data-split={editing&&draft?.model==="AE-101"||undefined}>
              {editing && draft ? <>
                <Select label="柜型" hideLabel={structureMode} value={draft.model} options={cabinetModels} popupClassName={engineeringSelectPopup} onValueChange={value => edit({
                  model: value as CabinetModel, lockRules:undefined, fitReview:{}, positionPins:[], hingeSettings:{sides:"installed",hingeTop:57.5,hingeBottom:57.5}, fixingSettings:trialFixings(), doorHinge: value === "AE-101" ? draft.doorHinge : "",
                })} />
                {draft.model === "AE-101" && <Select label="单开门方向" hideLabel={structureMode} value={draft.doorHinge}
                  placeholder="开门方向" options={structureMode?hinges.map(h=>({...h,label:h.label.split("（")[0]})):hinges} popupClassName={engineeringSelectPopup}
                  onValueChange={value => changeHinge(value as DoorHinge)} />}
              </> : <strong className="eng-config-model">
                {(visibleDraft ?? spec).model} · {(visibleDraft ?? spec).model === "AE-202" ? "双开门" : hingeName((visibleDraft ?? spec).doorHinge).split("（")[0]}
              </strong>}
              {editing && draft ? <div className="eng-cabinet-fields" role="group" aria-label="尺寸（毫米）">
                <small className="eng-dimension-unit" aria-hidden="true">mm</small>
                {dimensionFields.map(([key, label]) => <Input key={key} label={label} type="number" step="any"
                  min={1} max={10000} value={incompleteSize?.draft===draft&&incompleteSize.key===key?incompleteSize.value:draft.dimensions[key]}
                  onFocus={()=>{heightSource.current=draft.dimensions.height;}}
                  onBlur={()=>{
                    if(incompleteSize?.draft===draft&&incompleteSize.key===key){
                      setSaveNotice(incompleteSize.error+" 已保留原尺寸。");
                      holdSize(undefined);
                    }
                  }}
                  onChange={event=>dimension(key,event.target.value)} />)}
              </div> : <dl className="eng-config-dimensions" aria-label="尺寸（毫米）">
                {dimensionFields.map(([key, label]) => <div key={key}>
                  <dt>{label}{key === "depth" && <small className="eng-dimension-unit" aria-hidden="true">mm</small>}</dt>
                  <dd>{(visibleDraft ?? spec).dimensions[key] || "—"}</dd>
                </div>)}
              </dl>}
            </div> : <div className="eng-config-stock">
              {editing && draft && <Button variant="secondary" size="sm" onClick={event => {
                const body = draft.sheetStock.body;
                const wrap = displayBoards.find(board => board.key === "wrap");
                if (wrap) setStockDetail({ board: { ...wrap, ...body, name: "柜体分组" }, key: "body", opener: event.currentTarget });
              }}>调整柜体用料</Button>}
              <CabinetBoardList boards={displayBoards} onOpen={(board, opener) => setStockDetail({ board, key: board.key, opener })} />
            </div>}
            </div>
          </section>
          {!materialsVisible && !local && (selected?.materialBom || !historicalRevision&&task?.materialBom) && <div className="bound-bom-summary">
            <BomSnapshot sheet={(selected?.materialBom??task?.materialBom)!} engineering={boundSource}
              label={bomSource.draftPreview&&selected?.materialBom?"草稿物料 BOM":editing?"查看已确认 BOM":undefined}/>
          </div>}
          {assemblyView&&visibleDraft&&!showOriginal&&editPanel!=="holes"&&<div className="asm-side-tabs" role="group" aria-label="本柜装配">
            <button type="button" aria-pressed={!showCatalog} onClick={()=>setCatalogProject("")}>装配清单</button>
            <button type="button" aria-pressed={showCatalog} onClick={()=>setCatalogProject(taskId)}>补充选配</button>
          </div>}
          {materialsVisible && <div className="eng-material-host" ref={setMaterialHost}>
            {!(available && automatic) && <CabinetMaterialSummary sheet={sideSheet}
              parts={!historicalRevision ? task?.parts : undefined} standard={selected?.standardParts}
              items={selected?.parts ?? (historicalRevision ? [] : undefined)}
              selectedPart={selectedPart} meshParts={meshParts} onSelect={locateMeshPart}
              message={!local && !historical && selected?.state !== "ready" ? "交接清单 · 三维未就绪" : undefined}/>}
          </div>}
          <div style={{display:materialsVisible?"none":"contents"}}><CabinetParts structure={structureMode?{sheet:sideSheet,active:trialSelection,project:taskId,onChecking:setChoosing,
            issue:visibleDraft?(!enough?"请补全柜型和尺寸":locks?.error):undefined}:undefined}
            lifter={pickedLifter(sideSheet)} stay={pickedStay(sideSheet)} plate={pickedPlate(reviewSheet?.structurePlan,reviewSheet?.spec)} strip={pickedStrip(reviewSheet?.structurePlan)} joint={pickedJoint(reviewSheet?.hingePlan)} foam={pickedFoam((visibleDraft??spec).model,(visibleDraft??revision)?.assemblyOptions?.foamRevision,
            reviewSheet?.linkage?.settings.foamRule)} brace={pickedBrace((visibleDraft??spec).model,+(visibleDraft??spec).dimensions.height,
            (visibleDraft??revision)?.fixingSettings?.structure?.panels,reviewSheet?.structurePlan?.doorBraceRule)} wall={reviewSheet?.fixingPlan?.wallRule} lifting={reviewSheet?.fixingPlan?.liftingRule} bottom={bottomPart((visibleDraft??revision)?.fixingSettings?.structure?.entry,
            (visibleDraft??spec).model,+(visibleDraft??spec).dimensions.width)} pickerProject={editing&&visibleDraft?{project:taskId,draft:visibleDraft,roofMount,apply:(patch,sheet)=>{
              if(sheet)checkedChoice.current={key:assemblyKey(taskId,{...visibleDraft,...patch},checking),sheet};
              if(structureMode){setShowDraftModel(true);setAutomatic(true);setModelMode("cabinet");}
              edit(patch);
            }}:undefined}
            replaceRef={replaceRef} onTrial={openTrial} onLocateFix={id=>{
            setShowDraftModel(true);setModelMode("cabinet");setAutomatic(true);selectTrial(id);requestLocate(n=>n+1);
          }} model={(visibleDraft ?? spec).model} items={items} standard={selected?.standardParts ?? task?.parts.standard ?? []} editing={editing}
            standardLabel={local ? "柜型标配" : undefined}
            canRequest={canRequest && !draft} disabled={submitting} meshParts={meshParts} selectedPart={selectedPart}
            onSelect={locateMeshPart}
            onRequest={startChange} onChange={(parts,releases) => edit(releases?
              {parts,mountUpdates:{...releases,...visibleDraft?.mountUpdates}}:{parts})} /></div>
        </>}
        {workflow}
      </div>}
      <section className="engineering-card eng-cabinet-model" data-mode={modelMode} data-original={showOriginal || undefined}
        data-assembly-view={assemblyView || undefined} aria-labelledby="engineering-viewport-title">
        <header className="eng-cabinet-model-header">
          <div className="eng-model-caption">
            {assemblyView && !showOriginal && <Button type="button" size="sm" variant="secondary" className="eng-config-fold"
              aria-label={(panelFolded ? "展开" : "收起") + (materialsVisible ? "物料栏" : "配置栏")}
              title={(panelFolded ? "展开" : "收起") + (materialsVisible ? "物料栏" : "配置栏")}
              aria-expanded={!panelFolded} aria-controls="eng-cabinet-settings" onClick={() => setPanelFolded(value => !value)}>
              {panelFolded ? <><PanelRightOpen size={17} />{materialsVisible?"清单":"配置"}</> : <PanelRightClose size={17} />}
            </Button>}
            <div>
              <div className="eng-model-heading">
                <h2 id="engineering-viewport-title">{showOriginal ? "原图核对" : drawingMode ? "工程出图" : holeMode && plateName ? plateName
                  : showingDraft ? "草稿三维" : "整柜三维"}</h2>
                {assemblyView && viewSpec && <small>
                  {viewSpec.model} · {viewSpec.model === "AE-202" ? "双开门" : hingeName(viewSpec.doorHinge).split("（")[0]}
                </small>}
              </div>
              <p>{holeMode && plate.face ? [plate.face.width, plate.face.height].join(" × ") + " mm"
                : (drawingMode ? spec.model + " · " + (spec.model === "AE-202" ? "双开门" : hingeName(spec.doorHinge)) + " · " : "")
                  + dimensionFields.map(([key]) => (viewSpec ?? spec).dimensions[key]).join(" × ") + " mm"}</p>
            </div>
          </div>
          <div className="eng-cabinet-model-state">
            {moving?<small className="ae-sub">请先应用或取消调位</small>:<IssueButton/>}
            {available && !showOriginal && <Button size="sm" variant="secondary" onClick={()=>{
              setModelMode("cabinet"); setAutomatic(value=>!value);
            }}>{automatic?"查看原模型":"返回装配"}</Button>}
            {!local && !structureMode && !showOriginal && visibleDraft && working && <Button size="sm" variant="secondary" onClick={() => {
              setPendingView(undefined);
              setShowDraftModel(value => !value);
              setModelMode("cabinet");
            }}>{showDraftModel ? "查看生效三维" : "查看草稿三维"}</Button>}
            <span role="status" className="eng-cabinet-state" data-state={selected?.state}>
              {showOriginal ? (visibleDraft ? "草稿 · " : "") + task?.drawingRevision
                : pendingView ? "生成后进入" + (pendingView.target === "holes" ? "开孔" : "出图")
                : assemblyView && visibleDraft && !running && !showingDraft && automatic ? "编辑草稿"
                : usingPlateReview ? "新规格板面" : selected ? (showingDraft && selected.state === "ready" ? "草稿已生成"
                : drawingMode && selected.state === "ready" ? "三维已归档" : previewStates[selected.state]) : "待生成"}
            </span>
          </div>
          <CabinetViews active={showOriginal ? undefined : requestedMode === "audit" ? "audit" : modelMode}
            pending={pendingView?.target} onSelect={selectView} />
        </header>
        {task && <EngineeringOriginal task={task} active={showOriginal} />}
        {running ? <WorkProgress key={running.jobId || running.revision} id={running.jobId}
          title="生成三维" label={running.stage || previewStates[running.state]} value={running.progress} />
          : plateReview && inProgress(plateReview) ? <WorkProgress key={plateReview.jobId} id={plateReview.jobId}
            title="更新板面" label={plateReview.stage || "生成开孔基准"} value={plateReview.progress} />
          : modelMesh.loading ? <WorkProgress label="读取三维网格和板面" delayed /> : null}
        {order && <OrderOriginal order={order} open={orderOriginal} close={()=>setOrderOriginal(false)}
          split={splitOriginal} onSplit={()=>{
            if (!splitOriginal && (drawingMode || requestedMode === "audit")) selectView("cabinet");
            setOrderOriginal(true);
            setSplitOriginal(value => !value);
          }} onCapture={setCapture} disabledReason={captureError} />}
        {requestedMode === "audit" && !available && <div className="eng-cabinet-message" role="status">
          <span>{running ? "三维生成中，请稍后再检查。" : incomplete ? "请先补全柜体尺寸和开门方向。"
            : "当前工程没有可检查的装配清单，请先打开可用的装配配置。"}</span>
          <Button variant="secondary" size="sm" onClick={() => selectView("cabinet")}>返回装配</Button>
        </div>}
        {drawingMode && selected?.state === "ready" ? <CabinetDrawings key={taskId+":"+selected.revision+":"+showingDraft} project={project} workspace={local}
          restore={paperPosition?.ref===taskId+":"+selected.revision?paperPosition:undefined}
          onRestore={(no,key)=>rememberPaper({ref:taskId+":"+selected.revision,no,key})}
          go={(mode,id,face)=>{
            selectView(mode);
            if(id)selectTrial(id);
            if(mode==="holes"&&face&&visibleFaces.some(f=>f.id===face))plate.selectFace(face);
          }}
          snapshot={frozenBom} bomSource={bomSource}
          onUpgrade={canRequest&&!storedDraft&&!visibleDraft&&!hasOrderDraft ? next=>{
            setConfiguration(next);
            selectRevision(next.activeRevision);
            alignDrawingLink(next.activeRevision);
            setModelMode("drawings");
            selectTrial("");
            rememberPaper(undefined);
            setRefresh(value=>value+1);
          }:undefined}
          revision={selected.revision} label={showingDraft ? "草稿三维" : revisionLabel(selected.revision)}
          historical={historical} draftGeometry={showingDraft} pendingDraft={Boolean(visibleDraft && !showingDraft || hasOrderDraft)}
          onArchive={orderLine && !historical && !orderLine.drawings ? ()=>setRefresh(value=>value+1) : undefined}
          onViewArchive={showingDraft && revision?.state === "ready" ? () => setShowDraftModel(false) : undefined}
          model={frozenBom?<EngineeringAssembly stock={assemblyStock(selected ?? spec)} project={taskId} live={undefined} retryLive={recheck} readOnly reviewOpen={false} onReviewClose={()=>{}}
            items={selected.parts??[]} frozen={frozenBom} cabinet={modelMesh.mesh} revision={selected.revision}
            savedHoles={selected.holes} fallback={model} selectedId={trialSelection} onPick={selectTrial}
            onAdjust={()=>{}} onApply={()=>{}} replace={()=>{}} onHinge={()=>{}} onLock={()=>{}} onFixing={()=>{}}/>:model}
          disabled={submitting || switching} onRevision={openRevision} />
        : holeMode && baseFace ? <BaseWindowBoard key={[taskId,baseFace.id,baseFace.width,baseFace.height,JSON.stringify(baseCut),!!visibleDraft].join("/")}
          face={baseFace} cut={baseCut} legacy={!visibleDraft&&!baseHost?.windowRevision} draft={editing&&visibleDraft?visibleDraft:undefined} apply={edit} dirty={markWindow}
          start={!draft&&canRequest?startChange:undefined}/>
        : holeMode && !modelMesh.error ? modelMesh.mesh && plate.face && currentBoard && selected ? <CabinetPlateView key={formKey}
          project={taskId} mesh={plate.face.id==="inner"&&innerMesh?innerMesh:modelMesh.mesh} face={plate.face} name={plateName} board={currentBoard}
          revision={usingPlateReview ? "新规格预览" : showingDraft ? "草稿三维" : revisionLabel(selected.revision)}
          holes={plate.faceHoles} archivedHoles={archivedHoles} archivedLocks={oldLockHoles} linked={linkedHoles} editable={canManagePlate}
          onRemove={removePlateHoles} undo={deletionUndo} onUndo={undoPlateRemoval}
          manual={manualForms[formKey]} onManual={updateManualForm} onSaveManual={saveManualHole}
          canUndoManual={canUndoManual} onUndoManual={undoManualHole} />
          : <div className="eng-plate-empty" role="status">{inProgress(plateReview??undefined)||submitting&&needsPlateReview ? "正在准备板面…" : modelMesh.loading ? "正在读取 CAD 板面…" : "暂无可用的加工板面"}</div>
        : available && automatic ? <EngineeringAssembly stock={assemblyStock(trialSource ?? selected ?? spec, locks?.structure?.gauge.door)} project={taskId} live={locks} retryLive={recheck}
            materialHost={materialsVisible ? materialHost : null} originalActive={showOriginal} originalSheet={activeSheet} onQuestion={question}
            originalBoards={revision?.boards} draftBoards={boards}
            onApply={patch=>{setError("");setSaveNotice("");edit(patch);}}
            replace={(id,restore)=>replaceRef.current?.(id,restore)}
            startEdit={canRevise&&!draft&&!showOriginal?editConfiguration:undefined}
            undo={canReplay&&draftSync.canUndo?()=>replay(false):undefined}
            readOnly={!editing || showOriginal || editPanel==="holes"} reviewOpen={requestedMode === "audit"}
            onReviewClose={adjust => setModelMode(adjust ? "cabinet" : reviewOrigin.current)}
            onFixing={(fixingSettings,reselect,position)=>{
              setError(""); setSaveNotice("");
              const parts=items.filter(p=>!["30102000002","30104000002","30199000155","30199000156"].includes(p.code));
              if(reselect&&parts.length!==items.length&&!window.confirm("按门板设置重新匹配门锁与锁杆，替换当前草稿的锁具选配？"))throw new Error("保留原选配");
              if(position&&!reselect){
                const keep=items.map(p=>["30102000002","30104000002"].includes(p.code)?{...p,fitOverrides:undefined}:p);
                edit({fixingSettings,parts:keep,lockRules:{}});
              }else edit(reselect?{fixingSettings,parts,lockRules:{},assemblyOptions:dropLockChoices(draft?.assemblyOptions)}:{fixingSettings});
            }} onHinge={hingeSettings=>{
              setError(""); setSaveNotice(""); edit({hingeSettings,...(!draft?.hingeSettings?.sides&&hingeSettings.sides?{lockRules:Object.fromEntries((locks?.groups??[]).filter(g=>g.rule).map(g=>[g.id,{rule:g.rule,...draft?.lockRules?.[g.id]}]))}:{})});
            }} onLock={lockRules=>{
              setError(""); setSaveNotice(""); edit({lockRules});
            }} revision={revision?.revision}
            locateRequest={locateRequest} onSnapshot={local ? rememberSheet : undefined}
            draft={trialSource} items={trialSource?.parts??selected?.parts??items} frozen={frozenBom} savedHoles={selected?.holes}
            selectedId={trialSelection} onPick={selectTrial} onAdjust={openTrial}
            cabinet={!trialSource||matchingGeometry?modelMesh.mesh:undefined}
            fallback={editing&&trialSource&&items.length?<LiveTrial items={items} source={trialSource} id={trialSelection}
              select={selectTrial} edit={openTrial} cabinet={matchingGeometry?modelMesh.mesh:undefined} fallback={model}/>:model}/>
          : model}
        {drawingMode && workflow}
      </section>
    </div>}
    {cutting&&holeMode&&plate.face&&canManagePlate&&visibleDraft&&locks?.sheet&&<CutDialog
      project={taskId} faces={panelFaces} face={plate.face.id} sheet={locks.sheet} draft={visibleDraft}
      close={()=>setCutting(false)} apply={(patch,review)=>{
        setCutting(false);setError("");edit(patch);
        if(review)beginProblems();
      }}/>}
    <IssueList rows={problemRows} open={revealed} showIgnored={showIgnored} busy={!!visibleDraft&&!incomplete&&!locks||submitting}
      repair={editing&&visibleDraft&&locks?.sheet&&library.current.length?{sheet:locks.sheet,draft:visibleDraft,project:taskId,
        apply:patch=>{edit(patch);recheck();},inspect:inspectOptions}:undefined}
      dismiss={()=>{announced.current=sign;reveal(false);if(!repairing)sourceView.current=undefined;}} resolve={handleIssue} again={recheck}
      proceed={resume&&!problemRows.some(blocks)?continueWork:undefined}
      label={resume==="save"?"继续保存":resume==="change"?"继续送审":resume==="holes"?"继续开孔":"继续出图"}/>
    {spec && <GenerateDialog target={generateFor}
      spec={(visibleDraft ?? spec).model + " · " + dimensionFields.map(([key]) => (visibleDraft ?? spec).dimensions[key] || "—").join(" × ") + " mm"}
      explanation={local ? "保存当前修订，" : draft ? "仅生成草稿，不送审。" : "按交接配置生成，"}
      issue={generationBlock || generationError} blocked={!!generationBlock || switching}
      onPlates={generateFor==="holes"&&editing&&!incomplete?()=>{setGenerateFor(undefined);setModelMode("holes");void previewNewPlates();}:undefined}
      submitting={submitting} onClose={()=>setGenerateFor(undefined)} onGenerate={generateAndOpen} />}
    {trial!==undefined && visibleDraft && editing && <FitStudio start={trial} items={items.map(item=>{
        const row=reviewSheet?.rows.find(r=>!r.depth&&r.id===item.id&&r.modelVersion===item.version);
        return row?.fitting?.datum?{...item,frozenFitting:row.fitting}:item;
      })}
      source={{...visibleDraft,structure:reviewSheet?.structurePlan,gauge:visibleDraft.sheetStock.door?.thickness??reviewSheet?.structurePlan?.gauge.door}} cabinet={matchingGeometry?modelMesh.mesh:undefined}
      close={()=>setTrial(undefined)} apply={(updates,id)=>{
        selectTrial(id);
        if (Object.keys(updates).length) edit({
          lockRules:Object.fromEntries(Object.entries(visibleDraft.lockRules??{}).filter(([key])=>!updates[key.split("/")[0]])),
          parts:items.map(p=>updates[p.id] ? {...p,fitOverrides:updates[p.id]} : p)
        });
      }}/>}
    {capture && orderOriginal && capture.fileId === order?.fileId && selected &&
      <DrawingOpeningDialog capture={capture} faceId={plate.face?.id}
        boards={panelFaces.map(f=>({id:f.id, name:cabinetFaceName(f, selected.model, rightHand), width:f.width, height:f.height}))}
        disabledReason={captureError} onCancel={()=>setCapture(undefined)} onApply={importCapture} />}
    {holeImport && importOpen && plate.face && selected && <HoleImportDialog project={taskId} face={plate.face}
      linked={owned.length || !visibleDraft || locks?.sheet ? owned : oldLockHoles} capture={holeImport.capture}
      name={plateName} holes={holes} geometryRevision={selected.revision} plateReview={usingPlateReview} draftGeometry={Boolean(draftModel)}
      draftVersion={draftSync.version}
      rightHand={rightHand} boards={panelFaces.map(face => ({ id: face.id,
        name: cabinetFaceName(face, selected.model, rightHand), count: plate.counts.get(face.id) ?? 0 }))}
      onBoardChange={plate.selectFace}
      onPickOriginal={order?.fileId && !captureError ? ()=>{setHoleImport(null);setSplitOriginal(false);setOrderOriginal(true);} : undefined}
      opener={holeImport.opener} saveDraft={draftSync.flush} onClose={() => setHoleImport(null)} onApplied={showAppliedHoles} />}
    {stockDetail && <SheetStockDialog key={stockDetail.key} board={stockDetail.board} editable={editing&&!(stockDetail.key==="brace"&&fixedBrace)} catalog
      choice={draft?.sheetStock[stockDetail.key]} onClose={() => setStockDetail(null)}
      onCloseFocus={event => { event.preventDefault(); stockDetail.opener.focus({ preventScroll: true }); }}
      restore={draft?.sheetStock[stockDetail.key] && stockDetail.key !== "body" ? () => {
        const sheetStock = { ...draft.sheetStock };
        if (!local && stockDetail.key === "mount" && source?.mountMaterial && source.sheetStock.mount) {
          sheetStock.mount = source.sheetStock.mount;
        } else {
          delete sheetStock[stockDetail.key];
        }
        edit({ sheetStock });
        setStockDetail(null);
      } : undefined}
      onApply={choice => {
        if (draft) edit({ sheetStock: { ...draft.sheetStock, [stockDetail.key]: choice } });
        setStockDetail(null);
      }} />}
    <Dialog open={Boolean(revisionReview)} onOpenChange={open => { if (!open && !submitting) setRevisionReview(null); }}>
      <DialogContent className="arc-workbench-theme eng-theme eng-config-dialog eng-approval-dialog"
        title="确认配置变更" closeLabel="关闭变更确认"
        description={revisionReview
          ? `${project?.name} · 当前 ${revisionLabel(revisionReview.revision)} · ${revisionReview.differences.length} 项变更` : undefined}
        onOpenAutoFocus={event => { event.preventDefault(); returnToEdit.current?.focus(); }}
        onCloseAutoFocus={event => {
          if (saveButton.current && !saveButton.current.disabled) {
            event.preventDefault();
            saveButton.current.focus();
          }
        }}>
        <div className="eng-revision-diff">
          <WorkbenchTable className="eng-config-diff" aria-label="配置变更对比">
            <thead><tr><th scope="col">参数</th><th scope="col">原值</th><th scope="col">新值</th></tr></thead>
            <tbody>{revisionReview?.differences.map((entry, index) => <tr key={entry.label + "-" + index}>
              <th scope="row">{entry.label}</th><td>{entry.before}</td><td>{entry.after}</td>
            </tr>)}</tbody>
          </WorkbenchTable>
        </div>
        {actionError && <p role="alert" className="eng-config-error">{actionError}</p>}
        <div className="eng-config-dialog-actions">
          <Button ref={returnToEdit} variant="secondary" size="sm" disabled={submitting}
            onClick={() => setRevisionReview(null)}>返回编辑</Button>
          <Button variant="primary" size="sm" className="eng-primary-action" disabled={submitting || !revisionReview}
            loading={submitting} onClick={() => { if (revisionReview) void generate(revisionReview); }}>确认变更并生成</Button>
        </div>
      </DialogContent>
    </Dialog>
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
  </div></WorkContext.Provider>;
}

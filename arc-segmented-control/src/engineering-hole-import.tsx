import { WorkProgress } from "./task-center";
import { ArrowLeft, ArrowRight, Clipboard, FileUp, FlipHorizontal2, LockKeyhole, RotateCcw, Redo2, Undo2, Scan, ScanLine, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent } from "react";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import { applyHoleImports, getHoleContourRoles, getHoleImport, holeImportFileUrl, requestHoleDatum, startHoleImport, type CabinetFace,
  type CabinetHole, type HoleContourIssue, type HoleDatum, type HoleDatumState, type HoleImportDrawing, type HoleImportStatus, type ImportedCabinetHole,
  type SavedCabinetDraft } from "./engineering-api";
import { HoleCanvas, HoleOutline, ImportMarker } from "./engineering-hole-canvas";
import { alignHolePoint, automaticPlateFrame, boundsOf, datumCorners, dimensionsOf, edgeClearance, encloses, holeSizeText, includeOpening, includesPoint,
  millimetres, nearPlateDimension, openingCapacity, openingCapacityMessage, outlineDistance, placeHoleGroup, projectOpening, sameOpening,
  isPunch, selectableProfile, shapeNames, sourcePlateFrames,
  suggestPlateFrame, unitScales, correspondingAnchor, guidePoints, manualFrameAt, middleOf, nearestPitch, offsetDatum,
  type Bounds, type Candidate, type Placement, type PlateFrame, type Point, type Turn } from "./engineering-hole-placement";
import { engineeringSelectPopup } from "./engineering-project-picker";
import { HoleSaveReview, type HoleReviewRow } from "./engineering-hole-save-review";
import "./engineering-hole-import.css";

type Ready = Extract<HoleImportStatus, { state: "ready" }> & {
  fromDrawing?: boolean;
  frames: ReadonlySet<number>;
  review: ReadonlySet<number>;
};
type BoardOption = { id: string; name: string; count: number };
type PendingBoard = { id: string; name: string; selectedCount: number; reviewCount: number };
type Alignment = {
  mode?: "datum";
  paired?: boolean;
  fixedVersion?: string;
  offset?: { x: string; y: string };
  from: Point | null;
  target: { u: string; v: string } | null;
  turn: Turn;
  flip: boolean;
};
type HoleRemoval = {
  selected: number[];
  review: number[];
  staged: ImportedCabinetHole[];
  draftVersion: number;
};
type BoardPlacement = {
  selected: Set<number>;
  reviewContours: Set<number>;
  confirmedOpenings: Set<number>;
  confirmedFrames: Set<number>;
  sourceFrame: PlateFrame | null;
  manual: Alignment | null;
  adjusting: boolean;
  focus: number | null;
  removal: HoleRemoval | null;
};
type PlacementEdit = Partial<BoardPlacement> | ((previous: BoardPlacement) => Partial<BoardPlacement>);
const emptyAlignment: Alignment = { from: null, target: null, turn: 0, flip: false };
const emptyPlacement: BoardPlacement = {
  selected: new Set(), reviewContours: new Set(), sourceFrame: null,
  confirmedOpenings: new Set(), confirmedFrames: new Set(),
  manual: null, adjusting: false, focus: null, removal: null,
};
const sourceLimit = 5 * 1024 * 1024;
const rotations = [0, 90, 180, 270] as const;
const measurementUnits = [
  { value: "mm", label: "毫米" }, { value: "cm", label: "厘米" },
  { value: "m", label: "米" }, { value: "inch", label: "英寸" },
];
const issueOutline = ({ width, height }: HoleContourIssue) => ({ type: "rectangle" as const, width, height });
const issueReasons = {
  gap: "轮廓端点未闭合",
  branch: "轮廓有分叉，无法确定完整边线",
  multiple: "同一组线弧连成多个闭环",
};

function encodeFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("无法读取图纸文件，请重新选择。"));
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(file);
  });
}

function drawingBounds(geometry: HoleImportDrawing) {
  if (geometry.drawing) return geometry.drawing;
  if (geometry.image) return { left: 0, right: geometry.image.width, bottom: 0, top: geometry.image.height };
  const boxes = [...geometry.holes.map(hole => boundsOf(hole, hole)),
    ...(geometry.contourIssues ?? []).map(issue => boundsOf(issueOutline(issue), issue))];
  if (!boxes.length) return { left: 0, right: 1, bottom: 0, top: 1 };
  return { left: Math.min(...boxes.map(box => box.left)), right: Math.max(...boxes.map(box => box.right)),
    bottom: Math.min(...boxes.map(box => box.bottom)), top: Math.max(...boxes.map(box => box.top)) };
}

function snap(point: Point, targets: Iterable<Point>, radius: number) {
  let closest = point;
  let distance = radius;
  for (const target of targets) {
    const next = Math.hypot(point.x - target.x, point.y - target.y);
    if (next <= distance) { closest = target; distance = next; }
  }
  return closest;
}

function* sourceDatums(geometry: HoleImportDrawing, point: Point, radius: number, frame: Bounds) {
  yield middleOf(frame);
  for (const shape of geometry.holes) {
    yield shape;
    if (shape.type === "rectangle") {
      const rect = boundsOf(shape, shape);
      if (Math.min(Math.abs(point.x - rect.left), Math.abs(point.x - rect.right)) <= radius) {
        for (const corner of datumCorners(rect)) yield corner.point;
      }
    }
  }
  yield* guidePoints(geometry, point, radius);
}

function pickedHole(holes: Candidate[], point: Point, tolerance: number) {
  return holes.filter(hole => includesPoint(boundsOf(hole, hole), point)
    && outlineDistance(hole, hole, point) <= tolerance)
    .sort((a, b) => dimensionsOf(a).reduce((w, h) => w * h) - dimensionsOf(b).reduce((w, h) => w * h))[0];
}

const boardCenter = (hole: CabinetHole) => ({ x: hole.u, y: hole.v });

type DatumCorners = ReturnType<typeof datumCorners>;
const cornerAtDatum = (point: Point, corners: DatumCorners) =>
  corners.find(corner => Math.hypot(point.x - corner.point.x, point.y - corner.point.y) < 1e-6)?.label ?? null;

function cornerAt(point: Point, corners: DatumCorners, radius: number) {
  const nearest = snap(point, corners.map(corner => corner.point), radius);
  return corners.find(corner => corner.point === nearest);
}

function DatumPins({ corners, hovered, size }: { corners: DatumCorners; hovered: string; size: number }) {
  return <g aria-hidden="true" className="eng-import-datum-pins">
    {corners.map(({ label, point }) => <g key={label} data-datum-corner={label}>
      <circle cx={point.x} cy={-point.y} r={size * .26} vectorEffect="non-scaling-stroke" />
      {label === hovered && <ImportMarker point={point} state="hover" size={size} />}
    </g>)}
  </g>;
}

function CornerButtons({ label, corners, disabled, onHover, onSelect }: {
  label: string; corners: DatumCorners; disabled: boolean;
  onHover: (corner: string) => void; onSelect: (point: Point) => void;
}) {
  return <div className="eng-import-corner-buttons" role="group" aria-label={label + "四角"}>
    {corners.map(corner => <Button key={corner.label} size="sm" variant="secondary" disabled={disabled}
      aria-label={label + corner.label} onMouseEnter={() => onHover(corner.label)}
      onMouseLeave={() => onHover("")} onFocus={() => onHover(corner.label)} onBlur={() => onHover("")}
      onClick={() => onSelect(corner.point)}>{corner.label}</Button>)}
  </div>;
}

export function HoleImportDialog({ project, face, name, holes, geometryRevision, plateReview, draftGeometry, draftVersion, rightHand, opener, saveDraft,
  boards, onBoardChange, onClose, onApplied, linked = [], capture, onPickOriginal }: {
  project: string; face: CabinetFace; name: string; holes: CabinetHole[];
  geometryRevision: number; plateReview?:boolean; draftGeometry: boolean; draftVersion: number; rightHand: boolean; opener?: HTMLButtonElement;
  linked?: CabinetHole[]; capture?: File; onPickOriginal?: () => void;
  saveDraft: () => Promise<number | null>;
  boards: BoardOption[];
  onBoardChange: (id: string) => void;
  onClose: () => void;
  onApplied: (saved: SavedCabinetDraft, count: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const running = useRef<AbortController | null>(null);
  const stagedNumber = useRef(0);
  const [source, setSource] = useState<Ready | null>(null);
  const [pending, setPending] = useState("");
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  type Batch = { version: number; holes: ImportedCabinetHole[] } | null;
  type Entry = { batch: Batch; source?: string; face: string; selection: BoardPlacement; version: number };
  const [batch, commitBatch] = useState<Batch>(null);
  const history = useRef<{ undo:Entry[]; redo:Entry[] }>({undo:[],redo:[]});
  const [placements, setPlacements] = useState<Record<string, BoardPlacement>>({});
  const [datumLookup, setDatumLookup] = useState<{ key: string; result?: HoleDatumState; error?: string }>();
  const [datumRetry, retryDatum] = useState(0);
  const sourceId = source?.id;
  const faceId = face.id;
  const datumKey = sourceId + "|" + faceId + "|" + geometryRevision + "|" + plateReview + "|" + draftGeometry;
  const datum = datumLookup?.key === datumKey ? datumLookup.result : undefined;
  const datumError = datumLookup?.key === datumKey ? datumLookup.error : undefined;
  const nextBoard = boards[boards.findIndex(board => board.id === face.id) + 1];
  const selection = placements[face.id] ?? emptyPlacement;
  const staged = batch?.holes ?? [];
  const staleBatch = Boolean(batch && batch.version !== draftVersion);
  const pendingBoards = boards.flatMap(({ id, name }) => {
    const placement = placements[id];
    const selectedCount = placement?.selected.size ?? 0;
    const reviewCount = placement?.reviewContours.size ?? 0;
    return selectedCount || reviewCount ? [{ id, name, selectedCount, reviewCount }] : [];
  });
  const counts = new Map<string, number>();
  for (const hole of staged) counts.set(hole.face, (counts.get(hole.face) ?? 0) + 1);
  const busy = Boolean(pending) || applying;
  const canApply = !busy && !staleBatch && staged.length > 0;
  useEffect(() => () => { running.current?.abort(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    void requestHoleDatum(project, { action: "read", face: faceId, geometryRevision, plateReview, draftGeometry,
      ...(sourceId ? { sourceId } : {}) }, controller.signal).then(result => {
      if (!controller.signal.aborted) setDatumLookup({ key: datumKey, result });
    }).catch(cause => {
      if (!controller.signal.aborted) setDatumLookup({ key: datumKey,
        error: cause instanceof Error ? cause.message : "无法读取固定基准。" });
    });
    return () => controller.abort();
  }, [datumKey, datumRetry, draftGeometry, faceId, plateReview, geometryRevision, project, sourceId]);

  const editPlacement = useCallback((update: PlacementEdit) => {
    setPlacements(previous => {
      const active = previous[faceId] ?? emptyPlacement;
      return { ...previous, [faceId]: { ...active, ...(typeof update === "function" ? update(active) : update) } };
    });
  }, [faceId]);

  function snapshot(id: string): Entry {
    return { batch, source:sourceId, face:id, selection:placements[id] ?? emptyPlacement, version:draftVersion };
  }
  function setBatch(change:(value: Batch)=>Batch) {
    const next = change(batch);
    if (next === batch) return;
    const {undo,redo} = history.current;
    if (staleBatch) undo.length = 0;
    else undo.push(snapshot(faceId));
    if (undo.length > 32) undo.shift();
    redo.length = 0;
    commitBatch(next);
  }
  function step(redo:boolean) {
    const from = redo ? history.current.redo : history.current.undo;
    const to = redo ? history.current.undo : history.current.redo;
    if (busy || staleBatch || from.at(-1)?.version !== draftVersion) return;
    const previous = from.pop()!;
    to.push(snapshot(previous.face));
    commitBatch(previous.batch);
    if (sourceId === previous.source) {
      setPlacements(all=>({...all,[previous.face]:previous.selection}));
    }
    if (previous.face !== faceId) onBoardChange(previous.face);
    setNotice(redo?"已重做孔组操作。":"已撤销孔组操作。");
    setError("");
  }

  async function loadSource(id: string, controller: AbortController, fromDrawing: boolean) {
    const deadline = Date.now() + 240_000;
    while (!controller.signal.aborted) {
      const status = await getHoleImport(project, id, controller.signal);
      if (controller.signal.aborted) return;
      if (status.state === "ready") {
        const roles = await getHoleContourRoles(project, { sourceId: id, geometryRevision, plateReview, draftGeometry }, controller.signal);
        if (controller.signal.aborted) return;
        if (fromDrawing) {
          const candidates = status.geometry.image ? [] : status.geometry.holes.filter(h=>!h.reference && !roles.frames.includes(h.id));
          const selected = new Set(candidates.filter(h=>!roles.review.includes(h.id)).map(h=>h.id));
          const reviewContours = new Set(candidates.filter(h=>roles.review.includes(h.id)).map(h=>h.id));
          setPlacements({[faceId]:{...emptyPlacement, selected, reviewContours, adjusting:true,
            manual:{...emptyAlignment, mode:"datum"}}});
        } else if (status.id !== sourceId) setPlacements({});
        setSource({ ...status, fromDrawing, frames: new Set(roles.frames), review: new Set(roles.review) });
        return;
      }
      if (status.state === "failed") throw new Error(status.message);
      setPending(status.message);
      if (Date.now() > deadline) throw new Error("图纸仍在排队，可稍后重新选择同一文件继续读取。");
      await new Promise(resolve => window.setTimeout(resolve, 650));
    }
  }

  async function readSource(getId: (signal: AbortSignal) => Promise<string>, fromDrawing = false) {
    if (running.current) return;
    setError("");
    setNotice("");
    const controller = new AbortController();
    running.current = controller;
    setPending("正在读取图纸");
    try {
      const id = await getId(controller.signal);
      if (!controller.signal.aborted) await loadSource(id, controller, fromDrawing);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "导入图纸失败。");
    } finally {
      if (!controller.signal.aborted) {
        running.current = null;
        setPending("");
      }
    }
  }

  async function importFile(file: File) {
    if (!/\.(dxf|dwg|png|jpe?g)$/i.test(file.name) || file.size <= 0 || file.size > sourceLimit) {
      setError("请选择 5 MB 以内的 DXF、DWG、PNG 或 JPG 文件。");
      return;
    }
    await readSource(async signal => {
      const draftVersion = await saveDraft();
      if (draftVersion === null) throw new Error("请先完成草稿暂存，再导入孔组。");
      const content = await encodeFile(file);
      const { id } = await startHoleImport(project, { name: file.name, content, face: faceId,
        geometryRevision, plateReview, draftGeometry, draftVersion }, signal);
      return id;
    }, file === capture);
  }

  // Wait until the change draft is mounted. Cancel the first scheduled read in StrictMode.
  useEffect(() => {
    if (!capture) return;
    const timer = window.setTimeout(()=>void importFile(capture),0);
    return () => window.clearTimeout(timer);
  },[capture]);

  async function changeDatum(value: HoleDatum | null) {
    if (!sourceId || !datum || running.current || (!value && datum.state !== "fixed")) return false;
    const controller = new AbortController();
    running.current = controller;
    setPending(value ? "正在固定基准" : "正在解除固定");
    setError("");
    try {
      const action = value ? { action: "lock" as const, sourceId, version: datum.version, datum: value }
        : { action: "unlock" as const, sourceId, version: datum.version as string };
      const result = await requestHoleDatum(project, { ...action, face: faceId, geometryRevision, plateReview, draftGeometry }, controller.signal);
      if (controller.signal.aborted) return false;
      setDatumLookup({ key: datumKey, result });
      return true;
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : "无法保存固定基准。");
        setDatumLookup(undefined);
        retryDatum(value => value + 1);
      }
      return false;
    } finally {
      if (!controller.signal.aborted) {
        running.current = null;
        setPending("");
      }
    }
  }

  function paste(event: ClipboardEvent<HTMLDivElement>) {
    const image = [...event.clipboardData.items].find(item => item.kind === "file" && /image\/(png|jpeg)/.test(item.type));
    const file = image?.getAsFile();
    if (!file) return;
    event.preventDefault();
    void importFile(new File([file], "剪贴板截图." + (file.type === "image/jpeg" ? "jpg" : "png"), { type: file.type }));
  }

  async function pasteImage() {
    setNotice("");
    try {
      const entries = await navigator.clipboard.read();
      for (const entry of entries) {
        const type = entry.types.find(value => value === "image/png" || value === "image/jpeg");
        if (!type) continue;
        const blob = await entry.getType(type);
        return void importFile(new File([blob], "剪贴板截图." + (type === "image/jpeg" ? "jpg" : "png"), { type }));
      }
      setNotice("剪贴板里没有截图。");
    } catch {
      setNotice("复制截图后按 Ctrl+V，或选择图片文件。");
    }
  }

  function stageBoard(added: ImportedCabinetHole[], existingContours: number[], next?: BoardOption) {
    if (busy || staleBatch || !added.length || added.some(hole => hole.face !== face.id)) return;
    const records = added.map(hole => ({ ...hole, id: "暂存 " + ++stagedNumber.current }));
    const settled = new Set([...existingContours, ...added.map(hole => hole.sourceContourId)]);
    setBatch(previous => ({ version: previous?.version ?? draftVersion, holes: [...(previous?.holes ?? []), ...records] }));
    editPlacement(previous => ({
      selected: new Set([...previous.selected].filter(id => !settled.has(id))),
      reviewContours: new Set([...previous.reviewContours].filter(id => !settled.has(id))),
      confirmedOpenings: new Set([...previous.confirmedOpenings,
        ...added.filter(hole => hole.confirmedOpening).map(hole => hole.sourceContourId)]),
      focus: null,
    }));
    setError("");
    setNotice(name + "已暂存 " + added.length + " 孔。");
    if (next) onBoardChange(next.id);
  }

  function removeStagedBoard() {
    setBatch(previous => {
      if (!previous) return null;
      const holes = previous.holes.filter(hole => hole.face !== face.id);
      return holes.length ? { ...previous, holes } : null;
    });
    editPlacement({ removal: null });
    setNotice(name + "的暂存孔组已撤回。");
    setError("");
  }

  function removeImportHoles(contourIds: number[], stagedIds: string[], aliases: number[]) {
    if (busy) return;
    const requested = new Set(contourIds);
    const contours = new Set([...contourIds, ...aliases]);
    const stagedKeys = new Set(stagedIds);
    const removal = {
      selected: [...selection.selected].filter(id => contours.has(id)),
      review: [...selection.reviewContours].filter(id => contours.has(id)),
      staged: staged.filter(hole => hole.face === faceId && stagedKeys.has(hole.id)),
      draftVersion: batch?.version ?? draftVersion,
    };
    const count = [...removal.selected, ...removal.review].filter(id => requested.has(id)).length + removal.staged.length;
    if (!count) return;
    const removedIds = new Set(removal.staged.map(hole => hole.id));
    setBatch(previous => {
      if (!previous || !removedIds.size) return previous;
      const kept = previous.holes.filter(hole => !removedIds.has(hole.id));
      return kept.length ? { ...previous, holes: kept } : null;
    });
    editPlacement(previous => ({
      selected: new Set([...previous.selected].filter(id => !contours.has(id))),
      reviewContours: new Set([...previous.reviewContours].filter(id => !contours.has(id))),
      focus: null,
      removal,
    }));
    setNotice(name + "已删除 " + count + " 项选孔。");
    setError("");
  }

  function undoImportRemoval() {
    const { removal } = selection;
    if (busy || staleBatch || !removal || removal.draftVersion !== draftVersion) return;
    const restored = removal.staged.filter(hole =>
      ![...holes, ...staged].some(item => item.face === faceId && sameOpening(item, hole)));
    if (holes.length + staged.length + restored.length > openingCapacity) {
      setError(openingCapacityMessage + "请先撤回部分孔位再撤销删除。");
      return;
    }
    if (restored.length) {
      setBatch(previous => ({ version: draftVersion, holes: [...(previous?.holes ?? []), ...restored] }));
    }
    editPlacement(previous => {
      const selected = new Set([...previous.selected, ...removal.selected.filter(id => !previous.confirmedFrames.has(id))]);
      return {
        selected, reviewContours: new Set([...previous.reviewContours, ...removal.review]
          .filter(id => !selected.has(id) && !previous.confirmedFrames.has(id))),
        removal: null,
      };
    });
    setNotice(name + "已撤销删除。");
    setError("");
  }

  function selectBoard(id: string) {
    setError("");
    setNotice("");
    onBoardChange(id);
  }

  function requestClose() {
    if (applying) return;
    if (staged.length && !window.confirm("暂存的孔组还未应用。关闭后将放弃本次暂存，继续关闭？")) return;
    onClose();
  }

  const applyBatch = useCallback(async () => {
    if (!canApply || !batch || running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setError("");
    setNotice("");
    setApplying(true);
    try {
      const saved = await applyHoleImports(project, { holes: batch.holes,
        geometryRevision, plateReview, draftGeometry, draftVersion: batch.version }, controller.signal);
      if (!controller.signal.aborted) onApplied(saved, batch.holes.length);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "应用孔组失败。");
    } finally {
      if (!controller.signal.aborted) {
        running.current = null;
        setApplying(false);
      }
    }
  }, [batch, canApply, draftGeometry, plateReview, geometryRevision, onApplied, project]);

  const actions = <>
    {!source && onPickOriginal && <Button size="sm" variant="secondary" disabled={busy} onClick={onPickOriginal}>
      <ScanLine size={15} aria-hidden="true"/>原图框选</Button>}
    {source && (history.current.undo.length>0 || history.current.redo.length>0) && <>
      <Button size="sm" variant="ghost" title="撤销孔组" aria-label="撤销孔组" onClick={()=>step(false)}
        disabled={busy || staleBatch || history.current.undo.at(-1)?.version !== draftVersion}><Undo2 size={15}/></Button>
      <Button size="sm" variant="ghost" title="重做孔组" aria-label="重做孔组" onClick={()=>step(true)}
        disabled={busy || staleBatch || history.current.redo.at(-1)?.version !== draftVersion}><Redo2 size={15}/></Button>
    </>}
    <Button size="sm" variant={source ? "secondary" : "primary"} onClick={() => input.current?.click()}
      disabled={busy}><FileUp size={15} aria-hidden="true" />{source ? "更换图纸" : "选择图纸"}</Button>
    <Button size="sm" variant="secondary" onClick={() => void pasteImage()}
      disabled={busy}><Clipboard size={15} aria-hidden="true" />粘贴截图</Button>
  </>;

  return <Dialog open onOpenChange={open => { if (!open) requestClose(); }}>
    <DialogContent className={"arc-workbench-theme eng-theme eng-import-dialog" + (source ? " eng-import-dialog-loaded" : "")}
      title={"导入孔组 · " + name} closeLabel="关闭孔组导入" onPaste={paste}
      onKeyDown={event=>{
        if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey ||
          (event.target instanceof Element && event.target.closest("input,textarea,select,[contenteditable]"))) return;
        const key = event.key.toLowerCase();
        if (key === "z" || key === "y") {
          event.preventDefault();
          step(key === "y" || event.shiftKey);
        }
      }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        (opener ?? document.querySelector<HTMLElement>(".eng-order-original-button"))?.focus({preventScroll:true});
      }}>
      <input ref={input} type="file" aria-label="孔组图纸" hidden accept=".dxf,.dwg,.png,.jpg,.jpeg"
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void importFile(file);
        }} />
      <div className={source ? "eng-import-filebar" : "eng-import-drop"}
        onDragOver={event => { event.preventDefault(); }}
        onDrop={event => { event.preventDefault(); const file = event.dataTransfer.files[0]; if (file) void importFile(file); }}
        aria-busy={busy}>
        {source ? <a href={holeImportFileUrl(project, source.id, "original")} className="eng-import-filename"
          title="下载导入原图" download>{source.name}</a> : <>
          <span className="eng-import-file-icon"><FileUp size={24} aria-hidden="true" /></span>
          <strong>选择或拖入图纸</strong><small>DXF、DWG、PNG、JPG · 5 MB 以内</small>
        </>}
        <div className="eng-import-buttons">
          {source && <div className="eng-import-board-picker">
            <Select label="目标板面" className="eng-import-board-select" value={face.id}
              options={boards.map(board => {
                const count = counts.get(board.id);
                return { value: board.id, label: board.name + " · " + board.count + " 孔" + (count ? " · 暂存 " + count + " 孔" : "") };
              })}
              popupClassName={engineeringSelectPopup} disabled={busy} onValueChange={selectBoard} />
          </div>}
          {actions}
        </div>
        {!source && <small>也可按 <kbd>Ctrl+V</kbd> 粘贴截图</small>}
        {!source && datum && datum.state !== "empty" && <Button size="sm" variant="secondary" disabled={busy}
          onClick={() => void readSource(async () => datum.sourceId)}>
          {datum.state === "fixed" ? "继续使用固定基准" : "重新核对原图"} · {datum.sourceName}
        </Button>}
      </div>
      {busy && <WorkProgress delayed label={applying ? "应用并核对全部孔组" : pending || "解析孔位"} />}
      {!datum && !datumError && !busy && <WorkProgress delayed label="读取固定基准"/>}
      {datumError && <div className="eng-import-feedback eng-import-error" role="alert">{datumError}
        <Button size="sm" variant="ghost" onClick={() => {
          setDatumLookup(undefined);
          retryDatum(value => value + 1);
        }}>重试基准</Button>
      </div>}
      {(error || staleBatch) && <p className="eng-import-feedback eng-import-error" role="alert">
        {staleBatch ? "工程草稿已更新。请撤回本次暂存，按最新孔位重新核对。" : error}
      </p>}
      {notice && <p className="eng-import-feedback" role="status">{notice}</p>}
      {source ? <PlacementReview key={source.id} source={source} project={project} face={face} name={name} rightHand={rightHand}
        holes={holes} linked={linked} staged={staged} stagedBoards={counts.size} pendingBoards={pendingBoards}
        selection={selection} editPlacement={editPlacement} busy={busy || !datum} staleBatch={staleBatch}
        datumState={datum} onChangeDatum={changeDatum}
        nextBoard={nextBoard} onStage={stageBoard} onUnstage={removeStagedBoard} onBoardChange={selectBoard}
        onRemove={removeImportHoles} onUndoRemove={undoImportRemoval}
        canUndoRemove={selection.removal?.draftVersion === draftVersion && !staleBatch}
        canApply={canApply} onApply={applyBatch} />
        : <footer className="eng-import-footer"><Button variant="secondary" onClick={requestClose}>取消</Button></footer>}
    </DialogContent>
  </Dialog>;
}

function PlacementReview({ source, project, face, name, rightHand, holes, linked = [], staged, stagedBoards, pendingBoards,
  selection, editPlacement, busy, staleBatch, datumState, onChangeDatum, nextBoard, onStage, onUnstage,
  onBoardChange, canApply, onApply, onRemove, onUndoRemove, canUndoRemove }: {
  source: Ready; project: string; face: CabinetFace; name: string; rightHand: boolean; holes: CabinetHole[]; linked?: CabinetHole[]; busy: boolean;
  staged: ImportedCabinetHole[];
  stagedBoards: number;
  pendingBoards: PendingBoard[];
  selection: BoardPlacement;
  editPlacement: (update: PlacementEdit) => void;
  staleBatch: boolean;
  datumState?: HoleDatumState;
  onChangeDatum: (datum: HoleDatum | null) => Promise<boolean>;
  nextBoard?: BoardOption;
  onStage: (holes: ImportedCabinetHole[], existingContours: number[], next?: BoardOption) => void;
  onUnstage: () => void;
  onBoardChange: (id: string) => void;
  canApply: boolean;
  onApply: () => Promise<void>;
  onRemove: (contourIds: number[], stagedIds: string[], aliases: number[]) => void;
  onUndoRemove: () => void;
  canUndoRemove: boolean;
}) {
  const geometry = source.geometry;
  const isImage = Boolean(geometry.image);
  const locked = datumState?.state === "fixed" ? datumState.datum : null;
  const localDatum = Boolean(locked && selection.manual?.fixedVersion === datumState?.version);
  const fixed = localDatum ? null : locked;
  const bounds = useMemo(() => drawingBounds(geometry), [geometry]);
  const board: Bounds = { left: 0, bottom: 0, right: face.width, top: face.height };
  const reverseU = rightHand && (face.uAxis?.[0] ?? 0) < 0;
  const reverseDoorU = reverseU && face.id === "door";
  const boardView = (point: Point) => reverseU ? { x: face.width - point.x, y: point.y } : point;
  const axes = (rightHand ? face.axes.replace(/[左右]/g, side => side === "左" ? "右" : "左") : face.axes).replace(/；/g, " · ");
  const boardHoles = [...holes, ...linked].filter(hole => hole.face === face.id);
  const stagedHoles = staged.filter(hole => hole.face === face.id);
  const boardCorners = [middleOf(board), { x: 0, y: 0 }, { x: face.width, y: 0 }, { x: 0, y: face.height },
    { x: face.width, y: face.height }, ...boardHoles.map(boardCenter), ...stagedHoles.map(boardCenter)];
  const [unit, setUnit] = useState(geometry.unit);
  const [scalePoints, setScalePoints] = useState<Point[]>([]);
  const [distance, setDistance] = useState("");
  const [imageScale, setImageScale] = useState(0);
  const [showProfiles, setShowProfiles] = useState(false);
  const [reviewPending, setReviewPending] = useState(false);
  const [saveReview, setSaveReview] = useState<{ next?: BoardOption; checked: Set<number> } | null>(null);
  const [deleteMode, setDeleteMode] = useState(false);
  const [deleteKeys, setDeleteKeys] = useState<Set<string>>(new Set());
  const [stagedFocus, setStagedFocus] = useState<string | null>(null);
  const [showIssues, setShowIssues] = useState(false);
  const [pickingFrame, setPickingFrame] = useState(false);
  const [frameMiss, setFrameMiss] = useState(false);
  const [sourceFocus, setSourceFocus] = useState<Bounds | null>(null);
  const [targetFocus, setTargetFocus] = useState<Bounds | null>(null);
  const [sourceHover, setSourceHover] = useState("");
  const [targetHover, setTargetHover] = useState("");
  const [acknowledgedDatum, acknowledgeDatum] = useState<string | null>(null);
  const applyButton = useRef<HTMLButtonElement>(null);
  const boardHeading = useRef<HTMLHeadingElement>(null);
  const focusBoardAfterReview = useRef(false);
  const saveTrigger = useRef<HTMLElement | null>(null);
  const hasPending = pendingBoards.length > 0;
  const canRequestApply = canApply || (!busy && !staleBatch && hasPending);
  const requestApply = useCallback(() => {
    if (!canRequestApply || reviewPending || saveReview || deleteMode) return;
    if (hasPending) setReviewPending(true);
    else void onApply();
  }, [canRequestApply, deleteMode, hasPending, onApply, reviewPending, saveReview]);

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      if (!event.repeat) requestApply();
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [requestApply]);

  const { selected, manual, focus, reviewContours, confirmedOpenings, confirmedFrames } = selection;
  const adjusting = selection.adjusting && !fixed;
  const byDatum = !fixed && (manual?.mode === "datum" || isImage);
  const calibrating = isImage && !locked && !imageScale && scalePoints.length < 2;
  const pixelDistance = scalePoints.length === 2 ? Math.hypot(scalePoints[1].x - scalePoints[0].x, scalePoints[1].y - scalePoints[0].y) : 0;
  const estimatedScale = isImage ? (pixelDistance > 0 && Number(distance) > 0 ? Number(distance) / pixelDistance : imageScale)
    : unit ? unitScales[unit] : 0;
  const scale = locked?.scale ?? estimatedScale;
  const frameIds = useMemo(() => new Set([...source.frames, ...confirmedFrames]), [source.frames, confirmedFrames]);
  const possibleFrameIds = useMemo(() => new Set([
    ...frameIds, ...[...source.review].filter(id => !confirmedOpenings.has(id)),
  ]), [frameIds, source.review, confirmedOpenings]);
  const frames = useMemo(() => sourcePlateFrames(geometry, face, scale, frameIds), [geometry, face, scale, frameIds]);
  const candidates = useMemo(() => geometry.holes.filter(hole => selected.has(hole.id)), [geometry, selected]);
  const issues = useMemo(() => (geometry.contourIssues ?? []).filter(issue => {
    if (!nearPlateDimension(issue.width, face.width, scale) || !nearPlateDimension(issue.height, face.height, scale)) return true;
    const extent = boundsOf(issueOutline(issue), issue);
    const frame = suggestPlateFrame(geometry, face, scale,
      { left: issue.x, right: issue.x, bottom: issue.y, top: issue.y }, undefined, possibleFrameIds);
    return !frame || (["left", "right", "bottom", "top"] as const).some(edge => Math.abs(extent[edge] - frame[edge]) * scale > .2);
  }), [geometry, face, scale, possibleFrameIds]);
  const awaitingContours = useMemo(() => geometry.holes.filter(hole => reviewContours.has(hole.id)), [geometry, reviewContours]);
  const awaitingIssues = useMemo(() => (geometry.contourIssues ?? []).filter(issue => reviewContours.has(issue.id)),
    [geometry, reviewContours]);
  const sourceFrame = useMemo(() => selection.sourceFrame ?? (byDatum ? null : automaticPlateFrame(frames, geometry, face,
    candidates.length ? candidates : [...awaitingContours, ...awaitingIssues], scale, possibleFrameIds)),
    [byDatum, selection.sourceFrame, frames, geometry, face, candidates, awaitingContours, awaitingIssues, scale, possibleFrameIds]);
  useEffect(() => {
    if (datumState && !fixed && sourceFrame && !selection.sourceFrame) {
      editPlacement({ sourceFrame });
    }
  }, [datumState, editPlacement, fixed, selection.sourceFrame, sourceFrame]);
  const sourceBasis = sourceFrame ?? bounds;
  const sourceCorners = sourceFrame || byDatum ? datumCorners(sourceBasis) : [];
  const targetCorners = datumCorners(board);
  const previewSource = sourceCorners.find(corner => corner.label === sourceHover);
  const previewTarget = targetCorners.find(corner => corner.label === targetHover);
  // The registered top view uses the right-hand corner. Door views use the left.
  const fromRight = face.id === "top";
  const automatic = sourceFrame && !byDatum ? { x: fromRight ? sourceFrame.right : sourceFrame.left, y: sourceFrame.bottom } : null;
  const alignment = manual ?? emptyAlignment;
  const from = fixed?.from ?? alignment.from ?? automatic;
  const turn = fixed?.turn ?? alignment.turn;
  const flip = fixed?.flip ?? alignment.flip;
  const automaticTarget = boardView({ x: fromRight !== flip ? face.width : 0, y: 0 });
  const target = fixed ? { u: String(fixed.to.x), v: String(fixed.to.y) } : alignment.target
    ?? (automatic ? { u: String(automaticTarget.x), v: "0" } : { u: "", v: "" });
  const offset = (!fixed && alignment.offset) || { x: "0", y: "0" };
  const to = target.u.trim() && target.v.trim() && [target.u, target.v, offset.x, offset.y].every(value => Number.isFinite(Number(value)))
    ? offsetDatum({ x: Number(target.u), y: Number(target.v) }, { x: Number(offset.x), y: Number(offset.y) }, reverseU) : null;
  const datum = to ? boardView(to) : null;
  const toolsOnLeft = reverseDoorU ? Boolean(datum && datum.x > face.width / 2) : reverseU;
  const openingCandidates = geometry.holes.filter(hole => !hole.reference && !frameIds.has(hole.id));
  const [layer, setLayer] = useState<"all"|"punch"|"other">("all");
  const [excludeBox, excludeByBox] = useState(false);
  const priorLayer=useRef<{before:Pick<BoardPlacement,"selected"|"reviewContours"|"focus">;after:Set<number>}|null>(null);
  const punch = openingCandidates.filter(hole => isPunch(hole, scale));
  const filtered = !adjusting && scale>0 && layer!=="all";
  const inLayer = (hole:Candidate) => !filtered || isPunch(hole,scale)===(layer==="punch");
  const selectable = openingCandidates.filter(inLayer).filter(hole => hole.type !== "profile" ||
    (showProfiles || selected.has(hole.id) || hole.crossLayerEdges || hole.reviewReason) && selectableProfile(hole));
  const selectableIds = new Set(selectable.map(hole => hole.id));
  const profilesAvailable = !isImage && openingCandidates.some(selectableProfile);
  const transform = datumState && from && to && scale > 0 && Number.isFinite(scale)
    ? { from, to, scale, turn, flip, reverseU } : null;
  const placementDatum = transform && { ...transform,
    sourceCorner: fixed ? fixed.sourceCorner : cornerAtDatum(transform.from, sourceCorners),
    targetCorner: fixed ? fixed.targetCorner : cornerAtDatum(boardView(transform.to), targetCorners),
  };
  const datumAvailable = Boolean(transform);
  const existing = [...holes, ...staged];
  const profileNeedsReview = (shape: Candidate) => shape.type === "profile" && !confirmedOpenings.has(shape.id);
  const ordinary = candidates.filter(shape => !profileNeedsReview(shape));
  const profiles = candidates.filter(profileNeedsReview);
  const place = (contours: Candidate[], against: CabinetHole[] = existing) => transform ? placeHoleGroup({
    ...transform, candidates: contours, sourceId: source.id, face, existing: against, linked, checkMaterial: byDatum || Boolean(fixed),
  }) : [];
  const normalPlacement = place(ordinary);
  const readyHoles = normalPlacement.filter(row => row.state === "new");
  const includingReady = [...existing, ...readyHoles.map(row => row.hole)];
  const placement = [...normalPlacement, ...place(profiles, includingReady)];
  const placed = placement.filter(row => row.state === "new");
  const duplicateCount = placement.filter(row => row.state === "existing").length;
  const overlaps = placed.filter(row => row.overlap);
  const outside = placed.filter(row => edgeClearance(row.hole, face).some(distance => distance < -1e-5));
  const tentativeOpenings = transform ? awaitingContours.flatMap(shape => {
    const hole = projectOpening(shape, transform, face.id, source.id);
    return hole ? [{ id: shape.id, shape: hole, point: boardCenter(hole) }] : [];
  }) : [];
  const tentativeAreas = transform ? awaitingIssues.map(issue => {
    const swap = turn === 90 || turn === 270;
    return { id: issue.id, point: alignHolePoint(issue, transform), shape: { type: "rectangle" as const,
      width: (swap ? issue.height : issue.width) * scale, height: (swap ? issue.width : issue.height) * scale } };
  }) : [];
  const tentative = [...tentativeOpenings, ...tentativeAreas];
  const deletionTargets = [
    ...stagedHoles.map(hole => ({ key: "staged:" + hole.id, shape: hole, point: boardCenter(hole), contourId: null })),
    ...placement.filter(row => row.state !== "existing").map(row => ({
      key: "contour:" + row.source.id, shape: row.hole, point: boardCenter(row.hole), contourId: row.source.id,
    })),
    ...tentativeOpenings.map(item => ({ ...item, key: "contour:" + item.id, contourId: item.id })),
  ];
  const markedTargets = deletionTargets.filter(item => deleteKeys.has(item.key));
  const targetBounds = tentative.reduce((area, item) => includeOpening(area, item.shape, boardView(item.point)),
    [...boardHoles, ...stagedHoles, ...placement.map(row => row.hole)]
      .reduce((area, hole) => includeOpening(area, hole, boardView(boardCenter(hole))), board));
  const conflicts = normalPlacement.filter(row => row.state === "conflict");
  useEffect(()=>{setShowIssues(conflicts.length>0);},[conflicts.length]);
  const inspectedStaged = stagedHoles.find(hole => hole.id === stagedFocus);
  const inspected = inspectedStaged ? undefined : placement.find(row => row.source.id === focus) ?? (focus === null ? conflicts[0] : undefined);
  const pitch = inspected ? nearestPitch(inspected, placement) : undefined;
  const inspectedReview = inspectedStaged || inspected ? undefined : tentativeOpenings.find(row => row.id === focus);
  const inspectedHole = inspectedStaged ?? inspected?.hole ?? inspectedReview?.shape;
  const ready = placement.length > 0;
  const potentialReviews = [...profiles, ...awaitingContours.filter(shape => !source.review.has(shape.id))];
  const reviewPlacement = place(potentialReviews, includingReady);
  const confirmable = reviewPlacement.filter(row => row.state === "new" || row.note === openingCapacityMessage);
  const confirmableIds = new Set(confirmable.map(row => row.source.id));
  const selectedReviews = place(confirmable.filter(row => saveReview?.checked.has(row.source.id)).map(row => row.source), includingReady);
  const selectedReviewHoles = selectedReviews.filter(row => row.state === "new");
  const overCapacity = selectedReviews.some(row => row.state === "conflict");
  const reviewCount = awaitingContours.length + awaitingIssues.length +
    profiles.filter(shape => placement.some(row => row.source.id === shape.id && row.state !== "existing")).length;
  const staleDatum = datumState?.state === "stale" && acknowledgedDatum !== datumState.version ? datumState : null;
  const hasReview = reviewCount > 0 || conflicts.length > 0;
  const canStage = !busy && !staleBatch && !deleteMode && (readyHoles.length > 0 || hasReview);
  const saveLabel = readyHoles.length && !hasReview ? "保存本板 " + readyHoles.length + " 孔" : "保存本板开孔";
  const prompt = !adjusting ? (ready ? (placed.length || conflicts.length ? "点孔核对坐标和净距。" : "当前孔组已存在。")
    : selected.size || reviewContours.size ? (transform ? "核对右侧虚线位置。" : "请手动选取两边的对应基准。")
    : selectable.length || issues.length ? "拖框选孔，单击可补选。" : "当前没有可选轮廓。")
    : calibrating ? "在原图上取两个已知距离的点。"
    : !scale ? (isImage ? "填写两点的实际距离。" : "先确认图纸单位。")
    : pickingFrame ? "在原图上框出板面边界。" : !from ? "在原图上点取孔组基准。" : !datum ? "在目标板面点取对应基准。" : "核对整组方向和落点。";

  function requiresReview(hole: Candidate) {
    return source.review.has(hole.id) || hole.reviewReason === "branch" ||
      Boolean(hole.crossLayerEdges && hole.type === "profile");
  }

  function outlineState(hole: Candidate) {
    if (frameIds.has(hole.id)) return "frame";
    if (inspected?.source.id === hole.id) return "focus";
    if (selected.has(hole.id)) return "selected";
    if (!selectableIds.has(hole.id)) return "reference";
    if (reviewContours.has(hole.id)) return "review-outline";
    return source.review.has(hole.id) && !confirmedOpenings.has(hole.id) ? "possible-frame" : "candidate";
  }

  function targetCoordinates(point: Point) {
    return { u: String(point.x), v: String(point.y) };
  }

  function editAlignment(update: Partial<Alignment>) {
    if (fixed) return;
    editPlacement(previous => {
      const next = { ...(previous.manual ?? emptyAlignment), ...update };
      if (update.paired === undefined && ("from" in update || "target" in update)) next.paired = false;
      if (next.paired && next.from) {
        const point = correspondingAnchor(next.from, sourceBasis, board, next.turn, next.flip);
        next.target = targetCoordinates(boardView(point));
      }
      return { manual: next };
    });
  }

  function startDatum() {
    setPickingFrame(false);
    if (staleDatum) acknowledgeDatum(staleDatum.version);
    editPlacement({ adjusting: true, manual: { ...alignment, mode: "datum",
      ...(fixed ? { fixedVersion: datumState?.version ?? undefined, from: fixed.from,
        target: targetCoordinates(fixed.to), turn: fixed.turn, flip: fixed.flip, paired: false, offset: undefined } : {}),
    } });
  }

  function pickSourceAnchor(point: Point) {
    setPickingFrame(false);
    editAlignment({ from: point, paired: byDatum });
  }

  function restoreAutomatic() {
    setPickingFrame(false);
    if (staleDatum) acknowledgeDatum(staleDatum.version);
    editPlacement({ manual: null, sourceFrame: null, adjusting: false });
  }

  async function toggleFixedDatum() {
    if (busy) return;
    if (fixed) {
      if (!await onChangeDatum(null)) return;
      if (isImage) setImageScale(fixed.scale);
      else {
        const matching = Object.entries(unitScales).find(([, value]) => value === fixed.scale)?.[0];
        if (matching) setUnit(matching as keyof typeof unitScales);
      }
      editPlacement({ manual: { from: fixed.from, target: { u: String(fixed.to.x), v: String(fixed.to.y) },
        turn: fixed.turn, flip: fixed.flip }, adjusting: false });
    } else if (placementDatum) {
      if (await onChangeDatum(placementDatum)) {
        editPlacement({ adjusting: false });
      }
    }
  }

  function excludeContour(id: number) {
    onRemove([id], [], []);
  }

  function addContours(hits: Candidate[], focus: number | null = null, areas: HoleContourIssue[] = []) {
    if (!hits.length && !areas.length) return;
    editPlacement(previous => {
      const selected = new Set(previous.selected);
      const reviewContours = new Set([...previous.reviewContours, ...areas.map(area => area.id)]);
      for (const hole of hits) {
        if (requiresReview(hole) && !previous.confirmedOpenings.has(hole.id)) {
          reviewContours.add(hole.id);
        } else selected.add(hole.id);
      }
      return { selected, reviewContours, focus };
    });
  }

  function settleContour(hole: Candidate, purpose: "opening" | "frame") {
    const { id } = hole;
    editPlacement(previous => {
      const reviewContours = new Set(previous.reviewContours);
      reviewContours.delete(id);
      if (purpose === "frame") return {
        reviewContours, confirmedFrames: new Set([...previous.confirmedFrames, id]), sourceFrame: boundsOf(hole, hole),
      };
      return {
        reviewContours, confirmedOpenings: new Set([...previous.confirmedOpenings, id]),
        selected: new Set([...previous.selected, id]), focus: id,
        ...(source.review.has(id) ? { sourceFrame: null } : {}),
      };
    });
  }

  function locateSourceFrame() {
    setFrameMiss(false);
    if (!sourceFrame || byDatum) {
      setPickingFrame(value => !value);
      return;
    }
    setPickingFrame(false);
    setSourceFocus({ ...sourceFrame });
  }

  useEffect(() => {
    setPickingFrame(false);
    setFrameMiss(false);
    setTargetFocus(null);
    setSourceHover("");
    setTargetHover("");
    setStagedFocus(null);
    setSaveReview(null);
    setDeleteMode(false);
    setDeleteKeys(new Set());
  }, [face.id]);

  function sourceSnap(point: Point, radius: number) {
    return cornerAt(point, sourceCorners, radius)?.point ??
      snap(point, sourceDatums(geometry, point, radius, sourceBasis), radius);
  }

  function targetSnap(point: Point, radius: number) {
    const corner = cornerAt(point, targetCorners, radius);
    return corner ? boardView(corner.point) : snap(boardView(point), boardCorners, radius);
  }

  function chooseFrame(frame: Bounds, id?: number) {
    if (busy) return;
    const clipped = { left: Math.max(frame.left, bounds.left), right: Math.min(frame.right, bounds.right),
      bottom: Math.max(frame.bottom, bounds.bottom), top: Math.min(frame.top, bounds.top) };
    if (clipped.right <= clipped.left || clipped.top <= clipped.bottom) {
      setFrameMiss(true);
      return;
    }
    editPlacement(previous => {
      const changes: Partial<BoardPlacement> = { sourceFrame: clipped,
        manual: { ...(previous.manual ?? emptyAlignment), mode: "datum", from: null, target: null, paired: false } };
      if (id !== undefined) {
        changes.reviewContours = new Set(previous.reviewContours);
        changes.reviewContours.delete(id);
        changes.confirmedFrames = new Set([...previous.confirmedFrames, id]);
      }
      return changes;
    });
    setSourceFocus({ ...clipped });
    setPickingFrame(false);
    setFrameMiss(false);
  }

  function sourcePick(point: Point, radius: number) {
    if (busy) return;
    if (!adjusting) {
      const hole = pickedHole(selectable, point, radius / 4) ?? (filtered && layer==="punch"
        ? selectable.map(h=>({h,d:Math.hypot(h.x-point.x,h.y-point.y)})).filter(o=>o.d<=radius/2).sort((a,b)=>a.d-b.d)[0]?.h
        : undefined);
      setStagedFocus(null);
      if (hole && filtered && (selected.has(hole.id)||reviewContours.has(hole.id))) excludeContour(hole.id);
      else if (hole && selected.has(hole.id)) editPlacement({ focus: hole.id });
      else if (hole) addContours([hole], hole.id);
      else {
        if (filtered && layer==="punch") return;
        const issue = issues.find(item => outlineDistance(issueOutline(item), item, point) <= radius / 4);
        if (issue) addContours([], issue.id, [issue]);
      }
      return;
    }
    if (pickingFrame) {
      if (byDatum) {
        const match = manualFrameAt(geometry, point, selected);
        if (!match) setFrameMiss(true);
        else chooseFrame(match.frame, match.id);
        return;
      }
      const located = suggestPlateFrame(geometry, face, scale, { left: point.x, right: point.x, bottom: point.y, top: point.y },
        selected, possibleFrameIds);
      if (located) {
        editPlacement({ sourceFrame: located });
        setSourceFocus({ ...located });
        setPickingFrame(false);
      } else setFrameMiss(true);
      return;
    }
    const { x, y } = sourceSnap(point, radius);
    const datum = { x, y };
    if (!includesPoint(bounds, datum)) return;
    if (calibrating) {
      if (!scalePoints.length || Math.hypot(datum.x - scalePoints[0].x, datum.y - scalePoints[0].y) > 1e-6) {
        setScalePoints(points => [...points, datum]);
      }
    } else if (scale > 0) {
      if (byDatum && (cornerAtDatum(datum, sourceCorners) ||
        (x === middleOf(sourceBasis).x && y === middleOf(sourceBasis).y))) pickSourceAnchor(datum);
      else editAlignment({ from: datum });
    }
  }

  function boxSelect(box: Bounds) {
    if (busy) return;
    setStagedFocus(null);
    if (filtered && excludeBox) {
      onRemove(selectable.filter(h=>encloses(box,boundsOf(h,h))).map(h=>h.id),[],[]);
      return;
    }
    addContours(selectable.filter(hole => !selected.has(hole.id) && !reviewContours.has(hole.id) &&
      encloses(box, boundsOf(hole, hole))), null,
    filtered && layer==="punch" ? [] : issues.filter(issue => !reviewContours.has(issue.id) && encloses(box, boundsOf(issueOutline(issue), issue))));
  }

  function setTargetPoint(point: Point) {
    editAlignment({ target: targetCoordinates(point) });
  }

  function targetPick(point: Point, radius: number) {
    if (busy) return;
    const coordinate = boardView(point);
    if (adjusting) {
      setTargetPoint(targetSnap(point, radius));
    } else {
      // Let closely spaced holes win over the tolerance area around their neighbours.
      const candidates = deletionTargets.map(item => ({ ...item, stagedId: item.contourId === null ? item.shape.id : null }));
      const inspectOnly = [
        ...placement.filter(row => row.state === "existing").map(row => ({ shape: row.hole, point: boardCenter(row.hole), contourId: row.source.id })),
        ...tentativeAreas.map(item => ({ ...item, contourId: item.id })),
      ].map(item => ({ ...item, key: "", stagedId: null }));
      const nearest = [...candidates, ...(deleteMode ? [] : inspectOnly)]
        .map(item => ({ ...item, distance: outlineDistance(item.shape, item.point, coordinate),
          centerDistance: Math.hypot(item.point.x - coordinate.x, item.point.y - coordinate.y) }))
        .filter(hit => hit.distance <= radius / 4).sort((a, b) => a.distance - b.distance || a.centerDistance - b.centerDistance)[0];
      if (deleteMode) {
        if (nearest) setDeleteKeys(previous => {
          const keys = new Set(previous);
          if (keys.has(nearest.key)) keys.delete(nearest.key);
          else keys.add(nearest.key);
          return keys;
        });
        return;
      }
      setStagedFocus(nearest?.stagedId ?? null);
      editPlacement({ focus: nearest?.contourId ?? null });
    }
  }

  function boxDelete(bounds: Bounds) {
    if (busy || !deleteMode) return;
    const keys = deletionTargets.filter(item => encloses(bounds, boundsOf(item.shape, boardView(item.point)))).map(item => item.key);
    setDeleteKeys(previous => new Set([...previous, ...keys]));
  }

  function leaveDeleteMode() {
    setDeleteMode(false);
    setDeleteKeys(new Set());
  }

  function removeTargets(targets: typeof deletionTargets) {
    const stagedIds = targets.filter(item => item.contourId === null).map(item => item.shape.id);
    const aliases = placement.filter(row => row.state === "existing" && stagedIds.includes(row.hole.id)).map(row => row.source.id);
    onRemove(targets.flatMap(item => item.contourId === null ? [] : [item.contourId]), stagedIds, aliases);
    setStagedFocus(null);
    leaveDeleteMode();
  }

  const imageUrl = source.preview ? holeImportFileUrl(project, source.id, "preview") : "";
  const markerSize = Math.max(bounds.right - bounds.left, bounds.top - bounds.bottom) / 90;
  const sourcePin = sourceFrame ? (sourceFrame.right - sourceFrame.left) / 95 : markerSize;
  const targetPin = Math.max(face.width, face.height) / 80;
  const label = (hole: Candidate) => shapeNames[hole.type] + " " + (hole.id + 1);
  const shownSourceDatum = previewSource?.point ?? from;
  const shownTargetDatum = previewTarget ? boardView(previewTarget.point) : to;
  function focusSourceHole(hole: Candidate) {
    const focus = boundsOf(hole, hole);
    const padding = 35 / (scale || 1);
    setSourceFocus(sourceFrame ? { ...sourceFrame } : {
      left: focus.left - padding, right: focus.right + padding,
      bottom: focus.bottom - padding, top: focus.top + padding,
    });
  }
  function focusReview(id: number, shape: Bounds) {
    setStagedFocus(null);
    editPlacement({ focus: id });
    setSourceFocus(shape);
  }
  function positionText(point?: Point) {
    return point ? "U " + millimetres(point.x) + " / V " + millimetres(point.y) + " mm" : undefined;
  }
  function focusIssue(row: Placement) {
    editPlacement({ focus: row.source.id });
    focusSourceHole(row.source);
    setTargetFocus({ ...board });
  }
  const reviewRows: HoleReviewRow[] = [
    ...awaitingContours.filter(shape => source.review.has(shape.id)).map((shape): HoleReviewRow => ({
      id: shape.id, title: label(shape), kind: "frame", reason: "轮廓接近板框，确认用途。",
      position: positionText(tentativeOpenings.find(item => item.id === shape.id)?.point),
    })),
    ...potentialReviews.flatMap((shape): HoleReviewRow[] => {
      const row = reviewPlacement.find(item => item.source.id === shape.id);
      if (row?.state === "existing" && selected.has(shape.id)) return [];
      const canConfirm = confirmableIds.has(shape.id);
      return [{
        id: shape.id,
        title: label(shape) + (row ? " · " + holeSizeText(row.hole) : ""),
        kind: canConfirm ? "confirm" : "blocked",
        position: positionText(row ? boardCenter(row.hole) : undefined),
        reason: canConfirm ? shape.reviewReason === "branch" ? "闭环连有分叉线，请核对开口。" : "请确认为贯穿开口。"
          : row?.state === "existing" ? "同一位置已有相同的孔。" : row?.note || "先对齐基准，再核对开口。",
      }];
    }),
    ...awaitingIssues.map((issue): HoleReviewRow => ({
      id: issue.id, title: issueReasons[issue.reason], kind: "blocked", reason: "核对区域",
      position: positionText(tentativeAreas.find(item => item.id === issue.id)?.point),
    })),
    ...conflicts.map((row): HoleReviewRow => ({
      id: row.source.id, title: label(row.source) + " · " + holeSizeText(row.hole), kind: "blocked",
      reason: row.note, position: positionText(boardCenter(row.hole)),
    })),
  ];

  function saveHoles(rows: Placement[], approved: ReadonlySet<number>, next?: BoardOption) {
    if (!canStage || !placementDatum || !rows.length) return;
    onStage(rows.map(row => ({
      ...row.hole, sourceId: source.id, sourceContourId: row.source.id, sourceScale: scale, sourceDatum: placementDatum,
      confirmedOpening: approved.has(row.source.id) || confirmedOpenings.has(row.source.id),
    })), placement.filter(row => row.state === "existing").map(row => row.source.id), next);
    if (next) saveTrigger.current = boardHeading.current;
    setSaveReview(null);
    setStagedFocus(null);
  }

  function requestStage(trigger: HTMLElement, next?: BoardOption) {
    if (!canStage) return;
    if (!reviewRows.length) {
      saveHoles(readyHoles, new Set(), next);
      return;
    }
    saveTrigger.current = trigger;
    setSaveReview({ next, checked: new Set(confirmableIds) });
  }

  function locateReview(id: number) {
    const shape = geometry.holes.find(item => item.id === id);
    const issue = awaitingIssues.find(item => item.id === id);
    if (shape) focusReview(id, boundsOf(shape, shape));
    else if (issue) focusReview(id, boundsOf(issueOutline(issue), issue));
    const placed = inspected?.source.id === id ? inspected.hole : placement.find(row => row.source.id === id)?.hole;
    const display = tentative.find(item => item.id === id);
    if (display) setTargetFocus(boundsOf(display.shape, boardView(display.point)));
    else if (placed) setTargetFocus(boundsOf(placed, boardView(boardCenter(placed))));
    saveTrigger.current = boardHeading.current;
    setSaveReview(null);
  }
  return <>
    <div className="eng-import-panes" data-adjusting={adjusting || undefined} data-by-datum={byDatum || undefined}>
      <section className="eng-import-pane" aria-label="原图选孔">
        <header><h3>原图</h3><div className="eng-import-buttons">
          {localDatum ? <Button size="sm" variant="secondary" disabled={busy || deleteMode} onClick={restoreAutomatic}>
            沿用固定基准
          </Button> : <Button size="sm" variant="secondary" disabled={busy || deleteMode || !datumState}
            aria-pressed={byDatum} title="只移动孔组，保留实际孔径和孔距" onClick={startDatum}>
            {fixed ? "本组另定基准" : "按基准开孔"}
          </Button>}
          {adjusting && byDatum && !isImage && !localDatum && !staleDatum &&
            <Button size="sm" variant="ghost" disabled={busy} onClick={restoreAutomatic}>恢复自动对齐</Button>}
          {!adjusting && <div className="eng-punch-layer" role="group" aria-label="开孔图层">
            {(["all","punch","other"] as const).map(id=><button type="button" key={id} aria-pressed={layer===id}
              disabled={busy||!scale} onClick={()=>{setLayer(id);excludeByBox(false);}}
              title={id==="punch"?"换算后直径 1.5 mm 的圆孔，按通孔加工":undefined}>
              {id==="all"?"全部":id==="punch"?"样冲点 · "+punch.length:"其他孔"}
            </button>)}
          </div>}
          {!adjusting && profilesAvailable && layer!=="punch" && <Button size="sm" variant="secondary" aria-pressed={showProfiles} disabled={busy}
            onClick={() => setShowProfiles(value => !value)}>异形轮廓</Button>}
          {adjusting && !isImage && !localDatum && <Select label="图纸单位" className="eng-import-inline-select" value={unit || "unknown"}
            options={[{ value: "unknown", label: "选择图纸单位" }, ...measurementUnits]} popupClassName={engineeringSelectPopup}
            onValueChange={value => {
              setUnit(value === "unknown" ? "" : value as keyof typeof unitScales);
              editPlacement({ sourceFrame: null, manual: byDatum ? { ...emptyAlignment, mode: "datum" } : null });
            }} />}
        </div></header>
        {!adjusting && scale>0 && (punch.length>0 || filtered) && <div className="eng-punch-actions">
          <span>{filtered && layer==="other"?"已排除 Ø1.5": "Ø1.5 通孔"} · 已选 {selected.size} 孔</span>
          {priorLayer.current?.after===selected && <Button size="sm" variant="ghost" disabled={busy}
            onClick={()=>{editPlacement(priorLayer.current!.before);setLayer("all");priorLayer.current=null;}}>撤销选取</Button>}
          {filtered && <Button variant="ghost" size="sm" disabled={busy} aria-pressed={excludeBox}
            onClick={()=>excludeByBox(!excludeBox)}>{excludeBox?"改为框选":"框选排除"}</Button>}
          <Button size="sm" variant="secondary" disabled={busy||(!punch.length&&layer!=="other")}
            onClick={()=>{
              const hits=layer==="other"?selectable:punch;
              const next=new Set<number>(),review=new Set<number>();
              for(const h of hits)(requiresReview(h)&&!confirmedOpenings.has(h.id)?review:next).add(h.id);
              priorLayer.current={before:{selected,reviewContours,focus},after:next};
              editPlacement({selected:next,reviewContours:review,focus:null});
              setLayer(layer==="other"?"other":"punch");excludeByBox(false);
            }}>{layer==="other"?"仅选其他孔":"仅选全部样冲点"}</Button>
        </div>}
        <HoleCanvas label="原图画布" bounds={bounds} wheelZoom="pointer" labeledControls focusArea={sourceFocus}
          onPoint={sourcePick} onBox={!adjusting ? boxSelect : pickingFrame && byDatum ? chooseFrame : undefined}
          boxMode={adjusting && pickingFrame && byDatum}
          renderHover={adjusting && !pickingFrame ? hover => {
            if (!hover) return null;
            const hit = sourceSnap(hover.point, hover.radius);
            return hit === hover.point ? null : <ImportMarker point={hit} state="hover" size={hover.radius} />;
          } : undefined}
          onHover={adjusting && !pickingFrame ? (point, radius) =>
            setSourceHover(point ? cornerAt(point, sourceCorners, radius)?.label ?? "" : "") : undefined}>
          {imageUrl && <image href={imageUrl} x={bounds.left} y={-bounds.top}
            width={bounds.right - bounds.left} height={bounds.top - bounds.bottom} preserveAspectRatio="none" />}
          {geometry.holes.filter(h=>inLayer(h)||frameIds.has(h.id)||h.reference||selected.has(h.id)).map(hole => <HoleOutline key={hole.id} shape={hole} point={hole} holeId={String(hole.id)}
            state={outlineState(hole)} />)}
          {!adjusting && layer!=="other" && punch.map(h=><ImportMarker key={"point"+h.id} point={h}
            size={Math.max(.9/scale,markerSize*1.15)} state={selected.has(h.id)?"punch-selected":"punch"}/>)}
          {awaitingIssues.map(issue => <HoleOutline key={issue.id} shape={issueOutline(issue)} point={issue}
            holeId={String(issue.id)} state="review-area" />)}
          {adjusting && sourceFrame &&
            <rect className="eng-import-source-frame" x={sourceFrame.left} y={-sourceFrame.top}
              width={sourceFrame.right - sourceFrame.left} height={sourceFrame.top - sourceFrame.bottom}
              vectorEffect="non-scaling-stroke" />}
          {adjusting && !calibrating && sourceCorners.length > 0 &&
            <DatumPins corners={sourceCorners} hovered={sourceHover} size={sourcePin} />}
          {adjusting && scalePoints.map((point, index) =>
            <ImportMarker key={index} point={point} size={markerSize} state="scale" />)}
          {from && <ImportMarker point={from} size={sourcePin} state="datum" />}
          {showIssues && inspected?.state === "conflict" && focus === inspected.source.id &&
            <ImportMarker point={inspected.source} size={sourcePin * .5} state="issue" />}
        </HoleCanvas>
        {!adjusting && selectable.length > 0 && <details className="eng-import-candidates">
          <summary>轮廓列表 <small>{selectable.length} 个可选</small></summary>
          <div className="eng-import-candidate-list">
            {selectable.map(hole => <label key={hole.id}>
              <input type="checkbox" checked={selected.has(hole.id) || reviewContours.has(hole.id)} disabled={busy}
                onChange={event => event.currentTarget.checked ? addContours([hole], hole.id) : excludeContour(hole.id)} />
              {isPunch(hole,scale)?"样冲点 "+(hole.id+1):label(hole)}{!confirmedOpenings.has(hole.id) &&
                (source.review.has(hole.id) ? " · 用途待确认" : requiresReview(hole) && " · 待核对")}
            </label>)}
          </div>
        </details>}
        {adjusting && <div className="eng-import-align-controls">
          {isImage ? !locked && <>
            <Input label="两点实距（毫米）" type="number" min=".001" step="any" value={distance}
              disabled={scalePoints.length !== 2} onChange={event => setDistance(event.target.value)} />
            <Button variant="secondary" size="sm" disabled={!scalePoints.length && !imageScale}
              onClick={() => {
                setScalePoints([]); setDistance(""); setImageScale(0); setPickingFrame(false);
                editAlignment({ from: null, target: null, offset: undefined });
              }}>重新标定</Button>
          </> : <Button variant="secondary" size="sm" disabled={!scale} onClick={() => {
            const first = source.fromDrawing && (candidates[0] ?? geometry.holes[0]);
            editAlignment({ from:first ? {x:first.x, y:first.y} : {x:0,y:0} });
          }}>
            {source.fromDrawing ? "首孔中心" : "使用图纸原点"}
          </Button>}
          {(!isImage || scale > 0) && <Button variant="secondary" size="sm" disabled={!scale || busy} aria-pressed={pickingFrame}
            onClick={locateSourceFrame}><Scan size={14} aria-hidden="true" />
            {pickingFrame ? "取消找板框" : byDatum ? "自定板框" : "定位原图板框"}</Button>}
          {sourceCorners.length > 0 && scale > 0 && <div className="eng-import-target-corners">
            {byDatum && <small>{sourceFrame ? "原图板框" : isImage ? "选区" : source.fromDrawing ? "孔组外框" : "图纸范围"}</small>}
            <CornerButtons label="原图基准" corners={sourceCorners} disabled={busy} onHover={setSourceHover}
              onSelect={pickSourceAnchor} />
            <Button size="sm" variant="secondary" aria-label="原图基准中心" disabled={busy}
              onClick={() => pickSourceAnchor(middleOf(sourceBasis))}>中心</Button>
          </div>}
          <div className="eng-import-datum-readout">
            {pickingFrame && <small>{byDatum ? frameMiss ? "未找到板框，可拖框指定。" : "拖框指定板面，或点击闭合板框内侧。"
              : frameMiss ? "此处未找到板框。可取消找板框，直接点取基准。" : "点原图板框内侧定位四角。"}</small>}
            {calibrating && <small role="status">{scalePoints.length ? "请点第二个标定点" : "请点第一个标定点"}</small>}
            {isImage && scale > 0 && <small>{Number(scale.toPrecision(7))} mm/像素</small>}
            {sourceFrame && <small>板框 {millimetres((sourceFrame.right - sourceFrame.left) * scale)} × {millimetres((sourceFrame.top - sourceFrame.bottom) * scale)} mm
              {sourceFrame.fromGuides && " · 边线交点"}</small>}
            {shownSourceDatum && <small data-datum-readout="source">{previewSource ? previewSource.label + " · " : "基准 · "}
              {millimetres(shownSourceDatum.x)} / {millimetres(shownSourceDatum.y)}{isImage ? " 像素" : ""}</small>}
          </div>
        </div>}
      </section>
      <section className="eng-import-pane" aria-label="目标板面" data-tools-on-left={toolsOnLeft || undefined}>
        <header><h3 ref={boardHeading} tabIndex={-1}>{name}</h3><div>
          {!adjusting && canUndoRemove && <Button size="sm" variant="ghost" disabled={busy || deleteMode}
            onClick={onUndoRemove}><RotateCcw size={14} aria-hidden="true" />撤销删除</Button>}
          {!adjusting && deletionTargets.length > 0 && <Button size="sm" variant="secondary" disabled={busy} aria-pressed={deleteMode}
            onClick={() => { if (deleteMode) leaveDeleteMode(); else setDeleteMode(true); }}>
            <ScanLine size={14} aria-hidden="true" />框选删除
          </Button>}
          {stagedHoles.length > 0 && <Button size="sm" variant="ghost" disabled={busy}
            onClick={onUnstage}>撤回本板暂存</Button>}
          {fixed ? <span className="eng-import-datum-status" aria-live="polite">
            已固定{fixed.sourceCorner && fixed.targetCorner && " · " + fixed.sourceCorner + " → " + fixed.targetCorner}
          </span> : staleDatum ? <span className="eng-import-datum-status" data-stale>基准待确认</span>
            : flip ? <span className="eng-import-datum-status">已左右翻转</span> : !manual && automatic &&
              <span className="eng-import-datum-status"
                title={fromRight ? "原图右下对齐顶板右下" : "原图左下对齐板面左下"}>自动对齐</span>}
          {localDatum ? <span className="eng-import-datum-status">本组自定</span>
            : <Button size="sm" variant="secondary" disabled={busy || (!fixed && !datumAvailable)}
              onClick={() => void toggleFixedDatum()}>
              <LockKeyhole size={13} aria-hidden="true" />{fixed ? "解除固定" : "固定基准"}
            </Button>}
          <strong>{millimetres(face.width)} × {millimetres(face.height)} mm</strong>
        </div></header>
        <HoleCanvas key={face.id} label="目标板面画布" bounds={targetBounds} onPoint={targetPick} pending={adjusting} focusArea={targetFocus}
          wheelZoom="pointer" renderHover={adjusting ? hover => {
            if (!hover) return null;
            const hit = boardView(targetSnap(hover.point, hover.radius));
            return Math.hypot(hit.x - hover.point.x, hit.y - hover.point.y) < 1e-7
              ? null : <ImportMarker point={hit} state="hover" size={hover.radius} />;
          } : undefined}
          onBox={deleteMode ? boxDelete : undefined} boxMode={deleteMode} pickWhilePanning={!adjusting}
          onHover={adjusting ? (point, radius) =>
            setTargetHover(point ? cornerAt(point, targetCorners, radius)?.label ?? "" : "") : undefined}>
          <rect className="eng-import-board" x={0} y={-face.height} width={face.width} height={face.height} vectorEffect="non-scaling-stroke" />
          {boardHoles.map(hole => <HoleOutline key={hole.id} shape={hole} point={boardView(boardCenter(hole))} reverseU={reverseU} state="archived" />)}
          {stagedHoles.map(hole => <HoleOutline key={hole.id} shape={hole} holeId={hole.id}
            point={boardView(boardCenter(hole))} reverseU={reverseU} state="staged" />)}
          {!adjusting && [...stagedHoles,...placement.map(r=>r.hole)].filter(h=>isPunch(h)).map((h,i)=>
            <ImportMarker key={"p"+i} point={boardView(boardCenter(h))} size={targetPin} state="punch-selected"/>)}
          {adjusting && <DatumPins corners={targetCorners} hovered={targetHover} size={targetPin} />}
          {datum && <ImportMarker point={datum} size={targetPin} state="datum" />}
          {placement.map(row => <HoleOutline key={row.source.id} shape={row.hole} point={boardView(boardCenter(row.hole))}
            holeId={String(row.source.id)} reverseU={reverseU} state={row.state} />)}
          {tentativeOpenings.map(item => <HoleOutline key={item.id} shape={item.shape} point={boardView(item.point)}
            holeId={String(item.id)} reverseU={reverseU} state="review-outline" />)}
          {tentativeAreas.map(item => <HoleOutline key={item.id} shape={item.shape} point={boardView(item.point)}
            holeId={String(item.id)} state={focus === item.id ? "review-focus" : "review-area"} />)}
          {!deleteMode && inspectedHole && <HoleOutline shape={inspectedHole} point={boardView(boardCenter(inspectedHole))}
            reverseU={reverseU} state={inspectedReview ? "review-focus" : "focus"} />}
          {deleteMode && markedTargets.map(item => <HoleOutline key={item.key} shape={item.shape} point={boardView(item.point)}
            reverseU={reverseU} state="remove-selected" />)}
          {showIssues && inspected?.state === "conflict" && focus === inspected.source.id &&
            <ImportMarker point={boardView(boardCenter(inspected.hole))} size={targetPin * .5} state="issue" />}
        </HoleCanvas>
        <p className="eng-import-axes">{axes}{byDatum && adjusting && " · X 向右，Y 向上（mm）"}</p>
        {deleteMode && <div className="eng-import-delete-tools">
          <span role="status">{markedTargets.length ? "已选 " + markedTargets.length + " 孔" : "在右侧拖框，也可单击补选"}</span>
          <Button size="sm" variant="ghost" onClick={leaveDeleteMode}>取消框选删除</Button>
          <Button size="sm" variant="secondary" className="eng-import-delete-action" disabled={busy || !markedTargets.length}
            onClick={() => removeTargets(markedTargets)}>
            <Trash2 size={14} aria-hidden="true" />删除所选 {markedTargets.length} 孔
          </Button>
        </div>}
        {staleDatum && <div className="eng-import-datum-notice" role="status">
          <span>{staleDatum.reason === "drawing" ? "图纸已更换，请核对基准。" : "板面尺寸或加工方向已更新，请核对基准。"}</span>
          <Button size="sm" variant="ghost" disabled={busy} onClick={restoreAutomatic}>恢复自动对齐</Button>
        </div>}
        {adjusting && <div className="eng-import-align-controls">
          <div className="eng-import-target-corners">
            <CornerButtons label="板面基准" corners={targetCorners} disabled={busy} onHover={setTargetHover}
              onSelect={point => setTargetPoint(boardView(point))} />
            <Button size="sm" variant="secondary" aria-label="板面基准中心" disabled={busy}
              onClick={() => setTargetPoint(middleOf(board))}>中心</Button>
            {shownTargetDatum && <small data-datum-readout="target">{previewTarget ? previewTarget.label + " · " : "基准 · "}
              U{millimetres(shownTargetDatum.x)} / V{millimetres(shownTargetDatum.y)}</small>}
          </div>
          <Input label="横向 U" inputMode="decimal" value={target.u} disabled={busy}
            onChange={event => editAlignment({ target: { ...target, u: event.target.value } })} />
          <Input label="纵向 V" inputMode="decimal" value={target.v} disabled={busy}
            onChange={event => editAlignment({ target: { ...target, v: event.target.value } })} />
          {byDatum && <>
            <Input label="X 偏移" inputMode="decimal" value={offset.x} disabled={busy}
              title="向右为正，单位 mm" onChange={event => editAlignment({ offset: { ...offset, x: event.target.value } })} />
            <Input label="Y 偏移" inputMode="decimal" value={offset.y} disabled={busy}
              title="向上为正，单位 mm" onChange={event => editAlignment({ offset: { ...offset, y: event.target.value } })} />
          </>}
          <Button size="sm" variant="secondary" disabled={!from} onClick={() => setTargetPoint({ x: 0, y: 0 })}>板面原点</Button>
          <Select label="旋转" value={String(turn)} popupClassName={engineeringSelectPopup}
            options={rotations.map(angle => ({ value: String(angle), label: angle + "°" }))}
            onValueChange={value => editAlignment({ turn: Number(value) as Turn })} />
          <Button size="sm" variant="secondary" aria-pressed={flip} onClick={() => editAlignment({ flip: !flip })}>
            <FlipHorizontal2 size={14} aria-hidden="true" />左右翻转
          </Button>
        </div>}
      </section>
    </div>
    {!adjusting && !deleteMode && inspectedHole && !(showIssues && conflicts.length) &&
      <div className="eng-import-review" aria-label="选中孔位" aria-live="polite">
      {inspected ? <Select label="核对孔位" className="eng-import-inline-select" value={String(inspected.source.id)} popupClassName={engineeringSelectPopup}
        options={placement.map(row => ({ value: String(row.source.id), label: label(row.source) + " · " +
          (row.state === "new" ? "新增" : row.state === "existing" ? "已存在" : "需处理") }))}
        onValueChange={value => editPlacement({ focus: Number(value) })} />
        : <span>{inspectedStaged ? "已暂存" : "待核对"}</span>}
      <span><strong>{holeSizeText(inspectedHole)}</strong> · {inspectedHole.type === "profile" && "定位点 "}
        U {millimetres(inspectedHole.u)} / V {millimetres(inspectedHole.v)}</span>
      {pitch && <small>至 {pitch.id + 1} 号孔中心距 {millimetres(pitch.distance)} mm</small>}
      {inspected?.overlap && <small className="eng-import-error">与{inspected.overlap}重叠，请核对。</small>}
      <small>U 起边 / 末边、V 起边 / 末边净距 {edgeClearance(inspectedHole, face).map(millimetres).join(" / ")} mm</small>
      {inspected?.state === "conflict" && <span role="alert" className="eng-import-error">{inspected.note}</span>}
      <Button size="sm" variant="ghost" className="eng-import-delete-action" disabled={busy} onClick={() => {
        if (inspectedStaged) removeTargets(deletionTargets.filter(item => item.key === "staged:" + inspectedStaged.id));
        else if (inspected) excludeContour(inspected.source.id);
        else if (inspectedReview) excludeContour(inspectedReview.id);
      }}><Trash2 size={14} aria-hidden="true" />{inspected?.state === "existing" ? "移除本次选孔" : "删除此孔"}</Button>
    </div>}
    <footer className="eng-import-footer">
      {showIssues && conflicts.length > 0 && <section className="eng-import-issues" aria-label="需处理的孔位">
        <ul>
          {conflicts.map(row => <li key={row.source.id}>
            <button type="button" className="eng-import-issue-row" aria-pressed={inspected?.source.id === row.source.id}
              onClick={() => focusIssue(row)}>
              <strong>{label(row.source)} · {holeSizeText(row.hole)}</strong>
              <span>{row.note}</span>
              <small>U{millimetres(row.hole.u)} / V{millimetres(row.hole.v)}</small>
            </button>
            <Button size="sm" variant="ghost" disabled={busy} aria-label={"排除" + label(row.source)}
              onClick={() => excludeContour(row.source.id)}>排除</Button>
          </li>)}
        </ul>
      </section>}
      <div className="eng-import-summary" aria-live="polite">
        {staged.length > 0 && <strong>已暂存 {stagedBoards} 块板 · {staged.length} 孔</strong>}
        <strong>已选 {selected.size} 孔</strong>
        {reviewCount > 0 && <strong className="eng-import-review-count">待核对 {reviewCount} 处</strong>}
        {ready && <>
          <span>本板可保存 <b>{readyHoles.length}</b> 孔</span>
          {duplicateCount > 0 && <span>已存在 <b>{duplicateCount}</b> · 自动跳过</span>}
          {overlaps.length > 0 && <button type="button" className="eng-import-issue-toggle"
            disabled={busy} onClick={() => {
              const current = overlaps.findIndex(row => row.source.id === focus);
              focusIssue(overlaps[(current + 1) % overlaps.length]);
            }}>重叠待核对 {overlaps.length} 孔</button>}
          {outside.length > 0 && <button type="button" className="eng-import-issue-toggle"
            title="可保留原轮廓，切除以板内部分为准" disabled={busy}
            onClick={() => fixed ? startDatum() : editPlacement({ adjusting: true, focus: outside[0].source.id })}>
            跨边或板外 {outside.length} 孔 · 调整基准
          </button>}
          {conflicts.length > 0 && <button type="button" className="eng-import-issue-toggle"
            aria-expanded={showIssues} onClick={() => setShowIssues(value => !value)}>需处理 {conflicts.length} 孔</button>}
        </>}
        {hasPending && <small>{pendingBoards.length} 块板面{pendingBoards.some(board => board.reviewCount) ?
          "待保存或核对" : "有选孔待保存"}</small>}
        {(!hasPending || selected.size > 0) && <small>{prompt}</small>}
      </div>
      <div className="eng-import-buttons">
        {adjusting ? <>
          <Button variant="secondary" disabled={busy} onClick={() => { setPickingFrame(false); editPlacement({ adjusting: false }); }}>
            <ArrowLeft size={15} aria-hidden="true" />返回选孔
          </Button>
          {automatic && !staleDatum && <Button variant="secondary" disabled={busy}
            onClick={restoreAutomatic}>恢复自动对齐</Button>}
          <Button disabled={busy || !datumAvailable || pickingFrame} onClick={() => editPlacement({
            adjusting: false, focus: byDatum && focus === null ? (conflicts[0] ?? overlaps[0] ?? placement[0])?.source.id ?? null : focus,
          })}>
            核对尺寸 <ArrowRight size={15} aria-hidden="true" />
          </Button>
        </> : <>
          <Button variant="secondary" disabled={busy || deleteMode || Boolean(fixed)}
            onClick={() => editPlacement({ adjusting: true })}>调整基准</Button>
          {(selected.size > 0 || reviewContours.size > 0) && (!canStage || hasReview) && <Button variant="ghost" disabled={busy || deleteMode}
            onClick={() => editPlacement({ selected: new Set(), reviewContours: new Set(), focus: null })}>清空选孔</Button>}
          <Button variant="secondary" disabled={!canStage} onClick={event => requestStage(event.currentTarget)}>{saveLabel}</Button>
          {nextBoard && <Button variant="secondary" disabled={!canStage} title={"暂存后切到" + nextBoard.name}
            onClick={event => requestStage(event.currentTarget, nextBoard)}>
            保存并换板 <ArrowRight size={15} aria-hidden="true" />
          </Button>}
        </>}
        <Button ref={applyButton} disabled={!canRequestApply || deleteMode} aria-haspopup={hasPending ? "dialog" : undefined}
          aria-keyshortcuts="Control+Enter Meta+Enter" onClick={requestApply}>
          应用全部孔组 <kbd className="eng-import-shortcut" aria-hidden="true">Ctrl＋回车</kbd>
        </Button>
      </div>
    </footer>
    <HoleSaveReview open={Boolean(saveReview)} name={name} nextName={saveReview?.next?.name} rows={reviewRows}
      selected={saveReview?.checked ?? emptyPlacement.selected} ready={readyHoles.length} combined={readyHoles.length + selectedReviewHoles.length}
      limit={overCapacity} disabled={busy || staleBatch}
      onSelected={checked => setSaveReview(previous => previous && { ...previous, checked })}
      onLocate={locateReview} onExclude={excludeContour}
      onResolve={(id, purpose) => {
        const hole = awaitingContours.find(item => item.id === id);
        if (hole) settleContour(hole, purpose);
      }}
      onClose={() => setSaveReview(null)} onCloseAutoFocus={event => {
        event.preventDefault();
        const element = saveTrigger.current;
        (element?.isConnected && !element.matches(":disabled") ? element : boardHeading.current)?.focus({ preventScroll: true });
      }}
      onSave={includeReviewed => {
        if (!saveReview || (includeReviewed && (overCapacity || !selectedReviewHoles.length))) return;
        saveHoles(includeReviewed ? [...readyHoles, ...selectedReviewHoles] : readyHoles,
          includeReviewed ? saveReview.checked : new Set(), saveReview.next);
      }} />
    <Dialog open={reviewPending} onOpenChange={setReviewPending}>
      <DialogContent className="arc-workbench-theme eng-theme eng-import-pending-dialog"
        title="还有板面未保存" description="点板面继续核对。" closeLabel="关闭待保存提示"
        onCloseAutoFocus={event => {
          event.preventDefault();
          const target = focusBoardAfterReview.current ? boardHeading.current : applyButton.current;
          target?.focus({ preventScroll: true });
          focusBoardAfterReview.current = false;
        }}>
        <ul className="eng-import-pending-list">
          {pendingBoards.map(board => <li key={board.id}>
            <button type="button" onClick={() => {
              focusBoardAfterReview.current = true;
              setReviewPending(false);
              onBoardChange(board.id);
            }}>
              <strong>{board.name}</strong>
              <span className="eng-import-pending-count">
                {board.selectedCount > 0 && board.selectedCount + " 孔待保存"}
                {board.selectedCount > 0 && board.reviewCount > 0 && " · "}
                {board.reviewCount > 0 && board.reviewCount + " 处待核对"}
              </span>
              <ArrowRight size={15} aria-hidden="true" />
            </button>
          </li>)}
        </ul>
        <p className="eng-import-pending-note">{staged.length > 0
          ? <>已暂存 <strong>{stagedBoards} 块板 · {staged.length} 孔</strong>。只应用暂存时，成功后会结束导入并清除未保存的选孔和待核对项。</>
          : "请先保存要应用的板面。"}</p>
        <footer className="eng-import-pending-actions">
          <Button variant="secondary" onClick={() => setReviewPending(false)}>返回选孔</Button>
          {staged.length > 0 && <Button disabled={!canApply} onClick={() => {
            setReviewPending(false);
            void onApply();
          }}>只应用已暂存</Button>}
        </footer>
      </DialogContent>
    </Dialog>
  </>;
}

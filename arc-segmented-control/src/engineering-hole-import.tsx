import { ArrowLeft, ArrowRight, Clipboard, FileUp, FlipHorizontal2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent } from "react";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import { applyHoleImports, getHoleImport, holeImportFileUrl, startHoleImport,
  type CabinetFace, type CabinetHole, type HoleImportDrawing, type HoleImportStatus, type SavedCabinetDraft } from "./engineering-api";
import { HoleCanvas, HoleOutline, ImportMarker } from "./engineering-hole-canvas";
import { boundsOf, dimensionsOf, edgeClearance, encloses, holeSizeText, includesPoint, millimetres, outlineDistance,
  placeHoleGroup, selectableProfile, shapeNames, sourcePlateDatum, sourcePlateFrames, unitScales,
  type Bounds, type Candidate, type Point, type Turn } from "./engineering-hole-placement";
import { engineeringSelectPopup } from "./engineering-project-picker";
import { legacyHoleIssue } from "./price-model-viewer";
import "./engineering-hole-import.css";

type Ready = Extract<HoleImportStatus, { state: "ready" }>;
type BoardOption = { id: string; name: string; count: number };
type PendingBoard = { id: string; name: string; selectedCount: number };
type Alignment = {
  from: Point | null;
  target: { u: string; v: string } | null;
  turn: Turn;
  flip: boolean;
};
type BoardPlacement = {
  selected: Set<number>;
  manual: Alignment | null;
  adjusting: boolean;
  focus: number | null;
  profileConfirmed: boolean;
};
type PlacementEdit = Partial<BoardPlacement> | ((previous: BoardPlacement) => Partial<BoardPlacement>);
const emptyAlignment: Alignment = { from: null, target: null, turn: 0, flip: false };
const emptyPlacement: BoardPlacement = {
  selected: new Set(), manual: null, adjusting: false, focus: null, profileConfirmed: false,
};
const sourceLimit = 5 * 1024 * 1024;
const rotations = [0, 90, 180, 270] as const;
const measurementUnits = [
  { value: "mm", label: "毫米" }, { value: "cm", label: "厘米" },
  { value: "m", label: "米" }, { value: "inch", label: "英寸" },
];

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
  const boxes = geometry.holes.map(hole => boundsOf(hole, hole));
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

function* sourceDatums(geometry: HoleImportDrawing) {
  yield* geometry.holes;
  for (const [y, a, b] of geometry.guides?.horizontal ?? []) {
    yield { x: a, y };
    yield { x: b, y };
  }
  for (const [x, a, b] of geometry.guides?.vertical ?? []) {
    yield { x, y: a };
    yield { x, y: b };
  }
}

function pickedHole(holes: Candidate[], point: Point, tolerance: number) {
  return holes.filter(hole => includesPoint(boundsOf(hole, hole), point)
    && outlineDistance(hole, hole, point) <= tolerance)
    .sort((a, b) => dimensionsOf(a).reduce((w, h) => w * h) - dimensionsOf(b).reduce((w, h) => w * h))[0];
}

const boardCenter = (hole: CabinetHole) => ({ x: hole.u, y: hole.v });

export function HoleImportDialog({ project, face, name, holes, geometryRevision, draftGeometry, draftVersion, rightHand, opener, saveDraft,
  boards, onBoardChange, onClose, onApplied }: {
  project: string; face: CabinetFace; name: string; holes: CabinetHole[];
  geometryRevision: number; draftGeometry: boolean; draftVersion: number; rightHand: boolean; opener: HTMLButtonElement;
  saveDraft: () => Promise<number | null>;
  boards: BoardOption[];
  onBoardChange: (id: string) => void;
  onClose: () => void;
  onApplied: (saved: SavedCabinetDraft, count: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const running = useRef<AbortController | null>(null);
  const [source, setSource] = useState<Ready | null>(null);
  const [pending, setPending] = useState("");
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [batch, setBatch] = useState<{ version: number; holes: CabinetHole[] } | null>(null);
  const [placements, setPlacements] = useState<Record<string, BoardPlacement>>({});
  const nextBoard = boards[boards.findIndex(board => board.id === face.id) + 1];
  const selection = placements[face.id] ?? emptyPlacement;
  const staged = batch?.holes ?? [];
  const staleBatch = Boolean(batch && batch.version !== draftVersion);
  const pendingBoards = boards.flatMap(({ id, name }) => {
    const selectedCount = placements[id]?.selected.size ?? 0;
    return selectedCount ? [{ id, name, selectedCount }] : [];
  });
  const counts = new Map<string, number>();
  for (const hole of staged) counts.set(hole.face, (counts.get(hole.face) ?? 0) + 1);
  const busy = Boolean(pending) || applying;
  const canApply = !busy && !staleBatch && staged.length > 0;
  useEffect(() => () => { running.current?.abort(); }, []);

  function editPlacement(update: PlacementEdit) {
    setPlacements(previous => {
      const active = previous[face.id] ?? emptyPlacement;
      return { ...previous, [face.id]: { ...active, ...(typeof update === "function" ? update(active) : update) } };
    });
  }

  async function importFile(file: File) {
    if (running.current) return;
    setError("");
    setNotice("");
    if (!/\.(dxf|dwg|png|jpe?g)$/i.test(file.name) || file.size <= 0 || file.size > sourceLimit) {
      setError("请选择 5 MB 以内的 DXF、DWG、PNG 或 JPG 文件。");
      return;
    }
    const controller = new AbortController();
    running.current = controller;
    setPending("正在读取图纸");
    try {
      const draftVersion = await saveDraft();
      if (controller.signal.aborted) return;
      if (draftVersion === null) throw new Error("请先完成草稿暂存，再导入孔组。");
      const content = await encodeFile(file);
      const { id } = await startHoleImport(project, { name: file.name, content, face: face.id,
        geometryRevision, draftGeometry, draftVersion }, controller.signal);
      const deadline = Date.now() + 240_000;
      while (!controller.signal.aborted) {
        const status = await getHoleImport(project, id, controller.signal);
        if (status.state === "ready") {
          if (status.id !== source?.id) setPlacements({});
          setSource(status);
          return;
        }
        if (status.state === "failed") throw new Error(status.message);
        setPending(status.message);
        if (Date.now() > deadline) throw new Error("图纸仍在排队，可稍后重新选择同一文件继续读取。");
        await new Promise(resolve => window.setTimeout(resolve, 650));
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "导入图纸失败。");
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

  function stageBoard(added: CabinetHole[], next?: BoardOption) {
    if (busy || staleBatch || !added.length || added.some(hole => hole.face !== face.id)) return;
    setBatch(previous => ({ version: previous?.version ?? draftVersion, holes: [...(previous?.holes ?? []), ...added] }));
    editPlacement(emptyPlacement);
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
    setNotice(name + "的暂存孔组已撤回。");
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
        geometryRevision, draftGeometry, draftVersion: batch.version }, controller.signal);
      if (!controller.signal.aborted) onApplied(saved, batch.holes.length);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "应用孔组失败。");
    } finally {
      if (!controller.signal.aborted) {
        running.current = null;
        setApplying(false);
      }
    }
  }, [batch, canApply, draftGeometry, geometryRevision, onApplied, project]);

  const actions = <>
    <Button size="sm" variant={source ? "secondary" : "primary"} onClick={() => input.current?.click()}
      disabled={busy}><FileUp size={15} aria-hidden="true" />{source ? "更换图纸" : "选择图纸"}</Button>
    <Button size="sm" variant="secondary" onClick={() => void pasteImage()}
      disabled={busy}><Clipboard size={15} aria-hidden="true" />粘贴截图</Button>
  </>;

  return <Dialog open onOpenChange={open => { if (!open) requestClose(); }}>
    <DialogContent className={"arc-workbench-theme eng-theme eng-import-dialog" + (source ? " eng-import-dialog-loaded" : "")}
      title={"导入孔组 · " + name} closeLabel="关闭孔组导入" onPaste={paste}
      onCloseAutoFocus={event => { event.preventDefault(); opener.focus(); }}>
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
      </div>
      {busy && <p className="eng-import-feedback" role="status">{applying ? "正在应用全部孔组" : pending}…</p>}
      {(error || staleBatch) && <p className="eng-import-feedback eng-import-error" role="alert">
        {staleBatch ? "工程草稿已更新。请撤回本次暂存，按最新孔位重新核对。" : error}
      </p>}
      {notice && <p className="eng-import-feedback" role="status">{notice}</p>}
      {source ? <PlacementReview key={source.id} source={source} project={project} face={face} name={name} rightHand={rightHand}
        holes={holes} staged={staged} stagedBoards={counts.size} pendingBoards={pendingBoards}
        selection={selection} editPlacement={editPlacement} busy={busy} staleBatch={staleBatch}
        nextBoard={nextBoard} onStage={stageBoard} onUnstage={removeStagedBoard} onBoardChange={selectBoard}
        canApply={canApply} onApply={applyBatch} />
        : <footer className="eng-import-footer"><Button variant="secondary" onClick={requestClose}>取消</Button></footer>}
    </DialogContent>
  </Dialog>;
}

function PlacementReview({ source, project, face, name, rightHand, holes, staged, stagedBoards, pendingBoards,
  selection, editPlacement, busy, staleBatch, nextBoard, onStage, onUnstage, onBoardChange, canApply, onApply }: {
  source: Ready; project: string; face: CabinetFace; name: string; rightHand: boolean; holes: CabinetHole[]; busy: boolean;
  staged: CabinetHole[];
  stagedBoards: number;
  pendingBoards: PendingBoard[];
  selection: BoardPlacement;
  editPlacement: (update: PlacementEdit) => void;
  staleBatch: boolean;
  nextBoard?: BoardOption;
  onStage: (holes: CabinetHole[], next?: BoardOption) => void;
  onUnstage: () => void;
  onBoardChange: (id: string) => void;
  canApply: boolean;
  onApply: () => Promise<void>;
}) {
  const geometry = source.geometry;
  const isImage = Boolean(geometry.image);
  const bounds = useMemo(() => drawingBounds(geometry), [geometry]);
  const board: Bounds = { left: 0, bottom: 0, right: face.width, top: face.height };
  const reverseU = rightHand && (face.uAxis?.[0] ?? 0) < 0;
  const reverseDoorU = reverseU && face.id === "door";
  const boardView = (point: Point) => reverseU ? { x: face.width - point.x, y: point.y } : point;
  const axes = (rightHand ? face.axes.replace(/[左右]/g, side => side === "左" ? "右" : "左") : face.axes).replace(/；/g, " · ");
  const boardHoles = holes.filter(hole => hole.face === face.id);
  const stagedHoles = staged.filter(hole => hole.face === face.id);
  const boardCorners = [{ x: 0, y: 0 }, { x: face.width, y: 0 }, { x: 0, y: face.height },
    { x: face.width, y: face.height }, ...boardHoles.map(boardCenter), ...stagedHoles.map(boardCenter)];
  const [unit, setUnit] = useState(geometry.unit);
  const [scalePoints, setScalePoints] = useState<Point[]>([]);
  const [distance, setDistance] = useState("");
  const [showProfiles, setShowProfiles] = useState(false);
  const [reviewPending, setReviewPending] = useState(false);
  const applyButton = useRef<HTMLButtonElement>(null);
  const boardHeading = useRef<HTMLHeadingElement>(null);
  const focusBoardAfterReview = useRef(false);
  const hasPending = pendingBoards.length > 0;
  const canRequestApply = canApply || (!busy && !staleBatch && hasPending);
  const requestApply = useCallback(() => {
    if (!canRequestApply || reviewPending) return;
    if (hasPending) setReviewPending(true);
    else void onApply();
  }, [canRequestApply, hasPending, onApply, reviewPending]);

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      if (!event.repeat) requestApply();
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [requestApply]);

  const { selected, manual, adjusting, focus, profileConfirmed } = selection;
  const pixelDistance = scalePoints.length === 2 ? Math.hypot(scalePoints[1].x - scalePoints[0].x, scalePoints[1].y - scalePoints[0].y) : 0;
  const scale = isImage ? (pixelDistance > 0 && Number(distance) > 0 ? Number(distance) / pixelDistance : 0)
    : unit ? unitScales[unit] : 0;
  const frames = useMemo(() => sourcePlateFrames(geometry, face, scale), [geometry, face, scale]);
  const candidates = useMemo(() => geometry.holes.filter(hole => selected.has(hole.id)), [geometry, selected]);
  const automatic = sourcePlateDatum(frames, candidates, scale);
  const alignment = manual ?? { ...emptyAlignment, from: automatic };
  const { from, turn, flip } = alignment;
  // With the automatic corner, an explicit flip moves the datum to the opposite edge.
  const target = alignment.target ?? (automatic
    ? { u: String(reverseDoorU && !flip ? face.width : 0), v: "0" } : { u: "", v: "" });
  const to = target.u.trim() && target.v.trim() && Number.isFinite(Number(target.u)) && Number.isFinite(Number(target.v))
    ? { x: Number(target.u), y: Number(target.v) } : null;
  const datum = to && includesPoint(board, to) ? boardView(to) : null;
  const toolsOnLeft = reverseDoorU ? Boolean(datum && datum.x > face.width / 2) : reverseU;
  const eligibleProfile = (hole: Candidate) => selectableProfile(hole)
    && (!scale || Math.max(hole.width, hole.height) * scale <= 250);
  const selectable = geometry.holes.filter(hole => !hole.reference && !frames.some(frame => frame.id === hole.id)
    && (hole.type !== "profile" || (showProfiles || selected.has(hole.id)) && eligibleProfile(hole)));
  const selectableIds = new Set(selectable.map(hole => hole.id));
  const profilesAvailable = !isImage && geometry.holes.some(hole => !hole.reference && eligibleProfile(hole));
  const placement = from && to && datum && scale > 0 && Number.isFinite(scale) ? placeHoleGroup({
    candidates, sourceId: source.id, from, to, scale, turn, flip, reverseU: reverseDoorU, face, existing: [...holes, ...staged],
    check: (hole, others) => legacyHoleIssue(hole, face, others),
  }) : [];
  const placed = placement.filter(row => row.state === "new");
  const conflicts = placement.filter(row => row.state === "conflict");
  const inspected = placement.find(row => row.source.id === focus) ?? conflicts[0];
  const ready = placement.length > 0;
  const profileCount = placed.filter(row => row.hole.type === "profile").length;
  const canStage = !busy && !staleBatch && placed.length > 0 && conflicts.length === 0 && (!profileCount || profileConfirmed);
  const prompt = !adjusting ? (ready ? (placed.length || conflicts.length ? "点孔核对坐标和净距。" : "当前孔组已存在。")
    : selected.size ? "请手动选取两边的对应基准。" : selectable.length ? "拖框选孔，单击可补选。" : "当前没有可选轮廓。")
    : isImage && scalePoints.length < 2 ? "在原图上取两个已知距离的点。"
    : !scale ? (isImage ? "填写两点的实际距离。" : "先确认图纸单位。")
    : !from ? "在原图上点取孔组基准。" : !datum ? "在目标板面点取对应基准。" : "核对整组方向和落点。";

  function editAlignment(update: Partial<Alignment>) {
    editPlacement(previous => ({ manual: { ...(previous.manual ?? alignment), ...update } }));
  }

  function toggle(id: number) {
    editPlacement(previous => {
      const next = new Set(previous.selected);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next.size ? { selected: next, focus: next.has(id) ? id : null, profileConfirmed: false } : emptyPlacement;
    });
  }

  function sourcePick(point: Point, radius: number) {
    if (busy) return;
    if (!adjusting) {
      const hole = pickedHole(selectable, point, radius / 4);
      if (hole && selected.has(hole.id)) editPlacement({ focus: hole.id });
      else if (hole) toggle(hole.id);
      return;
    }
    if (!includesPoint(bounds, point)) return;
    const datum = snap(point, sourceDatums(geometry), radius);
    if (isImage && scalePoints.length < 2) {
      if (!scalePoints.length || Math.hypot(datum.x - scalePoints[0].x, datum.y - scalePoints[0].y) > 1e-6) {
        setScalePoints(points => [...points, datum]);
      }
    } else if (scale > 0) editAlignment({ from: datum });
  }

  function boxSelect(box: Bounds) {
    if (busy) return;
    const hits = selectable.filter(hole => encloses(box, boundsOf(hole, hole)));
    if (hits.some(hole => !selected.has(hole.id))) {
      editPlacement(previous => ({ selected: new Set([...previous.selected, ...hits.map(hole => hole.id)]),
        focus: null, profileConfirmed: false }));
    }
  }

  function setTargetPoint(point: Point) {
    editAlignment({ target: { u: String(Number(point.x.toFixed(6))), v: String(Number(point.y.toFixed(6))) } });
  }

  function targetPick(point: Point, radius: number) {
    if (busy) return;
    const coordinate = boardView(point);
    if (adjusting && from) {
      const datum = snap(coordinate, boardCorners, radius);
      if (includesPoint(board, datum)) setTargetPoint(datum);
    } else if (!adjusting) {
      // Let closely spaced holes win over the tolerance area around their neighbours.
      const nearest = placement.map(row => ({ row, distance: outlineDistance(row.hole, boardCenter(row.hole), coordinate) }))
        .filter(hit => hit.distance <= radius / 4).sort((a, b) => a.distance - b.distance)[0];
      editPlacement({ focus: nearest?.row.source.id ?? null });
    }
  }

  const imageUrl = source.preview ? holeImportFileUrl(project, source.id, "preview") : "";
  const markerSize = Math.max(bounds.right - bounds.left, bounds.top - bounds.bottom) / 90;
  const label = (hole: Candidate) => shapeNames[hole.type] + " " + (hole.id + 1);
  function stage(next?: BoardOption) {
    if (canStage) onStage(placed.map(row => row.hole), next);
  }
  return <>
    <div className="eng-import-panes">
      <section className="eng-import-pane" aria-label="原图选孔">
        <header><h3>原图</h3><div className="eng-import-buttons">
          {!adjusting && profilesAvailable && <Button size="sm" variant="secondary" aria-pressed={showProfiles} disabled={busy}
            onClick={() => setShowProfiles(value => !value)}>异形轮廓</Button>}
          {adjusting && !isImage && <Select label="图纸单位" className="eng-import-inline-select" value={unit || "unknown"}
            options={[{ value: "unknown", label: "选择图纸单位" }, ...measurementUnits]} popupClassName={engineeringSelectPopup}
            onValueChange={value => setUnit(value === "unknown" ? "" : value as keyof typeof unitScales)} />}
        </div></header>
        <HoleCanvas label="原图画布" bounds={bounds} wheelZoom="pointer" labeledControls
          onPoint={sourcePick} onBox={adjusting ? undefined : boxSelect}>
          {imageUrl && <image href={imageUrl} x={bounds.left} y={-bounds.top}
            width={bounds.right - bounds.left} height={bounds.top - bounds.bottom} preserveAspectRatio="none" />}
          {geometry.holes.map(hole => <HoleOutline key={hole.id} shape={hole} point={hole} holeId={String(hole.id)}
            state={inspected?.source.id === hole.id ? "focus" : selected.has(hole.id) ? "selected"
              : selectableIds.has(hole.id) ? "candidate" : "reference"} />)}
          {adjusting && scalePoints.map((point, index) =>
            <ImportMarker key={index} point={point} size={markerSize} state="scale" />)}
          {from && <ImportMarker point={from} size={markerSize} state="datum" />}
        </HoleCanvas>
        {!adjusting && selectable.length > 0 && <details className="eng-import-candidates">
          <summary>轮廓列表 <small>{selectable.length} 个可选</small></summary>
          <div className="eng-import-candidate-list">
            {selectable.map(hole => <label key={hole.id}>
              <input type="checkbox" checked={selected.has(hole.id)} disabled={busy} onChange={() => toggle(hole.id)} />
              {label(hole)}
            </label>)}
          </div>
        </details>}
        {adjusting && <div className="eng-import-align-controls">
          {isImage ? <>
            <Input label="两点实距（毫米）" type="number" min=".001" step="any" value={distance}
              disabled={scalePoints.length !== 2} onChange={event => setDistance(event.target.value)} />
            <Button variant="secondary" size="sm" disabled={!scalePoints.length}
              onClick={() => { setScalePoints([]); setDistance(""); editAlignment({ from: null }); }}>重新标定</Button>
          </> : <Button variant="secondary" size="sm" disabled={!scale} onClick={() => editAlignment({ from: { x: 0, y: 0 } })}>
            使用图纸原点
          </Button>}
          {from && <small>基准 {millimetres(from.x)} / {millimetres(from.y)}{isImage ? " 像素" : ""}</small>}
        </div>}
      </section>
      <section className="eng-import-pane" aria-label="目标板面" data-tools-on-left={toolsOnLeft || undefined}>
        <header><h3 ref={boardHeading} tabIndex={-1}>{name}</h3><div>
          {stagedHoles.length > 0 && <Button size="sm" variant="ghost" disabled={busy}
            onClick={onUnstage}>撤回本板暂存</Button>}
          {flip ? <span className="eng-import-datum-status">已左右翻转</span> : !manual && automatic &&
            <span className="eng-import-datum-status" title={reverseDoorU ? "原图左下对齐门板左下" : undefined}>自动对齐</span>}
          <strong>{millimetres(face.width)} × {millimetres(face.height)} mm</strong>
        </div></header>
        <HoleCanvas key={face.id} label="目标板面画布" bounds={board} onPoint={targetPick} pending={adjusting && Boolean(from)}>
          <rect className="eng-import-board" x={0} y={-face.height} width={face.width} height={face.height} vectorEffect="non-scaling-stroke" />
          <rect className="eng-import-margin" x={face.margin} y={-face.height + face.margin} vectorEffect="non-scaling-stroke"
            width={Math.max(0, face.width - 2 * face.margin)} height={Math.max(0, face.height - 2 * face.margin)} />
          {boardHoles.map(hole => <HoleOutline key={hole.id} shape={hole} point={boardView(boardCenter(hole))} reverseU={reverseU} state="archived" />)}
          {stagedHoles.map(hole => <HoleOutline key={hole.sourceId + "|" + hole.id + "|" + hole.u + "|" + hole.v}
            shape={hole} point={boardView(boardCenter(hole))} reverseU={reverseU} state="staged" />)}
          {datum && <ImportMarker point={datum} size={Math.max(face.width, face.height) / 80} state="datum" />}
          {placement.map(row => <HoleOutline key={row.source.id} shape={row.hole} point={boardView(boardCenter(row.hole))}
            holeId={String(row.source.id)} reverseU={reverseU} state={row.state} />)}
          {inspected && <HoleOutline shape={inspected.hole} point={boardView(boardCenter(inspected.hole))} reverseU={reverseU} state="focus" />}
        </HoleCanvas>
        <p className="eng-import-axes">{axes}</p>
        {adjusting && <div className="eng-import-align-controls">
          <Input label="横向 U" inputMode="decimal" value={target.u} disabled={!from}
            onChange={event => editAlignment({ target: { ...target, u: event.target.value } })} />
          <Input label="纵向 V" inputMode="decimal" value={target.v} disabled={!from}
            onChange={event => editAlignment({ target: { ...target, v: event.target.value } })} />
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
    {!adjusting && inspected && <div className="eng-import-review" aria-label="选中孔位" aria-live="polite">
      <Select label="核对孔位" className="eng-import-inline-select" value={String(inspected.source.id)} popupClassName={engineeringSelectPopup}
        options={placement.map(row => ({ value: String(row.source.id), label: label(row.source) + " · " +
          (row.state === "new" ? "新增" : row.state === "existing" ? "已存在" : "需处理") }))}
        onValueChange={value => editPlacement({ focus: Number(value) })} />
      <span><strong>{holeSizeText(inspected.hole)}</strong> · {inspected.hole.type === "profile" && "定位点 "}
        U {millimetres(inspected.hole.u)} / V {millimetres(inspected.hole.v)}</span>
      <small>U 起边 / 末边、V 起边 / 末边净距 {edgeClearance(inspected.hole, face).map(millimetres).join(" / ")} mm</small>
      {inspected.state === "conflict" && <span role="alert" className="eng-import-error">{inspected.note}</span>}
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => toggle(inspected.source.id)}>排除此孔</Button>
    </div>}
    <footer className="eng-import-footer">
      <div className="eng-import-summary" aria-live="polite">
        {staged.length > 0 && <strong>已暂存 {stagedBoards} 块板 · {staged.length} 孔</strong>}
        <strong>已选 {selected.size} 孔</strong>
        {ready && <>
          <span>新增 <b>{placed.length}</b></span>
          {placement.length > placed.length + conflicts.length &&
            <span>已存在 <b>{placement.length - placed.length - conflicts.length}</b></span>}
          {conflicts.length > 0 && <span data-conflict>需处理 <b>{conflicts.length}</b></span>}
        </>}
        {hasPending && <small>{pendingBoards.length} 块板面有选孔待保存</small>}
        {(!hasPending || selected.size > 0) && <small>{prompt}</small>}
      </div>
      <div className="eng-import-buttons">
        {adjusting ? <>
          <Button variant="secondary" disabled={busy} onClick={() => editPlacement({ adjusting: false })}>
            <ArrowLeft size={15} aria-hidden="true" />返回选孔
          </Button>
          {automatic && <Button variant="secondary" disabled={busy}
            onClick={() => editPlacement({ manual: null, adjusting: false })}>恢复自动对齐</Button>}
          <Button disabled={busy || !ready} onClick={() => editPlacement({ adjusting: false })}>
            核对尺寸 <ArrowRight size={15} aria-hidden="true" />
          </Button>
        </> : <>
          {profileCount > 0 && <label className="eng-import-cut-confirmation">
            <input type="checkbox" checked={profileConfirmed} disabled={busy}
              onChange={event => editPlacement({ profileConfirmed: event.target.checked })} />
            确认将 {profileCount} 个异形轮廓作为贯穿开口
          </label>}
          <Button variant="secondary" disabled={busy || !selected.size}
            onClick={() => editPlacement({ adjusting: true, manual: alignment })}>调整基准</Button>
          {selected.size > 0 && !canStage && <Button variant="ghost" disabled={busy}
            onClick={() => editPlacement(emptyPlacement)}>清空选孔</Button>}
          <Button variant="secondary" disabled={!canStage} onClick={() => stage()}>保存本板开孔</Button>
          {nextBoard && <Button variant="secondary" disabled={!canStage} title={"暂存后切到" + nextBoard.name}
            onClick={() => stage(nextBoard)}>
            保存并换板 <ArrowRight size={15} aria-hidden="true" />
          </Button>}
        </>}
        <Button ref={applyButton} disabled={!canRequestApply} aria-haspopup={hasPending ? "dialog" : undefined}
          aria-keyshortcuts="Control+Enter Meta+Enter" onClick={requestApply}>
          应用全部孔组 <kbd className="eng-import-shortcut" aria-hidden="true">Ctrl＋回车</kbd>
        </Button>
      </div>
    </footer>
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
              <span className="eng-import-pending-count">{board.selectedCount} 孔待保存</span>
              <ArrowRight size={15} aria-hidden="true" />
            </button>
          </li>)}
        </ul>
        <p className="eng-import-pending-note">{staged.length > 0
          ? <>已暂存 <strong>{stagedBoards} 块板 · {staged.length} 孔</strong>。只应用暂存时，成功后会清除上面的待保存选孔。</>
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

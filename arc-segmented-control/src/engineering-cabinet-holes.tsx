import { Check, Crosshair, Focus, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "./arc/button/button";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import type { CabinetFace, CabinetHole, CabinetPoint } from "./engineering-api";
import { legacyHoleIssue, type CabinetDrillView } from "./price-model-viewer";

const faceNames: Record<string, string> = {
  door: "左门板", door_right: "右门板", mount: "安装板", top: "顶板", bottom: "底板",
  back: "围板背面", left: "围板左侧", right: "围板右侧",
};
const holeTypes = { circle: "圆孔", rectangle: "矩形孔", slot: "长圆孔" };
type HoleType = CabinetHole["type"];
type Draft = { id?: string; face: string; type: HoleType; u: string; v: string;
  diameter: string; width: string; height: string };

const numberText = (value: number) => String(Number(value.toFixed(2)));
const blankDraft = (face: string): Draft =>
  ({ face, type: "circle", u: "", v: "", diameter: "", width: "", height: "" });
const faceName = (id: string) => faceNames[id] ?? "加工板面";
const sizeLabel = (hole: CabinetHole) =>
  hole.type === "circle" ? "Ø" + hole.diameter + " mm" : hole.width + " × " + hole.height + " mm";

function holeFrom(draft: Draft): CabinetHole | null {
  const values = draft.type === "circle" ? [draft.u, draft.v, draft.diameter]
    : [draft.u, draft.v, draft.width, draft.height];
  if (values.some(value => !value.trim() || !Number.isFinite(Number(value)))) return null;
  const point = { id: draft.id ?? "", face: draft.face, u: Number(draft.u), v: Number(draft.v),
    anchor: "left" as const, anchorV: "bottom" as const };
  return draft.type === "circle" ? { ...point, type: draft.type, diameter: Number(draft.diameter) }
    : { ...point, type: draft.type, width: Number(draft.width), height: Number(draft.height) };
}

function geometryIssue(hole: CabinetHole, board: CabinetFace, holes: CabinetHole[]) {
  const [width, height] = hole.type === "circle" ? [hole.diameter, hole.diameter] : [hole.width, hole.height];
  const maximum = hole.type === "circle" ? 200 : 250;
  if (width < 2 || height < 2 || width > maximum || height > maximum) return "孔尺寸须在 2 至 " + maximum + " mm 之间。";
  if (hole.type === "slot" && Math.abs(width - height) < 1e-6) return "长圆孔宽高相同时请使用圆孔。";
  const minU = board.margin + width / 2, minV = board.margin + height / 2;
  if (hole.u < minU || hole.u > board.width - minU || hole.v < minV || hole.v > board.height - minV) {
    return "孔轮廓超出加工范围，请留足 " + board.margin + " mm 板面边距。";
  }
  return legacyHoleIssue(hole, board, holes);
}

export function useCabinetHoleEditor({ faces, holes, editable, onChange }: {
  faces: CabinetFace[];
  holes: CabinetHole[];
  editable: boolean;
  onChange: (holes: CabinetHole[]) => void;
}) {
  const [faceId, setFaceId] = useState("");
  const [isolated, setIsolated] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState("");
  const nextNumber = useRef(0);
  const face = faces.find(item => item.id === faceId) ?? null;
  const active = draft && holeFrom(draft);
  const faceHoles = holes.filter(hole => hole.face === faceId);
  const issue = active && face ? geometryIssue(active, face, faceHoles) : "";

  function clearDraft() {
    setDraft(null);
    setNotice("");
  }

  function selectFace(id: string) {
    if (draft && draft.face !== id) {
      setNotice("请先确认或取消正在编辑的孔位。");
      return;
    }
    setFaceId(id);
    setNotice("");
  }

  function updateDraft(patch: Partial<Draft>) {
    setDraft(current => current && { ...current, ...patch });
    setNotice("");
  }

  function editHole(hole: CabinetHole) {
    if (!editable || !faces.some(item => item.id === hole.face)) return false;
    if (draft && draft.id !== hole.id) {
      setNotice("请先确认或取消正在编辑的孔位。");
      return false;
    }
    setFaceId(hole.face);
    setDraft({ ...blankDraft(hole.face), id: hole.id, type: hole.type, u: String(hole.u), v: String(hole.v),
      ...(hole.type === "circle" ? { diameter: String(hole.diameter) } : { width: String(hole.width), height: String(hole.height) }) });
    setNotice("");
    return true;
  }

  function placeOnFace(plane: CabinetPoint | null, surface: CabinetPoint | null, obstructed: boolean) {
    if (!surface || (obstructed && plane?.face !== surface.face)
        || !faces.some(item => item.id === surface.face)) {
      setNotice("请点选有板材的主面。板面被遮挡时，可旋转或正对板面。");
      return;
    }
    if (draft && draft.face !== surface.face) {
      setNotice("请先确认或取消正在编辑的孔位。");
      return;
    }
    setFaceId(surface.face);
    setDraft({ ...(draft ?? blankDraft(surface.face)), u: numberText(surface.u), v: numberText(surface.v) });
    setNotice("");
  }

  function confirm() {
    if (!editable || !active || issue || (!active.id && holes.length >= 300)) return;
    if (!active.id) {
      const last = holes.reduce((latest, hole) => Math.max(latest, Number(hole.id.slice(1))), nextNumber.current);
      nextNumber.current = last + 1;
      onChange([...holes, { ...active, id: "H" + nextNumber.current }]);
    } else {
      onChange(holes.map(hole => hole.id === active.id ? active : hole));
    }
    clearDraft();
  }

  const drillView: CabinetDrillView = {
    face, isolated,
    overlay: { holes: faceHoles, active, editing: draft?.id ?? null, issue },
    input: editable && faces.length ? {
      pick: placeOnFace,
      edit: id => {
        const hole = holes.find(row => row.id === id);
        return hole ? editHole(hole) : false;
      },
      move: (u, v) => updateDraft({ u: numberText(u), v: numberText(v) }),
    } : undefined,
  };
  return {
    face, faceId, isolated, setIsolated, selectFace, draft, notice, clearDraft, updateDraft, editHole, confirm,
    active, issue, drillView,
    remindDraft: () => setNotice("请先确认或取消正在编辑的孔位。"),
    start: () => { if (editable && face && !draft) setDraft(blankDraft(face.id)); },
    reset: () => { clearDraft(); setFaceId(""); setIsolated(false); },
  };
}

export function CabinetHolePanel({ editor, faces, holes, editable, busy, canGenerate, dirty, message, onGenerate, onRemove }: {
  editor: ReturnType<typeof useCabinetHoleEditor>;
  faces: CabinetFace[];
  holes: CabinetHole[];
  editable: boolean;
  busy: boolean;
  canGenerate: boolean;
  dirty: boolean;
  message: string;
  onGenerate: () => void;
  onRemove: (id: string) => void;
}) {
  const { face, draft } = editor;
  return <section className="engineering-card eng-holes" aria-labelledby="eng-hole-title">
    <header className="eng-holes-heading">
      <h2 id="eng-hole-title">板面开孔</h2>
      <small>{!editable ? "只读" : dirty ? "待生成" : "毫米"}</small>
    </header>
    {faces.length > 0 ? <div className="eng-holes-setup">
      <Select label="加工板面" value={editor.faceId} placeholder="选择板面"
        options={faces.map(board => ({ value: board.id, label: faceName(board.id) }))}
        onValueChange={editor.selectFace} />
      {face && <div className="eng-hole-datum">
        <div><strong>{numberText(face.width)} × {numberText(face.height)} mm</strong>
          <span>{face.axes}</span></div>
        <Button type="button" size="sm" variant="secondary" onClick={() => editor.setIsolated(!editor.isolated)}>
          <Focus size={14} aria-hidden="true" />{editor.isolated ? "返回整柜视角" : "正对板面"}
        </Button>
      </div>}
      {!face && <p className="eng-hole-help">{editable ? "点击三维主面，或从清单选择板面。" : "选择板面查看定位基准。"}</p>}
    </div> : <p className="eng-hole-help">{busy ? "CAD 正在计算当前修订。" : "生成整柜三维后可查看实际加工板面。"}</p>}
    {draft && editable && <div className="eng-hole-entry" role="group" aria-label={draft.id ? "编辑 " + draft.id : "新增孔位"}>
      <Select label="孔型" value={draft.type} options={Object.entries(holeTypes).map(([value, label]) => ({ value, label }))}
        onValueChange={value => editor.updateDraft({ type: value as HoleType })} />
      <div className="eng-hole-fields">
        <Input label="横向 U" type="number" step="0.01" value={draft.u} onChange={event => editor.updateDraft({ u: event.target.value })} />
        <Input label="纵向 V" type="number" step="0.01" value={draft.v} onChange={event => editor.updateDraft({ v: event.target.value })} />
        {draft.type === "circle" ? <Input label="直径" type="number" step="0.01" value={draft.diameter}
          onChange={event => editor.updateDraft({ diameter: event.target.value })} /> : <>
          <Input label="孔宽" type="number" step="0.01" value={draft.width} onChange={event => editor.updateDraft({ width: event.target.value })} />
          <Input label="孔高" type="number" step="0.01" value={draft.height} onChange={event => editor.updateDraft({ height: event.target.value })} />
        </>}
      </div>
      {editor.issue && <p role="alert" className="eng-hole-error">{editor.issue}</p>}
      <div className="eng-hole-actions">
        <Button type="button" size="sm" variant="ghost" onClick={editor.clearDraft}>取消</Button>
        <Button type="button" size="sm" variant="secondary" disabled={!editor.active || Boolean(editor.issue) || (!draft.id && holes.length >= 300)}
          onClick={editor.confirm}><Check size={14} aria-hidden="true" />确认孔位</Button>
      </div>
    </div>}
    {editor.notice && <p className="eng-hole-help" role="status">{editor.notice}</p>}
    <div className="eng-hole-list-header">
      <h3>工艺孔位 <small>{holes.length}</small></h3>
      {editable && <Button type="button" size="sm" variant="ghost" disabled={!face || !!draft || busy || holes.length >= 300}
        onClick={editor.start}><Plus size={14} aria-hidden="true" />新增孔位</Button>}
    </div>
    {holes.length ? <ul className="eng-hole-list">{holes.map(hole => <li key={hole.id} data-current={hole.id === draft?.id || undefined}>
      <button className="eng-hole-row" type="button" aria-label={(editable ? "编辑 " : "定位 ") + hole.id}
        disabled={!faces.length || busy} onClick={() => editable ? editor.editHole(hole) : editor.selectFace(hole.face)}>
        <span><strong>{hole.id}</strong> {faceName(hole.face)} · {holeTypes[hole.type]}</span>
        <small>{sizeLabel(hole)} <span>U {numberText(hole.u)} · V {numberText(hole.v)}</span></small>
      </button>
      {editable && <button type="button" className="eng-hole-remove" aria-label={"移除 " + hole.id} disabled={!!draft || busy}
        onClick={() => onRemove(hole.id)}><Trash2 size={14} aria-hidden="true" /></button>}
    </li>)}</ul> : <p className="eng-hole-help">暂无手工孔位</p>}
    {message && <p className="eng-hole-error" role="alert">{message}</p>}
    {editable && <div className="eng-hole-footer">
      <Button type="button" size="sm" variant="primary" className="eng-primary-action"
        disabled={!canGenerate || !!draft || !faces.length} loading={busy} onClick={onGenerate}>
        <Crosshair size={15} aria-hidden="true" />生成并保存开孔
      </Button>
    </div>}
  </section>;
}

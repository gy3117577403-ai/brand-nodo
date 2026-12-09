import { ArrowDownToLine, Focus, RotateCcw, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { Button } from "./arc/button/button";
import { holeImportFileUrl, type CabinetFace, type CabinetHole } from "./engineering-api";
import { holeSizeText, millimetres, shapeNames } from "./engineering-hole-placement";
import type { CabinetDrillView } from "./price-model-viewer";

const faceNames: Record<string, string> = {
  door: "左门板", door_right: "右门板", mount: "安装板", top: "顶板", bottom: "底板",
  back: "围板背面", left: "围板左侧", right: "围板右侧",
};
const mirrorDirections = (text: string) => text.replace(/[左右]/g, side => side === "左" ? "右" : "左");

export function cabinetFaceName(face: CabinetFace, model?: string, rightHand?: boolean) {
  if (face.id === "door" && model === "AE-101") return "门板";
  const name = faceNames[face.id] ?? face.name;
  return rightHand ? mirrorDirections(name) : name;
}

export function useCabinetPlate(faces: CabinetFace[], holes: CabinetHole[]) {
  const [faceId, setFaceId] = useState("");
  const [isolated, setIsolated] = useState(true);
  const [focused, setFocused] = useState("");
  const face = faces.find(item => item.id === faceId) ?? faces[0] ?? null;
  const faceHoles = holes.filter(hole => hole.face === face?.id);
  const focusedHole = faceHoles.find(hole => hole.id === focused);
  const drillView: CabinetDrillView = {
    face, isolated, overlay: { holes: faceHoles, active: null, editing: focusedHole?.id ?? null, issue: "" },
  };
  return { face, faceHoles, drillView, focused: focusedHole?.id, isolated,
    selectFace: (id: string) => { setFaceId(id); setFocused(""); setIsolated(true); },
    toggleIsolation: () => setIsolated(value => !value), focus: setFocused,
    reset: () => { setFaceId(""); setFocused(""); setIsolated(true); },
  };
}

export function CabinetHolePanel({ plate, faces, project, model, rightHand, editable, canImport, busy, message,
  lastBatchSize, onImport, onUndo, onRemove }: {
  plate: ReturnType<typeof useCabinetPlate>;
  faces: CabinetFace[];
  project: string;
  model?: string;
  rightHand: boolean;
  editable: boolean;
  canImport: boolean;
  busy: boolean;
  message?: string;
  lastBatchSize: number;
  onImport: (opener: HTMLButtonElement) => void;
  onUndo: () => void;
  onRemove: (id: string) => void;
}) {
  const { face, faceHoles, focused } = plate;
  return <section className="engineering-card eng-holes" aria-labelledby="eng-hole-title">
    <header className="eng-holes-heading"><h2 id="eng-hole-title">板面开孔</h2>
      {face && <Button size="sm" variant="ghost" aria-pressed={plate.isolated}
        onClick={plate.toggleIsolation}><Focus size={14} aria-hidden="true" />{plate.isolated ? "看整柜" : "正对板面"}</Button>}
    </header>
    {face ? <>
      <div className="eng-hole-faces" role="group" aria-label="目标板面">
        {faces.map(item => <button key={item.id} type="button" aria-pressed={face.id === item.id}
          onClick={() => plate.selectFace(item.id)}>{cabinetFaceName(item, model, rightHand)}</button>)}
      </div>
      <div className="eng-hole-datum">
        <strong>{millimetres(face.width)} × {millimetres(face.height)} mm</strong>
        <small title={rightHand ? mirrorDirections(face.axes) : face.axes}>{faceHoles.length} 孔</small>
      </div>
      {canImport && <Button className="eng-hole-import-button" type="button" disabled={busy}
        onClick={event => onImport(event.currentTarget)}><Upload size={15} aria-hidden="true" />导入孔组</Button>}
      {editable && lastBatchSize > 0 && <Button className="eng-hole-undo" size="sm" variant="ghost" disabled={busy} onClick={onUndo}>
        <RotateCcw size={14} aria-hidden="true" />撤销上次导入（{lastBatchSize} 孔）
      </Button>}
      {faceHoles.length > 0 && <>
        <h3 className="eng-hole-list-title">孔位明细</h3>
        <ul className="eng-hole-list">{faceHoles.map(hole => <li key={hole.id} data-current={hole.id === focused || undefined}>
          <button type="button" className="eng-hole-row" aria-label={"定位 " + hole.id} onClick={() => plate.focus(hole.id)}>
            <strong>{hole.id} · {shapeNames[hole.type]}</strong>
            <small>{holeSizeText(hole)} <span>U {millimetres(hole.u)} · V {millimetres(hole.v)}</span></small>
          </button>
          {hole.sourceId && <a className="eng-hole-remove" title="下载导入原图" aria-label={"下载 " + hole.id + " 导入原图"}
            href={holeImportFileUrl(project, hole.sourceId, "original")} download><ArrowDownToLine size={14} aria-hidden="true" /></a>}
          {editable && <button type="button" className="eng-hole-remove" aria-label={"移除 " + hole.id} disabled={busy}
            onClick={() => onRemove(hole.id)}><Trash2 size={14} aria-hidden="true" /></button>}
        </li>)}</ul>
      </>}
    </> : <p className="eng-hole-help">生成三维后可选择实际加工板面。</p>}
    {message && <p className="eng-hole-error" role="status">{message}</p>}
  </section>;
}

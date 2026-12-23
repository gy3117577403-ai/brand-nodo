import {HolePreferences} from "./hole-tools";
import * as Popover from "@radix-ui/react-popover";
import { ArrowDownToLine, RotateCcw, Upload } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "./arc/button/button";
import { holeImportFileUrl, type CabinetFace, type CabinetHole } from "./engineering-api";
import { millimetres } from "./engineering-hole-placement";

const faceNames: Record<string, string> = {
  door: "左门板", door_right: "右门板", mount: "安装板", top: "顶板", bottom: "底板",
  back: "围板背面", left: "围板左侧", right: "围板右侧",
};
export const mirrorDirections = (text: string) => text.replace(/[左右]/g, side => side === "左" ? "右" : "左");

export function cabinetFaceName(face: CabinetFace, model?: string, rightHand?: boolean) {
  if (face.part==="base") return face.name;
  if (face.id === "door" && model === "AE-101") return "门板";
  const name = faceNames[face.id] ?? face.name;
  return rightHand ? mirrorDirections(name) : name;
}

export function useCabinetPlate(faces: CabinetFace[], holes: CabinetHole[]) {
  const [faceId, setFaceId] = useState("");
  const face = faces.find(item => item.id === faceId) ?? faces[0] ?? null;
  const faceHoles = holes.filter(hole => hole.face === face?.id);
  const counts = new Map<string, number>();
  for (const hole of holes) counts.set(hole.face, (counts.get(hole.face) ?? 0) + 1);
  return { face, faceHoles, counts, selectFace: setFaceId, reset: () => setFaceId("") };
}

export function CabinetHolePanel({ plate, faces, project, model, rightHand, editable, canImport, busy, message,
  lastBatchSize, pendingFaces, onImport, onUndo, accessory, quickMount }: {
  accessory?:React.ReactNode;
  quickMount?:()=>void;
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
  pendingFaces: string[];
  onImport: (opener: HTMLButtonElement) => void;
  onUndo: () => void;
}) {
  const { face, faceHoles, counts } = plate;
  const countId = useId();
  const sources = [...new Set(faceHoles.flatMap(hole => hole.sourceId ? [hole.sourceId] : []))];
  return <section className="engineering-card eng-holes" aria-labelledby="eng-hole-title">
    <header className="eng-holes-heading"><h2 id="eng-hole-title">板面开孔</h2></header>
    {face ? <>
      <div className="eng-hole-faces" role="group" aria-label="目标板面">
        {[...faces].sort((a,b)=>{
          const priority=(id:string)=>id.startsWith("door")?0:id==="mount"?1:2;
          return priority(a.id)-priority(b.id);
        }).map(item => {
          const label = cabinetFaceName(item, model, rightHand);
          const count = counts.get(item.id) ?? 0;
          const description = countId + "-" + item.id;
          const button=<button key={item.id} type="button" aria-label={label} aria-describedby={description}
            aria-pressed={face.id === item.id} onClick={() => plate.selectFace(item.id)}>
            <span className="eng-hole-face-name">{label}</span>
            <span className="eng-hole-face-count" id={description} data-has-holes={count > 0 || undefined}>
              {pendingFaces.includes(item.id) ? "待添加 · " : ""}{item.part==="base"?(count?"1 口":"完整"):count+" 孔"}</span>
          </button>;
          return item.id==="mount" && quickMount ? <div className="eng-quick-mount" key={item.id}>
            {button}<button type="button" disabled={busy} aria-label="安装板快速开孔" title="安装板快速开孔"
              onClick={quickMount}>开孔</button>
          </div> : button;
        })}
      </div>
      <div className="eng-hole-datum">
        <strong title={rightHand ? mirrorDirections(face.axes) : face.axes}>{millimetres(face.width)} × {millimetres(face.height)} mm</strong>
        {sources.length === 1 && <a className="eng-hole-sources-link" href={holeImportFileUrl(project, sources[0], "original")} download>
          <ArrowDownToLine size={13} aria-hidden="true" />导入原图
        </a>}
        {sources.length > 1 && <Popover.Root key={face.id}>
          <Popover.Trigger className="eng-hole-sources-link" type="button">
            <ArrowDownToLine size={13} aria-hidden="true" />导入原图
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content className="arc-workbench-theme eng-theme eng-hole-sources" aria-label="板面导入原图"
              align="end" sideOffset={6}>
              {sources.map((id, index) => <a key={id} className="eng-hole-sources-link"
                href={holeImportFileUrl(project, id, "original")} download>下载原图 {index + 1}</a>)}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>}
      </div>
      {face.part!=="base"&&<HolePreferences/>}
      {accessory}
      {canImport && <Button className="eng-hole-import-button" type="button" disabled={busy}
        onClick={event => onImport(event.currentTarget)}><Upload size={15} aria-hidden="true" />导入孔组</Button>}
      {editable && lastBatchSize > 0 && <Button className="eng-hole-undo" size="sm" variant="ghost" disabled={busy} onClick={onUndo}>
        <RotateCcw size={14} aria-hidden="true" />撤销上次导入（{lastBatchSize} 孔）
      </Button>}
    </> : <p className="eng-hole-help">生成三维后可选择实际加工板面。</p>}
    {message && <p className="eng-hole-error" role="status">{message}</p>}
  </section>;
}

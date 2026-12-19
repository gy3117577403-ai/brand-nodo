import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, CircleOff, RefreshCw, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import type { PriceRecord } from "./price-library-api";
import type { Sheet } from "./bom-data";
import { options } from "./standard-config";
import { lockMode, lockLabel } from "./assembly-choices";
import { planAssembly } from "./assembly-layout";
import { useAssemblyMeshes } from "./fitting-data";
import { installedLock, isDrawingLock, type LockOption } from "./assembly-locks";
import { catalogLock, drawingLock, lockViewer } from "./assembly-lock-model";
import "./assembly-lock-picker.css";

export function lockSummary(sheet: Sheet) {
  const s = sheet.spec;
  return [s.model, s.model === "AE-202" ? "双门 · 右主动门" : s.hinge === "left" ? "左铰链" : "右铰链",
    options.material[s.material], "高 " + s.height + " mm", "当前 " + lockLabel(sheet) +
    (lockMode(sheet) === "stock" ? "（随规格）" : "（手动）")].filter(Boolean).join(" · ");
}

type Props = {
  sheet: Sheet; records: PriceRecord[]; variants: LockOption[]; preview?: Sheet;
  choice?: LockOption; choose: (value: string) => void; error?: string;
};

function LockPreview({preview, records, choice, error}: Pick<Props, "preview" | "records" | "choice" | "error">) {
  const installed = preview && installedLock(preview);
  const kind = installed?.kind ?? choice?.kind;
  const drawing = kind && isDrawingLock(kind) ? kind : undefined;
  // Only resolve the selected lock. The assembly response pins its material,
  // model version, installation rule and hand, including a restored standard.
  const plan = useMemo(() => {
    const row = installed?.row;
    if (!row || !preview) return;
    return planAssembly({...preview, rows: [row]}, records);
  }, [preview, records]);
  const mounts = plan?.mounts ?? [];
  const item = mounts[0]?.material;
  const {assets, errors, reload} = useAssemblyMeshes(mounts);
  const mesh = item && assets[item.id];
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof lockViewer> | undefined>(undefined);
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);

  useLayoutEffect(() => {
    const element = canvas.current!;
    const lost = () => fail(true);
    element.addEventListener("webglcontextlost", lost);
    try {
      viewer.current = lockViewer(element);
    } catch {
      fail(true);
    }
    return () => {
      element.removeEventListener("webglcontextlost", lost);
      viewer.current?.dispose();
      viewer.current = undefined;
    };
  }, [attempt]);
  useLayoutEffect(() => {
    const stage = viewer.current;
    if (!stage) return;
    try {
      stage.show(drawing ? drawingLock(drawing) : mesh && plan ? catalogLock(mesh, plan.mounts, plan.spec) : undefined);
    } catch {
      stage.show();
      fail(true);
    }
  }, [plan, mesh, drawing, attempt]);

  const none = kind === "none";
  const issue = failed ? "三维视图暂不可用" : item && errors[item.id] || plan?.checks[0]?.reason;
  const ready = !issue && !!(mesh || drawing);
  const name = installed?.row?.name ?? (none ? "本柜不装锁" : choice?.label ?? kind ?? "门锁");
  const finish = item?.modelCode.endsWith("-STAINLESS") ? "不锈钢" : kind === "MS813" ? "锌合金" : "塑料";
  const detail = drawing ? "外形示意 · 背面标出图纸孔型" : !item ? "" : finish + " · " +
    (kind === "MS821" ? "锁体模型，把手为试装示意" : mounts.length === 2 ? "上下双锁，间距示意" : "锁体模型");
  return <section className="asm-lock-view" aria-label="门锁三维预览">
    <div className="asm-lock-heading" aria-live="polite"><b>{name}</b><span>{detail}</span></div>
    <div className="asm-lock-stage">
      <canvas key={attempt} ref={canvas} aria-label={name + " 3D 模型"} aria-hidden={!ready}/>
      {!ready && <div className="asm-lock-message" role="status">
        {none ? <><CircleOff aria-hidden="true"/>不安装门锁和锁杆</> : issue ? <>
          {issue}{(failed || item && errors[item.id]) && <button type="button" onClick={() => {
            if (failed) { fail(false); retry(n => n + 1); }
            else reload();
          }}>重新加载</button>}
        </> : error ? "暂时无法匹配门锁" : "正在匹配门锁模型…"}
      </div>}
    </div>
    <div className="asm-lock-tools" role="group" aria-label="模型视角">
      <button type="button" disabled={!ready} onClick={() => viewer.current?.view("front")}>正面</button>
      <button type="button" disabled={!ready} onClick={() => viewer.current?.view("back")}>背面</button>
      <button type="button" disabled={!ready} aria-label="缩小" title="缩小" onClick={() => viewer.current?.zoom(.8)}><ZoomOut/></button>
      <button type="button" disabled={!ready} aria-label="放大" title="放大" onClick={() => viewer.current?.zoom(1.25)}><ZoomIn/></button>
      <button type="button" disabled={!ready} aria-label="复位视角" title="复位视角" onClick={() => viewer.current?.view("iso")}><RotateCcw/></button>
    </div>
    <small>{ready ? "拖动旋转 · 滚轮缩放" : null}</small>
  </section>;
}

export function LockPicker({sheet, variants, choice, choose, ...props}: Props) {
  const current = installedLock(sheet);
  const catalog = variants.filter(v => v.kind === "MS813" || v.kind === "MS821");
  const drawings = variants.filter(v => isDrawingLock(v.kind));
  const modes = variants.filter(v => v.kind === "stock" || v.kind === "none");
  function button(v: LockOption) {
    const selected = choice?.value === v.value;
    const active = current.kind === v.kind && current.count === v.count;
    const drawing = isDrawingLock(v.kind);
    const mode = v.kind === "stock" || v.kind === "none";
    return <button key={v.value} type="button" aria-pressed={selected} data-current={active || undefined} onClick={() => choose(v.value)}
      aria-label={v.label + " " + v.caption} title={v.caption}>
      {v.kind === "stock" ? <RefreshCw/> : v.kind === "none" ? <CircleOff/> : null}
      <b>{v.label}</b>
      {!mode && !drawing && <span>{v.caption}</span>}
      {active && !mode && !drawing && <small>在用</small>}
      {selected && !mode && !drawing && <Check/>}
    </button>;
  }
  return <div className="asm-lock-picker">
    <div className="asm-lock-list" role="group" aria-label="锁型">
      <div className="asm-lock-options">
        <strong>适配锁型</strong>
        {catalog.length ? catalog.map(button) : <p>当前规格没有匹配的采购锁，请核对材质和装配规则。</p>}
      </div>
      <div className="asm-lock-drawings">
        <strong>图纸试装</strong>
        {drawings.map(button)}
      </div>
      <div className="asm-lock-modes">{modes.map(button)}</div>
    </div>
    <LockPreview {...props} choice={choice}/>
  </div>;
}

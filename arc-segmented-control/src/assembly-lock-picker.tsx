import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import type { PriceRecord } from "./price-library-api";
import type { Sheet } from "./bom-data";
import { options } from "./standard-config";
import { lockMode, lockLabel, lockSet } from "./assembly-choices";
import { planAssembly } from "./assembly-layout";
import { useAssemblyMeshes } from "./fitting-data";
import { installedLock, isDrawingLock, type LockOption } from "./assembly-locks";
import { LockDirectory } from "./assembly-lock-directory";
import { lockAssembly, type LockPosition } from "./assembly-lock-model";
import { lockViewer, type LockView } from "./assembly-lock-viewer";
import "./assembly-lock-picker.css";

export function lockSummary(sheet: Sheet) {
  const s = sheet.spec;
  return [s.model, s.model === "AE-202" ? "双门 · 右主动门" : s.hinge === "left" ? "左铰链" : "右铰链",
    options.material[s.material], [s.width,s.height,s.depth].join(" × ") + " mm", "当前 " + lockLabel(sheet) +
    (lockMode(sheet) === "stock" ? "（随规格）" : "（手动）")].filter(Boolean).join(" · ");
}

type Props = {
  sheet: Sheet; records: PriceRecord[]; variants: LockOption[]; preview?: Sheet;
  choice?: LockOption; choose: (value: string) => void; error?: string;
};

const mm = (n:number) => Number(n.toFixed(2)) + " mm";
function positionLabel(p:LockPosition, dual:boolean, inside:boolean) {
  const edge = dual ? (p.hand === "right" ? "右门" : "左门") + "中缝边" :
    inside ? "锁边" : p.hand === "right" ? "左门边" : "右门边";
  return "距" + edge + " " + mm(p.edge) + (p.top==null?" · 距门底 "+mm(p.height):" · 距门顶 "+mm(p.top));
}

function LockPreview({preview, records, choice, error}: Pick<Props, "preview" | "records" | "choice" | "error">) {
  const installed = preview && installedLock(preview);
  const kind = installed?.kind ?? choice?.kind;
  const drawing = kind && isDrawingLock(kind) ? kind : undefined;
  const none = kind === "none";
  // Resolve just the lock set from the candidate BOM, including its archived
  // fitting rules, door hand, actual rod lengths and any saved mount edition.
  const plan = useMemo(() => {
    if (!preview) return;
    const rows = preview.rows.filter(r => !r.depth && lockSet(r.code));
    return planAssembly({...preview, rows}, records);
  }, [preview, records]);
  const mounts = plan?.mounts ?? [];
  const item = mounts.find(m => m.profile === "lock" || m.material.fitting?.trialLock)?.material;
  const {assets, errors, reload} = useAssemblyMeshes(mounts);
  const canvas = useRef<HTMLCanvasElement>(null);
  const overview = useRef<HTMLDivElement>(null);
  const closeup = useRef<HTMLDivElement>(null);
  const viewer = useRef<ReturnType<typeof lockViewer> | undefined>(undefined);
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const [sites, setSites] = useState<LockPosition[]>([]);
  const [focus, setFocus] = useState(0);
  const [view, setView] = useState<LockView>("outside");
  const mode = none ? "outside" : view;
  const issue = failed ? "三维视图暂不可用" : error ? "暂时无法匹配门锁" :
    item ? errors[item.id] : installed?.row ? plan?.checks.find(c => c.row.id === installed.row?.id)?.reason || "未找到门锁定位" : "";
  const ready = !!plan && !issue && mounts.every(m => assets[m.material.id] || errors[m.material.id]);
  const missingRods = mounts.filter(m => m.direction && errors[m.material.id]).map(m => m.id).join(",");

  useLayoutEffect(() => {
    const element = canvas.current!;
    const lost = () => fail(true);
    element.addEventListener("webglcontextlost", lost);
    try {
      viewer.current = lockViewer(element, overview.current!, closeup.current!);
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
      const model = ready && plan ? lockAssembly(plan, assets, drawing) : undefined;
      stage.show(model);
      if (model && !none && !model.sites.length) throw new Error("缺少锁位");
      setSites(model?.sites ?? []);
      setFocus(0);
    } catch {
      stage.show();
      fail(true);
    }
  }, [plan, ready, drawing, attempt, missingRods]);
  useLayoutEffect(() => {viewer.current?.select(mode, focus);}, [sites, mode, focus]);

  const name = installed?.row?.name ?? (none ? "本柜不装锁" : drawing ?? choice?.label ?? "门锁");
  const finish = item?.modelCode.endsWith("-STAINLESS") ? "不锈钢" : kind === "MS813" ? "锌合金" : "塑料";
  const detail = drawing ? "图纸试装 · 外形示意" : none ? "不安装门锁和锁杆" : !item ? "" :
    kind==="trial"?[item.specification,"仅定位"].filter(Boolean).join(" · "):
    kind==="MS821"?(item.specification||finish)+" · 大锁总成":finish+" · "+(sites.length>1?"上下双锁":"单锁");
  const group=preview?.linkage?.followers;
  const rods=kind==="MS821"&&group?(group.issue||group.slots.map(v=>{
    const rod=preview?.rows.find(r=>!r.depth&&r.id===v.id)?.rod;
    return (v.role==="top"?"上":"下")+"杆 "+(v.issue||rod?.issue||(rod?.length?rod.length+" mm":"待确认"));
  }).join(" · ")):"";
  const site = sites[focus];
  const modes = {outside:"门外", inside:"门内", part:"单件"};
  const label = mode === "part" ? "锁体细节" : mode === "outside" ? "锁面局部" : drawing ? "图纸孔型" : "门内局部";
  return <section className="asm-lock-view" aria-label="门锁装配预览">
    <div className="asm-lock-heading">
      <div aria-live="polite"><b>{name}</b><span>{detail}</span></div>
      <div className="asm-lock-tabs" role="group" aria-label="查看方式">
        {(Object.keys(modes) as LockView[]).map(k => <button type="button" key={k}
          disabled={!ready || none} aria-pressed={k === mode} onClick={() => setView(k)}>{modes[k]}</button>)}
      </div>
    </div>
    <div className="asm-lock-stage" data-single={none || undefined} data-ready={ready}>
      <canvas key={attempt} ref={canvas} aria-label={name + " 装配示意"} aria-hidden={!ready}/>
      <div ref={overview} className="asm-lock-port">
        <div className="asm-lock-orbit" aria-hidden="true"/>
        <span>{mode === "inside" ? "门内全景" : "整柜位置"}</span>
        {ready && sites.map((p,i) => <button key={i} type="button" data-lock-pin=""
          title={positionLabel(p, plan?.spec.model === "AE-202", mode === "inside")}
          aria-label={sites.length === 1 ? "定位门锁" : i ? "定位下锁" : "定位上锁"}
          aria-pressed={i === focus} onClick={() => i === focus ? viewer.current?.select(mode, i) : setFocus(i)}/>)}
      </div>
      <div ref={closeup} className="asm-lock-port"><span>{label}</span></div>
      {!ready && <div className="asm-lock-message" role="status">
        {issue || "正在匹配门锁与装配位置…"}
        {(failed || item && errors[item.id]) && <button type="button" onClick={() => {
          if (failed) {fail(false); retry(n => n + 1);}
          else reload();
        }}>重新加载</button>}
      </div>}
    </div>
    <div className="asm-lock-location">
      {sites.length > 1 && <div className="asm-lock-tabs" role="group" aria-label="定位双锁">
        {sites.map((_,i) => <button key={i} type="button" aria-pressed={i === focus}
          onClick={() => setFocus(i)}>{i ? "下锁" : "上锁"}</button>)}
      </div>}
      <span>{site && positionLabel(site, plan?.spec.model === "AE-202", mode === "inside")}</span>
    </div>
    <div className="asm-lock-tools" role="group" aria-label="模型视角">
      <small>{ready && (missingRods ? "部分锁杆模型读取失败" : plan?.checks[0]?.reason || rods ||
        (drawing && mode === "inside" ? "孔型仅供核对，不代表已开孔" : "装配示意 · 拖动旋转，滚轮缩放"))}</small>
      {missingRods && <button type="button" onClick={reload}>重试</button>}
      <button type="button" disabled={!ready} aria-label="缩小" title="缩小" onClick={() => viewer.current?.zoom(.8)}><ZoomOut/></button>
      <button type="button" disabled={!ready} aria-label="放大" title="放大" onClick={() => viewer.current?.zoom(1.25)}><ZoomIn/></button>
      <button type="button" disabled={!ready} aria-label="复位视角" title="复位视角" onClick={() => viewer.current?.select(mode, focus, true)}><RotateCcw/></button>
    </div>
  </section>;
}

export function LockPicker({sheet, variants, choice, choose, ...props}: Props) {
  const current = installedLock(sheet);
  const active = variants.find(v => current.kind === v.kind && current.count === v.count &&
    (current.kind!=="trial"||v.article?.id===current.row.id));
  return <div className="asm-lock-picker">
    <LockDirectory variants={variants} choice={choice} choose={choose} current={active?.value}/>
    <LockPreview {...props} choice={choice}/>
  </div>;
}

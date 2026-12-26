import { WorkbenchTable } from "./workbench-table";
import { WorkProgress } from "./task-center";
import { Calculator, Maximize2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent, DialogTrigger } from "./arc/dialog/dialog";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { generateCabinetTakeoff, getCabinetTakeoff, type CabinetTakeoffResult, type CabinetTakeoffStatus } from "./engineering-api";
import { assetUrl } from "./price-library-api";
import { explain } from "./selection-api";
import "./engineering-cabinet-takeoff.css";

const tabs = [{ value: "sheet", label: "板料展开" }, { value: "coating", label: "喷涂取量" }];
const basisLabels = { original: "原图测量", derived: "变型待校核", pending: "暂算待校核" };
const areaText = (area: number) => area.toFixed(4);
const weightText = (weight: number) => weight.toFixed(3);
const inProgress = (view: CabinetTakeoffStatus | null) => view?.state === "queued" || view?.state === "running";

function Measurements({ result, label }: { result: CabinetTakeoffResult; label: string }) {
  const [tab, setTab] = useState("sheet");
  const [board, setBoard] = useState("");
  const { sheet, coating } = result;
  const selected = sheet.rows.find(row => row.key === board) ?? sheet.rows[0];
  const selectedImage = assetUrl(selected.imageUrl);
  const measure = (amount: number, unit: string) => <>{amount.toFixed(unit === "kg" ? 3 : 4)} <small>{unit}</small></>;

  return <>
    <dl className="eng-takeoff-metrics">
      <div><dt>展开用料</dt><dd>{measure(sheet.area, "m²")}</dd></div>
      <div><dt>板料理论重量</dt><dd>{measure(sheet.weight, "kg")}</dd></div>
      <div><dt>喷涂几何面积</dt><dd>{measure(coating.area, "m²")}</dd></div>
    </dl>
    <div className="eng-takeoff-toolbar">
      <SegmentedControl options={tabs} value={tab} onValueChange={setTab} label="取量分类" />
      {tab === "sheet" ? <span>{sheet.pieces} 件 / 台{sheet.reviewCount > 0 && <strong>{sheet.reviewCount} 项待校核</strong>}</span>
        : <span><strong>实际喷涂范围待确认</strong></span>}
    </div>
    {tab === "sheet" ? <div className="eng-takeoff-sheet">
      <div className="eng-takeoff-table-wrap">
        <WorkbenchTable className="eng-takeoff-table" aria-label="板料展开明细">
          <thead><tr><th scope="col">板件</th><th scope="col" className="number">每台用量</th>
            <th scope="col" className="number">用料 m²</th><th scope="col">取量依据</th></tr></thead>
          <tbody>{sheet.rows.map(row => <tr key={row.key} data-current={row.key === selected.key || undefined}
            onClick={() => setBoard(row.key)}>
            <th scope="row"><button type="button" aria-pressed={row.key === selected.key}>
              <strong>{row.name}</strong><small>{row.material} · {row.thickness} mm</small>
            </button></th>
            <td className="number">{row.quantity} 件</td><td className="number">{areaText(row.area * row.quantity)}</td>
            <td><span className="eng-takeoff-basis" data-review={row.needsReview || undefined}>{basisLabels[row.areaSource]}</span></td>
          </tr>)}</tbody>
        </WorkbenchTable>
        <p className="eng-takeoff-note">
          {sheet.mirrored && "展开图随该版右开门镜向生成。"}板料按展开外轮廓计量，理论重量随板厚计算。
        </p>
      </div>
      <section className="eng-flat-card" aria-label={selected.name + "展开图"}>
        <Dialog>
          <header className="eng-flat-card-head">
            <div><h3>{selected.name}展开</h3><small>{selected.code} · {label}</small></div>
            <DialogTrigger asChild><Button type="button" size="sm" variant="secondary" aria-label="放大展开图">
              <Maximize2 size={14} aria-hidden="true" />放大
            </Button></DialogTrigger>
          </header>
          <div className="eng-flat-image"><img key={selectedImage} src={selectedImage} alt={selected.name + "的同版展开图"} /></div>
          <dl className="eng-flat-specs">
            <div><dt>单件展开</dt><dd>{areaText(selected.area)} m²</dd></div>
            <div><dt>每台理论重量</dt><dd>{weightText(selected.weight)} kg</dd></div>
            {selected.cutArea !== undefined && <div><dt>单件开孔切除</dt><dd>{selected.cutArea.toFixed(3)} mm²</dd></div>}
            {selected.netArea !== undefined && <div><dt>单件净板面积</dt><dd>{areaText(selected.netArea)} m²</dd></div>}
          </dl>
          <DialogContent className="eng-flat-dialog" title={selected.name + "展开图"}
            description={label + " · " + selected.code} closeLabel="关闭展开图">
            <div className="eng-flat-image"><img src={selectedImage} alt={selected.name + "的同版展开图"} /></div>
          </DialogContent>
        </Dialog>
      </section>
    </div> : <div className="eng-takeoff-table-wrap">
      <WorkbenchTable className="eng-takeoff-table eng-takeoff-coating" aria-label="喷涂几何面积明细">
        <thead><tr><th scope="col">板件</th><th scope="col" className="number">外主面 m²</th>
          <th scope="col" className="number">内主面 m²</th><th scope="col" className="number">其他面 m²</th>
          <th scope="col" className="number">几何面积 m²</th></tr></thead>
        <tbody>{coating.rows.map(row => <tr key={row.key}>
          <th scope="row"><strong>{sheet.rows.find(plate => plate.key === row.key)?.name}</strong>
            <small>{row.faces} 个实体面</small></th>
          <td className="number">{areaText(row.outer)}</td><td className="number">{areaText(row.inner)}</td>
          <td className="number">{areaText(row.other)}</td><td className="number total">{areaText(row.area)}</td>
        </tr>)}</tbody>
      </WorkbenchTable>
      <p className="eng-takeoff-note">外、内主面沿用 CAD 的板面分类，孔壁和折弯等归入其他面。</p>
    </div>}
  </>;
}

export function CabinetTakeoff({ task, revision, label, draft, workspace = false }: {
  task: string; revision: number; label: string; draft: boolean; workspace?: boolean;
}) {
  const [view, setView] = useState<CabinetTakeoffStatus | null>(null);
  const [notice, setNotice] = useState("");
  const [requesting, setRequesting] = useState(false);
  const [reload, refresh] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    let timer: number | undefined;
    async function read() {
      try {
        const next = await getCabinetTakeoff(task, revision, request.signal, workspace);
        if (request.signal.aborted) return;
        setView(next);
        setNotice("");
        if (inProgress(next)) timer = window.setTimeout(read, 1400);
      } catch (error) {
        if (!request.signal.aborted) setNotice(explain(error));
      }
    }
    void read();
    return () => { request.abort(); window.clearTimeout(timer); };
  }, [task, revision, workspace, reload]);

  async function generate() {
    setRequesting(true);
    setNotice("");
    try {
      setView(await generateCabinetTakeoff(task, revision, workspace));
      refresh(value => value + 1);
    } catch (error) {
      setNotice(explain(error));
    } finally {
      setRequesting(false);
    }
  }

  const busy = inProgress(view) || requesting;
  return <section className="eng-takeoff" aria-label="同版展开与取量">
    {draft && <p className="eng-takeoff-draft">工程有未保存的修改。当前取量对应已归档的 {label}。</p>}
    {view?.result ? <Measurements result={view.result} label={label} /> : <div className="eng-takeoff-empty">
      <Calculator size={22} aria-hidden="true" />
      <h3>{busy ? "正在取量" : view?.state === "failed" ? "本版取量未完成"
        : view ? "本版尚无取量" : notice ? "暂时无法读取取量" : "正在读取取量"}</h3>
      {busy && <WorkProgress label={view?.message || "计算板料展开和喷涂面积"} />}
      {view?.message && !busy && <p role={view?.state === "failed" ? "alert" : "status"}>
        {view?.message || "CAD 正在计算本版的板料展开和喷涂面积。"}
      </p>}
      {view?.state === "idle" && !busy && <p>{view.canGenerate ? "按本版三维生成展开图、板料用量和喷涂几何面积。" : "历史修订可查阅已归档的取量。"}</p>}
      {view?.canGenerate && <Button type="button" variant="primary" size="sm" className="eng-primary-action"
        disabled={busy || view.worker !== "online"} loading={requesting} onClick={() => void generate()}>
        {view.state === "failed" ? "重试取量" : "生成本版取量"}
      </Button>}
      {view?.canGenerate && !busy && view.worker !== "online" && <p role="status">CAD 计算进程暂未连接。</p>}
    </div>}
    {notice && <div role="alert" className="eng-cabinet-message">
      <span>{notice}</span><Button type="button" variant="secondary" size="sm" onClick={() => refresh(value => value + 1)}>重新读取</Button>
    </div>}
  </section>;
}

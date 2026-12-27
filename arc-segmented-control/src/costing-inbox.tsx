import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { workspaceMotion } from "./workspace-motion";
import { createRoot } from "react-dom/client";
import { RefreshCw } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent, DialogTrigger } from "./arc/dialog/dialog";
import { PdfDrawingPreview } from "./draft-drawing-preview";
import {
  costingReceipts,
  explain,
  kindNames,
  selectionFileUrl,
  type Receipt,
  type SpecKey,
} from "./selection-api";
import { labels } from "./selection-specs";
import { sheetCategories } from "./engineering-api";
import { BomSnapshot } from "./bom-snapshot";
import { QuotePartsList } from "./quote-materials";
import { modelKinds } from "./price-library-api";
import { partLabels } from "./part-labels";
import "./costing-drawings.css";

function Inbox({ showPriceLink }: { showPriceLink: boolean }) {
  const [rows, setRows] = useState<Receipt[]>([]),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const target = new URLSearchParams(location.search).get("receipt");
  const content = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = content.current;
    if (node) workspaceMotion.loading(node, loading && !rows.length, node.querySelector(".cost-record, p") ?? node);
  }, [loading, rows]);
  async function refresh() {
    setLoading(true);
    setError("");
    try {
      setRows(await costingReceipts());
    } catch (e) {
      setError(explain(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  return (
    <main className="cost-inbox arc-workbench-theme">
      <div className="cost-brand">
        <strong>NODO</strong>
        <span>核算岗</span>
        {showPriceLink && <a href="/project-workbench.html?view=prices">价格库</a>}
      </div>
      <section className="cost-content" ref={content}>
        <header>
          <h1>核算收件</h1>
          <Button variant="secondary" size="sm" loading={loading} onClick={refresh}>
            <RefreshCw size={14} />
            刷新
          </Button>
        </header>
        {error ? (
          <p role="alert">{error}</p>
        ) : loading ? (
          <p role="status">正在载入收件…</p>
        ) : !rows.length ? (
          <p>暂无已交核算的明细</p>
        ) : null}
        {rows.map((r) => (
          <details className="cost-record" key={r.receipt} open={target === r.receipt || undefined}>
            <summary>
              {r.code} · {r.line.name}
              <span>{r.customer}</span>
            </summary>
            <p>
              {r.receiver}已收件 · {new Date(r.received).toLocaleString("zh-CN", { hour12: false })}
            </p>
            {r.technicalReview && <section>
              <h3>技术核对 · {r.technicalReview.drawingRevision}</h3>
              <p>{r.technicalReview.assignee} · {r.technicalReview.conclusion}</p>
            </section>}
            {(Number(r.line.quantity) !== Number(r.line.fields.quantity) || r.line.unit !== r.line.fields.unit) && (
              <p>原需求 {r.line.quantity} {r.line.unit}，选型数量 {r.line.fields.quantity} {r.line.fields.unit}</p>
            )}
            <dl>
              {r.line.fields.cabinetMaterial === undefined && r.line.fields.mountMaterial && <div>
                <dt>安装板材质</dt>
                <dd>{sheetCategories[r.line.fields.mountMaterial]}</dd>
              </div>}
              {(Object.keys(labels) as SpecKey[])
                .filter((k) => r.line.fields[k])
                .map((k) => (
                  <div key={k}>
                    <dt>{k === "material" && (r.line.fields.cabinetMaterial || r.line.fields.mountMaterial) ? "柜体材质" : labels[k]}</dt>
                    <dd>{k === "kind" ? kindNames[r.line.fields.kind] : r.line.fields[k]}</dd>
                  </div>
                ))}
            </dl>
            {r.line.fields.materialBom?<section className="bound-bom-summary">
              <span><strong>物料 BOM · V{r.line.fields.materialBom.revision}</strong>
              {r.line.fields.materialBom.rows.filter(row=>!row.depth).length} 项 · {r.line.fields.materialBom.units} 台</span>
              <BomSnapshot hideModels sheet={r.line.fields.materialBom} label="查看物料清单"/>
            </section>:<>
            {[...(r.standardParts ?? []), ...r.line.fields.extras].length > 0 && (
              <>
                <h3>柜型基准与其他选配</h3>
                <ul>
                  {[...(r.standardParts ?? []), ...r.line.fields.extras].map((p, i) => (
                    <li key={i}>
                      {p.name} · 每件 {p.perUnit}，合计 {p.perUnit * Number(r.line.fields.quantity)}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {modelKinds.map(kind => {
              const items = r.line.fields.catalogParts?.[kind] ?? [];
              return items.length > 0 && <section className="cost-catalog-parts" key={kind}>
                <h3>{partLabels[kind]}</h3>
                <QuotePartsList items={items} base={r.line.fields.unit || r.line.unit} />
              </section>;
            })}
            </>}
            <h3>随单原图</h3>
            {r.line.files.length ? (
              <ul>
                {r.line.files.map((f) => (
                  <li className="cost-original" key={f.id}>
                    {/\.pdf$/i.test(f.name) && <Dialog>
                      <DialogTrigger asChild>
                        <Button type="button" variant="secondary" size="sm" aria-label={"预览 " + f.name}>预览</Button>
                      </DialogTrigger>
                      <DialogContent className="arc-workbench-theme cost-drawing-dialog" title="预览图纸"
                        description={f.name} closeLabel="关闭预览">
                        <PdfDrawingPreview file={f} />
                      </DialogContent>
                    </Dialog>}
                    <a href={selectionFileUrl(f.id)} download={f.name}>
                      {f.name}
                    </a>
                    <span>{f.revisionLabel ?? r.line.revisionLabel}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>此项未附原图</p>
            )}
            <small>回执 {r.receipt}</small>
          </details>
        ))}
      </section>
    </main>
  );
}
export function mountCostingInbox(host: HTMLElement, showPriceLink = true) {
  createRoot(host).render(<Inbox showPriceLink={showPriceLink} />);
}

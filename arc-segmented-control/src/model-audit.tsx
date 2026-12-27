import { useEffect, useState } from "react";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import { materialRequest } from "./price-library-api";

export type ModelMatch = { id: string; code: string; name: string; modelCode: string; version: number };
type Audit = { checked: number; items: Record<string, ModelMatch[]>; unavailable: ModelMatch[] };

export function modelName(item: ModelMatch) {
  return [item.name, item.code, item.modelCode !== item.code && item.modelCode, "V" + item.version].filter(Boolean).join(" · ");
}

// Each edge is symmetric. Show it once, but don't infer that A and C
// match when only A–B (same file) and B–C (same geometry) are known.
function pairs(items: Audit["items"]) {
  const labels = new Map(Object.values(items).flat().map(m => [m.id, m]));
  return Object.entries(items).flatMap(([id, matches]) => {
    const left = labels.get(id);
    return left ? matches.filter(m => id < m.id).map(right => ({left, right})) : [];
  });
}

export function ModelAudit({ close }: { close: () => void }) {
  const [result, receive] = useState<Audit>();
  const [error, warn] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    receive(undefined);
    warn("");
    materialRequest<Audit>("model-conflicts", undefined, request.signal).then(
      data => { if (!request.signal.aborted) receive(data); },
      e => { if (!request.signal.aborted) warn(e instanceof Error ? e.message : "检查未完成，请重试。"); },
    );
    return () => request.abort();
  }, [attempt]);
  const matches = result && pairs(result.items);
  return <Dialog open onOpenChange={v => { if (!v) close(); }}>
    <DialogContent className="arc-workbench-theme price-modal pc-audit" title="模型查重" closeLabel="关闭模型查重"
      description="检查全库不同型号是否使用相同文件或网格。仅列出待核项，保留现有档案和价格。"
      onCloseAutoFocus={e => {
        const trigger = document.querySelector<HTMLElement>('.pc-actions [aria-label="更多操作"]');
        if (trigger) { e.preventDefault(); trigger.focus({preventScroll:true}); }
      }}>
      {error ? <p role="alert">{error}</p> : !result || !matches ? <p role="status">正在比对有效模型…</p> : <>
        <strong role="status">已检查 {result.checked} 项 · {matches.length ? matches.length + " 对型号待核" : "未发现重复模型"}</strong>
        <div className="pc-audit-list">
          {matches.map(({left, right}) => <div key={left.id + "/" + right.id}>
            <span>{modelName(left)}</span><span>{modelName(right)}</span>
          </div>)}
          {!!result.unavailable.length && <details>
            <summary>{result.unavailable.length} 项资源不可用，未参与检查</summary>
            {result.unavailable.map(m => <span key={m.id}>{modelName(m)}</span>)}
          </details>}
        </div>
      </>}
      <div className="pc-audit-actions">
        {(result || error) && <Button size="sm" variant="secondary" onClick={() => retry(v => v + 1)}>重新检查</Button>}
        <Button size="sm" onClick={close}>{result ? "完成" : "关闭"}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}

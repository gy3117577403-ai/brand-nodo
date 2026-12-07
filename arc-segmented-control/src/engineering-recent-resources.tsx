import { Box, ChevronRight, Layers } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import Button from "./arc/button/button";
import { Card } from "./arc/card/card";
import { PriceDetailDialog, PriceFacts, PriceModelDetail } from "./price-detail";
import { loadPrices, PriceRequestError, recordPriceView, type PriceRecord, type RecentPriceView } from "./price-library-api";
import { formatQuoteTime } from "./quote-flow-api";

type PreviewState = { status: "loading" } | { status: "ready"; record: PriceRecord } |
  { status: "error"; message: string; retryable?: boolean };

export function EngineeringRecentResources({ items }: { items: RecentPriceView[] }) {
  const [selected, setSelected] = useState<RecentPriceView>();
  const [opened, setOpened] = useState(false);
  const [preview, setPreview] = useState<PreviewState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState("");
  const opener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!opened || !selected) return;
    const request = new AbortController();
    loadPrices(selected.kind, undefined, request.signal).then(({ items: records }) => {
      if (request.signal.aborted) return;
      const record = records.find(row => row.id === selected.id);
      if (!record || record.version !== selected.version) {
        setPreview({ status: "error", message: record ? "此资料的版次已不可用。" : "此资料已不可用。" });
        return;
      }
      setPreview({ status: "ready", record });
      void recordPriceView(record.id, record.version).catch((error) => {
        if (request.signal.aborted) return;
        if (error instanceof PriceRequestError && (error.status === 404 || error.status === 409)) {
          setPreview({ status: "error", message: "此资料的版次已不可用。" });
        } else {
          setNotice("最近使用记录暂未保存。");
        }
      });
    }, (error) => {
      if (request.signal.aborted) return;
      const message = error instanceof PriceRequestError ? error.message : "暂时无法读取模型资料。";
      setPreview({ status: "error", message, retryable: true });
    });
    return () => request.abort();
  }, [selected, opened, attempt]);

  function open(item: RecentPriceView, button: HTMLButtonElement) {
    opener.current = button;
    setSelected(item);
    setPreview({ status: "loading" });
    setNotice("");
    setOpened(true);
  }

  return <>
    {items.length > 0 && <Card title="最近使用" role="region" aria-label="最近使用" className="engineering-card eng-recent-use">
      <ul className="eng-recent-list" role="list">
        {items.map(item => {
          const attachment = item.kind === "accessory";
          const type = attachment ? "附件" : "辅料";
          const version = item.version === null ? "" : " · V" + String(item.version).padStart(2, "0");
          return <li key={item.id}>
            <button type="button" className="eng-recent-use-row" aria-haspopup="dialog"
              title={"上次打开 " + formatQuoteTime(item.openedAt)}
              onClick={event => open(item, event.currentTarget)}>
              <span className="eng-recent-use-icon">
                {attachment ? <Box size={15} aria-hidden="true" /> : <Layers size={15} aria-hidden="true" />}
              </span>
              <span className="eng-recent-use-label"><strong>{item.name}</strong><small>{type}{version}</small></span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </li>;
        })}
      </ul>
    </Card>}
    <PriceDetailDialog open={opened} onOpenChange={setOpened} model className="eng-theme price-modal-preview"
      title={selected?.name ?? "模型预览"} description={preview.status === "ready" ? preview.record.code : undefined}
      onCloseAutoFocus={event => {
        event.preventDefault();
        const button = opener.current;
        const target = button?.isConnected ? button : document.getElementById("engineering-tasks-title");
        target?.focus({ preventScroll: true });
      }}>
      {preview.status === "ready"
        ? <PriceModelDetail item={preview.record}><PriceFacts item={preview.record} compact /></PriceModelDetail>
        : <div className="price-preview-status" data-loading={preview.status === "loading" || undefined}>
          <p role="status">{preview.status === "loading" ? "正在读取模型资料…" : preview.message}</p>
          {preview.status === "error" && preview.retryable && <Button variant="secondary" size="sm" onClick={() => {
            setPreview({ status: "loading" });
            setAttempt(value => value + 1);
          }}>重试</Button>}
        </div>}
      {notice && <p className="price-preview-notice" role="status">{notice}</p>}
    </PriceDetailDialog>
  </>;
}

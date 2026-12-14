import { Box, ChevronRight, Layers, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import Button from "./arc/button/button";
import { Card } from "./arc/card/card";
import { Combobox } from "./arc/combobox/combobox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { getEngineeringModel, listEngineeringModels, type EngineeringModelEntry, type EngineeringModelPreview } from "./engineering-api";
import { EngineeringCardArt } from "./engineering-card-art";
import { partLabels } from "./part-labels";
import { ReviewStatus } from "./engineering-task-detail";
import { PriceDetailDialog, PriceFacts, PriceModelDetail } from "./price-detail";
import { PriceRequestError, recentPriceViewsEvent, recordPriceView } from "./price-library-api";
import { formatQuoteTime } from "./quote-flow-api";
import { explain } from "./selection-api";

const recentDays = 30;
const versionLabel = (version: number | null) => version === null ? "" : "V" + String(version).padStart(2, "0");
const numberLabel = (line: number) => "明细 " + String(line).padStart(2, "0");

type PreviewState = { status: "loading" } | { status: "ready"; model: EngineeringModelPreview } |
  { status: "error"; message: string };

function ModelActivity({ model, onOpenTask }: {
  model: EngineeringModelPreview;
  onOpenTask: (id: string) => void;
}) {
  return <>
    <PriceFacts item={model.record} compact />
    <Tabs defaultValue="documents" className="eng-model-tabs">
      <TabsList aria-label="资料关联与使用" scrollLabels={{ left: "向左查看资料页签", right: "向右查看资料页签" }}>
        <TabsTrigger value="documents">关联单据{model.documents.length > 0 && <small>{model.documents.length}</small>}</TabsTrigger>
        <TabsTrigger value="usage">最近使用</TabsTrigger>
      </TabsList>
      <TabsContent value="documents" className="eng-model-tab-panel">
        {model.documents.length ? <ul className="eng-model-records">
          {model.documents.map(doc => <li key={doc.taskId}>
            <button type="button" onClick={() => onOpenTask(doc.taskId)}>
              <span><strong>{doc.quoteCode}</strong>
                <small>{["报价单", numberLabel(doc.lineNumber), doc.drawingRevision].filter(Boolean).join(" · ")}</small>
              </span>
              <ReviewStatus task={doc} />
              <ChevronRight size={13} aria-hidden="true" />
            </button>
          </li>)}
        </ul> : <p className="eng-model-empty">暂无关联单据</p>}
      </TabsContent>
      <TabsContent value="usage" className="eng-model-tab-panel">
        <p className="eng-model-personal">
          此前我查看 <span>{model.openedAt ? <time dateTime={model.openedAt}>{formatQuoteTime(model.openedAt)}</time> : "暂无记录"}</span>
        </p>
        {model.uses.length ? <ul className="eng-model-records eng-model-usage">
          {model.uses.map(use => <li key={use.taskId}>
            <span><strong>{use.quoteCode} · {numberLabel(use.lineNumber)}</strong>
              <small>{use.action} · <time dateTime={use.at}>{formatQuoteTime(use.at).slice(5)}</time></small>
            </span>
            <strong>{use.perUnit} {use.unit}/台</strong>
          </li>)}
        </ul> : <p className="eng-model-empty">暂无选用记录</p>}
      </TabsContent>
    </Tabs>
  </>;
}

export function EngineeringModelResources({ onOpenTask }: {
  onOpenTask: (id: string, opener: HTMLElement) => Promise<boolean>;
}) {
  const [entries, setEntries] = useState<EngineeringModelEntry[]>();
  const [directoryError, setDirectoryError] = useState("");
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState("");
  const [linked, setLinked] = useState(false);
  const [viewed, setViewed] = useState(false);
  const [selected, setSelected] = useState<EngineeringModelEntry>();
  const [opened, setOpened] = useState(false);
  const [preview, setPreview] = useState<PreviewState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState("");
  const [taskError, setTaskError] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const nextTask = useRef("");

  useEffect(() => {
    let active: AbortController | undefined;
    function refresh() {
      active?.abort();
      const request = new AbortController();
      active = request;
      listEngineeringModels(request.signal).then(
        data => {
          if (request.signal.aborted) return;
          setEntries(data.items);
          setDirectoryError("");
        },
        error => { if (!request.signal.aborted) setDirectoryError(explain(error)); },
      );
    }
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener(recentPriceViewsEvent, refresh);
    return () => {
      active?.abort();
      window.removeEventListener("focus", refresh);
      window.removeEventListener(recentPriceViewsEvent, refresh);
    };
  }, [reload]);

  useEffect(() => {
    if (!opened || !selected) return;
    const request = new AbortController();
    getEngineeringModel(selected, request.signal).then(model => {
      if (request.signal.aborted) return;
      setPreview({ status: "ready", model });
      void recordPriceView(model.record.id, model.record.version).catch(error => {
        if (request.signal.aborted) return;
        if (error instanceof PriceRequestError && (error.status === 404 || error.status === 409)) {
          setPreview({ status: "error", message: "此资料的版次已不可用。" });
        } else {
          setNotice("查看时间暂未保存。");
        }
      });
    }, error => {
      if (!request.signal.aborted) setPreview({ status: "error", message: explain(error) });
    });
    return () => request.abort();
  }, [selected, opened, attempt]);

  const results = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const since = Date.now() - recentDays * 86_400_000;
    return (entries ?? []).flatMap(item => {
      if (linked && !item.relatedQuotes.length) return [];
      if (viewed && (!item.openedAt || new Date(item.openedAt).getTime() < since)) return [];
      const kind = partLabels[item.kind];
      const version = versionLabel(item.version);
      const label = [item.name, version, item.code].filter(Boolean).join(" · ");
      const keywords = [kind, item.specification, ...item.relatedQuotes];
      if (needle && ![label, ...keywords].some(text => text.toLocaleLowerCase().includes(needle))) return [];
      return [{ item, kind, version, option: { value: item.id, label, keywords } }];
    });
  }, [entries, linked, viewed, query]);

  function open(item: EngineeringModelEntry, source: HTMLElement) {
    opener.current = source;
    nextTask.current = "";
    setSelected(item);
    setPreview({ status: "loading" });
    setNotice("");
    setTaskError("");
    setOpened(true);
  }

  function restoreFocus(event: Event) {
    event.preventDefault();
    const target = opener.current?.isConnected ? opener.current : search.current;
    const taskId = nextTask.current;
    nextTask.current = "";
    if (!target) return;
    if (!taskId) {
      target.focus({ preventScroll: true });
      return;
    }
    void onOpenTask(taskId, target).then(found => {
      if (found) return;
      setTaskError("此关联明细暂不可打开，请刷新后重试。");
      target.focus({ preventScroll: true });
    });
  }

  return <>
    <Card title="模型资料" role="region" aria-label="模型资料" className="engineering-card eng-model-card">
      <Box className="eng-model-heading-icon" size={16} aria-hidden="true" />
      <EngineeringCardArt kind="models" />
      <div className="eng-model-controls">
        <div className="eng-model-search">
          <Combobox ref={search} id="engineering-model-search" label="搜索型号、名称或单号"
            placeholder={query || "搜型号、名称或单号"} value="" autoComplete="off" disabled={!entries?.length}
            options={results.slice(0, 60).map(result => result.option)}
            emptyMessage="未找到符合条件的资料"
            onInput={event => setQuery(event.currentTarget.value)}
            onValueChange={value => {
              const result = results.find(entry => entry.item.id === value);
              if (result && search.current) open(result.item, search.current);
            }} />
          {query && <Button variant="ghost" size="sm" aria-label="清除搜索" onClick={() => {
            setQuery("");
            search.current?.focus({ preventScroll: true });
          }}><X size={14} aria-hidden="true" /></Button>}
        </div>
        <div className="eng-model-filters" role="group" aria-label="模型资料筛选">
          <Button variant="ghost" size="sm" aria-pressed={linked} onClick={() => setLinked(value => !value)}>有单据关联</Button>
          <Button variant="ghost" size="sm" aria-pressed={viewed} title="本人近 30 天查看的档案"
            onClick={() => setViewed(value => !value)}>近期我查看过</Button>
        </div>
      </div>
      {results.length > 0 && <ul className="eng-recent-list" role="list">
        {results.slice(0, 3).map(({ item, kind, version }) => <li key={item.id}>
          <button type="button" className="eng-model-row" aria-haspopup="dialog"
            title={item.openedAt ? "上次打开 " + formatQuoteTime(item.openedAt) : undefined}
            onClick={event => open(item, event.currentTarget)}>
            <span className="eng-model-row-icon">
              {item.kind === "accessory" ? <Box size={15} aria-hidden="true" /> : <Layers size={15} aria-hidden="true" />}
            </span>
            <span className="eng-model-row-label">
              <span className="eng-model-row-title">
                <strong>{item.name}</strong>
                {version && <span className="eng-model-version">{version}</span>}
              </span>
              <small>{[item.code, kind].filter(Boolean).join(" · ")}</small>
            </span>
            {item.relatedQuotes.length > 0 && <span className="eng-model-row-quote">{item.relatedQuotes[0]}</span>}
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        </li>)}
      </ul>}
      {directoryError ? <p className="eng-model-empty" role="status">{directoryError}{" "}
        <Button variant="ghost" size="sm" onClick={() => setReload(value => value + 1)}>重试</Button></p>
        : results.length === 0 && <p className="eng-model-empty" role="status">{!entries ? "正在读取模型资料…" :
          entries.length ? "未找到符合条件的资料" : "暂无自制件或采购件档案"}</p>}
      {taskError && <p className="eng-model-empty" role="status">{taskError}</p>}
    </Card>
    <PriceDetailDialog open={opened} onOpenChange={setOpened} model className="eng-theme price-modal-preview"
      closeLabel="关闭模型预览"
      title={selected ? [selected.name, versionLabel(selected.version)].filter(Boolean).join(" · ") : "模型预览"}
      description={selected?.code} onCloseAutoFocus={restoreFocus}>
      {preview.status === "ready" ? <PriceModelDetail item={preview.model.record}>
        <ModelActivity key={preview.model.record.id} model={preview.model} onOpenTask={id => {
          nextTask.current = id;
          setOpened(false);
        }} />
      </PriceModelDetail> : <div className="price-preview-status" data-loading={preview.status === "loading" || undefined}>
        <p role="status">{preview.status === "loading" ? "正在读取模型资料…" : preview.message}</p>
        {preview.status === "error" && <Button variant="secondary" size="sm" onClick={() => {
          setPreview({ status: "loading" });
          setAttempt(value => value + 1);
        }}>重试</Button>}
      </div>}
      {notice && <p className="price-preview-notice" role="status">{notice}</p>}
    </PriceDetailDialog>
  </>;
}

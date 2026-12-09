import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Check,
  ChevronRight,
  ClipboardList,
  FileCheck2,
  Layers3,
  MapPin,
  Paperclip,
  Send,
  ChevronLeft,
  ClipboardCheck,
} from "lucide-react";
import Button from "./arc/button/button";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Checkbox } from "./arc/checkbox/checkbox";
import { Textarea } from "./arc/textarea/textarea";
import { FileDropzone } from "./arc/file-dropzone/file-dropzone";
import { ResizablePanel, ResizablePanels } from "./arc/resizable-panels/resizable-panels";
import { DrawingViewer } from "./selection-drawing";
import { SpecForm, labels, findIssue } from "./selection-specs";
import { QuoteMaterials } from "./quote-materials";
import { hingeName, resubmitEngineering, salesReviewLabel, sendEngineeringReview } from "./engineering-api";
import { QuoteConfigurationReview } from "./quote-configuration-review";
import {
  costingUrl,
  explain,
  getSelection,
  openSelection,
  saveSelection,
  sendToCosting,
  statusNames,
  supplement,
  type SpecKey,
  type Specs,
  type Point,
  type SelectionDoc,
  type SelectionLine,
} from "./selection-api";
import type { SalesDraft } from "./quote-intake-store";
import "./selection.css";

type Editor = { fields: Specs; reason: string; revision: number };
type Props = {
  quote: SalesDraft;
  initialLine: string;
  onChanged: (doc: SelectionDoc, notifyOtherTabs?: boolean) => void;
  onLine: (key: string) => void;
};
type DialogMode = "send" | "missing" | "files" | "engineering" | "eng-supplement" | null;
function reviewCache(id: string): Record<string, Editor> {
  try {
    return JSON.parse(sessionStorage.getItem("nodo.selection.edit." + id) || "{}") || {};
  } catch {
    return {};
  }
}
function Screen({ quote, initialLine, onChanged, onLine }: Props) {
  const id = quote.intake.requestId;
  const [doc, setDoc] = useState<SelectionDoc | null>(null),
    [key, setKey] = useState(initialLine);
  const [edits, setEdits] = useState<Record<string, Editor>>(() => reviewCache(id));
  const [loadError, setLoadError] = useState(""),
    [attempt, retry] = useState(0),
    [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(""),
    [error, setError] = useState(""),
    [problem, setProblem] = useState<SpecKey | null>(null);
  const [modal, setModal] = useState<DialogMode>(null),
    [chosen, setChosen] = useState<string[]>([]);
  const [reason, setReason] = useState(""),
    [files, setFiles] = useState<File[]>([]),
    [version, setVersion] = useState("");
  const [primaryDrawing, setPrimaryDrawing] = useState(""), [reviewDue, setReviewDue] = useState("");
  const [markKey, setMark] = useState<SpecKey | null>(null),
    [locate, setLocate] = useState<{ point: Point; label: string; seq: number } | null>(null);
  const [compact, setCompact] = useState(() => matchMedia("(max-width: 820px)").matches),
    [side, setSide] = useState<"spec" | "drawing">("spec");
  const trigger = useRef<HTMLElement | null>(null),
    section = useRef<HTMLDivElement>(null),
    alive = useRef(true);
  const focusHeader = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    let current = true;
    setLoadError("");
    openSelection(quote)
      .then((value) => {
        if (current) {
          setDoc(value);
          onChanged(value);
        }
      })
      .catch((err) => {
        if (current) setLoadError(explain(err));
      });
    return () => {
      current = false;
    };
  }, [id, attempt]);
  useEffect(() => {
    const mq = matchMedia("(max-width: 820px)");
    const update = () => setCompact(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    try {
      const k = "nodo.selection.edit." + id;
      if (Object.keys(edits).length) sessionStorage.setItem(k, JSON.stringify(edits));
      else sessionStorage.removeItem(k);
    } catch {
      /* Optional recovery in this tab. */
    }
  }, [id, edits]);

  useEffect(() => {
    if (doc) focusHeader.current?.focus({ preventScroll: true });
  }, [Boolean(doc)]);
  useEffect(() => {
    if (!doc || modal || busy) return;
    let current = true;
    const refresh = () => {
      void getSelection(id).then(value => {
        if (current && JSON.stringify(doc) !== JSON.stringify(value)) {
          setDoc(value);
          onChanged(value);
        }
      }).catch(() => { /* Keep the open record usable while reconnecting. */ });
    };
    window.addEventListener("focus", refresh);
    const timer = doc.lines.some(line => line.engineering?.change?.state === "applying")
      ? window.setInterval(refresh, 1400) : undefined;
    return () => { current = false; window.removeEventListener("focus", refresh); window.clearInterval(timer); };
  }, [id, doc, modal, busy, onChanged]);
  if (!doc)
    return (
      <section className="sel-page arc-workbench-theme sel-load">
        <h1>报价选型</h1>
        <p role={loadError ? "alert" : "status"}>{loadError || "正在读取报价与原图…"}</p>
        {loadError && <Button onClick={() => retry((a) => a + 1)}>重新连接</Button>}
      </section>
    );
  const selectedLine = doc.lines.find((item) => item.key === key);
  if (!selectedLine) return (
    <section className="sel-page arc-workbench-theme sel-load">
      <h1>{doc.code}</h1>
      <p role="alert">这张报价中找不到指定明细。</p>
    </section>
  );
  const line = selectedLine;
  const review = line.engineering;
  const locked = line.status === "submitted";
  const reviewActive = Boolean(review && ["pending", "working", "supplement"].includes(review.state));
  const readOnly = locked || reviewActive;
  const buffer = readOnly ? undefined : edits[line.key];
  const f = buffer?.fields || line.fields;
  const eligible = doc.lines.filter((l) => l.status === "confirmed" && !edits[l.key] &&
    (!l.engineering || (l.engineering.state === "done" && l.engineering.inputRevision === l.revision)));
  const originals = line.files.filter(file => !file.engineeringSupplement && line.revisionLabel &&
    file.revisionLabel?.toUpperCase() === line.revisionLabel.toUpperCase());
  const readyForReview = line.status === "confirmed" && (!review || review.state === "superseded");
  const canResubmit = review?.state === "supplement" && review.returnKind !== "revision";
  const returnPoint = review?.state === "supplement" ? review.returnPoint : null;
  const markedFile = line.files.find(file => file.id === returnPoint?.file);
  const currentDrawing = review && review.state !== "superseded" ? review.originalFileId : undefined;
  function edit(fields: Specs) {
    setEdits((v) => ({
      ...v,
      [line.key]: {
        fields,
        reason: v[line.key]?.reason ?? line.reason,
        revision: v[line.key]?.revision ?? line.revision,
      },
    }));
    setProblem(null);
    setError("");
    setNotice("");
  }
  function forget(k: string) {
    setEdits((prev) => {
      const next = { ...prev };
      delete next[k];
      return next;
    });
  }
  function choose(k: string) {
    if (busy) return;
    setKey(k);
    onLine(k);
    setMark(null);
    setLocate(null);
    setError("");
    setNotice("");
    setProblem(null);
    section.current?.scrollTo(0, 0);
  }
  async function change(action: () => Promise<SelectionDoc>, done: (result: SelectionDoc) => void) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const value = await action();
      if (!alive.current) return;
      setDoc(value);
      done(value);
      onChanged(value, true);
    } catch (err) {
      if (alive.current) setError(explain(err));
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  function store(status: "draft" | "confirmed" | "missing") {
    if (status === "confirmed") {
      const issue = findIssue(f);
      if (issue) {
        setError(issue[1]);
        setProblem(issue[0]);
        const control = section.current?.querySelector<HTMLElement>(
          '[data-spec="' + issue[0] + '"] input, [data-spec="' + issue[0] + '"] textarea',
        );
        control?.focus();
        return;
      }
    }
    if (status === "missing" && !reason.trim()) {
      setError("请填写需要补充的资料。");
      return;
    }
    const keepMissing = status === "draft" && line.status === "missing";
    void change(
      () =>
        saveSelection(
          id,
          line,
          f,
          keepMissing ? "missing" : status,
          keepMissing ? line.reason : reason,
          buffer?.revision,
        ),
      () => {
        forget(line.key);
        setModal(null);
        setMark(null);
        setNotice(
          status === "draft"
            ? "已保存草稿"
            : status === "confirmed"
              ? review ? "明细已确认，请按当前资料重新送技术核对。" : "明细已确认，可提交核算。"
              : "已保留在我的待办，等待补件。",
        );
      },
    );
  }
  function mark(k: SpecKey) {
    setMark(k);
    setLocate(null);
    if (compact) setSide("drawing");
  }
  function highlight(k: SpecKey) {
    const p = f.evidence[k];
    if (p) {
      setMark(null);
      setLocate({ point: p, label: labels[k], seq: performance.now() });
      if (compact) setSide("drawing");
    }
  }
  function resetDialog(mode: DialogMode) {
    trigger.current = document.activeElement as HTMLElement;
    setError("");
    setModal(mode);
    if (mode === "send") setChosen(eligible.map((l) => l.key));
    if (mode === "missing") setReason(buffer?.reason || line.reason);
    if (mode === "files") {
      setFiles([]);
      setVersion(review ? "" : line.revisionLabel);
    }
    if (mode === "engineering") {
      setReason(""); setReviewDue(""); setPrimaryDrawing(originals.at(-1)?.id || "");
    }
    if (mode === "eng-supplement") {
      setReason(""); setFiles([]);
    }
  }
  const viewer = (
    <DrawingViewer
      key={line.key}
      line={line}
      preferredFile={currentDrawing}
      locate={locate}
      marking={markKey ? labels[markKey] : ""}
      onCancel={() => setMark(null)}
      onMark={(p) => {
        if (!markKey) return;
        edit({ ...f, evidence: { ...f.evidence, [markKey]: p } });
        setLocate({ point: p, label: labels[markKey], seq: performance.now() });
        setMark(null);
        if (compact) setSide("spec");
      }}
    />
  );
  const summary = doc.lines.filter((l) => l.status === "submitted").length;
  const retained = doc.lines.filter((item) => item.status !== "submitted" && !chosen.includes(item.key));
  const retainedGroups = new Map<string, number>();
  for (const item of retained) {
    const name = item.engineering ? salesReviewLabel(item.engineering)
      : edits[item.key] && item.status === "confirmed" ? "待重新确认" : statusNames[item.status];
    retainedGroups.set(name, (retainedGroups.get(name) ?? 0) + 1);
  }
  const right = (
    <section className="sel-form-pane" aria-label="逐项选型">
      <div className="sel-pane-heading">
        <span className="sel-icon">
          <Layers3 size={17} />
        </span>
        <h2>选型明细</h2>
        <span className="sel-muted">{doc.lines.length} 项</span>
      </div>
      <div className="sel-linepick">
        <Select
          label="当前明细"
          id="sel-current"
          disabled={busy}
          value={line.key}
          onValueChange={choose}
          options={doc.lines.map((l) => ({
            value: l.key,
            label: String(l.number).padStart(2, "0") + "　" + l.name + " · " + statusNames[l.status],
          }))}
        />
        <div className="sel-line-arrows">
          <button
            aria-label="上一项明细"
            disabled={busy || doc.lines[0] === line}
            onClick={() => choose(doc.lines[doc.lines.indexOf(line) - 1].key)}
          >
            <ChevronLeft size={15} />
          </button>
          <button
            aria-label="下一项明细"
            disabled={busy || doc.lines.at(-1) === line}
            onClick={() => choose(doc.lines[doc.lines.indexOf(line) + 1].key)}
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
      <div className="sel-form-scroll" ref={section}>
        <div className="sel-form-title">
          <h3>{line.name}</h3>
          <span className="sel-badge" data-tone={review?.state === "supplement" ? "missing" : line.status}>
            {review && !locked ? salesReviewLabel(review) : statusNames[line.status]}
          </span>
        </div>
        {(review || readyForReview) && <section className="sel-engineering" aria-label="技术核对">
          <div className="sel-engineering-heading">
            <h4><ClipboardCheck size={15} aria-hidden="true" />技术核对</h4>
            {review && <small>{review.drawingRevision}{review.assignee && " · " + review.assignee}</small>}
            {readyForReview && <Button variant="secondary" size="sm" disabled={busy || Boolean(buffer) || !originals.length}
              onClick={() => resetDialog("engineering")}>交技术核对</Button>}
          </div>
          {readyForReview && !originals.length && <p>上传带图版的主原图后即可交接。</p>}
          {readyForReview && buffer && <p>请先确认本次选型修改。</p>}
          {review?.returnNote && <p className="sel-eng-return"><strong>退回原因</strong>{review.returnNote}</p>}
          {returnPoint && markedFile && <Button variant="secondary" size="sm" className="sel-eng-point"
            onClick={() => {
              setMark(null);
              setLocate({ point: returnPoint, label: "补件问题", seq: performance.now() });
              if (compact) setSide("drawing");
            }}>
            定位图纸标注 <small>第 {returnPoint.page} 页</small>
          </Button>}
          {review?.conclusion && <p><strong>核对结论</strong>{review.conclusion}</p>}
          {review && <QuoteConfigurationReview key={review.id} review={review}
            onDecided={next => { setDoc(next); onChanged(next); }} />}
          {review?.state === "superseded" && <p>当前资料已更新，请确认选型后重新交技术核对。</p>}
          {review?.state === "supplement" && review.returnKind === "revision" && <p>上传新版主原图后，重新确认并发起核对。</p>}
          {canResubmit && <div className="sel-engineering-actions">
            <Button variant="primary" size="sm" disabled={busy} onClick={() => resetDialog("eng-supplement")}>补资料并重提</Button>
          </div>}
          {Boolean(line.engineeringHistory?.length) && <details>
            <summary>历史技术核对</summary>
            <ul>{line.engineeringHistory?.map(previous => <li key={previous.id}>
              {previous.drawingRevision} · 已换版{previous.assignee && " · " + previous.assignee}
              {previous.conclusion && <p>{previous.conclusion}</p>}
            </li>)}</ul>
          </details>}
        </section>}
        {line.status === "missing" && <p className="sel-reason">待补资料 · {line.reason}</p>}
        {(Number(f.quantity) !== Number(line.quantity) || f.unit !== line.unit || (f.kind === "cabinet" && f.unit !== "台")) && (
          <p className="sel-quantity-source">原需求 {line.quantity} {line.unit}{f.kind === "cabinet" && f.unit !== "台" ? "，请核对换算后的台数。" : ""}</p>
        )}
        {readOnly ? (
          <div className="sel-read">
            {locked && <p>
              <FileCheck2 size={16} />
              核算岗已收件{" "}
              <a href={costingUrl(line.receipt)} target="_blank" rel="noreferrer">
                查看回执 ↗
              </a>
            </p>}
            <dl>
              {Object.entries(labels)
                .filter(([k]) => Boolean(f[k as SpecKey]))
                .map(([k, label]) => (
                  <div key={k}>
                    <dt>{label}</dt>
                    <dd>
                      {k === "kind"
                        ? { cabinet: "成套柜体", sheet: "钣金件", other: "其他产品" }[f[k]]
                        : k === "doorHinge" ? hingeName(f[k]) : f[k as SpecKey]}{" "}
                      {f.evidence[k as SpecKey] && (
                        <button aria-label={"查看" + label + "依据"} onClick={() => highlight(k as SpecKey)}>
                          <MapPin size={13} />
                        </button>
                      )}
                    </dd>
                  </div>
                ))}
            </dl>
          </div>
        ) : (
          <fieldset disabled={busy}>
            <SpecForm
              fields={f}
              onChange={edit}
              readOnly={false}
              mark={mark}
              preview={highlight}
              canMark={line.files.some((v) => /\.(pdf|png|jpe?g|webp|gif|bmp|avif)$/i.test(v.name))}
              problem={problem}
            />
          </fieldset>
        )}
        <QuoteMaterials key={line.key} parts={f.catalogParts} context={{ quote: id, line: line.key }}
          base={f.unit || line.unit || "台"} disabled={busy}
          onChange={readOnly ? undefined : (catalogParts) => edit({ ...f, catalogParts })} />
      </div>
      <div className="sel-line-actions">
        {!locked && (
          <>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => resetDialog("files")}
            >
              <Paperclip size={14} />
              {review ? "上传新版原图" : "补充原图"}
            </Button>
            {!reviewActive && <><Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => resetDialog("missing")}
            >
              标记待补件
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy || (line.status === "confirmed" && !buffer)}
              onClick={() => store("confirmed")}
            >
              <Check size={15} />
              确认此项
            </Button></>}
          </>
        )}
      </div>
    </section>
  );
  return (
    <section className="sel-page arc-workbench-theme" aria-label="报价选型">
      <header className="sel-heading">
        <div className="sel-heading-text">
          <div className="sel-title">
            <h1 ref={focusHeader} tabIndex={-1}>
              {doc.code}
            </h1>
            <span className="sel-dot" /> <strong>{doc.subject}</strong>
          </div>
          <div className="sel-subtitle">
            {doc.customer}
            {doc.due && (
              <>
                <i />
                期望交期 {doc.due}
              </>
            )}
          </div>
        </div>
        <div className="sel-flow" aria-label="当前流程">
          <span>需求录入</span>
          <ChevronRight />
          <strong>{summary === doc.lines.length ? "选型已完成" : reviewActive ? "技术核对" : "待选型"}</strong>
          <ChevronRight />
          <span>核算</span>
        </div>
      </header>
      {compact && (
        <div className="sel-mobile-nav">
          <button aria-pressed={side === "drawing"} onClick={() => setSide("drawing")}>
            核对原图
          </button>
          <button aria-pressed={side === "spec"} onClick={() => setSide("spec")}>
            逐项选型
          </button>
        </div>
      )}
      <div className="sel-workspace">
        {compact ? (
          <>{side === "drawing" ? viewer : right}</>
        ) : (
          <ResizablePanels label="调整原图与选型栏宽度">
            <ResizablePanel id="original" label="核对原图" defaultSize={57} minSize={330}>
              {viewer}
            </ResizablePanel>
            <ResizablePanel id="specification" label="逐项选型" defaultSize={43} minSize={350}>
              {right}
            </ResizablePanel>
          </ResizablePanels>
        )}
      </div>
      <footer className="sel-footer">
        <div className="sel-delivery">
          <ClipboardList size={17} />
          <span>
            已交核算{" "}
            <strong>
              {summary} / {doc.lines.length}
            </strong>
          </span>
          <small>{doc.lines.filter((l) => l.status === "missing").length} 项待补件</small>
        </div>
        <div className="sel-feedback" role={error ? "alert" : "status"}>
          {!modal && (error || notice || (buffer ? "有未保存更改" : ""))}
          {error && !modal && (
            <button
              onClick={() => {
                if (buffer && !window.confirm("重新载入会放弃此项在本页的修改，继续吗？")) return;
                void change(
                  () => getSelection(id),
                  () => {
                    forget(line.key);
                    setNotice("已载入最新选型。");
                  },
                );
              }}
            >
              重新载入
            </button>
          )}
        </div>
        <div className="sel-submit">
          {!readOnly && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy || !buffer}
              onClick={() => store("draft")}
            >
              保存草稿
            </Button>
          )}
          <Button
            type="button"
            variant="primary"
            size="md"
            disabled={busy || eligible.length === 0}
            onClick={() => resetDialog("send")}
          >
            <Send size={15} />
            提交核算{eligible.length ? "（" + eligible.length + "）" : ""}
          </Button>
        </div>
      </footer>
      <Dialog
        open={Boolean(modal)}
        onOpenChange={(open) => {
          if (!open && !busy) setModal(null);
        }}
      >
        <DialogContent
          id="selection-dialog"
          className="arc-workbench-theme sel-dialog"
          title={modal === "send" ? "提交核算" : modal === "missing" ? "标记待补件"
            : modal === "engineering" ? "交技术核对" : modal === "eng-supplement" ? "补资料并重提"
            : review ? "上传新版原图" : "补充原图"}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (trigger.current?.isConnected && !trigger.current.matches(":disabled"))
              trigger.current.focus();
            else focusHeader.current?.focus();
          }}
          onOpenAutoFocus={(event) => {
            const d = document.getElementById("selection-dialog");
            d?.querySelector('button[aria-label="Close dialog"]')?.setAttribute("aria-label", "关闭弹窗");
            const first = d?.querySelector<HTMLElement>("textarea,input:not([type=hidden]),[role=checkbox]");
            if (first) {
              event.preventDefault();
              first.focus();
            }
          }}
        >
          {modal === "send" && (
            <>
              <p>{doc.code} · 选择本次交给核算岗的明细</p>
              <div className="sel-checklist">
                {eligible.map((l) => (
                  <div className="sel-check-row" key={l.key}>
                    <Checkbox
                      label={l.name}
                      disabled={busy}
                      checked={chosen.includes(l.key)}
                      onCheckedChange={(value) =>
                        setChosen((old) =>
                          value === true ? [...old, l.key] : old.filter((k) => k !== l.key),
                        )
                      }
                    />
                    <span>
                      {l.fields.quantity} {l.fields.unit}
                    </span>
                  </div>
                ))}
              </div>
              {retained.length > 0 && (
                <p className="sel-retained" role="status">留在销售待办 <strong>{Array.from(retainedGroups, ([name, count]) => count+" 项"+name).join(" · ")}</strong></p>
              )}
            </>
          )}
          {modal === "missing" && (
            <Textarea
              label="待补资料"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="写明缺少的图版、尺寸或客户确认事项"
            />
          )}
          {modal === "engineering" && <>
            <p>{doc.code} · {line.name}</p>
            <Select label="本次主原图" value={primaryDrawing} onValueChange={setPrimaryDrawing}
              options={originals.map(file => ({ value: file.id, label: file.name + " · " + file.revisionLabel }))} />
            <Textarea label="核对要求" value={reason} rows={3} maxLength={1600} onChange={event => setReason(event.target.value)} />
            <Input label="核对期限（选填）" type="date" value={reviewDue} onChange={event => setReviewDue(event.target.value)} />
          </>}
          {modal === "eng-supplement" && review && <>
            <p>{doc.code} · {line.name} · {review.drawingRevision}</p>
            <p className="sel-eng-return">退回原因 · {review.returnNote}</p>
            <Textarea label="补件说明" value={reason} rows={3} maxLength={1600} onChange={event => setReason(event.target.value)} />
            <FileDropzone label={review.returnKind === "original" ? "补交主原图" : "添加补充资料"}
              description={review.returnKind === "original" ? "请补交当时归档的同版原图" : "补充详图或说明随当前图版交接"}
              dropLabel="松开添加补充资料" note="每份最多 50 MB" accept=".pdf,.dwg,.dxf,.step,.stp,.png,.jpg,.jpeg,.webp"
              multiple={review.returnKind !== "original"} maxFiles={review.returnKind === "original" ? 1 : 20}
              maxSize={50 * 1024 * 1024} onFilesChange={setFiles} />
          </>}
          {modal === "files" && (
            <>
              {review && <p>上传新版会保留旧版交接记录，当前明细需要重新核对。</p>}
              <Input
                label="图版"
                value={version}
                placeholder="如：B2"
                onChange={(e) => setVersion(e.target.value)}
              />
              <FileDropzone
                label="选择或拖入补充原图"
                description="PDF、图片或 CAD 原件"
                dropLabel="松开添加原图"
                note="每份最多 50 MB"
                accept=".pdf,.dwg,.dxf,.step,.stp,.png,.jpg,.jpeg,.webp"
                multiple
                maxSize={50 * 1024 * 1024}
                maxFiles={20}
                onFilesChange={setFiles}
              />
            </>
          )}
          {modal && error && <p role="alert">{error}</p>}
          <div className="sel-dialog-actions">
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => setModal(null)}>
              取消
            </Button>
            <Button
              loading={busy}
              size="sm"
              disabled={busy || (modal === "send" && !chosen.length) || (modal === "files" && (!files.length || Boolean(review && !version.trim())))
                || (modal === "engineering" && (!primaryDrawing || !reason.trim()))
                || (modal === "eng-supplement" && (!reason.trim() || !files.length))}
              onClick={() => {
                if (modal === "missing") {
                  store("missing");
                  return;
                }
                if (modal === "engineering") {
                  void change(() => sendEngineeringReview(id, line, primaryDrawing, reason, reviewDue), () => {
                    setModal(null); setNotice("已交技术核对。");
                  });
                  return;
                }
                if (modal === "eng-supplement" && review) {
                  void change(() => resubmitEngineering(review, reason, files), () => {
                    setModal(null); setNotice("已重提补充资料，等待技术复核。");
                  });
                  return;
                }
                if (modal === "files") {
                  void change(
                    () => supplement(id, line, files, version),
                    (result) => {
                      const updated = result.lines.find((l) => l.key === line.key)!;
                      if (buffer)
                        setEdits((old) => ({
                          ...old,
                          [line.key]: {
                            ...buffer,
                            fields: {
                              ...buffer.fields,
                              evidence:
                                version && version !== line.revisionLabel ? {} : buffer.fields.evidence,
                            },
                            revision: updated.revision,
                          },
                        }));
                      setModal(null);
                      setNotice("已保存补充原图，请重新核对。");
                    },
                  );
                  return;
                }
                const selection = eligible.filter((l) => chosen.includes(l.key));
                void change(
                  () => sendToCosting(id, selection),
                  () => {
                    setModal(null);
                    setNotice("核算岗已收到 " + selection.length + " 项明细。");
                  },
                );
              }}
            >
              {modal === "send" ? "确认提交 " + chosen.length + " 项" :
                modal === "engineering" ? "确认交接" : modal === "eng-supplement" ? "提交补件" :
                  modal === "missing" ? "保存待补件" : "保存原图"}
              <ArrowRight size={14} />
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
export function mountQuoteSelection(host: HTMLElement, props: Props) {
  const root = createRoot(host);
  root.render(<Screen {...props} />);
  return () => root.unmount();
}

import { Crosshair, MapPin, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { ActionButton } from "./arc/action-button/action-button";
import { Button } from "./arc/button/button";
import { ExpandableCard } from "./arc/expandable-card/expandable-card";
import { ResizablePanel, ResizablePanels } from "./arc/resizable-panels/resizable-panels";
import { Select } from "./arc/select/select";
import { Textarea } from "./arc/textarea/textarea";
import { engineeringFileUrl, engineeringTaskReference, type EngineeringQueue, type EngineeringTask } from "./engineering-api";
import { engineeringTaskFiles } from "./engineering-task-detail";
import { canPreviewDrawing, DrawingViewer, type DrawingPage } from "./selection-drawing";
import { explain, type Original, type Point } from "./selection-api";
import "./engineering-review-studio.css";

type ReviewPosition = DrawingPage & { taskId: string };
type ReviewReturn = (task: EngineeringTask, note: string, point: Point) => Promise<void>;
type SheetSide = "original" | "comparison";
const narrowStudio = "(width < 960px)";

function savedPosition(key: string): ReviewPosition | null {
  try {
    const position = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof position?.taskId === "string" && typeof position.file === "string" &&
      Number.isInteger(position.page) && position.page > 0) return position;
  } catch { /* The viewing position is optional. */ }
  return null;
}

export function EngineeringReviewStudio({ queue, busy, onOpen, onReturn, onRefresh }: {
  queue: EngineeringQueue; busy: boolean; onOpen: () => void;
  onReturn: ReviewReturn; onRefresh: () => void;
}) {
  const key = "nodo.engineering.review-position." + queue.member;
  const [position, setPosition] = useState(() => savedPosition(key));
  const [visited, setVisited] = useState(false);
  const working = queue.tasks.filter(task => task.state === "working" && task.assignedToMe && "returnPoint" in task);
  const task = working.find(item => item.id === position?.taskId) ?? working[0];
  if (!task) return null;

  const resume = task.id === position?.taskId ? position : null;
  function remember(taskId: string, view: DrawingPage) {
    const next = { taskId, file: view.file, page: view.page };
    setPosition(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep this visit usable. */ }
  }
  function activate(event: MouseEvent<HTMLElement>) {
    const trigger = event.currentTarget.firstElementChild;
    if (!(event.target instanceof Element) || event.target.closest("button") !== trigger ||
      trigger?.getAttribute("aria-expanded") !== "false") return;
    setVisited(true);
    onOpen();
  }
  const ready = [task.name, engineeringTaskReference(task)];
  const resumedFile = resume && engineeringTaskFiles(task).find(entry => entry.file.id === resume.file);
  if (resume && resumedFile) ready.push(resumedFile.label + "第 " + resume.page + " 页");

  return <ExpandableCard title="继续核图" description={ready.join(" · ")} className="eng-review-studio" onClick={activate}>
    {visited && <>
      {working.length > 1 && <div className="eng-review-task-choice">
        <Select id="engineering-review-task" label="核图明细" value={task.id} disabled={busy}
          options={working.map(item => ({ value: item.id, label: item.name + " · " + engineeringTaskReference(item) }))}
          onValueChange={value => {
            const selected = working.find(item => item.id === value);
            if (selected) remember(selected.id, { file: selected.originalFileId, page: 1 });
          }} />
      </div>}
      <ReviewWorkspace key={task.id} task={task} resume={resume} busy={busy} onReturn={onReturn} onRefresh={onRefresh}
        onViewChange={view => remember(task.id, view)} />
    </>}
  </ExpandableCard>;
}

function ReviewWorkspace({ task, resume, busy, onReturn, onRefresh, onViewChange }: {
  task: EngineeringTask; resume: DrawingPage | null; busy: boolean;
  onReturn: ReviewReturn; onRefresh: () => void; onViewChange: (view: DrawingPage) => void;
}) {
  const [compact, setCompact] = useState(() => matchMedia(narrowStudio).matches);
  const [marking, setMarking] = useState<SheetSide | null>(null);
  const [pin, setPin] = useState<{ point: Point; label: string; seq: number } | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const noteInput = useRef<HTMLTextAreaElement>(null);
  const initial = useRef(resume).current;
  const fileUrl = useCallback((id: string) => engineeringFileUrl(task.id, id), [task.id]);
  useEffect(() => {
    const screen = matchMedia(narrowStudio);
    const resize = () => setCompact(screen.matches);
    screen.addEventListener("change", resize);
    return () => screen.removeEventListener("change", resize);
  }, []);

  const sheets = engineeringTaskFiles(task);
  const original = sheets.slice(0, 1).map(entry => entry.file);
  const comparison = sheets.slice(1).map(entry => entry.file);
  const marked = sheets.find(entry => entry.file.id === pin?.point.file);
  const comparisonTitle = sheets[1]?.label === "补件" ? "补件对照" : "随单原图";
  function placePoint(point: Point) {
    setPin({ point, label: "补件问题", seq: performance.now() });
    setMarking(null);
    setError("");
    onViewChange(point);
    noteInput.current?.focus({ preventScroll: !compact });
  }
  function drawing(side: SheetSide, heading: string, files: Original[]) {
    const saved = initial && files.some(file => file.id === initial.file) ? initial : null;
    const placing = marking === side;
    return <DrawingViewer heading={heading} line={{ files, revisionLabel: task.drawingRevision }} fileUrl={fileUrl}
      preferredFile={saved?.file ?? files[0]?.id} initialPage={saved?.page} onViewChange={onViewChange}
      locate={pin && files.some(file => file.id === pin.point.file) ? pin : null}
      marking={placing ? "补件问题" : undefined} onMark={placePoint} onCancel={() => setMarking(null)}
      headingAction={<Button className="eng-review-mark" variant="ghost" size="sm"
        aria-label={"标注" + heading} aria-pressed={placing}
        disabled={busy || !files.some(file => canPreviewDrawing(file.name))}
        onClick={() => setMarking(placing ? null : side)}>
        <MapPin size={14} aria-hidden="true" />标注
      </Button>} />;
  }
  const originalView = drawing("original", "主原图", original);
  const comparisonView = comparison.length > 0 && drawing("comparison", comparisonTitle, comparison);

  return <div className="eng-review-work">
    <div className="eng-review-drawings">
      {comparisonView && !compact ? <ResizablePanels label="双图对照">
        <ResizablePanel id="eng-review-original" label="主原图" defaultSize={54} minSize={226}>
          {originalView}
        </ResizablePanel>
        <ResizablePanel id="eng-review-comparison" label={comparisonTitle} defaultSize={46} minSize={204}>
          {comparisonView}
        </ResizablePanel>
      </ResizablePanels> : <div className="eng-review-stacked">{originalView}{comparisonView}</div>}
    </div>
    <section className="eng-review-notes" aria-labelledby="eng-review-issue-title">
      <h2 id="eng-review-issue-title">图纸问题</h2>
      {pin && marked ? <div className="eng-review-position">
        <Button variant="ghost" size="sm" onClick={() => {
          setMarking(null);
          setPin({ ...pin, seq: performance.now() });
          onViewChange(pin.point);
        }}>
          <Crosshair size={15} aria-hidden="true" />{marked.label} · 第 {pin.point.page} 页
        </Button>
        <Button variant="ghost" size="sm" aria-label="移除标注" disabled={busy} onClick={() => setPin(null)}>
          <X size={14} aria-hidden="true" />
        </Button>
      </div> : <p className="eng-review-hint"><MapPin size={15} aria-hidden="true" />在图纸上标出需要补充的位置。</p>}
      <Textarea ref={noteInput} label="补件说明" placeholder="例如，补充安装孔距和定位尺寸" value={note} rows={3}
        maxLength={1600} disabled={busy} onChange={event => { setNote(event.target.value); setError(""); }} />
      {error && <p className="eng-review-error" role="alert">{error}</p>}
      <ActionButton className="eng-primary-action" label="退回补资料" pendingLabel="退回中" successLabel="已退回"
        disabled={busy || !pin || !note.trim()} onAction={async () => {
          if (pin && note.trim()) await onReturn(task, note, pin.point);
        }} onActionError={failure => { setError(explain(failure)); onRefresh(); }} />
    </section>
  </div>;
}

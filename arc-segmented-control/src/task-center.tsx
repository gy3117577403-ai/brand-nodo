import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import * as Popover from "@radix-ui/react-popover";
import { AlertCircle, ArrowUpRight, Check, ChevronDown, CircleCheck, Clock3, Layers, ListChecks, X } from "lucide-react";
import { Progress } from "./arc/progress/progress";
import { activeTask, api, cancel, candidates, dismissNotice, duration, observeTasks, snapshot, subscribe,
  sync, taskTiming, taskUrl, type Candidate, type Task } from "./work-progress";
import "./task-center.css";

export function useClock(enabled: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => tick(n => n + 1), 1000);
    return () => clearInterval(timer);
  }, [enabled]);
}

function Track({ value, text }: { value?: number; text: string }) {
  return value ? <Progress className="wt-track" value={value} label={text} showValue />
    : <div><div className="wt-step">{text}</div><div className="wt-busy" role="progressbar" aria-label={text} /></div>;
}

/** Same job id on the cabinet, drawing page and global tray. Short reads never flash. */
export function WorkProgress({ id, label, value, title, delayed = false }:
  { id?: string; label: string; value?: number; title?: string; delayed?: boolean }) {
  const { items, offline } = useSyncExternalStore(subscribe, snapshot);
  const current = id ? items.find(t => t.id === id) : undefined;
  const [since] = useState(Date.now);
  const [collapsed, minimize] = useState(false);
  const [visible, show] = useState(!delayed);
  useClock(true);
  useEffect(() => {
    if (id) void sync();
    if (delayed) {
      const timer = setTimeout(() => show(true), 360);
      return () => clearTimeout(timer);
    }
  }, [id, delayed]);
  if (!visible) return null;
  const amount = Math.max(value || 0, current?.percent || 0);
  const timing = current ? taskTiming(current) : "已用 " + duration((Date.now() - since) / 1000) + " · 正在估时";
  const status = current && (current.percent >= (value || 0) || !activeTask(current)) ? current.stage : label;
  return <div className="wt-inline" data-small={collapsed || undefined}>
    {title && <div className="wt-row">
      <strong>{title}</strong>
      {collapsed && <span>{amount ? amount + "% · " : ""}{timing}</span>}
      <button type="button" onClick={() => minimize(c => !c)} aria-expanded={!collapsed}
        title={collapsed ? "展开进度" : "收起进度，继续后台计算"}>
        {collapsed ? "查看进度" : "收起"}<ChevronDown size={14} /></button>
    </div>}
    {!collapsed && <>
      <Track value={amount} text={status} />
      <div className="wt-row wt-time"><span role="status">{timing}</span>
        {id && <button type="button" onClick={() => window.dispatchEvent(new Event("nodo:jobs"))}>
          {offline ? "重新连接" : "查看任务"}<ArrowUpRight size={13} /></button>}
      </div>
    </>}
  </div>;
}

function Job({ task, report }: { task: Task; report: (error: string) => void }) {
  const [saving, setSaving] = useState(false);
  const running = activeTask(task);
  const title = task.activity || (task.type === "drawing" ? "工程出图" : task.type === "model" ? "生成三维" : "");
  const stop = async () => {
    setSaving(true);
    try { await cancel(task); }
    catch (cause) { report((cause as Error).message); }
    finally { setSaving(false); }
  };
  return <div className="wt-card" data-state={task.state}>
    <div className="wt-row">
      <strong title={task.name}>{task.name}</strong>
      {title && <small>{title} · V{String(task.revision).padStart(2, "0")}</small>}
    </div>
    {running ? <Track value={task.percent} text={task.stage} />
      : <div className="wt-result">{task.state === "failed" ? <AlertCircle size={14} /> :
        task.state === "ready" ? <CircleCheck size={14} /> : <Clock3 size={14} />}{task.stage}</div>}
    <div className="wt-row wt-time"><span>{taskTiming(task)}</span>
      {task.cancellable && <button type="button" disabled={saving} onClick={stop}>取消排队</button>}
      {task.project && <a href={taskUrl(task)} target="_blank" rel="noopener">
        {task.state === "failed" ? "查看并重试" : running ? "回到工程" : "查看"}<ArrowUpRight size={13} /></a>}
    </div>
  </div>;
}

function Batch({ back }: { back: () => void }) {
  const [choices, setChoices] = useState<Candidate[]>();
  const [selected, select] = useState<string[]>([]);
  const [sending, submit] = useState(false);
  const [message, report] = useState("");
  useEffect(() => { void candidates().then(setChoices).catch(error => report(error.message)); }, []);
  async function generate() {
    if (sending) return;
    submit(true);
    const errors: string[] = [];
    for (const candidate of choices ?? []) {
      if (!selected.includes(candidate.url)) continue;
      try {
        const answer = await api(candidate.url, {});
        if (answer.state === "failed") throw Error(answer.message);
        select(prev => prev.filter(item => item !== candidate.url));
        setChoices(prev => prev?.filter(item => item !== candidate));
        void sync();
      } catch (error) { errors.push(candidate.name + " · " + (error as Error).message); }
    }
    submit(false);
    if (!errors.length) back();
    else report(errors.join("；"));
  }
  return <>
    <div className="wt-sub">仅列出已生效、尚未出图的工程修订</div>
    <div className="wt-list">
      {!choices && !message && <WorkProgress label="查找可出图的工程" delayed />}
      {choices?.length === 0 && <div className="wt-empty">暂时没有待出图的修订</div>}
      {choices?.map(c => <label className="wt-pick" key={c.url}>
        <input type="checkbox" disabled={sending} checked={selected.includes(c.url)}
          onChange={e => select(e.target.checked ? [...selected, c.url] : selected.filter(id => id !== c.url))} />
        <span><strong>{c.name}</strong><small>{c.description}</small></span>
        <small>V{String(c.revision).padStart(2, "0")}</small>
      </label>)}
    </div>
    {message && <div className="wt-warn" role="alert">{message}</div>}
    <div className="wt-row wt-foot">
      <button type="button" disabled={sending} onClick={back}>返回任务</button>
      <button className="wt-primary" type="button" disabled={sending || !selected.length} onClick={generate}>
        {sending ? "正在提交" : "生成图纸"}{selected.length > 0 && " · " + selected.length}</button>
    </div>
  </>;
}

export function TaskCenter() {
  const { items, offline, engineering, notice } = useSyncExternalStore(subscribe, snapshot);
  const [open, setOpen] = useState(false);
  const [batch, showBatch] = useState(false);
  const [warning, report] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const running = items.filter(activeTask);
  const current = running[0];
  const recent = items.filter(t => !activeTask(t));
  const foreground = running.find(t => t.type === "request");
  useClock(!!current && (open || !!foreground));
  useEffect(observeTasks, []);
  useEffect(() => {
    const openNow = () => { showBatch(false); setOpen(true); void sync(); };
    window.addEventListener("nodo:jobs", openNow);
    return () => window.removeEventListener("nodo:jobs", openNow);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(dismissNotice, 5500);
    return () => clearTimeout(timer);
  }, [notice]);
  const toggle = (next: boolean) => {
    setOpen(next); showBatch(false); report("");
    if (next) { void sync(); dismissNotice(); }
  };
  return <>
    <Popover.Root open={open} onOpenChange={toggle}>
      <Popover.Trigger className="wt-trigger" ref={trigger} aria-label="任务中心"
        title={current ? current.name + " · " + current.stage : "任务中心"} data-active={!!current || undefined}>
        <ListChecks size={17} strokeWidth={1.7} />
        <span>{current ? running.length + " 项" : "任务"}</span>
        {current && <i style={{ width: current.percent ? current.percent + "%" : undefined }} />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="wt-panel" aria-label="任务中心" side="bottom" align="start"
          collisionPadding={12} sideOffset={9} onOpenAutoFocus={e => e.preventDefault()}>
          <div className="wt-row wt-head">
            <b>{batch ? "批量出图" : "任务中心"}</b>
            {engineering && !batch && <button type="button" onClick={() => showBatch(true)}><Layers size={14} />批量出图</button>}
            <Popover.Close aria-label="关闭任务中心"><X size={16} /></Popover.Close>
          </div>
          {batch ? <Batch back={() => showBatch(false)} /> : <>
            {(offline || warning) && <div className="wt-warn" role="alert">{warning || "连接中断，正在重新获取进度"}
              <button type="button" onClick={() => { report(""); void sync(); }}>刷新</button></div>}
            <div className="wt-list">
              {!items.length && <div className="wt-empty"><CircleCheck size={21} />当前没有进行中的任务</div>}
              {current && <div className="wt-sub">进行中 · {running.length}</div>}
              {running.map(job => <Job key={job.id} task={job} report={report} />)}
              {!!recent.length && <div className="wt-sub">最近 24 小时</div>}
              {recent.map(job => <Job key={job.id} task={job} report={report} />)}
            </div>
            {running.some(t => t.project) && <div className="wt-sub wt-foot">切换页面后，工程任务会继续运行</div>}
          </>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
    {!open && (foreground || notice) && createPortal(
      <div className="wt-toast" role="status" data-failed={notice?.state === "failed" || undefined}>
        {foreground ? <button onClick={() => toggle(true)} type="button">
          <Clock3 size={15} />{foreground.name} · {duration((Date.now() - foreground.started) / 1000)}
          {foreground.percent ? <span className="wt-byte">{foreground.percent}%</span> : <div className="wt-busy" />}</button> : notice && <>
          <a href={taskUrl(notice)} target="_blank" rel="noopener">
            {notice.state === "ready" ? <Check size={16} /> : <AlertCircle size={16} />}
            <strong>{notice.name}</strong>{notice.activity || (notice.type === "model" ? "三维" : "图纸")}
            {notice.state === "ready" ? "已就绪" : "生成失败"}<ArrowUpRight size={14} /></a>
          <button type="button" aria-label="关闭任务提示" onClick={dismissNotice}><X size={14} /></button>
        </>}
      </div>, document.body)}
  </>;
}

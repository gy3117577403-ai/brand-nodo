import { useMemo, useState } from "react";
import { AlertCircle, Clock3, LoaderCircle, WifiOff } from "lucide-react";
import { useClock } from "./task-center";
import { costTime, duration, type CostTiming } from "./work-progress";
import "./quote-cost-progress.css";

export { reportCostTask, type CostTiming } from "./work-progress";

export function CostProgress({ timing, compact = false }: { timing: CostTiming; compact?: boolean }) {
  const { state, stage, issue } = timing;
  const failed = state === "failed";
  useClock(!failed);
  const Icon = failed ? AlertCircle : state === "offline" ? WifiOff : state === "queued" ? Clock3 : LoaderCircle;
  const text = failed ? issue || stage : stage;
  const stopped = useMemo(() => failed ? Date.now() : undefined, [failed, timing.started]);
  const time = costTime(stopped && timing.updated == null ? { ...timing, updated: stopped } : timing);
  return <span className="quote-cost-progress" data-state={state} data-compact={compact || undefined}
    title={compact ? text + " · " + time : undefined}>
    {!compact && <Icon size={15} aria-hidden />}
    <span role={failed ? "alert" : "status"}>{text}</span>
    <span role="timer" aria-live="off">{time}</span>
  </span>;
}

/** Use a single mount across the local phases of e.g. scanning and importing a folder. */
export function TimedLoad({ label, compact }: { label: string; compact?: boolean }) {
  const [started] = useState(Date.now);
  return <CostProgress compact={compact} timing={{ stage: label, state: "running", started }} />;
}

/** The Arc combobox takes plain strings for its placeholder and empty state. */
export function useLoadingTime(active: boolean) {
  const started = useMemo(() => active ? Date.now() : undefined, [active]);
  useClock(active);
  return started == null ? "" : duration(Math.floor((Date.now() - started) / 1000));
}

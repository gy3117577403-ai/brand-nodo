import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, CircleAlert, Info, X } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import type { RecoveryState } from "./draft-journal";
import "./quote-toast.css";

type Message = {
  message: string;
  tone?: "success" | "error" | "info";
  action?: { label: string; onClick: () => void };
};
const eventName = "nodo:quote:feedback";

export function showQuoteToast(data: Message) {
  window.dispatchEvent(new CustomEvent<Message>(eventName, { detail: data }));
}

type Backup = { state: RecoveryState; notice: ReactNode; hasAlternatives: boolean };

export function QuoteFeedback({ recovery, product, reconnect }: { recovery: Backup; product: string; reconnect: () => void }) {
  const [toast, setToast] = useState<Message | null>(null);
  const [reading, setReading] = useState(false);
  const [hold, setHold] = useState(false);
  const previous = useRef<RecoveryState>("idle");
  const state = recovery.state;
  const problem = ["offline", "blocked", "volatile", "conflict"].includes(state);
  const canReview = recovery.hasAlternatives || problem;
  const urgent = problem && !toast?.action;
  useLayoutEffect(() => {
    const show = (event: Event) => {
      const detail = (event as CustomEvent<Message>).detail;
      if (detail?.message) setToast(detail);
    };
    window.addEventListener(eventName, show);
    return () => window.removeEventListener(eventName, show);
  }, []);
  useLayoutEffect(() => { setToast(null); setHold(false); }, [product]);
  useEffect(() => {
    if (state === "restored") setToast({ message: "已找回本页草稿" });
    if (state === "saved" && previous.current === "offline") setToast(last => last?.action ? last : { message: "连接已恢复，草稿已同步" });
    previous.current = state;
    if (!canReview) setReading(false);
  }, [state, canReview]);
  useEffect(() => {
    if (!toast || hold) return;
    const delay = toast.action ? 7000 : toast.tone === "error" ? 5300 : 2200;
    const timer = window.setTimeout(() => setToast(null), delay);
    return () => clearTimeout(timer);
  }, [toast, hold]);

  const Icon = toast?.tone === "error" || urgent ? CircleAlert : toast?.tone === "info" ? Info : CheckCircle2;
  const action = toast?.action;
  const view = document.querySelector(".sel-viewer [data-expanded='true'].draft-pdf-frame");
  return <>
    {recovery.hasAlternatives && <button type="button" className="quote-backup-link"
      onClick={() => setReading(true)}>其他草稿</button>}
    {(toast || urgent) && createPortal(
      <div className="quote-feedback arc-workbench-theme" data-tone={urgent ? "error" : toast?.tone ?? "success"}
        onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)}
        onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
        <Icon size={18} aria-hidden />
        {urgent ? <>
          <span role="alert">{state === "offline" ? "连接中断，修改已保存在本机" :
            state === "volatile" ? "本机存储不可用，请保留本页" :
            state === "blocked" ? "同步暂停，请核对登录身份" : "另一页已更新，两个版本均保留"}</span>
          {state === "offline" ? <Button size="sm" variant="secondary" onClick={reconnect}>重新连接</Button> :
            <Button size="sm" variant="secondary" onClick={() => setReading(true)}>查看草稿</Button>}
        </> : toast && <>
          <span role={toast.tone === "error" ? "alert" : "status"}>{toast.message}</span>
          {action && <Button size="sm" variant="secondary" onClick={() => {
            setToast(null); setHold(false); action.onClick();
          }}>{action.label}</Button>}
          <button type="button" className="quote-feedback-close" aria-label="关闭提示" onClick={() => {
            setToast(null); setHold(false);
          }}><X size={14} /></button>
        </>}
      </div>, view ?? document.body)}
    {canReview && <Dialog open={reading} onOpenChange={setReading}>
      <DialogContent title="核对选型草稿" className="arc-workbench-theme quote-recovery-dialog" closeLabel="关闭">
        {recovery.notice}
      </DialogContent>
    </Dialog>}
  </>;
}

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, ClipboardCheck, X } from "lucide-react";
import type { NotificationItem } from "./arc/notification-center/notification-center";
import styles from "./approval-notice.module.css";

type Props = {
  ownerId: string;
  notifications: readonly NotificationItem[];
  onNavigate: (event: MouseEvent) => void;
};

// Showing a transient notice must never mark the underlying task as handled.
const shownHere = new Set<string>();
function claim(owner: string, id: string) {
  const key = "brand-nodo.notifications.shown." + owner + "." + id;
  if (shownHere.has(key)) return false;
  try {
    if (localStorage.getItem(key)) return false;
    localStorage.setItem(key, "1");
  } catch { /* Private storage may be unavailable. */ }
  shownHere.add(key);
  return true;
}

export function ApprovalNotice({ ownerId, notifications, onNavigate }: Props) {
  const [current, setCurrent] = useState<string>();
  const [paused, pause] = useState(false);
  const item = notifications.find(n => n.id === current && !n.read && n.approvalNotice);
  useEffect(() => {
    let active = true;
    const showNext = () => {
      if (!active || !ownerId || document.hidden || item || document.querySelector("dialog[open]")) return;
      const next = notifications.find(n => n.approvalNotice && !n.read && n.href && claim(ownerId, n.id));
      if (next) {
        pause(false);
        setCurrent(next.id);
      }
    };
    const seen = (event: Event) => {
      const detail = (event as CustomEvent<{ ownerId: string; id: string }>).detail;
      if (detail?.ownerId === ownerId && detail.id === current) setCurrent(undefined);
    };
    const update = () => {
      if (navigator.locks) void navigator.locks.request("nodo:approval:" + ownerId, showNext).catch(showNext);
      else showNext();
    };
    update();
    window.addEventListener("nodo:notice-seen", seen);
    document.addEventListener("visibilitychange", update);
    document.addEventListener("close", update, true);
    return () => {
      active = false;
      window.removeEventListener("nodo:notice-seen", seen);
      document.removeEventListener("visibilitychange", update);
      document.removeEventListener("close", update, true);
    };
  }, [current, notifications, ownerId, item]);
  useEffect(() => {
    if (!item || paused) return;
    const timer = window.setTimeout(() => setCurrent(undefined), 7000);
    return () => window.clearTimeout(timer);
  }, [item?.id, paused]);
  if (!item?.href) return null;
  const route = item.orderId && new URL(item.href, location.href).searchParams.get("orderTask");
  const action = route === "order-question" ? "去处理" : route === "technical-info" ? "查看疑问" : route === "supplement" ? "补充资料"
    : !route || route === "review" || route === "engineering-change" ? "去审批" : item.tone === "warning" ? "查看退回原因" : "查看结果";
  return createPortal(
    <aside className={styles.notice} aria-label="审批提醒" key={item.id}
      onMouseEnter={() => pause(true)} onMouseLeave={() => pause(false)}
      onFocus={() => pause(true)} onBlur={() => pause(false)}
      onKeyDown={event => { if (event.key === "Escape") setCurrent(undefined); }}>
      <a href={item.href} onClick={event => {
        try { localStorage.setItem("brand-nodo.notifications.read." + ownerId + "." + item.id, "1"); }
        catch { /* Keep navigation usable with private storage. */ }
        window.dispatchEvent(new CustomEvent("nodo:notice-read", { detail: { ownerId, id: item.id } }));
        setCurrent(undefined);
        onNavigate(event.nativeEvent);
      }}>
        <ClipboardCheck aria-hidden="true" size={20} />
        <span role="status">
          <strong>{item.title}</strong>
          <span>{item.description}</span>
          <b>{action} <ArrowRight size={14} /></b>
        </span>
      </a>
      <button type="button" aria-label="关闭审批提醒" onClick={() => setCurrent(undefined)}><X size={16} /></button>
    </aside>, document.body
  );
}

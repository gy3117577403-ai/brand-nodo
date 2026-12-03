// Arc UI Notification Center, adapted from https://uiarc.dev/r/notification-center.json.
// Copyright (c) 2026 Elia Kuratli. MIT license in public/ARC-LICENSE.txt.
import { useId, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion, type Transition, type Variants } from "motion/react";
import { ArrowUpRight, Bell, CheckCheck, X } from "lucide-react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { motionTokens } from "../lib/motion-tokens";
import styles from "./notification-center.module.css";

export interface NotificationItem {
  id: string;
  title: string;
  description: string;
  detail: string;
  updated: string;
  date: string;
  href: string;
  read?: boolean;
}

interface NotificationCenterProps {
  notifications: NotificationItem[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRead: (ids: string[]) => void;
  onNavigate: (event: MouseEvent) => void;
  children: ReactNode;
}

type View = "all" | "unread";
const instant: Transition = { duration: 0 };
const enter: Transition = { duration: .18, ease: [...motionTokens.ease.enter] };
const exitFast: Transition = { duration: .12, ease: [...motionTokens.ease.standard] };
const disclosure: Transition = { height: motionTokens.spring.smooth, opacity: enter };
const views = ["all", "unread"] as const;

const rollVariants: Variants = {
  enter: (direction: number) => ({ opacity: 0, y: direction >= 0 ? "0.7em" : "-0.7em" }),
  center: { opacity: 1, y: "0em" },
  exit: (direction: number) => ({ opacity: 0, y: direction >= 0 ? "-0.7em" : "0.7em", transition: exitFast }),
};

function RollingCount({ value, reduce }: { value: number; reduce: boolean | null }) {
  const [previous, setPrevious] = useState({ value, direction: 0 });
  const direction = value === previous.value ? previous.direction : Math.sign(value - previous.value);
  if (value !== previous.value) setPrevious({ value, direction });
  const display = value > 99 ? "99+" : String(value);

  return <span className={styles.roll}><AnimatePresence mode="popLayout" initial={false} custom={direction}>
    <motion.span key={display} custom={direction} variants={reduce ? undefined : rollVariants}
      initial={reduce ? false : "enter"} animate={reduce ? undefined : "center"} exit={reduce ? undefined : "exit"}
      transition={reduce ? instant : { y: motionTokens.spring.snappy, opacity: exitFast }}>{display}</motion.span>
  </AnimatePresence></span>;
}

function formatNotificationTime(item: NotificationItem, now: number) {
  const minutes = Math.floor((now - Date.parse(item.updated)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 0 || minutes >= 1440) return item.date;
  if (minutes === 0) return "刚刚";
  if (minutes < 60) return minutes + " 分钟前";
  return Math.floor(minutes / 60) + " 小时前";
}

interface NotificationRowProps {
  item: NotificationItem;
  time: string;
  expanded: boolean;
  reduce: boolean | null;
  register: (node: HTMLButtonElement | null) => void;
  toggle: () => void;
  openSource: (event: ReactMouseEvent<HTMLAnchorElement>) => void;
}

function NotificationDetails({ id, item, reduce, openSource }: Pick<NotificationRowProps, "item" | "reduce" | "openSource"> & { id: string }) {
  const present = useIsPresent();
  return (
    <motion.div id={id} className={styles.details} aria-hidden={!present || undefined} inert={!present || undefined}
      initial={reduce ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }}
      exit={reduce ? undefined : { height: 0, opacity: 0 }} transition={reduce ? instant : disclosure}>
      <div className={styles.detailBody}>
        <p>{item.detail}</p>
        <a className={styles.sourceLink} href={item.href} onClick={openSource}>
          查看原单 <ArrowUpRight size={13} strokeWidth={1.8} aria-hidden="true" />
        </a>
      </div>
    </motion.div>
  );
}

function NotificationRow({ item, time, expanded, reduce, register, toggle, openSource }: NotificationRowProps) {
  const id = useId();
  const present = useIsPresent();
  return (
    <motion.div className={styles.row} role="listitem" aria-hidden={!present || undefined} inert={!present || undefined}
      initial={reduce ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }}
      exit={reduce ? undefined : { height: 0, opacity: 0 }} transition={reduce ? instant : disclosure}>
      <article className={styles.item} data-read={String(Boolean(item.read))} data-expanded={String(expanded)}>
        <button ref={register} type="button" className={styles.itemToggle} aria-expanded={expanded}
          aria-controls={expanded ? id : undefined} aria-label={item.title + (item.read ? "" : "，未读")} onClick={toggle}>
          <span className={styles.dotSlot} aria-hidden="true">
            <AnimatePresence initial={false}>{!item.read && <motion.span className={styles.unreadDot}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              transition={reduce ? instant : exitFast} />}</AnimatePresence>
          </span>
          <span className={styles.itemText}>
            <strong>{item.title}</strong>
            <span className={styles.itemPreview}>{item.description}</span>
          </span>
          <time className={styles.time} dateTime={item.updated} title={item.date}>{time}</time>
        </button>
        <AnimatePresence initial={false}>
          {expanded && <NotificationDetails id={id} item={item} reduce={reduce} openSource={openSource} />}
        </AnimatePresence>
      </article>
    </motion.div>
  );
}

export function NotificationCenter({ notifications, open, onOpenChange, onRead, onNavigate, children }: NotificationCenterProps) {
  const reduce = useReducedMotion();
  const layoutId = useId();
  const [view, setView] = useState<View>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const itemRefs = useRef(new Map<string, HTMLButtonElement>());
  const allViewRef = useRef<HTMLButtonElement>(null);
  const unreadViewRef = useRef<HTMLButtonElement>(null);
  const navigating = useRef(false);
  const unread = notifications.filter(item => !item.read);
  const unreadCount = unread.length;
  const visible = view === "all" ? notifications : notifications.filter(item => !item.read || item.id === expandedId);
  const now = Date.now();

  function changeOpen(next: boolean) {
    if (next) {
      navigating.current = false;
      setExpandedId(null);
    }
    onOpenChange(next);
  }

  function toggleRow(item: NotificationItem) {
    if (item.id !== expandedId) {
      setExpandedId(item.id);
      if (!item.read) onRead([item.id]);
      return;
    }

    if (view === "unread" && item.read) {
      const index = visible.findIndex(entry => entry.id === item.id);
      const nextId = (visible[index + 1] ?? visible[index - 1])?.id;
      const next = nextId ? itemRefs.current.get(nextId) : unreadViewRef.current;
      next?.focus({ preventScroll: true });
    }
    setExpandedId(null);
  }

  function markAllRead() {
    (view === "unread" ? unreadViewRef : allViewRef).current?.focus({ preventScroll: true });
    setExpandedId(null);
    onRead(unread.map(item => item.id));
  }

  function openSource(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    navigating.current = true;
    changeOpen(false);
    onNavigate(event.nativeEvent);
  }

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={changeOpen}>
      <PopoverPrimitive.Trigger asChild>
        <button className={styles.trigger} type="button" aria-label={unreadCount ? "通知，" + unreadCount + " 条未读" : "通知"}>
          <motion.span className={styles.bell} animate={{ rotate: open && !reduce ? -8 : 0 }} transition={reduce ? instant : motionTokens.spring.snappy}>
            <Bell size={16} strokeWidth={1.75} aria-hidden="true" />
          </motion.span>
          <AnimatePresence initial={false}>
            {unreadCount > 0 && <motion.span key="badge" className={styles.badge} aria-hidden="true"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={reduce ? instant : exitFast}>
              <RollingCount value={unreadCount} reduce={reduce} />
            </motion.span>}
          </AnimatePresence>
        </button>
      </PopoverPrimitive.Trigger>
      {children}
      {/* Register the custom anchor after Radix's temporary trigger anchor. */}
      <PopoverPrimitive.Anchor asChild><span className={styles.anchor} aria-hidden="true" /></PopoverPrimitive.Anchor>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content className={styles.panel} align="end" side="bottom" sideOffset={10}
          collisionPadding={16} aria-label="通知" aria-hidden={!open || undefined} inert={!open || undefined}
          onCloseAutoFocus={event => {
            if (navigating.current) {
              event.preventDefault();
              navigating.current = false;
            }
          }}>
          <header className={styles.header}>
            <h2>通知</h2>
            <PopoverPrimitive.Close className={styles.close} aria-label="关闭通知">
              <X size={15} strokeWidth={1.75} aria-hidden="true" />
            </PopoverPrimitive.Close>
          </header>
          <div className={styles.toolbar}>
            <div className={styles.viewSwitch} role="group" aria-label="通知筛选">
              {views.map(next => (
                <button key={next} ref={next === "all" ? allViewRef : unreadViewRef} type="button" aria-pressed={view === next}
                  onClick={() => {
                    if (next === view) return;
                    setView(next);
                    setExpandedId(null);
                  }}>
                  {view === next && <motion.span className={styles.viewHighlight} layoutId={layoutId + "-view"}
                    transition={reduce ? instant : motionTokens.spring.morph} aria-hidden="true" />}
                  <span>{next === "all" ? "全部" : "未读" + (unreadCount ? " " + unreadCount : "")}</span>
                </button>
              ))}
            </div>
            {unreadCount > 0 && <button className={styles.markAll} type="button" onClick={markAllRead}>
              <CheckCheck size={14} strokeWidth={1.75} aria-hidden="true" /> 全部标为已读
            </button>}
          </div>
          <span className="sr-only" role="status">{unreadCount ? unreadCount + " 条未读通知" : "没有未读通知"}</span>
          <div className={styles.list} role="list" aria-label={view === "all" ? "全部通知" : "未读通知"}>
            <AnimatePresence initial={false}>
              {visible.map(item => (
                <NotificationRow key={item.id} item={item} time={formatNotificationTime(item, now)} expanded={expandedId === item.id} reduce={reduce}
                  register={node => { if (node) itemRefs.current.set(item.id, node); else itemRefs.current.delete(item.id); }}
                  toggle={() => toggleRow(item)} openSource={openSource} />
              ))}
              {visible.length === 0 && <motion.div className={styles.empty} key="empty" role="listitem"
                initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }}
                exit={reduce ? undefined : { opacity: 0 }} transition={reduce ? instant : enter}>
                {view === "unread" ? "没有未读通知" : "暂无通知"}
              </motion.div>}
            </AnimatePresence>
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

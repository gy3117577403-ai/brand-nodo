// Reuses the link structure and motion presets from the MIT-licensed Arc SiteHeader adaptation.
// Copyright (c) 2026 Elia Kuratli. License in public/ARC-LICENSE.txt.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ArrowRight, ChevronDown } from "lucide-react";
import { AnimatePresence, LayoutGroup, motion, useIsPresent, useReducedMotion } from "motion/react";
import { motionTokens } from "./arc/lib/motion-tokens";

interface NavigationItem {
  value: string;
  label: string;
  href: string;
}

interface WorkspaceNavigationProps {
  items: NavigationItem[];
  current: string;
}

interface Preview {
  value: string;
  direction: number;
}

const previewCopy: Record<string, { heading: string; description: string; width: number }> = {
  dashboard: { heading: "待办与状态", description: "查看待办事项、负责人和更新时间。", width: 440 },
  all: { heading: "项目记录", description: "搜索项目，查看办理状态、交接记录与附件。", width: 484 },
  sales: { heading: "报价进度", description: "查看待选型、待批准及已批准待发出的报价。", width: 512 },
  eng: { heading: "图纸与交接", description: "查看技术任务、图纸接收及交接记录。", width: 472 },
  buy: { heading: "采购进度", description: "查看采购任务及材料、交付与到货安排。", width: 496 }
};

const previewMotion = {
  enter: (direction: number) => ({ opacity: 0, x: direction * 24 }),
  center: { opacity: 1, x: 0 },
  exit: (direction: number) => ({ opacity: 0, x: -direction * 18 })
};
const previewFade = {
  enter: { opacity: 0 },
  center: { opacity: 1 },
  exit: { opacity: 0 }
};

function moveFocus(event: KeyboardEvent<HTMLUListElement>, previousKey: string, nextKey: string) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

  const links = Array.from(event.currentTarget.querySelectorAll("a"));
  const index = links.findIndex(link => link === event.target);
  if (index < 0) return;

  let next: number;
  switch (event.key) {
    case previousKey: next = (index + links.length - 1) % links.length; break;
    case nextKey: next = (index + 1) % links.length; break;
    case "Home": next = 0; break;
    case "End": next = links.length - 1; break;
    default: return;
  }

  event.preventDefault();
  links[next].focus({ preventScroll: true });
  return links[next];
}

function PreviewDestination({ item, onNavigate, onReturn }: {
  item: NavigationItem;
  onNavigate: () => void;
  onReturn: () => void;
}) {
  const present = useIsPresent();

  return (
    <a
      className="workspace-nav-destination"
      href={item.href}
      data-preview-destination={item.value}
      inert={!present}
      onClick={onNavigate}
      onKeyDown={event => {
        if (event.key !== "ArrowUp") return;
        event.preventDefault();
        onReturn();
      }}
    >
      进入{item.label}
      <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
    </a>
  );
}

export function WorkspaceNavigation({ items, current }: WorkspaceNavigationProps) {
  const id = useId();
  const panelId = id + "-module-preview";
  const reduced = useReducedMotion();
  const shellRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const timers = useRef({ open: 0, close: 0 });
  const focusAfterOpening = useRef<string | undefined>(undefined);
  const [hovered, setHovered] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const [panel, setPanel] = useState<Preview>();
  const [panelHeight, setPanelHeight] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const expandedItem = panel && items.find(item => item.value === panel.value);
  const copy = expandedItem ? previewCopy[expandedItem.value] : undefined;
  const previewed = focused ?? hovered ?? panel?.value ?? current;
  const currentLabel = items.find(item => item.value === current)?.label ?? "工作台";

  const clearTimers = useCallback(() => {
    window.clearTimeout(timers.current.open);
    window.clearTimeout(timers.current.close);
  }, []);

  const closePanel = useCallback(() => {
    clearTimers();
    focusAfterOpening.current = undefined;
    setHovered(undefined);
    setPanel(undefined);
  }, [clearTimers]);

  function showPanel(value: string, focus = false) {
    clearTimers();
    const destination = panelRef.current?.querySelector<HTMLAnchorElement>(`[data-preview-destination="${value}"]`);
    if (panel?.value === value && focus && destination && !destination.inert) {
      destination.focus({ preventScroll: true });
      return;
    }

    focusAfterOpening.current = focus ? value : undefined;
    setPanel(previous => {
      if (previous?.value === value) return previous;
      const previousIndex = items.findIndex(item => item.value === previous?.value);
      const nextIndex = items.findIndex(item => item.value === value);
      return { value, direction: previousIndex < 0 ? 0 : Math.sign(nextIndex - previousIndex) };
    });
  }

  function focusTrigger(value: string) {
    shellRef.current?.querySelector<HTMLAnchorElement>(`[data-workspace-view="${value}"]`)?.focus({ preventScroll: true });
  }

  const expandedValue = expandedItem?.value;
  useLayoutEffect(() => {
    if (!expandedValue || !panelRef.current) return;
    const wrapper = panelRef.current;
    const measure = () => setPanelHeight(wrapper.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrapper);

    if (focusAfterOpening.current === expandedValue) {
      focusAfterOpening.current = undefined;
      wrapper.querySelector<HTMLAnchorElement>(`[data-preview-destination="${expandedValue}"]`)?.focus({ preventScroll: true });
    }

    return () => observer.disconnect();
  }, [expandedValue]);

  useEffect(() => {
    const viewport = window.matchMedia("(max-width: 540px)");
    const onResize = () => {
      closePanel();
      if (!viewport.matches) setMenuOpen(false);
    };

    viewport.addEventListener("change", onResize);
    return () => {
      viewport.removeEventListener("change", onResize);
      clearTimers();
    };
  }, [clearTimers, closePanel]);

  useEffect(() => { closePanel(); }, [current, closePanel]);

  useEffect(() => {
    if (!expandedValue) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !shellRef.current?.contains(event.target)) closePanel();
    };
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;

      if (shellRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        if (panelRef.current?.contains(document.activeElement)) {
          shellRef.current.querySelector<HTMLAnchorElement>(`[data-workspace-view="${expandedValue}"]`)?.focus({ preventScroll: true });
        }
      }
      closePanel();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onEscape);
    };
  }, [closePanel, expandedValue]);

  function onDesktopKeys(event: KeyboardEvent<HTMLUListElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = event.target instanceof HTMLAnchorElement ? event.target : undefined;
    const value = link?.dataset.workspaceView;
    if (value && (event.key === "ArrowDown" || event.key === " ")) {
      event.preventDefault();
      showPanel(value, true);
      return;
    }

    const next = moveFocus(event, "ArrowLeft", "ArrowRight")?.dataset.workspaceView;
    if (panel && next) showPanel(next);
  }

  return (
    <>
      <LayoutGroup id={id}>
        <div
          ref={shellRef}
          className="workspace-nav-desktop"
          onPointerEnter={event => {
            if (event.pointerType === "mouse") window.clearTimeout(timers.current.close);
          }}
          onPointerLeave={event => {
            if (event.pointerType !== "mouse") return;
            clearTimers();
            if (panelRef.current?.contains(document.activeElement)) return;
            timers.current.close = window.setTimeout(closePanel, 180);
          }}
          onBlur={event => {
            if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
            setFocused(undefined);
            closePanel();
          }}
        >
          <ul className="workspace-nav-list" onKeyDown={onDesktopKeys}>
            {items.map(item => (
              <li className="workspace-nav-cell" key={item.value}>
                <a
                  id={id + "-module-" + item.value}
                  className="workspace-nav-item"
                  href={item.href}
                  data-workspace-view={item.value}
                  aria-current={current === item.value ? "page" : undefined}
                  aria-expanded={expandedValue === item.value}
                  aria-controls={panelId}
                  onClick={closePanel}
                  onPointerEnter={event => {
                    if (event.pointerType !== "mouse") return;
                    clearTimers();
                    setFocused(undefined);
                    setHovered(item.value);
                    timers.current.open = window.setTimeout(() => showPanel(item.value), 60);
                  }}
                  onFocus={event => {
                    if (event.currentTarget.matches(":focus-visible")) setFocused(item.value);
                  }}
                  onBlur={() => setFocused(undefined)}
                >
                  {previewed === item.value && (
                    <motion.span
                      layoutId="workspace-nav-highlight"
                      className="workspace-nav-indicator"
                      transition={reduced ? { duration: 0 } : motionTokens.spring.morph}
                      aria-hidden="true"
                    />
                  )}
                  <span className="workspace-nav-label">{item.label}</span>
                </a>
              </li>
            ))}
          </ul>
          <div
            className="workspace-nav-shell"
            data-expanded={expandedItem ? "" : undefined}
            style={{
              "--workspace-nav-panel-height": panelHeight + "px",
              "--workspace-nav-panel-width": (copy?.width ?? 452) + "px"
            } as CSSProperties}
          >
            <div
              id={panelId}
              ref={panelRef}
              className="workspace-nav-panel"
              role="region"
              aria-labelledby={expandedValue ? id + "-module-" + expandedValue : undefined}
              aria-hidden={expandedItem ? undefined : true}
              inert={!expandedItem}
            >
              <AnimatePresence initial={false} mode="popLayout" custom={panel?.direction ?? 0}>
                {expandedItem && (
                  <motion.div
                    key={expandedItem.value}
                    className="workspace-nav-preview"
                    data-module-preview={expandedItem.value}
                    custom={panel?.direction ?? 0}
                    variants={reduced ? previewFade : previewMotion}
                    initial="enter"
                    animate="center"
                    exit="exit"
                    transition={reduced ? { duration: .1 } : { duration: .22, ease: [...motionTokens.ease.enter] }}
                  >
                    <div className="workspace-nav-summary">
                      <strong>{copy?.heading ?? expandedItem.label}</strong>
                      {copy && <p>{copy.description}</p>}
                    </div>
                    <PreviewDestination
                      item={expandedItem}
                      onNavigate={() => { focusTrigger(expandedItem.value); closePanel(); }}
                      onReturn={() => focusTrigger(expandedItem.value)}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </LayoutGroup>
      <Popover.Root open={menuOpen} onOpenChange={setMenuOpen}>
        <Popover.Trigger
          className="workspace-nav-disclosure"
          aria-label={"切换模块，当前为" + currentLabel}
        >
          <span className="workspace-nav-label">{currentLabel}</span>
          <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
        </Popover.Trigger>
        <Popover.Content className="workspace-nav-menu" aria-label="切换工作台模块" collisionPadding={12}>
          <ul onKeyDown={event => moveFocus(event, "ArrowUp", "ArrowDown")}>
            {items.map(item => (
              <li key={item.value}>
                <Popover.Close asChild>
                  <a
                    href={item.href}
                    data-workspace-view={item.value}
                    aria-current={current === item.value ? "page" : undefined}
                  >
                    <span className="workspace-nav-label">{item.label}</span>
                  </a>
                </Popover.Close>
              </li>
            ))}
          </ul>
        </Popover.Content>
      </Popover.Root>
    </>
  );
}

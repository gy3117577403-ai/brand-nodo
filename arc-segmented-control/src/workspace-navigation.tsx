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

interface NavigationLink {
  label: string;
  href: string;
  description?: string;
}

interface NavigationGroup {
  label: string;
  links: NavigationLink[];
}

export type WorkspaceNavigationGroups = Record<string, NavigationGroup[]>;

interface WorkspaceNavigationProps {
  items: NavigationItem[];
  current: string;
  groups: WorkspaceNavigationGroups;
}

interface Preview {
  value: string;
  direction: number;
}

const previewWidths: Record<string, number> = { dashboard: 522, all: 548, sales: 568, eng: 552, buy: 528 };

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

function moveFocus(event: KeyboardEvent<HTMLElement>, previousKey: string, nextKey: string) {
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

function GroupedLinks({ item, groups, onNavigate, onReturn }: {
  item: NavigationItem;
  groups: NavigationGroup[];
  onNavigate: () => void;
  onReturn?: () => void;
}) {
  const id = useId();
  const present = useIsPresent();

  return (
    <div
      className="workspace-nav-groups"
      inert={!present}
      onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key === "ArrowUp" && onReturn && event.currentTarget.querySelector("a") === event.target) {
          event.preventDefault();
          event.stopPropagation();
          onReturn();
          return;
        }
        if (moveFocus(event, "ArrowUp", "ArrowDown")) event.stopPropagation();
      }}
    >
      {groups.map((group, index) => {
        const labelId = id + "-group-" + index;
        return (
          <section className="workspace-nav-group" aria-labelledby={labelId} key={group.label}>
            <h2 id={labelId}>{group.label}</h2>
            <ul>
              {group.links.map(link => (
                <li key={link.href}>
                  <a
                    className="workspace-nav-destination"
                    href={link.href}
                    data-preview-destination={item.value}
                    onClick={onNavigate}
                  >
                    <span className="workspace-nav-destination-label">
                      <span>{link.label}</span>
                      {link.description && <small>{link.description}</small>}
                    </span>
                    <ArrowRight size={14} strokeWidth={1.65} aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function WorkspaceNavigation({ items, current, groups }: WorkspaceNavigationProps) {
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
  const [narrowGroup, setNarrowGroup] = useState<string>();
  const expandedItem = panel && items.find(item => item.value === panel.value);
  const previewed = focused ?? hovered ?? panel?.value ?? current;
  const currentLabel = items.find(item => item.value === current)?.label ?? "工作台";

  function changeMobileMenu(open: boolean) {
    setMenuOpen(open);
    if (!open) setNarrowGroup(undefined);
  }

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
    if (panel?.value === value && focus && destination && !destination.closest("[inert]")) {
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
      if (!viewport.matches) {
        setMenuOpen(false);
        setNarrowGroup(undefined);
      }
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
              "--workspace-nav-panel-width": (expandedItem ? previewWidths[expandedItem.value] ?? 528 : 528) + "px"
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
                    <GroupedLinks
                      item={expandedItem}
                      groups={groups[expandedItem.value] ?? [
                        { label: expandedItem.label, links: [{ label: "进入" + expandedItem.label, href: expandedItem.href }] }
                      ]}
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
      <Popover.Root open={menuOpen} onOpenChange={changeMobileMenu}>
        <Popover.Trigger
          className="workspace-nav-disclosure"
          aria-label={"切换模块，当前为" + currentLabel}
        >
          <span className="workspace-nav-label">{currentLabel}</span>
          <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
        </Popover.Trigger>
        <Popover.Content className="workspace-nav-menu" aria-label="切换工作台模块" collisionPadding={12}>
          <ul className="workspace-nav-menu-main" onKeyDown={event => moveFocus(event, "ArrowUp", "ArrowDown")}>
            {items.map(item => (
              <li key={item.value}>
                <div className="workspace-nav-mobile-item">
                  <Popover.Close asChild>
                    <a
                      href={item.href}
                      data-workspace-view={item.value}
                      aria-current={current === item.value ? "page" : undefined}
                    >
                      <span className="workspace-nav-label">{item.label}</span>
                    </a>
                  </Popover.Close>
                  {groups[item.value]?.length > 0 && (
                    <button
                      type="button"
                      className="workspace-nav-group-toggle"
                      aria-label={"查看" + item.label + "的分组入口"}
                      aria-expanded={narrowGroup === item.value}
                      aria-controls={id + "-mobile-" + item.value}
                      onClick={() => setNarrowGroup(previous => previous === item.value ? undefined : item.value)}
                    >
                      <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  )}
                </div>
                {narrowGroup === item.value && (
                  <div id={id + "-mobile-" + item.value} className="workspace-nav-mobile-groups">
                    <GroupedLinks item={item} groups={groups[item.value]} onNavigate={() => changeMobileMenu(false)} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Popover.Content>
      </Popover.Root>
    </>
  );
}

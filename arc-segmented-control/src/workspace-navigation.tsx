// Reuses the link structure and motion presets from the MIT-licensed Arc SiteHeader adaptation.
// Copyright (c) 2026 Elia Kuratli. License in public/ARC-LICENSE.txt.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  BookUser, ChevronDown, CircleAlert, CircleCheck, ClipboardList, DraftingCompass, FileText,
  Hourglass, Inbox, Layers3, Package, Search, Truck, UserRound
} from "lucide-react";
import { animate, AnimatePresence, LayoutGroup, motion, useIsPresent, useMotionValue, useReducedMotion } from "motion/react";
import { motionTokens } from "./arc/lib/motion-tokens";
import { WorkspaceNavigationSearch } from "./workspace-navigation-search";

const icons = {
  inbox: Inbox, personal: UserRound, projects: Layers3, contacts: BookUser,
  attention: CircleAlert, quote: FileText, waiting: Hourglass,
  technical: DraftingCompass, complete: CircleCheck, purchase: Package,
  delivery: Truck, overview: ClipboardList
};

interface NavigationItem {
  value: string;
  label: string;
  href: string;
}

interface NavigationLink {
  label: string;
  href: string;
  icon: keyof typeof icons;
}

export type WorkspaceNavigationViews = Record<string, NavigationLink[]>;

interface WorkspaceNavigationProps {
  items: NavigationItem[];
  current: string;
  views: WorkspaceNavigationViews;
  currentViewHref: () => string;
}

interface Preview {
  value: string;
  direction: number;
}

const previewMotion = {
  enter: (direction: number) => ({ opacity: 0, x: direction * 28, y: direction === 0 ? -4 : 0 }),
  center: { opacity: 1, x: 0, y: 0 },
  exit: (direction: number) => ({ opacity: 0, x: -direction * 22, y: direction === 0 ? -4 : 0 })
};
const searchMotion = {
  enter: { opacity: 0, y: -5, filter: "blur(3px)" },
  center: { opacity: 1, y: 0, filter: "blur(0px)" },
  exit: { opacity: 0, y: -3, filter: "blur(2px)" }
};
const previewFade = {
  enter: { opacity: 0 },
  center: { opacity: 1 },
  exit: { opacity: 0 }
};
const surfaceGrow = { ...motionTokens.spring.smooth, visualDuration: .26, bounce: .2 };
const surfaceShrink = { ...motionTokens.spring.smooth, visualDuration: .24 };

function useSurfaceDimension(target: number, reduced: boolean | null) {
  const size = useMotionValue(0);
  useLayoutEffect(() => {
    if (!target) return;
    const from = size.get();
    if (reduced || !from || Math.abs(from - target) < .1) {
      size.jump(target);
      return;
    }
    const animation = animate(size, target, target > from ? surfaceGrow : surfaceShrink);
    return () => animation.stop();
  }, [size, target, reduced]);
  return size;
}

function moveFocus(event: KeyboardEvent<HTMLElement>, previousKey: string, nextKey: string, current = event.target) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const links = Array.from(event.currentTarget.querySelectorAll("a"));
  const index = links.findIndex(link => link === current);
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

function ModuleLinks({ item, views, currentHref, onNavigate, onReturn }: {
  item: NavigationItem;
  views: NavigationLink[];
  currentHref: string;
  onNavigate: () => void;
  onReturn: () => void;
}) {
  const present = useIsPresent();
  function onGridKey(event: KeyboardEvent<HTMLUListElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const links = Array.from(event.currentTarget.querySelectorAll("a"));
    const index = links.findIndex(link => link === event.target);
    if (index < 0) return;
    let next: number;
    switch (event.key) {
      case "ArrowUp": next = index - 2; break;
      case "ArrowDown": {
        const nextRow = (Math.floor(index / 2) + 1) * 2;
        next = nextRow < links.length ? Math.min(index + 2, links.length - 1) : index;
        break;
      }
      case "ArrowLeft": next = Math.max(0, index - 1); break;
      case "ArrowRight": next = Math.min(links.length - 1, index + 1); break;
      case "Home": next = 0; break;
      case "End": next = links.length - 1; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (next < 0) onReturn();
    else links[next].focus();
  }
  return (
    <ul className="workspace-nav-module-layout" inert={!present} onKeyDown={onGridKey}>
      {views.map(link => {
        const Icon = icons[link.icon];
        return (
          <li key={link.href}>
            <a className="workspace-nav-destination" href={link.href}
              aria-current={link.href === currentHref ? "page" : undefined}
              data-preview-destination={item.value} onClick={onNavigate}>
              <Icon size={16} strokeWidth={1.65} aria-hidden="true" />
              <span>{link.label}</span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export function WorkspaceNavigation({ items, current, views, currentViewHref }: WorkspaceNavigationProps) {
  const id = useId();
  const panelId = id + "-module-preview";
  const reduced = useReducedMotion();
  const frameRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const timers = useRef({ open: 0, close: 0 });
  const focusAfterOpening = useRef<string | undefined>(undefined);
  const returnToSearch = useRef(false);
  const [hovered, setHovered] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const [panel, setPanel] = useState<Preview>();
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0, openLimit: 0 });
  const [panelHeight, setPanelHeight] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [narrowGroup, setNarrowGroup] = useState<string>();
  const [searchOpen, setSearchOpen] = useState(false);
  const expandedItem = panel && items.find(item => item.value === panel.value);
  const expandedValue = expandedItem?.value;
  const currentHref = currentViewHref();
  const activePanel = searchOpen ? "search" : expandedValue;
  const requestedWidth = searchOpen ? 500 : frameSize.width;
  const activeWidth = Math.min(requestedWidth, frameSize.openLimit || requestedWidth);
  const width = useSurfaceDimension(activePanel ? activeWidth : frameSize.width, reduced);
  const height = useSurfaceDimension(activePanel ? Math.max(frameSize.height, panelHeight) : frameSize.height, reduced);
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

  function closeSearch(restoreFocus = false) {
    returnToSearch.current = restoreFocus;
    setSearchOpen(false);
  }

  function openSearch() {
    closePanel();
    changeMobileMenu(false);
    setSearchOpen(true);
  }

  function showPanel(value: string, focus = false) {
    clearTimers();
    const destination = panelRef.current?.querySelector<HTMLAnchorElement>('[data-preview-destination="' + value + '"]');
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
    frameRef.current?.querySelector<HTMLAnchorElement>('[data-workspace-view="' + value + '"]')?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const topbar = frame.closest(".workspace-topbar-inner");
    const brand = topbar?.querySelector(".workspace-brand");
    const actions = topbar?.querySelector(".workspace-header-actions");
    const measure = () => {
      let openLimit = window.innerWidth - 32;
      if (brand && actions) {
        const navigationBox = frame.getBoundingClientRect();
        const actionsBox = actions.getBoundingClientRect();
        if (navigationBox.top < actionsBox.bottom && actionsBox.top < navigationBox.bottom) {
          const midpoint = navigationBox.left + navigationBox.width / 2;
          const sideRoom = Math.min(midpoint - brand.getBoundingClientRect().right, actionsBox.left - midpoint);
          openLimit = Math.min(openLimit, (sideRoom - 8) * 2);
        }
      }
      setFrameSize({
        width: frame.offsetWidth,
        height: frame.offsetHeight,
        openLimit: Math.max(frame.offsetWidth, Math.floor(openLimit))
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of [frame, topbar, brand, actions]) {
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const wrapper = panelRef.current;
    if (!activePanel || !wrapper) return;
    const measure = () => setPanelHeight(wrapper.offsetHeight + 2);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrapper);

    if (focusAfterOpening.current === expandedValue && expandedValue) {
      focusAfterOpening.current = undefined;
      wrapper.querySelector<HTMLAnchorElement>('[data-preview-destination="' + expandedValue + '"]')?.focus({ preventScroll: true });
    }

    return () => observer.disconnect();
  }, [activePanel, expandedValue]);

  useLayoutEffect(() => {
    if (searchOpen || !returnToSearch.current) return;
    returnToSearch.current = false;
    const triggers = Array.from(frameRef.current?.querySelectorAll<HTMLButtonElement>(".workspace-nav-search-trigger") ?? []);
    triggers.find(trigger => trigger.getClientRects().length)?.focus({ preventScroll: true });
  }, [searchOpen]);

  useEffect(() => {
    const viewport = window.matchMedia("(max-width: 990px)");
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

  useEffect(() => {
    closePanel();
    setSearchOpen(false);
  }, [current, closePanel]);

  useEffect(() => {
    if (!activePanel) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || frameRef.current?.contains(event.target)) return;
      if (searchOpen) closeSearch();
      else closePanel();
    };
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (searchOpen) {
        event.preventDefault();
        closeSearch(true);
        return;
      }
      if (frameRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        if (expandedValue && panelRef.current?.contains(document.activeElement)) focusTrigger(expandedValue);
      }
      closePanel();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onEscape, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onEscape, true);
    };
  }, [activePanel, closePanel, expandedValue, searchOpen]);

  function onDesktopKeys(event: KeyboardEvent<HTMLUListElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !(event.target instanceof HTMLElement)) return;
    const link = event.target.closest(".workspace-nav-cell")?.querySelector("a");
    const value = link?.dataset.workspaceView;
    if (value && (event.key === "ArrowDown" || (event.key === " " && event.target === link))) {
      event.preventDefault();
      showPanel(value, true);
      return;
    }

    const next = moveFocus(event, "ArrowLeft", "ArrowRight", link ?? event.target)?.dataset.workspaceView;
    if (panel && next) showPanel(next);
  }

  const searchEntries = searchOpen ? Array.from(new Map(items.flatMap(item =>
    views[item.value].map(link => [link.href, { ...link, group: item.label, icon: icons[link.icon] }] as const)
  )).values()) : [];
  const searchButton = (
    <button
      type="button"
      className="workspace-nav-search-trigger"
      aria-label="导航搜索"
      aria-expanded={searchOpen}
      aria-controls={panelId}
      onClick={openSearch}
    >
      <Search size={15} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );

  return (
    <LayoutGroup id={id}>
      <div
        ref={frameRef}
        className="workspace-nav-frame"
        data-search={searchOpen ? "" : undefined}
        onPointerEnter={event => {
          if (event.pointerType === "mouse") window.clearTimeout(timers.current.close);
        }}
        onPointerLeave={event => {
          if (event.pointerType !== "mouse" || searchOpen) return;
          clearTimers();
          if (panelRef.current?.contains(document.activeElement)) return;
          timers.current.close = window.setTimeout(closePanel, 180);
        }}
        onBlur={event => {
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
          setFocused(undefined);
          if (searchOpen) {
            if (event.relatedTarget) closeSearch();
          } else {
            closePanel();
          }
        }}
      >
        <div className="workspace-nav-top" inert={searchOpen}>
          <ul className="workspace-nav-list" onKeyDown={onDesktopKeys}>
            {items.map(item => (
              <li
                className="workspace-nav-cell"
                key={item.value}
                onPointerEnter={event => {
                  if (event.pointerType !== "mouse") return;
                  clearTimers();
                  setFocused(undefined);
                  setHovered(item.value);
                  timers.current.open = window.setTimeout(() => showPanel(item.value), 60);
                }}
                onFocus={event => {
                  if (event.target.matches(":focus-visible")) setFocused(item.value);
                }}
                onBlur={event => {
                  if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFocused(undefined);
                }}
              >
                {previewed === item.value && (
                  <motion.span
                    layoutId="workspace-nav-highlight"
                    className="workspace-nav-indicator"
                    transition={reduced ? { duration: 0 } : motionTokens.spring.morph}
                    aria-hidden="true"
                  />
                )}
                <a
                  id={id + "-module-" + item.value}
                  className="workspace-nav-item"
                  href={item.href}
                  data-workspace-view={item.value}
                  aria-current={current === item.value ? "page" : undefined}
                  onClick={closePanel}
                >
                  <span className="workspace-nav-label">{item.label}</span>
                </a>
                <button
                  type="button"
                  className="workspace-nav-toggle"
                  data-module-toggle={item.value}
                  aria-label={(expandedValue === item.value ? "收起" : "展开") + item.label + "导航"}
                  aria-expanded={expandedValue === item.value}
                  aria-controls={panelId}
                  onClick={() => { if (expandedValue === item.value) closePanel(); else showPanel(item.value); }}
                >
                  <ChevronDown size={13} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          {searchButton}
        </div>
        <div className="workspace-nav-mobile-bar" inert={searchOpen}>
          <Popover.Root open={menuOpen} onOpenChange={changeMobileMenu}>
            <Popover.Trigger className="workspace-nav-disclosure" aria-label={"切换模块，当前为" + currentLabel}>
              <span>{currentLabel}</span>
              <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
            </Popover.Trigger>
            <Popover.Content
              className="workspace-nav-menu"
              aria-label="切换工作台模块"
              collisionPadding={12}
              onCloseAutoFocus={event => {
                if (searchOpen || document.activeElement?.closest("main:not([hidden])")) event.preventDefault();
              }}
            >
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
                      {views[item.value]?.length > 0 && (
                        <button
                          type="button"
                          className="workspace-nav-group-toggle"
                          aria-label={"查看" + item.label + "视图"}
                          data-mobile-toggle={item.value}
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
                        <ModuleLinks item={item} views={views[item.value]} currentHref={currentHref}
                          onNavigate={() => changeMobileMenu(false)}
                          onReturn={() => frameRef.current?.querySelector<HTMLButtonElement>('[data-mobile-toggle="' + item.value + '"]')?.focus()} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </Popover.Content>
          </Popover.Root>
          {searchButton}
        </div>
        <motion.div
          className="workspace-nav-shell"
          data-expanded={activePanel ? "" : undefined}
          style={frameSize.width ? { width, height, maxWidth: frameSize.openLimit } : undefined}
        >
          <div
            id={panelId}
            ref={panelRef}
            className="workspace-nav-panel"
            role="region"
            aria-label={searchOpen ? "导航搜索" : undefined}
            aria-labelledby={expandedValue ? id + "-module-" + expandedValue : undefined}
            aria-hidden={activePanel ? undefined : true}
            inert={!activePanel}
          >
            <AnimatePresence initial={false} mode="popLayout" custom={panel?.direction ?? 0}>
              {activePanel && (
                <motion.div
                  key={activePanel}
                  className={"workspace-nav-layer " + (searchOpen ? "workspace-nav-search-layer" : "workspace-nav-preview")}
                  style={{ "--workspace-nav-layer-width": activeWidth + "px" } as CSSProperties}
                  data-module-preview={expandedValue}
                  custom={panel?.direction ?? 0}
                  variants={reduced ? previewFade : searchOpen ? searchMotion : previewMotion}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={reduced ? { duration: .1 } : { duration: .22, ease: [...motionTokens.ease.enter] }}
                >
                  {searchOpen ? (
                    <WorkspaceNavigationSearch
                      id={id}
                      entries={searchEntries}
                      onClose={() => closeSearch(true)}
                      onNavigate={() => closeSearch(true)}
                    />
                  ) : expandedItem && (
                    <div className="workspace-nav-preview-scroll">
                      <ModuleLinks
                        item={expandedItem}
                        views={views[expandedItem.value]}
                        currentHref={currentHref}
                        onNavigate={() => { focusTrigger(expandedItem.value); closePanel(); }}
                        onReturn={() => focusTrigger(expandedItem.value)}
                      />
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      </div>
    </LayoutGroup>
  );
}

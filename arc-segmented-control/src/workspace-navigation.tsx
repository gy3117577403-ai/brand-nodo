// Reuses the link structure and motion presets from the MIT-licensed Arc SiteHeader adaptation.
// Copyright (c) 2026 Elia Kuratli. License in public/ARC-LICENSE.txt.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  ArrowRight, ChevronDown, CircleAlert, CircleCheck, ClipboardList,
  DraftingCompass, FileCheck2, FileText, FolderOpen, Hourglass, Inbox, Layers3,
  Package, RotateCcw, Search, Truck, UserRound
} from "lucide-react";
import { animate, AnimatePresence, LayoutGroup, motion, useIsPresent, useMotionValue, useReducedMotion } from "motion/react";
import { motionTokens } from "./arc/lib/motion-tokens";
import { WorkspaceNavigationSearch } from "./workspace-navigation-search";

const icons = {
  inbox: Inbox, personal: UserRound, return: RotateCcw, projects: Layers3,
  attention: CircleAlert, quote: FileText, approved: FileCheck2, waiting: Hourglass,
  technical: DraftingCompass, complete: CircleCheck, purchase: Package,
  delivery: Truck, overview: ClipboardList, project: FolderOpen
};

interface NavigationItem {
  value: string;
  label: string;
  href: string;
}

interface NavigationLink {
  label: string;
  href: string;
  description?: string;
  icon?: keyof typeof icons;
}

interface NavigationGroup {
  label: string;
  links: NavigationLink[];
}

interface NavigationFeature extends NavigationLink {
  status: string;
  tone: "green" | "blue" | "amber" | "gray";
  facts: { label: string; value: string; primary?: boolean }[];
  action: string;
}

interface NavigationPanel {
  groups: NavigationGroup[];
  feature?: NavigationFeature;
  width: number;
}

export type WorkspaceNavigationPanels = Record<string, NavigationPanel>;
export type WorkspaceNavigationSearchEntries = () => (NavigationLink & { group: string; keywords?: string })[];

interface WorkspaceNavigationProps {
  items: NavigationItem[];
  current: string;
  panels: WorkspaceNavigationPanels;
  getSearchEntries?: WorkspaceNavigationSearchEntries;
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

function FeaturedDestination({ item, feature, onNavigate }: {
  item: NavigationItem;
  feature: NavigationFeature;
  onNavigate: () => void;
}) {
  const id = useId();
  const Icon = icons[feature.icon ?? "project"];
  return (
    <a
      href={feature.href}
      className="workspace-nav-feature"
      data-preview-destination={item.value}
      aria-labelledby={id + "-action " + id + "-title"}
      onClick={onNavigate}
    >
      <div className="workspace-nav-feature-main">
        <div className="workspace-nav-feature-top">
          <span className="workspace-nav-feature-status" data-tone={feature.tone}>{feature.status}</span>
          <span className="workspace-nav-feature-icon"><Icon size={20} strokeWidth={1.55} aria-hidden="true" /></span>
        </div>
        <h2 id={id + "-title"}>{feature.label}</h2>
        {feature.description && <p>{feature.description}</p>}
      </div>
      <dl className="workspace-nav-feature-facts">
        {feature.facts.map(fact => (
          <div key={fact.label} data-primary={fact.primary || undefined}>
            <dt>{fact.label}</dt>
            <dd>{fact.value}</dd>
          </div>
        ))}
      </dl>
      <span id={id + "-action"} className="workspace-nav-feature-action">
        {feature.action}
        <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
      </span>
    </a>
  );
}

function ModuleLinks({ item, data, onNavigate, onReturn }: {
  item: NavigationItem;
  data?: NavigationPanel;
  onNavigate: () => void;
  onReturn?: () => void;
}) {
  const id = useId();
  const present = useIsPresent();
  const groups = data?.groups ?? [{ label: item.label, links: [{ label: "进入" + item.label, href: item.href }] }];

  return (
    <div
      className="workspace-nav-module-layout"
      data-featured={data?.feature ? "" : undefined}
      inert={!present}
      onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key === "ArrowUp" && onReturn && event.currentTarget.querySelector("a") === event.target) {
          event.preventDefault();
          event.stopPropagation();
          onReturn();
          return;
        }
        const next = moveFocus(event, "ArrowUp", "ArrowDown");
        if (next) {
          next.scrollIntoView({ block: "nearest", inline: "nearest" });
          event.stopPropagation();
        }
      }}
    >
      <div className="workspace-nav-groups">
        {groups.map((group, index) => {
          const labelId = id + "-group-" + index;
          return (
            <section className="workspace-nav-group" aria-labelledby={labelId} key={group.label}>
              <h2 id={labelId}>{group.label}</h2>
              <ul>
                {group.links.map(link => {
                  const Icon = icons[link.icon ?? "project"];
                  return (
                    <li key={link.href}>
                      <a
                        className="workspace-nav-destination"
                        href={link.href}
                        data-preview-destination={item.value}
                        onClick={onNavigate}
                      >
                        <span className="workspace-nav-destination-icon"><Icon size={17} strokeWidth={1.65} aria-hidden="true" /></span>
                        <span className="workspace-nav-destination-label">
                          <span>{link.label}</span>
                          {link.description && <small title={link.description}>{link.description}</small>}
                        </span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      {data?.feature && <FeaturedDestination item={item} feature={data.feature} onNavigate={onNavigate} />}
    </div>
  );
}

function searchResult(link: NavigationLink, group: string) {
  return { ...link, group, icon: icons[link.icon ?? "project"] };
}

export function WorkspaceNavigation({ items, current, panels, getSearchEntries }: WorkspaceNavigationProps) {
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
  const modulePanel = expandedItem && panels[expandedItem.value];
  const activePanel = searchOpen ? "search" : expandedValue;
  const requestedWidth = searchOpen ? 586 : modulePanel?.width ?? 540;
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
    const viewport = window.matchMedia("(max-width: 920px)");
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

  const featured = searchOpen ? items.flatMap(item => {
    const feature = panels[item.value]?.feature;
    return feature ? [searchResult(feature, item.label)] : [];
  }) : [];
  const searchEntries = searchOpen ? Array.from(new Map([
    ...items.map(item => searchResult({ ...item, icon: "overview" }, item.label)),
    ...items.flatMap(item => panels[item.value]?.groups.flatMap(group => group.links.map(link => searchResult(link, item.label))) ?? []),
    ...featured,
    ...(getSearchEntries?.() ?? []).map(entry => ({ ...searchResult(entry, entry.group), keywords: entry.keywords }))
  ].map(entry => [entry.href, entry])).values()) : [];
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
              onCloseAutoFocus={event => { if (searchOpen) event.preventDefault(); }}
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
                      {panels[item.value]?.groups.length > 0 && (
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
                        <ModuleLinks item={item} data={panels[item.value]} onNavigate={() => changeMobileMenu(false)} />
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
                      suggestions={featured}
                      onClose={() => closeSearch(true)}
                      onNavigate={() => closeSearch()}
                    />
                  ) : expandedItem && (
                    <div className="workspace-nav-preview-scroll">
                      <ModuleLinks
                        item={expandedItem}
                        data={modulePanel}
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

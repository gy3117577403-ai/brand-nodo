import { TaskCenter } from "./task-center";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent, MouseEvent } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  BookOpen, BookUser, BriefcaseBusiness, ChartColumn, Check, ChevronDown, CircleAlert, CircleCheck, ClipboardList, DraftingCompass, FileText,
  FilePlus2, FolderKanban, Headset, House, Hourglass, Inbox, Layers3, Package, PanelLeft, Plus, ReceiptText, Search, Truck, UserPlus, UserRound, Wrench
} from "lucide-react";
import { WorkspaceNavigationSearch } from "./workspace-navigation-search";
import { WorkspaceTools, type WorkspaceToolsOptions } from "./workspace-header";
import { workspaceLogin } from "./preview-account-switch";
import { moveSelection } from "./workspace-motion";
import "./workspace-navigation.css";

const icons = {
  inbox: Inbox, personal: UserRound, projects: Layers3, contacts: BookUser,
  attention: CircleAlert, quote: FileText, waiting: Hourglass, delivery: Truck, overview: ClipboardList,
  technical: DraftingCompass, complete: CircleCheck, purchase: Package,
};

const moduleIcons: Record<string, typeof House> = {
  create: Plus, dashboard: House, customers: BookUser, reports: ChartColumn, all: FolderKanban, sales: FileText, orders: ClipboardList,
  models: DraftingCompass, knowledge: BookOpen, prices: Package, buy: Truck,
  newQuote: FilePlus2, newCustomer: UserPlus, newOpportunity: ClipboardList, contracts: FileText, finance: ReceiptText, complaints: Headset,
};

const workspaces = [
  { key: "sales", label: "销售工作台", href: "/", Icon: BriefcaseBusiness },
  { key: "engineering", label: "技术工作台", href: "/project-workbench.html?workspace=engineering", Icon: Wrench },
];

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
  host: HTMLElement;
  items: NavigationItem[];
  current: string;
  currentChildHref: string | null;
  dashboardHref: string;
  views: WorkspaceNavigationViews;
  tools?: WorkspaceToolsOptions;
  flat?: boolean;
}

const narrowQuery = "(max-width: 780px)";
const storageKey = "brand-nodo.sidebar.collapsed";

function subscribeToWidth(change: () => void) {
  const media = window.matchMedia(narrowQuery);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}

function readCollapsed() {
  try {
    return localStorage.getItem(storageKey) === "true";
  } catch {
    return false;
  }
}

function plainNavigation(event: MouseEvent<HTMLAnchorElement>) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

export function WorkspaceNavigation({ host, items, current, currentChildHref, dashboardHref, views, tools, flat }: WorkspaceNavigationProps) {
  const id = useId();
  const compact = useSyncExternalStore(subscribeToWidth, () => window.matchMedia(narrowQuery).matches);
  const explicitChild = views[current]?.find(link => link.href === currentChildHref)?.href;
  const [desktopCollapsed, setDesktopCollapsed] = useState(readCollapsed);
  const [reading, setReading] = useState(false);
  const [readerOpen, setReaderOpen] = useState(false);
  useEffect(() => {
    const media=window.matchMedia("(max-width: 1640px)");
    const measure=()=>{
      const active=media.matches && !!document.querySelector("#sales-record .sel-viewer[data-has-drawing]");
      setReading(active);
      if (!active) setReaderOpen(false);
    };
    measure();
    media.addEventListener("change",measure);
    window.addEventListener("nodo:reading-drawing",measure);
    return ()=>{
      media.removeEventListener("change",measure);
      window.removeEventListener("nodo:reading-drawing",measure);
    };
  },[]);
  const [narrowOpen, setNarrowOpen] = useState(false);
  const [expanded, setExpanded] = useState<string[]>(() => explicitChild ? [current] : []);
  const [searchOpen, setSearchOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const requestedFocus = useRef<string | null>(null);
  const collapsed = compact ? !narrowOpen : reading ? !readerOpen : desktopCollapsed;
  const compactSheet = compact && narrowOpen;
  const previousLink = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const link = host.querySelector<HTMLElement>('.workspace-rail-child[aria-current="page"]');
    const marker = link?.querySelector<HTMLElement>(".workspace-rail-highlight");
    if (marker && previousLink.current !== link) moveSelection(marker, previousLink.current);
    previousLink.current = link;
  }, [host, current, explicitChild, expanded, collapsed]);

  useLayoutEffect(() => {
    host.toggleAttribute("data-collapsed", collapsed);
    if (!collapsed && requestedFocus.current) {
      const link = host.querySelector<HTMLElement>('[data-rail-module="' + requestedFocus.current + '"] .workspace-rail-child');
      requestedFocus.current = null;
      link?.focus({ preventScroll: true });
    }
  }, [host, collapsed]);

  useLayoutEffect(() => {
    setExpanded(explicitChild ? [current] : []);
  }, [current, explicitChild]);

  useEffect(() => {
    if (!compact) setNarrowOpen(false);
  }, [compact]);

  function setCollapsed(next: boolean) {
    if (compact) {
      setNarrowOpen(!next);
    } else if (reading) {
      setReaderOpen(!next);
    } else {
      setDesktopCollapsed(next);
      try { localStorage.setItem(storageKey, String(next)); } catch {
        // The control still works for the current page without browser storage.
      }
    }
  }

  useEffect(() => {
    function onShortcut(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === "Escape" && compactSheet && !searchOpen &&
          !host.querySelector('.workspace-rail-tools button[aria-expanded="true"]') &&
          (event.target === document.body || (event.target instanceof Node && host.contains(event.target)))) {
        event.preventDefault();
        setNarrowOpen(false);
        toggle.current?.focus({ preventScroll: true });
        return;
      }
      if (event.key !== "[" || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
          event.repeat || searchOpen) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable ||
          target.closest("input, textarea, select, [role=menu], [role=dialog], dialog"))) return;
      if (document.querySelector("dialog[open], [aria-modal=true]")) return;
      event.preventDefault();
      setCollapsed(!collapsed);
      if (host.contains(document.activeElement)) toggle.current?.focus();
    }
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, [host, compact, compactSheet, collapsed, searchOpen]);

  function toggleGroup(value: string, open?: boolean) {
    setExpanded(groups => (open ?? !groups.includes(value))
      ? [...new Set([...groups, value])]
      : groups.filter(group => group !== value));
  }

  function onGroupClick(value: string) {
    toggleGroup(value, collapsed ? true : undefined);
    if (collapsed) setCollapsed(false);
  }

  function revealGroup(value: string) {
    requestedFocus.current = value;
    toggleGroup(value, true);
    setCollapsed(false);
  }

  function dismissCompact(restoreFocus = false) {
    setNarrowOpen(false);
    if (restoreFocus) toggle.current?.focus({ preventScroll: true });
  }

  function onNavigationKeys(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !(event.target instanceof HTMLElement)) return;
    const module = event.target.closest<HTMLElement>("[data-rail-module]");
    const value = module?.dataset.railModule;
    if (module && value && module.querySelector(".workspace-rail-subtree") &&
        event.key === "ArrowRight" && event.target.matches("[data-workspace-view]")) {
      event.preventDefault();
      if (collapsed) revealGroup(value);
      else {
        toggleGroup(value, true);
        requestAnimationFrame(() => module.querySelector<HTMLElement>(".workspace-rail-child")?.focus());
      }
      return;
    }
    if (module && value && event.key === "ArrowLeft" && event.target.matches(".workspace-rail-child")) {
      event.preventDefault();
      toggleGroup(value, false);
      module.querySelector<HTMLElement>("[data-workspace-view]")?.focus();
      return;
    }
    const links = [...event.currentTarget.querySelectorAll<HTMLElement>(".workspace-nav-item, .workspace-rail-child")]
      .filter(link => !link.closest("[inert]"));
    const index = links.indexOf(event.target);
    if (index < 0) return;
    const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: links.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    links[Math.min(links.length - 1, Math.max(0, next))]?.focus();
  }

  const entries = Array.from(new Map(items.flatMap(item => {
    const children = views[item.value];
    if (!children?.length) {
      const { label, href } = item;
      return [[href, { label, href, group: "", icon: moduleIcons[item.value] ?? ClipboardList }] as const];
    }
    return children.map(link => [link.href, { ...link, group: item.label, icon: icons[link.icon] }] as const);
  })).values());

  function onRouteClick(event: MouseEvent<HTMLAnchorElement>) {
    if (plainNavigation(event) && compactSheet) dismissCompact(true);
  }

  function onModuleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (!plainNavigation(event)) return;
    setExpanded([]);
    onRouteClick(event);
  }

  const workbench = items.find(item => item.value === "dashboard");
  const businessModules = items.filter(item => item.value !== "dashboard");
  const currentWorkspace = document.documentElement.dataset.workspaceRole === "engineering" ? "engineering" : "sales";

  function renderModule(item: NavigationItem) {
    const Icon = moduleIcons[item.value] ?? ClipboardList;
    const children = views[item.value] ?? [];
    const hasChildren = children.some(link => link.href !== item.href);
    const open = !collapsed && expanded.includes(item.value) && hasChildren;
    const active = current === item.value;
    const childActive = active && open && children.some(link => link.href === explicitChild);
    const primaryActive = active && !childActive;
    const groupId = id + "-" + item.value;
    const rowProps = {
      className: "workspace-nav-item",
      "data-workspace-view": item.value,
      title: collapsed ? item.label : undefined,
      "aria-label": item.label,
      "aria-current": primaryActive ? "page" as const : undefined,
    };
    const label = <>
      <Icon size={15} strokeWidth={1.65} aria-hidden="true" />
      <span className="workspace-nav-label">{item.label}</span>
    </>;

    return (
      <li key={item.value} data-rail-module={item.value}>
        <div className="workspace-rail-module" data-current={primaryActive ? "" : undefined}>
          {hasChildren ? (
            <button {...rowProps} type="button" aria-controls={groupId} aria-expanded={open} onClick={() => onGroupClick(item.value)}>
              {label}
              {!collapsed && <ChevronDown className="workspace-rail-chevron" size={12} strokeWidth={1.65} aria-hidden="true" />}
            </button>
          ) : <a {...rowProps} href={item.href} onClick={onModuleClick}>{label}</a>}
        </div>
        {hasChildren && <div className="workspace-rail-subtree" id={groupId} data-open={open ? "" : undefined} inert={!open}>
          <ul className="workspace-rail-subitems" aria-label={item.label + "入口"}>
            {children.map(child => (
              <li key={child.href}>
                <a className="workspace-rail-child" href={child.href}
                  aria-current={childActive && child.href === explicitChild ? "page" : undefined}
                  onClick={event => {
                    if (item.value === "create" && plainNavigation(event)) {
                      if (!compactSheet) event.currentTarget.closest("[data-rail-module]")
                        ?.querySelector<HTMLElement>("[data-workspace-view]")?.focus({ preventScroll: true });
                      toggleGroup(item.value, false);
                    }
                    onRouteClick(event);
                  }}>
                  {childActive && child.href === explicitChild && <span aria-hidden="true" className="workspace-rail-highlight" />}
                  {child.label}
                </a>
              </li>
            ))}
          </ul>
        </div>}
      </li>
    );
  }

  return (
    <>
      {compactSheet && <div className="workspace-rail-scrim" aria-hidden="true" onClick={() => dismissCompact(true)} />}
      <div className="workspace-rail-heading">
        <div className="workspace-rail-brand-row">
          <a className="workspace-brand" href={dashboardHref} aria-label="NODO，返回工作台" onClick={onModuleClick}>
            <span className="workspace-brand-name">NODO</span>
          </a>
          <TaskCenter />
          <button ref={toggle} type="button" className="workspace-rail-toggle"
            aria-label={collapsed ? "展开侧栏" : "收起侧栏"} title={collapsed ? "展开侧栏" : "收起侧栏"}
            aria-expanded={!collapsed} aria-controls="workspace-navigation"
            onClick={() => setCollapsed(!collapsed)}>
            <PanelLeft size={16} strokeWidth={1.65} aria-hidden="true" />
          </button>
        </div>
        {tools && <Popover.Root open={searchOpen} onOpenChange={setSearchOpen}>
          <Popover.Trigger className="workspace-rail-search-trigger" aria-label="导航搜索" title="搜索视图">
            <Search size={15} strokeWidth={1.65} aria-hidden="true" />
            <span className="workspace-rail-label">搜索视图</span>
          </Popover.Trigger>
          <Popover.Content side={compact ? "bottom" : "right"} align="start" sideOffset={12} collisionPadding={12}
            className="workspace-rail-search-panel" aria-label="导航搜索" onOpenAutoFocus={event => event.preventDefault()}>
            <WorkspaceNavigationSearch id={id} entries={entries} onClose={() => setSearchOpen(false)} onNavigate={event => {
              if (!plainNavigation(event)) return;
              setSearchOpen(false);
              onRouteClick(event);
            }} />
          </Popover.Content>
        </Popover.Root>}
      </div>

      <nav id="workspace-navigation" className="workspace-nav" aria-label="工作台模块" onKeyDown={onNavigationKeys}>
        {flat ? <ul className="workspace-rail-list">{items.map(renderModule)}</ul> : <>
          {workbench && <ul className="workspace-rail-list">{renderModule(workbench)}</ul>}
          {businessModules.length > 0 && (
            <div className="workspace-rail-business" role="group" aria-label="业务模块">
              <p className="workspace-rail-section-label" aria-hidden="true">业务模块</p>
              <ul className="workspace-rail-list">{businessModules.map(renderModule)}</ul>
            </div>
          )}
        </>}
        {workspaceLogin()?.role === "admin" && (
          <ul className="workspace-rail-list workspace-rail-switches" aria-label="切换工作台">
            {workspaces.map(({ key, label, href, Icon }) => (
              <li key={key} className="workspace-rail-module">
                <a className="workspace-nav-item" data-workspace-switch={key} href={href}
                  aria-label={label} title={collapsed ? label : undefined}
                  aria-current={currentWorkspace === key ? "true" : undefined}>
                  <Icon size={15} strokeWidth={1.65} aria-hidden="true" />
                  <span className="workspace-nav-label">{label}</span>
                  {currentWorkspace === key && !collapsed && <Check size={14} aria-hidden="true" />}
                </a>
              </li>
            ))}
          </ul>
        )}
      </nav>

      {tools && <WorkspaceTools {...tools} collapsed={collapsed} compact={compact} />}
    </>
  );
}

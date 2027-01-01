import { TaskCenter } from "./task-center";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent, MouseEvent, ReactNode, ReactElement } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tooltip from "@radix-ui/react-tooltip";
import * as Popover from "@radix-ui/react-popover";
import {
  Boxes, ChevronRight, Pin, Settings2, SlidersHorizontal, BookOpen, BookUser, BriefcaseBusiness, ChartColumn, Check, ChevronDown, CircleAlert, CircleCheck, ClipboardList, DraftingCompass, FileText,
  FilePlus2, FolderKanban, Headset, House, Hourglass, Inbox, Layers3, Package, PanelLeft, Plus, ReceiptText, Search, Truck, UserPlus, UserRound, Wrench
} from "lucide-react";
import { cabinetHint, locationKey, remember, savedList, station, stationHref, useRailSize } from "./workspace-rail-state";
import { RailShortcuts, onMenuKeys, useShortcuts } from "./workspace-shortcuts";
import { WorkspaceNavigationSearch, type NavigationSearchResult as Entry } from "./workspace-navigation-search";
import { WorkspaceTools, type WorkspaceToolsOptions } from "./workspace-header";
import { workspaceLogin } from "./preview-account-switch";
import { moveSelection } from "./workspace-motion";
import "./workspace-navigation.css";

const icons = {
  inbox: Inbox, personal: UserRound, projects: Layers3, contacts: BookUser,
  attention: CircleAlert, quote: FileText, waiting: Hourglass, delivery: Truck, overview: ClipboardList,
  complaints: Headset, technical: DraftingCompass, complete: CircleCheck, purchase: Package,
};

const moduleIcons: Record<string, typeof House> = {
  quality: ClipboardList, staff: BookUser, eng: Wrench, create: Plus, dashboard: House, customers: BookUser, reports: ChartColumn, all: FolderKanban, sales: FileText, orders: ClipboardList,
  models: DraftingCompass, knowledge: BookOpen, prices: Package, buy: Truck,
  newQuote: FilePlus2, newCustomer: UserPlus, newOpportunity: ClipboardList, contracts: FileText, finance: ReceiptText, complaints: Headset,
};

const workspaces = [
  { key: "sales", label: "销售工作台", href: "/", Icon: BriefcaseBusiness },
  { key: "engineering", label: "技术工作台", href: "/project-workbench.html?workspace=engineering", Icon: Wrench },
] as const;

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

function plainNavigation(event: MouseEvent<HTMLAnchorElement>) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

function observeCabinet(change: () => void) {
  function update(event: Event) {
    const scope = (event as CustomEvent<unknown>).detail;
    if (typeof scope !== "string" || !/^[\w.* -]{0,52}$/.test(scope)) return;
    remember("cabinet", scope);
    change();
  }
  window.addEventListener("nodo:cabinet-scope", update);
  return () => window.removeEventListener("nodo:cabinet-scope", update);
}

function railEntries(items: NavigationItem[], views: WorkspaceNavigationViews, role: string, cabinet: string) {
  const destinations = new Map<string, Entry>();
  function add(entry: Entry) {
    if (!destinations.has(entry.key)) destinations.set(entry.key, entry);
  }
  for (const item of items) {
    const children = views[item.value] ?? [];
    if (!children.length || item.value === "dashboard") add({ key: item.value, label: item.label, href: item.href,
      group: "", icon: moduleIcons[item.value] ?? ClipboardList });
    for (const link of children) {
      const url = new URL(link.href, location.href);
      const params = url.searchParams;
      if (params.get("view") === "prices" && !params.has("library") && cabinet) params.set("cabinet",cabinet);
      const key = params.get("library") || (link.label === "客诉处理" ? "complaintQueue"
        : link.label === "3D 模型配置" ? "models" : item.value + "/" + link.label);
      add({ key, label: link.label, href: url.href, action: item.value === "create",
        group: item.label, icon: icons[link.icon] ?? ClipboardList });
      if (params.get("view") !== "prices" || params.has("library")) continue;
      // All shared destinations below have corresponding tabs in PriceLibrary.
      const common: [string, string, typeof House][] = [
        ["materials","物料总库",Boxes],["series","选型基础库",Layers3],
        ["standards","标准配置库",ClipboardList],["packaging","包装价格",Package],["freight","运费单价",Truck]
      ];
      if (role === "admin" || role === "engineering") common.push(["mount-rules","装配规则库",SlidersHorizontal]);
      if (role === "admin" || role === "sales") common.push(["quotes","柜体面价",ReceiptText]);
      for (const [id,label,icon] of common) {
        const target = new URL(url);
        target.searchParams.set("library",id);
        if (id !== "materials") target.searchParams.delete("cabinet");
        add({key:id,label,icon,href:target.href,group:"价格库"});
      }
    }
  }
  const home = destinations.get("dashboard");
  if (home && items.some(item => item.value === "create") && views.create?.length) {
    const target = new URL(home.href, location.href);
    target.searchParams.set("view","dashboard");
    target.searchParams.set("todo","quote");
    target.hash = "home-workbench-todos";
    add({key:"quoteQueue", label:"销售报价", group:"待报价", href:target.href, icon:FileText});
  }
  return [...destinations.values()];
}

function currentKey(entries: Entry[], current: string, child: string | undefined, route: string) {
  if (entries.some(entry => entry.key === route)) return route;
  return entries.find(entry => entry.href === child)?.key ?? current;
}

export function WorkspaceNavigation({ host, items, current, currentChildHref, dashboardHref, views, tools }: WorkspaceNavigationProps) {
  const id = useId();
  const account = workspaceLogin();
  const admin = account?.role === "admin";
  const side = station();
  const desk = workspaces.find(w => w.key === side)!;
  const route = locationKey();
  const cabinet = useSyncExternalStore(observeCabinet, cabinetHint);
  const entries = railEntries(items, views, account?.role || "", cabinet);
  const explicitChild = views[current]?.find(link => link.href === currentChildHref)?.href;
  const here = currentKey(entries, current, explicitChild, route);
  const create = entries.filter(item => item.action);
  const shortcuts = useShortcuts(entries, here);
  const {compact, collapsed, floating, hover, changeHover, resize, dismiss} = useRailSize(host,
    ["knowledge","prices","models"].includes(current) || !!document.querySelector("#sales-record:not([hidden])"));
  const [expanded, setExpanded] = useState(() => savedList("groups", explicitChild ? [current] : []));
  const [popup, open] = useState("");
  const [context, setContext] = useState<{key:string; x:number; y:number}>();
  const [search, setSearch] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const previousLink = useRef<HTMLElement | null>(null);
  const compactSheet = compact && !collapsed;
  const pinnedActive = !!tools && !collapsed && shortcuts.visible.includes(here) &&
    !(current === here && items.some(i => i.value === current)) &&
    !(expanded.includes(current) && explicitChild && entries.some(e => e.href === explicitChild && e.key === here));

  useLayoutEffect(() => {
    const link = host.querySelector<HTMLElement>('.workspace-rail-child[aria-current="page"]');
    const marker = link?.querySelector<HTMLElement>(".workspace-rail-highlight");
    if (marker && previousLink.current !== link) moveSelection(marker, previousLink.current);
    previousLink.current = link;
  }, [host, current, explicitChild, expanded, collapsed, pinnedActive]);

  useEffect(() => {
    if (!document.documentElement.dataset.preview && route) remember("last", route);
  }, [route]);
  useEffect(() => { remember("groups", expanded); }, [expanded]);
  useEffect(() => { open(""); setContext(undefined); }, [collapsed, current, route]);

  function toggleGroup(value: string, next?: boolean) {
    setExpanded(old => (next ?? !old.includes(value)) ? [...new Set([...old, value])] : old.filter(v => v !== value));
  }
  function closeMenus() {
    open(""); setContext(undefined); shortcuts.manage(false); setSearch(false);
  }
  function fold() {
    closeMenus();
    resize(floating ? false : !collapsed);
    if (host.contains(document.activeElement)) toggle.current?.focus({preventScroll:true});
  }
  function navigate(event: MouseEvent<HTMLAnchorElement>) {
    if (!plainNavigation(event)) return;
    closeMenus();
    dismiss();
    if (compactSheet) toggle.current?.focus({preventScroll:true});
  }

  useEffect(() => {
    function onShortcut(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (search || popup || shortcuts.managing || context || document.querySelector(
        'dialog[open], [aria-modal=true], [role=dialog][data-state=open], [role=menu][data-state=open], .ol-panel, .ol-drawer')) return;
      if (event.key === "Escape" && (compactSheet || floating) &&
          (target === document.body || (target instanceof Node && host.contains(target)))) {
        event.preventDefault(); dismiss(); toggle.current?.focus({preventScroll:true});
        return;
      }
      if (target instanceof HTMLElement && (target.isContentEditable ||
          target.closest("input,textarea,select,[role=combobox],[role=menu],[role=dialog],dialog,canvas,[role=textbox]"))) return;
      if (tools && event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault(); setSearch(true);
      } else if (event.key === "[" && !event.ctrlKey && !event.metaKey) {
        event.preventDefault(); fold();
      }
    }
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  });

  function onNavigationKeys(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        !(event.target instanceof HTMLElement) || event.target.closest(".workspace-rail-popup")) return;
    const module = event.target.closest<HTMLElement>("[data-rail-module]");
    const value = module?.dataset.railModule;
    if (module && value && event.key === "ArrowRight" && event.target.matches("[aria-expanded]")) {
      event.preventDefault();
      if (collapsed) open(value);
      else {
        toggleGroup(value, true);
        requestAnimationFrame(() => module.querySelector<HTMLElement>(".workspace-rail-child")?.focus());
      }
      return;
    }
    if (module && value && event.key === "ArrowLeft") {
      event.preventDefault();
      toggleGroup(value, false);
      module.querySelector<HTMLElement>("[data-workspace-view]")?.focus();
      return;
    }
    const links = [...event.currentTarget.querySelectorAll<HTMLElement>(
      ".workspace-nav-item,.workspace-rail-child,.workspace-rail-pin,.workspace-pin-manager,.workspace-pin-more")]
      .filter(link => !link.closest("[inert]"));
    const index = links.indexOf(event.target);
    if (index < 0) return;
    const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: links.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    links[Math.min(links.length - 1, Math.max(0, next))]?.focus();
  }

  function pinContext(event: MouseEvent<HTMLElement>, key: string) {
    if (!tools || !shortcuts.available.has(key) || event.shiftKey) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    setContext({key, x:event.clientX || rect.right, y:event.clientY || rect.top});
  }

  function flyout(name: string, title: string, trigger: ReactElement, content: ReactNode, down = false) {
    return <Popover.Root open={popup === name} onOpenChange={next => open(old => next ? name : old === name ? "" : old)}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal container={host}>
        <Popover.Content aria-label={title} side={down && !collapsed ? "bottom" : "right"} align="start" sideOffset={8}
          collisionPadding={10} className="workspace-rail-popup" onKeyDown={event => {
            if (event.key === "ArrowLeft") { event.preventDefault(); open(""); }
            else onMenuKeys(event);
          }}>
          <div className="workspace-rail-caption">{title}</div>
          {content}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>;
  }

  function renderModule(item: NavigationItem) {
    const Icon = moduleIcons[item.value] ?? ClipboardList;
    const children = views[item.value] ?? [];
    const hasChildren = children.some(link => link.href !== item.href);
    const active = current === item.value && !pinnedActive;
    const shown = !collapsed && expanded.includes(item.value) && hasChildren;
    const selectedChild = active && shown && explicitChild;
    const primary = active && !selectedChild;
    const groupId = id + "-" + item.value;
    const rowProps = {
      className:"workspace-nav-item", "data-workspace-view":item.value, "aria-label":item.label,
      "aria-current":primary ? "page" as const : undefined,
    };
    const label = <><Icon size={16} strokeWidth={1.65} aria-hidden/><span className="workspace-nav-label">{item.label}</span></>;
    function childLink(child: NavigationLink, menu: boolean) {
      const match = entries.find(e => e.href === child.href) ?? entries.find(e => e.label === child.label && e.group === item.label);
      const key = match?.key ?? "";
      return <a key={child.href} className={menu ? "workspace-popup-item" : "workspace-rail-child"} href={match?.href ?? child.href}
        onContextMenu={e => pinContext(e, key)} onClick={navigate}
        aria-current={(menu ? active && child.href === explicitChild : selectedChild === child.href) ? "page" : undefined}>
        {!menu && selectedChild === child.href && <span aria-hidden="true" className="workspace-rail-highlight"/>}
        {child.label}
      </a>;
    }
    const control = !hasChildren
      ? <a {...rowProps} href={item.href} onContextMenu={e => pinContext(e, item.value)} onClick={navigate}>{label}</a>
      : collapsed ? flyout(item.value, item.label, <button {...rowProps} type="button">{label}</button>,
          children.map(child => childLink(child, true)))
        : <button {...rowProps} type="button" aria-controls={groupId} aria-expanded={shown} onClick={() => toggleGroup(item.value)}>
          {label}<ChevronRight className="workspace-rail-chevron" size={13} aria-hidden/>
        </button>;
    return <li key={item.value} data-rail-module={item.value}>
      <div className="workspace-rail-module" data-current={primary ? "" : undefined}>
        {collapsed ? <Tooltip.Root><Tooltip.Trigger asChild><div>{control}</div></Tooltip.Trigger>
          <Tooltip.Portal container={host}><Tooltip.Content side="right" sideOffset={10} className="workspace-rail-hint">{item.label}</Tooltip.Content></Tooltip.Portal>
        </Tooltip.Root> : control}
      </div>
      {hasChildren && !collapsed && <div className="workspace-rail-subtree" id={groupId} data-open={shown ? "" : undefined} inert={!shown}>
        <ul className="workspace-rail-subitems" aria-label={item.label + "入口"}>
          {children.map(child => <li key={child.href}>{childLink(child,false)}</li>)}
        </ul>
      </div>}
    </li>;
  }

  const badge = <><desk.Icon size={16} strokeWidth={1.65} aria-hidden/><span className="workspace-nav-label">{desk.label}</span></>;
  return <Tooltip.Provider delayDuration={250} skipDelayDuration={300}>
    <span className="workspace-rail-tail" aria-hidden/>
    {compactSheet && <div className="workspace-rail-scrim" aria-hidden="true" onClick={() => { dismiss(); toggle.current?.focus(); }}/>}
    <div className="workspace-rail-heading">
      <div className="workspace-rail-brand-row">
        <a className="workspace-brand" href={dashboardHref} aria-label="NODO，返回工作台" onClick={navigate}>
          <span className="workspace-brand-name">NODO</span>
        </a>
        <TaskCenter/>
        <button ref={toggle} type="button" className="workspace-rail-toggle"
          aria-label={floating ? "固定展开侧栏" : collapsed ? "展开侧栏" : "收起侧栏"}
          title={(floating ? "固定展开侧栏" : collapsed ? "展开侧栏" : "收起侧栏") + "  ["}
          aria-expanded={!collapsed} aria-controls="workspace-navigation" onClick={fold}>
          <PanelLeft size={16} strokeWidth={1.65} aria-hidden/>
        </button>
      </div>
      {admin ? flyout("station","切换工作台",
        <button className="workspace-station" type="button" aria-label={"切换工作台，当前" + desk.label} title={desk.label}>
          {badge}<ChevronDown className="workspace-rail-chevron" size={13} aria-hidden/>
        </button>,
        workspaces.map(({ key, label, href, Icon }) =>
          <a key={key} href={stationHref(key,href)} className="workspace-popup-item" data-workspace-switch={key}
            onClick={event => {
              if (!plainNavigation(event)) return;
              if (key === side) event.preventDefault();
              open("");
            }} aria-current={side === key ? "true" : undefined}>
            <Icon size={16} strokeWidth={1.65} aria-hidden/>{label}{side === key && <Check size={14}/>}
          </a>), true)
        : <div className="workspace-station" title={desk.label}>{badge}</div>}
      <div className="workspace-rail-quick">
        {tools && <Dialog.Root open={search} onOpenChange={setSearch}>
          <Dialog.Trigger className="workspace-rail-search-trigger" aria-label="搜索功能" title="搜索功能  Ctrl K">
            <Search size={15} strokeWidth={1.65} aria-hidden/><span className="workspace-rail-label">搜索功能</span>
          </Dialog.Trigger>
          <Dialog.Portal container={host}>
            <Dialog.Overlay className="workspace-search-scrim"/>
            <Dialog.Content className="workspace-rail-search-panel" aria-describedby={undefined} onOpenAutoFocus={e => e.preventDefault()}>
              <Dialog.Title className="workspace-rail-status">搜索功能</Dialog.Title>
              <WorkspaceNavigationSearch id={id} entries={entries} recent={shortcuts.recent} pinned={shortcuts.pins}
                onClose={() => setSearch(false)} onNavigate={navigate}/>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>}
        {create.length > 0 && flyout("create","新建",
          <button type="button" data-workspace-view="create" className="workspace-rail-create" aria-label="新建" title="新建">
            <Plus size={16} strokeWidth={1.8}/><span className="workspace-rail-label">新建</span>
          </button>,
          create.map(({icon: Icon, label, href}) =>
            <a key={href} href={href} className="workspace-popup-item" onClick={navigate}><Icon size={15}/>{label}</a>), true)}
      </div>
    </div>

    <nav id="workspace-navigation" className="workspace-nav" aria-label="工作台模块" onKeyDown={onNavigationKeys}>
      <ul className="workspace-rail-list">{items.filter(item => item.value !== "create" || !create.length).map(renderModule)}</ul>
      {tools && <RailShortcuts host={host} shortcuts={shortcuts} active={pinnedActive ? here : ""}
        collapsed={collapsed} hover={hover} setHover={changeHover} navigate={navigate}/>}
    </nav>

    {context && <Popover.Root open onOpenChange={v => { if (!v) setContext(undefined); }}>
      <Popover.Anchor virtualRef={{current:{getBoundingClientRect:()=>new DOMRect(context.x, context.y, 1, 1)}}}/>
      <Popover.Content sideOffset={4} align="start" collisionPadding={10} className="workspace-rail-popup" aria-label="常用操作"
        onKeyDown={onMenuKeys}>
        <button className="workspace-popup-item" onClick={() => { shortcuts.toggle(context.key); setContext(undefined); }}>
          <Pin size={14}/>{shortcuts.pins.includes(context.key) ? "从常用移除" : "固定到常用"}
        </button>
        <button className="workspace-popup-item" onClick={() => { setContext(undefined); shortcuts.manage(true); }}>
          <Settings2 size={14}/>管理常用入口
        </button>
      </Popover.Content>
    </Popover.Root>}
    {tools && <WorkspaceTools {...tools} collapsed={collapsed} compact={compact} managePins={() => shortcuts.manage(true)}/>}
  </Tooltip.Provider>;
}

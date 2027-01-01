import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DragEvent, KeyboardEvent, MouseEvent } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ArrowDown, ArrowUp, Check, ChevronDown, GripVertical, Pin, PinOff, Settings2, Star } from "lucide-react";
import type { NavigationSearchResult as Entry } from "./workspace-navigation-search";
import { remember, savedList, station } from "./workspace-rail-state";

export function useShortcuts(entries: Entry[], here: string) {
  const [favorites, save] = useState(() => savedList("pins", station() === "sales"
    ? ["materials","standards","quoteQueue"] : ["materials","mount-rules","models"]));
  const [history, setHistory] = useState(() => savedList("recent"));
  const [managing, manage] = useState(false);
  const [all, showAll] = useState(false);
  const [notice, announce] = useState("");
  const available = new Map(entries.filter(item => !item.action).map(item => [item.key, item]));
  const pins = favorites.filter(k => available.has(k));
  const recent = history.filter(k => available.has(k)).slice(0, 6);
  const visible = all ? pins : pins.slice(0, 5);

  useEffect(() => {
    if (!here || !available.has(here)) return;
    const next = [here, ...recent.filter(k => k !== here)].slice(0, 6);
    remember("recent", next);
    setHistory(next);
  }, [here]);
  function update(keys: string[], message: string) {
    remember("pins", keys);
    save(keys);
    announce(message);
  }
  function toggle(key: string) {
    const item = available.get(key);
    if (!item) return;
    const remove = pins.includes(key);
    update(remove ? pins.filter(k => k !== key) : [...pins, key], item.label + (remove ? "已从常用移除" : "已固定到常用"));
    if (!remove && pins.length >= 5) showAll(true);
  }
  function move(key: string, index: number) {
    const start = pins.indexOf(key);
    if (start < 0 || index < 0 || index >= pins.length || index === start) return;
    const next = pins.slice();
    next.splice(start, 1);
    next.splice(index, 0, key);
    update(next, available.get(key)!.label + "已移到第 " + (index + 1) + " 位");
  }
  return {available, recent, pins, visible, managing, manage, all, showAll, toggle, move, notice};
}

export type Shortcuts = ReturnType<typeof useShortcuts>;
export type Navigate = (event: MouseEvent<HTMLAnchorElement>) => void;
export function onMenuKeys(event: KeyboardEvent<HTMLElement>) {
  if (!["ArrowUp","ArrowDown","Home","End"].includes(event.key)) return;
  const links = [...event.currentTarget.querySelectorAll<HTMLElement>('a,button:not([disabled])')];
  if (!links.length) return;
  const index = links.indexOf(event.target as HTMLElement);
  const next = event.key === "Home" ? 0 : event.key === "End" ? links.length - 1
    : (index + (event.key === "ArrowUp" ? -1 : 1) + links.length) % links.length;
  event.preventDefault();
  event.stopPropagation();
  links[next]?.focus();
}

export function RailShortcuts({ host, shortcuts, active, collapsed, hover, setHover, navigate }: {
  host: HTMLElement; shortcuts: Shortcuts; active: string; collapsed: boolean; hover: boolean;
  setHover: (next: boolean) => void; navigate: Navigate;
}) {
  const { pins, visible, managing, manage, all, showAll, toggle, move, available } = shortcuts;
  const dragging = useRef("");
  const [target, mark] = useState("");
  const rows = useRef(new Map<string, number>());
  const order = pins.join("|");
  useLayoutEffect(() => {
    const positions = new Map<string, number>();
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const node of host.querySelectorAll<HTMLElement>(".workspace-pin-row")) {
      const key = (node.closest(".workspace-pin-editor") ? "edit:" : "pin:") + node.dataset.key;
      const old = rows.current.get(key);
      positions.set(key, node.offsetTop);
      if (old === undefined || reduced || !node.animate || old === node.offsetTop) continue;
      node.animate([{ translate: "0 " + (old - node.offsetTop) + "px" }, { translate: "0 0" }],
        { duration: 160, easing: "cubic-bezier(.2,.78,.23,1)" });
    }
    rows.current = positions;
  }, [host, order, managing, all, collapsed]);
  const [selection, choose] = useState(false);
  useEffect(() => { if (!pins.length) choose(true); }, [pins.length]);
  function reorder(key: string, index: number) {
    return {
      draggable: true,
      onDragStart(event: DragEvent) {
        dragging.current = key;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", key);
      },
      onDragOver(event: DragEvent) {
        if (!dragging.current) return;
        event.preventDefault();
        mark(key);
      },
      onDrop(event: DragEvent) {
        if (!dragging.current) return;
        event.preventDefault();
        move(dragging.current, index);
        dragging.current = ""; mark("");
      },
      onDragEnd() { dragging.current = ""; mark(""); },
      "data-over": target === key || undefined
    };
  }
  const pinRow = (key: string, index: number, editing: boolean) => {
    const { href, label, icon: Icon } = available.get(key)!;
    return <div className="workspace-pin-row" key={key} data-key={key} {...reorder(key, index)}>
      {editing && <GripVertical size={13} aria-hidden />}
      <a href={href} data-rail-key={key} draggable={false} className="workspace-rail-pin"
        onContextMenu={e => { if (!e.shiftKey) { e.preventDefault(); manage(true); } }}
        aria-current={active === key && !editing ? "page" : undefined}
        title={key === "materials" && new URL(href).searchParams.get("cabinet")==="AE" ? "物料总库 · AE 箱" : label}
        onClick={navigate}>
        <Icon size={16} strokeWidth={1.65} aria-hidden/><span>{label}</span>
      </a>
      {editing && <>
        <button type="button" disabled={!index} aria-label={"上移" + label} onClick={() => move(key, index-1)}><ArrowUp size={14}/></button>
        <button type="button" disabled={index === pins.length-1} aria-label={"下移" + label} onClick={() => move(key, index+1)}><ArrowDown size={14}/></button>
      </>}
      <button type="button" className="workspace-unpin" aria-label={"取消固定" + label} title="取消固定" onClick={() => toggle(key)}><PinOff size={13}/></button>
    </div>;
  };
  return <section className="workspace-rail-pins" aria-label="常用入口">
    <div className="workspace-pin-heading">
      {!collapsed && <span>常用</span>}
      <Popover.Root open={managing} onOpenChange={v => { manage(v); choose(!pins.length); }}>
        <Popover.Trigger type="button" className="workspace-pin-manager" title="管理常用入口" aria-label="管理常用入口">
          {collapsed ? <Star size={16}/> : <Settings2 size={14}/>}
        </Popover.Trigger>
        <Popover.Portal container={host}>
          <Popover.Content side="right" sideOffset={12} align="start" collisionPadding={10}
            className="workspace-rail-popup workspace-pin-editor" aria-label="管理常用入口" onKeyDown={onMenuKeys}>
            <div className="workspace-popup-title"><strong>常用入口</strong>
              <button type="button" onClick={() => choose(!selection)}>{selection ? "完成" : "添加入口"}</button>
            </div>
            <div className="workspace-popup-scroll">
              {selection || !pins.length ? [...available].map(([key, {label, icon: Icon}]) =>
                <button key={key} type="button" className="workspace-popup-item" aria-pressed={pins.includes(key)} onClick={() => toggle(key)}>
                  <Icon size={15}/>{label}{pins.includes(key) && <Check size={14}/>}
                </button>) : pins.map((k, i) => pinRow(k, i, true))}
            </div>
            <button type="button" role="switch" aria-checked={hover} className="workspace-peek-setting" onClick={() => setHover(!hover)}>
              悬停展开侧栏<span aria-hidden="true"/>
            </button>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
    {!collapsed && visible.map((k, i) => pinRow(k, i, false))}
    {!collapsed && !pins.length && <button type="button" className="workspace-pin-more" onClick={() => manage(true)}><Pin size={13}/>添加常用入口</button>}
    {!collapsed && pins.length > 5 && <button type="button" className="workspace-pin-more" aria-expanded={all} onClick={() => showAll(!all)}>
      {all ? "收起" : "更多 " + (pins.length - 5)}<ChevronDown size={13}/>
    </button>}
    <span role="status" className="workspace-rail-status">{shortcuts.notice}</span>
  </section>;
}

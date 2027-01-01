import { useState, useSyncExternalStore, useEffect, useLayoutEffect, useRef } from "react";
import { workspaceLogin } from "./preview-account-switch";

export type Station = "sales" | "engineering";
export const station = (): Station => document.documentElement.dataset.workspaceRole === "engineering" ? "engineering" : "sales";

function key(side: Station, name: string) {
  const user = workspaceLogin();
  if (!user?.id || document.documentElement.dataset.preview === "frame") return "";
  return ["nodo.rail.2", encodeURIComponent(user.id), user.role, user.flowTrial?.prefix ?? "", side, name].join(":");
}

// Storage only holds presentation preferences and identifiers. Links always come
// from the current account's visible navigation tree or fixed landing pages.
export function recall(name: string, side = station()): unknown {
  try {
    const k = key(side, name);
    const store = name === "last" || name === "cabinet" ? sessionStorage : localStorage;
    if (k) return JSON.parse(store.getItem(k) ?? "null");
  } catch { /* Private browsing may disable storage. */ }
}

export function remember(name: string, value: unknown) {
  try {
    const k = key(station(), name);
    const store = name === "last" || name === "cabinet" ? sessionStorage : localStorage;
    if (k) store.setItem(k, JSON.stringify(value));
  } catch { /* In-memory state remains usable. */ }
}

export function savedList(name: string, fallback: string[] = []) {
  const value = recall(name);
  return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === "string"))] : fallback;
}

export function cabinetHint(side = station()) {
  const saved = recall("cabinet", side);
  if (saved === null && document.documentElement.dataset.preview !== "frame") return "AE";
  return typeof saved === "string" && /^[\w.* -]{1,52}$/.test(saved) ? saved : "";
}

const commonLibraries = ["materials", "standards", "series", "packaging", "freight"];
export function locationKey() {
  const params = new URLSearchParams(location.search);
  const view = params.get("view");
  if (view === "prices") {
    const library = params.get("library") || "materials";
    return [...commonLibraries, "mount-rules", "quotes"].includes(library) ? library : "materials";
  }
  if (view === "dashboard" && params.get("todo") === "quote") return "quoteQueue";
  if (view === "dashboard" && params.get("todo") === "complaint") return "complaintQueue";
  return view && ["dashboard","models","reports","order-sales","customers","document-templates","invoice-information"].includes(view)
    ? view : "";
}

// Only an existing admin switch can request a landing page in the other
// workspace. Never replay a record, task, create action or stored URL.
export function stationHref(side: Station, home: string) {
  const user = workspaceLogin();
  if (user?.role !== "admin" || user.flowTrial || side === station()) return home;
  const last = recall("last", side);
  if (typeof last !== "string") return home;
  const url = new URL(home, location.origin);
  const p = url.searchParams;
  if (commonLibraries.includes(last) || last === "quotes") {
    p.set("view", "prices");
    p.set("library", last);
    const cabinet = cabinetHint(side);
    if (last === "materials" && cabinet) p.set("cabinet", cabinet);
  } else if (side === "engineering" && ["models","reports"].includes(last)) {
    p.set("view", last);
  } else if (side === "sales" && ["customers","order-sales","document-templates","invoice-information"].includes(last)) {
    p.set("view", last);
    if (last === "customers") p.set("role", "sales");
  } else if (side === "sales" && last === "quoteQueue") {
    p.set("view", "dashboard");
    p.set("todo", "quote");
    url.hash = "home-workbench-todos";
  } else if (side === "sales" && last === "complaintQueue") {
    p.set("view", "dashboard");
    p.set("todo", "complaint");
  }
  return url.href;
}

const phone = "(max-width: 780px)";
const mouse = "(hover: hover) and (pointer: fine)";
const blocked = 'dialog[open], [aria-modal=true], [role=dialog][data-state=open], [role=menu][data-state=open], [role=listbox][data-state=open], .ol-panel, .ol-drawer';
export const railBusy = () => !!document.querySelector(blocked);

// These work surfaces change modes without a route change. Observe the mode
// indicators, never mutations in the table, WebGL canvas or document subtree.
function observeSpace(changed: () => void) {
  const media = matchMedia(phone);
  const observer = new MutationObserver(connect);
  function connect() {
    observer.disconnect();
    function watch(el: Element | null, attribute?: string, childList = false) {
      if (el) observer.observe(el, { childList, ...(attribute ? { attributeFilter:[attribute] } : {}) });
    }
    const record = document.getElementById("sales-record");
    const tech = document.getElementById("engineering-workspace");
    watch(record, "hidden");
    if (record && !record.hidden) {
      watch(record.querySelector(".sp-viewport"), "data-mode");
      watch(record.querySelector(".sp-place"), undefined, true);
    }
    watch(tech, "hidden", !!tech && !tech.hidden);
    if (tech && !tech.hidden) {
      const cabinet = tech.querySelector(".eng-cabinet");
      if (cabinet) {
        watch(cabinet, undefined, true);
        watch(cabinet.querySelector(".eng-cabinet-header"), undefined, true);
        watch(cabinet.querySelector(".eng-cabinet-tools"), "data-assembly");
        watch(cabinet.querySelector(".eng-cabinet-columns"), undefined, true);
        watch(cabinet.querySelector("#eng-cabinet-settings"), "data-structure");
      }
    }
    changed();
  }
  connect();
  media.addEventListener("change", changed);
  window.addEventListener("nodo:reading-drawing", connect);
  return () => {
    observer.disconnect();
    media.removeEventListener("change", changed);
    window.removeEventListener("nodo:reading-drawing", connect);
  };
}

function surface() {
  if (matchMedia(phone).matches) return "sheet";
  const record = document.getElementById("sales-record");
  if (record && !record.hidden) {
    if (record.querySelector('.sp-viewport:not([data-mode="drawing"])')) return "preview";
    return record.querySelector(".sel-viewer[data-has-drawing]") ? "drawing" : "selection";
  }
  const tech = document.getElementById("engineering-workspace");
  if (tech && !tech.hidden) {
    if (tech.querySelector(".eng-cabinet-tools[data-assembly], #eng-cabinet-settings[data-structure]")) return "assembly";
    if (tech.querySelector(".eng-cabinet-columns") && !tech.querySelector("#eng-cabinet-settings")) return "drawing";
  }
  return "";
}
const fullWidth = new Set([...commonLibraries, "mount-rules", "quotes", "prices", "models", "assembly", "preview", "selection", "drawing"]);

// A hover visit is scoped to this surface and never written to preferences.
export function useRailSize(host: HTMLElement, pageKey: string) {
  const mode = useSyncExternalStore(observeSpace, surface);
  const space = mode || pageKey || "dashboard";
  const compact = space === "sheet";
  const [overrides, setOverrides] = useState(() => {
    const saved = recall("spaces");
    return new Map<string, boolean>(saved && typeof saved === "object" && !Array.isArray(saved)
      ? Object.entries(saved).filter((pair): pair is [string, boolean] => typeof pair[1] === "boolean") : []);
  });
  const [sheet, setSheet] = useState(false);
  const [hover, setHover] = useState(() => recall("hover") !== false);
  const [peek, setPeek] = useState("");
  const folded = compact ? !sheet : overrides.get(space) ?? fullWidth.has(space);
  const floating = !compact && peek === space && folded;
  const collapsed = folded && !floating;
  const timer = useRef(0);
  const previous = useRef<{width: number; collapsed: boolean; space: string} | null>(null);
  const motions = useRef<Animation[]>([]);
  const lock = useRef(false);
  const exposure = useRef<{start:number; end:number; motion:Animation} | null>(null);

  function cancel() { if (timer.current) window.clearTimeout(timer.current); timer.current = 0; }
  function dismiss() { cancel(); setPeek(""); setSheet(false); }
  function resize(next?: boolean) {
    dismiss();
    lock.current = host.matches(":hover");
    if (compact) { setSheet(next === false); return; }
    const updated = new Map(overrides);
    if (next === undefined) updated.delete(space);
    else updated.set(space, next);
    setOverrides(updated);
    remember("spaces", Object.fromEntries(updated));
  }
  function changeHover(value: boolean) {
    cancel(); setHover(value); remember("hover", value);
  }
  useLayoutEffect(() => { dismiss(); lock.current = host.matches(":hover"); }, [space, pageKey, host]);
  useEffect(() => {
    if ((!hover && !peek) || compact || !folded || !matchMedia(mouse).matches) return;
    let edgeY = 0;
    let dragging = false;
    let holding = false;
    function occupied() {
      return dragging || holding || document.hidden || railBusy() ||
        !!host.querySelector('[data-state="open"], [aria-haspopup][aria-expanded="true"]');
    }
    function move(e: PointerEvent) {
      if (floating) { cancel(); return; }
      // Use a narrow, otherwise unused gutter. Passing over a collapsed icon,
      // aiming for the handle or coming back from a drag cannot open the rail.
      if (e.clientX > 14 && !e.buttons && !dragging) lock.current = false;
      if (e.pointerType !== "mouse" || e.buttons || e.clientX > 8 || lock.current || dragging || holding) {
        cancel(); return;
      }
      if (timer.current && Math.abs(e.clientY - edgeY) < 6) return;
      cancel();
      edgeY = e.clientY;
      timer.current = window.setTimeout(() => {
        cancel();
        if (!lock.current && host.matches(":hover") && !occupied() && !host.querySelector(":focus-visible")) setPeek(space);
      }, 220);
    }
    function leave() {
      cancel();
      if (!floating) return;
      timer.current = window.setTimeout(() => {
        cancel();
        if (!host.matches(":hover") && !host.querySelector(":focus-visible") && !occupied()) dismiss();
      }, 280);
    }
    function exit() { lock.current = false; leave(); }
    function press(e: PointerEvent) {
      holding = true;
      cancel();
      if (!floating || host.contains(e.target as Node) || railBusy() || host.querySelector('[data-state="open"]')) return;
      dismiss();
    }
    function release() {
      holding = false;
      if (!host.matches(":hover")) leave();
    }
    function start() { dragging = true; cancel(); }
    function end() { dragging = false; release(); }
    function interrupt() {
      dragging = false; holding = false; cancel();
      if (floating && !occupied()) dismiss();
    }
    function scroll() {
      cancel();
      if (!floating && host.matches(":hover")) lock.current = true;
      else if (floating && !host.matches(":hover")) leave();
    }
    const handlers = new AbortController();
    const opts = {signal:handlers.signal, capture:true};
    host.addEventListener("pointermove", move, opts);
    host.addEventListener("pointerleave", exit, {signal:handlers.signal});
    host.addEventListener("focusout", leave, opts);
    // Some Arc panels render outside the sidebar. Resume closing after a
    // panel has returned focus, even if the pointer hasn't moved again.
    const panels = floating ? new MutationObserver(() => { if (!host.matches(":hover")) leave(); }) : null;
    panels?.observe(host, {subtree:true, attributeFilter:["aria-expanded", "data-state"]});
    document.addEventListener("pointerdown", press, opts);
    document.addEventListener("pointerup", release, opts);
    document.addEventListener("pointercancel", end, opts);
    document.addEventListener("dragstart", start, opts);
    document.addEventListener("dragend", end, opts);
    document.addEventListener("wheel", scroll, {...opts, passive:true});
    window.addEventListener("blur", interrupt, {signal:handlers.signal});
    document.addEventListener("visibilitychange", interrupt, opts);
    return () => { cancel(); handlers.abort(); panels?.disconnect(); };
  }, [host, hover, compact, folded, floating, space, pageKey, peek]);

  useLayoutEffect(() => {
    const grid = host.parentElement!;
    const from = previous.current;
    host.toggleAttribute("data-collapsed", collapsed);
    host.toggleAttribute("data-floating", floating || (compact && !collapsed));
    const width = collapsed || floating || compact ? 52 : 192;
    previous.current = {width, collapsed, space};
    if (!from || from.space !== space) {
      exposure.current = null;
      motions.current.forEach(m => m.cancel());
      motions.current = [];
      return;
    }
    if (from.width === width && from.collapsed === collapsed) return;

    // Commit the grid width once. Move the existing surface from its previous
    // visual origin, including a partially completed reverse transition.
    const page = grid.querySelector<HTMLElement>(":scope > main:not([hidden])");
    const running = motions.current.find(m => m.id === "rail-content" && m.playState === "running");
    const offset = running && page ? parseFloat(getComputedStyle(page).translate) || 0 : 0;
    const last = exposure.current;
    const progress = last?.motion.effect?.getComputedTiming().progress;
    const shown = last && progress != null ? last.start + (last.end - last.start) * progress : from.collapsed ? 0 : 1;
    exposure.current = null;
    motions.current.forEach(m => m.cancel());
    motions.current = [];
    if (!host.animate || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    function play(el: Element, id: string, frames: Keyframe[], duration = 180) {
      const motion = el.animate(frames, { id, duration, easing: "cubic-bezier(.2,.78,.23,1)" });
      motions.current.push(motion);
      return motion;
    }
    const dx = from.width - width + offset;
    if (page && dx && !railBusy() && !page.querySelector("dialog[open]")) {
      play(page, "rail-content", [{translate: dx + "px 0"}, {translate:"0px 0"}]);
    }
    if (!collapsed && shown < 1) {
      const duration = Math.max(70, (1 - shown) * (floating ? 170 : 180));
      const motion = play(host, "rail-reveal", [
        {clipPath:"inset(0 " + (140 * (1 - shown)) + "px 0 0)"}, {clipPath:"inset(0)"}
      ], duration);
      exposure.current = {start:shown, end:1, motion};
      if (from.collapsed) for (const row of host.querySelectorAll(".workspace-station-row,.workspace-rail-quick,.workspace-nav,.workspace-rail-tools"))
        play(row, "rail-labels", [{opacity:.55 + .45 * shown, translate:(-5 * (1 - shown)) + "px 0"},{opacity:1,translate:"0 0"}], duration);
    } else if (collapsed && shown > 0) {
      const tail = host.querySelector(".workspace-rail-tail");
      if (tail) {
        const motion = play(tail, "rail-retract", [
          {transform:"scaleX(" + shown + ")", opacity:1}, {transform:"scaleX(0)", opacity:0}
        ], Math.max(70, shown * (from.width === width ? 150 : 180)));
        exposure.current = {start:shown, end:0, motion};
      }
    }
  }, [host, compact, collapsed, floating, space]);
  useEffect(() => () => { cancel(); motions.current.forEach(m => m.cancel()); }, []);
  return {compact, collapsed, floating, hover, changeHover, resize, dismiss, custom:overrides.has(space), space};
}

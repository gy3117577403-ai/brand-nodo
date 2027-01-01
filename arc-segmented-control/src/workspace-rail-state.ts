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

const queries = ["(max-width: 780px)", "(max-width: 1199px)", "(max-width: 1439px)", "(max-width: 1640px)"];
function observe(change: () => void) {
  const media = queries.map(q => window.matchMedia(q));
  media.forEach(m => m.addEventListener("change", change));
  window.addEventListener("nodo:reading-drawing", change);
  return () => {
    media.forEach(m => m.removeEventListener("change", change));
    window.removeEventListener("nodo:reading-drawing", change);
  };
}
function size() {
  const breakpoint = queries.findIndex(q => window.matchMedia(q).matches);
  if (breakpoint > 0 && document.querySelector("#sales-record .sel-viewer[data-has-drawing]")) return "drawing";
  return ["sheet", "small", "medium"][breakpoint] || "wide";
}

export function useRailSize(host: HTMLElement, dense: boolean) {
  const breakpoint = useSyncExternalStore(observe, size);
  const compact = breakpoint === "sheet";
  const transient = compact || breakpoint === "drawing";
  const [manual, setManual] = useState(() => {
    const value = recall("folded");
    return typeof value === "boolean" ? value : null;
  });
  const [sheet, setSheet] = useState(false);
  const [hover, setHover] = useState(() => recall("hover") === true);
  const [peek, setPeek] = useState(false);
  const folded = transient ? !sheet : manual ?? (breakpoint === "small" || (breakpoint === "medium" && dense));
  const floating = !compact && hover && peek && folded;
  const collapsed = folded && !floating;
  const timer = useRef<number>(0);
  const previous = useRef<{width: number; collapsed: boolean} | null>(null);
  const motions = useRef<Animation[]>([]);

  function cancel() { window.clearTimeout(timer.current); }
  function dismiss() { cancel(); setPeek(false); setSheet(false); }
  function resize(next: boolean) {
    cancel();
    setPeek(false);
    if (transient) setSheet(!next);
    else { setManual(next); remember("folded", next); }
  }
  function changeHover(value: boolean) {
    cancel(); setPeek(false); setHover(value); remember("hover", value);
  }

  useEffect(() => { dismiss(); }, [breakpoint]);
  useEffect(() => {
    if (!hover || compact || !folded || !matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    function enter(e: PointerEvent) {
      cancel();
      if (e.pointerType !== "mouse" || e.buttons || peek) return;
      timer.current = window.setTimeout(() => {
        if (host.matches(":hover") && !host.querySelector('[data-state="open"]') &&
            !document.querySelector('[aria-modal="true"],dialog[open]')) setPeek(true);
      }, 450);
    }
    function leave() {
      cancel();
      timer.current = window.setTimeout(() => {
        if (!host.matches(":hover,:focus-within") && !host.querySelector('[data-state="open"]')) setPeek(false);
      }, 300);
    }
    host.addEventListener("pointerenter", enter);
    host.addEventListener("pointerleave", leave);
    host.addEventListener("focusout", leave);
    return () => {
      cancel();
      host.removeEventListener("pointerenter", enter);
      host.removeEventListener("pointerleave", leave);
      host.removeEventListener("focusout", leave);
    };
  }, [host, hover, compact, folded, peek]);

  useLayoutEffect(() => {
    const grid = host.parentElement!;
    const from = previous.current;
    host.toggleAttribute("data-collapsed", collapsed);
    host.toggleAttribute("data-floating", floating || (compact && !collapsed));
    const width = collapsed || floating || compact ? 52 : 192;
    previous.current = {width, collapsed};
    if (!from || (from.width === width && from.collapsed === collapsed)) return;

    // Commit the grid width once. Move the existing surface from its previous
    // visual origin, including a partially completed reverse transition.
    const page = grid.querySelector<HTMLElement>(":scope > main:not([hidden])");
    const running = motions.current.find(m => m.id === "rail-content" && m.playState === "running");
    const offset = running && page ? parseFloat(getComputedStyle(page).translate) || 0 : 0;
    motions.current.forEach(m => m.cancel());
    motions.current = [];
    if (!host.animate || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    function play(el: Element, id: string, frames: Keyframe[], duration = 185) {
      motions.current.push(el.animate(frames, { id, duration, easing: "cubic-bezier(.2,.78,.23,1)" }));
    }
    const dx = from.width - width + offset;
    if (page && dx && !page.querySelector("dialog[open]")) {
      play(page, "rail-content", [{translate: dx + "px 0"}, {translate:"0px 0"}]);
    }
    if (!collapsed && from.collapsed) {
      play(host, "rail-reveal", [{clipPath:"inset(0 140px 0 0)"}, {clipPath:"inset(0)"}]);
      for (const row of host.querySelectorAll(".workspace-rail-heading,.workspace-nav,.workspace-rail-tools"))
        play(row, "rail-labels", [{opacity:.55, translate:"-5px 0"},{opacity:1,translate:"0 0"}], 165);
    } else if (collapsed && !from.collapsed) {
      const tail = host.querySelector(".workspace-rail-tail");
      if (tail) play(tail, "rail-retract", [{transform:"scaleX(1)", opacity:1}, {transform:"scaleX(0)", opacity:0}]);
    }
  }, [host, compact, collapsed, floating]);
  useEffect(() => () => { cancel(); motions.current.forEach(m => m.cancel()); }, []);
  return {compact, collapsed, floating, hover, changeHover, resize, dismiss};
}

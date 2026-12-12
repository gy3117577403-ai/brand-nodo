// One instance per document. No page snapshots, hidden copies or delayed navigation.
type Visit = {
  group?: string;
  key?: string;
  detail?: string | null;
  content?: HTMLElement | null;
};

type Screen = {
  page: HTMLElement;
  group: string;
  key: string;
  detail: string;
  origin?: HTMLElement;
};

const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
const running = new Map<Element, Animation>();
const enter = "cubic-bezier(.16,1,.3,1)";
const standard = "cubic-bezier(.22,1,.36,1)";
let screen: Screen | undefined;

function stop(visitOnly = false) {
  for (const [node, animation] of running) {
    if (visitOnly && (animation.id === "nodo-selection" || animation.id === "nodo-return-row")) continue;
    animation.cancel();
    running.delete(node);
  }
}

reduced.addEventListener("change", () => stop());
window.addEventListener("pagehide", () => stop());

function play(node: Element | null, id: string, frames: Keyframe[], duration: number, delay = 0, easing = standard) {
  if (!node?.isConnected || reduced.matches || document.hidden || !node.animate) return;
  running.get(node)?.cancel();
  const animation = node.animate(frames, { id: "nodo-" + id, duration, delay, easing, fill: "backwards" });
  running.set(node, animation);
  animation.onfinish = animation.oncancel = () => {
    if (running.get(node) === animation) running.delete(node);
  };
}

function arrive(node: Element, name: string, x: number, y: number, duration: number, delay = 0) {
  play(node, name, [
    { opacity: 0, translate: x + "px " + y + "px" },
    { opacity: 1, translate: "0 0" }
  ], duration, delay, enter);
}

function change(node: Element | null, duration = 150) {
  // Keep table geometry, fixed headers and keyboard focus intact.
  if (!node || node.closest("[hidden]")) return;
  play(node, "change", [{ opacity: .42 }, { opacity: 1 }], duration);
}

function welcome(page: HTMLElement) {
  const groups = [
    ".home-overview h1, #home-create-inquiry",
    "#home-workbench-kpis",
    "#home-workbench-todos, #home-quote-followup",
    "#home-recent-quotes, #home-quote-funnel, #home-pipeline"
  ];
  groups.forEach((selector, index) => {
    for (const node of page.querySelectorAll(selector)) arrive(node, "welcome", 0, 5, 200, index * 25);
  });
}

// The rendered destination is authoritative. Refreshes and URL bookkeeping are not visits.
function visit(page: HTMLElement, { group = page.id, key = "", detail = "", content }: Visit = {}) {
  const previous = screen;
  const same = previous?.page === page;
  const record = detail || "";
  if (same && previous.key === key && previous.detail === record && previous.group === group) return;
  const returning = previous?.detail && ((!same && previous.origin === page) || (!record && previous.group === group));
  screen = { page, group, key, detail: record,
    origin: record && !returning ? (same && previous.detail ? previous.origin : previous?.page) : undefined };
  stop(true);
  if (reduced.matches || document.hidden) return;
  if (!previous && page.id === "home-workbench" && page.querySelector(".home-overview h1") &&
      !location.hash && !new URLSearchParams(location.search).has("task")) {
    welcome(page);
  } else if (returning) {
    arrive(page, "return", -10, 0, 180);
  } else if (record && (!same || !previous.detail)) {
    arrive(page, "detail", 12, 0, 220);
  } else if (same && (previous.group === group || page.id === "sales-workbench")) {
    // Arc's price tabs already own the panel transition and cover flight.
    if (page.id !== "price-library") change(content ?? page);
  } else if (previous?.group === group) {
    change(page);
  } else {
    arrive(page, "page", 0, 6, 200);
  }
}

function highlight(target: Element | null) {
  const row = target?.closest("tr") ?? target;
  if (!row || reduced.matches) return;
  // Sticky columns have opaque cell backgrounds. Tint the cells without moving the row.
  const cells = row instanceof HTMLTableRowElement ? Array.from(row.cells) : [row];
  for (const cell of cells) play(cell, "return-row", [
    { backgroundColor: "color-mix(in srgb, var(--accent, #7861ad) 16%, var(--surface, Canvas))" },
    { backgroundColor: "color-mix(in srgb, var(--accent, #7861ad) 12%, var(--surface, Canvas))", offset: .22 },
    {}
  ], 600, 0, "ease-out");
}

function locate(target: HTMLElement) {
  target.scrollIntoView({ block: "start", behavior: reduced.matches ? "instant" : "smooth" });
}

// Both workbenches share these destinations. Include only values which switch views,
// never search text, transient focus, drawer IDs, scroll offsets or refresh counters.
function workspace(page: HTMLElement, route: URLSearchParams) {
  const value = (name: string) => route.get(name) ?? "";
  switch (page.id) {
    case "sales-workbench":
      return visit(page, { group: value("queue") === "approval" ? "home" : "sales",
        key: ["scope", "queue", "quoteView", "sentFrom", "sentTo"].map(value).join("/"),
        content: page.querySelector("#sales-empty:not([hidden])") ?? page.querySelector("#sales-rows") });
    case "sales-record":
      return visit(page, { group: "sales", detail: value("rid") || value("quote"),
        key: [value("line"), value("version"), value("task")].join("/") });
    case "customer-directory":
      return visit(page, { group: "sales", detail: value("customer") });
    case "home-workbench":
      return visit(page, { group: "home" });
    case "price-library":
      return visit(page, { key: value("library") || "accessory" });
    case "sales-orders":
    case "sales-report":
      return visit(page, { group: "orders", key: value("view"), detail: value("order") || value("contract") });
    case "engineering-workspace":
      return visit(page, { group: value("view") === "models" ? "models" : "tasks",
        detail: value("cabinetProject") || value("cabinetTask") });
    default:
      return visit(page, { key: [value("view"), value("role"), value("scope"), value("status")].join("/") });
  }
}

const pending = new WeakMap<Element, number>();

function loading(host: Element, busy: boolean, region: Element = host) {
  if (busy && !pending.has(host)) {
    pending.set(host, performance.now());
    host.setAttribute("aria-busy", "true");
  } else if (!busy && pending.has(host)) {
    const elapsed = performance.now() - pending.get(host)!;
    pending.delete(host);
    host.removeAttribute("aria-busy");
    if (elapsed >= 200) change(region);
  }
}

export const workspaceMotion = { visit, workspace, change, highlight, locate, loading };

export function moveSelection(marker: HTMLElement, previous: HTMLElement | null) {
  const sameGroup = previous?.isConnected && previous.closest("ul") === marker.closest("ul");
  const offset = sameGroup ? previous.getBoundingClientRect().top - marker.getBoundingClientRect().top : 0;
  play(marker, "selection", [
    { translate: "0 " + offset + "px", opacity: offset ? .9 : 0 },
    { translate: "0 0", opacity: 1 }
  ], 150);
}

import { specificationLabel } from "./material-specification";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { ChevronDown, ChevronRight, Pin } from "lucide-react";
import { motionTokens } from "./arc/motion-tokens";
import type { Entry, Item } from "./material-directory";
import { boxOrder } from "./material-category-proposal";
import "./material-category-tree.css";

export type Branch = {
  key: string; entry?: Entry; name: string; tone: number; leaves: Item[]; repeated: Set<string>;
};
export type BranchModes = Record<string, "closed" | "full" | undefined>;
const limit = 6;
const normalize = (value: string) => value.normalize("NFKC").toLowerCase().trim();
export const unassigned = "unassigned"; // Display only. Never pass this key to a directory action.
const matches = (words: string[], text: string) => words.every(w => text.includes(w));

export function categoryBranches(entries: Entry[], items: Item[], filter: string, query: string): Branch[] {
  const categories = entries.filter(e => e.kind === "category");
  const buckets = new Map<string, Item[]>();
  for (const item of items) {
    const name = normalize(item.category);
    if (!buckets.has(name)) buckets.set(name, []);
    buckets.get(name)!.push(item);
  }
  const words = query.split(/\s+/);
  buckets.get("资料盒")?.sort((a, b) =>
    (boxOrder.get(a.code) ?? boxOrder.size) - (boxOrder.get(b.code) ?? boxOrder.size));
  const branches: Branch[] = [];
  function add(name: string, tone: number, source: Item[], entry?: Entry) {
    const names = new Set<string>(), repeated = new Set<string>();
    for (const item of source) {
      if (names.has(item.name)) repeated.add(item.name);
      names.add(item.name);
    }
    const label = normalize([name, ...(entry?.aliases ?? [])].join(" "));
    const byName = matches(words, label);
    const leaves = byName ? source : source.filter(i => matches(words,
      label + " " + normalize([i.name, i.code, i.specification].join(" "))));
    if (byName || leaves.length) branches.push({key:entry?.key ?? unassigned, name, tone, leaves, entry, repeated});
  }
  categories.forEach((entry, i) => {
    if (filter === "current" ? entry.status !== "deleted" : entry.status === filter) {
      add(entry.name, i % 4, buckets.get(normalize(entry.name)) ?? [], entry);
    }
  });
  const empty = buckets.get("");
  if (filter === "current" && empty?.length) add("未分类", 4, empty);
  return branches;
}

// A single grid keeps visual order, keyboard traversal and drag targets in sync.
export function CategoryMap({branches, render}: {branches: Branch[]; render: (branch: Branch) => ReactNode}) {
  return <div className="cm-forest" role="group" aria-label="物料分类图">{branches.map(render)}</div>;
}

function Reveal({children, onSettled}: {children: ReactNode; onSettled?: () => void}) {
  const present = useIsPresent();
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return <motion.div className="cm-reveal" inert={!present}
    initial={{height:0, opacity:0}} animate={{height:"auto", opacity:1}} exit={{height:0, opacity:0}}
    onAnimationComplete={() => { if (present) onSettled?.(); }}
    transition={reduced ? {duration:0} : {
      height: {duration:present ? motionTokens.duration.standard : motionTokens.duration.exit, ease:[...motionTokens.ease.standard]},
      opacity:{duration: motionTokens.duration.fast}
    }}>{children}</motion.div>;
}

function highlight(text: string, query: string) {
  if (!query) return text;
  const word = query.split(/\s+/).find(w => normalize(text).includes(w));
  if (!word) return text;
  const at = normalize(text).indexOf(word);
  return <>{text.slice(0, at)}<mark>{text.slice(at, at + word.length)}</mark>{text.slice(at + word.length)}</>;
}

// The root can stick to the viewport edge on long branches. Trace just the
// selected route, using actual line centres even when labels wrap or the tree resizes.
function SelectedPath() {
  const path = useRef<SVGPathElement>(null);
  useLayoutEffect(() => {
    const line = path.current!;
    const branch = line.closest<HTMLElement>(".cm-branch")!;
    const root = branch.querySelector<HTMLElement>(".cm-label")!;
    const crown = branch.querySelector<HTMLElement>(".cm-twigs > ul")!;
    const scroll = branch.closest(".cm-scroll")!;
    function draw() {
      const twig = branch.querySelector<HTMLElement>(".cm-leaf[data-picked=true]");
      if (!twig || !branch.clientWidth) return;
      const box = branch.getBoundingClientRect(), a = root.getBoundingClientRect(), b = twig.getBoundingClientRect();
      const start = a.right - box.left, mid = crown.getBoundingClientRect().left - box.left, end = mid + (mid - start);
      const top = a.top - box.top + 16, bottom = b.top - box.top + 16;
      const turn = Math.sign(bottom - top) * Math.min(6, Math.abs(bottom - top) / 2);
      line.setAttribute("d", "M" + start + " " + top + "H" + (mid - Math.abs(turn)) +
        " Q" + mid + " " + top + " " + mid + " " + (top + turn) + " V" + (bottom - turn) +
        " Q" + mid + " " + bottom + " " + (mid + Math.abs(turn)) + " " + bottom + " H" + end);
    }
    const observer = new ResizeObserver(draw);
    observer.observe(branch);
    observer.observe(crown);
    observer.observe(root);
    scroll.addEventListener("scroll", draw, {passive:true});
    draw();
    return () => { observer.disconnect(); scroll.removeEventListener("scroll", draw); };
  }, []);
  return <svg aria-hidden="true" className="cm-path"><path ref={path} pathLength="1"/></svg>;
}

type BranchProps = {
  branch: Branch; query: string; mode: BranchModes[string]; change: (mode: BranchModes[string]) => void;
  selected: string; onSelect: (id: string) => void; selection?: ReactNode; menu?: ReactNode;
};
export function CategoryBranch({branch, query, mode, change, selected, onSelect, selection, menu}: BranchProps) {
  const {entry, name, leaves, repeated, tone} = branch;
  const root = useRef<HTMLButtonElement>(null);
  const controlId = useId();
  const open = !!leaves.length && mode !== "closed";
  const full = !!query || mode === "full";
  const more = leaves.length > limit && !query;
  const focused = open && !!selected && leaves.some((item, i) => (full || i < limit) && item.id === selected);
  const expanding = useRef(false);
  function revealMore() {
    if (!expanding.current) return;
    expanding.current = false;
    const view = root.current?.closest(".cm-branch")?.querySelectorAll(".cm-leaf");
    // Reveal a few newly opened leaves if the control was at the bottom edge.
    view?.[Math.min(view.length - 1, limit + 2)]?.scrollIntoView({block:"nearest",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
  }
  const counts = leaves.filter(item => item.kind === "accessory").length;
  const description = name + " · 自制件 " + counts + " · 采购件 " + (leaves.length - counts);
  function leaf(item: Item) {
    const token = query && query.split(/\s+/).find(w => normalize(item.code).includes(w) && !normalize(item.name).includes(w));
    const spec = specificationLabel(item);
    const variant = spec && ((repeated.has(item.name) && !["标准规格","通用"].includes(spec)) ||
      (query && query.split(/\s+/).some(w => normalize(spec).includes(w) && !normalize(item.name).includes(w))));
    const paper = item.name.match(/^(A[34]) 资料盒$/)?.[1];
    const description = paper && spec.startsWith(paper + " · ") ? spec.slice(paper.length + 3) : spec;
    const suffix = [variant && description, token && item.code].filter(Boolean).join(" · ");
    return <li key={item.id} className="cm-leaf" data-picked={selected === item.id} data-material={item.id}>
      <button type="button" aria-pressed={selected === item.id} title={[item.name, spec, item.code].filter(Boolean).join(" · ")}
        tabIndex={-1} aria-expanded={selected === item.id} onClick={() => onSelect(selected === item.id ? "" : item.id)}>
        {highlight(item.name, query)}{suffix && <span> {highlight(suffix, query)}</span>}
      </button>
    </li>;
  }
  return <div className="cm-branch" data-tone={tone} data-open={open} data-focus={focused}
    role="group" aria-label={name} onKeyDown={event => {
      const el = event.target;
      if (!(el instanceof HTMLButtonElement) || !(el === root.current || el.closest(".cm-leaf"))) return;
      const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
      if (!keys.includes(event.key)) return;
      event.preventDefault();
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(".cm-leaf button")].filter(b => !b.closest("[inert]"));
      if (el === root.current) {
        if (event.key === "ArrowLeft") change("closed");
        else if (event.key === "ArrowRight") open ? buttons[0]?.focus() : change(undefined);
        else {
          const roots = [...(el.closest(".cm-forest")?.querySelectorAll<HTMLButtonElement>(".cm-toggle:enabled") ?? [])];
          const next = event.key === "Home" ? 0 : event.key === "End" ? roots.length - 1 :
            roots.indexOf(el) + (event.key === "ArrowDown" ? 1 : -1);
          roots[next]?.focus();
        }
      } else {
        if (event.key === "ArrowRight") return;
        const i = buttons.indexOf(el);
        if (event.key === "ArrowLeft" || (i === 0 && event.key === "ArrowUp")) root.current?.focus();
        else if (event.key === "ArrowDown" && i === buttons.length - 1) event.currentTarget.querySelector<HTMLButtonElement>(".cm-more")?.focus();
        else buttons[event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : i + (event.key === "ArrowUp" ? -1 : 1)]?.focus();
      }
    }}>
    {focused && <SelectedPath key={selected + ":" + query}/>}
    <div className="cm-root">
      {selection && <div className="cm-pick">{selection}</div>}
      <div className="cm-label">
        <button ref={root} className="cm-toggle" type="button" aria-label={(open ? "收起" : leaves.length ? "展开" : "") + name}
          aria-expanded={leaves.length ? open : undefined} aria-controls={controlId} title={description}
          disabled={!leaves.length} onClick={() => change(open ? "closed" : undefined)}>
          {leaves.length > 0 && <ChevronRight size={14} aria-hidden="true"/>}
          <span>{entry?.pinned && <Pin size={12} aria-label="已置顶"/>}{highlight(name, query)}</span>
        </button>
        {menu}
      </div>
      {entry && entry.status !== "active" && <small>{entry.status === "disabled" ? "已停用" : "已删除"}</small>}
    </div>
    <div id={controlId} className="cm-crown">
      <div className="cm-spread" inert={!open}>
        <div className="cm-reveal">
          <div className="cm-twigs">
            <ul>{leaves.slice(0,limit).map(leaf)}</ul>
            <AnimatePresence initial={false}>
              {open && full && leaves.length > limit && <Reveal key="rest" onSettled={revealMore}><ul>{leaves.slice(limit).map(leaf)}</ul></Reveal>}
            </AnimatePresence>
            {more && <button type="button" className="cm-more" aria-expanded={full}
              onClick={() => {
                expanding.current = !full;
                if (full) {
                  root.current?.focus({preventScroll:true});
                  root.current?.scrollIntoView({block:"nearest"});
                }
                change(full ? undefined : "full");
              }}>
              <ChevronDown size={14} aria-hidden="true"/>{full ? "收起更多" : "展开其余 " + (leaves.length - limit) + " 项"}
            </button>}
          </div>
        </div>
      </div>
      {!open && <span className="cm-count">{leaves.length ? leaves.length + " 项" : "暂无物料"}</span>}
    </div>
  </div>;
}

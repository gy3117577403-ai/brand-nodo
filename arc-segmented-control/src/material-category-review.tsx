import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Bookmark, Check, ChevronDown, ChevronLeft, ChevronRight, Maximize2, Minimize2, Undo2, X } from "lucide-react";
import Button from "./arc/button/button";
import { SearchField } from "./arc/search-field/search-field";
import { Select } from "./arc/select/select";
import type { Entry, Item } from "./material-directory";
import type { InspectorBridge } from "./material-category-inspector";
import { actions, compareProposal, norm, type Adjustment, type ReviewGroup, type ReviewLeaf } from "./material-category-proposal";
import { MaterialSpecs } from "./material-category-specs";
import { categoryBranches } from "./material-category-tree";
import { specificationLabel } from "./material-specification";
import "./material-category-review.css";

type Decision = "accepted" | "later";
type Progress = Partial<Record<string, Decision>>;
const status = { pending:"待确认", accepted:"已确认", later:"待讨论" };
const narrow = "(max-width: 799px)";
const popup = "arc-workbench-theme ci-popup";
const explain: Record<Adjustment,string> = {
  split:"原分类的物料分到多个分类", combine:"原分类整体并入建议分类", rename:"整类更名，物料组合不变",
  assign:"原来未分类", same:"原分类与建议一致", verify:"需要核对原始物料",
};
type Props = Pick<InspectorBridge, "inspectorBack"> & {
  scope?: Item["kind"];
  items: Item[]; entries: Entry[]; revision: string; back: () => void; wide: boolean; resize: () => void;
};

// Only group decisions, never material records, prices or models. A new directory
// revision or proposal edition starts a fresh review in the same tab.
function readProgress(key: string): Progress {
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? "{}");
    return Object.fromEntries(Object.entries(data).filter(([,v]) => v === "accepted" || v === "later")) as Progress;
  } catch { return {}; }
}

function byOrigin(leaves: ReviewLeaf[]) {
  const groups = new Map<string,ReviewLeaf[]>();
  for (const leaf of leaves) {
    const key = leaf.action + ":" + leaf.origin;
    const list = groups.get(key) ?? [];
    list.push(leaf);
    groups.set(key,list);
  }
  return [...groups.values()];
}

type BranchProps = {
  live?: boolean;
  group: ReviewGroup; visible: ReviewLeaf[]; chosen?: ReviewLeaf; decision?: Decision; folded: boolean;
  toggle: () => void; select: (leaf: ReviewLeaf) => void;
};
function ComparisonBranch({group, visible, chosen, decision, folded, toggle, select, live}: BranchProps) {
  const filtered = visible.length !== group.leaves.length;
  return <section className="cr-group" data-active={!!chosen} data-group={group.id}
    data-tone={(Number(group.id)-1)%4} aria-label={group.name}>
    <div className="cr-root">
      <button type="button" className="cr-toggle" aria-expanded={!folded}
        aria-label={(folded ? "展开" : "收起") + group.name} onClick={toggle}><ChevronDown size={14}/></button>
      <button type="button" className="cr-name" aria-pressed={!!chosen} onClick={() => select(visible[0])}>
        {group.name}
        {decision ? <span aria-label={status[decision]} data-progress={decision} title={status[decision]}>
          {decision === "accepted" ? <Check size={14}/> : <Bookmark size={14}/>}</span>
          : <span>{visible.length}{filtered && "/" + group.leaves.length}</span>}
      </button>
    </div>
    <div className="cr-reveal" inert={folded}>
      <div>{byOrigin(visible).map(rows => {
        const {origin,action} = rows[0];
        return <div key={action+origin} className="cr-source" data-action={action}>
          <div className="cr-origin"><span title={origin}>{origin}</span>{!live && <small title={explain[action]}>{actions[action]}</small>}</div>
          <ul>{rows.map(leaf => <li key={leaf.number} data-selected={leaf === chosen}>
            <button type="button" onClick={() => select(leaf)} aria-pressed={leaf === chosen}
              title={[leaf.name,leaf.specification,leaf.code].filter(Boolean).join(" · ")}>
              <span>{leaf.caption}</span><span className="cr-code">{leaf.code}</span>
            </button>
          </li>)}</ul>
        </div>;
      })}</div>
    </div>
  </section>;
}

export function CategoryReview({entries, items, revision, scope, inspectorBack, back, wide, resize}: Props) {
  const {groups, counts, total, outside} = useMemo(() => {
    if (!scope) return compareProposal(items);
    const groups = categoryBranches(entries, items, "current", "").filter(b => b.leaves.length).map<ReviewGroup>((b, index) => {
      const id = String(index + 1).padStart(2, "0");
      return { id, name:b.name, leaves:b.leaves.map((item, i) => ({
        item, name:item.name, code:item.code, number:id + "-" + (i + 1), caption:item.name,
        specification:specificationLabel(item), origin:specificationLabel(item) || "标准规格", action:"same" as const,
      })) };
    });
    const total = groups.reduce((n, group) => n + group.leaves.length, 0);
    return {groups, total, outside:[], counts:{split:0, combine:0, rename:0, assign:0, same:total, verify:0}};
  }, [scope, entries, items]);
  const key = "nodo.category-review.2." + (scope ? scope + "." : "") + revision;
  const [progress,setProgress] = useState(() => readProgress(key));
  const [temporary, setTemporary] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [action, setAction] = useState("all");
  const [query, search] = useState("");
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const [number, choose] = useState(groups[0]?.leaves[0].number);
  const [mobile, show] = useState(false);
  const [compact, setCompact] = useState(() => window.matchMedia(narrow).matches);
  useLayoutEffect(() => {
    const media = window.matchMedia(narrow);
    const resize = () => setCompact(media.matches);
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  const [feedback, announce] = useState("");
  const tree = useRef<HTMLDivElement>(null);
  const details = useRef<HTMLDivElement>(null);
  const jump = useRef(false);
  const count = (value: Decision) => groups.filter(g => progress[g.id] === value).length;
  const done = count("accepted"), later = count("later");
  const words = norm(query).split(/\s+/);
  const results = groups.flatMap(group => {
    if (statusFilter !== "all" && (progress[group.id] ?? "pending") !== statusFilter) return [];
    const visible = group.leaves.filter(l => {
      if (action !== "all" && action !== l.action) return false;
      const text = norm([group.name, l.origin, l.caption, l.name, l.specification, l.code, l.number].join(" "));
      return words.every(w => text.includes(w));
    });
    return visible.length ? [{group,visible}] : [];
  });
  const index = Math.max(0,results.findIndex(r => r.visible.some(l => l.number === number)));
  const group = results[index]?.group;
  const visible = results[index]?.visible;
  const selected = visible?.find(l => l.number === number) ?? visible?.[0];
  const decision = group && progress[group.id];
  const incomplete = group?.leaves.some(l => !l.item);
  const partial = group && (visible.length !== group.leaves.length || folded.has(group.id));
  const allClosed = results.every(r => folded.has(r.group.id));
  const shown = { ...counts };
  if (query || statusFilter !== "all" || action !== "all") {
    for (const k of Object.keys(shown) as Adjustment[]) shown[k] = 0;
    for (const r of results) for (const l of r.visible) shown[l.action]++;
  }
  const matched = results.reduce((sum,r) => sum + r.visible.length,0);
  function select(g: ReviewGroup, leaf: ReviewLeaf, scroll = false) {
    if (folded.has(g.id)) setFolded(prev => {const next = new Set(prev); next.delete(g.id); return next;});
    jump.current = scroll;
    choose(leaf.number); show(true); announce("");
  }
  function clearFilters() {
    search(""); setStatusFilter("all"); setAction("all");
  }
  function changedFilter() {
    setFolded(new Set()); show(false); announce(""); choose("");
    if (tree.current) tree.current.scrollTop = 0;
  }
  function decide(next?: Decision) {
    if (!group || (next === "accepted" && (incomplete || partial))) return;
    const draft = {...progress};
    if (next) draft[group.id] = next;
    else delete draft[group.id];
    try { sessionStorage.setItem(key,JSON.stringify(draft)); }
    catch { setTemporary(true); }
    setProgress(draft);
    announce(group.name + (next ? " · " + status[next] : " · 已撤销标记"));
    if (statusFilter !== "all" && (next ?? "pending") !== statusFilter) {
      jump.current = true;
      const neighbor = results[index+1] ?? results[index-1];
      choose(neighbor?.visible[0].number ?? "");
      if (!neighbor) show(false);
    }
  }
  function step(i: number) {
    const result = results[i];
    if (result) select(result.group,result.visible[0],true);
  }
  useImperativeHandle(inspectorBack, () => escape => {
    if (!escape) return false;
    if (mobile && compact) show(false);
    else back();
    return true;
  });
  useLayoutEffect(() => {
    if (details.current) details.current.scrollTop = 0;
    if (!jump.current) return;
    jump.current = false;
    const node = tree.current?.querySelector<HTMLElement>('[data-active="true"]');
    if (node && tree.current) tree.current.scrollTop = node.offsetTop - 8;
  }, [selected,query,statusFilter,action,folded,progress,mobile]);

  return <>
    <div className="dir-filters cr-filters">
      <Button type="button" variant="secondary" size="sm" onClick={back}><ArrowLeft size={14}/>现有分类</Button>
      <div className="md-search"><SearchField label="搜索分类预览" clearLabel="清空搜索" placeholder="搜索分类、物料、规格或编码"
        value={query} onValueChange={text => {search(text); changedFilter();}}
        onKeyDown={e => { if (e.key === "Escape" && !e.nativeEvent.isComposing) { search(""); changedFilter(); } }}/>
      </div>
      {!scope && <Select label="调整方式" hideLabel value={action} popupClassName={popup}
        options={[{value:"all",label:"全部调整 · " + total}, ...Object.entries(counts).filter(([,n]) => n).map(([value,n]) =>
          ({value, label:actions[value as Adjustment] + " · " + n}))]}
        onValueChange={value => {setAction(value); changedFilter();}}/>}
      <Select label="确认状态" hideLabel value={statusFilter} popupClassName={popup}
        options={[{value:"all",label:"全部状态"},{value:"pending",label:"待确认 · " + (groups.length-done-later)},
          {value:"later",label:"待讨论 · " + later},{value:"accepted",label:"已确认 · " + done}]}
        onValueChange={value => {setStatusFilter(value); changedFilter();}}/>
      <Button type="button" size="sm" variant="secondary" disabled={!results.length}
        onClick={() => {
          setFolded(new Set(allClosed ? [] : results.map(r => r.group.id)));
          if (tree.current) tree.current.scrollTop = 0;
        }}>{allClosed ? "全部展开" : "全部收起"}</Button>
      <Button type="button" size="sm" variant="secondary" className="cm-width"
        onClick={resize} title={wide ? "还原窗口" : "放大窗口"} aria-label={wide ? "还原窗口" : "放大窗口"}>
        {wide ? <Minimize2 size={15}/> : <Maximize2 size={15}/>}
      </Button>
    </div>
    <div className="cr-layout" data-mobile={mobile && !!selected}>
      <div className="cr-map">
        <div className="cr-summary">
          <strong>分类预览</strong><span>{results.length} 类 · {matched} 项</span>
          {scope ? <span>{scope === "accessory" ? "自制件库" : "采购件库"}</span> : <div className="cr-stats">{Object.entries(shown).filter(([,n]) => n).map(([key,n]) =>
            <span key={key} data-action={key} title={explain[key as Adjustment]}>{actions[key as Adjustment]} <b>{n}</b></span>)}</div>}
        </div>
        {(counts.verify > 0 || outside.length > 0) && <div className="cr-warning" role="alert">
          {counts.verify > 0 && <span>{counts.verify} 项待核实</span>}
          {outside.length > 0 && <details><summary>{outside.length} 项不在原清单</summary>
            {outside.map(i => <div key={i.id}>{[i.name,i.specification,i.code].filter(Boolean).join(" · ")}</div>)}
          </details>}
        </div>}
        <div className="cr-head">
          <span>{scope ? "附件分类" : "建议分类"}</span><span>{scope ? "规格" : "现有分类"}</span><span>物料名称</span><span className="cr-code">物料编码</span>
        </div>
        <div className="cr-tree" role="group" aria-label={scope ? "附件分类预览" : "建议分类对照树"} ref={tree}>
          {results.map(({group:g,visible:leaves}) => <ComparisonBranch key={g.id} group={g} visible={leaves} live={!!scope}
            chosen={g === group ? selected : undefined} decision={progress[g.id]} folded={folded.has(g.id)}
            select={leaf => select(g,leaf)} toggle={() => setFolded(prev => {
              const next = new Set(prev);
              if (next.has(g.id)) next.delete(g.id); else next.add(g.id);
              return next;
            })}/>)}
          {!results.length && <div className="cr-empty"><span role="status">没有符合条件的分类或物料</span>
            <Button variant="secondary" size="sm" type="button" onClick={() => {clearFilters();changedFilter();}}>清除筛选</Button>
          </div>}
        </div>
      </div>
      {selected && (!compact || mobile) && <aside className="cr-panel" aria-label="逐类确认">
        <div className="cr-step">
          <button type="button" className="dir-icon cr-back" aria-label="返回分类树" onClick={() => show(false)}><X size={16}/></button>
          <button type="button" className="dir-icon" disabled={!index} aria-label="上一类" onClick={() => step(index-1)}><ChevronLeft size={16}/></button>
          <Select label="定位分类" hideLabel popupClassName={popup} value={group.id}
            options={results.map(r => ({value:r.group.id,label:r.group.id + "  " + r.group.name + " · " + r.group.leaves.length + " 项"}))}
            onValueChange={id => step(results.findIndex(r => r.group.id === id))}/>
          <button type="button" className="dir-icon" disabled={index===results.length-1} aria-label="下一类" onClick={() => step(index+1)}><ChevronRight size={16}/></button>
        </div>
        <div className="cr-info" ref={details}>
          <div className="ci-body" key={selected.number}>
            <div className="ci-identity"><strong>{selected.caption}</strong>
              {selected.item && <span data-kind={selected.item.kind}>{selected.item.kind === "accessory" ? "自制件" : "采购件"}</span>}
            </div>
            {selected.item ? <>
              {selected.caption !== selected.name && <span className="cr-original">原名称　{selected.name}</span>}
              <MaterialSpecs item={selected.item} entries={entries} destination={scope ? undefined : group.name}/>
            </> : <p className="mat-warning">{selected.issue}，请核实 {selected.code} {selected.specification}。</p>}
          </div>
        </div>
        <div className="cr-confirm">
          <div className="cr-controls">
            {partial ? <Button size="sm" variant="secondary" type="button" onClick={() => {
              clearFilters(); select(group,selected,true); setFolded(new Set());
            }}>查看本类全部 {group.leaves.length} 项</Button>
            : decision ? <><strong data-progress={decision}>{status[decision]}</strong>
              <Button type="button" size="sm" variant="secondary" onClick={() => decide()}><Undo2 size={14}/>撤销标记</Button>
              {index < results.length-1 && <Button type="button" size="sm" onClick={() => step(index+1)}>继续下一类</Button>}</>
            : <>
              <Button size="sm" variant="secondary" type="button" onClick={() => decide("later")}><Bookmark size={14}/>待讨论</Button>
              <Button size="sm" type="button" disabled={incomplete} onClick={() => decide("accepted")}>
                <Check size={15}/>{incomplete ? "待核实" : "确认本类 · " + group.leaves.length + " 项"}</Button>
            </>}
          </div>
          <div className="cr-progress"><progress max={groups.length} value={done} aria-label="分类确认进度"/>
            <span>已确认 {done}/{groups.length}</span></div>
          <span className="cr-note">{temporary ? "本次窗口内有效" : "标记仅在此标签页保留"}，不更改实际分类</span>
        </div>
      </aside>}
      <span className="cr-live" role="status">{feedback}</span>
    </div>
  </>;
}

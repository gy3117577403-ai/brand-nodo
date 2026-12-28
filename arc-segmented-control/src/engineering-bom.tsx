import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ArrowLeft, Box, ChevronLeft, ChevronRight, History, LocateFixed, X } from "lucide-react";
import Button from "./arc/button/button";
import { Checkbox } from "./arc/checkbox/checkbox";
import { DialogContent } from "./arc/dialog/dialog";
import { SearchField } from "./arc/search-field/search-field";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { type Sheet } from "./bom-data";
import { Log } from "./bom-views";
import { isAE } from "./fitting-layout";
import { options } from "./standard-config";
import { engineeringBomLines, type EngineeringBomLine as Line } from "./engineering-bom-lines";
import { bomAmount, bomResults, bomStatus, categories } from "./engineering-bom-filter";
import { EngineeringBomModel, type EngineeringBomSource } from "./engineering-bom-model";
import "./engineering-bom.css";

export type { EngineeringBomSource };
type Props = {
  sheet: Sheet;
  source: EngineeringBomSource;
  preview: boolean;
  trigger: RefObject<HTMLButtonElement | null>;
};

export function EngineeringBom({ sheet, source, preview, trigger }: Props) {
  const [category, setCategory] = useState<string>("全部");
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const [id, setId] = useState("");
  const [view, setView] = useState<"table" | "model" | "log">("table");
  const [focus, refocus] = useState(0);
  const table = useRef<HTMLDivElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const lines = useMemo(() => engineeringBomLines(sheet), [sheet]);
  const reviewCount = lines.filter(line => line.issues.length).length;
  const onlyReview = pending && reviewCount > 0;
  const results = useMemo(() => bomResults(lines, category, query, onlyReview), [lines, category, query, onlyReview]);
  const active = results.find(line => line.id === id);
  const index = active ? results.indexOf(active) : -1;
  const canShow = isAE(sheet.spec.model);
  const history = sheet.edits && (Object.keys(sheet.edits).length || sheet.changes?.length ||
    sheet.comparison?.length || sheet.events?.length);
  const version = source.draft ? "草稿" : source.draftPreview ? "草稿预览" :
    source.revision ? "V" + String(source.revision).padStart(2, "0") : "";
  const s = sheet.spec;
  const many = sheet.units > 1;
  const filtered = category !== "全部" || !!query || onlyReview;
  const counts = categories.map(value => ({
    value, label: value,
    accessory: <span className="eb-count">{value === "全部" ? lines.length : lines.filter(l => l.category === value).length}</span>,
  }));
  const warnings = sheet.warnings ?? [];
  useEffect(() => { if (!reviewCount) setPending(false); }, [reviewCount]);
  useEffect(() => { table.current?.scrollTo(0, 0); }, [category, onlyReview, query]);
  useEffect(() => {
    if (view === "table" && active) selected.current?.scrollIntoView({block: "nearest"});
  }, [view, active?.id]);
  useEffect(() => { if (view !== "table") back.current?.focus({preventScroll: true}); }, [view]);
  function reset() {
    setCategory("全部"); setPending(false); setQuery(""); setId("");
  }
  function returnToTable() {
    setView("table");
    requestAnimationFrame(() => {
      const target = table.current?.clientWidth ? selected.current ?? table.current : panel.current;
      target?.focus({preventScroll: true});
    });
  }
  function dismiss() {
    const target = (view === "table" ? selected : back).current;
    setId("");
    requestAnimationFrame(() => {
      target?.focus({preventScroll: true});
      target?.scrollIntoView({block: "nearest"});
    });
  }
  function show(line: Line, keyboard: boolean) {
    setId(line.id);
    requestAnimationFrame(() => {
      if (keyboard || (view === "table" && !table.current?.clientWidth)) panel.current?.focus({preventScroll: true});
    });
  }
  return <DialogContent className="arc-workbench-theme eb-dialog" closeLabel="关闭工程 BOM"
    title={["工程 BOM", version, preview && "规则预览"].filter(Boolean).join(" · ")}
    description={[sheet.cabinet, [s.width, s.height, s.depth].join(" × ") + " mm", options.material[s.material],
      s.hinge === "left" ? "左铰链" : s.hinge === "right" ? "右铰链" : "", sheet.units + " 台"].filter(Boolean).join("　")}
    onEscapeKeyDown={e => {
      if (e.isComposing) { e.preventDefault(); return; }
      if (view !== "table") { e.preventDefault(); returnToTable(); }
      else if (active) { e.preventDefault(); dismiss(); }
    }}
    onCloseAutoFocus={e => {
      if (trigger.current?.isConnected) { e.preventDefault(); trigger.current.focus({preventScroll: true}); }
    }}>
    <div className="eb-work">
      <div className="eb-tools" hidden={view !== "table"}>
        <SegmentedControl variant="workbench" label="物料分类" options={counts} value={category}
          onValueChange={value => { setCategory(value); setId(""); }}/>
        <div className="eb-result">
          {filtered && <><span role="status">{results.length} 项</span>
            <Button type="button" size="sm" variant="ghost" onClick={reset}>清除筛选</Button></>}
        </div>
        <div className="eb-search">
          <SearchField label="搜索物料" clearLabel="清除搜索" placeholder="名称、编码、图号或规格"
            value={query} onValueChange={value => { setQuery(value); setId(""); }}/>
        </div>
        {reviewCount > 0 && <Checkbox checked={onlyReview} onCheckedChange={value => { setPending(value === true); setId(""); }}
          label={"仅待核 " + reviewCount}/>}
        {!!history && <Button type="button" size="sm" variant="ghost" onClick={() => setView("log")}><History size={16}/>调整记录</Button>}
        {canShow && <Button type="button" size="sm" variant="secondary" onClick={() => setView("model")}><Box size={16}/>三维装配</Button>}
      </div>
      {view !== "table" && <div className="eb-tools">
        <Button ref={back} type="button" size="sm" variant="secondary" onClick={returnToTable}><ArrowLeft size={16}/>返回清单</Button>
        <strong>{view === "model" ? "三维装配" : "调整记录"}</strong>
        {view === "model" && !active && !!results.length &&
          <Button type="button" size="sm" variant="ghost" onClick={() => show(results[0], false)}>逐项定位<ChevronRight size={15}/></Button>}
      </div>}
      {view === "table" && !!warnings.length && <details className="eb-warnings">
        <summary>清单提示（{warnings.length}）</summary>
        {warnings.map((warning, i) => <p key={i}>{warning}</p>)}
      </details>}
      <div className="eb-layout" data-detail={!!active && view !== "log" || undefined}>
        <div className="eb-grid" ref={table} tabIndex={-1} hidden={view !== "table"}>
          <table data-workbench-table-managed="" aria-label="工程物料清单">
            <thead><tr>
              <th>序号</th><th>物料名称</th><th className="eb-code">编码 / 图号</th><th className="eb-spec">规格型号</th>
              <th className="eb-kind">分类</th><th className="eb-amount">单台用量</th>
              {many && <th className="eb-amount">总用量</th>}
              {reviewCount > 0 && <th className="eb-state">技术状态</th>}<th aria-label="详情"/>
            </tr></thead>
            <tbody>{results.map((line, i) => {
              const current = line === active;
              const status = bomStatus(line);
              return <tr key={line.id} data-current={current || undefined}
                onClick={event => { if (!(event.target as HTMLElement).closest("button")) show(line, false); }}>
                <td>{i + 1}</td>
                <td>
                  <button type="button" className="eb-name" aria-pressed={current}
                    ref={current ? selected : undefined} onClick={event => show(line, event.detail === 0)}>
                    {line.depth > 0 && <span aria-hidden="true">↳</span>}{line.name}
                  </button>
                </td>
                <td className="eb-code">{line.code || "—"}</td>
                <td className="eb-spec">{line.spec || "—"}</td>
                <td className="eb-kind">{line.category}</td>
                <td className="eb-amount">{bomAmount(line.perUnit, line.unit)}</td>
                {many && <td className="eb-amount">{bomAmount(line.quantity, line.unit)}</td>}
                {reviewCount > 0 && <td className="eb-state">{status ? <span className="eb-pending" title={line.issues.join("；")}>{status}</span> : "—"}</td>}
                <td><ChevronRight size={15} aria-hidden="true"/></td>
              </tr>;
            })}</tbody>
          </table>
          {!results.length && <div className="eb-empty" role="status">
            <strong>{lines.length ? "没有符合条件的物料" : "本版暂无物料"}</strong>
          </div>}
        </div>
        {view === "log" && <div className="eb-history"><Log sheet={sheet} items={[]}/></div>}
        {view === "model" && <EngineeringBomModel sheet={sheet} source={source} line={active} focus={focus}
          lines={results} select={setId}/>}
        {active && view !== "log" && <aside ref={panel} tabIndex={-1} className="eb-detail" aria-label="物料详情">
          <div className="eb-detail-bar">
            <span>物料详情</span>
            <Button type="button" size="sm" variant="ghost" aria-label="上一项" disabled={index === 0}
              onClick={() => setId(results[index - 1].id)}><ChevronLeft size={15}/></Button>
            <small>{index + 1} / {results.length}</small>
            <Button type="button" size="sm" variant="ghost" aria-label="下一项" disabled={index === results.length - 1}
              onClick={() => setId(results[index + 1].id)}><ChevronRight size={15}/></Button>
            <Button type="button" size="sm" variant="ghost" aria-label="收起物料详情" onClick={dismiss}><X size={16}/></Button>
          </div>
          <LineDetails key={active.id} line={active} many={many}/>
          {canShow && (!active.depth && (active.target || active.row)
            ? <Button type="button" size="sm" variant="primary" onClick={() => { refocus(n => n + 1); setView("model"); }}>
                <LocateFixed size={16}/>{view === "model" ? "重新定位" : "三维定位"}
              </Button>
            : <small>该物料没有独立三维位置</small>)}
        </aside>}
      </div>
    </div>
  </DialogContent>;
}

function LineDetails({ line, many }: { line: Line; many: boolean }) {
  const fields = [
    ["编码 / 图号", line.code], ["规格型号", line.spec], ["分类", line.category], ["来源", line.source],
    ["单台用量", bomAmount(line.perUnit, line.unit)],
    ...(many ? [["总用量", bomAmount(line.quantity, line.unit)]] : []),
    ...(line.parent ? [["所属总成", line.parent]] : []), ...line.fields,
  ];
  return <div className="eb-description">
    <h3>{line.name}</h3>
    {line.issues.map(issue => <p className="eb-issue" key={issue}>{issue}</p>)}
    <dl>{fields.map(([title, value], i) => <div key={i}><dt>{title}</dt><dd>{value || "—"}</dd></div>)}</dl>
    {line.notes.map(note => <p key={note}>{note}</p>)}
  </div>;
}

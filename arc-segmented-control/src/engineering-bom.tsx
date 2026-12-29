import { aeKitPartName } from "./ae-kits";
import { getCabinetDrawings, type CabinetDrawingStatus } from "./engineering-api";
import { assetUrl } from "./price-library-api";
import { WorkProgress } from "./task-center";
import { archiveBom, costBasis } from "./engineering-bom-archive";
import { DeliveryLinks, direct, type DeliveryActions } from "./engineering-delivery";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ArrowLeft, Box, ChevronDown, ChevronLeft, ChevronRight, Download, FileText, History, LocateFixed, X } from "lucide-react";
import Button from "./arc/button/button";
import { Checkbox } from "./arc/checkbox/checkbox";
import { DialogContent } from "./arc/dialog/dialog";
import { SearchField } from "./arc/search-field/search-field";
import { categoryLabel, reviewItems } from "./engineering-bom-summary";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { type Sheet } from "./bom-data";
import { Log } from "./bom-views";
import { isAE } from "./fitting-layout";
import { options } from "./standard-config";
import { engineeringBomLines, type EngineeringBomLine as Line } from "./engineering-bom-lines";
import { groupedBom, bomAmount, bomResults, bomStatus, categories, inCategory } from "./engineering-bom-filter";
import { EngineeringBomModel, type EngineeringBomSource } from "./engineering-bom-model";
import "./engineering-bom.css";

export type { EngineeringBomSource };
type Props = {
  sheet?: Sheet;
  archive?: CabinetDrawingStatus;
  actions?: DeliveryActions;
  review?: boolean;
  close: ()=>void;
  source: EngineeringBomSource;
  preview: boolean;
  trigger: RefObject<HTMLButtonElement | null>;
};

export function EngineeringBom(props:Props) {
  const {source,archive}=props;
  const ref=source.draft||source.draftPreview||archive ? undefined : source.archive;
  const [result,loaded]=useState<CabinetDrawingStatus|undefined>(ref?.view);
  const [error,report]=useState("");
  useEffect(()=>{
    if(!ref || ref.view || ref.revision!==source.revision)return;
    const ctl=new AbortController();
    getCabinetDrawings(ref.task,ref.revision,ref.workspace,ctl.signal).then(view=>{
      if(ctl.signal.aborted)return;
      if(view.revision!==ref.revision){report("工程修订不一致，显示本版选料。");return;}
      if(view.state==="ready")ref.view=view;
      loaded(view);
    }).catch(()=>{if(!ctl.signal.aborted)report("未能读取工程归档，当前显示本版选料。");});
    return ()=>ctl.abort();
  },[ref,source.revision]);
  if(ref && !result && !error && ref.revision===source.revision)return <DialogContent className="arc-workbench-theme eb-dialog"
    closeLabel="关闭工程 BOM" title="工程 BOM"><WorkProgress label="读取本版工程明细"/></DialogContent>;
  return <BomView {...props} archive={archive??(result?.state==="ready"?result:undefined)} error={error}/>;
}

function BomView({sheet,source,preview,trigger,archive,actions,review,close,error}:Props & {error:string}) {
  const data=archive?.delivery;
  const [expanded,expand]=useState<string[]>([]);
  const [cost,setCost]=useState(false);
  const [category, setCategory] = useState<string>("全部");
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(!!review);
  const [id, setId] = useState<string>();
  const [view, setView] = useState<"table" | "model" | "log">("table");
  const [focus, refocus] = useState(0);
  const table = useRef<HTMLDivElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const selection = useMemo(() => sheet ? engineeringBomLines(sheet) : [], [sheet]);
  const material = useMemo(()=>data ? archiveBom(data,sheet,selection,source.revision)
    : {lines:selection,warnings:sheet?.warnings??[],matched:true},[data,sheet,selection,source.revision]);
  const {lines,matched}=material;
  const warnings=error?[error,...material.warnings]:material.warnings;
  const linked=matched?sheet:undefined;
  const allGroups = useMemo(() => groupedBom(lines, linked), [lines, linked]);
  const reviewCount = reviewItems(allGroups);
  const onlyReview = pending && reviewCount > 0;
  const results = useMemo(() => bomResults(lines, category, query, onlyReview), [lines, category, query, onlyReview]);
  const groups = useMemo(() => groupedBom(results, linked), [results, linked]);
  const initialId=actions?.active ? lines.find(line=>line.delivery?.no===actions.active)?.id : undefined;
  const active = results.find(line => line.id === (id??initialId));
  const index = active ? results.indexOf(active) : -1;
  const canShow = linked && isAE(linked.spec.model);
  const history = linked?.edits && (Object.keys(linked.edits).length || linked.changes?.length ||
    linked.comparison?.length || linked.events?.length);
  const version = source.draft ? "草稿" : source.draftPreview ? "草稿预览" :
    source.revision ? "V" + String(source.revision).padStart(2, "0") : "";
  const s = linked?.spec, units = data?.qty??sheet?.units??1;
  const many = units > 1;
  const filtered = category !== "全部" || !!query || onlyReview;
  const choices:string[]=data ? ["全部","自制件","采购汇总","配套件","工艺","其他"].filter(c=>
    c==="全部" || allGroups.some(group=>inCategory(group.row,c))) : [...categories];
  const counts = choices.map(value => ({
    value, label: categoryLabel(value,!!data),
    accessory: <span className="eb-count">{allGroups.filter(g=>inCategory(g.row,value)).length}</span>,
  }));
  const drawings:DeliveryActions|undefined=data && archive ? {
    data,active:active?.delivery?.no??"",pick:actions?.pick??(()=>{}),sheets:archive.sheets,
    open(key,no){close(); (actions?.open??source.openDrawing)?.(key,no);},
    go(mode,point,face){
      close();
      if(actions) actions.go(mode,point,face);
      else if(mode==="holes")source.openHoles?.(point,face);
    },
  }:undefined;
  const exports=archive?.downloads.filter(file=>/\/(engineering|production|purchase|cost)\.xlsx$/.test(file.url))??[];
  const kitFor = groups.find(({pair})=>active&&pair?.parts.includes(active))?.pair;
  useEffect(()=>{
    if(kitFor)expand(keys=>keys.includes(kitFor.key)?keys:[...keys,kitFor.key]);
  },[kitFor?.key]);
  useEffect(()=>{
    if(actions && active?.delivery && active.delivery.no!==actions.active)actions.pick(active.delivery.no);
  },[active?.id]);
  useEffect(() => { if (!reviewCount) setPending(false); }, [reviewCount]);
  useEffect(() => { table.current?.scrollTo(0, 0); }, [category, onlyReview, query]);
  useEffect(() => {
    if (view === "table" && active) selected.current?.scrollIntoView({block: "nearest"});
  }, [view, active?.id]);
  useEffect(() => { if (view !== "table") back.current?.focus({preventScroll: true}); }, [view]);
  const visibleReviews = reviewItems(groups);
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
    title={["工程 BOM", data?.revision||version, preview && !data && "规则预览"].filter(Boolean).join(" · ")}
    description={[data?.cabinet??sheet?.cabinet, (data?.size??(s?[s.width,s.height,s.depth]:[])).join(" × ") + " mm",
      s && options.material[s.material], s?.hinge === "left" ? "左铰链" : s?.hinge === "right" ? "右铰链" : "",
      units + " 台",data?.bomRevision ? "BOM V"+data.bomRevision : ""].filter(Boolean).join("　")}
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
          {filtered && <><span role="status">{groups.length} 项</span>
            <Button type="button" size="sm" variant="ghost" onClick={reset}>清除筛选</Button></>}
        </div>
        <div className="eb-search">
          <SearchField label="搜索物料" clearLabel="清除搜索" placeholder="名称、编码、图号或规格"
            value={query} onValueChange={value => { setQuery(value); setId(""); }}/>
        </div>
        {(visibleReviews>0 || onlyReview) && <Checkbox checked={onlyReview} onCheckedChange={value => { setPending(value === true); setId(""); }}
          label={"仅待核 " + visibleReviews + " 项"}/>}
        {!!history && <Button type="button" size="sm" variant="ghost" onClick={() => setView("log")}><History size={16}/>调整记录</Button>}
        {canShow && <Button type="button" size="sm" variant="secondary" onClick={() => setView("model")}><Box size={16}/>三维装配</Button>}
      </div>
      {view !== "table" && <div className="eb-tools">
        <Button ref={back} type="button" size="sm" variant="secondary" onClick={returnToTable}><ArrowLeft size={16}/>返回清单</Button>
        <strong>{view === "model" ? "三维装配" : "调整记录"}</strong>
        {view === "model" && !active && !!results.length &&
          <Button type="button" size="sm" variant="ghost" onClick={() => show(results[0], false)}>逐项定位<ChevronRight size={15}/></Button>}
      </div>}
      {view==="table" && data && <div className="eb-archive">
        <Checkbox checked={cost} onCheckedChange={checked=>setCost(checked===true)} label="核算方式"/>
        {cost&&<small>仅交接本版用量，业务价由核算岗核对。</small>}
        {!!exports.length&&<span><Download size={14}/>导出 Excel
          {exports.map(file=><a download key={file.url} href={assetUrl(file.url)}>{file.name}</a>)}
        </span>}
      </div>}
      {view==="table" && !!data?.changes.length && <details className="eb-warnings">
        <summary>版本差异（{data.changes.length}）</summary>
        {data.changes.map((change,i)=><p key={i}>{change}</p>)}
      </details>}
      {view === "table" && !!warnings.length && <details className="eb-warnings" key={String(onlyReview)} open={!!review||onlyReview||!!error||!matched}>
        <summary>整柜提示（{warnings.length} 条）</summary>
        {warnings.map((warning, i) => <p key={i}>{warning}</p>)}
      </details>}
      <div className="eb-layout" data-detail={!!active && view !== "log" || undefined}>
        <div className="eb-grid" ref={table} tabIndex={-1} hidden={view !== "table"}>
          <table data-workbench-table-managed="" aria-label="工程物料清单">
            <thead><tr>
              <th>序号</th><th>物料名称</th><th className="eb-code">编码 / 图号</th><th className="eb-spec">规格型号</th>
              <th className="eb-kind">{cost?"核算方式":"分类"}</th><th className="eb-amount">单台用量</th>
              {many && <th className="eb-amount">总用量</th>}
              {reviewCount > 0 && <th className="eb-state">技术状态</th>}<th aria-label="详情"/>
            </tr></thead>
            <tbody>{groups.flatMap(({row,pair}, i) => {
              const opened = !!pair && expanded.includes(pair.key);
              const parts=pair?.parts??[row];
              function toggle(){
                if(!pair)return;
                if(opened && active && pair.parts.includes(active))setId("");
                expand(keys=>opened?keys.filter(key=>key!==pair.key):[...keys,pair.key]);
              }
              const rows=pair&&opened?[row,...parts]:[row];
              return rows.map((line,n)=>{
                const summary=!!pair&&n===0;
                const current=!summary && line===active;
                const d=line.delivery;
                const pendingLine=summary ? parts.find(p=>p.issues.length)??line : line;
                const status=bomStatus(pendingLine);
                const doc=!summary && d && drawings ? direct(d,drawings.sheets) : undefined;
                const no=summary && data ? parts.map(p=>p.delivery?.no).join("/") : d?.no??(n?i+1+"."+n:i+1);
                const label=summary ? d?.kitName||pair!.kit.name : d ? line.name : aeKitPartName(line.code,line.name);
                const unit=summary?d?.kitUnit||"套":line.unit, per=summary?d?.kitCount??line.perUnit:line.perUnit;
                return <tr key={summary?pair!.key:line.id} data-current={current||undefined} data-part={n>0||undefined}
                  onClick={event=>{if(!(event.target as HTMLElement).closest("button"))summary?toggle():show(line,false);}}
                  onDoubleClick={()=>{if(doc&&d)drawings?.open(doc.key,d.no);}}>
                  <td>{no}</td>
                  <td><button type="button" className="eb-name" aria-pressed={summary?undefined:current}
                    aria-expanded={summary?opened:undefined} ref={current?selected:undefined}
                    onClick={event=>summary?toggle():show(line,event.detail===0)}>
                    {summary ? opened?<ChevronDown size={15}/>:<ChevronRight size={15}/>
                      : (n>0||line.depth>0)&&<span aria-hidden="true">↳</span>}{label}
                  </button></td>
                  <td className="eb-code">{summary?"—":line.code||"—"}</td>
                  <td className="eb-spec">{summary?"—":line.spec||"—"}</td>
                  <td className="eb-kind">{cost&&d ? summary?"按分件核对":costBasis(d) : line.category}</td>
                  <td className="eb-amount">{bomAmount(per,unit)}</td>
                  {many&&<td className="eb-amount">{bomAmount(summary?per*units:line.quantity,unit)}</td>}
                  {reviewCount>0&&<td className="eb-state">{status ? <span className="eb-pending" title={pendingLine.issues.join("；")}>{status}</span>:"—"}</td>}
                  <td>{doc&&d?<button className="eb-drawing" type="button" title={doc.name} aria-label={"查看"+label+"图纸"}
                      onClick={()=>drawings?.open(doc.key,d.no)}><FileText size={15}/></button>
                    : !summary&&<ChevronRight size={15} aria-hidden="true"/>}</td>
                </tr>;
              });
            })}</tbody>
          </table>
          {!results.length && <div className="eb-empty" role="status">
            <strong>{lines.length ? "没有符合条件的物料" : "本版暂无物料"}</strong>
          </div>}
        </div>
        {view === "log" && linked && <div className="eb-history"><Log sheet={linked} items={[]}/></div>}
        {view === "model" && linked && <EngineeringBomModel sheet={linked} source={source} line={active} focus={focus}
          lines={results} select={setId}/>}
        {active && view !== "log" && <aside ref={panel} tabIndex={-1} className="eb-detail" aria-label="物料详情">
          <div className="eb-detail-bar">
            <span>物料详情</span>
            <Button type="button" size="sm" variant="ghost" aria-label="上一项" disabled={index === 0}
              onClick={() => setId(results[index - 1].id)}><ChevronLeft size={15}/></Button>
            <small>{groups.length!==results.length && "明细行 "}{index + 1} / {results.length}</small>
            <Button type="button" size="sm" variant="ghost" aria-label="下一项" disabled={index === results.length - 1}
              onClick={() => setId(results[index + 1].id)}><ChevronRight size={15}/></Button>
            <Button type="button" size="sm" variant="ghost" aria-label="收起物料详情" onClick={dismiss}><X size={16}/></Button>
          </div>
          <LineDetails key={active.id} line={active} many={many} drawings={drawings} linked={matched}/>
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

function LineDetails({ line, many, drawings, linked }: { line: Line; many: boolean; drawings?:DeliveryActions; linked:boolean }) {
  const fields = [
    ["编码 / 图号", line.code], ["规格型号", line.spec], ["分类", line.category], ["来源", line.source],
    ["单台用量", bomAmount(line.perUnit, line.unit)],
    ...(many ? [["总用量", bomAmount(line.quantity, line.unit)]] : []),
    ...(line.parent ? [["所属总成", line.parent]] : []), ...line.fields,
  ];
  return <div className="eb-description">
    <h3>{line.delivery?line.name:aeKitPartName(line.code,line.name)}</h3>
    {line.issues.map(issue => <p className="eb-issue" key={issue}>{issue}</p>)}
    <dl>{fields.map(([title, value], i) => <div key={i}><dt>{title}</dt><dd>{value || "—"}</dd></div>)}</dl>
    {line.delivery&&drawings&&<DeliveryLinks row={line.delivery} actions={drawings} embedded linked={linked}/>}
    {line.notes.map(note => <p key={note}>{note}</p>)}
  </div>;
}

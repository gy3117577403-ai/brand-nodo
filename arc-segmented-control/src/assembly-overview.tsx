import {useEffect,useMemo,useRef,useState} from "react";
import {ArrowUpRight, Box, Check, ChevronDown, ChevronRight, Columns3, Download, ListTree,
  RotateCcw, SlidersHorizontal, X, Plus, Search, CircleAlert, ShieldCheck, ScanEye} from "lucide-react";
import Button from "./arc/button/button";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {AssemblyStage} from "./assembly-stage";
import {Boundaries} from "./assembly-rule-tools";
import {loadBook,previewBook,type ConfigBook,type ConfigSpec,type ConfigResult} from "./standard-api";
import {caption,condition,costBasis,doors,exportRows,failed,family,forDoor,hands,inspect,modelOf,modes,nodeKeys,problems,
  rowsFor,withoutPick,type Choice,type Hand,type Input,type Report,type Role,type UnitRow} from "./assembly-readout";

type Props={book:ConfigBook;spec:ConfigSpec;setSpec:(s:ConfigSpec)=>void;reveal:(id:string)=>void;checking:boolean;
  review:boolean;reload:()=>void};
type View="list"|"stage"|"compare";
const tools=[["list","结构清单",ListTree],["stage","图模联动",Box],["compare","门型对比",Columns3]] as const;
const libraryLink=(item?:string)=>"?view=prices&library="+(item?"materials&cabinet=AE&priceItem="+encodeURIComponent(item):"mount-rules");
const ruleLink=(id:string,scope:string)=>libraryLink()+"&mountItem="+encodeURIComponent(id)+"&mountScope="+encodeURIComponent(scope);
const door=(s:ConfigSpec)=>doors[s.hinge as Hand];
const valid=(s:ConfigSpec)=>[s.width,s.height,s.depth].every(v=>v>=50&&v<=5000)&&s.thickness>0&&s.thickness<=100;
const selectReason=(r:UnitRow,trial?:ConfigResult)=>trial?.rows.find(n=>n.id===r.node);
function Why({row,book,report,review,trial,edit}:{row:UnitRow;book:ConfigBook;report:Report;review:boolean;
  trial?:ConfigResult;edit:(id:string)=>void}){
  const node=book.liveNodes.find(n=>n.id===row.node),match=selectReason(row,trial);
  const rule=match?.ruleIndex==null?undefined:node?.rules[match.ruleIndex];
  const details=[...new Set(row.parts.map(m=>m.why).filter(Boolean))];
  const parents=row.parents.flatMap(k=>report.records.find(m=>m.id===k)?.name??[]);
  return <div className="ab-info">
    <div className="ab-summary"><b>{modes[row.role]}　{row.qty}</b><span>{row.spec}</span></div>
    <section><strong>销售选型</strong><p>{row.why}{parents.length?" · "+parents.join("、"):""}</p>
      {match&&<p>{match.reason}</p>}
      {rule&&<p>{rule.groups.map(g=>g.map(c=>condition(c,book.liveNodes)).join(" 且 ")).join(" 或 ")}</p>}
      {!rule&&row.parts[0]?.usage&&<p>{row.parts[0].usage}</p>}
    </section>
    <section className="ab-cost-note"><strong>成本归属 · {row.cost}</strong><p>{costBasis(row)}</p></section>
    <section><strong>装配依据</strong>{details.map(msg=><p key={msg}>{msg}</p>)}
      {row.parts.map(m=><div className="std-head" key={m.id}>
        <a href={libraryLink(m.id)} title="打开物料详情" target="_blank" rel="noopener">
          <span>{m.code} · {m.model||"无图号"}{m.version?" V"+m.version:""} · {m.label}</span><ArrowUpRight size={14}/></a>
        {review&&<a href={ruleLink(m.id,report.scope)} target="_blank" rel="noopener">定位装配 <ArrowUpRight size={14}/></a>}
      </div>)}
      {row.errors.map(e=><p key={e} className="std-warn">{e}</p>)}
      {!row.parts.length&&<p>{row.mount}</p>}
    </section>
    <section><strong>技术出图</strong><p>{row.route.join(" · ")||"未进入当前技术清单"}</p>
      {report.drawingIssues.map(msg=><p key={msg} className="std-warn">{msg}</p>)}
      <small>按当前装配预判图纸范围，正式出图以技术修订为准。</small>
    </section>
    <div className="std-actions">
      {node&&book.nodes.some(n=>n.id===node.id)&&<Button size="sm" onClick={()=>edit(node.id)}>定位配置规则</Button>}
      {review&&<a href={libraryLink()} target="_blank" rel="noopener">装配规则库 <ArrowUpRight size={14}/></a>}
    </div>
  </div>;
}

type Column={rows:UnitRow[];error?:string};
function Compare({spec,book}:{spec:ConfigSpec;book:ConfigBook}){
  const [columns,set]=useState<Partial<Record<Hand,Column>>>({});
  const [diff,filter]=useState(false);
  useEffect(()=>{
    const stop=new AbortController();
    set({});
    const other=modelOf(spec.hinge==="both"?"left":"both");
    const alternate=loadBook(other,stop.signal);
    for(const hand of hands){
      const target=modelOf(hand);
      const request=async()=>{
        const data=target===book.target?book:await alternate;
        const report=await inspect<Report>("report",{target,spec:forDoor(spec,hand),picks:[]},stop.signal);
        const rows=rowsFor(data,report,[]);
        return {rows,error:[...report.issues,...report.drawingIssues].join(" · ")};
      };
      const save=(v:Column)=>{if(!stop.signal.aborted)set(prev=>({...prev,[hand]:v}));};
      request().then(save,e=>save({rows:[],error:failed(e)}));
    }
    return ()=>stop.abort();
  },[book,spec]);
  const lines=new Map<string,UnitRow>();
  for(const h of hands)for(const r of columns[h]?.rows??[])lines.set(r.id,r);
  const keys=[...lines.values()].sort((a,b)=>a.rank-b.rank);
  const cell=(h:Hand,r:UnitRow)=>{
    const column=columns[h],part=column?.rows.find(v=>v.id===r.id);
    return !column?"…":part?part.qty+" · "+part.cost+(part.costStatus?"（"+part.costStatus+"）":"")+" · "+(part.errors.length?"待核对":part.mount):column.error?"待核对":"—";
  };
  return <div className="ab-scroll ab-matrix">
    <div className="std-head"><strong>同尺寸标配对比</strong>
      <button className="ab-action" aria-pressed={diff} onClick={()=>filter(!diff)}>{diff&&<Check/>}只看差异</button></div>
    {hands.map(h=>columns[h]?.error&&<p role="alert" className="std-warn" key={h}>{doors[h]} · {columns[h]?.error}</p>)}
    <table><thead><tr><th>物料 / 规格</th>{hands.map(h=><th key={h}>{doors[h]}</th>)}</tr></thead>
      <tbody>{keys.map(r=>{
        const values=hands.map(h=>cell(h,r)),different=new Set(values).size>1;
        return diff&&!different?null:<tr key={r.id} data-diff={different}>
          <th>{r.name}<small>{r.spec}</small></th>{values.map((s,i)=><td key={i}>{s}</td>)}</tr>;
      })}</tbody></table>
    {diff&&hands.every(h=>columns[h]&&!columns[h]?.error)&&!keys.some(r=>new Set(hands.map(h=>cell(h,r))).size>1)&&<p>当前标配用量和装配状态一致</p>}
  </div>;
}

type Finding={id:string; name:string; issue:string;node?:string;part?:string};
function findings(book:ConfigBook,report:Report,rows:UnitRow[],trial?:ConfigResult){
  const all:Finding[]=[];
  const put=(name:string,issue:string,node?:string,part?:string)=>{
    const id=name+" / "+issue;
    if(!all.some(v=>v.id===id))all.push({name,issue,id,node,part});
  };
  for(const issue of [...report.issues,...report.drawingIssues,...trial?.errors??[]])put("装配检查",issue);
  const covered=new Set(rows.flatMap(r=>r.parts.map(p=>p.id)));
  for(const r of rows)for(const e of r.errors)put(r.name,e,r.node,r.parts[0]?.id);
  for(const m of report.records){
    if(covered.has(m.id)||m.plate||(!m.configured&&m.kind!=="issue"&&!m.nameIssue))continue;
    const node=book.liveNodes.find(n=>nodeKeys(n).includes(m.id));
    for(const issue of problems(m))put(m.name+" · "+m.code,issue,node?.id,m.id);
  }
  for(const n of book.liveNodes) {
    if(!n.enabled||n.mode==="group")continue;
    for(const k of new Set(nodeKeys(n))){
      if(!book.items.some(item=>item.id===k))put(n.name,"当前物料总库没有对应物料",n.id);
    }
  }
  return all;
}

function InspectPanel({book,spec,findings,report,review,reveal,trial}:{book:ConfigBook;spec:ConfigSpec;
  findings:Finding[];report:Report;review:boolean;reveal:(key:string)=>void;trial?:ConfigResult}){
  return <div className="ab-scroll ab-audit">
    <div className="std-head"><h3>当前门型 · {findings.length} 项待核对</h3>
      {review&&<a href={libraryLink()} target="_blank" rel="noopener">装配规则库 <ArrowUpRight size={14}/></a>}</div>
    {!findings.length&&<p className="ab-pass"><ShieldCheck/>{trial?"当前配置与模型关联未发现冲突":"核对生效规则中…"}</p>}
    {findings.map(f=><div className="ab-fault" key={f.id}>
      <b>{f.name}</b><span>{f.issue}</span>
      {f.part&&<a href={libraryLink(f.part)} target="_blank" rel="noopener">物料 <ArrowUpRight size={14}/></a>}
      {f.part&&review&&<a href={ruleLink(f.part,report.scope)} target="_blank" rel="noopener">定位装配 <ArrowUpRight size={14}/></a>}
      {f.node&&book.nodes.some(n=>n.id===f.node)&&<button onClick={()=>reveal(f.node!)}>查看规则</button>}
    </div>)}
    <h3>技术图纸范围</h3>
    <div className="ab-sheets">{Object.entries(report.drawings).map(([part,label])=><span key={part}>{label}</span>)}</div>
    <small>按当前门型的技术模板预判。开孔复核和正式图纸仍由技术工作台处理。</small>
    <Boundaries target={book.target} nodes={book.liveNodes} spec={spec}/>
  </div>;
}

const blank:string[]=[];
export function AssemblyOverview({book,spec,setSpec,reveal,checking,review,reload}:Props){
  const [view,layout]=useState<View>("list"),[draft,params]=useState<ConfigSpec>();
  const [search,find]=useState(""),[scope,filter]=useState<Role|"all"|"issues"|"base">("all");
  const [picks,select]=useState<string[]>([]),[active,focus]=useState(""),[detail,show]=useState("");
  const [fold,collapse]=useState<Set<string>>(new Set());
  const [open,expand]=useState(false),[refresh,bump]=useState(0);
  const [current,receive]=useState<{input:Input;data:Report}>(),[error,fail]=useState("");
  const [choices,available]=useState<Choice[]>(),[optionError,reject]=useState("");
  const [trial,record]=useState<ConfigResult>();
  const refs=useRef(new Map<string,HTMLDivElement>());
  const input=useMemo(()=>({spec,target:book.target,picks}),[spec,book,picks,refresh]);
  const report=input===current?.input?current.data:undefined;
  const stageInput=useMemo(()=>({...input,stamp:report?.stamp}),[input,report]);
  useEffect(()=>{
    const c=new AbortController();
    fail("");available(undefined);reject("");record(undefined);
    inspect<Report>("report",input,c.signal).then(data=>{
      if(c.signal.aborted)return;
      receive({input,data});
      // Heavy placement checks are independent of the installed list.
      if(!data.issues.length)inspect<{choices:Choice[]}>("choices",{...input,stamp:data.stamp},c.signal)
        .then(r=>{if(!c.signal.aborted)available(r.choices);})
        .catch(e=>{if(!c.signal.aborted)reject(failed(e));});
      else available([]);
      const selected=book.liveNodes.filter(n=>n.mode==="optional"&&nodeKeys(n).some(k=>input.picks.includes(k))).map(n=>n.id);
      previewBook(input.target,book.liveNodes,{...input.spec,selected},c.signal)
        .then(r=>{if(!c.signal.aborted)record(r);})
        .catch(e=>{if(!c.signal.aborted)record({rows:[],warnings:[],errors:[failed(e)]});});
    }).catch(e=>{if(!c.signal.aborted)fail(failed(e));});
    return ()=>c.abort();
  },[input,book]);
  const rows=useMemo(()=>report?rowsFor(book,report,picks,choices):[],[book,report,picks,choices]);
  const issues=useMemo(()=>report?findings(book,report,rows,trial):[],[book,report,rows,trial]);
  const installed=rows.filter(r=>r.installed),base=installed.filter(r=>!r.extra);
  const selected=rows.find(r=>r.id===active),info=rows.find(r=>r.id===detail);
  const extra=rows.filter(r=>!r.installed&&r.role==="optional");
  const grouped=new Map<string,UnitRow[]>();
  const list:UnitRow[]=[];
  for(const row of rows){
    if(scope==="base"?(!row.installed||row.extra):scope==="issues"?!row.errors.length:scope!=="all"&&row.role!==scope)continue;
    if(search&&![row.name,row.spec,row.section,row.cost,row.costStatus,...row.parts.flatMap(p=>[p.code,p.model])]
        .join(" ").toLowerCase().includes(search.trim().toLowerCase()))continue;
    const key=row.installed||row.role!=="optional"?row.section:"可选附件";
    if(!grouped.has(key))grouped.set(key,[]);
    grouped.get(key)!.push(row);list.push(row);
  }
  const groups=[...grouped.keys()].sort((a,b)=>Number(a==="可选附件")-Number(b==="可选附件"));
  const selectRow=(r:UnitRow,inspect:boolean)=>{
    focus(r.id);
    if(inspect||view!=="stage"||!r.installed)show(r.id);
  };
  const pick=(key:string)=>{
    const row=rows.find(r=>r.modelKeys.includes(key)&&r.installed);
    if(!row)return;
    find("");filter("all");focus(row.id);const next=new Set(fold);next.delete(row.section);collapse(next);
    requestAnimationFrame(()=>refs.current.get(row.id)?.scrollIntoView({block:"nearest"}));
  };
  const change=(key?:string)=>{
    if(!report)return;
    const next=key?picks.includes(key)?withoutPick(report,picks,key):[...picks,key]:[];
    select(next);focus(key&&next.includes(key)?key:"");show("");filter("all");find("");
  };
  function download(){
    const prefix="AE箱-"+door(spec)+"-"+spec.width+"x"+spec.height+"x"+spec.depth;
    const version=book.source+" "+(book.live?"V"+book.live:"默认");
    const about=[door(spec),caption(spec),version,picks.length?"临时试装":"生效标配"];
    const columns=["门型","柜体参数","规则版本","来源"];
    if(checking)exportRows(prefix+"-装配检查",[...columns,"项目","待核对内容"],issues.map(f=>[...about,f.name,f.issue]));
    else exportRows(prefix+"-装配清单",[...columns,"部位","物料","规格","每台用量","带入方式","成本归属","附件核算","销售选型","三维装配","图纸范围","物料代码","图号及版次","异常"],
      installed.map(r=>[...about,r.section,r.name,r.spec,r.qty,modes[r.role],r.cost,r.costStatus||"",r.sales,r.mount,r.route.join("、"),
        r.parts.map(m=>m.code).join("、"),r.parts.map(m=>[m.model,m.version?"V"+m.version:""].join(" ")).join("、"),
        [...r.errors,...report?.drawingIssues??[],...report?.issues??[]].join("、")]));
  }
  const tabs=[["all","当前装配",installed.length],...Object.entries(modes).map(([k,name])=>[k,name,
    k==="optional"&&!choices?"…":rows.filter(r=>r.role===k).length] as const)] as const;
  const retry=()=>bump(n=>n+1);
  const isMatrix=!checking&&view==="compare";
  const failedTrial=!!error&&picks.length>0;
  return <section className="ab-main" aria-label="AE 箱装配总览">
    <div className="ab-head">
      <button className="ab-spec" onClick={()=>params(spec)}><SlidersHorizontal/><span>{caption(spec)}</span><ChevronDown/></button>
      {!checking&&<div className="ab-switch" aria-label="清单视图">{tools.filter(([key])=>key!=="stage"||book.previewModels).map(([key,name,Icon])=>
        <button key={key} aria-pressed={view===key} onClick={()=>layout(key)}><Icon/>{name}</button>)}</div>}
      {!isMatrix&&<button className="ab-action" onClick={download} disabled={!report||!!error||checking&&!trial}><Download/>{checking?"导出检查":"导出清单"}</button>}
    </div>
    {!report&&<div className="ab-loading" role="status">{error||"正在匹配装配规则…"}
      {error&&<div className="std-actions">
        {failedTrial&&<Button size="sm" variant="secondary" onClick={()=>select(picks.slice(0,-1))}>撤回试装</Button>}
        <Button size="sm" onClick={retry}>重试</Button>
      </div>}
    </div>}
    {report&&report.configured&&(book.live!==report.revision||book.source!==report.source)?
      <div className="ab-loading">生效版本有变更，请重新读取。<Button size="sm" onClick={reload}>重新读取</Button></div>:
      report&&<>
      {!isMatrix&&<div className="ab-metrics">
        <button className="ab-standard-count" aria-pressed={scope==="base"} disabled={checking}
          title="只看每台标配，包含跟随件、工艺和柜体板件" onClick={()=>{
            filter(scope==="base"?"all":"base");find("");collapse(new Set());
          }}>标配 <strong key={base.length} aria-live="polite">{base.length} 项</strong></button>
        {picks.length>0&&<button onClick={()=>change()} className="ab-action"><RotateCcw/>清除试装 {picks.length}</button>}
        {!checking&&tabs.map(([k,name,count])=><button key={k} aria-pressed={scope===k} onClick={()=>{
          filter(scope===k?"all":k as Role|"all");find("");collapse(new Set());if(k==="optional")expand(true);
        }}>{name}<b>{count}</b></button>)}
        {!checking&&<label className="ab-search"><Search/><input placeholder="物料、图号、成本归属" aria-label="查找装配项" value={search} onChange={e=>find(e.target.value)}/>
          {search&&<button aria-label="清除查找" onClick={()=>find("")}><X/></button>}</label>}
      </div>}
      {!isMatrix&&!checking&&!!picks.length&&<div className="ab-chips" aria-label="已试装">
        {picks.map(id=><button key={id} onClick={()=>change(id)}>试装 · {rows.find(r=>r.temporary===id)?.name||"附件"} <X/></button>)}</div>}
      {!isMatrix&&!checking&&!!issues.length&&<button className="ab-notice" onClick={()=>show("@issues")}>
        <CircleAlert/>{issues.length} 项待核对 · {issues[0].issue}<ChevronRight/></button>}
      {!checking&&!isMatrix&&optionError&&<button className="ab-notice" onClick={retry}>选配 · {optionError}　重新读取</button>}
      {checking?<InspectPanel {...{book,spec,report,reveal,review,trial}} findings={issues}/>:
      isMatrix?<Compare {...{spec,book}}/>:
      <div className="ab-content" data-model={view==="stage"}>
        {view==="stage"&&<AssemblyStage input={stageInput} highlight={selected?.modelKeys??blank} pick={pick}/>}
        <div className="ab-scroll ab-list">
          <div className="ab-grid ab-heading"><span>物料 / 套件</span><span>每台用量</span><span>配置方式</span>
            <span>销售选型</span><span>三维装配</span><span>技术出图</span><span>成本归属</span><span/></div>
          {groups.map(section=>{
            const option=section==="可选附件",items=grouped.get(section)!;
            const closed=!search&&(option?!open:fold.has(section));
            return <div className="ab-group" key={section}>
              <button className="ab-group-name" aria-expanded={!closed} onClick={()=>{
                if(search)find("");
                if(option)expand(closed);else{const next=new Set(fold);if(closed)next.delete(section);else next.add(section);collapse(next);}
              }}><ChevronRight/>{section} <small>{items.length}</small></button>
              {!closed&&items.map(row=><div key={row.id} className="ab-line"
                ref={el=>{if(el)refs.current.set(row.id,el);else refs.current.delete(row.id);}}
                data-active={active===row.id} data-role={row.role} data-warn={!!row.errors.length}>
                <button className="ab-grid" aria-label={row.name+" "+row.qty+" "+row.mount+" · 成本归属 "+row.cost+(row.costStatus||"")} onClick={()=>selectRow(row,false)}>
                  <strong>{row.name}</strong><b>{row.qty}</b><span className="ab-role">{modes[row.role]}</span>
                  <span>{row.sales}</span><span className="ab-match"><i/>{row.mount}</span><span>{row.drawing}</span>
                  <span className="ab-cost" data-cost={row.cost} title={costBasis(row)}>{row.cost}
                    {row.costStatus?.startsWith("待")&&<small>{row.costStatus}</small>}</span>
                  <span/>
                </button>
                <div className="ab-end">
                  {row.temporary&&<button className="ab-try" onClick={()=>change(row.temporary)}>{row.installed?<X/>:<Plus/>}{row.installed?"移除":"试装"}</button>}
                  <button title="查看装配依据" aria-label={row.name+" · 装配依据"} onClick={()=>selectRow(row,true)}>
                    {view==="stage"?<ScanEye/>:<ChevronRight/>}</button>
                </div>
              </div>)}
            </div>;
          })}
          {!list.length&&<div className="std-empty">{!choices&&scope==="optional"?"正在核对销售选配…":"没有符合条件的装配项"}</div>}
          {!extra.length&&choices&&scope==="all"&&!search&&!report.issues.length&&<small className="ab-tail">当前条件下没有其他可选附件</small>}
        </div>
      </div>}
      </>}
    <Dialog open={!!detail} onOpenChange={v=>{if(!v)show("");}}>
      <DialogContent className="arc-workbench-theme std-dialog ab-dialog" title={info?.name||"装配检查"} closeLabel="关闭" aria-describedby={undefined}>
        {info&&report&&<Why {...{book,report,review,trial}} row={info} edit={id=>{show("");reveal(id);}}/>}
        {detail==="@issues"&&report&&<InspectPanel {...{book,spec,report,review,trial}} findings={issues} reveal={id=>{show("");reveal(id);}}/>}
      </DialogContent>
    </Dialog>
    <Dialog open={!!draft} onOpenChange={v=>{if(!v)params(undefined);}}>
      <DialogContent className="arc-workbench-theme std-dialog ab-dialog" title="柜体参数" closeLabel="关闭" aria-describedby={undefined}>
        {draft&&<form onSubmit={e=>{e.preventDefault();if(valid(draft)){select([]);show("");focus("");find("");filter("all");
          setSpec(forDoor(draft,draft.hinge));params(undefined);}}}>
          <div className="std-dims">
            {(["width","height","depth","thickness"] as const).map((k,i)=><label key={k}>{["柜宽","柜高","柜深","箱体料厚"][i]}（mm）
              <input required type="number" step="any" min={i===3?.01:50} max={i===3?100:5000} value={draft[k]||""}
                onChange={e=>params({...draft,[k]:Number(e.target.value)})}/></label>)}
            <label>材质<select value={draft.material} onChange={e=>params({...draft,material:e.target.value})}>
              {Object.entries(family).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
          </div>
          <p>按每台试算。更改参数会清除临时选配，不写入报价。</p>
          <div className="std-actions std-footer"><Button type="button" size="sm" variant="secondary" onClick={()=>params(undefined)}>取消</Button>
            <Button type="submit" size="sm" disabled={!valid(draft)}>更新装配</Button></div>
        </form>}
      </DialogContent>
    </Dialog>
  </section>;
}

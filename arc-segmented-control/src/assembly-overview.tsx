import {useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import {ArrowUpRight,Box,ChevronDown,ChevronRight,Download,Ellipsis,Network,Package,RotateCcw,
  SlidersHorizontal,X,Search,CircleAlert,ShieldCheck,CornerDownRight} from "lucide-react";
import Button from "./arc/button/button";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {AssemblyRates} from "./assembly-rates";
import {AssemblyViewer} from "./assembly-viewer";
import {DoorMatrix} from "./assembly-comparison";
import {Boundaries} from "./assembly-rule-tools";
import {previewBook,type ConfigBook,type ConfigSpec,type ConfigResult} from "./standard-api";
import {caption,condition,costBasis,doors,exportRows,failed,family,forDoor,hands,inspect,modes,nodeKeys,problems,
  rowsFor,withoutPick,type Choice,type Hand,type Input,type Report,type UnitRow} from "./assembly-readout";
import {actualLines,canMove,directory,detailKey,kindTitle,order,quantity,readiness,scopeOf,typeName,unique,type Line} from "./assembly-directory";
import {useMove} from "./assembly-move";

export type AssemblyPage="summary"|"rules"|"checks"|"stage"|"compare";
type Props={book:ConfigBook;spec:ConfigSpec;setSpec:(s:ConfigSpec)=>void;reveal:(id:string)=>void;
  page:AssemblyPage;go:(v:AssemblyPage)=>void;manage:boolean;review:boolean;reload:()=>void;
  entry?:{hand:Hand;key:string};locate:(h:Hand,key:string)=>void};
const libraryLink=(item?:string)=>"?view=prices&library="+(item?"materials&cabinet=AE&priceItem="+encodeURIComponent(item):"mount-rules");
const ruleLink=(id:string,scope:string)=>libraryLink()+"&mountItem="+encodeURIComponent(id)+"&mountScope="+encodeURIComponent(scope);
const valid=(s:ConfigSpec)=>[s.width,s.height,s.depth].every(v=>v>=50&&v<=5000)&&s.thickness>0&&s.thickness<=100;
function Why({row,book,hand,review,trial,edit}:{row:Line;book:ConfigBook;hand:Hand;review:boolean;
  trial?:ConfigResult;edit:(id:string)=>void}){
  const match=trial?.rows.find(n=>n.id===row.node);
  const scope=scopeOf(hand);
  const labels=new Map(book.targets.map(t=>[t.code,t.name]));
  const indexed=new Map([...book.items,...book.structure??[]].map(i=>[i.id,i]));
  const links=unique(row.stock.flatMap(r=>r.targets.map(t=>t==="*"?"通用":labels.get(t)||t)));
  const references=hands.filter(h=>row.stock.some(r=>r.scopes[scopeOf(h)]?.configured));
  return <div className="ab-info">
    <div className="ab-summary"><b>{modes[row.role]}　{row.qty}</b><span>{row.spec}</span></div>
    <section><strong>装配条件</strong><p>{row.why}</p>{match&&<p>{match.reason}</p>}
      {row.paths.map(n=><div key={n.id} className="ad-rule">
        {n.rules.map((r,i)=>{
          const item=indexed.get(r.itemId||n.itemId);
          return <div key={i} data-hit={match?.id===n.id&&match.ruleIndex===i}>
            <span>{r.groups.map(g=>g.map(c=>condition(c,book.liveNodes)).join(" 且 ")).join(" 或 ")||"无附加条件"}</span>
            <b>{item?.name||n.name} · {quantity(r.qty,hand==="both"?2:1,item?.unit||"件")}</b></div>;
        })}
        {!n.rules.length&&<p>{row.mount==="工艺轨迹"?"按门板轨迹计算":quantity(n.qty,hand==="both"?2:1,indexed.get(n.itemId)?.unit||"件")}</p>}
        {book.nodes.some(v=>v.id===n.id)&&<Button size="sm" variant="secondary" onClick={()=>edit(n.id)}>查看{row.paths.length>1?n.name:""}装配规则</Button>}
      </div>)}
    </section>
    <section className="ab-cost-note"><strong>成本归属 · {row.cost}</strong><p>{costBasis(row)}</p>
      {row.metres!=null&&<><strong>每台计价长度　{row.metres} 米</strong>
        <p>{row.trace?.map(t=>t.name+" "+t.mm+" mm").join("　")}</p></>}
      {row.metres==null&&row.mount==="工艺轨迹"&&<p>参数试算后可查看每台路径长度。</p>}
    </section>
    {!!row.stock.length&&<section><strong>物料引用</strong>
      <p>适用柜型　{links.join("、")||"未关联"}</p>
      <p>AE 装配规则　{references.map(h=>doors[h]).join("、")||"暂无"}</p>
      {row.stock.map(s=>{
        const item=indexed.get(s.id)??row.items[0]?.parts?.find(p=>p.id===s.id);
        const label=indexed.get(s.id)?.specification||item?.name;
        return <div key={s.id} className="ad-ref">
          <a href={libraryLink(s.id)} title="物料总库" target="_blank" rel="noopener">
            {label||item?.name||row.name} · {kindTitle(s.kind)} · {item?.code||s.model}<ArrowUpRight size={14}/></a>
          <small>{[s.model,s.version?"V"+s.version:"",s.scopes[scope]?.why,readiness(s)].filter(Boolean).join(" · ")}</small>
          {review&&<a href={ruleLink(s.id,scope)} target="_blank" rel="noopener">定位三维规则 <ArrowUpRight size={14}/></a>}
        </div>;
      })}
    </section>}
    {row.errors.map(e=><p key={e} className="std-warn">{e}</p>)}
  </div>;
}
type Finding={id:string; name:string; issue:string;node?:string;part?:string};
function findings(book:ConfigBook,report:Report,rows:UnitRow[],trial?:ConfigResult){
  const all:Finding[]=[];
  const put=(name:string,issue:string,node?:string,part?:string)=>{
    const id=name+" / "+issue;
    if(!all.some(v=>v.id===id||!!part&&v.part===part&&v.issue===issue))all.push({name,issue,id,node,part});
  };
  for(const issue of [...report.issues,...report.drawingIssues,...trial?.errors??[]])put("装配检查",issue);
  for(const r of book.rates??[]){
    if(r.key!=="foam"&&!r.ready)put(r.name+" · "+r.specification,r.issue||"待补单价");
  }
  const covered=new Set(rows.flatMap(r=>r.parts.map(p=>p.id)));
  for(const r of rows)for(const e of r.errors)put(r.name,e,r.node,r.parts[0]?.id);
  for(const m of report.records){
    if(covered.has(m.id)||m.plate||(!m.configured&&m.kind!=="issue"&&!m.nameIssue))continue;
    const node=book.liveNodes.find(n=>nodeKeys(n).includes(m.id));
    for(const issue of problems(m))put(m.name+" · "+m.code,issue,node?.id,m.id);
  }
  return all;
}

function InspectPanel({book,spec,findings,report,review,reveal,trial}:{book:ConfigBook;spec:ConfigSpec;
  findings:Finding[];report:Report;review:boolean;reveal:(key:string)=>void;trial?:ConfigResult}){
  return <div className="ab-scroll ab-audit">
    <div className="std-head"><h3>当前门型 · {findings.length} 项待核对</h3>
      {review&&<a href={libraryLink()} target="_blank" rel="noopener">三维装配规则 <ArrowUpRight size={14}/></a>}</div>
    {!findings.length&&<p className="ab-pass"><ShieldCheck/>{trial?"当前配置与模型关联未发现冲突":"核对生效规则中…"}</p>}
    {findings.map(f=><div className="ab-fault" key={f.id}>
      <b>{f.name}</b><span>{f.issue}</span>
      {f.part&&<a href={libraryLink(f.part)} target="_blank" rel="noopener">物料 <ArrowUpRight size={14}/></a>}
      {f.part&&review&&<a href={ruleLink(f.part,report.scope)} target="_blank" rel="noopener">定位装配 <ArrowUpRight size={14}/></a>}
      {f.node&&book.nodes.some(n=>n.id===f.node)&&<button onClick={()=>reveal(f.node!)}>查看规则</button>}
    </div>)}
    <Boundaries target={book.target} nodes={book.liveNodes} spec={spec}/>
  </div>;
}

type Fitting={picks:string[];undo?:string[];active:string};
const empty:Fitting={picks:[],active:""};
export function AssemblyOverview({book,spec,setSpec,reveal,page,go,entry,locate,manage,review,reload}:Props){
  const [draft,params]=useState<ConfigSpec>(),[measured,measure]=useState(false);
  const [search,find]=useState(""),[detail,show]=useState("");
  const [ratePanel,rates]=useState("");
  const due=book.rates?.filter(r=>!r.ready).length??0;
  const [fold,collapse]=useState<Set<string>>(new Set(["可选附件"]));
  const [refresh,bump]=useState(0);
  const [saved,store]=useState<Partial<Record<Hand,Fitting>>>({});
  const [checked,check]=useState<string[]>([]);
  const [request,setRequest]=useState<{name:string;keys:string[]}>();
  const [current,receive]=useState<{input:Input;data:Report}>(),[error,fail]=useState("");
  const [choices,available]=useState<Choice[]>(),[optionError,reject]=useState("");
  const [trial,record]=useState<ConfigResult>();
  const hand=spec.hinge as Hand;
  const {picks,active,undo}=saved[hand]||empty;
  function fit(values:Partial<Fitting>){
    store(prev=>({...prev,[hand]:{...prev[hand]||empty,...values}}));
  }
  const focus=(id:string)=>fit({active:id});
  const checking=page==="checks",list=page==="summary",stage=page==="stage",matrix=page==="compare";
  const listPosition=useRef<Record<string,number>>({});
  const listArea=useRef<HTMLDivElement>(null);
  const place=book.target+"/"+hand+"/"+String(measured);
  useLayoutEffect(()=>{
    if(list&&listArea.current)listArea.current.scrollTop=listPosition.current[place]||0;
  },[list,place]);
  const needed=measured||stage||checking;
  const input=useMemo(()=>({spec,target:book.target,picks}),[spec,book,picks,refresh]);
  const report=input===current?.input?current.data:undefined;
  // Once an actual preview is requested, retain it across views of this exact
  // cabinet. Never start measured work for the default rule directory.
  const [requested,requestInput]=useState<Input>();
  const enabled=needed&&!matrix&&page!=="rules";
  useEffect(()=>{if(enabled)requestInput(input);},[enabled,input]);
  const stageInput=useMemo(()=>({...input,stamp:report?.stamp}),[input,report]);
  useEffect(()=>{check([]);show("");setRequest(undefined);},[book,hand,measured]);
  useEffect(()=>{if(entry&&entry.hand===hand)focus(entry.key);},[entry]);
  const move=useMove(manage,()=>check([]),book);
  useEffect(()=>{
    if(requested!==input)return;
    const c=new AbortController();
    fail("");available(undefined);reject("");record(undefined);
    inspect<Report>("report",input,c.signal).then(data=>{
      if(c.signal.aborted)return;
      receive({input,data});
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
  },[input,book,requested]);
  const rules=useMemo(()=>directory(book,hand),[book,hand]);
  const actual=useMemo(()=>report?actualLines(book,rowsFor(book,report,picks,choices)):[],[book,report,picks,choices]);
  const rows=measured?actual:rules;
  const issues=useMemo(()=>{
    if(!report)return [];
    const all=findings(book,report,actual,trial);
    if(optionError)all.push({id:"choices",name:"试装范围",issue:optionError});
    for(const row of rules)for(const issue of row.errors){
      const id=row.name+" / "+issue;
      if(!all.some(v=>v.id===id||v.issue===issue&&((v.node===row.node&&!!v.node)||row.stock.some(s=>s.id===v.part))))
        all.push({id,name:row.name,issue,part:row.stock[0]?.id,node:row.node});
    }
    return all;
  },[book,report,actual,trial,rules,optionError]);
  const info=rows.find(r=>r.id===detail);
  function change(key?:string){
    if(!report)return;
    const next=key?picks.includes(key)?withoutPick(report,picks,key):[...picks,key]:[];
    fit({picks:next,undo:picks,active:key&&next.includes(key)?key:""});show("");check([]);
  }
  function revert(){fit({picks:undo??[],active:"",undo:undefined});}
  const retry=()=>bump(n=>n+1);
  const sections=[
    {name:"标配物料",entries:order(rows.filter(r=>!r.extra&&(r.rule||r.installed)))},
    ...(measured&&picks.length?[{name:"临时试装",entries:order(rows.filter(r=>r.installed&&r.extra))}]:[]),
    {name:"可选附件",entries:order(rows.filter(r=>r.rule?r.extra:!r.installed&&r.role==="optional"))}
  ];
  const term=search.trim().toLowerCase();
  const matches=(r:Line)=>!term||[r.name,r.spec,r.section,r.cost,r.costStatus,typeName(r),...r.items.flatMap(i=>[i.name,i.code,i.specification]),
    ...r.stock.map(s=>s.model)].join(" ").toLowerCase().includes(term);
  const selected=rows.filter(r=>checked.includes(r.id)&&canMove(r));
  function download(){
    const target="AE箱-"+doors[hand];
    const basis=(r:Line)=>r.paths.flatMap(n=>n.rules.map(rule=>{
      const tests=rule.groups.map(g=>g.map(c=>condition(c,book.liveNodes)).join(" 且 ")).join(" 或 ");
      const i=book.items.find(i=>i.id===(rule.itemId||n.itemId));
      return tests+" → "+(i?.name||n.name)+" "+quantity(rule.qty,spec.doors,i?.unit||"件");
    })).join(" / ")||r.why;
    const suffix=measured||checking?caption(spec):"生效规则";
    if(checking)exportRows(target+"-装配检查",["门型","参数","项目","待核对内容"],issues.map(f=>[doors[hand],suffix,f.name,f.issue]));
    else exportRows(target+(measured?"-试算清单":"-装配清单"),["门型","依据","分组","物料","类型","每台用量","装配方式","成本归属","装配依据","异常"],
      sections.flatMap(g=>g.entries.filter(matches).map(r=>[doors[hand],suffix,g.name,r.name,typeName(r),r.qty,modes[r.role],r.cost,basis(r),r.errors.join("、")])));
  }
  const hasReport=!!report&&(!report.configured||report.revision===book.live&&report.source===book.source);
  if(page==="rules")return null;
  return <section className="ab-main" aria-label="AE 箱装配">
    <div className="ab-head">
      {list&&<label className="ab-search"><Search/><input placeholder="查找物料、型号或图号" aria-label="查找装配项" value={search}
        onChange={e=>{find(e.target.value);check([]);}}/>
        {search&&<button aria-label="清除查找" onClick={()=>find("")}><X/></button>}</label>}
      {list&&!!selected.length&&<><Menu.Root modal={false}><Menu.Trigger className="ab-action" disabled={!manage}>
        批量调整 {selected.length} <ChevronDown/></Menu.Trigger><Menu.Portal><Menu.Content className="ad-menu" sideOffset={4}>
        {move.options(selected)}</Menu.Content></Menu.Portal></Menu.Root><button className="ab-action" onClick={()=>check([])}>取消</button></>}
      {move.banner}
      <div className="ad-tools">
        {(list||checking)&&book.canSetRate&&<button className="ab-action" onClick={()=>rates("all")}
          title="发泡条与种焊螺柱 · 单价及调价记录">标配单价{due>0&&<small className="ar-missing">待补 {due}</small>}</button>}
        <button className="ab-spec" onClick={()=>params(spec)}><SlidersHorizontal/>
          <span>{needed?(stage?"预览参数　":"试算　")+caption(spec):"参数试算"}</span><ChevronDown/></button>
        {measured&&!checking&&!stage&&<button className="ab-action" onClick={()=>measure(false)}>退出试算</button>}
        {(list||checking)&&<button className="ab-action" onClick={download} disabled={needed&&(!hasReport||!!error||checking&&!trial||list&&(!choices||!!optionError))}>
          <Download/>{checking?"导出检查":"导出清单"}</button>}
      </div>
    </div>
    {!matrix&&needed&&!report&&<div className="ab-loading" role="status">{error||"正在读取装配…"}
      {error&&<div className="std-actions">
        {!!picks.length&&<Button size="sm" variant="secondary" onClick={()=>fit({picks:[],undo:picks,active:""})}>清除试装</Button>}
        <Button size="sm" onClick={retry}>重试</Button>
      </div>}
    </div>}
    {matrix?<DoorMatrix {...{spec,book,measured,locate}}/>:
      needed&&report&&!hasReport?<div className="ab-loading">生效版本已变更<Button size="sm" onClick={reload}>重新读取</Button></div>:
      (!needed||hasReport)&&<>
      {needed&&!checking&&!!report?.issues.length&&<button className="ab-notice" onClick={()=>go("checks")}><CircleAlert/>{report.issues[0]} · 装配检查</button>}
      {checking&&report?<InspectPanel {...{book,spec,report,reveal,review,trial}} findings={issues}/>:
      stage&&report?<AssemblyViewer rows={actual} input={stageInput} {...{active,focus,change,retry}} ready={!!choices} request={request} consumed={()=>setRequest(undefined)}
        undo={undo?revert:undefined} problem={optionError||report.issues.join(" · ")}/>:
      list&&<>
        {measured&&optionError&&<button className="ab-notice" onClick={retry}>{optionError} · 重新读取</button>}
        {measured&&(picks.length>0||undo)&&<div className="ad-chips">
          {undo&&<button onClick={revert}><RotateCcw/>撤销试装</button>}
          {!!picks.length&&<button onClick={()=>change()}>清除试装</button>}</div>}
        <div className="ab-scroll ab-list" ref={listArea} onScroll={e=>{listPosition.current[place]=e.currentTarget.scrollTop;}}>
          <div className="ad-grid ad-label"><span>物料 / 套件</span><span>物料类型</span><span>每台用量</span>
            <span>装配方式</span><span>三维规则</span><span>成本归属</span><span>操作</span></div>
          {sections.map(({name,entries})=>{
            const items=entries.filter(matches),closed=!term&&fold.has(name),optional=name==="可选附件";
            if(term&&!items.length)return null;
            return <section key={name} className="ad-group" data-option={optional}>
              <button className="ab-group-name" aria-expanded={!closed} onClick={()=>{
                const next=new Set(fold);
                if(term)find("");
                if(closed)next.delete(name);else next.add(name);collapse(next);
              }}><ChevronRight/>{name}<b>{optional&&measured&&!choices?"…":items.length}</b>
                {!measured&&<small>{optional?"含随件":"按规则"}</small>}</button>
              {!closed&&items.map(r=>{
                const movable=book.review&&canMove(r),mark=checked.includes(r.id);
                const ready=r.stock.length>0&&r.stock.every(s=>{
                  const status=s.scopes[scopeOf(hand)];
                  return status?.technical&&status.configured&&!status.nameIssue&&status.kind!=="issue";
                });
                const icon=r.stock.find(s=>s.image)?.image;
                const foam=r.id==="@foam"||r.id==="@innerFoam";
                const label=foam?"工艺轨迹":ready?"有装配规则":r.id.startsWith("@inner/")||r.items[0]?.kind==="inner"?"随内门":"需核对三维规则";
                const select=()=>{focus(detailKey(r));show(r.id);};
                const preview=()=>locate(hand,detailKey(r));
                const ruleId=r.node||r.paths[0]?.id;
                const editableRule=ruleId&&book.nodes.some(n=>n.id===ruleId)?ruleId:undefined;
                return <div className="ad-grid ad-line" key={r.id} data-current={mark||active===detailKey(r)||active===r.id}>
                  <div className="ad-title">
                    {book.review&&<span className="ad-tick">{movable&&<input type="checkbox" checked={mark} disabled={!manage}
                      aria-label={"选择 "+r.name} onChange={()=>check(mark?checked.filter(k=>k!==r.id):[...checked,r.id])}/>}</span>}
                    <button className="ad-product" onClick={select} title={r.name+" · "+r.why}>
                      {r.owner&&<CornerDownRight/>}
                      <span className="ad-thumb"><Package/>{icon&&<img src={icon} loading="lazy" decoding="async" alt="" onError={e=>e.currentTarget.hidden=true}/>}</span>
                      <strong>{r.name}</strong>
                    </button>
                  </div>
                  {movable?<Menu.Root modal={false}><Menu.Trigger className="ad-kind" disabled={!manage} title={manage?"调整物料类型":"请先保存草稿或等待读取完成"}>
                    {typeName(r)}<ChevronDown/></Menu.Trigger><Menu.Portal><Menu.Content className="ad-menu" sideOffset={4}>{move.options([r])}</Menu.Content></Menu.Portal></Menu.Root>:
                    <span>{typeName(r)}</span>}
                  <button className="ad-qty" onClick={select} title={r.why}>{r.qty}</button>
                  <button data-role={r.role} className="ad-method" title={editableRule?"定位装配规则":"查看装配依据"}
                    onClick={()=>{if(editableRule){focus(detailKey(r));reveal(editableRule);}else select();}}>{r.owner&&r.role==="linked"?"随主件":modes[r.role]}</button>
                  <button className="ad-model" data-missing={label==="需核对三维规则"} onClick={select} aria-label={label} title={label}>
                    {label==="需核对三维规则"?<CircleAlert/>:ready?<Box/>:<Network/>}</button>
                  {foam&&book.canSetRate?<button className="ad-cost ar-link" title="查看或修改 R6 每米单价" onClick={()=>rates("foam")}>
                    {r.cost}<small>{r.costStatus||"查看单价"}</small></button>:
                    <span className="ad-cost" title={costBasis(r)}>{r.cost}{r.costStatus?.startsWith("待")&&<small>{r.costStatus}</small>}</span>}
                  <div className="ad-end">
                    {r.temporary&&<button className="ad-try" onClick={()=>change(r.temporary)}>{r.installed?"移除":"试装"}</button>}
                    <Menu.Root modal={false}><Menu.Trigger aria-label={r.name+" · 更多操作"}><Ellipsis/></Menu.Trigger>
                      <Menu.Portal><Menu.Content className="ad-menu" align="end" sideOffset={4}>
                        <Menu.Item onSelect={select}>查看装配依据</Menu.Item>
                        {foam&&book.canSetRate&&<Menu.Item onSelect={()=>rates("foam")}>维护每米单价</Menu.Item>}
                        {!!r.node&&book.nodes.some(n=>n.id===r.node)&&<Menu.Item onSelect={()=>reveal(r.node!)}>定位规则</Menu.Item>}
                        {book.previewModels&&(r.installed||r.rule&&!r.extra)&&<Menu.Item onSelect={preview}>三维定位</Menu.Item>}
                        {optional&&r.role==="optional"&&!measured&&book.previewModels&&<Menu.Item onSelect={()=>{setRequest({name:r.name,keys:r.items.map(i=>i.id)});go("stage");}}>预览试装</Menu.Item>}
                      </Menu.Content></Menu.Portal>
                    </Menu.Root>
                  </div>
                </div>;
              })}
            </section>;
          })}
          {term&&!rows.some(matches)&&<div className="std-empty">没有符合条件的物料</div>}
        </div>
      </>}
    </>}
    {move.dialog}
    {book.canSetRate&&<AssemblyRates start={ratePanel} close={()=>rates("")}/>}
    <Dialog open={!!info} onOpenChange={v=>{if(!v)show("");}}>
      <DialogContent className="arc-workbench-theme std-dialog ab-dialog" title={info?.name||"装配依据"} closeLabel="关闭" aria-describedby={undefined}>
        {info&&<Why {...{book,hand,review}} trial={measured?trial:undefined} row={info} edit={id=>{show("");reveal(id);}}/>}
      </DialogContent>
    </Dialog>
    <Dialog open={!!draft} onOpenChange={v=>{if(!v)params(undefined);}}>
      <DialogContent className="arc-workbench-theme std-dialog ab-dialog" title="参数试算" closeLabel="关闭" aria-describedby={undefined}>
        {draft&&<form onSubmit={e=>{e.preventDefault();if(valid(draft)){store({});show("");measure(true);check([]);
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
            <Button type="submit" size="sm" disabled={!valid(draft)}>应用参数</Button></div>
        </form>}
      </DialogContent>
    </Dialog>
  </section>;
}

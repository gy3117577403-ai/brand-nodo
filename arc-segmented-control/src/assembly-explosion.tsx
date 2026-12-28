import {kitWords} from "./ae-kits";
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,ArrowRight,Eye,EyeOff,Maximize2,Minimize2,ChevronDown,ChevronRight,FileDown,Focus,ImageDown,Layers,RotateCcw,Search,ScanLine,Undo2,X} from "lucide-react";
import {checkAssembly,formatPoint,installationResult,isProblem,parentName,pointOf,type CheckInput,type CheckLine} from "./explosion-check";
import type {Audit,Feature} from "./installation-features";
import {actualPoint,download,exportList,revisionName} from "./explosion-export";
import {assemblyTree,canInspect,canOpen,caption,contains,initialSelection,itemId,pathTo,presented,treeOrder,type Unit} from "./explosion-tree";
import {collapse,nextLevel,reveal} from "./explosion-motion";
import type {Connect} from "./explosion-viewer";
import {inspectPlacement,measureText,type Inspection} from "./explosion-dimensions";
import {describeRule} from "./standard-config";
import "./assembly-explosion.css";

const filters=["全部","异常","待确认","规则一致","已核对","人工调整","投影重叠"];
const overlap=(r:CheckLine)=>r.audit?.items.find(i=>i.id.startsWith("plate/")&&(i.values?.distance??0)<0);
const matches=(line:CheckLine,value:string)=>value==="全部"||value===installationResult(line)||
  value==="投影重叠"&&!!overlap(line)||
  value==="异常"&&isProblem(line)||value==="人工调整"&&line.manual;
const tone=(r:CheckLine)=>isProblem(r)?"error":installationResult(r)==="已核对"?"verified":installationResult(r)==="规则一致"?"rule":"pending";
const amountText=(n:number)=>n===0?"原位":n+"%";
const precision=(n:number)=>n&&n<.001?"<0.001":String(+n.toFixed(3));

type FocusProps={active?:Feature;focus:(f?:Feature)=>void};
function Features({audit,active,focus}:{audit:Audit}&FocusProps){
  return <section className="ex-features" aria-label="安装特征">
    <div><h4>安装特征 <small>mm</small></h4>
      {active?<button type="button" onClick={()=>focus()}>返回配件</button>:<span>点选看配合</span>}
    </div>
    {audit.items.map(i=><button type="button" className="ex-feature" key={i.id}
      aria-pressed={active===i} onClick={()=>focus(active===i?undefined:i)}>
      <strong>{i.title}</strong>
      <b data-tone={i.state==="配合异常"?"error":i.state==="几何符合"?"rule":"pending"}>{i.state}<ChevronRight/></b>
      <span>{i.reading}</span>
    </button>)}
    {active&&<dl aria-live="polite">
      <dt>规则</dt><dd>{active.rule}</dd>
      <dt>配件</dt><dd>{active.part}</dd>
      <dt>配合面</dt><dd>{active.mate}</dd>
      {active.proof&&<><dt>独立孔</dt><dd>{active.proof}</dd></>}
    </dl>}
    <p>{audit.source}</p>
    <p className="ex-limit">{audit.limit}</p>
  </section>;
}

function Details({node,inspection,c,back,active,focus}:{node:Unit;inspection:Inspection;c:CheckInput;back:(key:string)=>void}&FocusProps){
  const line=node.line!;
  const {row,instance,target,link}=line,at=actualPoint(line);
  const result=installationResult(line);
  const children=row?c.sheet.rows.filter(r=>r.depth&&r.path.startsWith(row.path+"/")):[];
  return <aside className="ex-detail" aria-label="配件核对依据">
    <div className="ex-meta"><span>#{line.no}　{line.group}</span><b data-tone={tone(line)}>{result}</b></div>
    {result==="配合异常"&&<p>原位{line.result} · 模型配合需复核</p>}
    <h3>{caption(node)}</h3>
    {caption(node)!==line.name&&<p>{line.name}</p>}
    {row&&<p>{row.code} · {row.modelCode||"未绑定模型"} {row.modelVersion?" V"+row.modelVersion:""}</p>}
    {line.audit&&<Features audit={line.audit} active={active} focus={focus}/>}
    {!!inspection.measures.length&&<table className="ex-measures">
      <caption>{inspection.schematic?"示意尺寸":"定位尺寸"} · mm</caption>
      <thead><tr><th>基准</th><th>规则</th><th>{inspection.schematic?"示意":"原位"}</th></tr></thead>
      <tbody>{inspection.measures.map(d=><tr key={d.label}>
        <td>{d.label}</td><td>{measureText(d.expected)}</td>
        <td data-diff={d.expected!=null&&d.actual!=null&&Math.abs(d.expected-d.actual)>1e-5||undefined}>{measureText(d.actual)}</td>
      </tr>)}</tbody>
    </table>}
    <div className="ex-message" data-tone={tone(line)}>
      <strong>{result==="配合异常"?"配合异常 · 定位"+line.result:line.result==="规则一致"?"独立核对待确认":line.result==="已核对"?"安装孔位已核对":line.result}</strong>
      <span>{line.reason}</span>{line.evidence&&<span>{line.evidence}</span>}
    </div>
    <section>
      <h4>安装位置</h4>
      <div className="ex-pair"><span>规则要求</span><b>{line.side}</b></div>
      <div className="ex-pair"><span>模型归属</span><b>{instance?parentName(instance.parent):"未取得实例"}</b></div>
      {(at||target)&&<details><summary>原位坐标与角差</summary>
        <small>柜体左前下角为原点 · X 右 / Y 后 / Z 上，mm</small>
        <div className="ex-pair"><span>{line.mount?.hardware==="seal"?"示意位置":"实际原位"}</span><b>{formatPoint(at)}</b></div>
        <div className="ex-pair"><span>规则位置</span><b>{formatPoint(target&&pointOf(target))}</b></div>
        {line.original&&<div className="ex-pair"><span>基础规则</span><b>{formatPoint(line.original)}</b></div>}
        {line.delta!=null&&line.angle!=null&&<div className="ex-pair"><span>距离 / 角差</span>
          <b>{precision(line.delta)} mm / {precision(line.angle)}°</b></div>}
      </details>}
    </section>
    <section>
      <h4>本柜装配规则</h4>
      <b>{line.edition||"无独立定位规则"}</b>
      {line.ruleText&&<p>{line.ruleText}</p>}
      {inspection.holeLabel&&<p>{inspection.holeLabel}</p>}
      {row&&<div className="ex-pair"><span>配料来源</span><b>{line.source} · {row.perUnit} {row.unit} / 台</b></div>}
      {row&&(row.specification||row.rule?.groups?.length)&&<details key={row.id}>
        <summary>物料与标配依据{row.standard&&row.ruleVersion>0?" · 配料 V"+row.ruleVersion:""}</summary>
        {row.specification&&<p>{row.specification}</p>}
        {row.rule?.groups?.length&&row.rule.qty?<p>{describeRule(row.rule,c.sheet.rows)}</p>:null}
      </details>}
      {!!children.length&&<details><summary>总成子件 {children.length} 项 · 不重复计件</summary>
        {children.map(r=><p key={r.path}>{r.name} × {r.perUnit}</p>)}</details>}
      {row&&c.sheet.mountOffers?.some(offer=>offer.code===row.code)&&<small>库中有新版，未用于本次核对。</small>}
    </section>
    {link&&<button type="button" className="ex-back" onClick={()=>back(link)}><Focus/>返回装配清单定位</button>}
    <small>仅核对当前三维模型的安装点。规则一致仍需独立依据，实物装配及加工放行另行确认。</small>
  </aside>;
}


type Props={input:CheckInput;initialKey:string;initialGroup:string[];connect:Connect;close:()=>void;back:(key:string)=>void};
export function AssemblyExplosion({input:c,connect,close,back,initialKey,initialGroup}:Props){
  const s=c.plan.spec,title=s.model+" · "+[s.width,s.height,s.depth].join(" × ")+" mm · "+revisionName(c);
  const [rows]=useState(()=>checkAssembly(c));
  const [tree]=useState(()=>assemblyTree(s,c.reading,rows));
  const {root}=tree;
  const [order]=useState(()=>treeOrder(tree));
  const [first]=useState(()=>initialSelection(tree,initialKey,initialGroup));
  const [selected,choose]=useState(first),[open,expand]=useState(()=>reveal(new Set([root.id]),first));
  const [folds,display]=useState(()=>reveal(new Set(order.filter(n=>canOpen(n)&&(order.length<=32||n===root)).map(n=>n.id)),first));
  const [amount,slide]=useState(100),[solo,isolate]=useState(!!first.line&&canInspect(first));
  const [through,see]=useState(false),[labels,number]=useState(true),[reverse,turn]=useState(false);
  const [wide,enlarge]=useState(false),[hover,highlight]=useState<Unit>();
  const [featureId,setFeature]=useState<string>();
  const [hidden,hide]=useState(new Set<string>());
  const [partsOnly,restrict]=useState(false),[browse,showTree]=useState(false);
  const inParts=(n:Unit)=>!!n.line||n.id.startsWith("weldment/");
  const [partPaths]=useState(()=>new Set(order.filter(inParts).flatMap(pathTo)));
  const [query,search]=useState(""),[filter,limit]=useState("全部"),[error,fail]=useState("");
  const list=useRef<HTMLDivElement>(null),stage=useRef<ReturnType<Connect>|null>(null);
  const exit=useRef<HTMLButtonElement>(null);
  const term=query.trim().toLowerCase(),filtered=!!term||filter!=="全部";
  const matchesName=(n:Unit)=>{
    const r=n.line;
    return [caption(n),n.name,kitWords(r?.row?.code??""),r?.no,r?.side,r?.group,r?.row?.modelCode,r?.row?.code,r?.reason,r?.ruleText,
      ...(r?.audit?.items.flatMap(i=>[i.title,i.reading,i.state])??[])].join(" ").toLowerCase().includes(term);
  };
  const found=order.filter(n=>(!partsOnly||inParts(n))&&(filter==="全部"||n.line&&matches(n.line,filter))&&matchesName(n));
  const visible=new Set(filtered?found.flatMap(pathTo):order.filter(n=>(!partsOnly||partPaths.has(n))&&presented(n,folds)===n));
  const entries=found.filter(n=>n.line);
  const line=selected.line,index=entries.indexOf(selected),counts=filters.map(f=>rows.filter(r=>matches(r,f)).length);
  const active=solo?line?.audit?.items.find(i=>i.id===featureId):undefined;
  const feature=active?.marks.length?active:undefined;
  const inspection=useMemo(()=>line?{...inspectPlacement(line,c),feature}:undefined,[line,c,feature]);
  function focus(f?:Feature){
    setFeature(f?.id);turn(false);
    if(f){isolate(true);number(true);see(false);}
  }
  const level=Math.max(1,...order.filter(n=>open.has(n.id)).map(n=>n.depth+1));
  const all=order.filter(canOpen),full=all.length===open.size;
  const branchFocus=selected!==root&&!line&&selected.id!=="unassigned"&&order.some(n=>n.surfaces.length&&contains(selected,n));
  const path=pathTo(selected);
  const illustrative=!!inspection?.schematic;
  const movedParent=!solo&&amount>0&&path.slice(0,-1).some(u=>u.offset.lengthSq()>0);
  const pointLabel=illustrative?"示意位置":movedParent?"父件安装点":solo?"安装点":"实际原位";
  const originLabel=illustrative?"合柜参照":"合柜原位";
  const hot=hover&&(filtered?hover:presented(hover,folds));
  const siblings=line&&order.flatMap(n=>n.line&&(n.line.row&&n.line.row.id===line.row?.id||
    line.link==="foam"&&n.line.link==="foam")?[n.line]:[]);
  function clear(){search("");limit("全部");}
  function revealRow(n:Unit){
    display(prev=>reveal(prev,n));
    hide(prev=>{
      if(!prev.size)return prev;
      const ids=new Set(prev);
      for(const a of pathTo(n))ids.delete(a.id);
      if(n.line)for(const hand of [n.carrier,n.line.parent]){ids.delete(String(hand));ids.delete(hand+"/skin");}
      return ids;
    });
  }
  function select(n:Unit){
    if(filter==="投影重叠"&&n.line&&overlap(n.line))focus(overlap(n.line));
    else if(!active||!n.line?.audit?.items.some(i=>i.id===active.id))setFeature(undefined);
    if(filtered&&!found.includes(n))clear();
    if(!partPaths.has(n))restrict(false);
    showTree(false);
    revealRow(n);
    if(canOpen(n)&&open.has(n.id)){
      expand(collapse(tree,open,n));
    }else{
      expand(reveal(open,n,true));
      if(canOpen(n))display(prev=>reveal(prev,n,true));
    }
    if(!amount&&!n.line)slide(100);
    isolate(!!n.line&&canInspect(n));
    if(n!==selected)turn(false);
    choose(n);
  }
  function disclosure(n:Unit){
    if(filtered)clear();
    display(prev=>{
      const next=new Set(prev);
      if(filtered||prev.has(n.id))next.delete(n.id);else next.add(n.id);
      return next;
    });
  }
  function visibility(n:Unit){
    const ids=new Set(hidden);
    if(pathTo(n).some(a=>ids.has(a.id))){
      for(const a of pathTo(n))ids.delete(a.id);
    }else{
      ids.add(n.id);
      if(contains(n,selected)){choose(root);isolate(false);}
    }
    hide(ids);highlight(undefined);
  }
  const click=useRef<(u:Unit)=>void>(()=>{});
  click.current=u=>{select(u);};
  function previous(){
    const branch=path.slice().reverse().find(n=>open.has(n.id));
    if(branch&&branch!==root){
      expand(collapse(tree,open,branch));choose(branch);
    }else{
      expand(new Set(all.filter(n=>open.has(n.id)&&n.depth<level-1).map(n=>n.id)));
      choose(root);
    }
    clear();isolate(false);
  }
  function advance(allLevels:boolean){
    const steps=allLevels?new Set(all.map(n=>n.id)):nextLevel(tree,open);
    expand(steps);display(prev=>new Set([...prev,...steps]));
    if(!amount)slide(100);
    choose(root);isolate(false);clear();
  }
  function reset(){
    setFeature(undefined);
    expand(new Set());choose(root);clear();slide(100);isolate(false);see(false);turn(false);hide(new Set());
    stage.current?.home();
  }
  useLayoutEffect(()=>{
    exit.current?.focus({preventScroll:true});
    try{
      const viewer=connect(tree,u=>click.current(u),n=>{
        highlight(n);
        if(n)requestAnimationFrame(()=>{
          const row=list.current?.querySelector<HTMLElement>("[data-hot]");
          if(row&&list.current){
            const rect=row.getBoundingClientRect(),box=list.current.getBoundingClientRect();
            if(rect.top<box.top||rect.bottom>box.bottom)list.current.scrollTop+=rect.top-box.top-box.height/2+rect.height/2;
          }
        });
      });
      stage.current=viewer;
      return ()=>{viewer.dispose();stage.current=null;};
    }catch{fail("三维视图未就绪，请退出后重试。仍可查阅装配清单。");}
  },[connect,tree]);
  useLayoutEffect(()=>{
    stage.current?.update({selected,open,amount,through,reverse,labels,solo,hidden,hover,inspection});
  },[selected,open,amount,through,reverse,labels,solo,hidden,hover,inspection]);
  useLayoutEffect(()=>{
    if(!wide)return;
    const host=exit.current?.closest<HTMLElement>(".auto-shell");
    if(!host)return;
    // Move only the paint layer to the top. Reparenting would reset WebGL.
    host.setAttribute("popover","manual");host.showPopover?.();
    const escape=(e:KeyboardEvent)=>{if(e.key==="Escape"){e.preventDefault();enlarge(false);}};
    window.addEventListener("keydown",escape,true);
    return ()=>{
      window.removeEventListener("keydown",escape,true);
      if(host.matches(":popover-open"))host.hidePopover();
      host.removeAttribute("popover");
    };
  },[wide]);
  useEffect(()=>{
    const root=list.current;
    if(!root||!stage.current)return;
    const observer=new IntersectionObserver(entries=>{
      const incoming=entries.filter(e=>e.isIntersecting).map(e=>e.target as HTMLCanvasElement);
      if(!incoming.length)return;
      stage.current?.paintIcons(incoming);
      incoming.forEach(c=>observer.unobserve(c));
    },{root,rootMargin:"70px"});
    root.querySelectorAll("canvas[data-thumb]").forEach(c=>observer.observe(c));
    return ()=>observer.disconnect();
  },[folds,term,filter,tree,partsOnly,browse]);
  useEffect(()=>{
    const container=list.current,entry=container?.querySelector<HTMLElement>('[aria-current="true"]');
    if(!container||!entry)return;
    const r=entry.getBoundingClientRect(),box=container.getBoundingClientRect();
    if(r.top<box.top||r.bottom>box.bottom)container.scrollTop+=r.top-box.top-box.height/2+r.height/2;
  },[selected,partsOnly,browse]);
  function picture(){
    const desc=(line?"#"+line.no+" "+line.name+" · "+(installationResult(line)==="规则一致"?"规则一致，独立核对待确认":installationResult(line)):selected.name)+
      (feature?" · "+feature.title+" · 合柜原位":" · 展开至 "+level+" 级 · "+(open.size?"间距 "+amountText(amount):"原位"))+" · 仅供位置复核";
    const legend=feature?feature.reading+" · "+line?.audit?.limit:!labels?"标注已关闭":!line?"装配结构示意 · 数字对应核对清单":!line.instance?(line.target?"无实体 · 橙色十字为规则位置":"无可定位的三维实例"):
      solo?(illustrative?"示意尺寸 · 待确认":"尺寸取自合柜原位与本柜生效规则")+(amount?" · 虚线表示分离方向":" · 贴合原位"):
      "○ "+pointLabel+(movedParent?"　● "+originLabel:"");
    const out=stage.current?.snapshot(title,desc,legend+(labels&&line?.result==="位置偏差"?"　⊕ 规则位置":""));
    out?.toBlob(blob=>{if(blob)download(blob,s.model+"-爆炸图-"+(line?.no??level+"级")+".png");else fail("图像导出失败");});
  }
  return <div className="ex-layout" data-wide={wide||undefined} data-browse={browse||undefined}>
    <div className="ex-bar">
      <strong><Layers/>分级爆炸<span>{s.model} · {revisionName(c)}</span></strong>
      <div className="ex-counts" aria-label="核对统计">
        {filters.slice(0,5).map((f,i)=><button type="button" key={f} aria-pressed={filter===f}
          title={f==="已核对"?"需要可追溯的独立依据，所有必要配合项均须确认":f==="规则一致"?"原位与本柜规则相符，配合仍需核对":
            f==="异常"?"模型配合、位置或实例异常，优先于定位结论显示":f}
          onClick={()=>{search("");limit(f);showTree(true);}}>{f==="全部"?"全部配件":f}<b>{counts[i]}</b></button>)}
      </div>
      <div className="ex-tools">
        <button type="button" aria-pressed={wide} onClick={()=>enlarge(!wide)}>{wide?<Minimize2/>:<Maximize2/>}{wide?"退出全屏":"全屏"}</button>
        <button type="button" disabled={!!error} onClick={picture}><ImageDown/>导出视图</button>
        <button type="button" onClick={()=>download(new Blob([exportList(c,rows,tree)],{type:"text/csv;charset=utf-8"}),s.model+"-爆炸清单.csv")}>
          <FileDown/>导出清单</button>
        <button type="button" ref={exit} onClick={close} className="ex-exit"><X/>退出爆炸</button>
      </div>
    </div>
    <aside className="ex-list" aria-label="装配结构树">
      <div><strong>装配结构</strong><span>{filtered?"匹配 "+entries.length+" 项":(c.reading.cad?"CAD":"参数化")+" · 单台"}</span>
        <button type="button" aria-pressed={partsOnly} title="目录仅保留清单配件及其上级，模型不变" onClick={()=>{
          if(!partsOnly)display(new Set(all.map(n=>n.id)));
          restrict(!partsOnly);
        }}>仅配件</button>
      </div>
      <label><Search/><input type="search" placeholder="名称、编码或位置" aria-label="搜索配件" value={query}
        onChange={e=>search(e.target.value)}/></label>
      <div className="ex-scroll" ref={list}>
        {order.filter(n=>visible.has(n)).map(n=>{
          const r=n.line,branch=canOpen(n),opened=filtered||folds.has(n.id),dim=pathTo(n).some(a=>hidden.has(a.id));
          const name=caption(n),active=n===selected;
          const note=r?.mount?.hardware==="hinge"&&r.reference?"标高 "+r.reference.y+" mm":
            r?.mount?.profile==="lock"?r.row?.modelCode:r&&overlap(r)?.reading;
          const hint=r?((note||(!r.instance?r.reason:name!==n.name?n.name:r.side))+(r.manual?" · 人工调整":"")):
            branch?(partsOnly?n.children.filter(a=>partPaths.has(a)).length:n.children.length)+" 个子项"+(open.has(n.id)?" · 已拆开":""):n.id.endsWith("/skin")?"安装基准":n.id.startsWith("weldment/")?"总成内含":"结构件";
          return <div key={n.id} className="ex-row" data-branch={branch||undefined} data-depth={n.depth}
            data-active={active||undefined} data-hot={hot===n||undefined} data-hidden={dim||undefined}
            style={{paddingLeft:Math.min(4,n.depth-1)*12}}
            onMouseEnter={()=>highlight(n)} onMouseLeave={()=>highlight(undefined)}>
            {branch?<button type="button" className="ex-twist" aria-expanded={opened} aria-label={(opened?"收起目录 ":"展开目录 ")+n.name}
              onClick={()=>disclosure(n)}>{opened?<ChevronDown/>:<ChevronRight/>}</button>:<i/>}
            <button type="button" className="ex-entry" aria-current={active}
              title={pathTo(n).map(a=>a.name).join(" / ")+(r?" · "+r.side+" · "+r.reason:branch?open.has(n.id)?" · 收拢模型":" · 拆开模型":"")}
              onFocus={e=>{if(e.target.matches(":focus-visible"))highlight(n);}} onBlur={()=>highlight(undefined)} onClick={()=>select(n)}>
              {branch||n.surfaces.length?<canvas data-thumb={n.id} width={96} height={96} aria-hidden="true"/>:<span className="ex-no-model">—</span>}
              <span><strong>{name}</strong><small>{r&&<b>#{r.no}</b>}{hint}</small></span>
              {r&&<b data-tone={tone(r)}>{installationResult(r)}</b>}
            </button>
            {n!==root&&(branch||!!n.surfaces.length)&&<button type="button" className="ex-eye" aria-label={(dim?"显示 ":"隐藏 ")+name}
              title={dim?"显示此项":"隐藏此项"} onClick={()=>visibility(n)}>{dim?<EyeOff/>:<Eye/>}</button>}
          </div>;
        })}
        {!visible.size&&<div className="ex-none">没有匹配项<button type="button" onClick={()=>{clear();restrict(false);}}>显示全部</button></div>}
      </div>
      <footer>
        {counts[6]>0&&<button type="button" aria-pressed={filter==="投影重叠"}
          onClick={()=>{limit(filter==="投影重叠"?"全部":"投影重叠");search("");}}>投影重叠 {counts[6]}</button>}
        {counts[5]>0&&<button type="button" aria-pressed={filter==="人工调整"} onClick={()=>limit(filter==="人工调整"?"全部":"人工调整")}>人工调整 {counts[5]}</button>}
        {hidden.size>0&&<button type="button" onClick={()=>hide(new Set())}>显示隐藏项 ({hidden.size})</button>}
        {filtered?<button type="button" onClick={clear}>清除筛选</button>:!hidden.size&&!counts[6]&&<span>箭头收放目录 · 点总成拆解模型</span>}
      </footer>
    </aside>
    <div className="ex-toolbar">
      <div className="ex-path" aria-live="polite" title={path.map(n=>n.name).join(" / ")}>
        <b>{open.size?"展开至 "+level+" 级":"第 1 级"}</b><strong>{selected===root?(open.size?"整柜总装":"整柜原位"):path.slice(1).map(caption).join(" / ")}</strong>
      </div>
      <div className="ex-tools">
        {line&&<button type="button" className="ex-compact" onClick={()=>showTree(!browse)}>{browse?"核对依据":"结构树"}</button>}
        {branchFocus&&<button type="button" aria-pressed={solo} onClick={()=>isolate(!solo)}><Focus/>{solo?"查看整柜":"聚焦总成"}</button>}
        <button type="button" aria-pressed={labels} onClick={()=>number(!labels)}>{line&&solo?"规则标注":"标注"}</button>
        <button type="button" aria-pressed={through} onClick={()=>see(!through)}>透视</button>
        <button type="button" aria-pressed={reverse} onClick={()=>turn(!reverse)}>背面</button>
        <button type="button" aria-label="复位视角" title="复位视角" onClick={()=>{turn(false);stage.current?.home();}}><RotateCcw/></button>
      </div>
    </div>
    <div className="ex-bottom">
      {error?<span role="alert">{error}</span>:feature?<div className="ex-legend ex-feature-key">
        <span>合柜原位</span><i>配件</i><i>配合面</i>{feature.marks.some(m=>m.role==="rule")&&<i>参考线</i>}
        {feature.section?.outside&&<b>● 越界点</b>}
        <button type="button" onClick={()=>focus()}>返回爆炸图</button>
      </div>:line?<div className="ex-legend">
        {solo&&inspection?.measures.length?<span>{illustrative?"示意尺寸":"原位尺寸"} · mm</span>:line.instance?<span>○ {pointLabel}</span>:<span>无可定位的三维实例</span>}
        {solo&&line.instance&&<em>{amount?"虚线连接安装位置":"已合至原位"}</em>}
        {solo&&amount>0&&<button type="button" onClick={()=>slide(0)}>贴合原位</button>}
        {solo&&!amount&&<button type="button" onClick={()=>slide(100)}>分离查看</button>}
        {line.instance&&movedParent&&<em>● {originLabel}</em>}
        {line.target&&(!line.instance||line.result==="位置偏差")&&<b>⊕ 规则位置</b>}
      </div>:<div className="ex-legend">
        <span>{!open.size?"展开整柜，查看各总成":full||solo?"点配件或编号查看安装依据":"点总成继续拆解，再点名称收拢"}</span>
        <small>拖动旋转 · 滚轮缩放</small>
      </div>}
      <div className="ex-slider">
        <button type="button" disabled={!open.size} onClick={previous}><ArrowLeft/>上一级</button>
        <button type="button" disabled={full} className="ex-next" onClick={()=>advance(false)}>{open.size?"下一级":"展开整柜"}<ArrowRight/></button>
        <button type="button" disabled={full} onClick={()=>advance(true)}>全部展开</button>
        <button type="button" onClick={reset}><Undo2/>一键复原</button>
        <label>间距<input type="range" min="0" max="100" value={open.size&&!feature?amount:0} disabled={!open.size||!!feature}
          aria-label="爆炸间距" onChange={e=>slide(+e.target.value)}/><output>{open.size&&!feature?amount:0}%</output></label>
      </div>
    </div>
    {line&&<div className="ex-inspect">
      <header>
        <button type="button" aria-label="上一件" disabled={index<=0} onClick={()=>select(entries[index-1])}><ArrowLeft/></button>
        <button type="button" disabled={!canInspect(selected)} aria-pressed={solo} onClick={()=>isolate(!solo)}>
          <ScanLine/>{solo?"整柜位置":"安装特写"}</button>
        <button type="button" aria-label="下一件" disabled={index<0||index===entries.length-1} onClick={()=>select(entries[index+1])}><ArrowRight/></button>
        <button type="button" aria-label="关闭核对依据" onClick={()=>{choose(selected.parent!);isolate(false);}}><X/></button>
      </header>
      {siblings&&siblings.length>1&&<div className="ex-instances" data-many={siblings.length>3||undefined} aria-label="同款实例">
        <span>同款 {siblings.length} 件</span>
        {siblings.map(r=>{
          const item=tree.nodes.get(itemId(r))!;
          const station=r.mount?.hardware==="hinge"||r.mount?.hardware==="tube"?
            r.side.replace(/框|门外|门内| · /g,""):r.mount?.hardware==="seal"||r.link==="foam"?r.side:"";
          return <button type="button" key={r.key} aria-pressed={r===line} title={"#"+r.no+" "+caption(item)}
            onClick={()=>select(item)}>{station||r.no}</button>;
        })}
      </div>}
      <Details key={line.key} c={c} node={selected} inspection={inspection!} back={back} active={active} focus={focus}/>
    </div>}
  </div>;
}

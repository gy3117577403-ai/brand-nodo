import {Fragment, useEffect, useMemo, useRef, useState} from "react";
import {Box, ChevronDown, Download, Layers3, LocateFixed, RefreshCw, ShieldCheck, Undo2} from "lucide-react";
import {Thumbnail,posterKey} from "./mount-directory-parts";
import type {Manager} from "./price-list-filters";
import type {Entry,Query} from "./price-list-data";
import {normalize,partFacts} from "./price-list-data";
import {amount,type PriceRecord} from "./price-library-api";
import {doorName,legend,sourceLabel} from "./material-hub-data";
import {aligned,complete,exportModels,modelTitle,type ModelGroup,type ModelMember,type ModelRegister} from "./ae-model-register";
import "./ae-model-management.css";

type Props={
  book?:ModelRegister; manager:Manager; query:Query; catalog:Entry[]; failed:boolean;
  open:(item:PriceRecord,ids:string[],origin:HTMLElement)=>void;
  retry:()=>void; reset:()=>void;
};
const kinds=["在用","套件","名称异常","缺少模型","关联异常","待适配","已移出","移出前有记录"] as const;
type Kind=typeof kinds[number];
function accepted(g:ModelGroup,kind:Kind){
  switch(kind){
    case "套件":return !!g.kit;
    case "名称异常":return g.names;
    case "缺少模型":return g.missing;
    case "关联异常":return !!g.errors.length||g.cells.some(c=>c.kind==="issue"&&!g.missing);
    case "待适配":return !g.matched&&!g.problem&&!g.missing;
    case "移出前有记录":return g.retained;
    default:return true;
  }
}
const unique=(values:string[])=>Array.from(new Set(values.filter(Boolean)));
const percent=(value:number,total:number)=>total?(value===total?100:Math.floor(1000*value/total)/10)+"%":"—";
function Rates({price,unit}:{price?:Entry;unit:string}){
  if(!price||price.p.priceHidden)return null;
  const val=(n:number|null)=>n==null?"无":amount(n)+" / "+unit;
  return <span>单价 {val(price.price)} <span className="am-split"/> 面价 {val(price.face)}</span>;
}

export function ModelManagement({book,manager:m,catalog,query:q,open,retry,failed,reset}:Props){
  const [kind,choose]=useState<Kind>("在用");
  const [detail,expand]=useState("");
  const [selected,select]=useState("");
  const pane=useRef<HTMLDivElement>(null);
  const entries=useMemo(()=>new Map(catalog.map(e=>[e.id,e])),[catalog]);
  const gone=kind==="已移出"||kind==="移出前有记录";
  const words=normalize(q.text).split(/\s+/).filter(Boolean);
  const source=(g:ModelGroup)=>(!q.origin||q.origin==="all"||g.items.some(e=>e.p.kind===q.origin))&&words.every(w=>g.terms.includes(w));
  const eligible=book?.removed.filter(g=>source(g)&&g.items.some(m=>m.removed?.targets.some(t=>book.keys.some(k=>k.split(":")[0]===t))))??[];
  const here=book?.active.filter(source)??[];
  const subset=(k:Kind)=>(k==="已移出"||k==="移出前有记录"?eligible:here).filter(g=>accepted(g,k));
  const rows=subset(kind);
  const ids=rows.map(g=>g.head.p.id);
  useEffect(()=>{pane.current?.scrollTo(0,0);expand("");select("");},[q.text,q.origin,q.hand,m.filter,kind]);
  if(!book)return <div className="pc-empty" role="status">{failed?"暂时无法读取装配目录":"正在核对 AE 箱模型…"}
    <button type="button" onClick={retry}><RefreshCw size={14}/>重新读取</button></div>;
  const blocked=failed||book.stale;
  const toggle=(g:ModelGroup)=>{
    select("");
    expand(detail===g.id?"":g.id);
    if(detail!==g.id)window.requestAnimationFrame(()=>{
      const cell=document.getElementById("am-"+g.head.p.id);
      const view=pane.current;
      if(!cell||!view)return;
      const limit=view.getBoundingClientRect(),row=cell.getBoundingClientRect();
      const offset=Math.min(row.bottom-limit.bottom+6,row.top-limit.top-85);
      if(offset>0)view.scrollBy({top:offset,behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
    });
  };
  function locate(g:ModelGroup,key:string,item?:ModelMember){
    const pair=g.cells.find(c=>c.key===key);
    const s=item?.states[key]??pair?.state;
    if(!s||g.removed||blocked)return;
    m.review(s.preview||item?.p.id||g.head.p.id,false,key,!!pair?.done||s.kind==="trial");
  }
  function facts(g:ModelGroup){
    const part=g.entries.find(v=>v.p.id===selected)??g.head;
    const price=entries.get(g.kit?g.head.p.id:part.p.id);
    const order=ids.map(id=>id===g.head.p.id?part.p.id:id);
    const rate=g.items.filter(x=>x.host===part.p.id);
    const history=part.p.modelHistory?.filter(v=>v.version!==part.version)??[];
    const sameDrawing=g.entries.filter(x=>x.model&&x.model===part.model);
    return <div className="am-details" id={"am-"+g.head.p.id}>
      <div className="am-basics">
        <div className="am-line">
          <strong>{g.name}</strong>
          {!g.kit&&g.name!==part.name&&<b>{part.name}</b>}
          <span>{sourceLabel(part.p)} · {part.p.section||"未分类"}</span>
          {g.kit&&<span>1 套 · {g.kit.labels.join(" + ")}</span>}
          {!g.kit&&g.entries.length>1&&<select aria-label="切换实物规格" value={part.p.id} onChange={e=>select(e.target.value)}>
            {g.entries.map(v=><option key={v.p.id} value={v.p.id}>{partFacts(v.p)} · {v.code}</option>)}
          </select>}
        </div>
        <div className="am-line"><span>模型</span><b>{(g.kit?g.entries:[part]).map(modelTitle).join(" / ")}</b>
          {sameDrawing.length>1&&<small>同物料 {sameDrawing.length} 个规格共用外形</small>}</div>
        <div className="am-line"><span>物料编码</span>{(g.kit?g.entries:[part]).map(v=>v.code).join(" / ")}
          {!!history.length&&<small>历史版次 {history.map(v=>"V"+v.version).join("、")}</small>}</div>
        <div className="am-line">
          {(!g.kit||price?.group?.paired)&&<Rates price={price} unit={g.kit?"套":part.p.unit}/>}
          {!!rate.length&&<span>另有 {rate.length} 条价档</span>}
        </div>
        {rate.map(v=><div className="am-line" key={v.p.id}>
          <span>{v.code} · {v.p.specification}</span><Rates price={entries.get(v.p.id)} unit={v.p.unit}/>
        </div>)}
        {g.guard&&<small className="am-guard"><ShieldCheck size={14}/>{g.guard}</small>}
        {(g.names||!!g.errors.length||g.missing)&&<div className="am-error">{[...g.errors,g.missing?"当前版缺少模型":"",g.names?"标准配置与物料名称不一致":""].filter(Boolean).join(" · ")}</div>}
      </div>
      <div className="am-doors">
        {g.removed?<><strong>移出 AE 箱 · 第 {unique(g.items.map(x=>String(x.removed?.batch))).join("、")} 批</strong>
          <span>{g.head.removed?.date?.slice(0,10)}　原适用 {unique(g.items.flatMap(x=>x.removed?.targets??[])).join("、")}</span>
          <span>{g.retained?"留有历史匹配记录，重新关联后按当前版次和规则核对。":"未查到保留的匹配记录。"}</span></>:
          g.cells.filter(c=>c.shown).map(c=>{
            const status=part.states[c.key]??(g.kit?c.state:undefined);
            const states=(g.kit?g.entries:[part]).flatMap(x=>x.states[c.key]?[x.states[c.key]]:[]);
            const explain=unique(states.map(s=>s.why)).join(" / ")||(status?c.why:"此规格未关联本门型");
            const flags=unique(states.flatMap(s=>[s.sales?"":"销售关联缺失",s.technical?"":"技术未匹配",
              s.configured?"":"未配置",s.nameIssue?"名称差异":""]));
            return <div className="am-door" key={c.key}>
              <button type="button" disabled={!status||blocked} onClick={()=>locate(g,c.key,part)} title="查看装配规则和位置">
                <LocateFixed size={14}/>{doorName(c.key)}</button>
              <span><b>{g.kit?c.label:status?.label??"不适用"}</b> {explain}
                {status&&<small>{status.source} {status.usage}　{states.length&&states.every(aligned)&&!g.errors.length?
                  "物料、标配、销售与技术一致":flags.join(" · ")||c.label}</small>}
              </span>
            </div>;
          })}
      </div>
      <div className="am-tools">
        <button type="button" onClick={e=>open(part.p,order,e.currentTarget)}>模型与详情</button>
        {g.removed?<button type="button" disabled={blocked||!!g.kit} onClick={()=>m.associate([g.head.p],m.filter,"append")}>
          <Undo2 size={14}/>重新关联</button>:<>
          <button type="button" disabled={blocked} onClick={()=>m.review(part.p.id,false,g.cells.find(c=>c.shown)?.key)}>装配规则</button>
          {!g.kit&&part.p.selectable!==false&&<button type="button" disabled={blocked} onClick={()=>m.edit("standards",part.p)}>配置规则</button>}
          {!g.protected&&part.p.selectable!==false&&<button type="button" disabled={blocked} onClick={()=>m.associate([g.head.p],m.filter,"remove")}>移出柜型</button>}
        </>}
      </div>
    </div>;
  }
  return <div className="am-board">
    <div className="am-overview">
      <div className="am-counts"><strong><Layers3 size={17}/>AE 箱 · 模型管理</strong>
        <span>{book.active.length} 组物料　{book.parts.length} 条实物规格　{book.models} 个模型　{book.matched} 次技术匹配</span>
        <div className="am-stats">{book.counts.map(c=><small key={c.key}
          title={doorName(c.key)+" · "+c.done+" 组匹配，共 "+c.total+" 组适用，"+c.parts+" 条实物规格有技术匹配"}>
          {doorName(c.key)} <b>{blocked?"—":c.done+" / "+c.total}</b> 组
        </small>)}</div>
      </div>
      {book.metrics.map(v=><div className="am-metric" tabIndex={0} key={v.label} title={v.detail} aria-label={v.label+" "+v.value+"/"+v.total+" "+v.detail}>
        <span>{v.label}</span><b>{blocked?"—":percent(v.value,v.total)}</b><small>{v.value} / {v.total} {v.unit}</small>
        <meter value={blocked?0:v.value} min={0} max={v.total||1}/></div>)}
    </div>
    <div className="am-command">
      <div role="group" aria-label="按模型情况筛选">
        {kinds.map(k=><button key={k} type="button" aria-pressed={kind===k} onClick={()=>choose(k)}>
          {k}<small>{subset(k).length}</small></button>)}
      </div>
      <div><button type="button" onClick={retry} title="刷新物料和装配状态" aria-label="刷新物料和装配状态"><RefreshCw size={15}/></button>
        <button type="button" onClick={()=>exportModels(rows,book.keys)} disabled={blocked||!rows.length}><Download size={14}/>导出明细</button></div>
    </div>
    {blocked&&<div role="status" className="am-error">物料和装配目录版本尚未同步，请刷新后再维护。</div>}
    <div className="am-scroll" ref={pane}>
      <table aria-label="AE 箱模型与装配对应关系">
        <thead><tr>
          <th>物料 / 型号</th><th>规格 / 材质</th><th>模型 / 版次</th>
          {book.keys.map(k=><th className="am-hand" key={k}>{doorName(k)}</th>)}
          <th>{gone?"历史匹配":"装配方式"}</th><th>{gone?"移出批次":"配置属性"}</th><th>管理</th>
        </tr></thead>
        <tbody>{rows.map(g=>{
          const p=g.head.p,opened=g.id===detail;
          const titles=unique(g.entries.filter(x=>x.present).map(modelTitle));
          const specs=unique(g.entries.map(x=>partFacts(x.p)));
          const specification=g.kit?"1 套 · "+g.kit.labels.join("、"):specs.join(" / ");
          const hint=g.removed?"—":g.configs.join(" / ")||"—";
          return <Fragment key={g.id}>
            <tr data-shown={opened||undefined}>
              <td><div className="am-item">
                <Thumbnail key={posterKey(p)} item={p} titleOverride={g.name} preview={()=>open(p,ids,pane.current!)}/>
                <button type="button" className="am-name" aria-expanded={opened} onClick={()=>toggle(g)} title={g.name}>{g.name}</button>
              </div></td>
              <td title={specification}>{specification}</td>
              <td title={titles.join(" / ")}><button type="button" className="am-version" onClick={e=>open(p,ids,e.currentTarget)}>
                <Box size={13}/><span>{titles[0]||"无模型"}</span>{titles.length>1&&<b>+{titles.length-1}</b>}
              </button></td>
              {g.cells.map(c=><td key={c.key} className="am-hand"><div className="mh-fit">
                <button type="button" disabled={!c.shown||blocked} aria-label={g.name+" "+doorName(c.key)+" "+c.label}
                  title={c.label+(c.why?" · "+c.why:"")} onClick={()=>c.done?locate(g,c.key):toggle(g)}><i data-kind={c.kind}/></button>
              </div></td>)}
              <td title={g.method} data-problem={g.problem||g.missing||undefined}>{g.method}</td>
              <td title={hint}>{g.removed?"#"+g.head.removed?.batch:hint}</td>
              <td><button type="button" aria-expanded={opened} onClick={()=>toggle(g)} className="am-more">
                {opened?"收起":"详情"}<ChevronDown size={13}/></button></td>
            </tr>
            {opened&&<tr><td className="am-unfold" colSpan={6+book.keys.length}>{facts(g)}</td></tr>}
          </Fragment>;
        })}</tbody>
      </table>
      {!rows.length&&<div className="pc-empty"><Box size={22}/>当前条件下没有物料
        <button type="button" onClick={()=>{reset();choose("在用");}}>清空筛选</button></div>}
    </div>
    <footer className="am-footer"><strong role="status">{rows.length} 组</strong>
      {gone?<span>{book.retained} 组留有历史记录，已从在用统计中排除</span>:<>
        {legend.map(([k,text])=><div key={k} className="mh-fit"><span><i data-kind={k}/>{text}</span></div>)}
        <small>{book.projected.length} 条价格引用单列，不计入模型数</small></>}
    </footer>
  </div>;
}

import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import { ArrowLeft, BookOpen, Check, Ellipsis, GripVertical, Layers, PaintRoller, Plus, RotateCw, Star } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import Button from "./arc/button/button";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import { LayoutMenu, useSeriesLayout } from "./series-layout";
import { foundationNames, saveFoundation, type Book, type Foundation, type RecordOption, type useSeriesBook } from "./series-data";
import "./foundation.css";

type Source=ReturnType<typeof useSeriesBook>;
export type Guard=MutableRefObject<((fn:()=>void)=>void)|null>;
type Picker={
  value:string; allowed:(row:RecordOption)=>string; choose:(row:RecordOption)=>void; close:()=>void;
};
type Props={kind:Foundation;source:Source;guard:Guard;picker?:Picker};
type Pins={favorites:string[];recent:string[]};
const empty:Pins={favorites:[],recent:[]};
const modes=["全部","常用","最近使用"];

function read(key:string) {
  try {
    const value=JSON.parse(localStorage.getItem(key)||"null");
    if(Array.isArray(value?.recent)&&Array.isArray(value?.favorites))return value as Pins;
  } catch { /* Personal view settings are optional. */ }
  return empty;
}
const eventName="nodo-foundation-choice";
export function remember(book:Book,kind:Foundation,code:string,field:keyof Pins="recent") {
  if(!book.preferenceKey || !code)return;
  const key="nodo.foundation."+kind+"."+book.preferenceKey, settings=read(key);
  const old=settings[field].filter(k=>k!==code);
  const values=field==="favorites" && old.length!==settings[field].length?old:[code,...old];
  const next={...settings,[field]:field==="recent"?values.slice(0,16):values};
  try {localStorage.setItem(key,JSON.stringify(next));} catch { /* Keep this session responsive. */ }
  window.dispatchEvent(new CustomEvent(eventName,{detail:{key,next}}));
}

export function normalize(kind:Foundation,value:string) {
  const key=(value||"").normalize("NFKC").trim();
  if(kind==="color")return key.toUpperCase().replace(/\s+/g,"");
  if(kind==="finish")return key==="桔纹"?"橘纹":/^(不喷涂|不喷塑)$/.test(key)?"无":key;
  return ({SECC:"冷轧板",SPCC:"冷轧板","不锈钢304":"SUS304","不锈钢316":"SUS316"} as Record<string,string>)[key.toUpperCase()]||key.toUpperCase();
}
export function display(kind:Foundation,row:RecordOption) {
  return kind==="color"&&row.code!==row.label?row.code+" · "+row.label:row.label;
}
function create(kind:Foundation):RecordOption {
  const base={code:"",label:"",value:"",link:"",issue:"",active:true,revision:-1};
  if(kind==="material")return {...base,gauges:[]};
  return kind==="finish"?{...base,allow:[],rate:""}:{...base,allow:[],swatch:"#CBD0CC",surcharge:false};
}

function Editor({kind,item,book,change}:{kind:Foundation;item:RecordOption;book:Book;change:(v:RecordOption)=>void}) {
  const editable=book.editable;
  const set=(patch:Partial<RecordOption>)=>change({...item,...patch});
  const choices=book.foundations?.[kind==="finish"?"material":"finish"].filter(r=>r.code!=="无")||[];
  const fixed=item.revision>=0 && item.rate===item.code;
  return <div className="sc-subpage fd-editor">
    <div className="fd-row">
      <Input label={kind==="material"?"板料牌号":kind==="color"?"色号":"工艺编码"} required maxLength={kind==="color"?30:40}
        value={item.code} disabled={!editable||item.revision>=0} onChange={e=>set({code:e.currentTarget.value})}/>
      <Input label="显示名称" required maxLength={60} value={item.label}
        disabled={!editable} onChange={e=>set({label:e.currentTarget.value})}/>
    </div>
    {kind==="material"&&<>
      <Input label="适用料厚（mm）" placeholder="例如 1.2、1.5、2，留空不限" value={item.gauges?.join("、")||""}
        disabled={!editable} onChange={e=>set({gauges:e.currentTarget.value.normalize("NFKC").split(/[、,，\s]/)})}/>
      <p>按牌号关联板料价格。AE 柜体沿用冷轧板、SUS304、SUS316，安装板独立选用。</p>
    </>}
    {kind==="finish"&&<Select label="关联喷涂纹理" disabled={!editable||fixed} value={item.rate||""}
      options={(fixed?[item.code]:["平光","橘纹"]).map(value=>({value,label:value==="无"?"不喷涂":value}))}
      placeholder="选择对应的价格档案" onValueChange={rate=>set({rate})}/>}
    {kind==="color"&&<>
      <div className="fd-row"><label className="fd-swatch">参考色样
        <input type="color" value={item.swatch} disabled={!editable} onChange={e=>set({swatch:e.currentTarget.value})}/>
        {item.swatch}</label>
        <label><input type="checkbox" checked={!!item.surcharge} disabled={!editable}
          onChange={e=>set({surcharge:e.currentTarget.checked})}/>单列色号附加费</label>
      </div>
      {item.surcharge&&<p>保存后到喷涂价格库维护「色号附加·{normalize(kind,item.code)}」的每平方米单价。仅计喷涂原价以外的差额，缺价标待补。</p>}
    </>}
    {kind!=="material"&&<div className="sc-choices">
      <span>{kind==="finish"?"适用柜体材质":"适用表面处理"} · {item.allow?.length?"限已选项":"全部适用"}</span>
      {choices.map(c=><button key={c.code} type="button" className="sc-chip" disabled={!editable}
        aria-pressed={item.allow?.includes(c.code)||false}
        onClick={()=>set({allow:item.allow?.includes(c.code)?item.allow.filter(k=>k!==c.code):[...item.allow||[],c.code]})}>
        {c.label}{!c.active&&"（已停用）"}</button>)}
    </div>}
    <label><input type="checkbox" checked={item.active} disabled={!editable} onChange={e=>set({active:e.currentTarget.checked})}/>允许新选型使用</label>
    {item.link&&<p>{item.link}{item.issue?" · "+item.issue:""}</p>}
    {editable&&<small>保存档案对两端新选择生效，历史报价和已存单价保留。</small>}
  </div>;
}

export function FoundationLibrary(props:Props) {
  const {source:{book,error,refresh},kind}=props;
  if(!book?.foundations)return <div className="sc-empty">{error||"正在读取"+foundationNames[kind]+"库…"}
    <button className="sc-link" type="button" onClick={refresh}>重新读取</button></div>;
  return <Shelf key={kind+book.preferenceKey} {...props} book={book}/>;
}

function Shelf({book,source,kind,guard,picker}:Props & {book:Book}) {
  const title=foundationNames[kind];
  const pref="nodo.foundation."+kind+"."+book.preferenceKey;
  const [pins,pin]=useState(()=>read(pref));
  const {layout,arrange,update}=useSeriesLayout({...pins,preferenceKey:pref},kind==="color"?"compact":"list");
  const [filter,filterBy]=useState(0),[q,search]=useState("");
  const [current,select]=useState(picker?.value||"");
  const [draft,edit]=useState<{start:RecordOption;item:RecordOption}>();
  const [busy,setBusy]=useState(false),[error,report]=useState("");
  const [leave,ask]=useState<()=>void>();
  const dragged=useRef(""),list=useRef<HTMLDivElement>(null);
  const reduced=useReducedMotion();
  const dirty=draft&&JSON.stringify(draft.start)!==JSON.stringify(draft.item);
  const all=book.foundations![kind];
  const view=filter?(filter===1?pins.favorites:pins.recent).flatMap(key=>all.filter(r=>r.code===key)):all;
  const searchKey=q.normalize("NFKC").trim().toLowerCase();
  const rows=arrange(view.filter(r=>(book.editable||r.active||r.code===picker?.value) &&
    [r.code,r.label,r.link].some(v=>v.toLowerCase().includes(searchKey))),false);
  const ordering=JSON.stringify([layout.view,...rows.map(r=>r.code)]);
  const selected=rows.find(r=>r.code===current);
  const blocked=(r:RecordOption)=>!r.active?"已停用":picker?.allowed(r)||"";
  const movable=layout.sort==="custom"&&!filter&&!searchKey;
  function move(code:string,anchor:string) {
    const order=rows.map(r=>r.code);
    const from=order.indexOf(code),to=order.indexOf(anchor);
    if(!movable||from<0||to<0||from===to)return;
    order.splice(from,1);
    order.splice(to,0,code);
    update({order});
  }
  function safe(fn:()=>void) {
    if(busy)return;
    if(dirty)ask(()=>fn);else fn();
  }
  useEffect(()=>{
    if(!dirty)return;
    function warn(e:BeforeUnloadEvent){e.preventDefault();e.returnValue=true;}
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[dirty]);
  const back=()=>{report("");edit(undefined);};
  function open(row:RecordOption) { report(""); edit({start:row,item:row}); }
  useLayoutEffect(()=>{
    guard.current=safe;
    return ()=>{guard.current=null;};
  });
  useEffect(()=>{
    function sync(e:Event) {
      const data=(e as CustomEvent).detail;
      if(data?.key===pref)pin(data.next);
    }
    window.addEventListener(eventName,sync);
    return ()=>window.removeEventListener(eventName,sync);
  },[pref]);
  useEffect(()=>{
    if(draft||!current)return;
    list.current?.querySelector<HTMLElement>("[data-active]")?.scrollIntoView({block:"nearest"});
  },[draft,current,layout.view]);
  async function save() {
    if(busy||!draft)return;
    const entry={...draft.item,code:normalize(kind,draft.item.code),label:draft.item.label.trim(),
      gauges:draft.item.gauges?.filter(Boolean)};
    if(!entry.code || !entry.label || kind==="finish"&&!entry.rate){report("请补齐编码、名称和价格关联。");return;}
    setBusy(true);
    try {
      await saveFoundation(kind,entry);
      filterBy(0);search("");select(entry.code);back();
    } catch(e){report(e instanceof Error?e.message:"档案保存失败，请重试。");}
    finally {setBusy(false);}
  }
  function accept(row:RecordOption) {
    if(!picker){open(row);return;}
    if(!source.error&&!blocked(row))picker.choose(row);
  }
  return <div className="sc-shelf fd-shelf" data-modal={!!picker||undefined}
    onKeyDown={e=>{
      if(e.key==="Escape"&&(leave||draft)){
        e.preventDefault();e.stopPropagation();
        if(leave)ask(undefined);else safe(back);
      }
    }}>
    {(source.error||error)&&<div className="sc-notice" role="alert">{source.error||error}
      <button type="button" className="sc-link" onClick={()=>{report("");source.refresh();}}>刷新</button></div>}
    {leave&&<div className="sc-notice" role="alert">尚未保存档案
      <button type="button" className="sc-link" onClick={()=>ask(undefined)}>继续编辑</button>
      <button type="button" className="sc-link" onClick={()=>{ask(undefined);leave();}}>放弃修改</button></div>}
    {draft?<><div className="sc-toolbar">
      <button type="button" className="sc-link" disabled={busy} onClick={()=>safe(back)}><ArrowLeft size={15}/>返回{title}库</button>
      {book.editable&&<Button type="button" size="sm" disabled={!dirty||busy||!!leave} onClick={()=>void save()}>
        {busy?"保存中…":"保存档案"}</Button>}</div>
      <fieldset className="fd-draft" disabled={busy}>
        <Editor kind={kind} item={draft.item} book={book} change={item=>edit({...draft,item})}/>
      </fieldset></>:<>
      <div className="sc-toolbar">
        <nav aria-label={title+"筛选"}>{modes.map((label,i)=><button type="button" key={label} aria-pressed={filter===i}
          onClick={()=>filterBy(i)}>{label}</button>)}</nav>
        <div className="sc-tools">
          <input type="search" value={q} placeholder="名称或编码" aria-label={"查找"+title} onChange={e=>search(e.currentTarget.value)}/>
          <LayoutMenu layout={layout} noun={title} disabled={false} update={patch=>{
            if(patch.sort==="custom"){search("");filterBy(0);}update(patch);
          }}/>
          <button type="button" className="sc-icon" title="刷新" onClick={source.refresh}><RotateCw size={14}/></button>
          {book.editable&&<button type="button" className="sc-link" onClick={()=>open(create(kind))}><Plus size={14}/>新增{title}</button>}
        </div>
      </div>
      {movable&&<div className="sc-order-note"><GripVertical size={14}/>拖动或聚焦手柄后按方向键调整个人顺序</div>}
      {layout.view==="list"&&<div className="sc-columns"><span>{title}</span><span>价格关联</span><span>操作</span></div>}
      <motion.div ref={list} className="sc-list" layoutScroll data-view={layout.view} data-movable={movable||undefined}>
        {rows.map((r,i)=>{
          const active=selected===r,starred=pins.favorites.includes(r.code);
          const warning=blocked(r),name=display(kind,r),detail=warning||r.link+(r.issue?" · 待补价":"");
          return <motion.div key={r.code} data-active={active||undefined} data-off={!!warning||undefined} className="sc-tile"
            layout={reduced?false:"position"} layoutDependency={ordering} transition={{layout:{duration:.2}}}
            onDragOver={e=>{if(dragged.current)e.preventDefault();}}
            onDrop={e=>{e.preventDefault();move(dragged.current,r.code);dragged.current="";}}>
            <button type="button" className="sc-pick" aria-pressed={active} title={[name,r.code,warning,r.link,r.issue,
              r.gauges?.length?r.gauges.join(" / ")+" mm":"",r.allow?.join(" · ")].filter(Boolean).join(" · ")}
              onClick={()=>{select(r.code);if(!picker)open(r);}} onDoubleClick={()=>{if(picker)accept(r);}}
              onKeyDown={e=>{if(e.key==="Enter"&&picker){e.preventDefault();accept(r);}}}>
              <span className="sc-image fd-sample" aria-hidden>{r.swatch?<i style={{backgroundColor:r.swatch}}/>:
                kind==="finish"?<PaintRoller/>:<Layers/>}</span>
              <strong>{name}</strong><small>{detail}</small>
              {active&&<span className="sc-checked"><Check size={13}/></span>}
            </button>
            <button type="button" className="sc-icon sc-star" aria-pressed={starred} title={starred?"取消收藏":"加入常用"}
              onClick={()=>remember(book,kind,r.code,"favorites")}><Star size={15} fill={starred?"currentColor":"none"}/></button>
            <button type="button" className="sc-icon sc-more" aria-label={name+"详情"} title={book.editable?"查看与编辑":"查看详情"}
              onClick={()=>open(r)}><Ellipsis size={17}/></button>
            {movable&&<button type="button" className="sc-handle" title="拖动或用方向键排序" draggable
              onDragStart={e=>{dragged.current=r.code;e.dataTransfer.setData("text/plain",r.code);}}
              onDragEnd={()=>{dragged.current="";}} onKeyDown={e=>{
                if(!["ArrowUp","ArrowLeft","ArrowDown","ArrowRight"].includes(e.key))return;
                e.preventDefault();move(r.code,rows[i+(/Up|Left/.test(e.key)?-1:1)]?.code||"");
              }}><GripVertical size={14}/></button>}
          </motion.div>;
        })}
        {!rows.length&&<div className="sc-empty"><BookOpen size={20}/>没有匹配的{title}
          <button type="button" className="sc-link" onClick={()=>{search("");filterBy(0);}}>查看全部</button></div>}
      </motion.div>
      <div className="sc-footer">
        <span role="status">{selected&&(blocked(selected)||display(kind,selected)+(kind==="color"?" · 色样仅供参考":""))||
          (kind==="color"?"色样仅供参考，以实物为准":rows.length+" 项")}</span>
        {picker?<><Button type="button" size="sm" variant="ghost" onClick={picker.close}>取消</Button>
          <Button type="button" size="sm" disabled={!selected||!!source.error||!!blocked(selected)}
            onClick={()=>{if(selected)accept(selected);}}>{selected?.code===picker.value?"保留当前":"选用"+title}</Button></>:
          <small>{kind==="color"?"色样仅供参考，以实物为准":"点击档案查看详情"}</small>}
      </div>
    </>}
  </div>;
}

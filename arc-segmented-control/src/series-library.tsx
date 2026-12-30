import { useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject } from "react";
import { ArrowLeft, BookOpen, Check, ChevronRight, CircleAlert, Ellipsis, GripVertical, Plus, RotateCw, Star } from "lucide-react";
import { Dialog, DialogContent, DialogTrigger } from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import { Select } from "./arc/select/select";
import { doorNames, maintain, preference, useSeriesBook, type Book, type Change, type Family } from "./series-data";
import { editData, SeriesDetail, SeriesEditor, type Order } from "./series-editor";
import { SeriesCover } from "./series-cover";
import "./series-library.css";

type Source=ReturnType<typeof useSeriesBook>;
type StandardLink={openStandard?:(target:string)=>void};
type ExitGuard=MutableRefObject<((go:()=>void)=>void)|null>;
type Picker={ value:string; model:string; pick:(key:string)=>void; leave:()=>void; changes:(r:Family)=>string[]; request?:string };
const modes=["全部系列","常用系列","最近使用"];
const errorText=(e:unknown)=>e instanceof Error?e.message:"操作未完成，请稍后重试。";

function Shelf({book,source,guard,picker,openStandard}:StandardLink & {book:Book;source:Source;guard:ExitGuard;picker?:Picker}) {
  const [mode,tab]=useState(0);
  const [current,setCurrent]=useState(picker?.request||picker?.value||"");
  const [detail,show]=useState("");
  const [editor,edit]=useState<{start:Change;data:Change;copy:boolean;revision:string}>();
  const [busy,lock]=useState(false);
  const [pending,mark]=useState("");
  const [error,report]=useState("");
  const [warning,ask]=useState(picker?.request||"");
  const [drop,over]=useState("");
  const [discard,leave]=useState<()=>void>();
  const list=useRef<HTMLDivElement>(null), area=useRef<HTMLDivElement>(null);
  const scroll=useRef(0);
  const drag=useRef("");
  const instant=useRef(false);
  const row=book.rows.find(r=>r.value===detail);
  const selected=book.rows.find(r=>r.value===current);
  const target=book.rows.find(r=>r.value===warning);
  const visible=book.rows.filter(r=>book.editable || r.usable || r.value===picker?.value);
  const rows=mode===0?visible:(mode===1?book.favorites:book.recent)
    .flatMap(key=>visible.filter(r=>r.value===key));
  const chosen=rows.find(r=>r.value===current);
  const dirty=editor && JSON.stringify(editor.data)!==JSON.stringify(editor.start);
  useEffect(()=>{
    if(!dirty)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[dirty]);
  const sub=editor?"edit":target?"confirm":row?"detail":"";
  const canPick=!!picker?.pick;
  function safe(go:()=>void) {
    if(busy||instant.current)return;
    if(dirty) leave(()=>go);
    else go();
  }
  const back=()=>{
    report("");
    if(editor)edit(undefined);
    else if(target)ask("");
    else show("");
  };
  useEffect(()=>{
    guard.current=go=>safe(go);
    return ()=>{guard.current=null;};
  });
  useEffect(()=>{
    if(sub) {
      area.current?.querySelector<HTMLElement>(editor?"input:not([type=hidden])":"button")?.focus({preventScroll:true});
    } else if(list.current) {
      list.current.scrollTop=scroll.current;
      const card=list.current.querySelector<HTMLButtonElement>('[tabindex="0"]');
      if (picker) card?.focus({preventScroll:true});
      if (!scroll.current && picker) card?.scrollIntoView({block:"nearest"});
    }
  },[sub,mode]);
  function changeMode(i:number) {
    report("");scroll.current=0;tab(i);
    const first=(i===1?book.favorites:i===2?book.recent:book.rows.map(r=>r.value))
      .find(v=>visible.some(r=>r.value===v));
    setCurrent(i===0&&visible.some(r=>r.value===picker?.value)?picker!.value:first||"");
  }
  function choose(r:Family) {
    if(!picker || !r.usable || busy || source.error)return;
    setCurrent(r.value);
    if(!target && picker.changes(r).length) {
      scroll.current=list.current?.scrollTop||0;ask(r.value);return;
    }
    picker.pick(r.value);
  }
  function navigate(e:KeyboardEvent<HTMLButtonElement>,index:number) {
    if(!list.current)return;
    const cols=getComputedStyle(list.current).gridTemplateColumns.split(" ").length;
    const to:Record<string,number>={ArrowUp:index-cols,ArrowDown:index+cols,ArrowLeft:index-1,ArrowRight:index+1,Home:0,End:rows.length-1};
    if(e.key==="Enter") {
      e.preventDefault();e.stopPropagation();
      if(!e.repeat) picker ? choose(rows[index]) : peek(rows[index]);
      return;
    }
    if(!(e.key in to))return;
    e.preventDefault();e.stopPropagation();
    const i=Math.min(rows.length-1,Math.max(0,to[e.key]));
    setCurrent(rows[i].value);
    list.current.querySelectorAll<HTMLButtonElement>(".sc-pick")[i]?.focus();
  }
  function peek(r:Family) {
    scroll.current=list.current?.scrollTop||0;
    setCurrent(r.value);report("");show(r.value);
  }
  function begin(item?:Family,copy=false) {
    if(list.current)scroll.current=list.current.scrollTop;
    const data=editData(item,copy);
    report("");edit({start:data,data,copy,revision:book.revision});
  }
  async function save(data:Change|Order) {
    if(busy||instant.current)return;
    if(editor && editor.revision!==book.revision){report("目录已有更新，请返回并重新编辑。");return;}
    if("profile" in data && (!data.name.trim()||!data.code.trim())){report("请填写系列名称和唯一编码。");return;}
    if("anchor" in data && data.key===data.anchor)return;
    report("");instant.current=true;lock(true);
    try {
      const updated=await maintain(book,data);
      if("profile" in data) {
        const saved=updated.rows.find(r=>r.value===(data.key||data.code.trim().toUpperCase()));
        if(saved){setCurrent(saved.value);show(saved.value);tab(0);}
        edit(undefined);
      }
    } catch(e){report(errorText(e));} finally{instant.current=false;lock(false);}
  }
  function reorder(key:string,anchor:string) {
    const index=(k:string)=>book.rows.findIndex(r=>r.value===k);
    if(key&&key!==anchor)void save({key,anchor,after:index(key)<index(anchor)});
    drag.current="";over("");
  }
  const notice=source.error || error;
  const common={busy,back:()=>safe(back),message:report};
  return <div ref={area} className="sc-shelf" data-modal={!!picker||undefined}
    onKeyDown={e=>{if(e.key==="Escape" && (discard||sub)){e.preventDefault();e.stopPropagation();if(discard)leave(undefined);else safe(back);}}}>
    {notice&&<div className="sc-notice" role="alert"><CircleAlert size={15}/>{notice}
      <button type="button" className="sc-link" onClick={()=>{report("");source.refresh();}}>刷新</button></div>}
    {discard&&<div className="sc-notice" role="alert">尚未保存系列修改
      <button type="button" className="sc-link" onClick={()=>leave(undefined)}>继续编辑</button>
      <button type="button" className="sc-link" onClick={()=>{leave(undefined);discard();}}>放弃修改</button></div>}
    {editor?<SeriesEditor {...common} data={editor.data} row={row} copy={editor.copy}
      update={data=>edit({...editor,data})} save={()=>void save(editor.data)}/>:
      target&&picker?<div className="sc-subpage sc-impact">
        <button type="button" className="sc-link" onClick={back}><ArrowLeft size={15}/>返回列表</button>
        <h3>改为 {target.label}</h3><p>仅调整当前产品的选型草稿。名称、原图、批注、数量及历史报价保持不变。</p>
        <ul>{picker.changes(target).map(t=><li key={t}>{t}</li>)}</ul>
      </div>:row?<SeriesDetail {...common} book={book} row={row} edit={copy=>begin(row,copy)}
        model={picker?.model} openStandard={openStandard} order={order=>void save(order)}/>:<>
      <div className="sc-toolbar">
        <nav aria-label="系列筛选">{modes.map((name,i)=><button type="button" key={i} aria-pressed={mode===i}
          onClick={()=>changeMode(i)}>{name}</button>)}</nav>
        <div className="sc-tools">
          <button className="sc-icon" type="button" title="刷新系列库" disabled={busy} onClick={()=>{report("");source.refresh();}}><RotateCw size={14}/></button>
          {book.editable&&<button type="button" className="sc-link" onClick={()=>begin()} disabled={busy}><Plus size={15}/>新增系列</button>}
        </div>
      </div>
      <div className="sc-list" ref={list} key={mode} aria-label="产品系列列表">
        {rows.map((r,index)=>{
          const starred=book.favorites.includes(r.value), active=chosen===r;
          const doors=r.profile.doors.map(d=>doorNames[d]).join(" · ");
          return <div className="sc-tile" key={r.value} data-active={active||undefined}
            data-over={drop===r.value||undefined} data-off={!r.usable||undefined}
            onDragOver={e=>{if(drag.current){e.preventDefault();over(r.value);}}}
            onDrop={e=>{e.preventDefault();reorder(drag.current,r.value);}}>
            <button className="sc-pick" type="button" aria-pressed={active} tabIndex={active||(!chosen&&index===0)?0:-1}
              aria-label={r.label+"，"+(r.usable?doors:"暂停选用")}
              onClick={()=>{setCurrent(r.value);if(!picker)peek(r);}}
              onDoubleClick={()=>{if(picker)choose(r);}} onKeyDown={e=>navigate(e,index)}>
              <SeriesCover row={r} model={picker?.model}/>
              <strong title={r.label}>{r.label}</strong><small title={doors}>{r.usable?doors:"已暂停选用"}</small>
              {active&&<span className="sc-checked"><Check size={13}/></span>}
            </button>
            <button type="button" className="sc-icon sc-star" aria-pressed={starred} disabled={!!pending}
              aria-label={(starred?"取消收藏":"收藏")+r.label} title={starred?"取消收藏":"加入常用系列"}
              onClick={()=>{report("");mark(r.value);void preference("favorite",r.value,!starred).catch(e=>report(errorText(e))).finally(()=>mark(""));}}>
              <Star size={15} fill={starred?"currentColor":"none"}/></button>
            <button type="button" className="sc-icon sc-more" title="系列详情" aria-label={r.label+"详情"}
              onClick={()=>peek(r)}><Ellipsis size={17}/></button>
            {book.editable&&!mode&&!busy&&<span className="sc-handle" title="拖动排序" draggable
              onDragStart={e=>{drag.current=r.value;e.dataTransfer.setData("text/plain",r.code);e.dataTransfer.effectAllowed="move";}}
              onDragEnd={()=>{drag.current="";over("");}}><GripVertical size={15}/></span>}
          </div>;
        })}
        {!rows.length&&<div className="sc-empty"><BookOpen size={24}/>
          <span>{mode===1?"点系列右上角的星标，加入常用系列。":mode===2?"选过的系列会出现在这里。":"暂无可用系列。"}</span>
          {!!mode&&<button type="button" className="sc-link" onClick={()=>changeMode(0)}>全部系列<ChevronRight size={14}/></button>}</div>}
      </div>
    </>}
    {canPick && !editor && <div className="sc-footer">
      <span>{target?"切换前请核对":(row||chosen)?.label||rows.length+" 个系列"}</span>
      <Button type="button" variant="ghost" size="sm" onClick={picker.leave}>取消</Button>
      <Button type="button" size="sm" disabled={!!source.error||busy||!(target||row||chosen)?.usable}
        onClick={()=>{const item=target||row||chosen;if(item)choose(item);}}>{target?"确认切换":selected?.value===picker.value?"保留当前":"选用系列"}</Button>
    </div>}
  </div>;
}

function Ready({source,guard,picker,openStandard}:StandardLink & {source:Source;guard:ExitGuard;picker?:Picker}) {
  return source.book ? <Shelf source={source} guard={guard} picker={picker} book={source.book} openStandard={openStandard}/> :
    <div className="sc-empty" role="status">{source.error||"正在读取系列…"}{source.error&&
      <button type="button" className="sc-link" onClick={source.refresh}>重新读取</button>}</div>;
}

export function SeriesLibrary({exit,openStandard}:StandardLink & {exit?:ExitGuard}) {
  const source=useSeriesBook();
  const own=useRef<((go:()=>void)=>void)|null>(null);
  return <section className="sc-page" aria-label="产品系列库"><Ready source={source} guard={exit||own} openStandard={openStandard}/></section>;
}

type Item={value:string;label:string;disabled?:boolean};
export function SeriesField({source,value,model,options,apply,changes,disabled,invalid}:{
  source:Source; value:string; model:string; options:Item[]; apply:(value:string)=>void;
  changes:(r:Family)=>string[];disabled:boolean;invalid:boolean;
}) {
  const [open,toggle]=useState(false);
  const [request,warn]=useState("");
  const guard=useRef<((go:()=>void)=>void)|null>(null);
  const accepted=useRef(false);
  const holder=useRef<HTMLDivElement>(null);
  const [error,report]=useState("");
  const lock=disabled||!!source.error||!source.book;
  function focus() {
    const input=holder.current?.closest(".sel-grid")?.querySelector<HTMLInputElement>('[data-spec="quantity"] input');
    input?.focus();input?.select();
  }
  function exit() {
    if(guard.current)guard.current(()=>toggle(false));else toggle(false);
  }
  function accept(key:string) {
    if(disabled || !options.some(o=>o.value===key&&!o.disabled))return;
    if(key!==value) {
      apply(key);
      if(source.book?.rows.some(r=>r.value===key&&r.usable))
        void preference("recent",key).catch(()=>report("最近使用未同步，可继续选型。"));
    }
    if(open){accepted.current=true;toggle(false);}
    else requestAnimationFrame(focus);
  }
  function pick(key:string) {
    const row=source.book?.rows.find(r=>r.value===key);
    if(row && (lock||!row.usable))return;
    if(row && changes(row).length) {warn(key);toggle(true);return;}
    accept(key);
  }
  return <div className="sc-field" ref={holder}>
    <div className="sc-label"><span>产品系列</span>
      <Dialog open={open} onOpenChange={v=>{
        if(v){accepted.current=false;warn("");report("");toggle(true);source.refresh();}
        else exit();
      }}>
        <DialogTrigger asChild>
          <button type="button" className="sc-launch" title="打开产品系列库" aria-label="产品系列库" disabled={disabled}>
            <BookOpen size={14} strokeWidth={1.75}/></button>
        </DialogTrigger>
        <DialogContent onOpenAutoFocus={e=>{if(source.book)e.preventDefault();}} className="arc-workbench-theme sc-dialog" title="产品系列库" aria-describedby={undefined} closeLabel="关闭产品系列库"
          onCloseAutoFocus={e=>{if(accepted.current){e.preventDefault();focus();accepted.current=false;}}}
          onKeyDown={e=>{if(e.key!=="Tab")e.stopPropagation();}}>
          <Ready source={source} guard={guard} picker={{value,model,request,changes,pick:accept,leave:exit}}/>
        </DialogContent>
      </Dialog>
    </div>
    <Select label="产品系列" hideLabel options={options} value={value} className="sc-select" popupClassName="sc-options"
      placeholder={source.book||source.error?"选择系列":"读取中…"} disabled={disabled||!options.some(o=>!o.disabled)}
      aria-invalid={invalid} onValueChange={pick}/>
    {(error||source.error)&&<small className="sc-problem">{source.error||error}
      {source.error&&<button type="button" className="sc-link" onClick={source.refresh}>重试</button>}</small>}
  </div>;
}

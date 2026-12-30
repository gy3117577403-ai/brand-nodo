import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import {Check,ChevronDown,Copy,Ellipsis,Filter,GripVertical,History,Layers,PaintRoller,Pencil,Plus,
  Power,RotateCw,Search,Star,Trash2,Undo2,X} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import {LayoutMenu,useSeriesLayout} from "./series-layout";
import {read,remember,type Guard} from "./foundation-library";
import {SeriesCover} from "./series-cover";
import {hubRequest,preference,type Book} from "./series-data";
import {compare,PanelContent,type Panel,type Plan} from "./foundation-panel";
import {activeRate,clean,colorRate,fmt,groups,impact,permitted,terms,textures,unit,valid,viewRows,
  type Catalog,type Group,type Info,type Result,type Row,type Write} from "./foundation-pricing";
import "./foundation-hub.css";

type Props={book:Book;guard:Guard;openStandard?:(target:string)=>void};
const modes=["全部","常用","最近使用"];
const statuses=["全部状态","启用","停用","待补价","价格冲突"];
const keys=Object.keys(groups) as Group[];
const err=(e:unknown)=>e instanceof Error?e.message:"操作未完成，请稍后重试。";
function stored(key:string){
  try{return sessionStorage.getItem(key)||"";}catch{return "";}
}
function keep(key:string,value:string){
  try{sessionStorage.setItem(key,value);}catch{/* Session storage can be restricted. */}
}
function option(key:string,choices:string[]){
  return Math.max(0,choices.indexOf(stored(key)));
}
function Options({label,values,index,choose}:{label:string;values:string[];index:number;choose:(k:number)=>void}){
  return <>
    <Menu.Label>{label}</Menu.Label>
    <Menu.RadioGroup value={values[index]} onValueChange={v=>choose(values.indexOf(v))}>
      {values.map(v=><Menu.RadioItem key={v} value={v}>{v}<Menu.ItemIndicator><Check size={14}/></Menu.ItemIndicator></Menu.RadioItem>)}
    </Menu.RadioGroup>
  </>;
}
function Drop({trigger,children}:{trigger:ReactNode;children:ReactNode}){
  return <Menu.Root><Menu.Trigger asChild>{trigger}</Menu.Trigger>
    <Menu.Portal><Menu.Content className="sc-layout-menu fh-menu" align="end" sideOffset={6} collisionPadding={8} loop>
      {children}
    </Menu.Content></Menu.Portal></Menu.Root>;
}
export function FoundationHub(props:Props){
  const id="nodo.hub."+props.book.preferenceKey;
  const [kind,tab]=useState<Group>(()=>{
    const legacy=new URLSearchParams(location.search).get("library");
    return legacy==="sheet"?"material":legacy==="coating"?"finish":keys.find(k=>k===stored(id))||"series";
  });
  return <Workspace {...props} key={kind} kind={kind} id={id+"."+kind} switchTo={k=>{keep(id,k);tab(k);}}/>;
}

function Workspace({book,guard,kind,id,switchTo,openStandard}:Props&{kind:Group;id:string;switchTo:(k:Group)=>void}){
  const series=kind==="series",title=groups[kind];
  const pref="nodo.foundation."+kind+"."+book.preferenceKey;
  const [pins,setPins]=useState(()=>read(pref));
  const [shared,publicOrder]=useState(false);
  const favorites=series?book.favorites:pins.favorites,recent=series?book.recent:pins.recent;
  const {layout,update,arrange}=useSeriesLayout({favorites,recent,preferenceKey:series?book.preferenceKey:pref});
  const [mode,tab]=useState(()=>option(id+".mode",modes)),[status,filter]=useState(()=>option(id+".status",statuses));
  const [query,search]=useState(""),[busy,lock]=useState(false),[error,report]=useState("");
  const [catalog,set]=useState<Catalog>(),[notice,show]=useState<Result>(),[selected,mark]=useState<string[]>([]);
  const [panel,open]=useState<Panel>(),[dirty,touch]=useState(false),[plan,ask]=useState<Plan>();
  const [inline,edit]=useState<{key:string;value:string}>(),[discard,leave]=useState<()=>void>();
  const list=useRef<HTMLDivElement>(null),drag=useRef(""),pending=useRef(false);
  const request=useRef<AbortController|undefined>(undefined),focus=useRef(""),next=useRef("");
  const changing=!!(dirty||inline||plan);
  const frozen=!!(panel||changing||busy);
  const paused=useRef(frozen);
  paused.current=frozen;
  async function reload(force=false){
    if(!force&&paused.current)return;
    request.current?.abort();
    const ctrl=new AbortController();
    request.current=ctrl;
    try{
      const c=await hubRequest<Catalog>({task:"read"},ctrl.signal);
      if(ctrl.signal.aborted||(!force&&paused.current))return;
      set(c);report("");
      const validKeys=new Set(viewRows(c,kind).map(r=>r.value));
      mark(prev=>prev.filter(k=>validKeys.has(k)));
    }catch(e){if(!ctrl.signal.aborted)report(err(e));}
  }
  useEffect(()=>{
    const change=()=>{setPins(read(pref));};
    const reread=()=>void reload();
    let channel:BroadcastChannel|undefined;
    try{channel=new BroadcastChannel("nodo.series.changed");}catch{/* Reload on window focus. */}
    if(channel)channel.onmessage=reread;
    window.addEventListener("focus",reread);
    window.addEventListener("storage",change);
    window.addEventListener("nodo-foundation-choice",change);
    void reload();
    return ()=>{request.current?.abort();channel?.close();window.removeEventListener("focus",reread);
      window.removeEventListener("storage",change);window.removeEventListener("nodo-foundation-choice",change);};
  },[pref]);
  useEffect(()=>{
    if(!changing)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[changing]);
  function reset(){
    open(undefined);edit(undefined);touch(false);ask(undefined);report("");
  }
  function safe(go:()=>void){
    if(pending.current)return;
    if(changing)leave(()=>()=>{reset();go();});else {reset();go();}
  }
  useEffect(()=>{guard.current=safe;return ()=>{guard.current=null;};});
  const position=id+"."+layout.view+"."+layout.sort+"."+mode+"."+status;
  useLayoutEffect(()=>{
    if(!catalog||!list.current)return;
    const grid=list.current;
    if(!query)grid.scrollTop=Number(stored(position))||0;
  },[!!catalog,position]);
  useEffect(()=>{
    if(!catalog||!list.current||!focus.current)return;
    const target=Array.from(list.current.querySelectorAll<HTMLElement>("[data-key]")).find(el=>el.dataset.key===focus.current);
    target?.scrollIntoView({block:"nearest"});
    focus.current="";
    if(next.current){
      const row=viewRows(catalog,kind).find(r=>r.value===next.current);
      if(row)edit({key:row.value,value:terms(row.rate).price});
      next.current="";
    }
  },[catalog]);
  useEffect(()=>{
    if(!notice)return;
    const t=window.setTimeout(()=>show(undefined),15000);
    return ()=>window.clearTimeout(t);
  },[notice]);
  const all=catalog?viewRows(catalog,kind):[];
  const needle=clean(query).toLowerCase();
  const base=mode?(mode===1?favorites:recent).flatMap(key=>all.filter(r=>r.value===key)):all;
  const rows=arrange(base.filter(r=>(!needle||[r.code,r.label,r.value,r.scope,r.info,r.rate?.condition].join(" ").toLowerCase().includes(needle))
    &&(!status||(status<3?r.active===(status===1):r.issue===statuses[status]))),shared);
  const selectedRows=rows.filter(r=>selected.includes(r.value));
  const movable=(shared||layout.sort==="custom")&&!query&&!mode&&!status;
  const admin=!!catalog?.editable;
  const mayPrice=!!catalog&&permitted(kind,catalog);
  const pickable=(r:Row)=>admin&&!r.rate?.priceOnly||repricable(r);
  const repricable=(r:Row)=>mayPrice&&!!r.rate&&!r.rate.conflict&&(activeRate(kind,r.rate)||(admin&&kind==="color"))&&
    (kind!=="material"||!!r.rate.rateRevision)&&r.issue!=="价格未生效";
  function stay(k:string){focus.current=k;}
  function begin(mode:Panel["mode"],row?:Row){
    if(pending.current)return;
    report("");touch(false);open({mode,row});
  }
  function star(r:Row){
    if(kind==="series")void preference("favorite",r.value,!favorites.includes(r.value)).catch(e=>report(err(e)));
    else remember(book,kind,r.value,"favorites");
  }
  function order(from:string,to:string){
    if(!movable||!from||!to||from===to)return;
    const seq=rows.map(r=>r.value);
    const old=seq.indexOf(from),dest=seq.indexOf(to);
    if(old<0||dest<0)return;
    if(shared&&catalog){
      if(rows[old].family?.pinned!==rows[dest].family?.pinned){report("只能在同一置顶分组内排序。");return;}
      review({task:"order",title:"调整公共顺序",ops:[{code:from}],
        form:{key:from,anchor:to,after:old<dest,revision:catalog.revision},
        lines:[rows[old].label+" 移到 "+rows[dest].label+(old<dest?" 之后":" 之前")+"，影响全部用户的默认顺序。"]});
      return;
    }
    seq.splice(old,1);seq.splice(dest,0,from);
    update({order:seq});
  }
  function review(p:Plan){report("");ask(p);}
  function statusPlan(action:"enable"|"disable",items:Row[]){
    const affected=items.filter(r=>r.active!==(action==="enable"));
    if(!affected.length||!catalog)return;
    review({task:action,title:(action==="enable"?"启用":"停用")+title,ops:affected.map(r=>({code:r.value})),
      lines:affected.map(r=>r.label+" · "+impact(catalog,kind,r))});
  }
  async function remove(row:Row){
    if(pending.current)return;
    pending.current=true;lock(true);report("");
    try{
      const info=await hubRequest<Info>({task:"details",kind,code:row.value});
      const reasons=[...info.links,...info.used?["历史单据"]:[],...row.family?.children.length?["子型号"]:[]];
      if(reasons.length){
        if(!row.active){report("档案已停用，仍有引用，已保留。");return;}
        review({task:"disable",title:"已有引用，改为停用",ops:[{code:row.value}],lines:[row.label+" · "+reasons.join("、")]});
      }else review({task:"delete",title:"删除"+title,ops:[{code:row.value}],
        lines:[row.code+" · "+row.label+(row.rate?.rateRevision&&!row.rate.shared?"\n同时移除该项现行单价。":"")]});
    }catch(e){report(err(e));}finally{lock(false);pending.current=false;}
  }
  async function send(p:Plan,batch?:number){
    if(!catalog||pending.current)return;
    pending.current=true;lock(true);report("");
    try{
      const result=await hubRequest<Result>({kind,task:p.task,token:catalog.token,ops:p.ops,form:p.form,batch});
      show(result);reset();mark([]);
      if(panel?.mode==="add"||panel?.mode==="copy"){search("");tab(0);filter(0);keep(id+".mode","");keep(id+".status","");}
      next.current=p.next||"";stay(p.next||result.codes[0]||"");
      await reload(true);
    }catch(e){report(err(e));}
    finally{pending.current=false;lock(false);}
  }
  function quick(row:Row,direction=0){
    if(!inline||!row.rate||!catalog||pending.current)return;
    const price=clean(inline.value),r=row.rate;
    const index=rows.indexOf(row);
    const nextRow=direction===1?rows.slice(index+1).find(repricable):
      direction===-1?rows.slice(0,index).reverse().find(repricable):undefined;
    if(!valid(price)){report("请输入正单价，最多四位小数。");return;}
    if(Number(price)===Number(r.amount)){
      report("");edit(nextRow?{key:nextRow.value,value:terms(nextRow.rate).price}:undefined);return;
    }
    const op:Write={...terms(r),code:row.value,activate:kind==="color"&&!r.surcharge,price,note:r.note||"选型基础库 · 手动调价"};
    review({task:"price",title:kind==="color"?"修改色号附加价":"确认改价",ops:[op],lines:[compare(catalog,kind,row,op)],next:nextRow?.value});
  }
  function startPrice(r:Row){
    if(!repricable(r)){begin("edit",r);return;}
    report("");edit({key:r.value,value:terms(r.rate).price});
  }
  function priceCell(r:Row,content:ReactNode){
    const rate=r.rate!;
    if(inline?.key===r.value)return <div className="fh-quick">
      <input inputMode="decimal" placeholder={kind==="color"?"附加价":"单价"} aria-label={r.label+(kind==="color"?"附加价":"单价")} value={inline.value} autoFocus onFocus={e=>e.currentTarget.select()}
        onChange={e=>edit({...inline,value:e.currentTarget.value})} onKeyDown={e=>{
          if(e.nativeEvent.isComposing)return;
          if(e.key==="Enter"||e.key==="Tab"){e.preventDefault();quick(r,e.key==="Tab"?(e.shiftKey?-1:1):0);}
          if(e.key==="Escape"){e.preventDefault();edit(undefined);report("");}
        }}/>
      <button title="确认" onClick={()=>quick(r)}><Check size={14}/></button>
      <button title="取消" onClick={()=>{edit(undefined);report("");}}><X size={14}/></button>
    </div>;
    const enabled=mayPrice&&!rate.conflict&&!rate.shared&&r.value!=="无"&&(kind!=="color"||admin||rate.surcharge);
    return enabled?<button className="fh-rate" title={kind==="color"?"调整此色号的附加价":"修改单价 · "+(rate.basis||"待补价")}
      onClick={()=>safe(()=>startPrice(r))}>{content}</button>:<span className="fh-number">{content}</span>;
  }
  function clear(){mark([]);filter(0);tab(0);search("");keep(id+".mode","");keep(id+".status","");}
  const first=kind==="material"?"牌号":kind==="color"?"色号":"编码";
  const headers=series?["适用门型","适用材质","子型号","标准配置"]:
    kind==="material"?["适用料厚","密度","价格 · 元/kg","性质"]:
    kind==="finish"?["适用材质","计价工艺","价格 · 元/㎡","性质"]:["适用工艺","附加价 · 元/㎡","平光价格 · 元/㎡","橘纹价格 · 元/㎡"];
  const visible=rows.filter(pickable);
  const allSelected=!!visible.length&&visible.every(r=>selected.includes(r.value));
  const custom=!!(mode||status);
  const picker=admin||mayPrice;
  const errorBox=error&&<div className="fh-alert" role="alert">{error}<button onClick={()=>report("")} title="关闭"><X size={14}/></button></div>;
  const slots={edit:"编辑"+title,copy:"复制"+title,view:title+"详情",history:"引用与记录",batch:"批量调价",add:"新增"+title};
  const model=catalog?{...book,revision:catalog.revision,rows:catalog.families,foundations:catalog.groups}:book;
  const changeFilter=(n:number,isStatus:boolean)=>safe(()=>{
    if(isStatus)filter(n);else tab(n);
    keep(id+(isStatus?".status":".mode"),(isStatus?statuses:modes)[n]);mark([]);
  });
  return <section className="sc-page fh-root" aria-label="选型基础库" data-kind={kind} aria-busy={busy}>
    <div className="fh-toolbar">
      <nav aria-label="基础库分类">{keys.map(key=><button key={key} aria-pressed={kind===key}
        onClick={()=>{if(key!==kind)safe(()=>switchTo(key));}}>{groups[key]}库</button>)}</nav>
      <div className="fh-tools">
        <label className="fh-search"><Search size={14}/><input type="search" placeholder="名称或编码" value={query}
          aria-label="搜索名称或编码" onChange={e=>{const q=e.currentTarget.value;safe(()=>{search(q);mark([]);});}}/></label>
        <Drop trigger={<button className="fh-tool" data-on={custom||undefined}><Filter size={14}/>
          {status?statuses[status]:mode?modes[mode]:"筛选"}<ChevronDown size={12}/></button>}>
          <Options label="范围" values={modes} index={mode} choose={i=>changeFilter(i,false)}/>
          <Menu.Separator/>
          <Options label="状态" values={series?statuses.slice(0,3):statuses} index={status} choose={i=>changeFilter(i,true)}/>
          <Menu.Separator/><Menu.Item onSelect={()=>safe(clear)}>重置筛选</Menu.Item>
        </Drop>
        {shared?<button className="fh-tool" data-on onClick={()=>publicOrder(false)}>结束公共排序</button>:
        <LayoutMenu layout={layout} noun={title} disabled={busy}
          manage={series&&admin?()=>safe(()=>{clear();publicOrder(true);}):undefined}
          update={patch=>safe(()=>{if(patch.sort==="custom")clear();update(patch);})}/>}
        <button className="fh-tool" aria-label="刷新" title="刷新" disabled={busy} onClick={()=>safe(()=>void reload(true))}><RotateCw size={14}/></button>
        {admin&&<Button type="button" size="sm" className="fh-primary" disabled={busy} onClick={()=>safe(()=>begin("add"))}>
          <Plus size={15}/>新增{title}</Button>}
      </div>
    </div>
    {!panel&&!plan&&errorBox}
    {catalog?<div className="fh-list" ref={list} data-view={layout.view} onScroll={e=>{
      if(!query)keep(position,String(e.currentTarget.scrollTop));
    }}>
      {layout.view==="list"&&<div className="fh-line fh-head">
        <span>{picker&&<input type="checkbox" aria-label="本页全选" checked={allSelected} disabled={!visible.length}
          ref={el=>{if(el)el.indeterminate=!allSelected&&selectedRows.length>0;}}
          onChange={()=>mark(allSelected?[]:visible.map(r=>r.value))}/>}</span>
        <span>{first}</span><span>名称</span>{headers.map(h=><span key={h}>{h}</span>)}<span>状态</span><span>操作</span>
      </div>}
      {rows.map((r,i)=>{
        const favorite=favorites.includes(r.value),checked=selected.includes(r.value),rate=r.rate,f=r.family;
        const mayEdit=admin&&!rate?.priceOnly||mayPrice&&!!rate&&!rate.conflict&&activeRate(kind,rate);
        const warn=r.issue;
        return <div key={r.value} data-key={r.value} className="fh-line fh-item" data-active={checked||undefined}
          data-saved={notice?.codes.includes(r.value)||undefined} data-off={!r.active||undefined}
          onDragOver={e=>{if(drag.current)e.preventDefault();}} onDrop={e=>{e.preventDefault();order(drag.current,r.value);}}>
          <span className="fh-check">
            {movable&&<button title="拖动或用方向键排序" draggable onDragStart={e=>{drag.current=r.value;e.dataTransfer.setData("text/plain",r.value);}}
              onDragEnd={()=>{drag.current="";}} onKeyDown={e=>{
                if(["ArrowUp","ArrowLeft","ArrowDown","ArrowRight"].includes(e.key)){
                  e.preventDefault();order(r.value,rows[i+(/Up|Left/.test(e.key)?-1:1)]?.value||"");
                }
              }}><GripVertical size={13}/></button>}
            {picker&&<input type="checkbox" aria-label={"选择"+r.label} disabled={!pickable(r)} checked={checked}
              onChange={()=>mark(checked?selected.filter(k=>k!==r.value):[...selected,r.value])}/>}
          </span>
          <button className="fh-code" onClick={()=>safe(()=>begin("view",r))} title={"查看 "+r.code}>
            {rate?.swatch?<i style={{background:rate.swatch}}/>:f?<SeriesCover row={f}/>:kind==="finish"?<PaintRoller size={16}/>:<Layers size={16}/>}
            <b>{r.code}</b>
          </button>
          <button className="fh-name" title={r.label} onClick={()=>safe(()=>begin(mayEdit?"edit":"view",r))}>
            {r.label.replace(" · "+r.code,"")}</button>
          <span className="fh-scope" title={r.scope}>{r.scope}</span>
          {kind==="color"&&rate?<>{priceCell(r,rate.surcharge&&rate.amount?"+"+fmt(rate.amount):rate.surcharge?"待补价":"0.00")}
            {textures.map(t=><span className="fh-number" key={t} data-label={t}>
              {colorRate(catalog,rate,t,rate.amount)}</span>)}</>:
          <><span className="fh-secondary" title={r.info}>{r.info}</span>
            {rate?<>{priceCell(r,rate.issue||fmt(rate.amount))}
              <span className="fh-basis" title={rate.note}>{rate.basis||"—"}</span></>:
            <><span className="fh-number">{f?.children.length||"—"}</span>
              <span className="fh-basis">{f?.configs[0]?.source||"—"}</span></>}
          </>}
          <span className="fh-state" data-warn={!!warn||undefined} title={warn||undefined}>{!r.active?"停用":warn||"启用"}</span>
          <div className="fh-actions">
            <button aria-pressed={favorite} title={favorite?"取消常用":"设为常用"} onClick={()=>star(r)}><Star fill={favorite?"currentColor":"none"}/></button>
            {mayEdit&&<button title="编辑" aria-label={"编辑"+r.label} onClick={()=>safe(()=>begin("edit",r))}><Pencil/></button>}
            <Drop trigger={<button title="更多操作" aria-label={r.label+"更多操作"}><Ellipsis/></button>}>
              <Menu.Item onSelect={()=>safe(()=>begin("history",r))}><History size={14}/>{admin||mayPrice?"引用与记录":"查看详情"}</Menu.Item>
              {mayPrice&&rate&&!rate.conflict&&!rate.shared&&r.value!=="无"&&(kind!=="color"||admin||rate.surcharge)&&
                <Menu.Item onSelect={()=>safe(()=>startPrice(r))}><Pencil size={14}/>{kind==="color"?"改附加价":"改价"}</Menu.Item>}
              {admin&&!rate?.priceOnly&&<>
                <Menu.Item onSelect={()=>safe(()=>begin("copy",r))}><Copy size={14}/>复制新增</Menu.Item>
                <Menu.Item onSelect={()=>safe(()=>statusPlan(r.active?"disable":"enable",[r]))}><Power size={14}/>{r.active?"停用":"启用"}</Menu.Item>
                <Menu.Separator/><Menu.Item className="fh-danger" onSelect={()=>safe(()=>void remove(r))}><Trash2 size={14}/>删除</Menu.Item>
              </>}
            </Drop>
          </div>
        </div>;
      })}
      {!rows.length&&<div className="sc-empty">没有匹配的{title}<button className="sc-link" onClick={clear}>查看全部</button></div>}
    </div>:!error&&<div className="sc-empty" role="status">正在读取{title}…</div>}
    {!!selectedRows.length&&<div className="fh-batch">
      <b>已选 {selectedRows.length} 项</b>
      {mayPrice&&<button disabled={!selectedRows.every(repricable)} title="请选择可独立改价的档案"
        onClick={()=>safe(()=>begin("batch"))}>批量调价</button>}
      {admin&&<>
        <button disabled={!selectedRows.some(r=>!r.active)||selectedRows.some(r=>r.rate?.priceOnly)}
          onClick={()=>safe(()=>statusPlan("enable",selectedRows))}>启用</button>
        <button disabled={!selectedRows.some(r=>r.active)||selectedRows.some(r=>r.rate?.priceOnly)}
          onClick={()=>safe(()=>statusPlan("disable",selectedRows))}>停用</button>
      </>}
      <button onClick={()=>mark([])} title="取消选择"><X size={14}/></button>
    </div>}
    {notice&&<div className="fh-toast" role="status"><Check size={15}/>{notice.title}成功
      {notice.title!=="撤销"&&<button onClick={()=>safe(()=>void send({task:"undo",ops:[],lines:[],title:"撤销"},notice.batch))}>
        <Undo2 size={14}/>撤销</button>}<button title="关闭" onClick={()=>show(undefined)}><X size={13}/></button></div>}
    <Dialog open={!!panel} onOpenChange={v=>{if(!v&&!plan&&!discard)safe(()=>{});}}>
      <DialogContent title={panel?slots[panel.mode]:""} closeLabel="关闭" className="arc-workbench-theme sc-dialog fh-drawer"
        aria-describedby={undefined} onOpenAutoFocus={e=>{
          e.preventDefault();const host=e.currentTarget as HTMLElement;
          requestAnimationFrame(()=>host?.querySelector<HTMLElement>("input:not(:disabled):not([hidden]),.sc-link")?.focus());
        }}>
        <div className="sc-shelf">
          {!plan&&errorBox}
          {panel&&catalog&&<PanelContent key={panel.mode+"-"+panel.row?.value} panel={panel} kind={kind} book={model}
            catalog={catalog} selected={selectedRows} close={()=>safe(()=>{})} busy={busy} review={review} report={report}
            change={p=>begin(p.mode,p.row)} dirty={()=>touch(true)} openStandard={openStandard}/>}
        </div>
      </DialogContent>
    </Dialog>
    <Dialog open={!!plan||!!discard} onOpenChange={v=>{if(!v&&!busy){ask(undefined);leave(undefined);report("");}}}>
      <DialogContent title={discard?"放弃尚未保存的更改？":plan?.title||""} closeLabel="关闭"
        className="arc-workbench-theme sc-dialog fh-dialog" aria-describedby={undefined}>
        {!discard&&plan&&<div className="fh-impact">
          {plan.lines.map((text,i)=><p key={i}>{text}</p>)}
          {plan.task!=="order"&&<small>新选型及主动重算时使用，已保存的报价保持原值。</small>}
        </div>}
        {!discard&&errorBox}
        <div className="fh-end">
          <Button size="sm" variant="ghost" disabled={busy} onClick={()=>{leave(undefined);ask(undefined);report("");}}>{discard?"继续编辑":"取消"}</Button>
          <Button size="sm" disabled={busy} className={"fh-primary"+(discard||plan?.task==="delete"?" fh-del":"")} onClick={()=>{
            if(discard){leave(undefined);discard();}else if(plan)void send(plan);
          }}>{busy?"正在保存…":discard?"放弃修改":plan?.task==="delete"?"确认删除":plan?.task==="disable"?"确认停用":"确认保存"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  </section>;
}

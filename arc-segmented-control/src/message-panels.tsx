import { useEffect, useRef, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowUpRight, BellOff, Check, ChevronRight, Download, FileText, FolderOpen,
  HardHat, Image as ImageIcon, LogOut, Megaphone, Paperclip, PencilLine, Pin,
  Search, ShoppingBag, Users, Wrench, X, type LucideIcon } from "lucide-react";
import { Avatar } from "./portrait";
import { workspaceUrl } from "./trial-route";
import { download, fileUrl, note, personMatches, preview, request, same, shortSize, when,
  type Card, type Locate, type Mail, type Person, type Post, type Room, type Start, type Upload } from "./message-service";

export function Icon({label,icon:Icon,active,click,extra="",disabled=false}:{
  label:string; icon:LucideIcon; active?:boolean; click:()=>void; extra?:string; disabled?:boolean;
}) {
  return <button type="button" className={"mc-icon "+extra} aria-label={label} title={label} aria-pressed={active}
    disabled={disabled} onClick={click}><Icon/></button>;
}
export function Filter({value,change,placeholder,focus=false}:{value:string;change:(s:string)=>void;placeholder:string;focus?:boolean}){
  const input=useRef<HTMLInputElement>(null);
  return <div className="mc-filter"><Search/><input ref={input} value={value} maxLength={100} autoFocus={focus}
    placeholder={placeholder} aria-label={placeholder} onChange={e=>change(e.target.value)}
    onKeyDown={e=>{if(e.key==="Escape"&&value){e.preventDefault();change("")}}}/>
    {value&&<Icon label="清空搜索" icon={X} click={()=>{change("");input.current?.focus()}}/>}</div>;
}
export function Modal({title,children,close,extra=""}:{title:string;children:ReactNode;close:()=>void;extra?:string}){
  return <Dialog.Root open onOpenChange={v=>{if(!v)close()}}><Dialog.Portal container={extra==="mc-viewer"?document.querySelector<HTMLElement>("dialog[open] .mc-embedded")?.closest("dialog"):undefined}>
    <Dialog.Overlay className="mc-scrim mc-layer"/>
    <Dialog.Content className={"mc-ui mc-modal "+extra} aria-describedby={undefined}>
      <div className="mc-heading"><Dialog.Title>{title}</Dialog.Title><Icon label="关闭弹窗" icon={X} click={close}/></div>
      {children}
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>;
}
const sources={order:ShoppingBag,quote:FileText,handoff:Wrench,exception:HardHat};
function SymbolBox({kind}:{kind:Card["kind"]|"notice"|"group"}){
  const Pic=kind==="group"?Users:kind==="notice"?Megaphone:sources[kind];
  return <span className={"mc-symbol mc-"+kind}><Pic/></span>;
}
export function Face({room,me}:{room:Room;me:string}){
  if(room.kind==="direct")return <Avatar id={room.members.find(id=>id!==me)!} name={room.title} size={39}/>;
  return <SymbolBox kind={room.card?.kind??(room.kind==="notice"?"notice":"group")}/>;
}
export function Contact({p,children,click}:{p:Person;children?:ReactNode;click?:()=>void}){
  const body=<><Avatar id={p.id} name={p.name} size={35}/><span className="mc-text"><strong>{p.name}</strong>
    <small>{p.job} · {p.handle}</small></span>{children}</>;
  return click?<button type="button" className="mc-row" onClick={click}>{body}</button>:<div className="mc-row">{body}</div>;
}
function CardRow({card}:{card:Card}){
  return <><SymbolBox kind={card.kind}/><span className="mc-text"><strong>{card.title}</strong>
    <small>{card.label} · {card.number} · {card.status}</small></span></>;
}
export function Source({card}:{card:Card}){
  return <a className="mc-source" title={"查看"+card.label+" · "+card.title} href={workspaceUrl(card.href)}>
    <CardRow card={card}/><span className="mc-jump">查看{card.label}</span><ArrowUpRight/></a>;
}

type PanelProps={me:string; mail:Mail; close:()=>void; locate:Locate};
export function Create({me,mail,close,locate,start}:{start:Start}&PanelProps){
  const edit=typeof start==="object" && "edit" in start ? start.edit : undefined;
  const target=typeof start==="object" && "kind" in start ? start : undefined;
  const [kind,setKind]=useState(typeof start==="string"?start:edit?.kind||"project");
  const [title,setTitle]=useState(edit?.title||"");
  const [ids,setIds]=useState(edit?.members.filter(id=>id!==me)||[]);
  const [query,setQuery]=useState("");
  const [filter,setFilter]=useState("");
  const [cards,setCards]=useState<Card[]>();
  const [card,setCard]=useState<Card|undefined>(edit?.card||undefined);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const project=kind==="project";
  const choosing=project&&!card;
  const direct=kind==="direct";
  useEffect(()=>{
    if (!project||edit) return;
    const ctrl=new AbortController();
    request<{items:Card[]}>(me,"topics",{},ctrl.signal).then(({items})=>{
      setCards(items);
      if(target) {
        const match=items.find(c=>same(c,target));
        if(match)setCard(match);
        else setError("当前单据已不可用，请关闭后刷新。");
      }
    }).catch(e=>{if(!ctrl.signal.aborted)setError(note(e))});
    return ()=>ctrl.abort();
  },[me,project,target,edit]);

  const members=mail.people.filter(p=>p.id!==me&&(!card||card.eligible.includes(p.id)));
  const list=members.filter(p=>personMatches(p,query.trim()));
  const topics=cards?.filter(c=>(!filter||c.kind===filter)&&[c.number,c.label,c.title,c.task].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  function reset(){
    setQuery("");setError("");setCard(undefined);setIds([]);setFilter("");
  }
  async function save(selected=ids){
    if (busy) return;
    setBusy(true);setError("");
    const topic=card&&{kind:card.kind,ref:card.ref,task:card.task};
    try{
      const body=edit?{room:edit.id,revision:edit.revision,title,members:[me,...selected]}:
        {kind,members:selected,title:kind==="group"?title:undefined,topic};
      const resp=await request<{room:string}>(me,edit?"change":"start",body);
      locate(resp.room);
    } catch(e){setError(note(e));setBusy(false)}
  }
  async function pickTopic(topic:Card){
    if(!topic.autoOrder){setCard(topic);setQuery("");return}
    if(busy)return;
    setBusy(true);setError("");
    try{
      const {room}=await request<{room:string}>(me,"orderRoom",{ref:topic.ref});
      window.dispatchEvent(new Event("nodo:message-refresh"));
      locate(room);
    }catch(e){setError(note(e))}
    finally{setBusy(false)}
  }
  const tabs=[["direct","私聊"],["group","群聊"],["project","业务讨论"]];
  return <Modal title={edit?"管理群聊":target?"发起业务讨论":"发起会话"} close={()=>{if(!busy)close()}}>
    <div className="mc-fields">
      {!edit&&!target&&<div className="mc-tabs">{tabs.map(([key,label])=>
        <button key={key} disabled={busy} aria-pressed={key===kind} onClick={()=>{if(kind!==key){setKind(key as typeof kind);reset()}}}>{label}</button>)}</div>}
      {kind==="group"&&<input className="mc-title-input" maxLength={48} value={title} placeholder="群名称" aria-label="群名称"
        disabled={busy} onChange={e=>setTitle(e.target.value)}/>}
      {card&&<div className="mc-row mc-selected"><CardRow card={card}/>
        {!edit&&!target&&<button className="mc-link" onClick={reset}>更换</button>}</div>}
      {choosing&&!target&&<div className="mc-chips">{[["","全部"],["order","订单"],["quote","报价"],["handoff","技术交接"],["exception","生产异常"]].map(([key,label])=>
        <button key={key} aria-pressed={key===filter} onClick={()=>setFilter(key)}>{label}</button>)}</div>}
      {!(target&&choosing)&&<Filter value={query} change={setQuery} placeholder={choosing?"搜索单号或项目":card?"搜索有权限的同组成员":"搜索同组成员"}/>}
    </div>
    <div className="mc-scroll mc-picker">
      {choosing?(!target&&topics?topics.length?topics.map(c=>
        <button className="mc-row" key={c.kind+c.ref+c.task} disabled={busy} onClick={()=>pickTopic(c)}>
          <CardRow card={c}/><ChevronRight/></button>):<p className="mc-quiet">没有可讨论的业务</p>:!error&&<p className="mc-quiet">正在读取业务…</p>):
        list.length?list.map(p=><Contact key={p.id} p={p} click={()=>{
          if (busy) return;
          if(direct){void save([p.id]);return}
          setIds(old=>old.includes(p.id)?old.filter(id=>id!==p.id):[...old,p.id]);
        }}>{direct?<ChevronRight/>:<span className="mc-check" role="checkbox" aria-label={"选择"+p.name}
          aria-checked={ids.includes(p.id)}>{ids.includes(p.id)&&<Check/>}</span>}</Contact>):
        <p className="mc-quiet">{query?"未找到匹配成员":card?"没有其他同组成员能查看这项业务":"暂无其他同组成员"}</p>}
    </div>
    {error&&<div role="alert" className="mc-error">{error}</div>}
    {!choosing&&!direct&&<div className="mc-foot"><small>{edit?"新成员可以查看历史消息":"已选 "+ids.length+" 人"}</small>
      <button className="mc-primary" disabled={busy||(!ids.length&&!edit)||(!project&&!title.trim())||
        !!edit&&title===edit.title&&ids.length===edit.members.length-1&&ids.every(i=>edit.members.includes(i))}
        onClick={()=>save()}>{busy?"正在保存…":edit?"保存修改":project?"发起讨论":"创建群聊"}</button></div>}
  </Modal>;
}

export function SearchResults({me,mail,query,room,files,locate}:{me:string;mail:Mail;query:string;room?:Room;files?:boolean;locate:Locate}){
  const [items,setItems]=useState<Post[]>([]);
  const [more,setMore]=useState(false);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [before,setBefore]=useState(0);
  const section=room?.id;
  const visible=mail.rooms.map(r=>r.id).sort().join(",");
  useEffect(()=>{
    const ctrl=new AbortController();
    setError("");setBusy(true);
    if (!before)setItems([]);
    const timer=window.setTimeout(async()=>{
      try{
        const result=await request<{items:Post[];more:boolean}>(me,"search",{room:section,query,files,before},ctrl.signal);
        if (!ctrl.signal.aborted) {
          setItems(prev=>before?[...prev,...result.items]:result.items);
          setMore(result.more);
        }
      }catch(e){if(!ctrl.signal.aborted)setError(note(e))}
      finally{if(!ctrl.signal.aborted)setBusy(false)}
    },before?0:180);
    return ()=>{ctrl.abort();clearTimeout(timer)};
  },[me,query,section,files,before,visible]);
  return <>{!section&&<div className="mc-caption">聊天记录</div>}
    {items.map(m=>{
      const parent=mail.rooms.find(r=>r.id===m.room);
      if(!parent) return null;
      const text=files?m.files.map(f=>f.name).join("、"):preview(m);
      const ix=text.toLowerCase().indexOf(query.toLowerCase());
      const offset=Math.max(0,ix-17);
      return <button className="mc-result" key={m.seq} onClick={()=>locate(m.room,m.seq)}>
        <span><strong>{section?m.name:parent.title}</strong><small>{when(m.sent)}</small></span>
        <span>{files&&<Paperclip/>}{!section&&parent.kind!=="direct"?m.name+"：":""}
        {ix===-1?text+" · "+m.files.map(f=>f.name).join("、"):<span>{offset>0?"…":""}{text.slice(offset,ix)}<mark>{text.slice(ix,ix+query.length)}</mark>{text.slice(ix+query.length)}</span>}</span>
      </button>
    })}
    {error?<p className="mc-error">{error}</p>:busy?<p className="mc-quiet">正在查找…</p>:
      !items.length?<p className="mc-quiet">{files&&!query?"暂无共享文件":"没有匹配的记录"}</p>:
        more&&<button className="mc-more" onClick={()=>setBefore(items.at(-1)!.seq)}>加载更多</button>}
  </>;
}

export type Pane = "info"|"files"|"history";
export function Details({me,mail,room,locate,close,pane,show,start,toggle,leave}:PanelProps&{
  room:Room;pane:Pane;show:(key:Pane)=>void;start:(key:Start)=>void;toggle:(key:"muted"|"pinned")=>void;leave:()=>void;
}){
  const [query,setQuery]=useState("");
  const [confirm,setConfirm]=useState(false);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const notice=room.kind==="notice";
  const group=room.kind==="group"||room.kind==="project";
  const people=mail.people.filter(p=>room.members.includes(p.id)&&(group||p.id!==me));
  async function quit(){
    setBusy(true);
    try{await request(me,"change",{room:room.id,revision:room.revision,leave:true});leave()}
    catch(e){setError(note(e));setBusy(false)}
  }
  return <div className="mc-details">
    <div className="mc-heading"><h3>{pane==="info"?"会话详情":pane==="history"?"查找聊天记录":"共享文件"}</h3>
      <Icon icon={X} label="收起详情" click={close}/></div>
    {pane==="info"?<div className="mc-scroll">
      {notice?<p className="mc-quiet">公司全员可见，管理员和销售主管可发布。</p>:<>
        <div className="mc-caption">{group?"群成员 · "+room.count:"联系人"}
          {room.manage&&<button className="mc-link" onClick={()=>start({edit:room})}><PencilLine/>管理</button>}</div>
        {people.map(p=><Contact key={p.id} p={p}>{p.id===room.owner&&group&&!room.card?.orderRoom?<small>群主</small>:p.id===me?<small>我</small>:null}</Contact>)}</>}
      <div className="mc-tools">
        <button onClick={()=>show("history")}><Search/>查找聊天记录<ChevronRight/></button>
        <button onClick={()=>show("files")}><FolderOpen/>共享文件<ChevronRight/></button>
      </div>
      <div className="mc-tools">
        <button onClick={()=>toggle("pinned")} role="switch" aria-checked={room.pinned}><Pin/>置顶会话<i/></button>
        <button onClick={()=>toggle("muted")} role="switch" aria-checked={room.muted}><BellOff/>消息免打扰<i/></button>
        {room.muted&&!notice&&<small>被提及或收到回复时仍会提醒</small>}
      </div>
      {group&&!room.card?.orderRoom&&<button className="mc-quit" onClick={()=>setConfirm(true)}><LogOut/>退出群聊</button>}
    </div>:<>
      <Filter focus value={query} change={setQuery} placeholder={pane==="history"?"搜索消息或文件":"搜索文件名"}/>
      <div className="mc-scroll">{(query.trim()||pane==="files")?
        <SearchResults key={query} {...{me,mail,room,locate}} files={pane==="files"} query={query.trim()}/>:
        <button className="mc-row" onClick={()=>show("files")}><FolderOpen/>浏览共享文件<ChevronRight/></button>}</div></>}
    {confirm&&<Modal title="退出群聊？" close={()=>setConfirm(false)}>
      <p className="mc-copy">退出后将无法再查看聊天记录和附件。{room.manage&&room.count>1&&"群主将移交给最早加入的其他成员。"}</p>
      {error&&<div role="alert" className="mc-error">{error}</div>}
      <div className="mc-foot"><button onClick={()=>setConfirm(false)}>取消</button>
        <button disabled={busy} className="mc-primary mc-danger" onClick={quit}>确认退出</button></div></Modal>}
  </div>;
}

function usePhoto(me:string,file:Upload,thumb:boolean){
  const [url,setUrl]=useState("");
  const [error,setError]=useState("");
  useEffect(()=>{
    const ctrl=new AbortController();
    let src="";
    fileUrl(me,file,thumb,ctrl.signal).then(s=>{
      if(ctrl.signal.aborted)URL.revokeObjectURL(s);
      else{src=s;setUrl(s)}
    }).catch(e=>{if(!ctrl.signal.aborted)setError(note(e))});
    return ()=>{ctrl.abort();if(src)URL.revokeObjectURL(src)};
  },[me,file.id,thumb]);
  return {url,error};
}
function Photo({me,file,close}:{me:string;file:Upload;close:()=>void}){
  const {url,error}=usePhoto(me,file,false);
  return <Modal title={file.name} close={close} extra="mc-viewer">
    {url?<img src={url} alt={file.name}/>:<p className="mc-quiet">{error||"正在加载图片…"}</p>}
    <div className="mc-foot"><small>{shortSize(file.size)}</small>
      {url&&<a className="mc-primary" href={url} download={file.name}><Download/>下载原图</a>}</div>
  </Modal>;
}
function Picture({me,file}:{me:string;file:Upload}){
  const {url,error}=usePhoto(me,file,true);
  const [open,setOpen]=useState(false);
  return <><button type="button" className="mc-image" aria-label={"预览 "+file.name} onClick={()=>setOpen(true)}>
    {url?<img src={url} alt={file.name}/>:<span><ImageIcon/>{error||"加载中…"}</span>}</button>
    {open&&<Photo me={me} file={file} close={()=>setOpen(false)}/>}</>;
}
export function Attachment({me,file}:{me:string;file:Upload}){
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  if(file.picture)return <Picture me={me} file={file}/>;
  return <button type="button" className="mc-file" disabled={busy} title={"下载 "+file.name} onClick={async()=>{
    setBusy(true);setError("");
    try{await download(me,file)}catch(e){setError(note(e))}finally{setBusy(false)}
  }}><FileText/><span className="mc-text"><strong>{file.name}</strong><small>{busy?"正在下载…":error||shortSize(file.size)}</small></span><Download/></button>;
}

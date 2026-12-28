import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { OrderThread } from "./message-order";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, BellOff, Check, ChevronRight, CircleAlert, Ellipsis, FolderKanban, Pin,
  PinOff, Search, SquarePen, Users, X } from "lucide-react";
import { Composer, Thread, type ComposerProps, type ThreadProps } from "./message-thread";
import { Contact, Create, Details, Face, Filter, Icon, Modal, SearchResults, Source, type Pane } from "./message-panels";
import { count, draft, encode, note, personMatches, request, useInbox, when,
  type Draft, type Room, type Start, type Topic, type OrderTarget, type Product, matchesLine } from "./message-service";
import {useMessageDrafts, issueKey} from "./message-drafts";
import {pending, productKey} from "./message-service";
import "./message-center.css";
import "./message-tools.css";

type Props={me:string;open:boolean;show:(v:boolean)=>void;badge:(n:number)=>void};
const initial:Draft={text:"",files:[],mentions:[],nonce:""};
const matchCount=(n:number)=>n>99?"99+":String(n);

function Welcome({create,available}:{create:(v:Start)=>void;available:boolean}){
  return <div className="mc-welcome">
    <div className="mc-art" aria-hidden="true"><span/><i><Check/></i><b><i/><i/></b></div>
    <h3>{available?"开始一段对话":"查看公司公告"}</h3>
    <p>{available?"与同组成员沟通，或围绕一张单据展开讨论。":"当前办理组还没有其他可联系的成员。"}</p>
    {available&&<div><button className="mc-primary" onClick={()=>create("direct")}><SquarePen/>发起会话</button>
      <button className="mc-secondary" onClick={()=>create("project")}><FolderKanban/>业务讨论</button></div>}
  </div>;
}

export function MessageCenter({me,open,show,badge}:Props){
  const {mail,offline,expired}=useInbox(me);
  const [selected,setSelected]=useState("");
  const [focus,setFocus]=useState({seq:0});
  const [tab,setTab]=useState("全部");
  const [search,setSearch]=useState("");
  const [pane,setPane]=useState<Pane>();
  const [create,setCreate]=useState<Start>();
  const [announce,setAnnounce]=useState(false);
  const [issue,setIssue]=useState("");
  const [opening,setOpening]=useState("");
  const {drafts,setDrafts,failed,ready}=useMessageDrafts(me,mail,expired);
  const [sending,setSending]=useState<Record<string,boolean>>({});
  const [errors,setErrors]=useState<Record<string,string>>({});
  const [signals,setSignals]=useState<Record<string,number>>({});
  const pendingIds=useRef(new Set<string>());
  const triggered=useRef<HTMLElement|null>(null);
  const [target,setTarget]=useState<Topic>();
  const [choose,setChoose]=useState<Topic>();
  const rooms=mail?.rooms||[];
  const people=mail?.people||[];
  const unread=rooms.reduce((n,r)=>n+count(r),0);
  const room=rooms.find(r=>r.id===selected);
  const [entry,setEntry]=useState<OrderTarget>();
  const [context,setContext]=useState<Product>();
  const [joining,setJoining]=useState(false);
  const [elapsed,setElapsed]=useState(0);
  const requestId=useRef(0);
  const host=entry?.host;
  const ticket=room?.card?.orderRoom?room.card:undefined;
  const currentKey=productKey(selected,context);
  const current=drafts[currentKey]||initial;
  const q=search.trim();
  const notice=room?.kind==="notice";
  const members=people.filter(p=>p.id!==me);
  const available=members.length>0;
  const topicKey=(c:Topic)=>JSON.stringify([c.kind,c.ref,c.task]);
  const groups=new Map<string,Room[]>();
  for(const item of rooms){
    if(!item.card)continue;
    const key=topicKey(item.card);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(item);
  }
  const related=(topic:Topic)=>groups.get(topicKey(topic))||[];
  const memberNames=(r:Room)=>members.filter(p=>r.members.includes(p.id)).map(p=>p.name).join("、")||"仅自己";
  const contacts=members.filter(p=>!rooms.some(r=>r.kind==="direct"&&r.members.includes(p.id))&&personMatches(p,q));
  const questionDraft=(p:Product,id=selected)=>drafts[issueKey(id,p)];
  const unsent=(r:Room)=>pending(drafts[r.id])?drafts[r.id]:r.card?.orderRoom?
    r.card.lines.flatMap(l=>[drafts[productKey(r.id,l)],questionDraft(l,r.id)]).find(pending):undefined;
  const list=rooms.filter(r=>q?
    r.title.toLowerCase().includes(q.toLowerCase())||r.card?.title.includes(q)||r.card?.number.toLowerCase().includes(q.toLowerCase()):
    tab==="全部"||tab==="未读"&&r.unread||tab==="群聊"&&(r.kind==="group"||r.kind==="project"))
    .sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.updated-a.updated);

  const locate=useCallback((id:string,seq=0)=>{
    ++requestId.current;setJoining(false);setContext(undefined);setEntry(undefined);
    setSelected(id);setFocus({seq});setSearch("");setTab("全部");setPane(undefined);
    setIssue("");setCreate(undefined);setAnnounce(false);setChoose(undefined);
  },[]);
  useEffect(()=>{badge(unread)},[unread,badge]);
  const roomMap=useRef(rooms);
  roomMap.current=rooms;
  const orderBadges=JSON.stringify(Object.fromEntries(rooms.flatMap(r=>r.card?.orderRoom?[[r.card.ref,count(r)]]:[])));
  useEffect(()=>{
    window.dispatchEvent(new CustomEvent("nodo:order-unread",{detail:JSON.parse(orderBadges)}));
  },[orderBadges]);
  const versions=useRef(new Map<string,string>());
  useEffect(()=>{
    if(!mail)return;
    const next=new Map<string,string>();
    for(const room of mail.rooms){
      const card=room.card;
      if(!card?.orderRoom)continue;
      const {ref,version,questions}=card;
      next.set(ref,version);
      if(versions.current.get(ref)!==version){
        window.dispatchEvent(new CustomEvent("nodo:order-activity",{detail:{ref,version,questions}}));
      }
    }
    versions.current=next;
  },[mail]);
  const join=useCallback(async(next:OrderTarget)=>{
    if(next.host===null){locate("");return}
    const existing=roomMap.current.find(r=>r.card?.orderRoom&&r.card.ref===next.ref);
    const select=(id:string)=>{
      locate(id);
      setEntry(next);
      if(next.task&&next.line!=null)setContext({task:next.task,line:next.line});
    };
    show(!next.host);
    if(existing){select(existing.id);return}
    select("");
    const key=requestId.current;
    setJoining(true);
    try{
      const response=await request<{room:string}>(me,"orderRoom",{ref:next.ref});
      if(requestId.current!==key)return;
      select(response.room);
      window.dispatchEvent(new Event("nodo:message-refresh"));
    }catch(e){if(requestId.current===key){setJoining(false);setIssue(note(e))}}
  },[locate,show,me]);
  useEffect(()=>{
    const onOpen=(e:Event)=>void join((e as CustomEvent<OrderTarget>).detail);
    window.addEventListener("nodo:order-chat",onOpen);
    return ()=>window.removeEventListener("nodo:order-chat",onOpen);
  },[join]);
  useEffect(()=>{
    if(!joining&&!(entry&&!room&&!issue)&&!(!ready&&room))return;
    setElapsed(0);
    const start=performance.now();
    const id=window.setInterval(()=>setElapsed((performance.now()-start)/1000),200);
    return ()=>window.clearInterval(id);
  },[joining,entry,!!room,issue,ready]);
  useEffect(()=>{
    const hash=()=>{if(location.hash==="#messages")show(true)};
    const openCard=(ev:MouseEvent)=>{
      const button=(ev.target as Element).closest<HTMLElement>("[data-chat-kind]");
      if(!button)return;
      const {chatKind,chatRef,chatTask}=button.dataset;
      if(!chatKind||!chatRef)return;
      ev.preventDefault();ev.stopPropagation();
      const drawer=button.closest<HTMLDialogElement>("dialog[data-ledger-drawer][open]");
      drawer?.close();
      triggered.current=drawer?null:button;
      setTarget({kind:chatKind as Topic["kind"],ref:chatRef,task:chatTask||""});
      show(true);
    };
    hash();
    window.addEventListener("hashchange",hash);
    document.addEventListener("click",openCard,true);
    return ()=>{window.removeEventListener("hashchange",hash);document.removeEventListener("click",openCard,true)};
  },[show]);
  useEffect(()=>{
    if(!mail||!target||!open)return;
    const official=mail.rooms.find(r=>r.card?.orderRoom&&r.card.ref===target.ref);
    if(official&&["order","handoff"].includes(target.kind)){
      void join({ref:target.ref,task:target.task});setTarget(undefined);return;
    }
    const matches=related(target);
    locate(matches.length===1?matches[0].id:"");
    if(!matches.length)setCreate(target);
    if(matches.length>1)setChoose(target);
    setTarget(undefined);
  },[mail,target,open,locate]);
  const wasOpen=useRef(false);
  useEffect(()=>{
    if(!open&&wasOpen.current){
      if(!entry?.host){++requestId.current;setEntry(undefined);setJoining(false)}
      setCreate(undefined);setChoose(undefined);setPane(undefined);setTarget(undefined);setIssue("");setAnnounce(false);setSearch("");
      if(location.hash==="#messages")history.replaceState(history.state,"",location.pathname+location.search);
    }
    wasOpen.current=open;
  },[open]);
  useEffect(()=>{if(expired)locate("")},[expired,locate]);
  const previous=useRef("");
  useEffect(()=>{
    if(room)previous.current=room.id;
    else if(selected&&previous.current===selected){
      previous.current="";
      locate("");setIssue("该会话已不可用");
    }
  },[room,selected,locate]);
  function update(d:Draft){
    setDrafts(old=>({...old,[currentKey]:d}));setErrors(old=>({...old,[currentKey]:""}));
  }
  async function direct(id:string){
    if(opening)return;
    setOpening(id);
    try{locate((await request<{room:string}>(me,"start",{kind:"direct",members:[id]})).room)}
    catch(e){setIssue(note(e))}
    finally{setOpening("")}
  }
  async function toggle(key:"pinned"|"muted"){
    if(!room)return;
    try{await request(me,"setting",{room:selected,[key]:!room[key]});setIssue("")}
    catch(e){setIssue(note(e))}
  }
  async function send(){
    const id=selected;
    if(!room||!room.post||pendingIds.current.has(id))return;
    pendingIds.current.add(id);
    setSending(old=>({...old,[id]:true}));
    setErrors(old=>({...old,[currentKey]:""}));
    setAnnounce(false);
    try{
      const {text,reply,files,nonce,mentions,share}=current;
      const linked=reply?.context||context;
      const payload={room:id,text,parent:reply?.seq||0,nonce,share,
        context:ticket&&linked?{task:linked.task,line:linked.line}:undefined,
        mentions:mentions.filter(p=>text.includes("@"+p.name)).map(p=>p.id),files:await Promise.all(files.map(encode))};
      await request(me,"send",payload);
      setDrafts(old=>({...old,[currentKey]:draft()}));
      setSignals(old=>({...old,[id]:(old[id]||0)+1}));
    }catch(e){setErrors(old=>({...old,[currentKey]:note(e)}))}
    finally{
      pendingIds.current.delete(id);
      setSending(old=>({...old,[id]:false}));
    }
  }
  const close=()=>show(false);
  const selectProduct=(product?:Product)=>setContext(product?{task:product.task,line:product.line}:undefined);
  const thread:ThreadProps|undefined=room&&{
    me,room,focus,signal:signals[selected]||0,
    visible:!create&&!announce&&!choose&&(!pane||window.innerWidth>970),
    reply:m=>{if(!sending[selected])update({...current,reply:m,nonce:crypto.randomUUID()})}
  };
  const composer:ComposerProps|undefined=room&&{
    room,me,people,update,offline,busy:!!sending[selected],error:errors[currentKey]||(failed?"草稿无法保存到本机，请勿刷新":""),value:current,
    send:()=>notice?setAnnounce(true):void send()
  };
  function saveQuestion(p:Product,value?:Draft,sent=false){
    const key=issueKey(selected,p);
    setDrafts(old=>{
      if(value)return {...old,[key]:value};
      const next={...old};
      const origin=old[key]?.form?.origin;
      if(sent&&origin&&old[origin.key]?.nonce===origin.nonce)delete next[origin.key];
      delete next[key];
      return next;
    });
  }
  const conversation=room&&thread&&composer&&ready&&(ticket?
    context&&!ticket.lines.some(row=>matchesLine(row,context))?
      <p className="mc-quiet">该产品已不在当前任务中。<button type="button" className="mc-link" onClick={()=>selectProduct()}>查看全部</button></p>:
      <OrderThread key={selected} {...{thread,composer,entry,context,questionDraft,saveQuestion,currentKey}} card={ticket} select={selectProduct} dismiss={close}/>:
    <><Thread {...thread}/><Composer {...composer}/></>);
  const waiting=<p className="mc-quiet" role="status">{!ready&&room?"正在恢复草稿":"正在进入会话"} · {elapsed.toFixed(1)} 秒</p>;
  if(host)return createPortal(<div className="mc-ui mc-embedded" aria-label="订单群聊" onKeyDown={e=>{
    if(e.key==="Enter"&&e.target instanceof HTMLInputElement&&e.target.type==="text")e.preventDefault();
  }}>
    <div className="mc-heading"><Users/><div className="mc-text"><strong>{room?.title||entry.ref}</strong>
      {room&&<small title={memberNames(room)}>{room.count} 人 · {memberNames(room)}</small>}</div>
      <Icon label="收起订单群聊" icon={X} click={()=>window.dispatchEvent(new Event("nodo:order-chat-close"))}/>
    </div>
    {expired||issue||offline?<div className="mc-error" role="alert">{expired?"登录状态已变化，请刷新工作台":issue||"连接中断，正在重连…"}
      {!!issue&&<button type="button" className="mc-link" onClick={()=>join(entry)}>重试</button>}</div>:null}
    {conversation||(!issue&&!expired&&waiting)}
  </div>,host);
  return <Dialog.Root open={open} onOpenChange={show}><Dialog.Portal>
    <Dialog.Overlay className="mc-scrim"/>
    <Dialog.Content className="mc-ui mc-shell" data-active={!!room} aria-describedby={undefined}
      onOpenAutoFocus={e=>{e.preventDefault();(e.target as HTMLElement).focus()}}
      onCloseAutoFocus={e=>{
        e.preventDefault();
        const el=triggered.current?.isConnected?triggered.current:document.querySelector<HTMLElement>('[data-message-toggle]');
        el?.focus({preventScroll:true});triggered.current=null;
      }}
      onInteractOutside={e=>{if(document.querySelector(".mc-capture"))e.preventDefault()}}
      onEscapeKeyDown={e=>{
        if(e.defaultPrevented)return;
        if(document.querySelector(".mc-suggest,.mc-capture")){e.preventDefault();return}
        if(pane){e.preventDefault();setPane(undefined)}
        else if(search){e.preventDefault();setSearch("")}
        else if(room&&window.innerWidth<=720){e.preventDefault();locate("")}
      }}>
      <div className="mc-side">
        <div className="mc-heading">
          <Dialog.Title>消息</Dialog.Title>
          {unread>0&&<span className="mc-total">{matchCount(unread)}</span>}
          <span className="mc-space"/>
          {available&&<Icon icon={SquarePen} label="新建会话" click={()=>setCreate("direct")}/>}
          <Icon icon={X} label="关闭消息" click={close} extra="mc-mobile"/>
        </div>
        <Filter value={search} change={setSearch} placeholder="搜索会话、成员和消息"/>
        {!q&&<div className="mc-tabs">{["全部","未读","群聊"].map(s=>
          <button key={s} aria-pressed={tab===s} onClick={()=>setTab(s)}>{s}</button>)}</div>}
        <div className="mc-scroll mc-list">
          {q&&list.length>0&&<div className="mc-caption">会话</div>}
          {list.map(r=><button className="mc-conversation" key={r.id} aria-current={selected===r.id} onClick={()=>locate(r.id)}>
            <Face me={me} room={r}/>
            <span className="mc-text">
              <span><strong title={r.title}>{r.title}</strong>{r.pinned&&<Pin/>}{r.muted&&<BellOff/>}
                {r.last>0&&<time>{when(r.updated)}</time>}</span>
              {r.card&&related(r.card).length>1&&<small className="mc-recipients" title={memberNames(r)}>{memberNames(r)}</small>}
              <span><small>{r.id!==selected&&unsent(r)?<em>草稿 · </em>:r.important>0?<em>有人提醒你 · </em>:null}
                {r.id!==selected&&unsent(r)?(unsent(r)?.text||"待发送内容"):r.summary||r.card?.title||
                  (r.kind==="notice"?"暂无公告":"暂无消息")}</small>
                {r.unread>0&&<b data-muted={!count(r)}>{matchCount(r.unread)}</b>}</span>
            </span>
          </button>)}
          {mail&&!list.length&&!q&&<p className="mc-quiet">{tab==="未读"?"没有未读消息":"还没有群聊"}</p>}
          {(q||tab==="全部")&&!!contacts.length&&<>
            <div className="mc-caption">同组成员</div>
            {contacts.map(p=><Contact key={p.id} p={p} click={()=>direct(p.id)}>{opening===p.id?"…":<ChevronRight/>}</Contact>)}
          </>}
          {q&&mail&&<SearchResults key={q} me={me} mail={mail} query={q} locate={locate}/>}
          {!mail&&!expired&&!offline&&<p className="mc-quiet">正在同步消息…</p>}
        </div>
        {available&&<div className="mc-side-foot"><button onClick={()=>setCreate("group")}><Users/>建群</button>
          <button onClick={()=>setCreate("project")}><FolderKanban/>业务讨论</button></div>}
      </div>
      <div className="mc-main">
        <div className="mc-heading">
          {room?<><Icon icon={ArrowLeft} label="返回会话列表" extra="mc-mobile" click={()=>locate("")}/>
            <Face room={room} me={me}/><button className="mc-room-name" onClick={()=>setPane("info")}>
              <strong>{room.title}</strong>
              <small>{notice?"全员可见":room.kind==="direct"?people.find(p=>room.members.includes(p.id)&&p.id!==me)?.job:room.count+" 位成员"}</small>
            </button>
            <Icon label={room.pinned?"取消置顶":"置顶会话"} icon={room.pinned?PinOff:Pin} active={room.pinned} extra="mc-pin" click={()=>toggle("pinned")}/>
            <Icon label="查找聊天记录" icon={Search} active={pane==="history"} click={()=>setPane(pane==="history"?undefined:"history")}/>
            <Icon label="会话详情" icon={Ellipsis} active={pane==="info"} click={()=>setPane(pane==="info"?undefined:"info")}/>
          </>:<span className="mc-space"/>}
          <Icon icon={X} label="关闭消息" click={close}/>
        </div>
        {room&&mail?<div className="mc-split" key={room.id}>
          <div className="mc-body-pane">
            {room.card&&<Source card={room.card}/>}
            {conversation||waiting}
          </div>
          {pane&&<Details key={pane} me={me} mail={mail} pane={pane} room={room} locate={locate}
            start={setCreate} show={setPane} close={()=>setPane(undefined)} toggle={toggle} leave={()=>locate("")}/>}
        </div>:!expired&&mail&&(!selected&&!joining?<Welcome create={setCreate} available={available}/>:waiting)}
      </div>
      {(issue||offline||expired)&&<div className="mc-alert" role="alert"><CircleAlert/>
        {expired?"登录状态已变化，请刷新工作台":offline?"连接中断，正在重连…":issue}
        {expired?<button onClick={()=>location.reload()}>刷新</button>:!offline&&<Icon icon={X} label="关闭提示" click={()=>setIssue("")}/>}</div>}
      {mail&&choose&&<Modal title="选择讨论组" close={()=>setChoose(undefined)}>
        <div className="mc-scroll mc-picker">
          {related(choose).map(r=><button key={r.id} className="mc-row" onClick={()=>locate(r.id)}>
            <Face room={r} me={me}/><span className="mc-text"><strong>{memberNames(r)}</strong>
            <small>{r.summary||r.title}</small></span><ChevronRight/>
          </button>)}
        </div>
        <div className="mc-foot"><small>{related(choose)[0]?.title}</small>
          <button className="mc-primary" onClick={()=>{setCreate(choose);setChoose(undefined)}}>另建讨论组</button>
        </div>
      </Modal>}
      {mail&&create&&<Create start={create} me={me} mail={mail} close={()=>setCreate(undefined)} locate={locate}/>}
      {room&&notice&&announce&&<Modal title="发布公司公告？" close={()=>setAnnounce(false)}>
        <p className="mc-copy">所有办理组的已启用账号都能看到这条公告和随附文件。</p>
        <div className="mc-confirm mc-scroll">{current.text}{current.files.map(f=><div key={f.name}>{f.name}</div>)}</div>
        <div className="mc-foot"><button onClick={()=>setAnnounce(false)}>返回编辑</button>
          <button className="mc-primary" onClick={send}>确认发布</button></div>
      </Modal>}
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>;
}

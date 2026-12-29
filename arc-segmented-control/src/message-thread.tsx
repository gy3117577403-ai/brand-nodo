import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, AtSign, Check, CircleHelp, CornerUpLeft, ImagePlus, Paperclip, Reply, SendHorizontal, X } from "lucide-react";
import { Avatar } from "./portrait";
import { Attachment, Contact, Icon } from "./message-panels";
import { day, note, personMatches, preview, request, time,
  type Draft, type HistoryPage, type Person, type Post, type Product, type Room } from "./message-service";

import {BusinessPost, cardText, MessageActions, PendingFiles, phrases, SharePreview,
  useDismiss, useMessageKey, useScreenshot} from "./message-tools";

function PostBody({post}:{post:Post}){
  const names=post.mentions.map(p=>"@"+p.name).sort((a,b)=>b.length-a.length);
  if(!names.length)return post.text;
  const pattern=new RegExp("("+names.map(n=>n.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).join("|")+")","g");
  return post.text.split(pattern).map((s,i)=>i%2?<mark key={i}>{s}</mark>:s);
}
type Direction="older"|"later"|"locate"|"last"|"append";
export type ThreadProps = {me:string;room:Room;focus:{seq:number};reply:(m:Post)=>void;visible:boolean;signal:number;
  context?:Product;transfer?:(post:Post)=>void;mayTransfer?:(post:Post)=>boolean;
  drawing?:(p:Product)=>void;renderCard?:(m:Post)=>ReactNode};
export function Thread({me,room,focus,reply,visible,signal,context,renderCard,transfer,mayTransfer,drawing}:ThreadProps){
  const [page,setPage]=useState<HistoryPage>();
  const [busy,setBusy]=useState(false);
  const [near,setNear]=useState(true);
  const [lit,setLit]=useState(0);
  const [error,setError]=useState("");
  const [marker]=useState(room.unread?room.cursor:-1);
  const divider=marker<0?-1:page?.items.findIndex(m=>m.seq>marker&&m.author!==me);
  const scroller=useRef<HTMLDivElement>(null);
  const action=useRef<{direction:Direction;seq:number;height:number;top:number;follow:boolean}|undefined>(undefined);
  const active=useRef<AbortController|undefined>(undefined);
  const lastRead=useRef(room.cursor);
  const observed=useRef(room.last);
  const first=page?.items[0]?.seq||0,last=page?.items.at(-1)?.seq||0;
  const end=useCallback(()=>{
    const el=scroller.current;
    return !!el&&el.scrollHeight-el.scrollTop-el.clientHeight<56;
  },[]);
  const fetchPage=useCallback(async(direction:Direction,seq=0)=>{
    active.current?.abort();
    const ctrl=active.current=new AbortController();
    setError("");setBusy(true);
    const args=direction==="older"?{before:seq}:direction==="locate"?{around:seq}:seq?{after:seq}:{};
    try{
      const result=await request<HistoryPage>(me,"history",{room:room.id,context,...args},ctrl.signal);
      if(ctrl.signal.aborted)return;
      const el=scroller.current!;
      action.current={direction,seq,height:el.scrollHeight,top:el.scrollTop,follow:end()};
      setPage(prev=>{
        if(!prev||direction==="locate"||direction==="last")return result;
        if(direction==="older")return {...prev,items:[...result.items,...prev.items],older:result.older};
        return {...prev,items:[...prev.items,...result.items],newer:result.newer};
      });
    }catch(e){if(!ctrl.signal.aborted)setError(note(e))}
    finally{if(!ctrl.signal.aborted)setBusy(false)}
  },[me,room.id,end,context]);
  useEffect(()=>{
    void fetchPage(focus.seq?"locate":"last",focus.seq);
    return ()=>active.current?.abort();
  },[focus,fetchPage]);
  const sent=useRef(signal);
  useEffect(()=>{
    if(sent.current!==signal){sent.current=signal;void fetchPage("last")}
  },[signal,fetchPage]);
  useEffect(()=>{
    // Room cursors cover all products. A newer post may be outside this filter.
    if(!busy&&page&&!page.newer&&!error&&room.last>last&&(!context||room.last>observed.current)){
      observed.current=room.last;
      void fetchPage("append",last);
    }
  },[busy,page,error,room.last,last,fetchPage,context]);
  useLayoutEffect(()=>{
    const el=scroller.current;
    const a=action.current;
    if(!el||!a)return;
    action.current=undefined;
    if(a.direction==="older")el.scrollTop=a.top+el.scrollHeight-a.height;
    else if(a.direction==="locate"){
      el.querySelector('[data-seq="'+a.seq+'"]')?.scrollIntoView({block:"center"});
      setLit(a.seq);
    }else if(a.direction==="last"||a.direction==="append"&&a.follow)
      el.scrollTop=el.scrollHeight-el.clientHeight<16 ? 0 : el.scrollHeight;
    setNear(end());
  },[page,end]);
  useEffect(()=>{
    if(!lit)return;
    const t=window.setTimeout(()=>setLit(0),2200);
    return ()=>clearTimeout(t);
  },[lit]);
  useEffect(()=>{
    if((context&&room.unread>(page?.items.filter(p=>p.seq>room.cursor&&p.author!==me).length||0))||!visible||!last||!room.unread||!near||page?.newer||busy)return;
    let timer=0,stopped=false;
    const mark=()=>{
      clearTimeout(timer);
      if(document.hidden||!document.hasFocus()||last<=Math.max(room.cursor,lastRead.current))return;
      timer=window.setTimeout(async()=>{
        if(!end()||document.hidden||!document.hasFocus())return;
        lastRead.current=last;
        try{await request(me,"setting",{room:room.id,read:last})}
        catch{lastRead.current=room.cursor;if(!stopped)timer=window.setTimeout(mark,3500)}
      },380);
    };
    mark();
    window.addEventListener("focus",mark);
    document.addEventListener("visibilitychange",mark);
    return ()=>{stopped=true;clearTimeout(timer);window.removeEventListener("focus",mark);document.removeEventListener("visibilitychange",mark)};
  },[visible,me,room.id,room.unread,room.cursor,near,last,page,busy,end,context]);

  useMessageKey("r",visible&&room.post&&room.kind!=="notice"&&!!last,()=>{
    const stream=scroller.current!;
    const target=stream.querySelector<HTMLElement>("[data-seq]:focus-within,[data-seq]:hover");
    const m=page?.items.find(p=>p.seq===Number(target?.dataset.seq))||page?.items.at(-1);
    if(m)reply(m);
  });
  return <div className="mc-history">
    <div className="mc-scroll mc-stream" role="log" aria-label="聊天记录" ref={scroller} onScroll={()=>setNear(end())}>
      {error&&<button type="button" className="mc-more" onClick={()=>fetchPage("last")}>{error} · 重试</button>}
      {page?.older&&<button type="button" className="mc-more" disabled={busy} onClick={()=>fetchPage("older",first)}>查看更早消息</button>}
      {page&&!page.items.length&&<div className="mc-empty"><span>{room.kind==="notice"?"还没有公告":"还没有消息"}</span>
        {room.kind==="notice"?room.post?"发布后，所有已启用账号都可以看到":"公司公告将显示在这里":room.card?.orderRoom?"可发送消息或查看待处理疑问":room.kind==="project"?"在这里沟通，不会改变业务进度":"发送第一条消息，开始对话"}</div>}
      {page?.items.map((m,i)=>{
        const prev=page.items[i-1];
        const mine=m.author===me;
        const today=day(m.sent);
        const date=!prev||day(prev.sent)!==today;
        const unread=divider===i;
        const grouped=!date&&!unread&&prev.author===m.author&&m.sent-prev.sent<120000;
        const important=m.mentions.some(p=>p.id===me);
        return <div key={m.seq} data-seq={m.seq} data-lit={lit===m.seq||undefined}>
          {date&&<div className="mc-day">{today===day(Date.now())?"今天":today}</div>}
          {unread&&<div className="mc-divider">以下为新消息</div>}
          <div className="mc-post" data-mine={mine} data-grouped={grouped}>
            {grouped?<span className="mc-gap"/>:<Avatar id={m.author} name={m.name} size={34}/>}
            <div className="mc-message">
              {!grouped&&<div className="mc-author">{!mine&&<b>{m.name}</b>}<time title={new Date(m.sent).toLocaleString("zh-CN")}>{time(m.sent)}</time></div>}
              <div className="mc-bubble" data-mention={important} title={grouped?time(m.sent):undefined}>
                {m.reply&&<button type="button" className="mc-quote" onClick={()=>fetchPage("locate",m.reply!.seq)}>{m.reply.name} · {m.reply.text}</button>}
                {m.text&&!cardText(m)&&!(renderCard&&room.card?.orderRoom&&(
                  m.context?.event==="question"&&room.card.questions.some(q=>q.id===m.context?.question)||
                  m.context?.event==="engineering"&&room.card.changes?.some(item=>item.seq===m.seq)
                ))&&<div className="mc-body"><PostBody post={m}/></div>}
                {m.share&&room.card&&<BusinessPost card={room.card} post={m}
                  openDrawing={drawing&&m.context?()=>drawing(m.context!):undefined}/>}
                {renderCard?.(m)}
                {m.files.map(f=><Attachment me={me} file={f} key={f.id}/>)}
              </div>
            </div>
            {room.post&&room.kind!=="notice"&&<div className="mc-post-actions">
              <Icon icon={Reply} label={"回复 "+m.name} click={()=>reply(m)} extra="mc-reply"/>
              {transfer&&mayTransfer?.(m)&&<Icon icon={CircleHelp} label="转为疑问" click={()=>transfer(m)} extra="mc-reply"/>}
            </div>}
          </div>
        </div>;
      })}
      {page?.newer&&<button type="button" className="mc-more" onClick={()=>fetchPage("later",last)} disabled={busy}>继续查看</button>}
    </div>
    {(!near||page?.newer)&&<button type="button" className="mc-bottom" onClick={()=>{
      if(page?.newer)void fetchPage("last");else if(scroller.current)scroller.current.scrollTop=scroller.current.scrollHeight;
    }}><ArrowDown/>{room.unread?room.unread+" 条新消息":"回到最新"}</button>}
  </div>;
}

const accept=".png,.jpg,.jpeg,.pdf,.docx,.xlsx,.dwg,.dxf,.step,.stp,.zip,.txt";
export type ComposerProps = {
  me:string; room:Room; people:Person[]; value:Draft; update:(d:Draft)=>void;
  context?:Product; ask?:(draft:Draft)=>void; send:()=>void; busy:boolean; error:string; offline:boolean;
};
export function Composer({me,room,people,value,update,send,busy,error,offline,context,ask}:ComposerProps){
  const {text,files,reply}=value;
  const notice=room.kind==="notice";
  const [position,setPosition]=useState(0);
  const [dismissed,setDismissed]=useState(false);
  const [index,setIndex]=useState(0);
  const [warn,setWarn]=useState("");
  const [drag,setDrag]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  const field=useRef<HTMLTextAreaElement>(null);
  const attachment=useRef<HTMLInputElement>(null);
  const photos=useRef<HTMLInputElement>(null);
  const members=people.filter(p=>room.members.includes(p.id)&&p.id!==me);
  const typing=dismissed||!members.length?null:text.slice(0,position).match(/@([^@\s]{0,32})$/);
  const slash=dismissed?null:text.slice(0,position).match(/(?:^|\s)\/([^\s/]{0,24})$/);
  const words=slash?phrases.filter(s=>s.includes(slash[1])):[];
  const list=typing?members.filter(p=>personMatches(p,typing[1])):[];
  useLayoutEffect(()=>{
    const el=field.current;
    if(el){el.style.height="0px";el.style.height=el.scrollHeight+"px"}
  },[text,files.length,reply]);
  useEffect(()=>{if(reply||window.innerWidth>720)field.current?.focus()},[reply]);
  useEffect(()=>{if(!busy&&window.innerWidth>720)field.current?.focus()},[busy]);
  function change(patch:Partial<Draft>){
    setWarn("");
    if(patch.text!==undefined)setDismissed(false);
    update({...value,...patch,nonce:crypto.randomUUID()});
  }
  const choices=list.length||words.length;
  useDismiss(!!choices,root,()=>setDismissed(true));
  function prompt(word:string){
    const el=field.current!;
    const start=word==="/"?el.selectionStart:position-(slash?.[1].length||0)-1;
    const insert=word==="/"&&start&&!/\s/.test(text[start-1])?" /":word;
    const next=text.slice(0,start)+insert+text.slice(el.selectionEnd);
    if(next.length>4000)return;
    change({text:next});
    setPosition(start+insert.length);setIndex(0);
    requestAnimationFrame(()=>{el.focus();el.setSelectionRange(start+insert.length,start+insert.length)});
  }
  const capture=useScreenshot(files,busy,(next,asQuestion)=>{
    const d={...value,files:next,nonce:crypto.randomUUID()};
    update(d);
    if(ask&&asQuestion)ask(d);
    else field.current?.focus();
  },setWarn,!!ask);
  useMessageKey("q",!!ask&&!busy,()=>ask?.(value));
  function insert(person?:Person){
    const el=field.current!;
    const start=person?position-typing![0].length:el.selectionStart;
    const word=person?"@"+person.name+" ":"@";
    const s=text.slice(0,start)+word+text.slice(el.selectionEnd);
    if(s.length>4000)return;
    change({text:s,mentions:person?[...value.mentions.filter(p=>p.id!==person.id),person]:value.mentions});
    setPosition(start+word.length);setIndex(0);
    requestAnimationFrame(()=>{el.focus();el.setSelectionRange(start+word.length,start+word.length)});
  }
  function add(input:FileList){
    if(busy||!input.length)return;
    const next=[...files,...Array.from(input)];
    if(next.length>4)return setWarn("一次最多添加 4 个文件");
    if(next.some(f=>!f.size)||next.reduce((s,f)=>s+f.size,0)>10485760)return setWarn("文件不能为空，合计不能超过 10 MB");
    const wrong=next.find(f=>!accept.split(",").some(ext=>f.name.toLowerCase().endsWith(ext)));
    if(wrong)return setWarn("暂不支持此格式 · "+wrong.name);
    change({files:next});
    field.current?.focus();
  }
  const ready=!busy&&!offline&&(!!text.trim()||files.length>0||!!value.share);
  if(!room.post)return <div className="mc-readonly">仅管理员和销售主管可发布公司公告</div>;
  return <div ref={root} className="mc-compose" onDragOver={e=>{e.preventDefault();setDrag(true)}}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDrag(false)}}
    onDrop={e=>{e.preventDefault();setDrag(false);add(e.dataTransfer.files)}}>
    {list.length>0&&<div className="mc-suggest mc-scroll" onMouseDown={e=>e.preventDefault()}>
      {list.map((p,i)=><Contact p={p} key={p.id} click={()=>insert(p)}>{index===i&&<Check/>}</Contact>)}</div>}
    {!!words.length&&<div className="mc-suggest mc-scroll mc-phrases" onMouseDown={e=>e.preventDefault()}>
      {words.map((w,i)=><button type="button" key={w} aria-pressed={i===index} onClick={()=>prompt(w)}>{w}</button>)}
    </div>}
    {capture.editor}
    {value.share&&room.card&&<SharePreview card={room.card} context={reply?.context||context} share={value.share}
      clear={()=>change({share:undefined})} busy={busy}/>}
    {reply&&<div className="mc-reference"><CornerUpLeft/><span>{reply.name} · {preview(reply)}</span>
      <Icon label="取消回复" icon={X} disabled={busy} click={()=>change({reply:undefined})}/></div>}
    <PendingFiles files={files} busy={busy} edit={capture.open} remove={i=>change({files:files.filter((_,n)=>n!==i)})}/>
    <textarea aria-label={notice?"公告内容":"消息内容"} ref={field} value={text} rows={1} maxLength={4000} readOnly={busy}
      placeholder={notice?"撰写全员公告…":"输入消息…"} onPaste={e=>{
        if(e.clipboardData.files.length){e.preventDefault();add(e.clipboardData.files)}
      }} onChange={e=>{change({text:e.target.value});setIndex(0);setPosition(e.target.selectionStart)}}
      onSelect={e=>setPosition(e.currentTarget.selectionStart)}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing||e.keyCode===229)return;
        if(choices){
          if(e.key==="Escape"){e.preventDefault();setDismissed(true);return}
          if(["ArrowUp","ArrowDown"].includes(e.key)){
            e.preventDefault();setIndex((index+(e.key==="ArrowDown"?1:-1)+choices)%choices);return;
          }
          if(e.key==="Enter"||e.key==="Tab"){e.preventDefault();if(words.length)prompt(words[index]||words[0]);else insert(list[index]||list[0]);return}
        }
        if(e.key==="Enter"&&!e.shiftKey&&!notice&&!matchMedia("(pointer:coarse)").matches){
          e.preventDefault();if(ready)send();
        }
      }}/>
    {(warn||error)&&<div className="mc-error" role="alert">{warn||error}</div>}
    <div className="mc-actions">
      <input type="file" multiple hidden aria-label="选择附件" accept={accept} ref={attachment}
        onChange={e=>{if(e.target.files)add(e.target.files);e.target.value=""}}/>
      <input type="file" multiple hidden aria-label="选择图片" accept="image/png,image/jpeg" ref={photos}
        onChange={e=>{if(e.target.files)add(e.target.files);e.target.value=""}}/>
      {capture.trigger}
      <Icon disabled={busy} icon={Paperclip} label="添加文件" click={()=>attachment.current?.click()}/>
      <Icon disabled={busy} icon={ImagePlus} label="发送图片" click={()=>photos.current?.click()}/>
      {!!members.length&&<Icon disabled={busy} icon={AtSign} label="提及成员" click={()=>insert()}/>}
      <MessageActions card={room.card} context={reply?.context||context} notice={notice} busy={busy} canAsk={!!ask}
        share={share=>{change({share});field.current?.focus()}} phrase={()=>prompt("/")}/>
      <small>{text.length>3600?text.length+"/4000":notice?"全员可见":"Shift + Enter 换行"}</small>
      <button type="button" className="mc-primary" disabled={!ready} onClick={send}><SendHorizontal/>{busy?"发送中":notice?"发布公告":"发送"}</button>
    </div>
    {drag&&<span className="mc-drop">松开以添加文件</span>}
  </div>;
}

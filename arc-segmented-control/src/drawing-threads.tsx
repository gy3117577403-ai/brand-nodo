import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { Check, Circle, Ellipsis, Eye, EyeOff, Hand, Maximize2, MessageCircle, Minimize2, Minus, MoveHorizontal, Plus, RefreshCw,
  RotateCw, Scan, ScanSearch, Undo2, X } from "lucide-react";
import { turn } from "./drawing-notes";
import { newRecordId } from "./record-id";
import { workspaceUrl } from "./trial-route";
import type { PageViews } from "./drawing-view";

type Box = [number, number, number, number];
type Comment = { name:string; author:string; role:string; at:string; text:string };
type Thread = Comment & { id:string; page:number; box:Box; color:string; replies:Comment[]; resolved:boolean; version:number };
type Index = { document:string; actor:string; writable:boolean; items:Thread[] };
type Board = {
  readOnly?: boolean;
  scope:"quote"|"order"; file:string; page:number; angle:number; sheet:HTMLElement;
  viewport:HTMLElement; go:(page:number)=>void; disabled?:boolean;
  navigation?:{ views:PageViews; percent:number; focus:()=>void; expanded:boolean; slot?: HTMLElement | null };
};
type Mode = "pan"|"circle"|"zoom";
type Form = "create"|"edit"|"reply"|"remove"|"";
type Rect = {left:number; top:number; width:number; height:number};
const colors = ["#e34541", "#d78515", "#256ece", "#168775", "#875aba"];
const clamp = (x:number, min=0, max=1) => Math.max(min, Math.min(max,x));
const tone = (color:string) => ({"--tone":color} as CSSProperties);
function bounds(a:number,b:number,c:number,d:number):Box {
  return [Math.min(a,c),Math.min(b,d),Math.max(a,c),Math.max(b,d)];
}
function rotate([a,b,c,d]:Box, degrees:number):Box {
  return bounds(...turn(a,b,degrees/90), ...turn(c,d,degrees/90));
}
function local(el:HTMLElement, parent:DOMRect):Rect {
  const r=el.getBoundingClientRect();
  return {left:r.left-parent.left,top:r.top-parent.top,width:r.width,height:r.height};
}
function placePins(items:Thread[], rect:Rect, area:Rect, angle:number) {
  const placed=new Map<string,{left:number;top:number}>();
  for(const t of items) {
    const [x,y,r,b]=rotate(t.box,angle);
    const a=(r-x)*rect.width/2, h=(b-y)*rect.height/2;
    for(const [dx,dy] of [[1,-1],[-1,-1],[1,1],[-1,1],[0,-1],[0,1],[1,0],[-1,0]]){
      const left=(x+r)*rect.width/2+dx*(a*(dy?.72:1)+8);
      const top=(y+b)*rect.height/2+dy*(h*(dx?.72:1)+8);
      const sx=left+rect.left,sy=top+rect.top;
      if(sx<9||sy<9||sx>area.width-9||sy>area.height-9)continue;
      if([...placed.values()].some(p=>Math.hypot(left-p.left,top-p.top)<27))continue;
      placed.set(t.id,{left,top});break;
    }
    if(!placed.has(t.id))placed.set(t.id,{left:r*rect.width,top:y*rect.height});
  }
  return placed;
}
// Compare the clamped positions, since a nominally free side can overlap the circle at an edge.
function cardPosition(box:Box, page:Rect, area:Rect, pin:{left:number;top:number}|undefined, w:number, h:number) {
  const l=page.left+box[0]*page.width, r=page.left+box[2]*page.width;
  const t=page.top+box[1]*page.height, b=page.top+box[3]*page.height;
  const x=pin ? page.left+pin.left : r, y=pin ? page.top+pin.top : t;
  const candidates=[[Math.max(x,r)+14,y-30],[Math.min(x,l)-w-14,y-30],
    [x-w/2,Math.max(y,b)+14],[x-w/2,Math.min(y,t)-h-14]];
  return candidates.map(([a,c])=>{
    const left=clamp(a,8,area.width-w-8), top=clamp(c,8,area.height-h-8);
    const ox=clamp(x-left,0,w), oy=clamp(y-top,0,h);
    const overlap=Math.max(0,Math.min(r+6,left+w)-Math.max(l-6,left))*
      Math.max(0,Math.min(b+6,top+h)-Math.max(t-6,top));
    const distance=Math.hypot(x-left-ox,y-top-oy);
    return {left,top,ox,oy,score:overlap + (distance<10 ? w*h : 0) + distance*.05};
  }).sort((a,b)=>a.score-b.score)[0];
}
function Byline({entry}:{entry:Comment}) {
  const tech=entry.role==="engineering";
  return <div className="n-who">
    <span className={"n-avatar"+(tech?" tech":"")}>{entry.name.slice(0,1)}</span>
    <strong>{entry.name}</strong><small>{tech?"技术":entry.role==="admin"?"管理员":"销售"}</small>
    <time title={new Date(entry.at).toLocaleString()}>{new Date(entry.at).toLocaleString("zh-CN",
      {month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false})}</time>
  </div>;
}
function Loading({saving}:{saving:boolean}) {
  const [time,setTime]=useState(0);
  useEffect(()=>{
    const start=performance.now(), timer=setInterval(()=>setTime(performance.now()-start),200);
    return ()=>clearInterval(timer);
  },[]);
  return <span role="status">{saving?"保存":"读取"}中 · {(time/1000).toFixed(1)} 秒</span>;
}
function Overview({sheet,rect,area,move}:{sheet:HTMLElement;rect:Rect;area:Rect;move:(x:number,y:number)=>void}) {
  const thumb=useRef<HTMLCanvasElement>(null);
  const [small,setSmall]=useState(false);
  const ratio=Math.min(1,clamp(Math.min(area.width*.16,area.height*.23),82,148)/Math.max(rect.width,rect.height));
  const w=Math.round(rect.width*ratio),h=Math.round(rect.height*ratio);
  useEffect(()=>{
    if (small) return;
    const draw=()=>{
      const canvas=sheet.querySelector("canvas");
      if (!canvas?.width || !canvas.height || !thumb.current) return;
      const ctx=thumb.current.getContext("2d");
      if (!ctx) return;
      ctx.imageSmoothingQuality="high";
      ctx.drawImage(canvas,0,0,thumb.current.width,thumb.current.height);
    };
    draw();
    const observer=new MutationObserver(draw);
    observer.observe(sheet,{childList:true,subtree:true,attributes:true,attributeFilter:["hidden"]});
    return ()=>observer.disconnect();
  },[sheet,w,h,small]);
  function jump(e:PointerEvent<HTMLButtonElement>){
    const r=thumb.current!.getBoundingClientRect();
    move(clamp((e.clientX-r.left)/r.width),clamp((e.clientY-r.top)/r.height));
  }
  const left=clamp(-rect.left/rect.width), top=clamp(-rect.top/rect.height);
  const right=clamp((area.width-rect.left)/rect.width), bottom=clamp((area.height-rect.top)/rect.height);
  return <div className="n-overview" data-small={small}>
    <button type="button" className="n-map-toggle" aria-label={small?"展开缩略图":"收起缩略图"}
      title={small?"展开缩略图":"收起缩略图"} onClick={()=>setSmall(!small)}>{small?<Scan size={16}/>:<Minus size={14}/>}</button>
    <button hidden={small} className="n-map" type="button" aria-label="图纸导航缩略图" title="拖动查看其他区域"
    style={{width:w+8,height:h+8}}
    onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);jump(e);}}
    onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))jump(e);}}
    onClick={e=>{if(!e.detail)move(.5,.5);}}>
    <canvas width={w*2} height={h*2} ref={thumb}/>
    <span style={{left:left*100+"%",top:top*100+"%",width:(right-left)*100+"%",height:(bottom-top)*100+"%"}}/>
  </button></div>;
}

export function DrawingThreads(props:Board) {
  return <Layer key={props.scope+":"+props.file} {...props}/>;
}
function Layer({file,scope,page,angle,sheet,viewport,go,disabled,navigation:nav,readOnly}:Board) {
  const slot=nav?.slot, toolbarId=useId(), reduced=useReducedMotion();
  const synced=useRef<Index | null>(null);
  const [replyAlert,setReplyAlert]=useState(0);
  const [writeError,setWriteError]=useState("");
  const root=useRef<HTMLDivElement>(null), popup=useRef<HTMLDivElement>(null);
  const draft=useRef<HTMLTextAreaElement>(null), hover=useRef(0), leave=useRef(0);
  const ticket=useRef(0), writing=useRef(false), pending=useRef({body:"",nonce:""});
  const [index,setIndex]=useState<Index>(), [error,setError]=useState(""), [busy,setBusy]=useState(false);
  const [mode,setMode]=useState<Mode>("pan"), [space,setSpace]=useState(false), [hidden,setHidden]=useState(false);
  const [list,setList]=useState(false), [active,setActive]=useState(""), [locked,setLocked]=useState(false);
  const [form,setForm]=useState<Form>(""), [message,setMessage]=useState(""), [color,setColor]=useState(colors[0]);
  const [selection,setSelection]=useState<Box>(), [closing,setClosing]=useState(false);
  const [toast,setToast]=useState(""), [undo,setUndo]=useState(""),[extra,setExtra]=useState(false);
  const [geometry,setGeometry]=useState<{area:Rect;rect:Rect}>();
  const drag=useRef<{x:number;y:number;id:number} | null>(null);
  const targetPage=useRef(0);
  const items=index?.items??[], current=items.find(t=>t.id===active);
  const tool=space || disabled ? "pan" : mode;
  const url=workspaceUrl("/api/workspace/order-work?scope="+scope+"&drawingNotes="+encodeURIComponent(file));
  async function load(change?:Record<string,unknown>, quiet=false) {
    if (writing.current || (change && readOnly)) return;
    const id=++ticket.current;
    const controller=new AbortController(), timeout=window.setTimeout(()=>controller.abort(),15000);
    const init:RequestInit={cache:"no-store",signal:controller.signal};
    if(change){
      writing.current=true;setBusy(true);setWriteError("");setToast("");
      const data={...change,document:index?.document};
      const body=JSON.stringify(data);
      if(pending.current.body!==body)pending.current={body,nonce:newRecordId()};
      Object.assign(init,{method:"POST",headers:{"Content-Type":"application/json","X-NODO-Request":"sales-workspace"},
        body:JSON.stringify({...data,nonce:pending.current.nonce})});
    }
    try{
      const response=await fetch(url,init);
      const value=await response.json();
      if(ticket.current!==id)return;
      if(!response.ok||!Array.isArray(value.items)) throw new Error(value.error||value.message||"批注未同步，请刷新。");
      const previous=synced.current;
      const next:Index=readOnly ? {...value,writable:false} : value;
      if(!change && previous && previous.document===next.document) {
        const counts=new Map(previous.items.map(t=>[t.id,t.replies.length]));
        if(next.items.some(t=>t.replies.slice(counts.get(t.id)??0).some(r=>r.author!==next.actor)))
          setReplyAlert(n=>n+1);
      }
      synced.current=next;
      setIndex(next);setError("");
      if(change){
        pending.current={body:"",nonce:""};
        const latest:Thread|undefined=value.items.at(-1);
        if(change.op==="create")setUndo(latest?.id??"");
        if(change.op==="create")close();
        else if(change.op==="remove")close(true);
        else {setForm("");setMessage("");setLocked(true);}
        setToast(change.op==="remove"?"已撤销批注":change.op==="reply"?"回复已保存":"批注已保存");
      }
    }catch(e){
      if(ticket.current!==id||quiet)return;
      const fail=change && form ? setWriteError : setError;
      fail(e instanceof Error && e.name!=="AbortError" && !(e instanceof SyntaxError) &&
        !(e instanceof TypeError)?e.message:(change?"保存未确认，请重试":"批注未加载，请重试"));
    }finally{clearTimeout(timeout);if(change){writing.current=false;setBusy(false);}}
  }
  useEffect(()=>{
    void load();
    let last=Date.now();
    const refresh=()=>{
      if(document.hidden || writing.current || popup.current || !root.current?.getClientRects().length ||
        Date.now()-last<1200) return;
      last=Date.now();void load(undefined,!!synced.current);
    };
    // Pull only on return to this drawing or when opening its records, never on zoom or resize.
    document.addEventListener("visibilitychange",refresh);
    window.addEventListener("focus",refresh);
    return ()=>{++ticket.current;document.removeEventListener("visibilitychange",refresh);window.removeEventListener("focus",refresh);clearTimeout(hover.current);clearTimeout(leave.current);};
  },[url]);
  useEffect(()=>{ if(toast){const timer=setTimeout(()=>setToast(""),1500);return ()=>clearTimeout(timer);} },[toast]);
  // Track the actual page, including PDF.js reflow and the scroll padding used for panning.
  useLayoutEffect(()=>{
    const parent=root.current!;
    let frame=0;
    const measure=()=>{
      frame=0;
      const area=local(viewport,parent.getBoundingClientRect()), rect=local(sheet,viewport.getBoundingClientRect());
      if(!area.width||!rect.width)return;
      setGeometry(old=>old && (Object.keys(area) as Array<keyof Rect>).every(k=>area[k]===old.area[k]&&rect[k]===old.rect[k])
        ?old:{area,rect});
    };
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(measure);};
    const size=new ResizeObserver(schedule), changed=new MutationObserver(schedule);
    size.observe(sheet);size.observe(viewport);size.observe(parent);
    changed.observe(sheet,{attributes:true,attributeFilter:["style","class"]});
    changed.observe(viewport,{attributes:true,attributeFilter:["data-pan-room","class"]});
    viewport.addEventListener("scroll",schedule,{passive:true});
    measure();
    return ()=>{size.disconnect();changed.disconnect();viewport.removeEventListener("scroll",schedule);cancelAnimationFrame(frame);};
  },[viewport,sheet,page,angle,nav?.expanded,nav?.percent]);
  const rect=geometry?.rect, area=geometry?.area;
  const visible=hidden?[]:items.filter(t=>t.page===page);
  const pins=area&&rect?placePins(visible,rect,area,angle):null;
  const pin=pins?.get(active);
  const box=selection || (current?.page===page?rotate(current.box,angle):undefined);
  const showing=!!box && !!area && !!rect;
  useLayoutEffect(()=>{
    if(!showing)return;
    const card=popup.current;
    if(!card)return;
    const place=()=>{
      const pos=cardPosition(box,rect,area,pin,card.offsetWidth,card.offsetHeight);
      card.style.left=pos.left+"px";
      card.style.top=pos.top+"px";
      card.style.setProperty("--ox",pos.ox+"px");
      card.style.setProperty("--oy",pos.oy+"px");
    };
    const observer=new ResizeObserver(place);observer.observe(card);place();
    return ()=>observer.disconnect();
  },[box,rect,area,showing,form,pin?.left,pin?.top]);
  useLayoutEffect(()=>{
    if(!showing || !popup.current)return;
    if(form || current?.replies.length)popup.current.scrollTop=popup.current.scrollHeight;
    if(form)draft.current?.focus({preventScroll:true});
  },[form,showing,current?.replies.length,writeError]);
  function stopTimers(){clearTimeout(hover.current);clearTimeout(leave.current);}
  function close(immediate=false){
    stopTimers();
    const clear=()=>{setWriteError("");setActive("");setSelection(undefined);setList(false);setLocked(false);setClosing(false);setMessage("");setForm("");};
    if(immediate || (!showing&&!list) || matchMedia("(prefers-reduced-motion: reduce)").matches){clear();return;}
    setClosing(true);leave.current=window.setTimeout(clear,165);
  }
  function hold(){stopTimers();setClosing(false);}
  function leaveCard(){
    clearTimeout(hover.current);
    if(!locked&&!form)leave.current=window.setTimeout(()=>close(),420);
  }
  function activate(t:Thread,lock=true){
    if(form||writing.current)return;
    hold();setLocked(lock);setActive(t.id);setHidden(false);setList(false);setMode("pan");
    if(t.page!==page){targetPage.current=t.page;go(t.page);}
  }
  function selectMode(next:Mode){
    if(busy||form)return;
    setSpace(false);close(true);setMode(next);setExtra(false);
    if(next==="circle")setHidden(false);
  }
  function save(op:Form|"resolve",item=current){
    if(!op||busy||closing||writing.current||readOnly)return;
    if(op==="create" && selection)void load({op,text:message.trim(),color,box:rotate(selection,-angle),page});
    else if(item) void load({op,id:item.id,version:item.version,
      ...(op==="edit"||op==="reply"?{text:message.trim(),color}:{})});
  }
  useEffect(()=>{
    drag.current=null;
    if(targetPage.current===page)targetPage.current=0;
    else close(true);
    setMode("pan");
  },[page,angle,disabled]);
  useEffect(()=>{
    const p=root.current!.parentElement!;
    const down=(event:Event)=>{
      if(!form && !busy && !root.current?.contains(event.target as Node) && !slot?.contains(event.target as Node) && !closing && (list||active)) close();
    };
    const keyboard=(e:KeyboardEvent)=>{
      const el=e.target as HTMLElement;
      if(e.defaultPrevented||e.isComposing||disabled||!(el instanceof HTMLElement)||!(p.contains(el)||p.matches(":hover")||slot?.contains(el)||slot?.matches(":hover")))return;
      if(!p.contains(el)&&el.closest("textarea,input,select,[contenteditable=true],[role=dialog]"))return;
      if(e.key==="Escape" && (form||active||list||extra||mode!=="pan")){
        if(drag.current){drag.current=null;setSelection(undefined);}
        e.stopImmediatePropagation();e.preventDefault();
        if(!busy){close();setMode("pan");setSpace(false);setExtra(false);}return;
      }
      if(e.ctrlKey||e.altKey||e.metaKey||form||el.closest("textarea,input,select,[contenteditable=true]"))return;
      const key=e.key.toLowerCase();
      if(key===" "&&mode!=="pan"&&!drag.current&&!el.closest("[role=separator]")&&
        (!el.closest("button")||root.current?.querySelector(".n-stage:hover")))setSpace(true);
      else if(e.repeat && ["o","h","z","r","f","0"].includes(key))return;
      else if(!nav||extra)return;
      else if(key==="o"&&index?.writable)selectMode("circle");
      else if(key==="h")selectMode("pan");
      else if(key==="z")selectMode("zoom");
      else if(key==="+"||key==="="||key==="-")nav.views.step(key==="-"?1/nav.views.increment:nav.views.increment);
      else if(key==="0")nav.views.fitMode("page-fit");
      else if(key==="r")nav.views.rotate(90);
      else if(key==="f")nav.focus();
      else return;
      e.preventDefault();e.stopImmediatePropagation();
    };
    const up=(e:KeyboardEvent|FocusEvent)=>{if(!("key" in e)||e.key===" ")setSpace(false);};
    window.addEventListener("keydown",keyboard,true);window.addEventListener("keyup",up);
    window.addEventListener("blur",up);document.addEventListener("pointerdown",down,true);
    return ()=>{window.removeEventListener("keydown",keyboard,true);window.removeEventListener("keyup",up);
      window.removeEventListener("blur",up);document.removeEventListener("pointerdown",down,true);};
  });
  function point(e:PointerEvent) {
    const r=sheet.getBoundingClientRect();
    return {x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)};
  }
  function finish(e:PointerEvent){
    const start=drag.current;
    if(!start||e.pointerId!==start.id||!rect)return;
    drag.current=null;
    const {x,y}=point(e);
    const [l,t,r,b]=bounds(start.x,start.y,x,y);
    setMode("pan");
    if((r-l)*rect.width<6||(b-t)*rect.height<6){
      if(tool==="zoom"){setSelection(undefined);nav?.views.step(2);return;}
      setSelection(undefined);setToast("请按住鼠标拖出范围");return;
    }
    if(tool==="zoom"){
      setSelection(undefined);nav?.views.zoomArea([(l+r)/2,(t+b)/2],r-l,b-t);
    }else{
      setSelection([l,t,r,b]);setForm("create");setLocked(true);setMessage("");
    }
  }
  const undoable=items.find(t=>t.id===undo&&!t.replies.length&&!t.resolved&&t.author===index?.actor);
  const mine=current?.author===index?.actor;
  const overlay=extra||disabled;
  const button=(title:string,icon:React.ReactNode,onClick:()=>void,pressed?:boolean,off=false,cls="")=>
    <button type="button" title={title} aria-label={title.split(" (")[0]} aria-pressed={pressed} disabled={off||busy||!!form}
      onClick={onClick} className={cls}>
      {pressed && cls==="dw-mode" && <motion.i aria-hidden="true" className="dw-slide" layoutId="drawing-mode"
        transition={{type:"tween",duration:reduced ? 0 : .215,ease:[.22,.79,.28,1]}}/>}
      {icon}
    </button>;
  const cancel=<button type="button" className="x" disabled={busy} onClick={()=>close()} aria-label="收起批注"><X size={14}/></button>;
  const field=form&&form!=="remove"&&<>
    <textarea className="n-compose" aria-label={form==="reply"?"回复内容":"批注内容"} ref={draft} value={message} maxLength={1500} disabled={busy}
      placeholder={form==="reply"?"写下回复…":"写下需要核对的内容…"} onChange={e=>setMessage(e.target.value)}
      onKeyDown={e=>{e.stopPropagation();
        if((e.ctrlKey||e.metaKey)&&e.key==="Enter"&&!e.nativeEvent.isComposing&&message.trim()){
          e.preventDefault();if(!e.repeat)save(form);
        }}}/>
    {writeError&&<div role="alert" className="n-retry">{writeError}</div>}
    <div className="n-replybottom">
      {!busy&&form!=="reply"&&<div className="n-pal">{colors.map((c,i)=><button type="button" key={c} aria-label={["红色","橙色","蓝色","青色","紫色"][i]}
        style={tone(c)} aria-pressed={c===color} onClick={()=>setColor(c)}/>)}</div>}
      <button type="button" disabled={busy} onClick={()=>{setWriteError("");if(form==="create")close();else setForm("");}}>取消</button>
      <button type="button" className="save" disabled={!message.trim()||busy||closing} aria-busy={busy}
        title="Ctrl + Enter" onClick={()=>save(form)}>{busy?<Loading saving/>:writeError?"重试":form==="reply"?"发送":"保存"}</button>
    </div>
  </>;
  const bar=<LayoutGroup id={toolbarId}><div className="n-tools glass" role="toolbar" aria-label="随单批注和阅图">
      {nav&&<>
        {button("拖动图纸 (H)",<><Hand/><span className="word">拖动</span></>,()=>selectMode("pan"),tool==="pan"&&!extra,false,"dw-mode")}
        {button("框选放大 (Z)",<><ScanSearch/><span className="word">框选放大</span></>,()=>selectMode(mode==="zoom"?"pan":"zoom"),tool==="zoom",false,"dw-mode")}
      </>}
      {index?.writable&&button("批注 (O)",<><Circle/><span>批注</span></>,()=>selectMode(mode==="circle"?"pan":"circle"),tool==="circle",false,"dw-mode")}
      {nav&&<>
        <i className="sep"/>
        {button("缩小 (-)",<Minus/>,()=>nav.views.step(1/nav.views.increment),undefined,nav.percent<=100,"dw-step")}
        {button("还原整图 (0)",nav.percent+"%",()=>nav.views.fitMode("page-fit"),undefined,false,"pct")}
        {button("放大 (+)",<Plus/>,()=>nav.views.step(nav.views.increment),undefined,nav.percent>=1200,"dw-step")}
        {button("整图适配 (0)",<><Scan/><span className="word">整图</span></>,()=>nav.views.fitMode("page-fit"),undefined,false,"dw-fit")}
        {button("适应宽度",<><MoveHorizontal/><span className="word">适宽</span></>,()=>nav.views.fitMode("page-width"),undefined,false,"dw-width")}
        {button("顺时针旋转 (R)",<RotateCw/>,()=>nav.views.rotate(90),undefined,false,"dw-turn")}
        <i className="sep"/>
      </>}
      {index&&button(hidden?"显示批注":"隐藏批注",hidden?<EyeOff/>:<Eye/>,()=>{close(true);setHidden(!hidden);setMode("pan");})}
      {index?.writable&&button("撤销本次批注",<Undo2/>,()=>save("remove",undoable),undefined,!undoable,"dw-undo")}
      {nav&&!readOnly&&button("更多工具与本机画笔",<Ellipsis/>,()=>{selectMode("pan");setExtra(!extra);},extra)}
      {index?button("批注记录",<><MessageCircle/><span>批注记录</span>{items.length>0&&<b key={replyAlert} className={replyAlert?"dw-received":undefined}>{items.length}</b>}</>,()=>{
        if(list){close();return;}selectMode("pan");setList(true);void load();
      },list):error?button("重新读取批注",<RefreshCw/>,()=>void load()):<Loading saving={false}/>}
      {nav&&button(nav.expanded?"退出专注 (F)":"专注阅图 (F)",nav.expanded?<Minimize2/>:<><Maximize2/><span>专注</span></>,nav.focus)}
    </div></LayoutGroup>;
  return <div ref={root} className="dw-threads" data-scope={scope} data-nav={!!nav}
    data-inline={!!slot} data-extra={extra} hidden={disabled}>
    {slot ? (!disabled && createPortal(<div className="dw-threads dw-inline">{bar}</div>,slot)) : bar}
    {area&&rect&&!overlay&&<div className="n-stage" style={area} data-mode={tool}
      onWheel={e=>{
        if(tool!=="pan"&&!drag.current)viewport.dispatchEvent(new WheelEvent("wheel",{
          deltaY:e.deltaY,deltaMode:e.deltaMode,clientX:e.clientX,clientY:e.clientY,cancelable:true
        }));
      }}
      onPointerDown={e=>{
        if(tool==="pan"||e.button!==0||drag.current)return;
        e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);drag.current={...point(e),id:e.pointerId};
      }}
      onPointerMove={e=>{
        const d=drag.current;if(!d||d.id!==e.pointerId)return;
        const {x,y}=point(e);setSelection(bounds(d.x,d.y,x,y));
      }}
      onPointerUp={finish} onLostPointerCapture={()=>{if(drag.current){drag.current=null;setSelection(undefined);}}}>
      <div className="n-page" style={rect}>
        {box&&current&&!locked&&!form&&!closing&&<div className="dw-bridge"
          style={{left:box[0]*100+"%",top:pin?.top,width:(box[2]-box[0])*100+"%"}}
          onPointerEnter={hold} onPointerLeave={leaveCard}/>}
        {visible.map(t=>{
          const [x,y,r,b]=rotate(t.box,angle);
          return <div key={t.id} style={tone(t.resolved?"#81918c":t.color)}>
            <svg aria-hidden="true"><ellipse cx={(x+r)*50+"%"} cy={(y+b)*50+"%"} rx={(r-x)*50+"%"} ry={(b-y)*50+"%"}
              stroke="var(--tone)" className={active===t.id?"hot":t.resolved?"done":""}/></svg>
            <button type="button" className={"n-pin"+(active===t.id?" lit":"")+(t.resolved?" done":"")+(undo===t.id?" fresh":"")}
              aria-label={t.name+"的批注 · "+t.text} aria-expanded={active===t.id}
              tabIndex={form?-1:0} style={pins?.get(t.id)}
              onPointerEnter={e=>{if(e.pointerType!=="mouse"||form||locked||list)return;hold();hover.current=window.setTimeout(()=>activate(t,false),160);}}
              onPointerLeave={leaveCard} onClick={()=>active===t.id&&locked?close():activate(t)}><span/></button>
          </div>;
        })}
        {selection&&<div className={tool==="zoom"?"n-marquee":"dw-pending"} style={{...tone(color),
          left:selection[0]*100+"%",top:selection[1]*100+"%",width:(selection[2]-selection[0])*100+"%",height:(selection[3]-selection[1])*100+"%"}}/>}
      </div>
      {nav&&nav.percent>=108&&area.height>230&&tool==="pan"&&!showing&&!list&&<Overview sheet={sheet} area={area} rect={rect} move={nav.views.panTo}/>}
      {showing&&tool==="pan"&&<div className={"n-pop glass "+(closing?"closing":"open")} ref={popup}
        role="dialog" aria-label="随单图纸批注" onPointerEnter={()=>{if(!form&&!locked)hold();}} onPointerLeave={leaveCard}
        onPointerDown={()=>setLocked(true)} onFocus={()=>setLocked(true)}>
        {current?<><div className="dw-author"><Byline entry={current}/>{cancel}</div>{form!=="edit"&&<p className="n-note">{current.text}</p>}
          {current.replies.map((reply,i)=><div key={i} className="n-replies"><Byline entry={reply}/><p className="n-note">{reply.text}</p></div>)}
          {!form&&<div className="n-actions">
            {index?.writable&&mine?<button type="button" className={"state"+(current.resolved?" done":"")} onClick={()=>save("resolve")}
              title={current.resolved?"重新打开":"标记已解决"}>{current.resolved?<><Check size={13}/>已解决</>:"标记解决"}</button>:
              <small>{current.resolved?"已解决":readOnly?"只读":index?.writable?"":"已归档"}</small>}
            {mine&&index?.writable&&!current.replies.length&&!current.resolved&&<>
              <button type="button" onClick={()=>{setForm("edit");setColor(current.color);setMessage(current.text);}}>编辑</button>
              <button type="button" onClick={()=>setForm("remove")}>删除</button>
            </>}
            {index?.writable&&!current.resolved&&<button type="button" className="reply" onClick={()=>{setForm("reply");setMessage("");}}>回复</button>}
          </div>}
          {form==="remove"&&writeError&&<div role="alert" className="n-retry">{writeError}</div>}
          {form==="remove"&&<div className="n-replybottom"><button type="button" disabled={busy} onClick={()=>{setWriteError("");setForm("");}}>取消</button>
            <button type="button" disabled={busy} onClick={()=>save("remove")}>确认删除</button></div>}
        </>:<div className="n-between"><strong>图纸批注</strong>{cancel}</div>}
        {field}
      </div>}
      {list&&<div className={"n-list glass"+(closing?" closing":"")} role="dialog" aria-label="图纸批注列表">
        <div className="n-between"><strong>批注 · {items.length}</strong>{cancel}</div>
        {!items.length&&<div className="quiet">{index?.writable?"选择「批注」后，在图纸上拖动画圈。":"暂无批注"}</div>}
        {items.map(t=><button key={t.id} type="button" className="n-item" style={tone(t.color)}
          onClick={()=>{if(nav&&t.page===page){const [l,u,r,b]=rotate(t.box,angle);nav.views.locate([(l+r)/2,(u+b)/2],r-l,b-u);}activate(t);}}>
          <i/><span><small>{t.name} · 第 {t.page} 页 · {t.resolved?"已解决":t.replies.length+" 条回复"}</small>{t.text}</span>
        </button>)}
      </div>}
    </div>}
    {error?<div className="dw-error glass" role="alert">{error}<button type="button" onClick={()=>void load()}>刷新</button></div>:
      toast&&<div role="status" className="n-live active glass">{toast.includes("已")&&<Check size={14}/>}{toast}</div>}
  </div>;
}

export function mountDrawingThreads(host:HTMLElement){
  const root=createRoot(host);
  return {render:(props:Board)=>root.render(<DrawingThreads {...props}/>),dispose:()=>root.unmount()};
}

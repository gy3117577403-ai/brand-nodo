import {useEffect, useRef, useState, type RefObject} from "react";
import {ArrowUpRight, BookOpen, ChevronRight, FileText, Keyboard, Package, Paperclip,
  Scan, Scissors, ShoppingBag, X} from "lucide-react";
import {MessageCapture} from "./message-capture";
import {workspaceUrl} from "./trial-route";
import {Icon} from "./message-panels";
import {matchesLine, shortSize, type Card, type Post, type Product, type Share} from "./message-service";

const labels={order:"订单",quote:"报价",product:"产品",drawing:"原图"};
const symbols={order:ShoppingBag,quote:FileText,product:Package,drawing:Scan};
export const phrases=[
  "请核对图纸要求与当前配置。","请确认门锁型号。","请补充最新版本的图纸。",
  "请确认开孔基准、孔径和孔距。","已核对，请复核。"
];

export function useMessageKey(key:string,enabled:boolean,run:()=>void){
  useEffect(()=>{
    if(!enabled)return;
    const handle=(e:KeyboardEvent)=>{
      if(e.defaultPrevented||e.isComposing||e.repeat||!e.altKey||e.shiftKey||e.metaKey||e.ctrlKey||
          e.key.toLowerCase()!==key||document.querySelector(".mc-capture,.mc-modal"))return;
      if(e.target instanceof Element&&e.target.closest("input,textarea,[contenteditable=true]")&&!e.target.closest(".mc-compose,.mc-edit"))return;
      e.preventDefault();
      e.stopPropagation();
      run();
    };
    window.addEventListener("keydown",handle,true);
    return ()=>window.removeEventListener("keydown",handle,true);
  },[enabled,run,key]);
}

export function useScreenshot(files:File[],busy:boolean,change:(files:File[],ask:boolean)=>void,warn:(text:string)=>void,
                              canAsk=false,enabled=true){
  const [index,setIndex]=useState<number>();
  const open=(i=-1)=>{
    if(busy)return;
    if(i<0&&files.length>=4){warn("一次最多添加 4 个文件");return}
    warn("");
    setIndex(i);
  };
  useMessageKey("x",!busy&&enabled,open);
  return {
    open,
    trigger:<Icon label="截图标注 (Alt+X)" icon={Scissors} disabled={busy} click={()=>open()}/>,
    editor:index!==undefined&&<MessageCapture initial={files[index]} canAsk={canAsk} onCancel={()=>setIndex(undefined)}
      onFinish={(file,ask)=>{
        const list=files.slice();
        list[index<0?list.length:index]=file;
        setIndex(undefined);
        if(list.reduce((n,f)=>n+f.size,0)>10485760){warn("合计不能超过 10 MB，请缩小截图或移除部分附件");return}
        change(list,ask);
      }}/>
  };
}

export const isPicture=(file:File)=>/^image\/(png|jpeg)$/.test(file.type);
function PendingImage({file,edit,busy}:{file:File;edit:()=>void;busy:boolean}){
  const [url,setUrl]=useState("");
  useEffect(()=>{
    const u=URL.createObjectURL(file);
    setUrl(u);
    return ()=>URL.revokeObjectURL(u);
  },[file]);
  return <button type="button" className="mc-edit-picture" disabled={busy} aria-label={"标注 "+file.name}
    title="点击标注图片" onClick={edit}>{url&&<img src={url} alt=""/>}<Scissors/></button>;
}
export function PendingFiles({files,edit,remove,busy}:{
  files:File[];edit:(i:number)=>void;remove:(i:number)=>void;busy:boolean;
}){
  return files.length?<div className="mc-pending">{files.map((f,i)=>
    <span key={i+f.name} title={f.name+" · "+shortSize(f.size)}>
      {isPicture(f)?<PendingImage file={f} edit={()=>edit(i)} busy={busy}/>:<Paperclip/>}
      <span>{f.name}</span>
      <Icon icon={X} label={"移除 "+f.name} disabled={busy} click={()=>remove(i)}/>
    </span>)}</div>:null;
}

function details(card:Card,share:Share,context?:Product){
  const line=card.orderRoom?card.lines.find(p=>matchesLine(p,context)):undefined;
  const byProduct=share==="drawing"||share==="product";
  const info=byProduct?line?.name:card.number;
  return {line,info,name:labels[share]+" · "+(info||"已不可用"),sub:byProduct?line?.specification:card.title};
}
export function BusinessPost({post,card,openDrawing}:{post:Post;card:Card;openDrawing?:()=>void}){
  const share=post.share!;
  const {name,sub,info,line}=details(card,share,post.context);
  const Pic=symbols[share];
  if(!info)return <small>该产品已不可用</small>;
  const body=<><Pic/><span className="mc-text"><strong>{name}</strong><small>{sub}</small></span><ArrowUpRight/></>;
  if(share==="drawing"&&line?.fileId&&openDrawing&&window.NodoOrderDiscussion)
    return <button className="mc-shared" type="button" onClick={openDrawing}>{body}</button>;
  // Technical handoffs can open the exact cabinet. Sales has its own order page.
  const target=new URL(workspaceUrl(card.href),location.href);
  if(line&&share==="product"&&target.searchParams.has("workTask")){
    target.searchParams.set("workTask",line.task);
    target.searchParams.set("workLine",String(line.line));
  }
  return <a className="mc-shared" href={target.pathname+target.search+target.hash}>{body}</a>;
}
export const cardText=(m:Post)=>m.share&&m.text==="["+labels[m.share]+"]";
export function SharePreview({card,share,context,clear,busy}:{
  card:Card;share:Share;context?:Product;clear:()=>void;busy:boolean;
}){
  const Pic=symbols[share];
  return <div className="mc-reference"><Pic/><span>{details(card,share,context).name}</span>
    <Icon label="移除业务卡片" icon={X} click={clear} disabled={busy}/></div>;
}

export function MessageActions({card,context,busy,canAsk,share,phrase,notice}:{
  card:Card|null;context?:Product;busy:boolean;canAsk:boolean;share:(kind:Share)=>void;phrase:()=>void;notice:boolean;
}){
  const [menu,setMenu]=useState<"help"|"business">();
  const root=useRef<HTMLDivElement>(null);
  const kinds:Share[]=[];
  if(card?.kind==="quote"||card?.kind==="order")kinds.push(card.kind);
  if(card?.orderRoom&&context){
    const line=card.lines.find(l=>matchesLine(l,context));
    if(line)kinds.push("product");
    if(line?.fileId)kinds.push("drawing");
  }
  useDismiss(menu!==undefined,root,()=>setMenu(undefined));
  return <div className="mc-action-menu" ref={root}>
    {kinds.length>0&&<Icon icon={BookOpen} label="分享业务卡片" active={menu==="business"} disabled={busy}
      click={()=>setMenu(menu==="business"?undefined:"business")}/>}
    <Icon icon={Keyboard} label="快捷键与常用语" active={menu==="help"} click={()=>setMenu(menu==="help"?undefined:"help")}/>
    {menu&&<div className="mc-suggest mc-scroll mc-shortcuts">
      {menu==="business"&&card?<>{kinds.map(k=>{
        const Pic=symbols[k];
        return <button key={k} type="button" onClick={()=>{share(k);setMenu(undefined)}}><Pic/>
          <span>{details(card,k,context).name}</span></button>;
      })}
        {card.orderRoom&&!context&&<small>选择产品后可分享产品和原图</small>}
      </>:<>
        <button type="button" onClick={()=>{setMenu(undefined);phrase()}}>常用语<kbd>/</kbd><ChevronRight/></button>
        <div>截图标注<kbd>Alt + X</kbd></div>
        <div>粘贴截图<kbd>Ctrl + V</kbd></div>
        {canAsk&&<div>发起疑问<kbd>Alt + Q</kbd></div>}
        {!notice&&<><div>回复消息<kbd>Alt + R</kbd></div><div>提及成员<kbd>@</kbd></div>
          <div>发送<kbd>Enter</kbd></div></>}
        <div>换行<kbd>Shift + Enter</kbd></div>
        <div>返回<kbd>Esc</kbd></div>
      </>}
    </div>}
  </div>;
}

export function useDismiss(active:boolean,root:RefObject<HTMLElement|null>,dismiss:()=>void){
  useEffect(()=>{
    if(!active)return;
    const down=(e:Event)=>{if(!root.current?.contains(e.target as Node))dismiss()};
    const cancel=(e:KeyboardEvent)=>{
      if(e.key!=="Escape"||e.isComposing||document.querySelector(".mc-capture,.mc-modal"))return;
      e.stopPropagation();e.preventDefault();dismiss();
    };
    document.addEventListener("pointerdown",down,true);
    window.addEventListener("keydown",cancel,true);
    return ()=>{document.removeEventListener("pointerdown",down,true);window.removeEventListener("keydown",cancel,true)};
  },[active,root,dismiss]);
}
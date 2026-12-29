import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as Pointer } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Circle, Copy, Download, Grid3X3, MoveUpRight, Pencil, Redo2, Scan, Square, Type, Undo2, X
} from "lucide-react";
import { captureWorkspace, fallback, readCapture, type Rect } from "./message-capture-source";
import { bounds, renderMarks, type Mark, type Point, type Tool } from "./message-capture-marks";
import "./message-capture.css";

type Props={
  initial?:File;
  canAsk:boolean;
  insertLabel?:string;
  onFinish:(file:File,ask:boolean)=>void;
  onCancel:()=>void;
};

const tools=[
  ["rect","矩形","R",Square],["ellipse","椭圆","O",Circle],["arrow","箭头","A",MoveUpRight],
  ["pen","画笔","P",Pencil],["text","文字","T",Type],["mosaic","马赛克","M",Grid3X3]
] as const;
const colors=[["红","#e22f37"],["橙","#e5810a"],["绿","#008770"],["蓝","#2362d8"],["黑","#1c2231"],["白","#ffffff"]];

function Timer({label}:{label:string}) {
  const [elapsed,setElapsed]=useState(0);
  useEffect(()=>{
    const start=performance.now();
    const id=setInterval(()=>setElapsed((performance.now()-start)/1000),100);
    return ()=>clearInterval(id);
  },[]);
  return <span role="status">{label} · {elapsed.toFixed(1)} 秒</span>;
}

function encode(canvas:HTMLCanvasElement):Promise<Blob> {
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error("图片生成失败")),"image/png"));
}

function point(e:Pointer,canvas?:HTMLCanvasElement):Point {
  if (!canvas) return {x:Math.max(0,Math.min(innerWidth,e.clientX)),y:Math.max(0,Math.min(innerHeight,e.clientY))};
  const rect=canvas.getBoundingClientRect();
  return {
    x:Math.max(0,Math.min(canvas.width,(e.clientX-rect.left)*canvas.width/rect.width)),
    y:Math.max(0,Math.min(canvas.height,(e.clientY-rect.top)*canvas.height/rect.height))
  };
}

export function MessageCapture({initial,canAsk,onFinish,onCancel,insertLabel="插入消息"}:Props) {
  const [base,setBase]=useState<HTMLCanvasElement>();
  const [selecting,setSelecting]=useState(!initial);
  const [rect,setRect]=useState<Rect>();
  const [tool,setTool]=useState<Tool>("rect");
  const [color,setColor]=useState(colors[0][1]);
  const [history,setHistory]=useState<Mark[]>([]);
  const [count,setCount]=useState(0);
  const [label,setLabel]=useState<Mark>();
  const [busy,setBusy]=useState(initial?"正在读取图片":"");
  const [notice,setNotice]=useState("");
  const canvas=useRef<HTMLCanvasElement>(null);
  const start=useRef<Point|undefined>(undefined);
  const working=useRef<Mark|undefined>(undefined);
  const operation=useRef(0);
  const modal=useRef<HTMLDialogElement|null>(null);

  // Keep the capture above an existing native order drawer as well as Radix chat.
  const mount=useCallback((node:HTMLDialogElement|null)=>{
    modal.current=node;
    if (node && !node.open) node.showModal();
  },[]);

  async function load(source:File|Rect) {
    const id=++operation.current;
    setNotice("");
    setBusy(source instanceof File?"正在读取图片":"正在截取画面");
    try {
      const next=source instanceof File ? await readCapture(source) : await captureWorkspace(source);
      if (operation.current!==id) return;
      setBase(next);setHistory([]);setCount(0);setSelecting(false);
    } catch {
      if (operation.current!==id) return;
      setNotice(source instanceof File?"图片读取失败，请换一张截图。":"这块画面无法安全读取。"+fallback);
      setSelecting(true);
    } finally {
      if (operation.current===id) {setBusy("");setRect(undefined);}
    }
  }

  useEffect(()=>{
    if (initial) void load(initial);
    return ()=>{operation.current++};
  },[initial]);

  useLayoutEffect(()=>{
    if (base && canvas.current) renderMarks(canvas.current,base,history.slice(0,count));
  },[base,count,history,selecting]);

  function cancel() {
    operation.current++;
    onCancel();
  }
  function escape() {
    if (label) {setLabel(undefined);return}
    if (working.current) {
      working.current=undefined;
      if (base && canvas.current) renderMarks(canvas.current,base,history.slice(0,count));
      return;
    }
    if (selecting && base && !busy) {setSelecting(false);setNotice("");setRect(undefined);return}
    cancel();
  }
  function append(mark:Mark) {
    setHistory([...history.slice(0,count),mark]);
    setCount(count+1);
    setNotice("");
  }
  function endText(value:string) {
    if (label && value.trim()) append({...label,text:value.trim()});
    setLabel(undefined);
  }
  function changeCount(by:number) {
    setCount(value=>Math.max(0,Math.min(value+by,history.length)));
    setNotice("");
  }
  function retake() {
    setSelecting(true);setNotice("");setRect(undefined);start.current=undefined;
    modal.current?.focus();
  }
  function begin(e:Pointer<HTMLCanvasElement>) {
    if (busy || !e.isPrimary || e.button!==0) return;
    const node=e.currentTarget;
    const p=point(e,node);
    const weight=3*node.width/node.getBoundingClientRect().width;
    const mark={tool,color,points:[p],weight};
    if (tool==="text") {
      e.preventDefault();
      mark.points[0]={x:Math.min(p.x,Math.max(0,node.width-weight*7)),y:Math.min(p.y,Math.max(0,node.height-weight*7))};
      setLabel(mark);
      return;
    }
    node.setPointerCapture(e.pointerId);
    working.current=mark;
  }
  function move(e:Pointer<HTMLCanvasElement>,done:boolean) {
    const mark=working.current;
    if (!base || !e.isPrimary || !mark) return;
    const p=point(e,e.currentTarget);
    if (mark.tool==="pen") mark.points.push(p);
    else mark.points[1]=p;
    const all=[...history.slice(0,count),mark];
    if (done) {
      working.current=undefined;
      append(mark);
    } else renderMarks(e.currentTarget,base,all);
  }

  async function output(action:"copy"|"download"|"insert"|"ask") {
    if (busy || selecting || !canvas.current || working.current) return;
    const id=++operation.current;
    setBusy(action==="copy"?"正在复制":"正在生成图片");setNotice("");
    try {
      if (action==="copy") {
        if (!navigator.clipboard?.write || typeof ClipboardItem==="undefined") throw new Error();
        await navigator.clipboard.write([new ClipboardItem({"image/png":encode(canvas.current)})]);
        if (id===operation.current) setNotice("已复制");
        return;
      }
      const blob=await encode(canvas.current);
      if (id!==operation.current) return;
      const file=new File([blob],"截图-"+Date.now()+".png",{type:"image/png"});
      if (action==="download") {
        const link=document.createElement("a");
        link.href=URL.createObjectURL(file);link.download=file.name;link.click();
        window.setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      } else onFinish(file,action==="ask");
    } catch {
      if (id===operation.current) setNotice(action==="copy"?"浏览器无法自动复制，请右键图片复制，或下载。":"图片生成失败，请重新截图。");
    } finally {
      if (id===operation.current) setBusy("");
    }
  }

  function keydown(e:React.KeyboardEvent) {
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key==="Escape") {e.preventDefault();escape();return}
    if (e.target instanceof HTMLInputElement || selecting || busy || working.current || e.altKey) return;
    const key=e.key.toUpperCase();
    if (e.ctrlKey || e.metaKey) {
      if (key==="Z") changeCount(e.shiftKey?1:-1);
      else if (key==="Y") changeCount(1);
      else if (key==="C") void output("copy");
      else if (key==="S") void output("download");
      else if (key==="ENTER") void output("insert");
      else return;
    } else {
      const match=tools.find(t=>t[2]===key);
      if (!match) return;
      setTool(match[0]);
    }
    e.preventDefault();
  }

  const status=busy ? <Timer key={busy} label={busy}/> : notice ? <span role="status">{notice}</span> : null;
  return <Dialog.Root open>
    <Dialog.Portal>
      <Dialog.Content asChild aria-describedby={undefined} onEscapeKeyDown={e=>e.preventDefault()}
        onOpenAutoFocus={e=>{e.preventDefault();modal.current?.focus()}}>
        <dialog ref={mount} className="mc-capture" data-select={selecting || !base} onKeyDown={keydown}
          onCancel={e=>{e.preventDefault();escape()}} onClick={e=>e.stopPropagation()}
          onDragOver={e=>{e.preventDefault();e.stopPropagation()}} onDrop={e=>{e.preventDefault();e.stopPropagation()}}
          onPaste={e=>{
            e.stopPropagation();
            if (busy || !selecting) return;
            const file=Array.from(e.clipboardData.files).find(f=>/^image\/(png|jpeg|webp)$/i.test(f.type));
            if (file) { e.preventDefault();void load(file); }
          }}>
          {selecting || !base ? <>
            <div className="mc-cap-region" onPointerDown={e=>{
              if (busy || !e.isPrimary || e.button!==0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              start.current=point(e);setRect(bounds(start.current,start.current));setNotice("");
            }} onPointerMove={e=>{
              if (e.isPrimary && start.current) setRect(bounds(start.current,point(e)));
            }} onPointerCancel={()=>{start.current=undefined;setRect(undefined)}}
            onPointerUp={e=>{
              if (!start.current || !e.isPrimary) return;
              const area=bounds(start.current,point(e));
              start.current=undefined;
              if (area.width<8 || area.height<8) {setRect(undefined);setNotice("请拖动鼠标框选更大区域");return}
              void load(area);
            }}>
              {rect && <div className="mc-cap-box" style={{left:rect.x,top:rect.y,width:rect.width,height:rect.height}}>
                <span>{Math.round(rect.width)} × {Math.round(rect.height)}</span>
              </div>}
            </div>
            <div className="mc-cap-hint" data-drag={!!rect && !busy}>
              <Dialog.Title>{status || "拖动框选截图，或按 Ctrl + V 粘贴"}</Dialog.Title>
              <button type="button" aria-label={base?"返回标注":"取消截图"} title="Esc" onClick={escape}><X/></button>
            </div>
          </> : <div className="mc-cap-panel">
            <header>
              <Dialog.Title>标注截图</Dialog.Title>
              <span>{base.width} × {base.height}</span>
              <button type="button" onClick={cancel} aria-label="关闭标注" title="关闭标注 (Esc)"><X/></button>
            </header>
            <div className="mc-cap-stage">
              <div className="mc-cap-image">
                <canvas ref={canvas} width={base.width} height={base.height} aria-label="截图标注画布" className="mc-cap-canvas"
                  onPointerDown={begin} onPointerMove={e=>move(e,false)} onPointerUp={e=>move(e,true)}
                  onPointerCancel={()=>{working.current=undefined;if (canvas.current) renderMarks(canvas.current,base,history.slice(0,count))}}/>
                {label && <input type="text" autoFocus aria-label="标注文字" placeholder="输入文字" maxLength={100}
                  style={{left:"min("+label.points[0].x/base.width*100+"%, max(0%, 100% - 190px))",
                    top:"min("+label.points[0].y/base.height*100+"%, max(0%, 100% - 33px))",color:label.color}}
                  onBlur={e=>endText(e.currentTarget.value)}
                  onKeyDown={e=>{
                    if (e.key==="Enter" && !e.nativeEvent.isComposing) {e.preventDefault();endText(e.currentTarget.value)}
                  }}/>}
              </div>
            </div>
            <div className="mc-cap-tools" role="group" aria-label="标注工具">
              {tools.map(([id,name,key,Icon])=><button key={id} type="button" aria-label={name} title={name+" ("+key+")"}
                aria-pressed={id===tool} onClick={()=>setTool(id)}><Icon/></button>)}
              <div className="mc-cap-colors">
                {colors.map(([name,value])=><button type="button" key={value} aria-label={name+"色"} title={name+"色"}
                  aria-pressed={color===value} disabled={tool==="mosaic"} onClick={()=>setColor(value)}><i style={{background:value}}/></button>)}
              </div>
              <button type="button" aria-label="撤销" title="撤销 (Ctrl+Z)" disabled={!count} onClick={()=>changeCount(-1)}><Undo2/></button>
              <button type="button" aria-label="重做" title="重做 (Ctrl+Y)" disabled={count===history.length} onClick={()=>changeCount(1)}><Redo2/></button>
              <button type="button" aria-label="重截" title="重新截图" disabled={!!busy} onClick={retake}><Scan/></button>
              <button type="button" aria-label="复制" title="复制 (Ctrl+C)" disabled={!!busy} onClick={()=>void output("copy")}><Copy/></button>
              <button type="button" aria-label="下载" title="下载 (Ctrl+S)" disabled={!!busy} onClick={()=>void output("download")}><Download/></button>
            </div>
            <footer>
              {status || <span>{tool==="text"?"点按图片输入文字，回车完成":"拖动鼠标标注"}</span>}
              <button type="button" onClick={cancel}>取消</button>
              {canAsk && <button type="button" disabled={!!busy} onClick={()=>void output("ask")}>转为疑问</button>}
              <button type="button" title="插入消息 (Ctrl+Enter)" className="mc-cap-primary" disabled={!!busy} onClick={()=>void output("insert")}>{insertLabel}</button>
            </footer>
          </div>}
        </dialog>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
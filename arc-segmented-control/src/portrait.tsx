import { useEffect, useRef, useState } from "react";
import { Camera, ImagePlus, Minus, Plus, RotateCcw, Upload } from "lucide-react";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import "./portrait.css";

const palette = [
  ["#e8f0fc","#315ea8"], ["#e0f3ee","#247865"], ["#eee9fa","#7051a8"],
  ["#fbeedf","#955518"], ["#e9edf3","#536783"], ["#f9e8ed","#a34f69"]
];
function escapeText(value: string) {
  return value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
    .replaceAll('"',"&quot;").replaceAll("'","&#39;");
}
function letter(name: string) {
  return [...name.trim()][0]?.toLocaleUpperCase() || "新";
}
export function tone(id: string) {
  let seed = 2166136261;
  for (const c of id) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
  return (seed >>> 0) % palette.length;
}
const login = document.getElementById("nodo-account")?.textContent;
const pictures: Record<string, string> = login ? JSON.parse(login).portraits || {} : {};
export function setPortrait(id: string, image: string) {
  pictures[id] = image;
  for (const el of document.querySelectorAll<HTMLElement>("[data-office-person]")) {
    if (el.dataset.officePerson === id) el.style.backgroundImage = image ? `url("${image}")` : "";
    if (el.dataset.officePerson === id) el.classList.toggle("has-picture", !!image);
  }
}
export function portraitSource(id: string, name: string, src = pictures[id]) {
  if (src) return src;
  const [bg, ink] = palette[tone(id)];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><circle cx="48" cy="48" r="48" fill="${bg}"/><text x="48" y="49" dy=".34em" text-anchor="middle" fill="${ink}" font-family="Microsoft YaHei, sans-serif" font-weight="600" font-size="41">${escapeText(letter(name))}</text></svg>`;
  return "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg);
}
export function badge(id:string, name:string, size=24, image?:string, description?:string) {
  if (!id || !name || name === "—") return "";
  const staff = image !== undefined;
  const src = staff ? image : pictures[id];
  const photo = src?.startsWith("data:image/jpeg;base64,") ? src : "";
  const title = escapeText(description || name);
  return `<span class="nodo-portrait ${staff ? "sd-avatar" : ""} ${photo ? "has-picture" : ""}" aria-hidden="true"
    ${staff ? "" : 'data-office-person="'+escapeText(id)+'"'} data-tone="${tone(id)}" title="${title}"
    style="--portrait:${size}px;${photo ? "background-image:url("+escapeText(photo)+")" : ""}">${escapeText(letter(name))}</span>`;
}
declare global { interface Window { NodoPortrait: typeof badge } }
window.NodoPortrait = badge;

export function Avatar({id, name, size=32, src}: {id:string; name:string; size?:number; src?:string}) {
  return <img width={size} height={size} className="nodo-photo" src={portraitSource(id,name,src)}
    alt="" draggable={false} onError={ev => {
      ev.currentTarget.onerror = null;
      ev.currentTarget.src = portraitSource(id,name,"");
    }}/>;
}

type Offset = { x:number; y:number };
type Props = {
  id:string; name:string; value:string; size:number; disabled?:boolean; start?:boolean;
  onChange:(value:string)=>void; onRead?:()=>Promise<string>; onDismiss?:()=>void;
};

export function PortraitButton(props: Props) {
  const [visible, show] = useState(!!props.start);
  return <>
    <button type="button" className="np-trigger" disabled={props.disabled} aria-label="更换头像"
      onClick={()=>show(true)} title="更换头像">
      <Avatar id={props.id} name={props.name} src={props.value} size={props.size}/>
      <span><Camera size={14} aria-hidden/></span>
    </button>
    {visible && <Cropper {...props} onDismiss={()=>{show(false);props.onDismiss?.();}}/>}
  </>;
}

const centered = {x:0, y:0};
const side = 256;
function bound(image: HTMLImageElement | null, zoom: number, point: Offset) {
  if (!image) return {...centered, w:side,h:side};
  const scale = side * zoom / Math.min(image.naturalWidth,image.naturalHeight);
  const w=image.naturalWidth*scale, h=image.naturalHeight*scale;
  const clamp=(v:number, max:number)=>Math.max(-max,Math.min(max,v));
  return {w,h,x:clamp(point.x,(w-side)/2),y:clamp(point.y,(h-side)/2)};
}

function Cropper({id,name,value,onRead,onChange,onDismiss}:Props) {
  const [image, setImage] = useState<HTMLImageElement|null>(null);
  const [original, setOriginal] = useState(value);
  const [zoom, scale] = useState(1);
  const [offset, move] = useState(centered);
  const [error, fail] = useState("");
  const [busy, loading] = useState(false);
  const [open, setOpen] = useState(true);
  const [hover, over] = useState(false);
  const canvas=useRef<HTMLCanvasElement>(null);
  const fileInput=useRef<HTMLInputElement>(null);
  const drag=useRef<Offset|null>(null);
  const serial=useRef(0);
  useEffect(()=>{
    let alive = true;
    if (value && onRead) void onRead().then(v=>{if(alive && v)setOriginal(v);})
      .catch(()=>{if(alive)fail("暂时无法查看大图，请重新打开。");});
    return ()=>{alive=false;serial.current++;};
  },[]);
  const box=bound(image,zoom,offset);
  useEffect(()=>{
    const ctx=canvas.current?.getContext("2d");
    if (!ctx||!image) return;
    ctx.fillStyle="#fff";ctx.fillRect(0,0,side,side);
    ctx.imageSmoothingQuality="high";
    ctx.drawImage(image,(side-box.w)/2+box.x,(side-box.h)/2+box.y,box.w,box.h);
  },[image,zoom,offset]);
  function reset() {scale(1);move(centered);}
  function adjust(value:number) {
    const z=Math.min(4,Math.max(1,value));
    const next=bound(image,z,{x:box.x*z/zoom, y:box.y*z/zoom});
    scale(z);move({x:next.x,y:next.y});
  }
  async function load(file?:File) {
    if (!file) return;
    const n=++serial.current;
    loading(true);fail("");
    const url = URL.createObjectURL(file);
    try {
      if (!["image/jpeg","image/png","image/webp"].includes(file.type) || file.size>8*1024*1024)
        throw Error("请选择 8 MB 以内的 JPG、PNG 或 WebP 图片。");
      const img = new Image();
      img.src = url;
      await img.decode().catch(()=>{ throw Error("无法打开图片，请换一张。"); });
      if (!img.naturalWidth || img.naturalWidth * img.naturalHeight>32000000)
        throw Error("图片分辨率过高，请先缩小至 3200 万像素以内。");
      if(n===serial.current){setImage(img);reset();}
    } catch (err) {if(n===serial.current)fail((err as Error).message);}
    finally {URL.revokeObjectURL(url);if(n===serial.current)loading(false);}
  }
  function done(photo:string) {onChange(photo);setOpen(false);}
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogContent className="arc-workbench-theme np-dialog" title="更换头像" closeLabel="关闭头像窗口"
      onCloseAutoFocus={()=>queueMicrotask(()=>onDismiss?.())}>
      <div className="np-stage" data-hover={hover} onDragOver={e=>{e.preventDefault();over(true);}}
        onDragLeave={()=>over(false)} onDrop={e=>{e.preventDefault();over(false);void load(e.dataTransfer.files[0]);}}>
        {image ? <div className="np-mask"><canvas width={side} height={side} ref={canvas} tabIndex={0}
          aria-label="拖动图片或使用方向键移动裁剪位置"
          onKeyDown={e=>{
            const k=["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].indexOf(e.key);
            if (k<0) return;
            e.preventDefault();
            move(bound(image,zoom,{x:box.x+[-4,4,0,0][k],y:box.y+[0,0,-4,4][k]}));
          }}
          onPointerDown={e=>{
            e.currentTarget.setPointerCapture(e.pointerId);
            const k=side/e.currentTarget.getBoundingClientRect().width;
            drag.current={x:e.clientX*k-box.x,y:e.clientY*k-box.y};
          }} onLostPointerCapture={()=>{drag.current=null;}}
          onPointerMove={e=>{
            if(!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId))return;
            const k=side/e.currentTarget.getBoundingClientRect().width;
            move(bound(image,zoom,{x:e.clientX*k-drag.current.x,y:e.clientY*k-drag.current.y}));
          }}/></div> :
          <button className="np-pick" type="button" onClick={()=>fileInput.current?.click()}>
            <Avatar id={id} name={name} size={132} src={original}/>
            <span><ImagePlus size={16}/>{busy?"正在读取…":"选择图片或拖放至此"}</span>
          </button>}
      </div>
      <input type="file" accept="image/jpeg,image/png,image/webp" hidden ref={fileInput} aria-label="选择头像图片"
        onChange={e=>{void load(e.target.files?.[0]);e.target.value="";}}/>
      {image && <div className="np-zoom">
        <button type="button" aria-label="缩小" disabled={zoom<=1} onClick={()=>adjust(zoom-.1)}><Minus size={16}/></button>
        <input type="range" aria-label="头像缩放" value={zoom} min="1" max="4" step=".01" onChange={e=>adjust(Number(e.target.value))}/>
        <button type="button" aria-label="放大" disabled={zoom>=4} onClick={()=>adjust(zoom+.1)}><Plus size={16}/></button>
        <button type="button" aria-label="复位裁剪" onClick={reset}><RotateCcw size={15}/></button>
      </div>}
      <div className="np-help">{image?"拖动照片调整位置，也可使用方向键":"支持 JPG、PNG、WebP，最大 8 MB"}</div>
      {error && <p className="np-error" role="alert">{error}</p>}
      <div className="np-actions">
        {image?<button type="button" className="np-link" onClick={()=>fileInput.current?.click()}><Upload size={14}/>重新选择</button>:
          value?<button type="button" className="np-link" onClick={()=>done("")}>恢复默认头像</button>:null}
        <Button type="button" variant="secondary" onClick={()=>setOpen(false)}>取消</Button>
        {image ? <Button type="button" disabled={busy} onClick={()=>done(canvas.current!.toDataURL("image/jpeg",.92))}>使用头像</Button> :
          <Button type="button" disabled={busy} onClick={()=>fileInput.current?.click()}>选择图片</Button>}
      </div>
    </DialogContent>
  </Dialog>;
}

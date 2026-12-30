import type { SalesModel } from "./sales-scene";
import companyMark from "./production-logo.png?inline";
import { zipSync } from "three/addons/libs/fflate.module.js";

export const shots = {
  exterior:"整柜效果", open:"开门效果", inside:"内部结构", spread:"爆炸分解", sizes:"尺寸标注", current:"当前视角",
} as const;
export type Shot = keyof typeof shots;
export const backgrounds = {white:"纯白", glacier:"冰川青灰", clear:"透明"} as const;
export const resolutions = [[1920,"高清"],[2560,"2K"],[3840,"4K"]] as const;
export type Settings = {
  size:number; paper:keyof typeof backgrounds; brand:boolean; title:boolean; dimensions:boolean; contact:string;
};
export type Snapshot = (shot:Shot, size:number, options:Settings) => HTMLCanvasElement;
let mark:Promise<HTMLImageElement> | undefined;
export function loadLogo() {
  if (!mark) {
    const image=new Image();
    image.src=companyMark;
    mark=image.decode().then(()=>image).catch(()=>{mark=undefined;throw new Error("企业标志暂未载入，请重试或关闭标志。");});
  }
  return mark;
}

// Only approved display fields reach the rasterizer. No DOM, drawing, internal SKU,
// account, pricing data or model files are included in the image or the archive.
function decorate(canvas:HTMLCanvasElement, model:SalesModel, shot:Shot, options:Settings, logo?:HTMLImageElement) {
  const {paper, title, contact}=options;
  const {width:w,height:h}=canvas;
  const ctx=canvas.getContext("2d")!;
  const unit=Math.min(w/1080,h/675);
  const hand=model.spec.model==="AE-202"?"双开门":model.spec.hinge==="left"?"左单门":"右单门";
  ctx.save();
  ctx.globalCompositeOperation="destination-over";
  if (paper==="glacier") {
    const g=ctx.createRadialGradient(.43*w,.41*h,0,.43*w,.41*h,.72*Math.max(w,h));
    g.addColorStop(0,"#fff");g.addColorStop(.52,"#f4f9fb");g.addColorStop(1,"#d9e9ef");
    ctx.fillStyle=g;
  } else ctx.fillStyle="white";
  if (paper!=="clear") ctx.fillRect(0,0,w,h);
  ctx.globalCompositeOperation="source-over";
  ctx.scale(unit,unit);
  const right=w/unit-32, base=h/unit-25;
  if (logo) ctx.drawImage(logo,32,22,74,74*logo.height/logo.width);
  ctx.fillStyle="#143c4a";ctx.textBaseline="middle";ctx.textAlign="right";
  if (title) {
    ctx.font="600 20px 'Segoe UI','Microsoft YaHei UI',sans-serif";
    ctx.fillText(model.spec.model+"   ·   "+hand,right,33);
    ctx.fillStyle="#47717b";ctx.font="500 14px 'Microsoft YaHei UI',sans-serif";
    ctx.fillText(shots[shot],right,59);
  }
  ctx.font="500 14px 'Segoe UI','Microsoft YaHei UI',sans-serif";
  ctx.fillStyle="#3b6370";
  if (contact) ctx.fillText(contact.trim(),right,base,430);
  ctx.textAlign="left";
  ctx.fillText(model.missing.length?"部分附件未展示 · 以确认图纸为准":"方案示意 · 以确认图纸为准",32,base);
  ctx.restore();
}
export async function rasterize(capture:Snapshot, model:SalesModel, shot:Shot, options:Settings) {
  const logo=options.brand ? await loadLogo() : undefined;
  const canvas=capture(shot,options.size,options);
  try {
    decorate(canvas,model,shot,options,logo);
    const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/png"));
    if (!blob) throw new Error("图片生成失败，请降低清晰度后重试。");
    return blob;
  } finally { canvas.width=canvas.height=1; }
}

export function deliver(blob:Blob, name:string) {
  const link=document.createElement("a");
  const url=URL.createObjectURL(blob);
  link.href=url;link.download=name;
  document.body.append(link);
  try { link.click(); } finally { link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000); }
}
export async function bundle(images:Record<string,Blob>) {
  const files:Record<string,Uint8Array>={};
  for (const [name,image] of Object.entries(images)) files[name]=new Uint8Array(await image.arrayBuffer());
  // PNG is already compressed. Store it verbatim, with UTF-8 file names.
  return new Blob([new Uint8Array(zipSync(files,{level:0})).buffer],{type:"application/zip"});
}

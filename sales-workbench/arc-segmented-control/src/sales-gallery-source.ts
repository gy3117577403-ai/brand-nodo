import {Box3,Vector3} from "three";
import {closed} from "./lock-motion";
import {cabinetCategory} from "./selection-mount-material";
import type {ExhibitLine,SalesSource} from "./sales-customer";
import type {SalesModel} from "./sales-scene";
import {mobileMesh} from "./sales-mobile-mesh";
import {createShowcase,hero,opened,diagram,measured} from "./sales-showcase";
import type {ExhibitAsset,ShowcaseProduct} from "./sales-gallery";

export type Item={
  product:Omit<ShowcaseProduct,"name"|"slot">;asset:ExhibitAsset;
  check:{line:string;signature:string;revision:number;proof:string};
};
const frames=new WeakMap<SalesModel,Promise<{views:string[];thumb:string}>>();
const idle=()=>new Promise<void>(resolve=>window.setTimeout(resolve,16));
function capture(model:SalesModel,current?:SalesSource["studio"]){
  const prev=frames.get(model);
  if(prev)return prev;
  // The same installed mesh, camera poses and dimension overlay as the sales
  // exports. Render onto a clean canvas with no workspace or document layer.
  const job=(async()=>{
    const sheet=document.createElement("canvas");
    sheet.width=1600;sheet.height=1200;
    const ctx=sheet.getContext("2d",{alpha:false})!;
    const studio=current?current():createShowcase(model);
    const views:string[]=[];
    let thumb="";
    try{
      for(const pose of [hero,opened,{...diagram,labels:0},measured]){
        await idle();
        const fill=ctx.createLinearGradient(0,0,900,1200);
        fill.addColorStop(0,"#fdfefe");fill.addColorStop(1,"#e6f2f5");
        ctx.fillStyle=fill;ctx.fillRect(0,0,1600,1200);
        studio.draw(ctx,0,0,1600,1200,pose);
        const url=sheet.toDataURL("image/jpeg",.91);
        if(!url.startsWith("data:image/jpeg;base64,")||url.length>1600000)throw Error("图像未就绪，请重新准备。");
        if(!views.length){
          const small=document.createElement("canvas");small.width=128;small.height=96;
          small.getContext("2d")!.drawImage(sheet,0,0,128,96);thumb=small.toDataURL("image/jpeg",.8);
        }
        views.push(url);
      }
      return {views,thumb};
    }finally{studio.dispose();sheet.width=sheet.height=1;}
  })().catch(e=>{frames.delete(model);throw e;});
  frames.set(model,job);return job;
}
export async function prepareItem(line:ExhibitLine,source:SalesSource):Promise<Item>{
  const {model,proof}=await line.load();
  const mesh=mobileMesh(model),f=line.fields;
  const material=cabinetCategory(f);
  const grade=(f.cabinetGrade||f.material||"").trim().toUpperCase();
  const metal=material==="cold_rolled"?1:material==="galvanized"?2:material==="stainless"?
    /^(SUS)?304$/.test(grade)?4:/^(SUS)?316$/.test(grade)?5:3:0;
  const layers=["body","left","right","mount","inner","roof","base"];
  const kinds=[/门锁|大锁|小锁|MS[- ]?\d{3}/i,/铰链/,/安装板/,/内门/,/密封条/,/吊环(?!加强)/,/防雨顶/,/限位器/,/底座/,/锁杆/];
  const spots:number[][]=[];
  // Resolve the installed parent, including the actual active leaf on a double
  // door. Only a class number, layer and a coarse target point leave this scope.
  model.sample(closed,0,()=>{
    for(const [id,rx] of kinds.entries()){
      for(const [node,part] of model.roots){
        const group=layers.indexOf(part.layer);
        const structural=({2:3,3:4,8:6} as Record<number,number>)[id];
        if(structural!==undefined?group!==structural:!rx.test(part.name))continue;
        if(!node.visible||!mesh.parts.some(p=>p[0]===group))continue;
        const bounds=new Box3().setFromObject(node);
        if(bounds.isEmpty())continue;
        const xyz=bounds.getCenter(new Vector3()).toArray().map(v=>Math.round(v/5)*5);
        if(xyz.every(v=>Number.isFinite(v)&&Math.abs(v)<=30000))spots.push([id,group,...xyz]);
        break;
      }
    }
  });
  const features=spots.map(r=>r[0]);
  const {views,thumb}=await capture(model,line.key===source.line?source.studio:undefined);
  return {asset:{mesh,views,thumb},product:{door:mesh.door,size:mesh.size,partial:mesh.partial,metal,features,spots},
    check:{line:line.key,signature:model.signature,revision:line.revision,proof}};
}

// File names, metadata and source bytes stay outside both the phone and the service.
export async function badge(file:File,qr:boolean){
  if(file.size>4*1024*1024||!["image/png","image/jpeg","image/webp"].includes(file.type))
    throw Error("请选择 4 MB 以内的 PNG、JPEG 或 WebP 图片。");
  const bitmap=await createImageBitmap(file);
  try{
    if(qr&&(bitmap.width<120||bitmap.height<120))throw Error("请提供更清晰的微信二维码。");
    const c=document.createElement("canvas"),r=Math.min(1,720/Math.max(bitmap.width,bitmap.height));
    c.width=Math.max(1,Math.round(bitmap.width*r));c.height=Math.max(1,Math.round(bitmap.height*r));
    const ctx=c.getContext("2d")!;
    ctx.fillStyle="white";ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(bitmap,0,0,c.width,c.height);
    const image=c.toDataURL("image/jpeg",.92);
    if(!image.startsWith("data:image/jpeg;base64,")||image.length>440000)throw Error("请换一张更小的图片。");
    return image;
  }finally{bitmap.close();}
}

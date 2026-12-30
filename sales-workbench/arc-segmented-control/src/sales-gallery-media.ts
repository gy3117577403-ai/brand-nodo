import {PDFDocument} from "pdf-lib";
import {details,designation,headings,materials,numeral,type Gallery,type ShowcaseProduct} from "./sales-gallery";

export type RenderClip=(context:CanvasRenderingContext2D,t:number)=>void;
export const canvas=(w:number,h:number)=>{
  const sheet=document.createElement("canvas");sheet.width=w;sheet.height=h;
  return sheet.getContext("2d",{alpha:false})!;
};
export async function decode(url:string){
  const image=new Image();image.src=url;await image.decode();return image;
}
export function save(url:string,name:string){
  const link=document.createElement("a");link.download=name;link.href=url;
  document.body.append(link);link.click();link.remove();
}
export function stamp(c:CanvasRenderingContext2D,mark:string){
  if(!mark)return;
  const {width:w,height:h}=c.canvas;
  c.save();c.fillStyle="#14516068";c.textAlign="right";c.font="600 "+Math.round(w/43)+"px sans-serif";
  c.fillText(mark,w*.954,h*.94,w*.69);c.restore();
}
export async function photograph(url:string,mark:string){
  if(!mark)return url;
  const pic=await decode(url),c=canvas(pic.width,pic.height);
  c.drawImage(pic,0,0);stamp(c,mark);
  return c.canvas.toDataURL("image/jpeg",.93);
}
const serif='"Noto Serif SC","Songti SC",SimSun,serif';
const dims=(p:ShowcaseProduct)=>p.size.join(" × ")+" mm";
function base(c:CanvasRenderingContext2D){
  const {width:w,height:h}=c.canvas;
  const bg=c.createLinearGradient(0,0,w,h);bg.addColorStop(0,"#fff");bg.addColorStop(1,"#e2eff4");
  c.fillStyle=bg;c.fillRect(0,0,w,h);
}
export async function publication(g:Gallery,p:ShowcaseProduct,page:number,image:string){
  const [art,logo]=await Promise.all([decode(image),g.brand?.logo?decode(g.brand.logo):undefined]);
  const c=canvas(1800,1272);
  base(c);
  function text(s:string,x:number,y:number,limit:number,size:number,ink="#163643",title=false){
    c.fillStyle=ink;c.font=(title?"600 ":"500 ")+size+"px "+(title?serif:"sans-serif");
    c.fillText(s,x,y,limit);
  }
  const accent="#066f77",muted="#516c7a",facts=["外观与选型","门板与内部空间","主要结构与装配关系","宽 × 高 × 深"];
  if(logo)c.drawImage(logo,83,62,Math.min(132,61*logo.width/logo.height),61);
  text(g.brand?.company||g.title,logo?236:82,106,1112,34,accent,true);
  text("AE    /    "+numeral(page+1)+"    —    04",1444,106,259,26,accent);
  c.fillStyle="#aec9d0";c.fillRect(82,162,1636,2);c.fillRect(82,1135,1636,2);
  text(headings[page],82,301,490,74,"#0d3948",true);
  text(facts[page],84,367,476,31,accent);
  c.fillStyle=accent;c.fillRect(85,429,57,5);
  text(p.name,82,529,464,43,"#163643",true);
  text([designation(p.door),materials[p.metal]].filter(Boolean).join("    /    "),84,602,466,28,muted);
  text(dims(p),84,675,467,33);
  const items=p.features.map(f=>details[f][0]);
  for(let n=0;n<items.length;n+=3)text(items.slice(n,n+3).join("   ·   "),84,801+n*17,449,28,muted);
  if(g.brand?.company)text(g.title,84,1043,428,27,accent);
  c.drawImage(art,557,211,1161,871);
  text(p.partial?"部分附件未展示，实际生产以双方确认图纸为准。":"本方案供选型参考，实际生产以双方确认图纸为准。",82,1206,916,25,muted);
  if(g.contact)text([g.contact.name,g.contact.phone,g.contact.wechat].filter(Boolean).join("    "),1065,1206,654,26,accent);
  return c.canvas.toDataURL("image/jpeg",.94);
}
export async function book(pages:string[]){
  if(pages.length!==4)throw Error();
  const pdf=await PDFDocument.create({updateMetadata:false});
  for(const data of pages){
    const jpg=await pdf.embedJpg(data);
    pdf.addPage([900,636]).drawImage(jpg,{x:0,y:0,width:900,height:636});
  }
  const bytes=await pdf.save();
  return new Blob([bytes.slice().buffer],{type:"application/pdf"});
}
export function format(){
  if(typeof MediaRecorder==="undefined"||!HTMLCanvasElement.prototype.captureStream)return "";
  return ["video/mp4;codecs=avc1.42E01F","video/mp4","video/webm;codecs=vp8","video/webm"].find(s=>MediaRecorder.isTypeSupported(s))||"";
}
// Record only a clean customer canvas. If 3D cannot run, the lightweight
// film uses the same four stills. No screen, microphone or workspace capture.
export async function clip(p:ShowcaseProduct,photos:HTMLImageElement[],mark:string,draw:RenderClip|undefined,
  signal:AbortSignal,progress:(n:number)=>void){
  const mimeType=format();if(!mimeType)throw Error();
  signal.throwIfAborted();
  const c=canvas(1280,960),stream=c.canvas.captureStream(25);
  const chunks:Blob[]=[];
  let raf=0,rec:MediaRecorder|undefined;
  try{
    rec=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:3500000});
    const recorder=rec;
    return await new Promise<Blob>((resolve,reject)=>{
      let finished=false;
      const abort=()=>reject(new Error("已停止生成视频。"));
      signal.addEventListener("abort",abort,{once:true});
      recorder.onerror=abort;
      recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      recorder.onstop=()=>{
        signal.removeEventListener("abort",abort);
        if(!finished||!chunks.length)return abort();
        resolve(new Blob(chunks,{type:mimeType.split(";")[0]}));
      };
      const start=performance.now();
      function frame(now:number){
        try{
          if(signal.aborted||document.hidden)return abort();
          const t=Math.max(0,Math.min(1,(now-start)/14000));
          const n=Math.min(3,Math.floor(t*4)),portion=t*4-n;
          base(c);
          if(draw&&n<3){
            draw(c,t*4);
            stamp(c,mark);
          }else{
            const factor=n===3?1:1+.045*portion;
            if(n>0&&portion<.14)c.drawImage(photos[n-1],0,0,1280,960);
            c.globalAlpha=n===0?1:Math.min(1,portion/.14);
            c.drawImage(photos[n],640*(1-factor),480*(1-factor),1280*factor,960*factor);
            c.globalAlpha=1;
          }
          c.fillStyle="#133c48";c.font="600 34px "+serif;c.fillText(p.name,44,69,810);
          c.fillStyle="#106b78";c.font="500 27px sans-serif";c.fillText(headings[n],1070,66);
          c.fillStyle="#315668";c.font="500 24px sans-serif";c.fillText(dims(p),44,917);
          c.fillStyle="#0c747f";c.fillRect(0,953,1280*t,7);
          progress(Math.floor(100*t));
          if(t===1){finished=true;recorder.stop();}else raf=requestAnimationFrame(frame);
        }catch(e){reject(e);}
      }
      recorder.start(1000);frame(start);
    });
  }finally{
    if(rec?.state==="recording")rec.stop();
    cancelAnimationFrame(raf);stream.getTracks().forEach(track=>track.stop());
    c.canvas.width=c.canvas.height=1;
  }
}

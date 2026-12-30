// @ts-expect-error Vendored, standalone ESM. Its worker/wasm payload is in this bundle.
import { codecLicense, createH264MP4WorkerEncoder } from "./sales-h264.js";
import { type Brief } from "./sales-customer";
import { captions } from "./sales-tour";
import { easing, type Showcase } from "./sales-showcase";
import { backdrop, font, mark, tick } from "./sales-publication";

export {codecLicense};
type Encoder={addFrame(c:HTMLCanvasElement):Promise<void>;finalize():Promise<Uint8Array>;delete():void};
const bounds=[0,7,11,15,20,26,30];
const progress=(n:number,a:number,b:number)=>easing((n-a)/(b-a));
export function sceneIndex(sec:number) {
  return Math.max(0,bounds.findIndex((_,i)=>i<6 && sec<bounds[i+1]));
}
type Context=CanvasRenderingContext2D;
function label(c:Context,t:string,x:number,y:number,px:number,color:string,max:number,title=false,right=false){
  c.textAlign=right?"right":"left";c.textBaseline="middle";
  c.font=font(px,title,title);c.fillStyle=color;
  c.fillText(t,x,y,max);
}

// Evaluate the six presentation cues at an absolute frame time. No screen
// recording, no orbit controls or wall clock; slow devices produce the same film.
export function paintMovie(c:Context,view:Showcase,b:Brief,t:number) {
  const {options:o,item:p}=b;
  const [w,h]=o.vertical?[1080,1920]:[1920,1080];
  const v=o.vertical,margin=v?70:89,spare=w-2*margin;
  const portion=(a:number,z:number)=>progress(t,a,z);
  const chapter=sceneIndex(t);
  const sub=portion(bounds[chapter],bounds[chapter]+.48)*(chapter===5?1:1-portion(bounds[chapter+1]-.43,bounds[chapter+1]));
  const intro=1-portion(2.15,3.55),outro=portion(27.2,28.6);
  const door=portion(11,14.10)*(1-portion(19.55,21.25));
  const expansion=portion(21.22,23.74)*(1-portion(25.9,27.85));
  const close=portion(14.9,16.25)*(1-portion(18.58,19.75));
  const dimensions=portion(7.2,7.68)*(1-portion(10.45,11.05));
  const labels=portion(23.62,24.02)*(1-portion(25.56,26));
  const sweep=.11+portion(0,3)*.51-portion(3,6)*1.05+portion(5.8,7.6)*1.02;
  const side=p.hand==="右单门"?-1:1;
  const azimuth=side*(sweep-portion(10.45,12.6)*.422-portion(15,18.5)*.12+portion(19.2,21.78)*.487+
    .104*portion(21.65,25.89)-.07*portion(26,29));
  const elevation=.205+.123*portion(2.9,7)-.244*portion(10.44,14)+.204*portion(19,22)-.074*portion(26,28);
  c.save();c.scale(c.canvas.width/w,c.canvas.height/h);
  backdrop(c,0,0,w,h);
  const accent="#076c78",ink="#123a47",soft="#406375";
  const labelBand=labels*(v?200:40);
  const head=v?290:120, boxH=(v?1280:810)-labelBand;
  const lift=v?80:24;
  const inout=Math.max(intro,outro);
  const rail=v?0:inout*540;
  view.draw(c,margin+rail,head+inout*lift,spare-rail,boxH-inout*lift*2,{azimuth,elevation,door,expansion,close,dimensions,labels});
  c.save(); c.globalAlpha=.98;
  mark(c,b,margin,v?116:75,v?156:128);
  label(c,p.model+"    /    "+b.version,w-margin,v?119:75,v?34:26,soft,511,false,true);
  c.restore();
  const line=margin+(b.logo?(v?193:161):0);
  if(o.customer)label(c,o.customer,line,v?118:75,v?27:25,ink,w-margin-line-280);
  if(inout>0){
    c.save();c.globalAlpha=inout;
    const y=v?258:391;
    const x=margin+(1-inout)*27;
    const mw=v?spare:536;
    label(c,o.project || "AE 系列机柜",x,y,v?67:70,ink,mw,true);
    label(c,p.hand+"     /     "+p.material,x,y+(v?85:95),v?39:35,accent,mw);
    label(c,p.dims,x,y+(v?149:169),v?37:33,soft,mw);
    if(outro && o.contact && !v)label(c,o.contact,x,y+287,31,ink,mw);
    c.restore();
  }
  if(labels>0){
    c.save();c.globalAlpha=labels;
    const cols=v?2:view.legend.length;
    view.legend.forEach(({name},i)=>{
      label(c,(i+1)+"  "+name,margin+spare/cols*(i%cols),v?1435+Math.floor(i/cols)*50:931,
        v?32:24,accent,spare/cols-12,true);
    });
    c.restore();
  }
  const bar=h-(v?91:56);
  if(o.subtitles){
    c.save();c.globalAlpha=sub;
    const tag=chapter===0 && t<3 ? "产品概览" : captions[chapter];
    const info=[o.highlights.join("   ·   "),p.dims,p.hand,
      p.legend.some(l=>l.layer==="inner")?"内门与装配空间":"门板与装配空间","主要组件分层展示",
      v && o.contact?o.contact:o.highlights.join("   ·   ")][chapter];
    label(c,tag,margin,bar-(v?123:54)+(1-sub)*10,v?49:37,ink,540,true);
    if(info)label(c,info,v?margin:margin+221,bar-(v?57:53),v?34:29,soft,v?spare:1000);
    c.restore();
  }else if(v && outro && o.contact) label(c,o.contact,margin,bar-81,38,ink,spare);
  c.fillStyle="#bcdae0";c.fillRect(margin,bar,spare,3);
  c.fillStyle=accent;c.fillRect(margin,bar,spare*t/30,4);
  label(c,p.incomplete?"部分附件未展示 · 以确认图纸为准":"选型示意 · 以确认图纸为准",
    w-margin,v?h-41:bar-48,v?23:22,soft,479,false,true);
  c.restore();
}
export async function movie(view:Showcase,b:Brief,changed:(frame:number,total:number,caption:string)=>void,
  signal:AbortSignal) {
  const {duration,vertical}=b.options;
  const target=document.createElement("canvas");
  const width=target.width=vertical?1080:1920,height=target.height=vertical?1920:1080;
  const c=target.getContext("2d",{alpha:false,willReadFrequently:true});
  if(!c)throw new Error("本机无法创建视频画布。");
  const fps=30,total=duration*fps;
  let encoder:Encoder|undefined;
  const cancel=()=>{const old=encoder;encoder=undefined;old?.delete();};
  try{
    encoder=await createH264MP4WorkerEncoder({width,height,frameRate:fps,workers:Math.max(1,Math.min(3,
      (navigator.hardwareConcurrency || 4)-1)),maxQueuedFrames:14,groupOfPictures:12,speed:6,
      quantizationParameter:20,colorSpace:"bt709",backend:"wasm"}) as Encoder;
    signal.addEventListener("abort",cancel,{once:true});
    for(let i=0;i<total;i++){
      signal.throwIfAborted();
      const t=30*i/total;
      paintMovie(c,view,b,t);
      await encoder.addFrame(target);
      if(!(i%3)){
        changed(i+1,total,captions[sceneIndex(t)]);
        await tick();
      }
    }
    signal.throwIfAborted();
    changed(total,total,"封装视频");
    const bytes=await encoder.finalize();
    if(!bytes?.byteLength)throw new Error("视频封装未完成。");
    return new Blob([bytes.slice().buffer],{type:"video/mp4"});
  }finally{
    signal.removeEventListener("abort",cancel);cancel();target.width=target.height=1;
  }
}

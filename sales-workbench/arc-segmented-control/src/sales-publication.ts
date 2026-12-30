import { PDFDocument, TextRenderingMode, setTextRenderingMode } from "pdf-lib";
import { productionFont } from "./production-font";
import { diagram, hero, measured, opened, type Showcase } from "./sales-showcase";
import { notice, type Brief } from "./sales-customer";

export const pages=["产品概览","开门视图","装配分解","规格尺寸"];
const chapters=["PRODUCT","INTERIOR","ASSEMBLY","DIMENSIONS"];
const ink="#153747", muted="#526f7f", teal="#006876", hair="#d3e2e7";
export const serif='"Noto Serif SC","Noto Serif CJK SC","Songti SC","SimSun",serif';
export const sans='"Segoe UI","Microsoft YaHei",sans-serif';
type Pen=CanvasRenderingContext2D;
export function font(px:number,bold=false,heading=false){
  return (bold?(heading?650:600):450)+" "+px+"px "+(heading?serif:sans);
}
export function backdrop(c:Pen,x:number,y:number,w:number,h:number) {
  const g=c.createLinearGradient(x,y,x+w*.24,y+h);
  g.addColorStop(0,"#e7f2f5");g.addColorStop(.47,"#f7fbfc");g.addColorStop(1,"#d9e9ee");
  c.fillStyle=g;c.fillRect(x,y,w,h);
  const light=c.createRadialGradient(x+w*.39,y+h*.38,0,x+w*.39,y+h*.38,h*.68);
  light.addColorStop(0,"#ffffffee");light.addColorStop(1,"#ffffff00");
  c.fillStyle=light;c.fillRect(x,y,w,h);
}
export function mark(c:Pen,b:Brief,x:number,y:number,w:number){
  const logo=b.logo;
  if(logo)c.drawImage(logo,x,y-w*.5*logo.height/logo.width,w,w*logo.height/logo.width);
}
export function jpeg(c:HTMLCanvasElement,q=.935) {
  return new Promise<Blob>((ok,no)=>c.toBlob(b=>b?ok(b):no(new Error("无法生成方案图片。")),"image/jpeg",q));
}
export function tick(){return new Promise<void>(r=>window.setTimeout(r,0));}

type Label={x:number;y:number;size:number;width:number;bold:boolean;value:string};
// The video frame and the page proof use the same lens and real installed pose.
// A4 pages are composed independently of the browser zoom, sidebar and window size.
export function pageArt(view:Showcase,b:Brief,index:number,width=2160) {
  const {item:p,options:o}=b, W=900, H=1273;
  const canvas=document.createElement("canvas");
  canvas.width=width;canvas.height=Math.round(width*H/W);
  const c=canvas.getContext("2d",{alpha:false})!;
  c.scale(width/W,width/W);
  c.fillStyle="white";c.fillRect(0,0,W,H);
  const labels:Label[]=[];
  function text(value:string,x:number,y:number,size:number,color=ink,bold=false,max=775,right=false,heading=false) {
    if(!value)return;
    c.font=font(size,bold,heading);
    size=Math.min(size,max*size/Math.max(1,c.measureText(value).width));
    c.font=font(size,bold,heading);c.fillStyle=color;c.textBaseline="middle";
    const width=Math.min(max,c.measureText(value).width);
    if(right)x-=width;
    c.fillText(value,x,y,max);labels.push({x,y,size,width,bold,value});
  }
  function rect(x:number,y:number,w:number,h:number,color=hair) { c.fillStyle=color;c.fillRect(x,y,w,h); }
  const title=o.project || "AE 系列机柜";
  rect(0,0,W,7,teal);
  mark(c,b,56,63,92);
  text("产品方案书",b.logo?172:56,62,21,ink,true,180,false,true);
  text(p.model+"     /     "+b.version+"     /     "+b.date,844,63,16,muted,false,406,true);
  rect(56,108,788,1.5);
  text("0"+(index+1)+"     /     "+chapters[index],56,150,16,teal,true);
  if(o.customer)text(o.customer,844,150,19,muted,false,549,true);
  text(index===0?title:pages[index],56,211,index===0?48:44,ink,true,766,false,true);
  const caption=[
    p.model+"    ·    "+p.hand+"    /    "+p.dims,
    p.hand+"    /    "+(p.legend.some(l=>l.layer==="inner")?"内门与装配关系":"门板与柜内空间"),
    "由外向内分层展示，编号对应下方组件。",
    "宽 × 高 × 深     /     单位 mm"
  ][index];
  text(caption,57,267,21,muted,false);
  const y=309,h=index===0?635:index===3?565:582;
  c.save();c.beginPath();c.roundRect(44,y,812,h,18);c.clip();
  backdrop(c,44,y,812,h);
  view.draw(c,52,y+8,796,h-16,[hero,opened,diagram,measured][index]);
  c.restore();
  const lower=y+h+50;
  function valueBlock(x:number,y:number,label:string,value:string,max:number){
    text(label,x,y,17,muted,false,max);
    text(value||"—",x,y+37,24,ink,true,max);
  }
  if(index===0){
    valueBlock(56,lower,"柜体材质",p.material,270);
    valueBlock(375,lower,"箱体料厚",p.gauge,165);
    valueBlock(588,lower,"柜门形式",p.hand,244);
    text(o.highlights.length?"重点配置     "+o.highlights.join("   ·   "):"AE 系列     /     "+p.hand,56,lower+112,20,teal,true);
  }else if(index===1){
    text("柜体配置",56,lower,25,ink,true,300,false,true);
    const entries=[...new Set([...o.highlights,...p.features])].slice(0,6);
    entries.forEach((v,i)=>{
      const x=56+(i%3)*266,y=lower+44+Math.floor(i/3)*61;
      rect(x,y-1,246,1);rect(x,y+22,6,6,teal);text(v,x+17,y+25,19,ink,false,219);
    });
    text("请结合安装位置核对开门方向、柜前空间和设备布局。",56,lower+190,17,muted);
  }else if(index===2){
    view.legend.forEach((v,i)=>{
      const x=56+i%2*414,y=lower+Math.floor(i/2)*51;
      text("0"+(i+1),x,y,17,teal,true);text(v.name,x+44,y,21,ink,true,229);
      text(v.count,x+363,y,19,muted,false,82,true);rect(x,y+24,363,1);
    });
    text("按单台主要组件展示，随件五金归入所属组件。",56,lower+201,16,muted);
  }else {
    const specs=[["外形尺寸",p.dims],["柜门形式",p.hand],["柜体材质",p.material],["箱体料厚",p.gauge],
      ["表面处理",p.finish],["色号",p.color]].filter(r=>r[1]);
    specs.forEach(([k,v],i)=>{
      const top=lower+i*39;
      text(k,56,top,18,muted);text(v,844,top,20,ink,true,578,true);rect(56,top+19,788,1);
    });
  }
  rect(56,1167,788,1.5);
  text(notice(p),56,1197,16,p.incomplete?teal:muted);
  text(o.contact || (index===0?"AE 系列机柜":title),56,1234,18,teal,true,604);
  text("0"+(index+1)+"     /     04",844,1234,16,muted,true,131,true);
  return {canvas,labels};
}

export async function proposal(view:Showcase,b:Brief,report:(n:number)=>void,signal:AbortSignal) {
  const pdf=await PDFDocument.create(), embedded=productionFont(pdf);
  pdf.setTitle("AE 系列机柜产品方案书 · "+b.version);
  const thumbs:Blob[]=[];
  for(let index=0;index<4;index++){
    signal.throwIfAborted();
    const {canvas,labels}=pageArt(view,b,index);
    const thumb=document.createElement("canvas");
    try{
      const jpg=await jpeg(canvas);
      const page=pdf.addPage([595.28,841.89]);
      const img=await pdf.embedJpg(await jpg.arrayBuffer());
      // The visible typography is identical to the proof. Add a Unicode text
      // layer for PDF search and copy, with no hidden internal document fields.
      page.pushOperators(setTextRenderingMode(TextRenderingMode.Invisible));
      const unit=page.getWidth()/900;
      for(const t of labels)embedded.text(page,t.value,(t.x+t.width/2)*unit,page.getHeight()-t.y*unit,
        t.size*unit,t.width*unit,t.bold);
      // Some readers paint Type 3 glyphs even in invisible mode. Lay the
      // opaque artwork over the search layer to avoid duplicate strokes.
      page.drawImage(img,{x:0,y:0,width:page.getWidth(),height:page.getHeight()});
      thumb.width=810;thumb.height=1146;
      thumb.getContext("2d")!.drawImage(canvas,0,0,810,1146);
      thumbs.push(await jpeg(thumb,.87));report(index+1);
    }finally {canvas.width=canvas.height=thumb.width=thumb.height=1;}
    await tick();
  }
  embedded.finish();
  const bytes=await pdf.save();
  return {file:new Blob([bytes.slice().buffer],{type:"application/pdf"}),thumbs};
}

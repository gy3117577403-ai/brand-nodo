import {useEffect, useRef, useState} from "react";
import {Paperclip, ImagePlus, Undo2, Download, X, MonitorUp} from "lucide-react";
import {Dialog, DialogContent} from "./arc/dialog/dialog";
import Button from "./arc/button/button";

export type Asset={id:string;name:string;mime:string};
export type Upload={name:string;data:string};
export type Retrieve=(asset:Asset)=>Promise<string>;

function read(file:Blob){
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(",")[1]);
    reader.onerror=()=>reject(new Error("文件读取失败"));
    reader.readAsDataURL(file);
  });
}
const imageMime=(f:Upload)=>f.data.startsWith("iVBOR")?"png":f.data.startsWith("UklGR")?"webp":"jpeg";
const preview=(f:Upload)=>"data:image/"+imageMime(f)+";base64,"+f.data;

type Point={x:number;y:number};
type Mark={from:Point;to:Point;tool:string};
function Editor({url,save,close}:{url:string;save:(f:Upload)=>void;close:()=>void}){
  const [tool,pick]=useState("方框");
  const [marks,change]=useState<Mark[]>([]);
  const [draft,drag]=useState<Mark>();
  const canvas=useRef<HTMLCanvasElement>(null);
  const [img,loaded]=useState<HTMLImageElement>();
  const [error,warn]=useState("");
  useEffect(()=>{
    const image=new Image();
    image.onload=()=>loaded(image);
    image.onerror=()=>warn("无法打开截图");
    image.src=url;
  },[url]);
  useEffect(()=>{
    const el=canvas.current,ctx=el?.getContext("2d");
    if(!ctx||!el||!img)return;
    const scale=Math.min(1,2560/Math.max(img.width,img.height));
    el.width=img.width*scale;el.height=img.height*scale;
    ctx.drawImage(img,0,0,el.width,el.height);
    ctx.strokeStyle=ctx.fillStyle="#e32637";ctx.lineWidth=Math.max(3,el.width/360);
    ctx.lineJoin=ctx.lineCap="round";
    let num=0;
    for(const m of draft?[...marks,draft]:marks){
      const {x,y}=m.from,dx=m.to.x-x,dy=m.to.y-y;
      ctx.beginPath();
      if(m.tool==="方框")ctx.rect(x,y,dx,dy);
      if(m.tool==="椭圆")ctx.ellipse(x+dx/2,y+dy/2,Math.abs(dx)/2,Math.abs(dy)/2,0,0,Math.PI*2);
      if(m.tool==="箭头"){
        const a=Math.atan2(dy,dx),l=ctx.lineWidth*4;
        ctx.moveTo(x,y);ctx.lineTo(x+dx,y+dy);
        for(const d of [-.5,.5]){
          ctx.moveTo(x+dx,y+dy);ctx.lineTo(x+dx-l*Math.cos(a+d),y+dy-l*Math.sin(a+d));
        }
      }
      if(m.tool==="编号"){
        const r=ctx.lineWidth*4;
        ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();ctx.save();ctx.fillStyle="white";
        ctx.font="bold "+r*1.25+"px sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";
        ctx.fillText(String(++num),x,y);ctx.restore();
      }else ctx.stroke();
    }
  },[marks,draft,img]);
  function pos(e:React.PointerEvent<HTMLCanvasElement>){
    const el=e.currentTarget,r=el.getBoundingClientRect();
    return {x:(e.clientX-r.left)*el.width/r.width,y:(e.clientY-r.top)*el.height/r.height};
  }
  return <Dialog open onOpenChange={v=>!v&&close()}>
    <DialogContent title="截图批注" className="arc-workbench-theme rc-modal rq-viewer" aria-describedby={undefined} closeLabel="关闭批注">
      <div className="rq">
        <div className="rq-row">{["方框","箭头","椭圆","编号"].map(t=>
          <button type="button" className="rq-btn" key={t} aria-pressed={tool===t} onClick={()=>pick(t)}>{t}</button>)}
          <button className="rq-btn" type="button" disabled={!marks.length} onClick={()=>change(marks.slice(0,-1))}><Undo2 size={15}/>撤销</button>
          <Button size="sm" disabled={!img||!marks.length} onClick={()=>{
            const data=canvas.current!.toDataURL("image/jpeg",.93).split(",")[1];
            save({name:"批注.jpg",data});close();
          }}>保存批注</Button></div>
        {error}<canvas ref={canvas} className="rq-canvas" onPointerDown={e=>{
          e.currentTarget.setPointerCapture(e.pointerId);drag({tool,from:pos(e),to:pos(e)});
        }} onPointerMove={e=>draft&&drag({...draft,to:pos(e)})} onPointerCancel={()=>drag(undefined)}
          onPointerUp={e=>{if(draft)change([...marks,{...draft,to:pos(e)}]);drag(undefined);}}/>
      </div>
    </DialogContent></Dialog>;
}

export function Uploader({files,set,editUrl,clear,compact}:{compact?:boolean;files:Upload[];set:(items:Upload[])=>void;editUrl?:string;clear?:()=>void}){
  const [index,pick]=useState(-1);
  const [error,warn]=useState("");
  const input=useRef<HTMLInputElement>(null);
  const latest=useRef(files);latest.current=files;
  function update(next:Upload[]){
    if(next.length>6||next.reduce((sum,f)=>sum+f.data.length*.75,0)>8388610){
      warn("单次最多 6 个附件，合计 8 MB。");return;
    }
    warn("");set(next);
  }
  async function add(items:File[]){
    if(items.length+latest.current.length>6||items.reduce((s,f)=>s+f.size,0)>8388608)
      return warn("单次最多 6 个附件，合计 8 MB。");
    try{
      const added=await Promise.all(items.map(async f=>{
        if(!/\.(jpeg|jpg|png|webp|pdf|xlsx)$/i.test(f.name))throw Error("支持 PNG、JPEG、WebP、PDF 和 XLSX。");
        return {name:f.name,data:await read(f)};
      }));
      update([...latest.current,...added]);
    }catch(e){warn(String(e));}
  }
  useEffect(()=>{
    const paste=(e:ClipboardEvent)=>{
      const items=Array.from(e.clipboardData?.files||[]);
      if(items.length&&index<0&&!editUrl){e.preventDefault();void add(items);}
    };
    document.addEventListener("paste",paste);
    return ()=>document.removeEventListener("paste",paste);
  });
  async function capture(){
    let stream:MediaStream|undefined;
    try{
      stream=await navigator.mediaDevices.getDisplayMedia({video:true});
      const video=document.createElement("video");video.srcObject=stream;await video.play();
      const c=document.createElement("canvas");c.width=video.videoWidth;c.height=video.videoHeight;
      c.getContext("2d")!.drawImage(video,0,0);
      update([...files,{name:"截图.png",data:c.toDataURL().split(",")[1]}]);
    }catch{warn("未获取屏幕，可用 Win + Shift + S 截图后粘贴。");}
    finally{stream?.getTracks().forEach(t=>t.stop());}
  }
  return <div className="rq-files" onDrop={e=>{e.preventDefault();void add([...e.dataTransfer.files]);}}
    onDragOver={e=>e.preventDefault()}>
    <input ref={input} type="file" aria-label="选择附件" hidden multiple accept=".jpg,.jpeg,.png,.webp,.pdf,.xlsx"
      onChange={e=>{void add([...(e.target.files||[])]);e.target.value="";}}/>
    <button type="button" className="rq-btn" onClick={()=>input.current?.click()}><ImagePlus size={16}/>上传截图或附件</button>
    {navigator.mediaDevices?.getDisplayMedia!==undefined&&<button className="rq-btn" type="button" onClick={capture}><MonitorUp size={15}/>截屏</button>}
    <small>{compact?"Ctrl + V · 8 MB":"拖入或 Ctrl + V 粘贴 · 合计 8 MB"}</small>
    {files.map((f,i)=><span className="rq-file" key={i}>
      {/\.(pdf|xlsx)$/i.test(f.name)?f.name:<button type="button" className="rq-btn" onClick={()=>pick(i)}>
        <img src={preview(f)} alt={f.name}/>批注</button>}
      <button type="button" className="rq-btn" aria-label="移除附件" onClick={()=>update(files.filter((_,j)=>i!==j))}><X size={14}/></button>
    </span>)}
    {error&&<span role="alert">{error}</span>}
    {(index>=0||editUrl)&&<Editor url={editUrl||preview(files[index])} close={()=>{pick(-1);clear?.();}}
      save={f=>update(index<0?[...files,f]:files.map((v,i)=>i===index?f:v))}/>}
  </div>;
}

export function Attachment({file,get,open}:{file:Asset;get:Retrieve;open:(f:Asset)=>void}){
  const image=file.mime.startsWith("image/");
  const [url,set]=useState("");
  const [error,warn]=useState("");
  useEffect(()=>{
    if(image) get(file).then(set).catch(()=>warn("图片读取失败"));
  },[file.id,get,image]);
  return <button className="rq-btn" type="button" onClick={async()=>{
    try{
      if(image)return open(file);
      const a=document.createElement("a");a.href=await get(file);a.download=file.name;a.click();
    }catch{warn("附件不可用");}
  }}>{image?<img src={url||undefined} alt={file.name}/>:<><Paperclip size={15}/>{file.name}<Download size={15}/></>}{error}</button>;
}

export function Compare({images,initial,get,close,mark}:{images:Asset[];initial:Asset;get:Retrieve;close:()=>void;mark?:(url:string)=>void}){
  const [a,left]=useState(initial.id),[b,right]=useState("");
  const [urls,store]=useState<Record<string,string>>({});
  const [error,warn]=useState("");
  useEffect(()=>{
    images.filter(f=>f.id===a||f.id===b).forEach(f=>get(f).then(u=>store(old=>({...old,[f.id]:u}))).catch(()=>warn("图片加载失败")));
  },[a,b,get,images]);
  return <Dialog open onOpenChange={v=>!v&&close()}><DialogContent title={b?"前后对比":"查看截图"} closeLabel="关闭预览"
    aria-describedby={undefined} className="arc-workbench-theme rc-modal rq-viewer"><div className="rq">
    <div className="rq-row">{[a,b].map((id,i)=><select key={i} aria-label={i?"对比截图":"原截图"} value={id} onChange={e=>(i?right:left)(e.target.value)}>
      {!!i&&<option value="">选择对比截图</option>}{images.map((f,j)=><option key={f.id} value={f.id}>{j+1} · {f.name}</option>)}
    </select>)}
    {mark&&<Button size="sm" disabled={!urls[a]} onClick={()=>{mark(urls[a]);close();}}>批注回复</Button>}</div>
    {error}<div className="rq-compare">{[a,b].map((id,i)=>id&&<img key={i} src={urls[id]} alt={i?"修改后":"修改前"}/>)}</div>
  </div></DialogContent></Dialog>;
}

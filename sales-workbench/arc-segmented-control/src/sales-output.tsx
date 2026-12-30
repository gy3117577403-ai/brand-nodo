import {useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {X,Image as Photo,Play,Film,FileText,MessageCircle,Pause,Download,Clipboard,
  QrCode,Share2,Package,Check,ChevronLeft,ChevronRight,RotateCcw,ArrowRight,LoaderCircle,Layers,AlertCircle,Info} from "lucide-react";
import {Exhibit} from "./sales-exhibit";
import {ImagePane} from "./sales-share";
import type {SalesModel} from "./sales-scene";
import {deliver,bundle,loadLogo,type Snapshot} from "./sales-images";
import {type SalesSource,type Settings,type Brief,initialSettings,cardKey,scopeOf,fileName,wechat} from "./sales-customer";
import {useProgress,keepSettings,savedSettings,selectPackage,materials,restoreMedia,readyFonts,
  makePackage,cancelPackage,type Format} from "./sales-packages";
import {pages,pageArt} from "./sales-publication";
import {paintMovie,codecLicense} from "./sales-movie";
import "./sales-output.css";

const tabs=[["高清图片",Photo],["演示视频",Film],["PDF 方案书",FileText],["微信发送",MessageCircle],["在线分享",QrCode]] as const;
type Props={model:SalesModel;capture:Snapshot;source:SalesSource;close:()=>void};
const size=(blob:Blob)=>(blob.size/1048576).toFixed(1)+" MB";
function useBlob(blob?:Blob){
  const [result,put]=useState<{url:string;blob:Blob}>();
  useEffect(()=>{
    if(!blob)return;
    const url=URL.createObjectURL(blob);put({blob,url});
    return ()=>URL.revokeObjectURL(url);
  },[blob]);
  return result?.blob===blob?result?.url:undefined;
}
export function ExportStatus({actor,quote,line}:{actor:string;quote:string;line:string}) {
  const job=useProgress();
  if(job?.scope===JSON.stringify([actor,quote,line]) && job.state==="working")return <>生成中 {job.percent}%</>;
  return <>分享给客户</>;
}

function Proof({studio,brief,book,index}:{studio:SalesSource["studio"];brief:Brief;book:boolean;index:number}){
  const frame=useRef<HTMLCanvasElement>(null);
  const [playing,play]=useState(false),[end,finish]=useState(false),[error,fail]=useState("");
  const [waiting,wait]=useState(true);
  const [retry,again]=useState(0);
  const clock=useRef(0), running=useRef(false),step=useRef<()=>void>(()=>{});
  const settings=JSON.stringify(brief);
  useEffect(()=>{
    const canvas=frame.current!;
    let gone=false,id=0,view:ReturnType<typeof studio>|undefined;
    clock.current=0;running.current=false;play(false);finish(false);fail("");wait(true);
    const timer=window.setTimeout(async()=>{
      try{
        const [logo]=await Promise.all([brief.options.brand?loadLogo():undefined,readyFonts()]);
        if(gone)return;
        view=studio();
        const b={...brief,logo};
        const pen=canvas.getContext("2d",{alpha:false})!;
        if(book){
          const page=pageArt(view,b,index,810).canvas;
          canvas.width=page.width;canvas.height=page.height;pen.drawImage(page,0,0);
          page.width=page.height=1;view.dispose();view=undefined;
        }else{
          canvas.width=b.options.vertical?504:896;canvas.height=b.options.vertical?896:504;
          const length=b.options.duration*1000;
          let since=0;
          const render=(time:number)=>{
            if(gone || !view)return;
            if(!running.current){since=0;return;}
            if(!since || time-since>=1000/25){
              if(since)clock.current+=Math.min(200,time-since);
              since=time;
              paintMovie(pen,view,b,30*Math.min(clock.current/length,.9999));
              if(clock.current>=length){finish(true);play(false);running.current=false;clock.current=0;return;}
            }
            id=requestAnimationFrame(render);
          };
          paintMovie(pen,view,b,0);
          step.current=()=>{
            cancelAnimationFrame(id);since=0;
            if(running.current)id=requestAnimationFrame(render);
          };
        }
        wait(false);
      }catch{if(!gone){wait(false);fail("预览暂不可用");}}
    },160);
    return ()=>{gone=true;clearTimeout(timer);cancelAnimationFrame(id);view?.dispose();};
  },[settings,studio,book,index,retry]);
  return <>
    <canvas ref={frame} aria-label={book?pages[index]:"演示视频预览"} hidden={waiting||!!error}/>
    {waiting?<LoaderCircle className="ss-wait"/>:error?<button onClick={()=>again(v=>v+1)}>{error} · 重试</button>:
      !book&&<button className="so-play" onClick={()=>{
        running.current=!playing;play(!playing);finish(false);step.current();
      }}>{playing?<Pause/>:end?<RotateCcw/>:<Play/>}{playing?"暂停":end?"重新播放":"预览演示"}</button>}
  </>;
}

function filesFor(b:Brief,m:ReturnType<typeof materials>){
  const name=fileName(b),files:File[]=[];
  if(m.video)files.push(new File([m.video],name+"_产品演示.mp4",{type:"video/mp4"}));
  if(m.pdf)files.push(new File([m.pdf.file],name+"_产品方案书.pdf",{type:"application/pdf"}));
  return files;
}
function Dispatch({brief,media,report,input,change}:{brief:Brief;input?:string;change:(s?:string)=>void;media:ReturnType<typeof materials>;report:(s:string)=>void}){
  const {video,pdf}=media;
  const [packing,pack]=useState(false);
  const ref=useRef<HTMLTextAreaElement>(null);
  const files=useMemo(()=>filesFor(brief,media),[video,pdf,JSON.stringify(brief)]);
  const text=wechat(brief,!!video || !pdf,!!pdf || !video);
  const edit=input??text;
  const native=files.length>0 && !!navigator.share && !!navigator.canShare?.({files});
  async function copy(){
    const el=ref.current!;
    try{
      if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(edit);
      else {el.focus();el.select();if(!document.execCommand("copy"))throw Error();}
      report("文案已复制，可粘贴到微信。");
    }catch{el.focus();el.select();report("已选中文案，请按 Ctrl+C 或长按复制。");}
  }
  async function zip(){
    pack(true);
    try{
      const entries:Record<string,Blob>={};
      for(const f of files)entries[f.name]=f;
      entries["微信文案.txt"]=new Blob(["\uFEFF"+edit],{type:"text/plain;charset=utf-8"});
      deliver(await bundle(entries),fileName(brief)+"_客户资料.zip");
      report("已发起下载，压缩包内含视频、方案书和文案。");
    }catch{report("打包失败，请分别下载文件。");}finally{pack(false);}
  }
  return <div className="so-send">
    <div className="so-send-head"><div><small>{brief.item.model}　/　{brief.version}</small><h3>发给客户</h3></div>
      {native&&<button onClick={async()=>{
        try{await navigator.share({files,text:edit});}
        catch(e){if((e as Error).name!=="AbortError")report("设备暂不支持，请先下载文件。");}
      }}><Share2/>系统分享</button>}</div>
    {(["video","pdf"] as const).map(key=>{
      const isBook=key==="pdf",f=isBook?pdf?.file:video;
      return <div className="so-file" key={key}><i>{isBook?<FileText/>:<Film/>}</i>
        <div><strong>{isBook?"机柜产品方案书":"机柜演示视频"}</strong>
          <small>{isBook?"PDF · 4 页":"MP4 · "+brief.options.duration+" 秒"}　{f?size(f):"待生成"}</small></div>
        <button disabled={!f} onClick={()=>f&&deliver(f,fileName(brief)+(isBook?"_产品方案书.pdf":"_产品演示.mp4"))}><Download/>下载</button>
      </div>;
    })}
    <div className="so-wechat"><strong>微信文案</strong><button onClick={()=>change(undefined)} disabled={edit===text}>还原</button>
      <button onClick={copy} disabled={!edit.trim()}><Clipboard/>复制文案</button></div>
    <textarea ref={ref} aria-label="微信文案" value={edit} onChange={e=>change(e.target.value)} maxLength={850}/>
    <div className="so-wechat"><small>下载后将文件拖入微信，粘贴文案即可。</small>
      {pdf&&video&&<button disabled={packing} onClick={zip}><Package/>{packing?"打包中":"打包下载"}</button>}</div>
  </div>;
}

export function SalesShare({model,capture,source,close}:Props) {
  const modal=useRef<HTMLDialogElement>(null);
  const scope=scopeOf(source);
  const [draft,update]=useState<Settings>(()=>savedSettings(scope)??initialSettings(source,model));
  const [custom,write]=useState<{key:string;text?:string}>();
  const [index,turn]=useState(0),[info,say]=useState("");
  const progress=useProgress();
  const selected=selectPackage(source,model,draft);
  const {brief,key,videoKey,pdfKey}=selected,{item,options}=brief;
  const media=materials(selected);
  const mine=progress?.scope===scope&&progress.key===key;
  const running=progress?.state==="working";
  const [tab,choose]=useState(()=>mine?3:0);
  const [remember,rememberCard]=useState(()=>{
    try{return !!source.actor&&!!localStorage.getItem(cardKey(source));}catch{return false;}
  });
  const ready=!!media.video&&!!media.pdf;
  const videoUrl=useBlob(media.video),thumb=useBlob(media.pdf?.thumbs[index]);
  const isBook=tab===2;
  const file=isBook?media.pdf?.file:media.video;
  useLayoutEffect(()=>{
    const el=modal.current!;el.showModal();
    return ()=>el.close();
  },[]);
  useEffect(()=>{void restoreMedia(selected);},[pdfKey,videoKey]);
  function select(n:number){choose(n);say("");}
  function set(patch:Partial<Settings>){
    const v={...draft,...patch};keepSettings(scope,v);update(v);say("");
  }
  function saveCard(value:boolean){
    rememberCard(value);
    try{
      if(value)localStorage.setItem(cardKey(source),JSON.stringify({name:draft.name.trim(),phone:draft.phone.trim()}));
      else localStorage.removeItem(cardKey(source));
    }catch{rememberCard(false);say("此浏览器无法保存名片，本次仍可填写。");}
  }
  function start(format:Format){
    say("");
    if(remember && draft.card)saveCard(true);
    if(format==="both")select(3);
    if(!running && !(format==="both"&&ready))void makePackage(selected,source,format);
  }
  const packageButton=<button type="button" className="so-primary" data-primary disabled={running&&!mine}
    onClick={()=>start("both")}>{running&&mine?<><LoaderCircle className="ss-wait"/>{progress.percent}%</>:ready?
      <>查看整套资料<ArrowRight/></>:<><Layers/>一键生成整套</>}</button>;
  function toggle(field:"brand"|"subtitles"|"client"|"card",label:string){
    return <button role="switch" aria-checked={draft[field]} onClick={()=>set({[field]:!draft[field]})}>
      <span>{label}</span><i aria-hidden="true"/></button>;
  }
  const note=info || (running?(mine?"可收起面板继续选型，请保留本页。":"其他配置正在生成，请稍候。"):
    mine&&progress.state!=="ready"?progress.stage:item.incomplete?"部分附件未展示，文件中已注明。":
    ready?"当前版本已就绪，可直接下载。":"仅包含展示参数及勾选的对外信息，不含价格。");
  return <dialog ref={modal} className="ss-window sp-ui so-panel" aria-labelledby="sales-share-title" data-page={tab}
    onCancel={e=>{e.preventDefault();close();}} onClick={e=>{
      if(e.target===modal.current){
        const r=modal.current.getBoundingClientRect();
        if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();
      }
    }}>
    <div className="ss-bar"><strong id="sales-share-title">分享给客户</strong>
      <small>{item.model} · {brief.version}</small>
      <button aria-label={running&&mine?"收起分享面板":"关闭分享面板"} onClick={close}><X/></button>
    </div>
    <div className="so-tabs" role="group" aria-label="分享内容">{tabs.map(([label,Icon],i)=>
      <button key={label} aria-pressed={tab===i} onClick={()=>select(i)}><Icon/>{label}
        {i===3&&ready&&<Check/>}</button>)}</div>
    {tab===0?<ImagePane model={model} capture={capture} packageButton={packageButton}/>:tab===4?
      <Exhibit key={scope+model.signature} source={source} model={model} done={close}/>:<>
      <div className="so-content">
        <div className="so-demo" key={tab}>
          {tab===3?<Dispatch key={key} brief={brief} media={media} report={say}
            input={custom?.key===key?custom.text:undefined} change={text=>write({key,text})}/>:<>
            <div className="so-proof" data-book={isBook}>
              {isBook&&thumb?<img src={thumb} alt={pages[index]}/>:
                !isBook&&videoUrl?<video playsInline muted controls preload="auto" src={videoUrl} aria-label="产品视频"/>:
                running&&mine?<div className="so-running"><LoaderCircle className="ss-wait"/>{progress.stage}　{progress.percent}%</div>:
                <Proof brief={brief} studio={source.studio} index={index} book={isBook}/>}
            </div>
            {isBook?<div className="so-paging">
              <button aria-label="上一页" disabled={!index} onClick={()=>turn(i=>i-1)}><ChevronLeft/></button>
              {pages.map((name,i)=><button key={name} aria-pressed={i===index} onClick={()=>turn(i)}>{i+1} {name}</button>)}
              <button aria-label="下一页" disabled={index===3} onClick={()=>turn(i=>i+1)}><ChevronRight/></button>
            </div>:<div className="so-detail"><b>MP4　·　{draft.vertical?"1080 × 1920":"1920 × 1080"}
              <button title="下载编码组件许可" aria-label="下载编码组件许可"
                onClick={()=>deliver(new Blob([codecLicense],{type:"text/plain;charset=utf-8"}),"H264-LICENSE.txt")}><Info/></button></b>
              <span>{draft.duration} 秒　/　30 帧　{file?size(file):"静音"}</span></div>}
          </>}
        </div>
        <fieldset disabled={running&&mine} className="so-settings ss-options">
          <section><strong>{item.model} · {item.hand}</strong><small>{item.dims}　{item.material}</small></section>
          {tab!==2&&<section><h4>演示时长</h4><div className="ss-size">{([15,30,45] as const).map((n,i)=>
            <button key={n} aria-pressed={draft.duration===n} onClick={()=>set({duration:n})}>{n}s {["速览","标准","详细"][i]}</button>)}</div>
            <div className="ss-size so-aspect">{[false,true].map((v,i)=>
              <button key={i} aria-pressed={draft.vertical===v} onClick={()=>set({vertical:v})}>{["横屏 16∶9","竖屏 9∶16"][i]}</button>)}</div>
          </section>}
          <section><h4>重点配置 <small>最多 3 项</small></h4><div className="so-chips">
            {item.features.map(f=>{
              const on=options.highlights.includes(f);
              return <button key={f} aria-pressed={on} disabled={!on&&options.highlights.length>=3}
                onClick={()=>set({highlights:on?options.highlights.filter(h=>h!==f):[...options.highlights,f]})}>
                {on&&<Check/>}{f}</button>;
            })}
          </div></section>
          <section className="sp-switches">
            {toggle("brand","企业标志")}{tab!==2&&toggle("subtitles","视频字幕")}
            {toggle("client","客户专属")}
            {draft.client&&<div className="so-inputs">
              <input aria-label="客户抬头" placeholder="客户抬头" value={draft.customer} maxLength={46} onChange={e=>set({customer:e.target.value})}/>
              <input aria-label="对外项目名称" placeholder="项目名称（选填）" value={draft.project} maxLength={32} onChange={e=>set({project:e.target.value})}/>
            </div>}
            {toggle("card","销售名片")}
            {draft.card&&<div className="so-inputs">
              <input aria-label="销售姓名" placeholder="对外姓名" value={draft.name} maxLength={18} onChange={e=>set({name:e.target.value})}/>
              <input aria-label="对外电话" placeholder="对外电话" inputMode="tel" value={draft.phone} maxLength={24} onChange={e=>set({phone:e.target.value})}/>
              {source.actor&&<label><input type="checkbox" checked={remember} onChange={e=>saveCard(e.target.checked)}/>在本机记住这张名片</label>}
            </div>}
          </section>
          <small>按当前柜体生成，版本号随本机选型变化。{item.incomplete?"部分附件未展示，请核对。":""}</small>
        </fieldset>
      </div>
      {mine&&running&&<div className="so-meter" role="progressbar" aria-label={progress.stage} aria-valuenow={progress.percent}>
        <div style={{width:progress.percent+"%"}}/></div>}
      <div className="ss-foot">
        <p role="status">{mine&&progress.state==="error"?<AlertCircle/>:<Check/>}{note}</p>
        {running&&mine?<><button onClick={cancelPackage}>取消生成</button>
          <button data-primary onClick={close}>收起 · {progress.percent}%</button></>:<>
          {tab!==3&&(file?<button onClick={()=>deliver(file,fileName(brief)+(isBook?"_产品方案书.pdf":"_产品演示.mp4"))}>
            <Download/>{isBook?"下载 PDF":"下载视频"}</button>:<button disabled={running} onClick={()=>start(isBook?"pdf":"video")}>
              {isBook?"生成 PDF":"生成视频"}</button>)}
          {tab===3&&ready?<button data-primary onClick={close}>完成</button>:packageButton}
        </>}
      </div>
    </>}
  </dialog>;
}

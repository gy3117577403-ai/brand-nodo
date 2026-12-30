import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronRight, Clipboard, Download, Image as ImageIcon, LoaderCircle, X } from "lucide-react";
import { backgrounds, bundle, deliver, rasterize, resolutions, shots, type Settings, type Shot, type Snapshot } from "./sales-images";
import type { SalesModel } from "./sales-scene";
import "./sales-share.css";

type Props = { model: SalesModel; capture: Snapshot; close: () => void };
const views=Object.keys(shots) as Shot[];
const backdrop=Object.keys(backgrounds) as Settings["paper"][];
const defaults:Settings={size:2560,paper:"glacier",title:true,brand:true,dimensions:false,contact:""};
const copyHint="请在预览图上右键选择「复制图片」，手机可长按保存。";
type Result = { options:Settings; view:Shot; blob:Blob; url:string };

// The panel lives inside the model's fullscreen tree. Only user-selected PNGs leave
// memory, and only through a clipboard action or a local download.
export function SalesShare({model,capture,close}:Props) {
  const dialog=useRef<HTMLDialogElement>(null);
  const photo=useRef<HTMLImageElement>(null);
  const alive=useRef(true);
  const [opts,set]=useState(defaults);
  const [selected,choose]=useState<Shot[]>(["exterior","spread"]);
  const [view,display]=useState<Shot>("exterior");
  const [image,publish]=useState<Result>();
  const [message,say]=useState("");
  const [busy,wait]=useState(false);
  const [phone,toggle]=useState(false);
  const [attempt,retry]=useState(0);
  const entry=image?.options===opts && image.view===view ? image : undefined;
  useLayoutEffect(()=>{
    const modal=dialog.current!;
    alive.current=true;
    modal.showModal();
    return ()=>{alive.current=false;modal.close();};
  },[]);
  useEffect(()=>{
    let ended=false, url="";
    say("");
    const timer=window.setTimeout(async()=>{
      try {
        const blob=await rasterize(capture,model,view,opts);
        if (ended) return;
        url=URL.createObjectURL(blob);
        publish({options:opts,view,blob,url});
      } catch(e) { if (!ended) say(e instanceof Error?e.message:"生成图片失败，请重试。"); }
    },175);
    return ()=>{ended=true;clearTimeout(timer);if(url)URL.revokeObjectURL(url);};
  },[opts,view,capture,model,attempt]);
  const change=(patch:Partial<Settings>)=>set(old=>({...old,...patch}));
  function pick(shot:Shot) {
    say("");
    if (selected.includes(shot)) {
      const next=selected.filter(s=>s!==shot);
      choose(next);
      if (view===shot && next.length) display(next[0]);
    } else { choose([...selected,shot]);display(shot); }
  }
  async function copy() {
    if (!entry || busy) return;
    if (!navigator.clipboard?.write || typeof ClipboardItem==="undefined") {
      // HTTP clients may only offer the browser's native rich selection copy.
      // Select the public raster alone, never the surrounding panel or quote.
      const selection=window.getSelection(), img=photo.current;
      if (!selection || !img?.naturalWidth) {say(copyHint);return;}
      const saved=Array.from({length:selection.rangeCount},(_,i)=>selection.getRangeAt(i).cloneRange());
      try {
        const range=document.createRange();
        range.selectNode(img);
        selection.removeAllRanges();
        selection.addRange(range);
        say(document.execCommand("copy")?"已使用浏览器复制。若无法粘贴，请右键复制图片。":copyHint);
      } catch {say(copyHint);}
      finally {selection.removeAllRanges();for(const r of saved)selection.addRange(r);}
      return;
    }
    wait(true);
    try {
      await navigator.clipboard.write([new ClipboardItem({"image/png":entry.blob})]);
      if (alive.current) say("已复制"+shots[view]+"图，可直接粘贴。");
    } catch { if(alive.current)say(copyHint); }
    finally { if(alive.current)wait(false); }
  }
  async function download() {
    if (!entry || busy || !selected.length) return;
    const {width,height,depth}=model.spec;
    const name=model.spec.model+"_"+width+"x"+height+"x"+depth;
    const out:Record<string,Blob>={};
    wait(true);
    try {
      for(const [i,key] of selected.entries()) {
        say("正在准备 "+(i+1)+" / "+selected.length+" · "+shots[key]);
        // Yield between captures, never mutate a disposed or switched scene.
        await new Promise<void>(r=>window.setTimeout(r,15));
        if(!alive.current)return;
        out[name+"_"+shots[key]+".png"]=key===view?entry.blob:await rasterize(capture,model,key,opts);
      }
      if(!alive.current)return;
      if(selected.length===1)deliver(Object.values(out)[0],Object.keys(out)[0]);
      else {
        say("正在打包图片…");
        const archive=await bundle(out);
        if(!alive.current)return;
        deliver(archive,name+"_产品展示.zip");
      }
      say(selected.length>1?"已发起下载 · ZIP 内含 "+selected.length+" 张 PNG":"已发起 PNG 下载");
    } catch(e) {if(alive.current)say(e instanceof Error?e.message:"导出失败，请降低清晰度后重试。");}
    finally {if(alive.current)wait(false);}
  }
  const titleId="sales-share-title";
  const hint=message || (model.missing.length ? "有 "+model.missing.length+" 项未完整展示，图片已注明，请核对后再转发。" :
    "仅生成产品图片，不含报价、客户资料或图纸批注。");
  return <dialog ref={dialog} className="ss-window sp-ui" aria-labelledby={titleId}
    onCancel={e=>{e.preventDefault();close();}} onClick={e=>{
      if(e.target===dialog.current) {
        const r=dialog.current!.getBoundingClientRect();
        if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) close();
      }
    }}>
    <div className="ss-bar">
      <strong id={titleId}>分享给客户</strong><small>{model.spec.model} · PNG</small>
      <button aria-label="关闭图片分享" onClick={close}><X/></button>
    </div>
    <div className="ss-main">
      <div className="ss-gallery">
        <div className="ss-frame" data-bg={opts.paper}>
          {entry?<img ref={photo} alt={shots[view]+"预览"} src={entry.url}/>:
            message?<button onClick={()=>retry(i=>i+1)}>重新生成</button>:<LoaderCircle className="ss-wait" aria-label="正在生成预览"/>}
        </div>
        <div className="ss-meta"><span>{shots[view]}{view==="sizes"?" · 含尺寸":""}</span>
          <small>{entry?opts.size+" px 长边 · "+(entry.blob.size/1048576).toFixed(2)+" MB":"正在准备"}</small>
        </div>
        <div className="ss-shots" role="group" aria-label="选择下载的图片，点击名称预览">
          {views.map(key=><div key={key} data-current={view===key} data-picked={selected.includes(key)}>
            <button role="checkbox" aria-checked={selected.includes(key)} aria-label={"下载"+shots[key]} disabled={busy} onClick={()=>pick(key)}>
              <span>{selected.includes(key)&&<Check/>}</span>
            </button>
            <button type="button" aria-pressed={view===key} aria-label={"预览"+shots[key]} disabled={busy} onClick={()=>{display(key);say("");}}>
              {shots[key]}{view===key&&<ChevronRight/>}
            </button>
          </div>)}
        </div>
      </div>
      <fieldset className="ss-options" disabled={busy}>
        <div><h4>背景</h4><div className="ss-paper">
          {backdrop.map(k=><button key={k} aria-pressed={opts.paper===k} onClick={()=>change({paper:k})}>
            <i data-bg={k}/>{backgrounds[k]}</button>)}
        </div></div>
        <div><h4>清晰度</h4><div className="ss-size">
          {resolutions.map(([size,label])=><button key={size} title={"长边 "+size+" px"} aria-pressed={opts.size===size} onClick={()=>change({size})}>{label}</button>)}
        </div></div>
        <div><h4>图片内容</h4><div className="sp-switches">
          {([["brand","企业标志"],["title","产品型号"],["dimensions","尺寸标注"],["contact","联系方式"]] as const).map(([key,label])=>{
            const fixed=key==="dimensions" && view==="sizes" && selected.length===1 && selected[0]==="sizes";
            const checked=key==="contact"?phone:fixed || !!opts[key];
            return <button key={key} role="switch" aria-checked={checked} disabled={fixed}
              onClick={()=>{if(key==="contact"){toggle(!phone);change({contact:""});}else change({[key]:!checked});}}>
              <span>{label}</span><i aria-hidden="true"/>
            </button>;
          })}
          {phone&&<input aria-label="图片上的联系方式" placeholder="输入对外联系方式" maxLength={36}
            value={opts.contact} onChange={e=>change({contact:e.target.value})}/>}
        </div></div>
      </fieldset>
    </div>
    <div className="ss-foot">
      <p role="status" data-notice={!!message || !!model.missing.length}><ImageIcon/>{hint}</p>
      <button onClick={copy} disabled={busy || !entry} title="复制当前预览的单张图片"><Clipboard/>复制图片</button>
      <button onClick={download} data-primary disabled={!selected.length || busy || !entry}><Download/>下载所选{selected.length?" · "+selected.length:""}</button>
    </div>
  </dialog>;
}

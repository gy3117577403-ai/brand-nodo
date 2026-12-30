import {useEffect,useRef,useState} from "react";
import {ChevronDown,Clipboard,Download,ExternalLink,Link2,LockKeyhole,RefreshCw,Smartphone,WifiOff} from "lucide-react";
import type {SalesModel} from "./sales-scene";
import type {SalesSource} from "./sales-customer";
import {mobileMesh} from "./sales-mobile-mesh";
import {manageExhibit} from "./selection-api";
import {deliver} from "./sales-images";
// @ts-expect-error Vendored, browser-only qrcode-generator ESM.
import qrcode,{qrLicense} from "./sales-qr.js";
import "./sales-exhibit.css";

type Share={id:string;url:string;created:number;until:number;protected:boolean;size:number[];door:number;state:"live"|"revoked"|"expired"};
type Status={network:"offline"|"office"|"public";links:Share[];selected?:string};
type Props={model:SalesModel;source:SalesSource;done:()=>void};
type Action="list"|"create"|"revoke"|"extend";
const when=(seconds:number)=>new Date(seconds*1000).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false});
const typeName=(x:Share)=>x.door===2?"双门":x.door===0?"左单门":"右单门";
const message=(e:unknown)=>e instanceof Error?e.message:"无法完成操作，请刷新记录。";
let template:Promise<string>|undefined;
function phone(quote:string,line:string){
  return template??=manageExhibit<{html:string}>(quote,line,{action:"preview"}).then(r=>{
    if(!r?.html)throw new Error("手机预览暂不可用。");
    return r.html;
  }).catch(err=>{template=undefined;throw err;});
}
function PhoneView({source,model}:Pick<Props,"source"|"model">){
  const [html,show]=useState(""),[error,say]=useState(""),[attempt,retry]=useState(0);
  useEffect(()=>{
    let stay=true;
    phone(source.quote,source.line).then(page=>{if(stay)show(page);},err=>{if(stay)say(message(err));});
    return ()=>{stay=false;};
  },[source.quote,source.line,attempt]);
  return <div className="sx-stage">
    <div className="sx-phone">
      {error?<span role="alert">{error}<button onClick={()=>{say("");show("");retry(n=>n+1);}}>重新载入</button></span>:html?
        <iframe sandbox="allow-scripts" referrerPolicy="no-referrer" title="手机三维展厅预览" srcDoc={html}
          onLoad={e=>{
            try{
              // Opaque sandbox, same viewer as the external site. Only the
              // public numeric mesh ever crosses this window boundary.
              e.currentTarget.contentWindow?.postMessage({type:"nodo-appearance",model:mobileMesh(model)},"*");
            }catch(err){say(message(err));}
          }}/>:<span role="status">正在准备手机画面…</span>}
    </div>
  </div>;
}
function QR({link,report}:{link:Share;report:(s:string)=>void}){
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const qr=qrcode(0,"M");
    qr.addData(link.url,"Byte");qr.make();
    const canvas=ref.current!,ctx=canvas.getContext("2d")!;
    const n=qr.getModuleCount(),scale=Math.ceil(720/(n+8));
    canvas.width=canvas.height=(n+8)*scale;
    ctx.fillStyle="white";ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle="#123543";
    for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(qr.isDark(y,x))
      ctx.fillRect((x+4)*scale,(y+4)*scale,scale,scale);
  },[link.url]);
  function save(){
    ref.current?.toBlob(b=>{
      if(b)deliver(b,"AE-"+(link.door===2?"双门":"单门")+"-展厅二维码.png");
      else report("图片生成失败，请复制链接。");
    },"image/png");
  }
  return <div className="sx-qr">
    <canvas ref={ref} role="img" aria-label="使用手机扫码进入当前分享"/>
    <div><strong>{typeName(link)} · {link.size.join(" × ")} mm</strong>
      <small>截至 {when(link.until)}{link.protected?" · 需访问码":""}</small>
      <button onClick={save}><Download/>保存二维码</button>
      <a href={link.url} target="_blank" rel="noreferrer noopener">查看<ExternalLink/></a>
    </div>
  </div>;
}
async function copy(text:string){
  try{await navigator.clipboard.writeText(text);return true;}catch{
    const field=document.createElement("textarea");
    field.style.cssText="position:fixed;left:0;top:0;opacity:0";
    field.value=text;
    const root=document.querySelector("dialog.so-panel[open]")||document.body;
    root.append(field);
    const prev=document.activeElement as HTMLElement|null;
    try{field.select();return document.execCommand("copy");}
    catch{return false;}
    finally{field.remove();prev?.focus();}
  }
}
export function Exhibit({model,source,done}:Props){
  const {quote,line,revision,proof}=source;
  const [data,set]=useState<Status>(),[active,pick]=useState(""),[busy,run]=useState(false);
  const [days,period]=useState(7),[secure,protect]=useState(false),[pin,write]=useState("");
  const [notice,say]=useState(""),[confirm,ask]=useState(false),[manual,field]=useState("");
  const [now,tick]=useState(()=>Date.now()/1000);
  const pending=useRef(false);
  const offline=data?.network==="offline";
  const links=data?.links||[],chosen=links.find(r=>r.id===active);
  const state=(l:Share)=>l.state==="live"&&l.until<=now?"expired":l.state;
  const live=chosen&&state(chosen)==="live"?chosen:undefined;
  function select(id:string){
    pick(id);ask(false);field("");say("");
  }
  async function change(action:Action){
    if(pending.current)return;
    pending.current=true;run(true);say("");field("");ask(false);
    try{
      const args=action==="create"?
        {action,revision,signature:model.signature,proof,model:mobileMesh(model),days,pin:secure?pin:""}:
        action==="list"?{action}:{action,id:live?.id};
      const out=await manageExhibit<Status>(quote,line,args);
      set(out);tick(Date.now()/1000);
      pick(out.selected||out.links.find(r=>r.id===active)?.id||out.links[0]?.id||"");
      if(action==="create"){write("");say(secure?"已生成，访问码请另行告知客户。":"已生成，转发后持链接的人均可查看。");}
      if(action==="revoke")say("已撤销，链接和二维码均已失效。");
      if(action==="extend")say("已更新到期时间，最长保留至今后 30 天。");
    }catch(e){set(undefined);say(message(e));}
    finally{pending.current=false;run(false);}
  }
  useEffect(()=>{
    void change("list");
    const timer=window.setInterval(()=>tick(Date.now()/1000),10000);
    return ()=>clearInterval(timer);
  },[quote,line]);
  async function send(l:Share,wechat:boolean){
    const text=wechat?["您好，您这台 AE "+typeName(l)+"机柜的三维方案已备好。","用手机打开即可旋转、开门、查看内部结构和尺寸。",l.url,
      "有效至 "+when(l.until)+(l.protected?"，访问码单独发您。":"。")].join("\n"):l.url;
    const ok=await copy(text);
    field(ok?"":text);say(ok?(wechat?"已复制微信文案和链接。":"已复制展厅链接。"):"请手动复制下方内容。");
  }
  return <>
    <div className="sx-body">
      <PhoneView model={model} source={source}/>
      <section className="sx-controls" aria-label="管理手机展厅">
        <div className="sx-row"><strong><Smartphone/>手机展厅</strong>
          <button disabled={busy} onClick={()=>change("list")} aria-label="刷新分享记录"><RefreshCw className={busy?"ss-wait":""}/></button></div>
        <small>左侧为当前选型。分享固定为生成时的画面，后续修改需另发新链接。</small>
        {offline&&<div className="sx-note"><strong><WifiOff/>公网展厅暂未接通</strong>
          <span>可在这里体验手机操作。暂不生成链接和二维码，外发可先使用视频或 PDF。</span></div>}
        {data?.network==="office"&&<div className="sx-note">仅限同一办公网使用，无法通过外网访问。</div>}
        <div className="sx-row"><label>有效期</label>
          <div className="sx-choice" role="group" aria-label="有效期">{[1,7,30].map(n=>
            <button key={n} aria-pressed={days===n} disabled={busy||offline} onClick={()=>period(n)}>{n} 天</button>)}</div></div>
        <div className="sx-row"><label htmlFor="sx-secure"><LockKeyhole/>访问码</label>
          <button id="sx-secure" role="switch" aria-checked={secure} aria-label="启用六位访问码" onClick={()=>{protect(!secure);write("");}} disabled={busy||offline}><i/></button></div>
        {secure&&<input type="password" aria-label="六位访问码" inputMode="numeric" autoComplete="new-password"
          placeholder="输入 6 位数字，单独告知客户" value={pin} maxLength={6}
          onChange={e=>write(e.target.value.replace(/\D/g,""))}/>}
        <button className="sx-create" data-primary disabled={!data||offline||busy||!proof||secure&&pin.length!==6}
          onClick={()=>change("create")}><Link2/>生成链接和二维码</button>
        <small>{offline?"仅供内部预览，未向外部发送数据。":!data?(busy?"正在核对展厅连接状态。":"暂未获取展厅状态，请刷新分享记录。"):!proof?"请刷新三维预览以获取分享权限。":
          secure?"访问码不写入链接、二维码或微信文案。":"链接可转发，建议敏感方案开启访问码。"}</small>
        {notice&&<div role="status" className="sx-note">{notice}</div>}
        {manual&&<textarea value={manual} aria-label="手动复制" onFocus={e=>e.target.select()} readOnly/>}
        {!!links.length&&<div className="sx-history">
          <div className="sx-row"><strong>我的分享</strong><small>{links.filter(l=>state(l)==="live").length} 个有效</small></div>
          <label className="sx-pick"><select aria-label="选择分享记录" value={active} disabled={busy} onChange={e=>select(e.target.value)}>
            {links.map(l=><option key={l.id} value={l.id}>{when(l.created)} · {typeName(l)} · {l.id.slice(-4)} · {state(l)==="live"?"有效":state(l)==="revoked"?"已撤销":"已过期"}</option>)}
          </select><ChevronDown/></label>
          {live?<div key={live.id}>
            <QR link={live} report={say}/>
            <div className="sx-actions">
              <button data-primary disabled={busy} onClick={()=>send(live,false)}><Clipboard/>复制链接</button>
              <button disabled={busy} onClick={()=>send(live,true)}>复制微信文案</button>
            </div>
            {confirm?<div className="sx-confirm"><span>撤销后，原链接和二维码均无法重新打开。</span>
              <div className="sx-actions"><button onClick={()=>ask(false)}>取消</button>
                <button data-danger onClick={()=>change("revoke")}>确认撤销</button></div></div>:
              <div className="sx-row">
                <button disabled={busy||live.until-now>=2591940} onClick={()=>change("extend")}>延长 7 天</button>
                <button disabled={busy} data-danger onClick={()=>ask(true)}>撤销分享</button>
              </div>}
          </div>:<small>此记录已失效，请按当前选型重新生成。</small>}
        </div>}
      </section>
    </div>
    <div className="ss-foot"><small>展示仅包含简化外观、结构与尺寸。客户可截图，请确认展示范围。</small>
      <button onClick={()=>deliver(new Blob([qrLicense],{type:"text/plain"}),"qrcode-MIT.txt")}>开源许可</button>
      <button data-primary onClick={done}>完成</button></div>
  </>;
}

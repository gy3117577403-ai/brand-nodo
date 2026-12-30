import {useEffect,useRef,useState} from "react";
import {Check,ChevronDown,Clipboard,Download,ExternalLink,Link2,LockKeyhole,RefreshCw,Smartphone,WifiOff} from "lucide-react";
import type {SalesModel} from "./sales-scene";
import type {SalesSource} from "./sales-customer";
import {Products,Persona,useGallery} from "./sales-gallery-editor";
import type {Packed} from "./sales-gallery";
import {manageExhibit} from "./selection-api";
import {deliver} from "./sales-images";
// @ts-expect-error Vendored, browser-only qrcode-generator ESM.
import qrcode,{qrLicense} from "./sales-qr.js";
import "./sales-exhibit.css";

type Metrics={opens:number;last:number;seconds:number;door:number;explode:number;pdf:number;contact:number;views:number[]};
type Share={id:string;url:string;created:number;until:number;protected:boolean;size:number[];door:number;state:"live"|"revoked"|"expired";
  count:number;same:boolean|null;stats:Metrics};
type Status={network:"offline"|"office"|"public";links:Share[];selected?:string};
type Props={model:SalesModel;source:SalesSource;done:()=>void};
type Action="list"|"create"|"revoke"|"extend";
const when=(seconds:number)=>new Date(seconds*1000).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false});
const typeName=(x:Share)=>x.count>1?x.count+" 台机柜":x.door===2?"双门":x.door===0?"左单门":"右单门";
const message=(e:unknown)=>e instanceof Error?e.message:"无法完成操作，请刷新记录。";
let template:Promise<string>|undefined;
function phone(quote:string,line:string){
  return template??=manageExhibit<{html:string}>(quote,line,{action:"preview"}).then(r=>{
    if(!r?.html)throw new Error("手机预览暂不可用。");
    return r.html;
  }).catch(err=>{template=undefined;throw err;});
}
function PhoneView({source,bundle}:{source:SalesSource;bundle:Packed}){
  const [html,show]=useState(""),[error,say]=useState(""),[attempt,retry]=useState(0);
  const host=useRef<HTMLIFrameElement>(null),[mounted,mark]=useState(0);
  const prior=useRef<Packed["assets"]>([]);
  useEffect(()=>{
    let stay=true;
    phone(source.quote,source.line).then(page=>{if(stay)show(page);},err=>{if(stay)say(message(err));});
    return ()=>{stay=false;};
  },[source.quote,source.line,attempt]);
  const has=!!bundle.gallery.products.length;
  useEffect(()=>{
    if(!mounted||!has)return;
    const timer=setTimeout(()=>{
      const target=host.current?.contentWindow;
      if(!target)return;
      const replace=bundle.assets.length!==prior.current.length||bundle.assets.some((a,i)=>a.mesh!==prior.current[i]?.mesh);
      // Never spread source, line bindings, signatures or tickets into a message.
      target.postMessage({type:"nodo-gallery",gallery:bundle.gallery,assets:replace?bundle.assets:undefined},"*");
      prior.current=bundle.assets;
    },70);
    return ()=>clearTimeout(timer);
  },[mounted,has,bundle]);
  return <div className="sx-stage"><div className="sx-phone">
    {error?<span role="alert">{error}<button onClick={()=>{say("");show("");retry(n=>n+1);}}>重新载入</button></span>:html&&has?
      <iframe ref={host} sandbox="allow-scripts allow-downloads" referrerPolicy="no-referrer" title="手机三维展厅预览" srcDoc={html}
        onLoad={()=>{prior.current=[];mark(n=>n+1);}}/>:
      <span role="status">{has?"正在准备手机画面…":"选择产品后在这里查看方案"}</span>}
  </div></div>;
}

function Stats({share}:{share:Share}){
  const s=share.stats;
  const top=s.views.map((n,i)=>({n,i})).filter(x=>x.n).sort((a,b)=>b.n-a.n).slice(0,3);
  return <div className="sx-stats">
    <b>{s.opens?"匿名访问概览":"暂无访问记录"}</b>
    {!!s.opens&&<><small>最近打开 {when(s.last)} · 活跃 {Math.floor(s.seconds/60)} 分 {s.seconds%60} 秒</small>
      <div>{[["打开",s.opens],["开门",s.door],["爆炸图",s.explode],["下载方案",s.pdf],["联系",s.contact]].map(([label,n])=>
        <span key={label}><b>{n}</b>{label}</span>)}</div>
      {!!top.length&&<small>查看较多　{top.map(t=>"第 "+(t.i+1)+" 台 · "+t.n+" 次").join("　")}</small>}
    </>}
    <small>按展示顺序统计操作次数，不识别访客。内部预览不计入。</small>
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
export function Exhibit({source,done}:Props){
  const {quote,line,actor}=source;
  const g=useGallery(source);
  const {bundle,checks,problems}=g;
  const [tab,page]=useState(0),[agreed,consent]=useState(false);
  const [data,set]=useState<Status>(),[active,pick]=useState(""),[busy,run]=useState(false);
  const [days,period]=useState(7),[secure,protect]=useState(false),[pin,write]=useState("");
  const [notice,say]=useState(""),[confirm,ask]=useState(false),[manual,field]=useState("");
  const [now,tick]=useState(()=>Date.now()/1000);
  const pending=useRef(false),requests=useRef(0);
  const offline=data?.network==="offline";
  const links=data?.links||[],chosen=links.find(r=>r.id===active);
  const state=(l:Share)=>l.state==="live"&&l.until<=now?"expired":l.state;
  const live=chosen&&state(chosen)==="live"?chosen:undefined;
  const missing=checks.some(x=>!x.proof);
  const status=(l:Share)=>state(l)==="revoked"?"已撤销":state(l)==="expired"?"已过期":l.until-now<=86400?"即将到期":"有效";
  const fingerprint=JSON.stringify(checks.map(c=>[c.line,c.signature,c.revision]));
  const [compared,compare]=useState("");
  const messages=[...problems,...(missing?["请刷新三维预览，重新取得分享权限。"]:[])];
  function select(id:string){pick(id);ask(false);field("");say("");}
  async function change(action:Action,quiet=false){
    if(pending.current)return;
    if(!quiet){pending.current=true;run(true);say("");field("");ask(false);}
    const request=++requests.current;
    try{
      const args=action==="create"?
        {action,checks,...bundle,days,pin:secure?pin:"",approved:agreed}:
        action==="list"?{action,checks}:{action,id:live?.id,checks};
      const out=await manageExhibit<Status>(quote,line,args);
      if(request!==requests.current)return;
      set(out);tick(Date.now()/1000);compare(fingerprint);
      pick(old=>out.selected||out.links.find(r=>r.id===old)?.id||out.links[0]?.id||"");
      if(action==="create"){consent(false);write("");say(secure?"已生成，访问码请另行告知客户。":"已生成，转发后持链接的人均可查看。");}
      if(action==="revoke")say("已撤销，链接和二维码均已失效。");
      if(action==="extend")say("已更新到期时间，最长保留至今后 30 天。");
      if(g.notify&&actor&&action==="list")try{
        const k="nodo.gallery.seen."+actor+"."+quote+"."+line;
        const seen=JSON.parse(localStorage.getItem(k)||"[]");
        const read=out.links.filter(l=>l.stats.opens>0).map(l=>l.id);
        const fresh=read.find(id=>!seen.includes(id));
        if(fresh){say("有方案首次被打开，进入分享管理查看。");pick(fresh);}
        localStorage.setItem(k,JSON.stringify(read));
      }catch{/* Optional notice, no tracking identifier. */}
    }catch(e){if(!quiet){set(undefined);say(message(e));}}
    finally{if(!quiet){pending.current=false;run(false);}}
  }
  useEffect(()=>{
    void change("list");
    const timer=window.setInterval(()=>tick(Date.now()/1000),10000);
    return ()=>clearInterval(timer);
  },[quote,line]);
  useEffect(()=>{
    if(!data||offline)return;
    const reload=()=>{if(!document.hidden)void change("list",true);};
    if(!busy&&compared!==fingerprint)reload();
    const interval=g.notify?setInterval(reload,45000):0;
    return ()=>clearInterval(interval);
  },[g.notify,offline,!!data,busy,fingerprint,compared]);
  useEffect(()=>{consent(false);},[bundle,days,secure]);
  async function send(l:Share,wechat:boolean){
    const text=wechat?["您好，为您准备的 AE 系列机柜三维方案已就绪。","用手机打开即可旋转、开门、查看内部结构和尺寸。",l.url,
      "有效至 "+when(l.until)+(l.protected?"，访问码单独发您。":"。")].join("\n"):l.url;
    const ok=await copy(text);
    field(ok?"":text);say(ok?(wechat?"已复制微信文案和链接。":"已复制展厅链接。"):"请手动复制下方内容。");
  }
  return <>
    <div className="sx-body">
      <PhoneView bundle={bundle} source={source}/>
      <section className="sx-controls" aria-label="管理手机展厅">
        <div className="sx-heading">
          <div className="sx-row"><strong><Smartphone/>方案展厅</strong>
            <span>{offline?"仅内部预览":data?.network==="office"?"仅办公网":data?"已连接":"正在连接"}</span>
            <button disabled={busy} onClick={()=>change("list")} aria-label="刷新分享记录"><RefreshCw className={busy?"ss-wait":""}/></button>
          </div>
          <div className="sx-choice sx-sections" role="group" aria-label="展厅设置">
            {["展示产品","名片与资料","分享管理"].map((t,i)=><button key={t} aria-pressed={i===tab}
              onClick={e=>{page(i);g.say("");ask(false);field("");e.currentTarget.closest(".sx-controls")?.scrollTo(0,0);}}>{t}</button>)}
          </div>
        </div>
        {(notice||g.info)&&<div role="status" className="sx-note">{g.info||notice}</div>}
        {tab!==2&&!!problems.length&&<div className="sx-status" role="status">{problems[0]}</div>}
        {tab===0?<Products g={g}/>:tab===1?<Persona g={g}/>:<div className="sx-form">
        {offline&&<div className="sx-note"><strong><WifiOff/>公网展厅暂未接通</strong>
          <span>仅内部预览，未外发数据。链接、二维码和访问统计暂不可用。</span></div>}
        {data?.network==="office"&&<div className="sx-note">仅限同一办公网使用，无法通过外网访问。</div>}
        <b className="sx-sub">分享前检查</b>
        {messages.length?messages.map(s=><p key={s}>{s}</p>):<>
          <div className="sx-check"><Check/>{checks.length} 台 · 展示模型、四个视图及对外名称已就绪</div>
          <small>{bundle.gallery.brand?"企业标识 · ":""}{bundle.gallery.contact?"联系销售 · ":""}{bundle.gallery.mark?"包含水印 · ":""}
            已开放 {g.permissions.filter(Boolean).length} 类资料。仅按本次版本展示，后续更改需另发新链接。</small>
        </>}
        {g.selected.some(l=>g.items[l.key]?.product.partial)&&<p>部分附件未展示，请先核对画面。</p>}
        <div className="sx-row"><label>有效期</label>
          <div className="sx-choice" role="group" aria-label="有效期">{[1,7,30].map(n=>
            <button key={n} aria-pressed={days===n} disabled={busy} onClick={()=>period(n)}>{n} 天</button>)}</div></div>
        <div className="sx-row"><label htmlFor="sx-secure"><LockKeyhole/>访问码</label>
          <button id="sx-secure" role="switch" aria-checked={secure} aria-label="启用六位访问码" onClick={()=>{protect(!secure);write("");}} disabled={busy}><i/></button></div>
        {secure&&<input type="password" aria-label="六位访问码" inputMode="numeric" autoComplete="new-password"
          placeholder="输入 6 位数字，单独告知客户" value={pin} maxLength={6}
          onChange={e=>write(e.target.value.replace(/\D/g,""))}/>}
        <div className="sx-row"><label>首次打开提醒</label>
          <button role="switch" aria-checked={g.notify} aria-label="首次打开提醒" onClick={()=>g.alarm(!g.notify)} disabled={!actor||offline}><i/></button></div>
        {g.notify&&<small>在本机打开此面板时检查，首次收到访问记录会提示。</small>}
        {!offline&&<label className="sx-check"><input type="checkbox" checked={agreed} onChange={e=>consent(e.target.checked)}/>
          已核对所选柜体、对外名称、图片和联系方式，允许持链接者查看</label>}
        <button className="sx-create" data-primary disabled={!data||offline||busy||!!messages.length||!agreed||secure&&pin.length!==6}
          onClick={()=>change("create")}><Link2/>{links.length?"按当前方案生成新链接":"生成链接和二维码"}</button>
        <small>{offline?"内部预览不生成访问记录。":!data?"请先确认服务连接。":
          secure?"访问码不写入链接、二维码或微信文案。":"链接可转发，建议敏感方案开启访问码。"}</small>
        {manual&&<textarea value={manual} aria-label="手动复制" onFocus={e=>e.target.select()} readOnly/>}
        {!!links.length&&<div className="sx-history">
          <div className="sx-row"><strong>我的分享</strong><small>{links.filter(l=>state(l)==="live").length} 个有效</small></div>
          <label className="sx-pick"><select aria-label="选择分享记录" value={active} disabled={busy} onChange={e=>select(e.target.value)}>
            {links.map(l=><option key={l.id} value={l.id}>{when(l.created)} · {typeName(l)} · {l.id.slice(-4)} · {status(l)}</option>)}
          </select><ChevronDown/></label>
          {chosen&&<>
            <small>{status(chosen)} · {compared!==fingerprint||chosen.same==null||messages.length?"未核对当前选型":
              chosen.same?"产品、顺序和配置版本一致":"与当前产品、顺序或配置版本不同"}。新建链接会保留原分享。</small>
            <Stats share={chosen}/>
          </>}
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
        </div>}
      </section>
    </div>
    <div className="ss-foot"><small>仅展示已选柜体和公开内容。客户可截屏，请核对展示范围。</small>
      <button onClick={()=>deliver(new Blob([qrLicense],{type:"text/plain"}),"qrcode-MIT.txt")}>开源许可</button>
      <button data-primary onClick={done}>完成</button></div>
  </>;
}

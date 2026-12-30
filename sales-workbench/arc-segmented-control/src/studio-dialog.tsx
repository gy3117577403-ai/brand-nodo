import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {ArrowLeft,Check,ChevronLeft,ChevronRight,DoorOpen,Eye,Layers,MapPin,MonitorPlay,Pause,Play,Plus,Ruler,X} from "lucide-react";
import {api,adoptFields,design,differences,home,issue,stamp,uid,versionLabel,
  type Context,type Desk,type Edition,type Historical,type Lens,type Pin,type Plan,type Spot} from "./sales-studio";
import {useDesk,useProposal} from "./studio-desk";
import {StudioCanvas} from "./studio-canvas";
import {CoverEditor,DesignEditor,SiteEditor} from "./studio-controls";
import {customerFacts,coverInfo,feedback,minutes,status} from "./studio-minutes";
import type {Mode,Side} from "./studio-stage";
import "./studio.css";

const route=[
  {name:"外观",caption:"整柜比例与配色",lens:home},
  {name:"内部",caption:"开门方向与安装空间",lens:{...home,open:true,az:-.24,el:.14}},
  {name:"附件",caption:"门板、五金及装配层次",lens:{...home,spread:true,az:.87,el:.31}},
  {name:"安装",caption:"背面安装与底部结构",lens:{...home,az:2.52,el:-.12}},
  {name:"尺寸",caption:"核对宽、高、深",lens:{...home,size:true,az:.38,el:.19}}
];
const modes={one:"单看",pair:"并排",reveal:"滑动"};
type Section="方案"|"现场"|"沟通"|"版本";
type Storage=ReturnType<typeof useDesk>;
const threadButton=(ctx:Context)=>Array.from(document.querySelectorAll<HTMLButtonElement>(
  '[data-chat-kind="quote"][data-chat-ref]')).find(b=>!b.hidden&&b.dataset.chatRef===ctx.quote);
const identity=(p:Plan)=>JSON.stringify([p.spec.door,p.spec.width,p.spec.height,p.spec.depth,p.spec.baseHeight,
  p.spec.metal,p.spec.thickness,p.spec.lock,p.spec.inner,p.spec.mount,p.spec.picks.map(i=>[i.id,i.version,i.perUnit])]);
function screen(){
  const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
  return matchMedia("(max-width: 850px)").matches&&!reduced?"reveal" as const:"pair" as const;
}
export function StudioDialog({ctx}:{ctx:Context}){
  const dialog=useRef<HTMLDialogElement>(null);
  const vault=useDesk(ctx);
  const escape=useRef(ctx.exit);
  useLayoutEffect(()=>{
    const d=dialog.current!;d.showModal();
    return ()=>d.close();
  },[]);
  return createPortal(<dialog aria-label="AE 方案演示" ref={dialog} className="st-shell"
    onCancel={e=>{e.preventDefault();escape.current();}}>
    {vault.desk?<Studio ctx={ctx} vault={vault} desk={vault.desk} escape={escape}/>:
      <div className="st-empty">{vault.error||"正在载入方案…"}
        {vault.error&&<button onClick={vault.reload}>重新载入</button>}<button onClick={ctx.exit}>返回三维预览</button></div>}
    </dialog>,document.body);
}
function Studio({ctx,vault,desk:d,escape}:{ctx:Context;vault:Storage;desk:Desk;escape:{current:()=>void}}){
  const {versions,patch,freeze,flush}=vault;
  const [tab,section]=useState<Section>(ctx.inbox?"沟通":"方案");
  const [history,archive]=useState<Historical>(),[other,reference]=useState<Historical>();
  const [mode,view]=useState<Mode>("one"),[ratio,slide]=useState(.5),[highlight,light]=useState(true);
  const [lens,camera]=useState(home),[instant,immediate]=useState(false),[mark,aim]=useState(false);
  const [spot,locate]=useState<Spot>(),[selected,select]=useState(""),[text,write]=useState(""),[reply,respond]=useState("");
  const [allowedPair,allowPair]=useState(false);
  const [present,exhibit]=useState(false),[front,cover]=useState(false),[wish,simulate]=useState("");
  const [step,cue]=useState(-1),[playing,play]=useState(false);
  const [busy,wait]=useState(""),[notice,notify]=useState(""),[reason,reasonFor]=useState("");
  const [prompt,ask]=useState<"apply"|"discard"|"remove"|"summary"|"draft"|null>(null);
  const [showAll,all]=useState(!!ctx.inbox),[filter,choose]=useState(ctx.inbox?"open":"all");
  const [drawer,expand]=useState(!matchMedia("(max-width: 760px)").matches||!!ctx.inbox);
  const lock=useRef(false);
  const active=d.plans.find(p=>p.id===d.active)!;
  const a=history?.edition.plan||active;
  const alternate=history?active:d.plans.find(p=>p.id===d.compare&&p.id!==a.id)||d.plans.find(p=>p.id!==a.id);
  const b=other?.edition.plan||alternate;
  const version=history?.edition.version||0;
  const dual=mode!=="one"&&!!b;
  const left=useProposal(ctx,history?undefined:a),right=useProposal(ctx,dual&&!other?b:undefined);
  const primary=history?.mesh||left.model,secondary=other?.mesh||right.model;
  const sides:Side[]=[];
  if(primary)sides.push({source:primary,plan:a});
  if(dual&&secondary&&b)sides.push({source:secondary,plan:b});
  const ready=!!primary&&(!dual||!!secondary);
  const partial=sides.some(v=>"missing" in v.source?v.source.missing.length:v.source.partial);
  const problem=left.error||(dual&&right.error);
  const changes=dual&&b?differences(a,b):[];
  const brand=history?.edition.cover||d.cover,info=coverInfo(brand);
  const pin=d.pins.find(p=>p.id===selected);
  const scope=(p:Pin)=>p.plan===a.id&&p.version===version;
  const currentPins=d.pins.filter(scope);
  const visible=currentPins.filter(p=>p.shape===identity(a));
  const token=identity(a);
  const saved=versions.find(v=>v.plan.id===a.id&&design(v.plan)===design(a));
  const writable=!!ctx.adopt&&!history;
  const room=d.plans.filter(p=>p.name!=="上次选型").length<8&&d.plans.length<60;
  const changeLens=(next:Lens,fast=false)=>{camera(next);immediate(fast);play(false);cue(-1);};
  function narrate(i:number,start=false){immediate(false);camera(route[i].lens);cue(i);play(start);aim(false);}
  useEffect(()=>{
    if(!playing||!ready||front)return;
    const timer=window.setTimeout(()=>{if(step===route.length-1)play(false);else narrate(step+1,true);},4400);
    return ()=>clearTimeout(timer);
  },[playing,step,ready,front]);
  useEffect(()=>{
    if(!notice)return;
    const id=window.setTimeout(()=>notify(""),4200);return ()=>clearTimeout(id);
  },[notice]);
  useEffect(()=>{
    if(!present)return;
    const onKey=(e:KeyboardEvent)=>{
      if(wish||front||busy||e.defaultPrevented||e.target instanceof HTMLTextAreaElement)return;
      if(e.key==="ArrowLeft"||e.key==="ArrowRight"){
        e.preventDefault();narrate((Math.max(0,step)+(e.key==="ArrowLeft"?-1:1)+route.length)%route.length);
      }
    };
    window.addEventListener("keydown",onKey);return ()=>window.removeEventListener("keydown",onKey);
  },[present,step,wish,front,busy]);
  async function perform(label:string,run:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;wait(label);notify("");
    try{await run();}catch(e){notify(present?"操作未完成，请返回销售端处理。":issue(e));}
    finally{lock.current=false;wait("");}
  }
  function clearMark(){aim(false);locate(undefined);select("");respond("");write("");}
  function leave(){
    if(lock.current)return;
    if(prompt){ask(null);return;}
    if(wish){simulate("");return;}
    if(front){cover(false);return;}
    if(present){exhibit(false);play(false);cue(-1);notify("");return;}
    if(mark){aim(false);return;}
    if(text.trim()||reply.trim()){ask("draft");return;}
    if(vault.error){ask("discard");return;}
    void perform("正在保存",async()=>{await flush();ctx.exit();});
  }
  escape.current=leave;
  function guard(){
    if(!text.trim()&&!reply.trim())return true;
    notify("请先提交或取消正在编辑的内容。");return false;
  }
  function switchPlan(id:string){
    if(!guard())return;
    const compare=id===d.compare?d.active:d.compare;
    archive(undefined);reference(undefined);clearMark();view("one");changeLens(home);
    patch({active:id,compare});section("方案");
  }
  function create(source=a){
    if(!guard()||!room||!ctx.adopt)return;
    const id=uid(),n=d.sequence+1;
    const next={...source,id,name:"方案 "+(n<=26?String.fromCharCode(64+n):n)};
    patch({plans:[...d.plans,next],active:id,sequence:n,compare:active.id},true);
    reference(history);archive(undefined);view(screen());slide(.5);clearMark();section("方案");expand(true);
    changeLens(home);notify("已创建独立备选，当前报价保持不变。");
  }
  function remove(){
    if(a.id==="current"||d.pins.some(p=>p.plan===a.id)||history)return;
    patch({plans:d.plans.filter(p=>p.id!==a.id),active:"current",compare:""},true);
    view("one");reference(undefined);clearMark();ask(null);
  }
  function changeMode(v:Mode){
    if(!guard())return;
    if(v!=="one"&&!b){create();return;}
    aim(false);locate(undefined);view(v);slide(.5);if(v!=="one")select("");
  }
  const cache=useRef(new Map<number,Historical>());
  async function load(v:Edition){
    const map=cache.current,hit=map.get(v.version);if(hit)return hit;
    const {mesh}=await api<Pick<Historical,"mesh">>(ctx,"history",{version:v.version});
    const item={edition:v,mesh};map.set(v.version,item);
    if(map.size>3)map.delete(map.keys().next().value!);
    return item;
  }
  function recall(v:Edition,compare=false){
    if(!guard())return;
    void perform("读取版本",async()=>{
      const item=await load(v);clearMark();changeLens(home);
      if(compare){reference(item);view(screen());slide(.5);}
      else{archive(item);reference(undefined);view("one");}
    });
  }
  function focusPin(p:Pin){
    if(!guard())return;
    void perform("定位记录",async()=>{
      const v=p.version?versions.find(it=>it.version===p.version):undefined;
      const item=v?await load(v):undefined;
      const target=item?.edition.plan||d.plans.find(it=>it.id===p.plan);
      if(!target)return;
      archive(item);reference(undefined);view("one");clearMark();
      patch({...(!item?{active:p.plan}:{}),site:p.site});
      changeLens(p.lens);select(p.id);section("沟通");expand(true);
      if(p.shape!==identity(target))notify("该方案已变更，已保留原文字与视角，不在新零件上标点。");
    });
  }
  function addPin(type:string,comment:string,simulated=false){
    if(!comment.trim()||d.pins.length>=250){notify("请检查内容或记录容量。");return;}
    const p:Pin={id:uid(),plan:a.id,version,shape:token,at:Date.now(),role:simulated?"模拟客户":"销售",
      type,text:comment.trim(),spot:simulated?undefined:spot,lens,site:d.site,state:"open",replies:[]};
    patch({pins:[p,...d.pins]},true);clearMark();simulate("");choose("all");
    if(!simulated){select(p.id);all(false);}
    void perform("保存记录",async()=>{await flush();notify(simulated?"已记录模拟反馈，未发送。":"已保存在该产品的沟通记录中。");});
  }
  function editPin(p:Pin,change:Partial<Pin>){
    patch({pins:d.pins.map(it=>it.id===p.id?{...p,...change}:it)},true);
  }
  function startDemo(){
    if(!guard()||!ready)return;
    void perform("准备演示",async()=>{
      await flush();clearMark();allowPair(dual);exhibit(true);cover(brand.enabled);play(false);cue(-1);notify("");
    });
  }
  function saveVersion(){
    if(!reason.trim()||!left.model||history)return;
    const model=left.model;
    void perform("保存版本",async()=>{await freeze(model,reason.trim());reasonFor("");notify("已保存独立演示版本。");});
  }
  function adopt(){
    if(!ctx.adopt||!writable||!left.model||a.id==="current")return;
    const apply=ctx.adopt,model=left.model;
    ask(null);
    void perform("核对配置",async()=>{
      await flush();
      const next=await adoptFields(ctx,a);
      if(!saved)await freeze(model,reason.trim()||"带入选型前存档");
      apply(next);ctx.exit();
    });
  }
  const diffList=changes.length?<div className="st-diff">{changes.map(v=><div key={v.key}>
    <b>{v.key}</b><span>{v.a}</span><span>{v.b}</span></div>)}</div>:<small>已对比的规格和配置相同。</small>;
  const shown=d.pins.filter(p=>(showAll||scope(p))&&(filter==="all"||(filter==="open"?p.state!=="done":p.state==="done")));
  const pending=d.pins.filter(p=>p.state!=="done").length;
  function exportFile(internal:boolean){
    ask(null);
    void perform("生成 PDF",async()=>{
      await flush();
      await minutes(internal,brand,sides.map(v=>v.plan),currentPins,ctx.line.name+"   /   "+(version?versionLabel(version):"演示草稿"));
    });
  }
  return <div className="st-app" data-public={present}>
    <header className="st-head" inert={!!busy||!!prompt||front||!!wish}>
      <button onClick={leave} title={present?"退出客户演示":"返回三维预览"}><ArrowLeft/>{present?"退出演示":"返回"}</button>
      <strong>{present?info.title:"方案演示"}</strong>
      {!present&&<>
        {history?<button onClick={()=>switchPlan(active.id)}>{versionLabel(version)} · 只读 <X/></button>:
          <select value={a.id} aria-label="当前演示方案" onChange={e=>switchPlan(e.target.value)}>
            {d.plans.map(p=><option key={p.id} value={p.id}>{p.name||"未命名"}</option>)}</select>}
        {ctx.adopt&&<button className="st-new" disabled={!room} onClick={()=>create()} title="复制为备选"><Plus/>备选</button>}
        <small className="st-save">{vault.error?"保存异常":vault.saving?"保存中…":"仅内部"}</small>
      </>}
      <div className="st-fill"/>
      <div className="st-switch">{(Object.keys(modes) as Mode[]).map(v=>
        <button key={v} disabled={v!=="one"&&(!b||present&&!allowedPair)} aria-pressed={mode===v} onClick={()=>changeMode(v)}>{modes[v]}</button>)}</div>
      {present?<button disabled={!ready} onClick={()=>{simulate(feedback[0]);play(false);}}>模拟反馈</button>:
        <><button onClick={()=>expand(!drawer)} aria-expanded={drawer}>{drawer?"收起面板":"方案面板"}</button>
          <button className="st-main" onClick={startDemo} disabled={!ready}><MonitorPlay/>客户演示</button></>}
    </header>
    <div className="st-body" inert={!!busy||!!prompt||front||!!wish}>
      <main className="st-stage">
        <StudioCanvas {...{sides:ready?sides:[],mode,ratio,highlight:dual&&highlight&&!present,lens,instant,mark,publicView:present,
          site:d.site,pins:present?[]:visible,focus:step>=0?route[step].name:"",onLens:changeLens,onSelect:focusPin,onRatio:slide}}
          onMiss={()=>notify("请点选实体表面。")} onMark={point=>{
            locate(point);aim(false);section("沟通");select("");expand(true);play(false);
          }}/>
        {!ready&&<div className="st-empty">{present?"正在准备模型…":problem||"正在准备模型…"}
          {problem&&!present&&<button onClick={()=>{if(left.error)left.retry();if(right.error)right.retry();}}>重新加载</button>}</div>}
        {ready&&<>
          {mark&&<button className="st-tag st-glass" onClick={()=>aim(false)}>点选零件表面添加批注 <X/></button>}
          {step>=0&&<div className="st-tag st-glass" key={step}>
            <button title="上一幕" onClick={()=>narrate((step+route.length-1)%route.length)}><ChevronLeft/></button>
            <b>{step+1} / {route.length}</b>{route[step].caption}
            <button title="下一幕" onClick={()=>narrate((step+1)%route.length)}><ChevronRight/></button>
            <button aria-label="结束讲解" onClick={()=>changeLens(home)}><X/></button></div>}
          <nav className="st-tools st-glass" aria-label="演示操作">
            <button aria-pressed={lens.open} onClick={()=>changeLens({...lens,open:!lens.open,spread:false})}><DoorOpen/>{lens.open?"关门":"开门"}</button>
            <button aria-pressed={lens.spread} onClick={()=>changeLens({...lens,spread:!lens.spread,open:false})}><Layers/>{lens.spread?"合拢":"分解"}</button>
            <button aria-pressed={lens.clear} onClick={()=>changeLens({...lens,clear:!lens.clear})}><Eye/>透视</button>
            <button aria-pressed={lens.size} onClick={()=>changeLens({...lens,size:!lens.size})}><Ruler/>尺寸</button>
            {!present&&<button aria-pressed={mark} onClick={()=>{
              if(!guard())return;
              view("one");clearMark();aim(!mark);play(false);cue(-1);
              if(matchMedia("(max-width: 760px)").matches)expand(false);
            }}><MapPin/>批注</button>}
            <button aria-pressed={playing} onClick={()=>playing?play(false):narrate(step<0||step===route.length-1?0:step,true)}>
              {playing?<Pause/>:<Play/>}{playing?"暂停":step>=0&&step<route.length-1?"继续":"讲解"}</button>
          </nav>
          <span className="st-caption">{partial?"部分附件未展示 · ":""}效果示意，以确认图纸为准</span>
        </>}
      </main>
      {!present&&drawer&&<aside className="st-panel">
        <div className="st-switch">{(["方案","现场","沟通","版本"] as const).map(t=>
          <button key={t} aria-pressed={tab===t} onClick={()=>{if(t===tab||!guard())return;clearMark();section(t);}}>{t}
            {t==="沟通"&&pending>0&&<i>{pending}</i>}</button>)}</div>
        {vault.error&&<div className="st-alert" role="alert">{vault.error}
          <button onClick={()=>ask("discard")}>关闭并放弃未保存内容</button></div>}
        <section className="st-scroll" key={tab+"/"+version+"/"+a.id+"/"+selected}>
          {tab==="方案"&&<>
            {dual&&<div className="st-slab">
              <label>对照方案<select value={other?"v"+other.edition.version:b!.id} onChange={e=>{
                const id=e.target.value;reference(undefined);
                if(history)patch({active:id});else patch({compare:id});
              }}>{other&&<option value={"v"+other.edition.version}>{versionLabel(other.edition.version)} · {other.edition.plan.name}</option>}
                {d.plans.filter(p=>history||p.id!==a.id).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              <label className="st-check"><input type="checkbox" checked={highlight} onChange={e=>light(e.target.checked)}/>高亮差异</label>
              {diffList}
            </div>}
            {(!writable||a.id==="current")?<><h3>{history?"已存版本":"选型概览"}</h3>
              <div className="st-slab">{customerFacts(a).map(t=><span key={t}>{t}</span>)}</div>
              {ctx.adopt&&<button className="st-main" disabled={!room} onClick={()=>create()}><Plus/>{history?"复制为新方案":"新建备选方案"}</button>}
              <small>{!ctx.adopt?"当前报价只读，仍可演示或查看已存版本。":room?"在备选中调整配置，原选型保留作对照。":"已达备选上限，请先移除不再使用的方案。"}</small></>:
              <>
                <DesignEditor ctx={ctx} plan={a} update={p=>patch({plans:d.plans.map(it=>it.id===p.id?p:it)})}/>
                <button disabled={d.pins.some(p=>p.plan===a.id)} onClick={()=>ask("remove")}>移除此备选</button>
                {d.pins.some(p=>p.plan===a.id)&&<small>关联沟通记录的方案会保留。</small>}
              </>}
            {!history&&<CoverEditor value={d.cover} edit={v=>patch({cover:v})} notify={notify}/>}
          </>}
          {tab==="现场"&&<SiteEditor sources={sides.map(v=>v.source)} desk={d} patch={patch} lens={lens} restore={changeLens}/>}
          {tab==="版本"&&<>
            {history?<div className="st-slab"><b>{versionLabel(version)} · {a.name}</b>
              <span>{history.edition.reason}</span>
              <small>仅浏览已保存的三维快照，不覆盖当前选型。</small>
              <button onClick={()=>switchPlan(active.id)}>回到演示草稿</button>
              {ctx.adopt&&<button disabled={!room} onClick={()=>create()}>从此版本新建备选</button>}</div>:
              <><h3>保存当前方案</h3>
                <textarea aria-label="版本说明" placeholder="本次修改了什么？" maxLength={140} value={reason} onChange={e=>reasonFor(e.target.value)}/>
                <button disabled={!reason.trim()||!left.model} className="st-main" onClick={saveVersion}>保存独立版本</button>
                <small>留存当前配置、封面和展示模型。版本只读，可复制后再改。</small></>}
            {dual&&diffList}
            <h3>版本记录 <small>{versions.length} 份</small></h3>
            {versions.map(v=><div key={v.version} className="st-slab">
              <div className="st-row"><b>{versionLabel(v.version)} · {v.plan.name}</b><small>{stamp(v.time)}</small></div>
              <span>{v.reason}</span><div className="st-pair">
                <button disabled={version===v.version} onClick={()=>recall(v)}>查看</button>
                <button disabled={version===v.version} onClick={()=>recall(v,true)}>与左侧对照</button>
              </div></div>)}
          </>}
          {tab==="沟通"&&<>
            {pin?<div className="st-slab">
              <div className="st-row"><b>{pin.spot?.label||pin.type} · {status[pin.state]}</b>
                <button title="关闭记录" onClick={()=>{if(guard())clearMark();}}><X/></button></div>
              <small>{pin.role} · {stamp(pin.at)}</small><span>{pin.text}</span>
              {pin.replies.map((r,i)=><div className="st-reply" key={i}><small>{stamp(r.time)}</small><span>{r.text}</span></div>)}
              <textarea placeholder="补充内部回复" value={reply} maxLength={500} onChange={e=>respond(e.target.value)}/>
              <div className="st-row"><select aria-label="跟进状态" value={pin.state}
                onChange={e=>editPin(pin,{state:e.target.value as Pin["state"]})}>
                {Object.entries(status).map(([key,v])=><option key={key} value={key}>{v}</option>)}</select>
                <button disabled={!reply.trim()||pin.replies.length>=100} onClick={()=>{
                  editPin(pin,{replies:[...pin.replies,{text:reply.trim(),time:Date.now()}]});respond("");
                }}>回复</button></div>
            </div>:<>
              <h3>{spot?"批注 · "+spot.label:"添加内部记录"}</h3>
              <textarea aria-label="记录内容" autoFocus={!!spot} maxLength={500} placeholder="记下要核对的细节或修改要求"
                value={text} onChange={e=>write(e.target.value)}/>
              <div className="st-pair"><button onClick={clearMark}>取消</button>
                <button className="st-main" disabled={!text.trim()} onClick={()=>addPin(spot?"零件批注":"沟通记录",text)}>保存记录</button></div>
            </>}
            <div className="st-row">
              <label className="st-check"><input type="checkbox" checked={showAll} onChange={e=>all(e.target.checked)}/>全部方案</label>
              <select aria-label="筛选记录" value={filter} onChange={e=>choose(e.target.value)}>
                <option value="all">所有状态</option><option value="open">待跟进</option><option value="done">已解决</option></select>
            </div>
            {shown.map(p=><button key={p.id} className="st-thread" aria-current={p.id===selected} onClick={()=>focusPin(p)}>
              <small>{p.role} · {p.version?versionLabel(p.version):d.plans.find(v=>v.id===p.plan)?.name} · {status[p.state]}</small>
              <b>{p.spot?.label||p.type}</b><span>{p.text}</span><small>{stamp(p.at)} · {p.replies.length} 条回复</small>
            </button>)}
            {!shown.length&&<small>暂无对应记录。可在视图中点「批注」并选中零件。</small>}
            <small>待跟进记录归入本人工作台。模拟反馈只供内部演练。</small>
            {threadButton(ctx)&&<button onClick={()=>{if(guard())void perform("保存并打开讨论",async()=>{
              await flush();ctx.exit();requestAnimationFrame(()=>threadButton(ctx)?.click());
            });}}>打开报价讨论</button>}
            <h3>本次沟通</h3>
            <button disabled={!ready} onClick={()=>exportFile(true)}>内部纪要 PDF · 当前方案记录</button>
            <button disabled={!ready} onClick={()=>ask("summary")}>客户摘要 PDF · 先预览</button>
          </>}
        </section>
        {writable&&a.id!=="current"&&<footer><button className="st-main"
          disabled={!left.model||vault.saving||!!vault.error||!a.name.trim()} onClick={()=>{if(guard())ask("apply");}}>带入当前选型</button></footer>}
      </aside>}
    </div>
    {front&&<div className="st-cover">
      {info.logo&&<img alt="展示标识" src={info.logo}/>}
      <small>AE　 /　产品方案</small><h1>{info.title}</h1><p>{info.byline}</p>
      <button className="st-main" onClick={()=>cover(false)}>进入演示</button>
    </div>}
    {(prompt||wish)&&<div className="st-mask">
      <section role="dialog" aria-modal="true" aria-label={wish?"模拟反馈":"确认操作"} className="st-card">
        {wish?<><h2>模拟反馈</h2><p>仅供内部预览，不代表客户确认。</p>
          <div className="st-pair">{feedback.map(f=><button key={f} aria-pressed={wish===f} onClick={()=>simulate(f)}>{f}</button>)}</div>
          <p>记录左侧主方案当前视角</p>
          <div className="st-pair"><button onClick={()=>simulate("")}>取消</button>
            <button disabled={!!busy} className="st-main" onClick={()=>addPin(wish,wish,true)}>记录模拟反馈</button></div>
        </>:prompt==="summary"?<>
          <h2>客户摘要预览</h2>{info.logo&&<img src={info.logo} alt="展示标识"/>}<b>{info.title}</b>{info.byline}
          {sides.map(({plan},i)=><div className="st-slab" key={i}><b>方案 {i?"B":"A"}</b>
            {customerFacts(plan).map(t=><span key={t}>{t}</span>)}</div>)}
          <small>请核对允许展示的字段和标识。文件不含内部沟通及模拟反馈。</small>
          <div className="st-pair"><button onClick={()=>ask(null)}>返回</button>
            <button className="st-main" onClick={()=>exportFile(false)}>导出客户摘要</button></div>
        </>:prompt==="apply"?<>
          <h2>带入当前选型草稿</h2>
          <p>左侧为原选型，右侧为备选。保留原图和原报价记录，带入后请核对分色要求和附件，再保存并计算。</p>
          <div className="st-diff">{differences(d.plans.find(p=>p.id==="current")!,a).map(v=>
            <div key={v.key}><b>{v.key}</b><span>{v.a}</span><span>{v.b}</span></div>)}</div>
          {partial&&<small className="st-alert">部分附件未展示，请对照选型清单确认。</small>}
          <div className="st-pair"><button onClick={()=>ask(null)}>取消</button>
            <button className="st-main" onClick={adopt}>确认带入</button></div>
        </>:<>
          <h2>{prompt==="remove"?"移除此备选？":prompt==="draft"?"放弃未提交的文字？":"放弃未保存的更改并关闭？"}</h2>
          <small>已保存的演示版本与原报价会保留。</small>
          <div className="st-pair"><button onClick={()=>ask(null)}>取消</button>
            <button className="st-main" onClick={()=>{if(prompt==="remove")remove();
              else if(prompt==="draft"){clearMark();ask(null);}else{vault.discard();ctx.exit();}}}>确认</button></div>
        </>}
      </section>
    </div>}
    {(notice||busy)&&<div className={busy?"st-busy":"st-toast"} role="status"><span>{busy||notice}</span></div>}
  </div>;
}

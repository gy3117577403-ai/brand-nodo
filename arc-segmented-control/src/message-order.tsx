import {useEffect, useRef, useState} from "react";
import {CheckCircle2, ChevronRight, CircleHelp, Clock3, Scan, X} from "lucide-react";
import {Icon} from "./message-panels";
import {Composer, Thread, type ComposerProps, type ThreadProps} from "./message-thread";
import {matchesLine, type OrderCard, type OrderTarget, type Product, type ProductLine,
  type Question, type Region} from "./message-service";

declare global {
  interface Window {
    NodoOrderDiscussion?:{
      submit:(ref:string,version:string,action:string,values:Record<string,unknown>,nonce:string)=>Promise<void>;
      thumbnail:(ref:string,region:Region)=>Promise<string>;
    }
  }
}

const titles={config:"配置疑问",drawing:"图纸疑问",info:"请求补充资料"};
const status={sales:"待销售确认",review:"待技术复核",resolved:"已解决"};
const actions={question:"提交疑问",answerQuestion:"提交回复",resolveQuestion:"确认解决",reopenQuestion:"再次提问"};
type Action=keyof typeof actions;
type View={ask?:boolean;question?:string;list?:boolean;crop?:OrderTarget};
type Props={
  card:OrderCard; entry?:OrderTarget; thread:ThreadProps; composer:ComposerProps;
  context?:Product; select:(p?:Product)=>void; dismiss:()=>void;
};
function Timer({text}:{text:string}){
  const [elapsed,setElapsed]=useState(0);
  useEffect(()=>{
    const start=performance.now();
    const id=window.setInterval(()=>setElapsed((performance.now()-start)/1000),200);
    return ()=>window.clearInterval(id);
  },[]);
  return <span role="status">{text} · {elapsed.toFixed(1)} 秒</span>;
}

function Crop({order,region,preview,open}:{order:string;region:Region;preview?:string;open:()=>void}){
  const [image,setImage]=useState(preview||"");
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let live=true;
    setFailed(false);setImage(preview||"");
    if(!preview&&window.NodoOrderDiscussion)void window.NodoOrderDiscussion.thumbnail(order,region)
      .then(url=>{if(live)setImage(url)})
      .catch(()=>{if(live)setFailed(true)});
    return ()=>{live=false};
  },[order,region.fileId,region.page,region.rotation,region.x,region.y,region.w,region.h,preview]);
  return <button type="button" className="mc-crop" onClick={open} aria-label={"定位原图第 "+region.page+" 页"}>
    {image?<img src={image} alt="图纸框选区域"/>:failed?"查看原图":<Timer text="加载截图"/>}
    <span><Scan/>定位原图</span>
  </button>;
}

function Facts({item:q,line,order,open}:{item:Question;line:ProductLine;order:string;open:()=>void}){
  return <div className="mc-facts">
    <div className="mc-facts-title"><strong>{titles[q.kind]}</strong>
      <span data-state={q.status}>{status[q.status]}</span></div>
    <b>{line.name}</b>
    {line.specification&&<small>{line.specification}</small>}
    {q.current&&<div><small>当前配置</small>{q.current}</div>}
    {q.expected&&<div><small>图纸要求</small>{q.expected}</div>}
    {q.region&&<Crop order={order} region={q.region} open={open}/>}
    {q.pause&&q.status!=="resolved"&&<small className="mc-pause">本产品已暂停</small>}
  </div>;
}

function Editor({card,item:q,line,entry,close,open,inline,offline}:{
  card:OrderCard;item?:Question;line:ProductLine;entry?:OrderTarget;close:(sent?:boolean)=>void;
  open:()=>void;inline:boolean;offline:boolean;
}){
  const [kind,setKind]=useState<Question["kind"]>(entry?.region?"drawing":"config");
  const [value,setValue]=useState("");
  const [expected,setExpected]=useState("");
  const [text,setText]=useState("");
  const [pause,setPause]=useState(false);
  const [busy,setBusy]=useState<Action>();
  const [error,setError]=useState("");
  const active=useRef(false);
  const request=useRef({key:"",nonce:""});
  const region=entry?.region;
  const lock=line.lock||entry?.current;
  const responding=q?.canAnswer||q?.canReview;
  const title=q?status[q.status]:"发起疑问";
  async function submit(action:Action){
    if(active.current||offline)return;
    if(!text.trim()&&action!=="resolveQuestion"){setError("请填写说明");return}
    const params=q?{ref:q.task,question:q.id,note:text.trim()}:
      {ref:line.task,line:line.line,note:text.trim(),kind,pause,region,
        current:kind==="info"?undefined:value.trim(),expected:kind==="info"?undefined:expected.trim()};
    const key=JSON.stringify([card.ref,action,params]);
    if(request.current.key!==key)request.current={key,nonce:crypto.randomUUID()};
    active.current=true;setBusy(action);setError("");
    try{
      if(!window.NodoOrderDiscussion)throw new Error("当前页面不支持订单处理，请从工作台进入。");
      await window.NodoOrderDiscussion.submit(card.ref,card.version,action,params,request.current.nonce);
      close(true);
    }catch(e){setError(e instanceof Error?e.message:"提交失败，请重试")}
    finally{
      window.dispatchEvent(new Event("nodo:message-refresh"));
      active.current=false;setBusy(undefined);
    }
  }
  const primary=(action:Action,secondary=false)=><button type="button" className={secondary?"mc-secondary":"mc-primary"}
    disabled={!!busy||offline} onClick={()=>submit(action)}>
    {busy===action?<Timer text="提交中"/>:actions[action]}</button>;
  function crop(){
    window.dispatchEvent(new CustomEvent("nodo:order-crop",{detail:{ref:card.ref,task:line.task,line:line.line}}));
  }
  return <div className="mc-edit" role="region" aria-label={title}>
    <div className="mc-edit-head"><strong>{title}</strong><Icon label="返回聊天" icon={X} click={()=>close()} disabled={!!busy}/></div>
    <div className="mc-scroll mc-edit-body">
      {q?<><Facts item={q} line={line} order={card.ref} open={open}/>
        {q.history?.length?q.history.map((record,i)=><div className="mc-order-event" key={i}>
          <small>{record.by} · {actions[record.event]} · {new Date(record.at).toLocaleString("zh-CN",{hour12:false})}</small>
          {record.note&&<p>{record.note}</p>}
        </div>):<><p>{q.note}</p>{q.answer&&<p>{q.answer}</p>}</>}
      </>:<>
        <b>{line.name}</b>
        <small>{line.specification}</small>
        <div className="mc-tabs">{(Object.keys(titles) as Question["kind"][]).map(k=><button type="button"
          disabled={!!busy} key={k} aria-pressed={kind===k} onClick={()=>setKind(k)}>{titles[k]}</button>)}</div>
        {kind!=="info"&&<>
          <label><span>当前配置{lock&&<button type="button" className="mc-link" disabled={!!busy} onClick={()=>setValue(lock)}>外门锁 · {lock}</button>}</span>
            <input maxLength={200} aria-label="当前配置" disabled={!!busy} placeholder="选填" value={value} onChange={e=>setValue(e.target.value)}/></label>
          <label>图纸要求<input maxLength={200} disabled={!!busy} placeholder="选填" value={expected} onChange={e=>setExpected(e.target.value)}/></label>
        </>}
        {region&&<Crop order={card.ref} region={region} preview={entry?.preview} open={open}/>}
        {inline&&line.fileId&&<button type="button" className="mc-link" disabled={!!busy} onClick={crop}><Scan/>{region?"重新框选":"框选图纸"}</button>}
      </>}
      {(!q||responding)&&<label>{q?(q.canReview?"复核说明":"销售回复"):"疑问说明"}
        <textarea maxLength={1500} disabled={!!busy} rows={3} placeholder={q?.canReview?"确认解决时可不填":q?"填写确认结果或补充说明":"请"+(card.salesName||"销售")+"确认…"}
          value={text} onChange={e=>setText(e.target.value)}/></label>}
      {!q&&<label className="mc-check-line"><input type="checkbox" disabled={!!busy} checked={pause} onChange={e=>setPause(e.target.checked)}/>暂停该产品，待技术复核</label>}
    </div>
    {(error||offline)&&<div className="mc-error" role="alert">{offline?"暂时离线，正在重连…":error}</div>}
    {(!q||responding)&&<div className="mc-edit-actions">
      {!q&&<><small>@{card.salesName||"销售"}</small>{primary("question")}</>}
      {q?.canAnswer&&primary("answerQuestion")}
      {q?.canReview&&<>{primary("reopenQuestion",true)}{primary("resolveQuestion")}</>}
    </div>}
  </div>;
}

export function OrderThread({card,entry,thread,composer,context,select,dismiss}:Props){
  const [view,setView]=useState<View>({});
  const inline=!!entry?.host;
  const issue=card.questions.find(q=>q.id===view.question);
  const todo=card.questions.filter(q=>q.status!=="resolved");
  const line=card.lines.find(row=>context&&matchesLine(row,context));
  const chosen=issue?card.lines.find(row=>matchesLine(row,issue)):line;
  const canAsk=!!line?.ask||(!context&&card.lines.some(row=>row.ask));
  const regions=view.crop?.line===line?.line&&view.crop?.task===line?.task?view.crop:undefined;
  const editing=issue||view.ask&&chosen?.ask;
  const slot=(row:Product)=>card.lines.findIndex(p=>matchesLine(p,row));
  useEffect(()=>{
    if(entry?.question)setView({question:entry.question});
    else if(entry?.ask)setView({ask:true,crop:entry});
    else setView({});
  },[entry,thread.focus]);
  function filter(row?:ProductLine){
    select(row);setView({});
    if(inline&&row&&row.task===entry?.task)
      window.dispatchEvent(new CustomEvent("nodo:order-filter",{detail:{ref:card.ref,task:row.task,line:row.line}}));
  }
  const ask=()=>{
    if(view.ask)return;
    const row=line||card.lines.find(p=>p.ask);
    if(!row)return;
    if(!context)select(row);
    setView({ask:true});
  };
  function jump(product:Product,region?:Region,question?:string){
    if(!region)return;
    if(!inline)dismiss();
    window.dispatchEvent(new CustomEvent("nodo:order-region",{detail:{
      ref:card.ref,task:product.task,line:product.line,region,question
    }}));
  }
  const changing=!!view.list||!!editing;
  return <>
    <div className="mc-order-tools">
      <select aria-label="筛选产品" value={line?slot(line):-1}
        onChange={e=>filter(card.lines[Number(e.target.value)])}>
        <option value={-1}>全部产品</option>
        {card.lines.map((row,i)=><option value={i} key={i}>{row.line+1} · {row.name}</option>)}
      </select>
      {todo.length>0&&<button type="button" className="mc-open-questions" aria-pressed={!!view.list}
        onClick={()=>setView(view.list?{}:{list:true})}><Clock3/>待处理 {todo.length} 项</button>}
      {canAsk&&<button type="button" className="mc-link" aria-pressed={!!view.ask} onClick={ask}><CircleHelp/>发起疑问</button>}
    </div>
    {view.list?<div className="mc-scroll mc-question-list">
      {todo.map(q=>{
        const row=card.lines[slot(q)];
        return <button type="button" key={q.id} onClick={()=>setView({question:q.id})}>
          <span><b>{row?.name} · {titles[q.kind]}</b><small>{q.note}</small></span>
          <span data-state={q.status}>{status[q.status]}</span><ChevronRight/>
        </button>;
      })}
      {!todo.length&&<p className="mc-quiet">暂无待处理疑问</p>}
    </div>:editing&&chosen?<Editor key={issue?.id||("new"+slot(chosen))} card={card} line={chosen} item={issue}
      inline={inline&&entry?.task===chosen.task} offline={composer.offline} entry={regions} close={()=>setView({})}
      open={()=>jump(chosen,issue?issue.region:regions?.region,issue?.id)}/>:null}
    {!changing&&<>
      <Thread key={context?JSON.stringify(context):"all"} {...thread} context={context} renderCard={post=>{
        if(!post.context)return null;
        const row=card.lines[slot(post.context)];
        if(!row)return null;
        const q=card.questions.find(it=>it.id===post.context?.question);
        if(!q)return !context&&<button type="button" className="mc-product-tag" onClick={()=>filter(row)}>{row.name}<ChevronRight/></button>;
        const first=post.context.event==="question"||post.seq===q.seq;
        return <div className="mc-order-card">
          {first&&<><div className="mc-body">{post.mentions.map(p=><mark key={p.id}>@{p.name} </mark>)}{q.note}</div>
            <Facts item={q} line={row} order={card.ref} open={()=>jump(row,q.region,q.id)}/></>}
          <button type="button" className="mc-link" onClick={()=>setView({question:q.id})}>
            {q.status==="resolved"?<CheckCircle2/>:null}
            {!first&&<small>{row.name} · {status[q.status]}</small>}
            {q.canAnswer?"去处理":q.canReview?"去复核":"查看疑问"}<ChevronRight/>
          </button>
        </div>;
      }}/>
      <Composer {...composer}/>
    </>}
  </>;
}

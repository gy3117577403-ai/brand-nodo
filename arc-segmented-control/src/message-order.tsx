import {useEffect, useRef, useState} from "react";
import {CheckCircle2, ChevronRight, CircleHelp, Clock3, Scan, X} from "lucide-react";
import {Attachment,Icon} from "./message-panels";
import {EngineeringCard,EngineeringReview,changeStatus,useApplying} from "./message-engineering";
import {Composer, Thread, type ComposerProps, type ThreadProps} from "./message-thread";
import {isPicture,PendingFiles,useScreenshot} from "./message-tools";
import {draft,encode,preview,type Draft,type Post,type QuestionForm,matchesLine, type OrderCard, type OrderTarget, type Product, type ProductLine,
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
type Proposal={post?:Post; unsent?:Draft; key:string};
type View={pick?:Proposal;ask?:boolean;question?:string;list?:boolean;crop?:OrderTarget;change?:string};
type Props={
  card:OrderCard; entry?:OrderTarget; thread:ThreadProps; composer:ComposerProps;
  questionDraft:(p:Product)=>Draft|undefined;
  saveQuestion:(p:Product,d?:Draft,sent?:boolean)=>void;
  currentKey:string;context?:Product; select:(p?:Product)=>void; dismiss:()=>void;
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

function newQuestion(line:ProductLine,proposal?:Proposal,entry?:OrderTarget):Draft{
  const source=proposal?.post;
  const unsent=proposal?.unsent;
  const text=(source?.text||unsent?.text||"").slice(0,1500);
  const lock=line.lock||entry?.current||"";
  const relevant=lock&&/门锁|MS\s*\d+/i.test(text)&&!text.includes("内门");
  const codes=[...new Set(text.toUpperCase().match(/MS\d{3,5}\b/g))].filter(k=>!lock.toUpperCase().includes(k));
  const origin=unsent?.nonce&&proposal?{key:proposal.key,nonce:unsent.nonce}:undefined;
  return {...draft(),text,files:unsent?.files.filter(isPicture)||[],form:{
    kind:entry?.region?"drawing":"config",region:entry?.region,source,origin,pause:false,
    current:entry?.prefill?.slice(0,200)||(relevant?lock:""),expected:relevant&&codes.length===1?codes[0]:""
  }};
}

function Editor({card,item:q,line,entry,close,open,inline,offline,stored,save,me,busyChange}:{
  stored?:Draft;save:(d?:Draft,sent?:boolean)=>void;me:string;busyChange:(next:boolean)=>void;
  card:OrderCard;item?:Question;line:ProductLine;entry?:OrderTarget;close:(sent?:boolean)=>void;
  open:(region:Region)=>void;inline:boolean;offline:boolean;
}){
  const [seed]=useState(()=>newQuestion(line,undefined,entry));
  const d=stored||seed;
  const form=d.form!;
  const {kind,current:value,expected,pause,source}=form;
  const [answer,setAnswer]=useState("");
  const text=q?answer:d.text;
  const patch=(delta:Partial<Draft>,fields:Partial<QuestionForm>={})=>{
    save({...d,...delta,form:{...form,...fields},nonce:crypto.randomUUID()});
  };
  const setText=(text:string)=>q?setAnswer(text):patch({text});
  useEffect(()=>{
    if(!q&&entry?.region&&entry.region!==form.region)patch({},{region:entry.region});
    else if(!q&&!stored&&entry?.region)save(d);
  },[entry?.region]);
  const [busy,setBusy]=useState<Action>();
  const [error,setError]=useState("");
  const active=useRef(false);
  const request=useRef({key:"",nonce:""});
  const region=form.region;
  const limit=region?3:4;
  function attach(files:File[]){
    if(files.some(f=>!isPicture(f))){setError("疑问仅支持 PNG 或 JPG 图片");return}
    if(files.length>limit||files.reduce((s,f)=>s+f.size,0)>10485760){setError("每条疑问最多 4 张图片，合计不超过 10 MB");return}
    setError("");patch({files});
  }
  const capture=useScreenshot(d.files,!!busy,attach,setError,false,!q);
  const lock=line.lock||entry?.current;
  const responding=q?.canAnswer||q?.canReview;
  const title=q?status[q.status]:"发起疑问";
  async function submit(action:Action){
    if(active.current||offline)return;
    if(!text.trim()&&action!=="resolveQuestion"){setError("请填写说明");return}
    const params=q?{ref:q.task,question:q.id,note:text.trim()}:
      {ref:line.task,line:line.line,note:text.trim(),kind,pause,region,
        current:kind==="info"?undefined:value.trim(),expected:kind==="info"?undefined:expected.trim()};
    const key=JSON.stringify([card.ref,action,params,d.nonce]);
    if(request.current.key!==key)request.current={key,nonce:q?crypto.randomUUID():d.nonce};
    active.current=true;busyChange(true);setBusy(action);setError("");
    try{
      if(!window.NodoOrderDiscussion)throw new Error("当前页面不支持订单处理，请从工作台进入。");
      const payload=q?params:{...params,sourcePost:source?.seq,files:await Promise.all(d.files.map(encode))};
      await window.NodoOrderDiscussion.submit(card.ref,card.version,action,payload,request.current.nonce);
      if(!q)save(undefined,true);
      close(true);
    }catch(e){setError(e instanceof Error?e.message:"提交失败，请重试")}
    finally{
      window.dispatchEvent(new Event("nodo:message-refresh"));
      active.current=false;busyChange(false);setBusy(undefined);
    }
  }
  const primary=(action:Action,secondary=false)=><button type="button" className={secondary?"mc-secondary":"mc-primary"}
    disabled={!!busy||offline} onClick={()=>submit(action)}>
    {busy===action?<Timer text="提交中"/>:actions[action]}</button>;
  function crop(){
    window.dispatchEvent(new CustomEvent("nodo:order-crop",{detail:{ref:card.ref,task:line.task,line:line.line}}));
  }
  return <div className="mc-edit" role="region" aria-label={title} onPaste={e=>{
    if(q||busy||!e.clipboardData.files.length)return;
    e.preventDefault();
    attach([...d.files,...Array.from(e.clipboardData.files)]);
  }}>
    <div className="mc-edit-head"><strong>{title}</strong><Icon label="返回聊天" icon={X} click={()=>close()} disabled={!!busy}/></div>
    <div className="mc-scroll mc-edit-body">
      {q?<><Facts item={q} line={line} order={card.ref} open={()=>q.region&&open(q.region)}/>
        {q.files?.map(f=><Attachment me={me} file={f} key={f.id}/>)}
        {q.history?.length?q.history.map((record,i)=><div className="mc-order-event" key={i}>
          <small>{record.by} · {actions[record.event]} · {new Date(record.at).toLocaleString("zh-CN",{hour12:false})}</small>
          {record.note&&<p>{record.note}</p>}
        </div>):<><p>{q.note}</p>{q.answer&&<p>{q.answer}</p>}</>}
      </>:<>
        <b>{line.name}</b>
        <small>{line.specification}</small>
        {source&&<div className="mc-reference"><span>引用 {source.name} · {preview(source)}</span></div>}
        {source?.files.filter(f=>f.picture).map(f=><Attachment me={me} file={f} key={f.id}/>)}
        <div className="mc-tabs">{(Object.keys(titles) as Question["kind"][]).map(k=><button type="button"
          disabled={!!busy} key={k} aria-pressed={kind===k} onClick={()=>patch({},{kind:k})}>{titles[k]}</button>)}</div>
        {kind!=="info"&&<>
          <label><span>当前配置{lock&&<button type="button" className="mc-link" disabled={!!busy} onClick={()=>patch({},{current:lock})}>外门锁 · {lock}</button>}</span>
            <input maxLength={200} aria-label="当前配置" disabled={!!busy} placeholder="选填" value={value} onChange={e=>patch({},{current:e.target.value})}/></label>
          <label>图纸要求<input maxLength={200} disabled={!!busy} placeholder="选填" value={expected} onChange={e=>patch({},{expected:e.target.value})}/></label>
        </>}
        {region&&<Crop order={card.ref} region={region} preview={entry?.preview} open={()=>open(region)}/>}
        {capture.editor}
        <PendingFiles busy={!!busy} files={d.files} edit={capture.open} remove={i=>attach(d.files.filter((_,n)=>n!==i))}/>
        <div className="mc-issue-pictures">
          {capture.trigger}
          {region&&<button type="button" disabled={!!busy} onClick={()=>patch({},{region:undefined})}>移除框选</button>}
          {inline&&line.fileId&&<button type="button" className="mc-link" disabled={!!busy} onClick={crop}><Scan/>{region?"重新框选":"框选图纸"}</button>}
        </div>
      </>}
      {(!q||responding)&&<label>{q?(q.canReview?"复核说明":"销售回复"):"疑问说明"}
        <textarea maxLength={1500} disabled={!!busy} rows={3} placeholder={q?.canReview?"确认解决时可不填":q?"填写确认结果或补充说明":"请"+(card.salesName||"销售")+"确认…"}
          value={text} onChange={e=>setText(e.target.value)}/></label>}
      {!q&&<label className="mc-check-line"><input type="checkbox" disabled={!!busy} checked={pause} onChange={e=>patch({},{pause:e.target.checked})}/>暂停该产品，待技术复核</label>}
    </div>
    {(error||offline)&&<div className="mc-error" role="alert">{offline?"暂时离线，正在重连…":error}</div>}
    {(!q||responding)&&<div className="mc-edit-actions">
      {!q&&<><small>@{card.salesName||"销售"}</small>{stored&&<button type="button" className="mc-clear-draft" disabled={!!busy} onClick={()=>{save();close()}}>清除草稿</button>}{primary("question")}</>}
      {q?.canAnswer&&primary("answerQuestion")}
      {q?.canReview&&<>{primary("reopenQuestion",true)}{primary("resolveQuestion")}</>}
    </div>}
  </div>;
}

export function OrderThread({card,entry,thread,composer,context,select,dismiss,questionDraft,saveQuestion,currentKey}:Props){
  const [submitting,setSubmitting]=useState(false);
  const [warning,setWarning]=useState("");
  const [view,setView]=useState<View>({});
  const inline=!!entry?.host;
  const issue=card.questions.find(q=>q.id===view.question);
  const todo=card.questions.filter(q=>q.status!=="resolved");
  const review=card.changes?.find(change=>change.id===view.change);
  useApplying(thread.me,thread.room.id,card,composer.offline||!thread.visible);
  const changes=card.changes?.filter(change=>change.state==="pending")||[];
  const line=card.lines.find(row=>context&&matchesLine(row,context));
  const chosen=review||issue?card.lines.find(row=>matchesLine(row,review||issue)):line;
  const canAsk=!!line?.ask||(!context&&card.lines.some(row=>row.ask));
  const regions=view.crop?.line===line?.line&&view.crop?.task===line?.task?view.crop:undefined;
  const editing=issue||view.ask&&chosen?.ask;
  const slot=(row:Product)=>card.lines.findIndex(p=>matchesLine(p,row));
  useEffect(()=>{
    if(entry?.change)setView({change:entry.change});
    else if(entry?.question)setView({question:entry.question});
    else if(entry?.ask)setView({ask:true,crop:entry});
    else setView({});
  },[entry,thread.focus]);
  function filter(row?:ProductLine){
    setWarning("");select(row);setView({});
    if(inline&&row&&row.task===entry?.task)
      window.dispatchEvent(new CustomEvent("nodo:order-filter",{detail:{ref:card.ref,task:row.task,line:row.line}}));
  }
  function conflicts(row:ProductLine,proposal:Proposal){
    const saved=questionDraft(row);
    if(!saved)return false;
    if(proposal.post)return saved.form?.source?.seq!==proposal.post.seq;
    const next=proposal.unsent;
    return !!next&&(!!next.text||!!next.files.length)&&saved.form?.origin?.nonce!==next.nonce;
  }
  function begin(row:ProductLine,proposal:Proposal,replace=false){
    if(!row.ask||submitting)return;
    const saved=questionDraft(row);
    if(saved&&!replace&&conflicts(row,proposal)){
      setView({pick:proposal});
      setWarning("此产品有未提交的疑问草稿。可返回处理，或选择替换。");
      return;
    }
    setWarning("");
    if(!saved||replace){
      const item=newQuestion(row,proposal);
      if(item.text||item.form?.source||item.files.length)saveQuestion(row,item);
    }
    if(!line||!matchesLine(row,line))select(row);
    setView({ask:true});
  }
  function ask(unsent?:Draft,post?:Post){
    if(view.ask||submitting||composer.busy)return;
    const target=post?.context||unsent?.reply?.context||line;
    const options=card.lines.filter(p=>p.ask&&(!target||matchesLine(p,target)));
    if(!options.length)return;
    if(unsent&&unsent.text.length>1500){
      setWarning("疑问说明最多 1500 字，请精简后再转。");return;
    }
    if(unsent&&(unsent.files.some(f=>!isPicture(f))||unsent.share)){
      setWarning("疑问仅支持图片，请先移除其他附件或业务卡片。");return;
    }
    const proposal={unsent,post,key:currentKey};
    setWarning("");
    if(options.length>1)setView({pick:proposal});
    else begin(options[0],proposal);
  }
  const canTransfer=(p:Post)=>!p.context?.question&&!p.context?.change&&!card.questions.some(q=>q.sourcePost===p.seq)
    &&card.lines.some(row=>row.ask&&(!p.context||matchesLine(row,p.context)));
  function jump(product:Product,region?:Region,question?:string){
    if(!region)return;
    if(!inline)dismiss();
    window.dispatchEvent(new CustomEvent("nodo:order-region",{detail:{
      ref:card.ref,task:product.task,line:product.line,region,question
    }}));
  }
  const changing=!!view.list||!!editing||!!view.pick||!!review;
  useEffect(()=>{
    if(!changing)return;
    const back=(e:KeyboardEvent)=>{
      if(e.key!=="Escape"||e.isComposing||document.querySelector(".mc-capture,.mc-modal"))return;
      e.preventDefault();e.stopPropagation();
      if(!submitting){setView({});setWarning("")}
    };
    window.addEventListener("keydown",back,true);
    return ()=>window.removeEventListener("keydown",back,true);
  },[changing,submitting]);
  return <>
    <div className="mc-order-tools">
      <select aria-label="筛选产品" disabled={submitting} value={line?slot(line):-1}
        onChange={e=>filter(card.lines[Number(e.target.value)])}>
        <option value={-1}>全部产品</option>
        {card.lines.map((row,i)=><option value={i} key={i}>{row.line+1} · {row.name}</option>)}
      </select>
      {todo.length+changes.length>0&&<button type="button" className="mc-open-questions" disabled={submitting} aria-pressed={!!view.list}
        onClick={()=>setView(view.list?{}:{list:true})}><Clock3/>待处理 {todo.length+changes.length} 项</button>}
      {canAsk&&<button type="button" className="mc-link" title="发起疑问 (Alt+Q)" disabled={submitting||composer.busy} aria-pressed={!!view.ask}
        onClick={()=>ask(composer.value)}><CircleHelp/>{line&&questionDraft(line)&&!editing?"继续疑问":"发起疑问"}</button>}
    </div>
    {warning&&<div className="mc-error" role="alert">{warning}
      <Icon label="关闭提示" icon={X} click={()=>setWarning("")}/></div>}
    {view.pick?<div className="mc-scroll mc-question-list">
      <div className="mc-edit-head"><strong>选择疑问所属产品</strong>
        <Icon label="返回聊天" icon={X} click={()=>{setView({});setWarning("")}}/></div>
      {card.lines.filter(p=>{const bound=view.pick?.post?.context||view.pick?.unsent?.reply?.context||line;return p.ask&&(!bound||matchesLine(p,bound))}).map(row=>{
        const conflict=conflicts(row,view.pick!);
        return <button type="button" key={slot(row)} onClick={()=>begin(row,view.pick!,!!(conflict&&warning))}>
          <span><b>{row.line+1} · {row.name}</b><small>{row.specification}</small></span>
          {conflict&&warning?"替换草稿":questionDraft(row)?"继续草稿":null}<ChevronRight/>
        </button>;
      })}
      {warning&&line&&questionDraft(line)&&<button type="button" onClick={()=>{setWarning("");setView({ask:true})}}>继续原草稿<ChevronRight/></button>}
    </div>:view.list?<div className="mc-scroll mc-question-list">
      {changes.map(item=><button type="button" key={item.id} onClick={()=>setView({change:item.id})}>
        <span><b>{card.lines[slot(item)]?.name} · 工程变更</b><small>{item.summary}</small></span>
        <span>{changeStatus(item)}</span><ChevronRight/>
      </button>)}
      {todo.map(q=>{
        const row=card.lines[slot(q)];
        return <button type="button" key={q.id} onClick={()=>setView({question:q.id})}>
          <span><b>{row?.name} · {titles[q.kind]}</b><small>{q.note}</small></span>
          <span data-state={q.status}>{status[q.status]}</span><ChevronRight/>
        </button>;
      })}
      {!todo.length&&!changes.length&&<p className="mc-quiet">暂无待处理事项</p>}
    </div>:review&&chosen?<EngineeringReview key={review.id} card={card} item={review} line={chosen}
      me={thread.me} busyChange={setSubmitting} offline={composer.offline} timer={<Timer text="提交中"/>}
      showQuestion={question=>setView({question})} close={()=>setView({})}
      drawing={()=>jump(chosen,{fileId:chosen.fileId!,page:1,rotation:0,x:0,y:0,w:1,h:1})}/>
    :editing&&chosen?<Editor key={issue?.id||("new"+slot(chosen))} card={card} line={chosen} item={issue}
      me={thread.me} busyChange={setSubmitting} stored={issue?undefined:questionDraft(chosen)}
      save={(d,sent)=>saveQuestion(chosen,d,sent)}
      inline={inline&&entry?.task===chosen.task} offline={composer.offline} entry={regions} close={()=>setView({})}
      open={region=>jump(chosen,region,issue?.id)}/>:null}
    {!changing&&<>
      <Thread key={context?JSON.stringify(context):"all"} {...thread} context={context}
        transfer={p=>ask(undefined,p)} mayTransfer={canTransfer} drawing={p=>{
          const fileId=card.lines.find(row=>matchesLine(row,p))?.fileId;
          if(fileId)jump(p,{fileId,page:1,rotation:0,x:0,y:0,w:1,h:1});
        }} renderCard={post=>{
        if(!post.context)return null;
        const row=card.lines[slot(post.context)];
        if(!row)return null;
        const change=card.changes?.find(item=>item.id===post.context?.change);
        if(change)return <EngineeringCard item={change} line={row} first={post.seq===change.seq}
          open={()=>setView({change:change.id})}/>;
        const q=card.questions.find(it=>it.id===post.context?.question);
        if(!q)return !context&&!post.share&&<button type="button" className="mc-product-tag" onClick={()=>filter(row)}>{row.name}<ChevronRight/></button>;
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
      <Composer key={currentKey} {...composer} context={context} ask={canAsk?ask:undefined}/>
    </>}
  </>;
}

import {useEffect,useRef,useState} from "react";
import {details,step,useRuleFeedback,type Reason} from "./rule-feedback";
import {ArrowLeft,Check,ChevronDown,ChevronRight,Plus,SlidersHorizontal,TriangleAlert} from "lucide-react";
import Button from "./arc/button/button";
import Segments from "./arc/segmented-control/segmented-control";
import {identity,labels,type Subject,type Dims,type Data,type RecordEntry} from "./mount-review";
import {materialRequest,PriceRequestError} from "./price-library-api";
import {errorText} from "./standard-config";
import {RulePanel,RuleActions,type RuleSection} from "./rule-workspace";
import {TrialStage,useTrialData,Sizes} from "./mount-trial";
import {useBoardInspection} from "./mount-face-controls";
import {emptyProfile,type Profile} from "./profile-geometry";
import {measure,SizeFields,HoleFields,Links,Samples} from "./mount-profile-fields";
import "./mount-profile.css";

export type ProfileStart={dims:Dims;tab:RuleSection};
export function ProfileLink({s,tab,dims,disabled,open}:{s:Subject;tab:RuleSection;dims:Dims;disabled:boolean;open?:(v:ProfileStart)=>void}){
  if(!open||!s.ready||s.tryScope||s.project||tab==="place"||s.entry.newPanel&&!s.entry.active?.placement)return null;
  const p=s.entry.active?.profile;
  return <button className="pr-link" type="button" disabled={disabled} onClick={()=>open({dims,tab})}>
    <SlidersHorizontal size={16}/><strong>{tab==="check"?"多规格试装":"随动、配套与孔组"}</strong>
    {p&&<small>{[p.sizes.length&&p.sizes.length+" 轴",p.links.length&&p.links.length+" 件",p.holes.length&&p.holes.length+" 组"].filter(Boolean).join(" · ")}</small>}
    <ChevronRight size={15}/></button>;
}
const next=(d:Dims):Dims=>({width:d.width+(d.width>4900?-100:100),height:d.height+(d.height>4900?-100:100),depth:d.depth+(d.depth>4950?-50:50)});
const sectionOptions=[{value:"sizes",label:"随动尺寸"},{value:"links",label:"配套件"},{value:"holes",label:"安装孔"}];
const short=(v:number[])=>v.map(n=>Number(n.toFixed(3))).join(" × ");
export function ProfileEditor({s,data,start,exit,wait,busy,saved,onDirty}:{s:Subject;data:Data;start:ProfileStart;exit:()=>void;
  wait:(v:boolean)=>void;busy:boolean;saved:(log:RecordEntry)=>void;onDirty:(v:boolean)=>void}){
  const live=s.entry.active,base=live?.profile??emptyProfile;
  const fit=live?.baseRule??s.item.fitting;
  const bounds=fit?.bounds;
  const spans=bounds?.[0].map((n,i)=>bounds[1][i]-n);
  const allowed=!!spans&&fit?.datum?.mode==="fixed"&&!fit.canopy&&!fit.placeholder;
  const [profile,edit]=useState<Profile>(base);
  const [tab,page]=useState<RuleSection>(start.tab);
  const [kind,show]=useState(allowed?"sizes":"links");
  const [dims,resize]=useState(start.dims),[sizing,toggle]=useState(false);
  const [others,sample]=useState(()=>{
    const last=s.entry.history.find(log=>log.profileChange&&log.matches&&log.profileSamples&&JSON.stringify(log.edition?.profile)===JSON.stringify(base));
    const values=last?.samples?.filter(d=>measure(d)!==measure(start.dims));
    return values?.length?values.slice(0,7):[next(start.dims)];
  });
  const [problem,fail]=useState(""),[stale,block]=useState(false);
  const [instance,pick]=useState(0);
  const sending=useRef(false),panel=useRef<HTMLDivElement>(null);
  const draft={profile,samples:[dims,...others]};
  const change=(patch:Partial<Profile>)=>{fail("");edit(p=>({...p,...patch}));};
  const dirty=JSON.stringify(base)!==JSON.stringify(profile);
  useEffect(()=>onDirty(dirty),[dirty,onDirty]);
  const trialData=useTrialData(s,data.items,dims,undefined,false,undefined,undefined,undefined,undefined,undefined,undefined,draft);
  const board=useBoardInspection(s.key+"/"+instance,true);
  const {trial,error,ready}=trialData;
  const check=trial?.sheet.profileCheck,results=check?.results;
  const issue=results?.find(r=>r.issues.length);
  const sameAxis=profile.sizes.some(v=>["width","depth","height"].includes(v.source)&&
    results?.every(r=>r.dims[v.source as keyof Dims]===dims[v.source as keyof Dims]));
  const warning=problem||error||s.entry.blocked&&"当前版本已标记问题，请先处理"||issue&&measure(issue.dims)+" · "+issue.issues[0]||trial?.problem||
    (sameAxis?"试装规格须覆盖变化的柜体尺寸":"");
  const canSave=dirty&&ready&&!!check&&!warning&&!stale&&!busy;
  const reasons:Reason[]=[];
  const review=step("查看对照规格",()=>page("check")),sizes=step("查看尺寸规则",()=>page("size"));
  if(stale)reasons.push(details("规则版本已变化","请退出当前编辑，重新读取最新的装配规则。"));
  if(error||problem)reasons.push(details(error||problem,"请核实当前试装数据。",step("重新试装",trialData.retry)));
  if(s.entry.blocked)reasons.push(details("当前版本已标记问题","请先在装配规则中处理已记录的问题。"));
  for(const result of results??[])for(const message of result.issues)
    reasons.push(details(measure(result.dims)+" · "+message,"请按对应规格核对安装特征、用量或尺寸范围。",review,sizes));
  if(trial?.problem)reasons.push(details(trial.problem,"请核对配套和安装特征。",sizes,review));
  if(sameAxis)reasons.push(details("对照规格未覆盖变化的柜体尺寸","请调整对照规格，使随动轴对应的尺寸有变化。",review));
  if(ready&&!check)reasons.push(details("缺少多规格试装结果","请重新读取。",step("重新试装",trialData.retry)));
  const help=useRuleFeedback({subject:s.item.name+" · 随动、配套与孔组",reasons,pending:trialData.busy});
  function select(t:RuleSection){if(t==="place")exit();else page(t);}
  async function submit(){
    if(!canSave||sending.current)return;
    wait(true);sending.current=true;fail("");
    try{
      const record=await materialRequest<RecordEntry>("mount-reviews",{...identity(s),...draft,dims,operation:"profile",token:check.token});
      onDirty(false);saved(record);
    }catch(e){fail(errorText(e));block(e instanceof PriceRequestError&&e.status===409);help.show("save",errorText(e));}
    finally{sending.current=false;wait(false);}
  }
  const reading=results?.[0]?.instances[instance];
  return <section className="mr-detail br-editor ur-editor pr-editor" aria-label="配件规则" onKeyDown={e=>{
    if(e.currentTarget.contains(e.target as Node)&&e.key==="Enter"&&(e.ctrlKey||e.metaKey)&&!e.nativeEvent.isComposing){
      e.preventDefault();if(dirty&&!busy&&!help.pending&&!canSave)help.show("save");else void submit();
    }
  }}>
    <div className="mr-detailbar">
      <Button autoFocus variant="ghost" size="sm" disabled={busy} onClick={exit}><ArrowLeft/>返回装配规则</Button>
      <strong>{labels[s.scope]}</strong><span>{s.place}</span><span className="mr-spacer"/>
      <Button size="sm" variant="secondary" disabled={busy} aria-expanded={sizing} onClick={()=>toggle(!sizing)}>{measure(dims)} mm<ChevronDown/></Button>
    </div>
    {sizing&&<Sizes s={s} dims={dims} change={d=>{if(!busy){resize(d);fail("");}}}/>}
    <div className="mr-split" inert={busy}>
      <TrialStage s={s} instance={instance} pick={pick} boardView={board} trialData={trialData} moves={{}} original={false} adjust={false} all={false} apply={()=>{}}/>
      <RulePanel tab={tab} select={select} scroll={panel} meta={<><span>V{live?.number??1} · {dirty?"试装":"当前规则"}</span>
        {reading&&<span>{short(reading.spans)} mm · {reading.holes} 孔</span>}</>}>
        {tab==="size"?<>
          <div className="pr-tabs"><Segments fullWidth label="参数类型" value={kind}
            options={sectionOptions.map(o=>({...o,disabled:!allowed&&o.value!=="links"}))}
            onValueChange={v=>{show(v);panel.current?.scrollTo(0,0);}}/></div>
          {!allowed&&<div className="pr-hint">{live?.sites?"已按实例选面，尺寸沿用原规则":"随动与孔组需固定模型基准"}</div>}
          <div key={kind} className="pr-body">
            {kind==="sizes"&&allowed&&<SizeFields rules={profile.sizes} spans={spans!} set={sizes=>change({sizes})}/>}
            {kind==="holes"&&allowed&&<HoleFields holes={profile.holes} set={holes=>change({holes})}/>}
            {kind==="links"&&<Links s={s} data={data} profile={profile} set={links=>change({links})}/>}
          </div>
        </>:<>
          <div className="pr-heading"><strong>对照规格 · mm</strong><Button size="sm" variant="ghost" disabled={others.length>=7}
            onClick={()=>{let d=next(others.at(-1)!);while(draft.samples.some(q=>measure(q)===measure(d)))d={...d,width:d.width>4999?50:d.width+1};sample([...others,d]);}}><Plus/>添加规格</Button></div>
          <Samples ds={others} update={v=>{fail("");sample(v);}}/>
          <div className="pr-heading"><strong>试装结果</strong><small>{profile.sizes.some(d=>d.step)?"含分段边界":"每柜用量与定位"}</small></div>
          <div aria-live="polite">{results?.map((r,i)=><div className="pr-reading" key={i} data-error={!!r.issues.length}>
            <div>{i>0&&i<=others.length?<button type="button" className="pr-apply" title="换到三维视图" onClick={()=>{
              sample(others.map((d,j)=>j===i-1?dims:d));resize(r.dims);fail("");pick(0);
            }}>{measure(r.dims)}<ChevronRight size={14}/></button>:<b>{measure(r.dims)}</b>}<span>{i===0?"当前":i>others.length?"边界":"对照"}</span>
              {r.issues.length?<TriangleAlert size={15}/>:<Check size={15}/>}</div>
            {r.instances.map((v,j)=><small key={j}>#{j+1}　{short(v.spans)} mm · {v.holes} 孔</small>)}
            {r.counts.map(c=><small key={c.id}>{data.items.find(a=>a.id===c.id)?.name??c.id}　× {c.count}</small>)}
            {r.issues.map(t=><p key={t}>{t}</p>)}</div>)}</div>
        </>}
      </RulePanel>
    </div>
    <footer className="mr-foot">
      <div role="status" className="br-status" data-warn={!!warning||undefined}>{warning||(ready?results?.length+" 个规格 · 规则一致":"正在试装…")}</div>
      <span className="mr-spacer"/>
      {dirty&&tab!=="check"&&<Button variant="ghost" size="sm" disabled={busy} onClick={()=>page("check")}>查看核对</Button>}
      <RuleActions help={help} editOnly tab={tab} select={select} busy={busy} changed={dirty} undo={()=>{edit(base);fail("");}} save={()=>void submit()} blocked={!canSave}/>
    </footer>
    {help.dialog}
  </section>;
}

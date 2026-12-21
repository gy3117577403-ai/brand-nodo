import {SurfaceSelector,SurfaceSummary,SurfaceAssembly} from "./surface-editor";
import {RulePanel,type RuleSection} from "./rule-workspace";
import {details,RuleButton,step,useRuleFeedback,type Reason} from "./rule-feedback";
import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {AlertCircle,ArrowLeft,Check,ChevronDown,ChevronRight,Copy,RefreshCcw} from "lucide-react";
import Button from "./arc/button/button";
import Segments from "./arc/segmented-control/segmented-control";
import {NumberField} from "./arc/number-field/number-field";
import {Select} from "./arc/select/select";
import {materialRequest} from "./price-library-api";
import {example,identity,labels,type Dims,type RecordEntry,type Subject} from "./mount-review";
import {Sizes} from "./mount-trial";
import {errorText} from "./standard-config";
import {kitNames,kitRoles,type Role,type KitRules,type PlateRule,type KitPreview} from "./roof-kit-data";
import {RoofStage} from "./roof-kit-stage";
import "./mount-roof-kit.css";

type Props={
  s:Subject;siblings:Subject[];initial:Role;back:()=>void;parent:()=>void;
  switchTo:(s:Subject,r:Role)=>void;busy:boolean;wait:(v:boolean)=>void;
  onDirty:(v:boolean)=>void;saved:(v:RecordEntry)=>void;
};
function mm(n:number){return Number(n.toFixed(3))+" mm";}
function size(d:Dims){return [d.width,d.height,d.depth].join(" × ")+" mm";}
function same(a:object,b:object){
  return Object.entries(a).every(([k,v])=>b[k as keyof typeof b]===v);
}
function Amount({label,n,change,min=0}:{label:string;n:number;change:(n:number)=>void;min?:number}){
  return <div className="mp-row"><span>{label}</span><div className="mp-amount">
    <NumberField label={label} size="sm" value={n} min={min} max={5000}
      step={.01} largeStep={1} limitHint={false} suffix=" mm" locale="zh-CN"
      formatOptions={{minimumFractionDigits:0,maximumFractionDigits:4,useGrouping:false}}
      onValueChange={change}/>
  </div></div>;
}
function Choice<T extends string>({label,value,items,change,missing}:{missing?:boolean;label:string;value:T;items:Record<T,string>;change:(v:T)=>void}){
  const options=Object.entries(items).map(([value,name])=>({value,label:String(name)}));
  return <div className="mp-row" data-needed={missing||undefined} data-kit-field={label} tabIndex={-1}><span>{label}</span>
    <Select hideLabel label={label} value={value} options={options} onValueChange={v=>change(v as T)}/>
  </div>;
}
type Stock=Pick<PlateRule,"gaugeMode"|"gauge">;
function Gauge({r,edit,t}:{r:Stock;edit:(p:Partial<Stock>)=>void;t:number}){
  return <><Choice label="板厚" value={r.gaugeMode} items={{parent:"随总成 · "+mm(t),fixed:"固定厚度"}}
    change={gaugeMode=>edit({gaugeMode})}/>
    {r.gaugeMode==="fixed"&&<Amount label="固定厚度" n={r.gauge} change={gauge=>edit({gauge})}/>}</>;
}
function Plate({info,rules,role,apply,tab}:{tab:RuleSection;info:KitPreview;rules:KitRules;role:"left"|"right";apply:(v:KitRules)=>void}){
  const p=info.part,r=rules[role],q=p.structure.plates.find(x=>x.role===role)!;
  const other=role==="left"?"right":"left";
  const edit=(patch:Partial<PlateRule>)=>apply({...rules,[role]:{...r,...patch}});
  const number=(label:string,k:keyof PlateRule,min=0)=>
    <Amount key={k} label={label} n={r[k] as number} min={min} change={n=>edit({[k]:n})}/>;
  const pending=p.structure.pending??[];
  const missing=(name:string)=>pending.includes((role==="left"?"左":"右")+"固定板 · "+name);
  return <>
    {tab==="check"&&<details open className="rk-print">
      <summary><strong>原图基准</strong><span>400 × 250</span><ChevronDown/></summary>
      <div className="rk-print-body">
        <div className="rk-value">固定板 <strong>222 × 36 × 17 mm</strong></div>
        <div className="rk-value">槽口 · 横 × 纵 <strong>12.5 × 10.5 mm</strong></div>
        <div className="rk-value">槽心内偏 <strong>6 mm</strong></div>
        <div className="rk-value">总成首孔 <strong>8 + 58 = 66 mm</strong></div>
        <div className="rk-value">总成末孔 <strong>66 + 120 = 186 mm</strong></div>
        <button type="button" disabled={same(r,info.original[role])} onClick={()=>edit(info.original[role])}>恢复本件原图值</button>
      </div>
    </details>}
    {tab!=="check"&&<div className="rk-group">
      <div className="rk-subhead"><strong>{tab==="place"?"安装基准":"随动规则"}</strong>
        <button type="button" disabled={same(r,rules[other])} onClick={()=>apply({...rules,[other]:{...r}})}>
          <Copy/>同步到{other==="left"?"左":"右"}板</button></div>
      {tab==="place"&&<>
      <Choice label="横向定位" value={r.across} missing={missing("横向定位")}
        items={{sample:"仅原图宽度",wall:"贴合侧板内壁",edge:"固定侧边距",holes:"跟随总成孔距"}}
        change={across=>edit({across})}/>
      {r.across==="edge"&&number("侧边距","edge")}
      </>}
      {tab==="size"&&<>
      <Choice label="板长" value={r.lengthMode} missing={missing("板长")}
        items={{sample:"仅原图深度",trim:"保持两端留边",fixed:"固定长度",parent:"随总成板长"}}
        change={lengthMode=>edit({lengthMode})}/>
      {r.lengthMode==="fixed"&&number("固定长度","length")}
      </>}
      {tab==="place"&&<>
      {r.lengthMode!=="trim"&&<Choice label="纵向定位" value={r.along}
        items={{low:"距低侧",high:"距高侧",center:"前后居中"}} change={along=>edit({along})}/>}
      {(r.lengthMode==="trim"||r.along==="low")&&number("低侧留边","end")}
      {(r.lengthMode==="trim"||r.along==="high")&&number("高侧留边","highEnd")}
      </>}
      {tab==="size"&&<>
      <Choice label="纵向孔距" value={r.pitchMode} missing={missing("孔距")}
        items={{sample:"仅原图孔距",ends:"保持两端孔边距",fixed:"固定孔距",parent:"跟随总成孔距"}}
        change={pitchMode=>edit({pitchMode})}/>
      {r.pitchMode==="fixed"&&number("固定孔距","pitch")}
      {r.pitchMode!=="ends"&&<Choice label="孔组定位" value={r.firstMode}
        items={{low:"距板件低侧端",high:"距板件高侧端",center:"孔组居中"}} change={firstMode=>edit({firstMode})}/>}
      {(r.pitchMode==="ends"||r.firstMode==="low")&&number("首孔端距","first")}
      {(r.pitchMode==="ends"||r.firstMode==="high")&&number("末孔端距","last")}
      </>}
    </div>}
    {tab==="place"&&<details className="rk-extra"><summary>固定面与槽口<span>内偏 {mm(r.offset)}</span><ChevronDown/></summary>
      <div className="rk-group">
        <Choice label="固定面" value={r.bearing} items={{bottom:"折边下端",top:"折边上端"}} change={bearing=>edit({bearing})}/>
        <Choice label="折边方向" value={r.fold} items={{out:"朝外",in:"朝内"}} change={fold=>edit({fold})}/>
        {number("槽心内偏","offset",-5000)}
      </div>
    </details>}
    {tab==="size"&&<details className="rk-extra"><summary>板件规格<span>{q.width} × {q.height} × {q.gauge} mm</span><ChevronDown/></summary>
      <div className="rk-group">
        {number("槽宽 · 横","slotWidth")}{number("槽长 · 纵","slotLength")}
        {number("板宽","width")}{number("折边高度","height")}{number("端部圆角","radius")}
        <Gauge r={r} edit={edit} t={p.supportGauge??1.5}/>
      </div>
    </details>}
  </>;
}

function Lid({info,rules,apply,parent,tab}:{tab:RuleSection;info:KitPreview;rules:KitRules;apply:(v:KitRules)=>void;parent:()=>void}){
  const {part:p}=info,r=rules.lid;
  const edit=(patch:Partial<typeof r>)=>apply({...rules,lid:{...r,...patch}});
  return <>
    {tab==="place"&&<div className="rk-group">
      <div className="rk-subhead"><strong>随总成外形</strong><button onClick={parent}>总成详情<ChevronRight/></button></div>
      <div className="rk-value">顶板宽 × 深<strong>{p.width} × {p.depth} mm</strong></div>
      <div className="rk-value">排水方向<strong>{info.turn===2?"向柜后":"向柜前"}</strong></div>
    </div>}
    {tab==="size"&&<div className="rk-group">
      <div className="rk-subhead"><strong>顶板随动</strong>
        <button disabled={same(r,info.original.lid)} onClick={()=>edit(info.original.lid)}>恢复原图值</button></div>
      <Choice label="低侧高度" value={r.lowMode} items={{parent:"随总成",fixed:"固定高度"}} change={lowMode=>edit({lowMode})}/>
      {r.lowMode==="fixed"&&<Amount label="固定高度" n={r.low} change={low=>edit({low})}/>}
      <Choice label="坡面高差" value={r.riseMode} missing={p.structure.pending?.includes("防雨顶板 · 坡面高差")}
        items={{sample:"仅原图深度",slope:"保持坡度",fixed:"固定高差",parent:"随总成"}} change={riseMode=>edit({riseMode})}/>
      {(r.riseMode==="fixed"||r.riseMode==="slope")&&<Amount label={r.riseMode==="fixed"?"固定高差":"深 270 时"} n={r.rise} change={rise=>edit({rise})}/>}
      <Gauge r={r} edit={edit} t={p.skin??1.5}/>
      <details className="rk-extra"><summary>高侧切口<span>{mm(r.notch)} · R{r.notchRadius}</span><ChevronDown/></summary>
        <div className="rk-group">
          <Amount label="切口长度" n={r.notch} change={notch=>edit({notch})}/>
          <Amount label="切口圆角" n={r.notchRadius} change={notchRadius=>edit({notchRadius})}/>
          <Amount label="上圆心高度" n={r.notchCenter} change={notchCenter=>edit({notchCenter})}/>
        </div>
      </details>
    </div>}
    {tab==="check"&&<div className="rk-group">
      <strong>原图基准</strong>
      <div className="rk-value">顶板外形<strong>410 × 270 mm</strong></div>
      <div className="rk-value">低侧 / 高侧<strong>25 / 50 mm</strong></div>
      <div className="rk-value">安装孔距<strong>359 × 120 mm</strong></div>
    </div>}
  </>;
}

function Published({info,role}:{info:KitPreview;role:Role}){
  const p=info.part,q=p.structure.plates.find(a=>a.role===role);
  const low=info.turn===2&&q?q.length-q.first-q.pitch:q?.first;
  const rows=q?[["板件尺寸",[q.length,q.width,q.height].join(" × ")+" mm"],["侧边距",mm(q.edge)],
    ["低侧留边",mm(q.front)],["首孔端距",mm(q.lowEnd!=null?q.first:low!)],["槽心内偏",mm(q.offset)],
    ["槽口 · 横 × 纵",q.slotWidth+" × "+q.slotLength+" mm"],["固定面",q.bearing==="top"?"折边上端":"折边下端"]]:
    [["外形",[p.width,p.depth,p.height].join(" × ")+" mm"],["板厚",mm(p.structure.skin)],["孔距",p.pitchX+" × "+p.pitchY+" mm"]];
  return <div className="rk-group"><strong>{info.live?"生效规则 V"+info.number:"当前试装"}</strong>
    {rows.map(([k,v])=><div key={k} className="rk-value">{k}<strong>{v}</strong></div>)}</div>;
}

export function RoofKitEditor({s,siblings,initial,back,parent,switchTo,busy,wait,onDirty,saved}:Props){
  const [role,choose]=useState<Role>(initial);
  const [tab,select]=useState<RuleSection>("place");
  const [dims,resize]=useState<Dims>(()=>({...s.current?.dims??example(s),width:400,depth:250}));
  const [sizing,toggle]=useState(false);
  const [live,compare]=useState(false);
  const [draft,apply]=useState<KitRules>();
  const [result,show]=useState<{data:KitPreview;key:string}>();
  const [fault,fail]=useState(""),[attempt,retry]=useState(0);
  const [feedback,report]=useState("");
  const saving=useRef(false),scroll=useRef<HTMLDivElement>(null);
  const request=JSON.stringify({...identity(s),operation:"roofKit",dims,view:live?"live":"drawing",rules:live?undefined:draft});
  const info=result?.data;
  const rules=draft??info?.baseline;
  const changed=kitRoles.filter(k=>rules&&info&&!same(rules[k],info.baseline[k]));
  const dirty=changed.length>0;
  const current=request===result?.key;
  const q=info?.part.structure.plates.find(v=>v.role===role);
  const issues=info?.part.structure.issues??[];
  const pending=info?.part.structure.pending??[];
  const sites=s.entry.active?.sites;
  const currentSite=sites?.[role]?.placement;
  const checked=!dirty&&current&&!!info?.reviews[role];
  const publishing=!!info&&!info.converted;
  const limited=rules&&(rules.lid.riseMode==="sample"||[rules.left,rules.right].some(r=>
    r.across==="sample"||r.lengthMode==="sample"||r.pitchMode==="sample"));
  useLayoutEffect(()=>{onDirty(dirty);},[onDirty,dirty]);
  useLayoutEffect(()=>{if(scroll.current)scroll.current.scrollTop=0;report("");},[role,live]);
  useEffect(()=>{
    const controller=new AbortController();
    fail("");
    const timer=setTimeout(()=>{
      materialRequest<KitPreview>("mount-trial",JSON.parse(request),controller.signal).then(data=>{
        if(!controller.signal.aborted)show({key:request,data});
      }).catch(e=>{if(!controller.signal.aborted)fail(errorText(e));});
    },draft?105:0);
    return ()=>{controller.abort();clearTimeout(timer);};
  },[request,attempt]);
  const edit=(v?:KitRules)=>{report("");apply(v);};
  const sizeTo=(v:Dims)=>{resize(v);report("");};
  const reasons:Reason[]=[];
  const roleName={lid:"防雨顶板",left:"左固定板",right:"右固定板"};
  const goTo=(part:Role,field:string)=>step(field,()=>{
    choose(part);select(field==="横向定位"?"place":"size");
    requestAnimationFrame(()=>{
      const row=Array.from(scroll.current?.querySelectorAll<HTMLElement>("[data-kit-field]")??[])
        .find(r=>r.dataset.kitField===(field==="孔距"?"纵向孔距":field));
      row?.focus({preventScroll:true});row?.scrollIntoView({block:"center",behavior:"instant"});
    });
  });
  const sample=step("回到 400 × 250",()=>sizeTo({...dims,width:400,depth:250}));
  if(fault)reasons.push(details(fault,"请重新读取当前总成的试装结果。",step("重试",()=>retry(n=>n+1))));
  if(current){
    for(const part of kitRoles){
      const fields=pending.filter(msg=>msg.startsWith(roleName[part]+" · ")).map(msg=>msg.split(" · ")[1]);
      if(fields.length)reasons.push(details(roleName[part]+"尚未设置随动方式","当前规格无法生成安装孔，请逐项核对。",...fields.map(k=>goTo(part,k))));
    }
    for(const message of pending)if(!kitRoles.some(k=>message.startsWith(roleName[k]+" · ")))
      reasons.push(details(message,"请核对当前规格和随动方式。",step("查看尺寸规则",()=>select("size"))));
    if(pending.length)reasons[reasons.length-1].links?.push(sample);
    for(const message of issues)reasons.push(details(message,"请核对总成的尺寸和配合关系。",step("查看尺寸规则",()=>select("size")),step("查看安装位置",()=>select("place"))));
  }
  const confirmReasons=[...reasons];
  if(sites)confirmReasons.push(details("总成安装面已调整","原安装基准已不适用，请核对实际安装位置。",step("查看安装位置",()=>select("place"))));
  if(dirty||publishing)confirmReasons.unshift(details(dirty?"内部规则尚未保存":"尚未保存总成试装规则",
    "请先核对适用范围并保存，再逐件确认。"));
  const verifiedSize=info?.reviews[role];
  const reviewLog=s.entry.history.find(log=>log.kitCheck?.role===role&&log.kitCheck.number===info?.number&&log.matches);
  const help=useRuleFeedback({subject:[s.item.name,kitNames[role],labels[s.scope]].join(" · "),
    reasons:confirmReasons,saveReasons:reasons,pending:!current&&!fault,
    record:verifiedSize&&<div><strong>{kitNames[role]} · 已确认</strong>
      <div>确认规格　{size(verifiedSize)}</div>{reviewLog&&<div>核对时间　{reviewLog.created.replace("T"," ").slice(0,16)}</div>}</div>});
  async function submit(){
    if(!info||live||!current||checked||busy||saving.current||issues.length||pending.length||fault||sites&&!dirty&&!publishing)return;
    wait(true);saving.current=true;report("");
    try{
      const log=await materialRequest<RecordEntry>("mount-reviews",{...JSON.parse(request),token:info.token,
        accept:dirty||publishing?undefined:role});
      saved(log);apply(undefined);onDirty(false);
      report(log.edition?"内部规则 V"+log.edition.number+" 已生效":kitNames[role]+"已人工确认");
    }catch(e){fail(errorText(e));help.show(dirty||publishing?"save":"confirm",errorText(e));}
    finally{wait(false);saving.current=false;}
  }
  return <section className="mr-detail rk-detail br-editor ur-editor" aria-label="防雨顶总成结构">
    <div className="mr-detailbar">
      <Button size="sm" variant="ghost" onClick={back} disabled={busy}><ArrowLeft/>返回清单</Button>
      <div className="rk-crumbs"><button onClick={parent} type="button" disabled={busy}>焊接式防雨顶</button>
        <ChevronRight/><strong>总成结构</strong></div>
      <span className="mr-spacer"/>
      <Segments label="三维版本" value={live?"live":"drawing"} options={[
        {value:"drawing",label:info?.converted||dirty?"规则试装":"原图试装",disabled:busy},
        {value:"live",label:"生效 V"+(s.entry.active?.number??1),disabled:busy}]}
        onValueChange={v=>compare(v==="live")}/>
      {siblings.length>1?<Segments label="开门方向" value={s.key}
        options={siblings.map(o=>({value:o.key,label:o.scope.endsWith(":left")?"左开门":"右开门",disabled:busy}))}
        onValueChange={v=>{if(v!==s.key)switchTo(siblings.find(o=>o.key===v)!,role);}}/>:<span>{labels[s.scope]}</span>}
      <Button size="sm" variant="secondary" aria-expanded={sizing} disabled={busy} onClick={()=>toggle(!sizing)}>
        {size(dims)}<ChevronDown/></Button>
    </div>
    {sizing&&<Sizes s={s} dims={dims} change={sizeTo}/>}
    {info&&rules?<div className="mr-split" inert={busy}>
      {sites&&tab!=="size"&&!dirty?<SurfaceAssembly s={s} dims={dims}/>:<div className="rk-canvas">
        {!pending.length&&!info.part.invalid&&!fault?<RoofStage part={info.part} turn={info.turn} role={role} select={choose}/>:
          <div className="rk-await">
            <strong>{fault?"暂时无法试装":pending.length?"选择随动方式":"安装尺寸超出范围"}</strong>
            {pending.length>0&&kitRoles.map(k=>{
              const short=roleName[k];
              const fields=pending.filter(s=>s.startsWith(short)).map(s=>s.split(" · ")[1]);
              return fields.length?<button type="button" key={k} aria-pressed={role===k} onClick={()=>choose(k)}>
                <b>{short}</b><span>{fields.join("、")}</span><ChevronRight/></button>:null;
            })}
            <Button variant="secondary" size="sm" onClick={()=>sizeTo({...dims,width:400,depth:250})}>回到 400 × 250</Button>
          </div>}
      </div>}
      <RulePanel tab={tab} select={select} scroll={scroll} tools={
        <div className="rk-tabs">
          <Segments fullWidth label="总成零件" value={role} onValueChange={v=>choose(v as Role)}
            options={kitRoles.map(k=>({value:k,label:k==="lid"?kitNames[k]:k==="left"?"左固定板":"右固定板",
              accessory:!live&&changed.includes(k)?<i className="rk-dot"/>:!dirty&&current&&info.reviews[k]?<Check/>:undefined}))}/>
        </div>
      } meta={<span data-confirmed={checked||undefined}>{kitNames[role]} · {dirty?"试装":checked?"已确认":live?"已生效":"原图试装"}</span>}>
          {tab==="place"&&<SurfaceSelector s={s} dims={dims} role={role} name={kitNames[role]} location="防雨顶总成"/>}
          {currentSite&&tab!=="size"?<SurfaceSummary p={currentSite} check={tab==="check"}/>:
          <div key={role+info.live} className="rk-fields" inert={info.live!==live}>
            {(info.live||tab==="check")&&<Published info={info} role={role}/>}
            {tab==="check"&&<div className="rk-group">
              <div className="rk-value">孔距<strong>{info.part.pitchX} × {info.part.pitchY} mm</strong></div>
              {pending.map(m=><span key={m}>{m}</span>)}{issues.map(m=><span key={m}>{m}</span>)}
            </div>}
            {!info.live&&(role==="lid"?
              <Lid tab={tab} info={info} rules={rules} apply={edit} parent={parent}/>:<Plate tab={tab} info={info} rules={rules} role={role} apply={edit}/>)}
          </div>}
      </RulePanel>
    </div>:<div className="mr-message" role="status">{!fault&&<><span className="mr-spin"/>正在读取总成</>}</div>}
    <footer className="mr-foot">
      <div className="rk-status" role="status" data-problem={!!fault||!!issues.length||undefined}>
        {fault?<><AlertCircle/>{fault}<Button variant="ghost" size="sm" onClick={()=>retry(n=>n+1)}><RefreshCcw/>重试</Button></>:
          !current?<><span className="mr-spin"/>更新中</>:pending.length?"当前规格尚未生成安装孔":
          issues.length?<><AlertCircle/>{issues[0]}</>:feedback||<>
            {info?.part.structure.drawingMatch!=null&&<span>{info.part.structure.drawingMatch?"原图定位一致":"自定义尺寸"}</span>}
            {q?<><span>侧边距 <b>{mm(q.edge)}</b></span>
            <span>低侧留边 <b>{mm(q.front)}</b></span><span>低侧首孔 <b>{mm(q.front+q.localFirst)}</b></span></>:
            <span>总成孔距 <b>{info?.part.pitchX} × {info?.part.pitchY} mm</b></span>}</>}
      </div>
      <span className="mr-spacer"/>
      {live?<Button size="sm" variant="secondary" disabled={busy} onClick={()=>compare(false)}>返回试装</Button>:<>
        {dirty&&<Button size="sm" variant="ghost" disabled={busy} onClick={()=>edit()}>撤销修改</Button>}
        {limited&&(dirty||publishing)&&!pending.length&&rules&&<small className="rk-limit">{
          [["宽",rules.left.across==="sample"||rules.right.across==="sample"],
           ["深",rules.lid.riseMode==="sample"||[rules.left,rules.right].some(r=>r.lengthMode==="sample"||r.pitchMode==="sample")]]
           .filter(v=>v[1]).map(([v])=>v==="宽"?"顶宽限 410":"顶深限 270").join(" · ")} mm</small>}
        {!dirty&&tab!=="check"?<Button variant="secondary" size="sm" disabled={busy} onClick={()=>select("check")}>查看核对<ChevronRight/></Button>:
        <>{(dirty||publishing)&&tab==="check"&&current&&!reasons.length&&
          <RuleButton help={help} busy={busy} blocked label="暂无法确认"/>}
          <RuleButton help={help} busy={busy} save={dirty||publishing} done={checked&&!sites&&!fault}
            blocked={!info||!current||checked||!!reasons.length||!!sites&&!dirty&&!publishing} action={submit}
            label={dirty||publishing?(limited?"保存当前范围":"保存生效"):"确认无误"}/></>}</>}
    </footer>
    {help.dialog}
  </section>;
}

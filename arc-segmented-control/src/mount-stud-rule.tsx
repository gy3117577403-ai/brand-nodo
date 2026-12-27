import {upperEnd} from "./door-lock-policy";
import {useEffect,useState} from "react";
import {Crosshair} from "lucide-react";
import type {Sheet} from "./bom-data";
import {materialRequest} from "./price-library-api";
import {Value,Switch} from "./fitting-controls";
import {presets,type Spec} from "./fitting-layout";
import {FoamReadout} from "./cabinet-foam";
import {usesRods,pointCount} from "./door-lock-policy";
import {doorBraces,lockRails,type LockBraceRule,type DoorBraceRule} from "./door-brace";
import profile from "./ae-linkage.json" with {type:"json"};
import {sizing,type OuterDoorRule} from "./structure-layout";
import {StructureStage} from "./structure-stage";
import type {EarthRule,EarthSide,Structure} from "./structure-layout";
import {EarthReadout} from "./earth-stud";
import {standardWelds,studCount,studStandard,type StudRule} from "./mount-layout";
import "./mount-stud-rule.css";

const mm=(v:number)=>Number(v.toFixed(3));
const span=(v:number[])=>mm(Math.max(...v)-Math.min(...v));
export function StudReadout({spec,plan}:{spec:Spec;plan:Structure}){
  const {studs,studRule:rule=studStandard}=plan;
  const n=studCount(spec.width,rule),ref=rule.designSpec;
  const other=rule.counts[plan.width>=ref.threshold?1:0];
  const x=span(studs.map(p=>p[0])),z=span(studs.map(p=>p[1]));
  const matches=standardWelds(plan.config,rule)&&studs.length===n&&
    x===mm(spec.width-2*rule.edge)&&z===mm(spec.height-2*rule.end);
  return <section className="stud-readout" aria-label="安装板螺柱规则">
    <header><strong>{rule.code}</strong><b aria-live="polite">{studs.length} 根 / 台</b></header>
    {!matches&&<div className="stud-custom-tag">按工程设置 · 标准 {n} 根</div>}
    <dl>
      <div><dt>柜宽 W</dt><dd>{spec.width} mm</dd></div>
      <div><dt>柜高 H</dt><dd>{spec.height} mm</dd></div>
    </dl>
    <div className="stud-steps">
      {rule.counts.map((v,i)=><div key={v} aria-current={n===v?"true":undefined}>
        <span>W {i?"≥":"<"} {rule.threshold}</span><b>{v} 根</b>
      </div>)}
    </div>
    <dl>
      <div><dt>横向跨距{matches&&<small>W − {2*rule.edge}</small>}</dt><dd>{x} mm</dd></div>
      <div><dt>纵向间距{matches&&<small>H − {2*rule.end}</small>}</dt><dd>{z} mm</dd></div>
      {matches&&n===6&&<div><dt>中列距柜左<small>W ÷ 2</small></dt><dd>{mm(spec.width/2)} mm</dd></div>}
    </dl>
    <details>
      <summary>规则依据{other!==n?" · 数量有差异":""}</summary>
      <p>{rule.source} · V{rule.revision} 按柜宽取 {n} 根。左右各距 {rule.edge} mm，上下各距 {rule.end} mm。</p>
      <p>{ref.name}按安装板宽度判断。板宽 {plan.width} mm，按 {ref.threshold} mm 分界为 {other} 根。</p>
      <p>围板内侧标焊点，安装板配缺口。接地 M6 另计。</p>
    </details>
  </section>;
}

const cabinets:Record<string,[Spec,string]>={
  "AE-101:left":[{...presets["AE-101"],hinge:"left"},"单门左开"],
  "AE-101:right":[presets["AE-101"],"单门右开"],
  "AE-202":[presets["AE-202"],"双开门"]
};

type LibraryRule=StudRule|EarthRule|typeof profile.mountPlateRule;
export function PlateReadout({plan,rule}:{plan:Structure;rule:typeof profile.mountPlateRule}){
  return <section className="stud-readout" aria-label="安装板装配规则">
    <header><strong>{rule.code} · R{rule.revision}</strong><b>每柜 1 件</b></header>
    <dl>
      <div><dt>标准用料</dt><dd>{rule.material} · {rule.thickness} mm</dd></div>
      <div><dt>宽 × 高<small>W − {rule.widthTrim} · H − {rule.heightTrim}</small></dt><dd>{plan.width} × {plan.height} mm</dd></div>
      <div><dt>标准折边<small>柜高 ＞ {rule.foldAbove} mm</small></dt><dd>双侧 {rule.lip} mm · 待核</dd></div>
      <div><dt>当前形式</dt><dd>{plan.folded?"双折边":"平板"}</dd></div>
      <div><dt>U 形缺口</dt><dd>{plan.studs.length} 处 · 宽 {rule.slotWidth} mm</dd></div>
      <div><dt>缺口圆心距端</dt><dd>{rule.end+rule.arcInset} mm</dd></div>
    </dl>
    <p>默认居中，可按九宫格基点偏移或设置四边留量。M8 可随板、固定在柜体或逐点调整。孔位可独立设置。</p>
  </section>;
}
function StudPreview({rule,scopes}:{rule:LibraryRule;scopes:string[]}){
  const ground="frontPlane" in rule,plate="widthTrim" in rule;
  const [side,selectSide]=useState<EarthSide>("left");
  const available=rule.scopes.filter(k=>!scopes.length||scopes.includes(k));
  const [selected,select]=useState(available[0]);
  const key=available.includes(selected)?selected:available[0];
  const [size,resize]=useState<Partial<Pick<Spec,"width"|"height"|"depth">>>({});
  const spec={...cabinets[key][0],...size};
  const {width,height,depth,model,hinge}=spec;
  const [detail,view]=useState<"stud"|"plate">(plate?"plate":"stud");
  const [attempt,retry]=useState(0);
  const [result,show]=useState<{id:string;spec:Spec;plan?:Structure;error?:string}>();
  const id=[key,width,height,depth,rule.revision,attempt].join("/");
  useEffect(()=>{
    const ctrl=new AbortController();
    materialRequest<Sheet>("bom",{document:crypto.randomUUID(),revision:0,units:1,steps:[],
      spec:{model,width,height,depth,hinge,door:model==="AE-101"?"single":"double",material:"steel",baseHeight:0,thickness:1.5},
    },ctrl.signal).then(sheet=>{
      const plan=sheet.structurePlan;
      const active=plate?plan?.mountPlateRule:ground?plan?.earthRule:plan?.studRule;
      if(!plan||!active||active.revision!==rule.revision||active.family!==rule.family)
        throw new Error("装配规则版本已变化，请重新打开规则库。");
      if(!ctrl.signal.aborted)show({id,plan,spec});
    }).catch(e=>{if(!ctrl.signal.aborted)show({id,spec,error:e instanceof Error?e.message:"未能读取结构规则"});});
    return ()=>ctrl.abort();
  },[id,model,width,height,depth,hinge,rule.family,rule.revision,ground,plate]);
  const pending=result?.id!==id;
  return <div className="stud-library">
    <div className="stud-bar">
      <Switch label="适用柜型" items={available.map(k=>[k,cabinets[k][1]])} active={key}
        pick={k=>{if(k!==key){select(k);resize({});}}}/>
      <div className="fit-dims">
        <label>宽<Value label="柜体宽度" value={width} min={model==="AE-101"?250:800} max={model==="AE-101"?800:1200}
          change={v=>resize({...size,width:v})}/></label>
        <label>高<Value label="柜体高度" value={height} min={250} max={1200} change={v=>resize({...size,height:v})}/></label>
        {ground&&<label>深<Value label="柜体深度" value={depth} min={150} max={350} change={v=>resize({...size,depth:v})}/></label>}
        <span>mm</span>
      </div>
    </div>
    {result?.plan?<div className="stud-library-main" aria-busy={pending} inert={pending}>
      <div className="stud-viewport">
        <StructureStage spec={result.spec} p={result.plan} detail={ground?"earth":detail} earthSide={side} pull={0}/>
        {!ground&&<Switch label="结构视图" items={[["stud","看焊点"],["plate","安装板"]]} active={detail} pick={view}/>}
      </div>
      <aside><h3>{rule.name}</h3>{plate?<PlateReadout plan={result.plan} rule={rule}/>:ground?<EarthReadout spec={result.spec} plan={result.plan} side={side} selectSide={selectSide}/>:
        <StudReadout spec={result.spec} plan={result.plan}/>}
        {ground&&result.plan.issues.length>0&&<p className="fit-warning" role="alert">{result.plan.issues[0]}</p>}
      </aside>
    </div>:!pending&&result?.error?<div role="alert" className="mr-message">{result.error}
      <button type="button" onClick={()=>retry(a=>a+1)}>重试</button></div>:
      <div className="mr-message" role="status">正在读取焊点…</div>}
  </div>;
}

export function StudLibrary({rule,scopes,alone}:{rule:LibraryRule;scopes:string[];alone:boolean}){
  const [open,expand]=useState(false);
  if(alone)return <StudPreview rule={rule} scopes={scopes}/>;
  return <details name="mount-structure-rule" className="stud-result" onToggle={e=>expand(e.currentTarget.open)}>
    <summary><Crosshair size={16}/>{rule.name} · {rule.code}</summary>
    {open&&<StudPreview rule={rule} scopes={scopes}/>}
  </details>;
}

function BraceReadout({rule,spec,lockRule}:{rule:DoorBraceRule;spec:Spec;lockRule?:LockBraceRule}){
  const [override,pick]=useState<"MS821"|"MS813">();
  const dual=spec.model==="AE-202",kind=override??(usesRods(spec)?"MS821":"MS813");
  const lock=lockRule?.[dual?"double":"single"][kind];
  const b=doorBraces(spec.height,dual,rule,lockRule&&lockRails(dual,kind,lockRule,rule));
  const pair=(side:number,seam:number)=>(lock||dual?[side,seam]:[side]).join(" / ")+" mm";
  return <section className="stud-readout">
    <header><strong>{rule.name} · {rule.code}.{b.length}</strong><b>每台 {b.perUnit} 根</b></header>
    {lock&&<Switch label="联动锁型" items={[["MS813","MS813 小方锁"],["MS821","MS821 大锁"]]} active={kind} pick={pick}/>}
    <dl>
      {lock&&<>
        <div><dt>锁芯距锁边</dt><dd>{lock.edge} mm</dd></div>
        <div><dt>锁位</dt><dd>{kind==="MS821"?"居中 · 上下锁杆":pointCount(spec)===2?"距门顶 "+upperEnd(lock)+" / 距门底 "+lock.end+" mm":"单把居中"}</dd></div>
        {kind==="MS821"&&lockRule?.guide&&<>
          <div><dt>导向块端距 / 锁边中心距</dt><dd>{lockRule.guide.end} / {lockRule.guide.edge} mm</dd></div>
          {lockRule.guide.stroke!=null&&<div><dt>锁杆端距 / 解锁行程</dt><dd>{lockRule.guide.rodEnd} / {lockRule.guide.stroke} mm</dd></div>}
          {lockRule.guide.fitPending&&<div><dt>滑块配合</dt><dd>待核</dd></div>}
        </>}
        {kind==="MS813"&&<div><dt>锁闭方向</dt><dd>{dual?"上锁扣顶框 · 下锁扣底框":"横向扣侧框"}</dd></div>}
        <div><dt>铰链侧 / {dual?"中缝侧":"锁侧"}边距</dt><dd>{lock.hinge} / {lock.latch} mm</dd></div>
      </>}
      <div><dt>外门板焊接</dt><dd>每扇 {rule.perLeaf} 根 · 左右各一</dd></div>
      <div><dt>长度 H − {rule.end*2}</dt><dd>{b.length} mm</dd></div>
      <div><dt>距柜顶 / 底</dt><dd>各 {b.end} mm · 距门端 {b.end-profile.outerDoorRule.endGap} mm</dd></div>
      <div><dt>{dual?"铰链侧 / 中缝侧":lock?"铰链侧 / 锁侧":"门边"}至中线</dt><dd>{pair(b.inset,b.seam)}</dd></div>
      <div><dt>{dual?"铰链侧 / 中缝侧":lock?"铰链侧 / 锁侧":"门边"}至孔心</dt><dd>{pair(b.hole,b.seamHole)}</dd></div>
      <div><dt>每根排孔</dt><dd>{b.count} × Ø{rule.bore} · 孔距 {rule.pitch} mm</dd></div>
      <div><dt>首末孔距端</dt><dd>各 {mm(b.first)} mm</dd></div>
      <div><dt>两端接地孔</dt><dd>Ø{b.endBore} · 距端 {rule.endInset} mm{rule.pending&&" · 试装待核"}</dd></div>
      {profile.doorBraceVariants.map(v=><div key={v.code}><dt>{v.code}</dt>
        <dd>{v.profile} 型 · {v.material} {v.thickness} mm · {v.count} × Ø{v.bore}</dd></div>)}
      <div><dt>固定款试装</dt><dd>长 940 mm，适用柜高 980–1940 mm，沿用门板焊接位置，上下居中。加工待核。</dd></div>
    </dl>
    <details><summary>规则依据 · V{rule.revision}</summary>
      {lockRule&&<p>{lockRule.name} · V{lockRule.revision}　{lockRule.source}</p>}
      <p>{rule.source}</p>
      <p>截面 {rule.width} × {rule.depth} mm，厚 {rule.thickness} mm。H 取柜高，排孔居中，首末孔距端至少 {rule.minMargin} mm。</p>
      <p>弯角件外缘距门边 {pair(b.inset-rule.width/2,b.seam-rule.width/2)}{dual?"，依次为铰链侧和中缝侧":""}。</p>
    </details>
  </section>;
}

type StripRule=import("./door-strip").StripRule;
function StripReadout({rule,brace,spec,lockRule,width}:{rule:StripRule;brace:DoorBraceRule;spec:Spec;lockRule?:LockBraceRule;width:number}){
  const [override,pick]=useState<"MS821"|"MS813">();
  const dual=spec.model==="AE-202",kind=override??(usesRods(spec)?"MS821":"MS813");
  const b=doorBraces(spec.height,dual,brace,lockRule&&lockRails(dual,kind,lockRule,brace));
  const span=width-b.hole-b.seamHole,length=span+2*rule.end;
  return <section className="stud-readout">
    <header><strong>{rule.name} · 横装</strong><b>默认每扇 1 根</b></header>
    <Switch label="联动锁型" items={[["MS813","MS813 小方锁"],["MS821","MS821 大锁"]]} active={kind} pick={pick}/>
    <dl>
      <div><dt>弯角件两列孔距</dt><dd>{span} mm</dd></div>
      <div><dt>单根长度 · 孔距 + {2*rule.end}</dt><dd>{length} mm</dd></div>
      <div><dt>安装高度</dt><dd>居中就近取孔，等距取下排</dd></div>
      <div><dt>上下调位</dt><dd>每档 {rule.pitch} mm · 同扇可多根</dd></div>
      <div><dt>两端固定槽</dt><dd>{rule.slot} × {rule.slotWidth} mm · 距端 {rule.end} mm</dd></div>
      <div><dt>中间排孔</dt><dd>{Math.max(0,1+Math.floor((length-2*rule.minMargin)/rule.pitch))} × Ø{rule.bore} · 居中</dd></div>
      <div><dt>{rule.material} · 截面 / 板厚</dt><dd>{rule.width} × {rule.depth} / {rule.thickness} mm</dd></div>
    </dl><details><summary>规则依据</summary><p>{rule.source} · R{rule.revision}</p></details>
  </section>;
}
export function OuterDoorLibrary({rule,scopes,alone,lockRule,braceRule}:{braceRule?:DoorBraceRule;lockRule?:LockBraceRule;rule:StripRule|OuterDoorRule|DoorBraceRule|import("./ae-linkage").FoamRule;scopes:string[];alone:boolean}){
  const available=rule.scopes.filter(k=>!scopes.length||scopes.includes(k));
  const [selected,select]=useState(available[0]);
  const key=available.includes(selected)?selected:available[0];
  const [size,resize]=useState<Partial<Pick<Spec,"width"|"height">>>({});
  const spec={...cabinets[key][0],...size},dual=spec.model==="AE-202";
  const door="slotWidth" in rule||"perLeaf" in rule||"blend" in rule?profile.outerDoorRule:rule;
  const [w,h]=sizing(spec,door).leaf;
  const content=<div className="stud-library">
    <div className="stud-bar">
      <Switch label="适用柜型" items={available.map(k=>[k,cabinets[k][1]])} active={key}
        pick={k=>{select(k);resize({});}}/>
      <div className="fit-dims">
        <label>宽<Value label="柜体宽度" value={spec.width} min={dual?door.doubleMin:door.singleMin}
          max={dual?door.doubleMax:door.singleMax} change={v=>resize({...size,width:v})}/></label>
        <label>高<Value label="柜体高度" value={spec.height} min={300} max={1200} change={v=>resize({...size,height:v})}/></label>
        <span>mm</span>
      </div>
    </div>
    {"slotWidth" in rule?<StripReadout rule={rule} spec={spec} brace={braceRule??profile.doorBraceRule} lockRule={lockRule} width={w}/>:"blend" in rule?<FoamReadout rule={rule} dual={dual} width={w} height={h}/>: "perLeaf" in rule?<BraceReadout rule={rule} spec={spec} lockRule={lockRule}/>:<section className="stud-readout">
      <header><strong>{rule.name} · {dual?"每扇":"单扇"}</strong><b>{w} × {h} mm</b></header>
      <dl>
        <div><dt>宽 × 高</dt><dd>({dual?"W/2":"W"} − {dual?rule.sideGap+rule.middleGap/2:2*rule.sideGap}) × (H − {2*rule.endGap})</dd></div>
        <div><dt>标准板厚</dt><dd>{rule.standardGauge.toFixed(1)} mm · 特殊订单可指定</dd></div>
        <div><dt>门缝</dt><dd>左右各 {rule.sideGap}，上下各 {rule.endGap}{dual&&`，中缝 ${rule.middleGap}`} mm</dd></div>
        <div><dt>折边</dt><dd>{rule.returnDepth} mm{dual&&` · 左门搭边 ${rule.lap} mm，深 ${rule.lapDepth} mm`}</dd></div>
        <div><dt>开门</dt><dd>{dual?`右门先开 ${rule.lead}°，关门时左门先合 · `:cabinets[key][1]+" · "}{rule.limit}°</dd></div>
      </dl>
      <details><summary>规则依据</summary><p>{rule.source} · V{rule.revision}</p></details>
    </section>}
  </div>;
  return alone?content:<details name="mount-structure-rule" className="stud-result">
    <summary><Crosshair size={16}/>{rule.name} · {rule.code}</summary>{content}
  </details>;
}

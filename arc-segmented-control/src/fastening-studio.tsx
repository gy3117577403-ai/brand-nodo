import {avoidBox} from "./ae-smart";
import {useEffect,useMemo,useRef,useState} from "react";
import {AlertTriangle,Check,Copy,DoorOpen,FileText,Move,Plus,RotateCcw,Trash2,Undo2} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {materialRequest,type PriceRecord} from "./price-library-api";
import {CabinetBar,Switch,Value} from "./fitting-controls";
import {FittingStage} from "./fitting-stage";
import {useAssemblyMeshes} from "./fitting-data";
import {archivedModel,panelSize,positionRule,type Mount,type Rule,type Spec} from "./fitting-layout";
import {planAssembly} from "./assembly-layout";
import {defaultFixing,type Fixing} from "./fixing-layout";
import {innerTravel} from "./inner-door-geometry";
import {innerAvailable,innerDirection,postDistance,positionPost,pairedLift,liftSeat} from "./inner-door-layout";
import type {Draft,Sheet,Step} from "./bom-data";
import type {CabinetHole} from "./engineering-api";
import type {OpenBom} from "./panel-studio";
import {a3,a4,addBox,blank,boxRecord,fixture,initialInner,isBox,label,locateOnly,moveBox,option,pointSteps,preview,
  removeBox,replaceBox,startState,type Code,type DraftPoints,type Ground,type Mode,type Option,type View} from "./fastening-layout";
import {FasteningStage} from "./fastening-stage";
import "./fastening.css";

export type ApplyPoints=(steps:Step[],fixing:Fixing,focus?:string)=>Promise<void>;
type Props={initial:Spec;records:PriceRecord[];sheet?:Sheet;close:()=>void;current?:Mount;
  manual?:CabinetHole[];toBom?:OpenBom;apply?:ApplyPoints;technical?:(f:Fixing)=>void};
const none:CabinetHole[]=[];
const views:[View,string][]=[["whole","整柜"],["detail","看局部"],["explode","拆开看"],["points","看固定点"]];
const modes:[Mode,string][]=[["locate","仅定位"],["weld","种焊"],["screw","螺钉固定"]];
const measure=(n:number)=>Math.round(n*100)/100;
const message=(e:unknown)=>e instanceof Error?e.message:"请核对当前物料和安装位置";

export function FasteningStudio(props:Props){
  const [spec,resize]=useState(props.initial),[source,setSource]=useState(props.sheet);
  const [error,fail]=useState(""),[attempt,retry]=useState(0);
  const {width,height,depth,model,hinge}=spec;
  useEffect(()=>{
    if(props.sheet)return;
    const ctrl=new AbortController(),dual=model==="AE-202";
    fail("");
    materialRequest<Sheet>("bom",{document:crypto.randomUUID(),revision:0,units:1,steps:[],
      spec:{model,width,height,depth,hinge:dual?"both":hinge,door:dual?"double":"single",material:"steel",baseHeight:0,thickness:1.5}
    },ctrl.signal).then(data=>{
      if(!data.structurePlan||!data.linkage)throw new Error("未找到对应的 AE 安装规则");
      if(!ctrl.signal.aborted)setSource(data);
    }).catch(e=>{if(!ctrl.signal.aborted)fail(message(e));});
    return ()=>ctrl.abort();
  },[width,height,depth,model,hinge,attempt,props.sheet]);
  if(!source?.structurePlan||!source.linkage)return <Dialog open onOpenChange={v=>{if(!v)props.close();}}>
    <DialogContent className="arc-workbench-theme" title="内门与资料盒" closeLabel="返回">
      <p role="status">{error||"正在读取安装位置…"}</p>
      {error&&<button type="button" onClick={()=>retry(v=>v+1)}>重试</button>}
    </DialogContent></Dialog>;
  return <Editor {...props} source={source} input={spec} resize={resize} requestError={error}/>;
}

function Editor({input,source,resize,sheet,records:catalog,close,current,technical,apply,toBom,manual=none,requestError}:
  Props&{input:Spec;source:Sheet;resize:(s:Spec)=>void;requestError:string}){
  const core=source.structurePlan!,link=source.linkage!;
  const opener=useRef(document.activeElement);
  const s=useMemo(()=>({...input,gauge:core.gauge.door,frameGauge:core.wrap,structure:core}),[input,core]);
  const dual=s.model==="AE-202",editable=!!(technical||apply||!sheet),canAdd=!!apply||!sheet;
  const ready=source.spec.model===s.model&&source.spec.width===s.width&&source.spec.height===s.height&&
    source.spec.depth===s.depth&&(dual||source.spec.hinge===s.hinge)&&!requestError;
  const records=useMemo(()=>catalog.map(record=>{
    if(record.code!==a4||!record.modelHistory?.length)return record;
    const row=sheet?.rows.find(r=>!r.depth&&r.id===record.id);
    return row?archivedModel(record,row.modelVersion,row.fitting)??record:record;
  }),[catalog,sheet]);
  const available=records.filter(r=>boxRecord(r,s));
  const [initial]=useState(()=>{
    const d=startState(sheet,current);
    if(sheet){
      for(const row of sheet.rows){
        if(row.depth||!isBox(row.code)||d.cfg.boxes.some(b=>b.id===row.id))continue;
        const r=records.find(r=>r.id===row.id&&r.version===row.modelVersion);
        if(r&&row.fitting)for(let i=0;i<Math.min(12,row.perUnit);i++)d.cfg.boxes.push(option(s,{...r,fitting:row.fitting},i));
      }
      if(!d.inner&&d.cfg.boxes.length)d.selected=0;
      return d;
    }
    const first=available.find(r=>r.code===a4)??available[0];
    return first?addBox(d,s,first):d;
  });
  const [d,set]=useState(initial),[view,mode]=useState<View>("detail"),[pull,spread]=useState(1);
  const [draft,transfer]=useState<Draft>(),[busy,wait]=useState(false),[error,fail]=useState("");
  const [open,door]=useState(true);
  const [angle,turn]=useState(0),opening=useRef(0);
  function stopDoor(){cancelAnimationFrame(opening.current);}
  function scrub(value:number){stopDoor();turn(value);}
  function swing(){
    stopDoor();
    const end=actual?0:travel?.limit??0;
    if(matchMedia("(prefers-reduced-motion: reduce)").matches){turn(end);return;}
    const start=performance.now(),duration=240+Math.abs(end-actual)*4;
    function tick(time:number){
      const t=Math.min(1,Math.max(0,(time-start)/duration));
      turn(Math.round(actual+(end-actual)*t*t*(3-2*t)));
      if(t<1)opening.current=requestAnimationFrame(tick);
    }
    opening.current=requestAnimationFrame(tick);
  }
  const history=useRef<DraftPoints[]>([]);
  const {cfg,selected:i}=d;
  const inner=i<0&&!!d.inner;
  const dirty=JSON.stringify([initial.cfg,initial.inner])!==JSON.stringify([cfg,d.inner]);
  const plan=useMemo(()=>preview(s,d,source,records,manual),[s,d,source,records,manual]);
  const travel=useMemo(()=>inner&&plan.inner?innerTravel(s,plan.inner,source.fixingPlan?.interior,plan.ground,source):undefined,[s,inner,plan,source]);
  const actual=view==="detail"&&travel?Math.min(angle,travel.limit):0;
  useEffect(()=>{turn(0);return stopDoor;},[view,i,s.model,d.inner?.hand]);
  const other=useMemo(()=>planAssembly(source,records,[],false,s.gauge).mounts.filter(m=>!m.inner&&!isBox(m.material.code)),[source,records,s.gauge]);
  const mounts=useMemo(()=>[...other,...plan.mounts],[other,plan]);
  const visible=useMemo(()=>({...plan,mounts}),[plan,mounts]);
  const {assets,errors,reload}=useAssemblyMeshes(mounts);
  const currentBox=plan.boxes.find(b=>b.index===i),m=currentBox?.mount,o=currentBox?.option??cfg.boxes[i];
  const fixedPattern=m&&o&&locateOnly(m.material.code,o.version);
  const selected=m??mounts.find(v=>v.inner?.kind==="leaf");
  const {width:w,height:h}=panelSize(s);
  const markCount=cfg.boxes.reduce((n,b)=>n+(b.mode==="weld"?b.count:0),d.inner&&cfg.mark?7:0);
  const missing=plan.mounts.find(v=>!assets[v.material.id]);
  const loadError=missing&&errors[missing.material.id];
  const problem=error||requestError||loadError||currentBox?.issue||plan.issues[0]||travel?.warning;
  const canSave=editable&&ready&&!busy&&!missing&&!plan.issues.length&&(sheet?dirty:!!(cfg.boxes.length||d.inner));
  function change(next:DraftPoints,merge=false){
    if(!editable)return;
    if(!merge){history.current.push(d);if(history.current.length>50)history.current.shift();}
    fail("");set(next);scrub(0);
  }
  function choose(n:number){set(prev=>({...prev,selected:n}));fail("");}
  function pick(id:string){
    const box=plan.boxes.find(b=>b.mount.id===id);
    if(box)choose(box.index);
    else if(plan.mounts.find(v=>v.id===id)?.inner)choose(-1);
  }
  function go(v:View){if(v==="explode")spread(1);mode(v);}
  function add(code:Code,copy?:Option){
    const r=available.find(r=>r.code===code);
    if(!r)return;
    const next=addBox(d,s,r,copy);
    if(next===d){fail("同款资料盒每台最多 12 件");return;}
    change(next);if(view==="whole")go("detail");
  }
  const patch=(values:Partial<Option>)=>change(replaceBox(d,i,values));
  const position=(rule:Partial<Rule>)=>patch({rule:{...o.rule,...rule}});
  const ground=(values:Partial<Ground>,merge=false)=>change({...d,cfg:{...cfg,ground:{...cfg.ground,...values}}},merge);
  const left=(cfg.ground.side==="auto"?d.inner?.hand:cfg.ground.side)==="left";
  const slide=(n:number,x:number,y:number,merge:boolean,snap=true)=>{
    if(n<0&&plan.inner){
      const {width,height}=plan.inner;
      ground({bottom:Math.min(height,Math.max(0,measure(y))),edge:Math.max(0,Math.min(width,measure(left?x:width-x)))},merge);
    }else{
      const b=plan.boxes.find(v=>v.index===n);
      if(b)change(replaceBox(d,n,{rule:moveBox(s,b.mount,x,y,snap)}),merge);
    }
  };
  function leave(){if(!busy&&(!sheet||!dirty||window.confirm("放弃这次固定点调整？")))close();}
  async function save(){
    if(!canSave)return;
    const {approved,...data}=cfg;
    const structure={...core.config,fastening:data};
    const fixing:Fixing={...(source.fixingPlan?.settings??link.settings.fixing??defaultFixing),structure};
    if(d.inner)fixing.innerDoor=d.inner;else delete fixing.innerDoor;
    wait(true);
    try{
      if(technical)technical(fixing);
      else {
        const steps=pointSteps(source,records,d);
        if(!sheet&&toBom){
          const spec=source.spec;
          steps.push({type:"linkage",id:spec.model,settings:{...link.settings,fixing}});
          transfer({document:crypto.randomUUID(),revision:0,title:"",spec,units:1,steps:steps.map(t=>({...t,
            spec,units:1,performed:new Date().toISOString(),reason:"带入内门与资料盒"}))});
          return;
        }
        await apply?.(steps,fixing,selected?.material.id);
      }
      close();
    }catch(e){fail(message(e));}finally{wait(false);}
  }
  if(draft&&toBom)return toBom(draft,()=>transfer(undefined));
  const dim=(name:string,value:number,save:(v:number)=>void,min=0,max=5000)=>
    <label>{name}<span><Value label={name} value={measure(value)} min={min} max={max} change={save}/>mm</span></label>;
  const status=!ready||missing?"正在匹配模型…":!editable?"查看已存版本":!plan.holes.length&&!markCount?"仅定位 · 不加工":
    !dirty&&core.fastening?.check&&!core.fastening.pending?"本版已核对":"出图前须技术岗核对";
  const has=d.inner||cfg.boxes.length>0;
  const front={...s,structure:{...core,fastening:undefined}};
  const caption=inner?"内门 · 背面":m?(dual?(m.hand==="right"?"右门":"左门"):"外门")+" · 内侧":"外门 · 内侧";
  return <Dialog open onOpenChange={v=>{if(!v)leave();}}>
    <DialogContent className="arc-workbench-theme fit-dialog" title="内门与资料盒" closeLabel="关闭固定点"
      onCloseAutoFocus={e=>{if(opener.current instanceof HTMLElement&&opener.current.isConnected){
        e.preventDefault();opener.current.focus({preventScroll:true});
      }}}>
      <div className="fit-layout inner-layout core-layout panels-layout entry-layout mount-layout">
        <section className="fit-main" inert={busy}>
          <CabinetBar spec={s} update={sheet?undefined:value=>{
            if(value.model!==s.model){
              history.current=[];
              const r=records.find(r=>r.code===a4&&boxRecord(r,value));
              const empty={cfg:blank,selected:-1};
              set(r?addBox(empty,value,r):empty);
            }
            else if(d.inner&&s.hinge!==value.hinge)set({...d,inner:initialInner(value,d.inner)});
            fail("");resize(value);
          }}/>
          <div className="fit-work">
            {view==="whole"?<FittingStage spec={front} mounts={mounts} assets={assets} select={pick} selected={selected}
              open={open} setOpen={door} manualHoles={[...manual,...plan.holes]} automatic linkage={link.settings}/>:
              <FasteningStage spec={s} plan={visible} active={i} mark={cfg.mark} assets={assets} manual={manual}
                view={view} pull={pull} angle={actual} pick={choose} slide={editable?slide:undefined}/>}
            <Switch label="固定点视图" items={views} active={view} pick={go}/>
            {view!=="whole"&&<div className="mount-caption" data-kind={plan.issues.length?"issue":inner?cfg.mark?"weld":"locate":o?.mode}>
              {caption}{has&&<><i/>{plan.issues.length?"待调整":inner?(cfg.mark?"7 个种焊点":"6 个固定点 · 1 个接地"):o&&
                o.count+(o.mode==="screw"?" 个通孔":o.mode==="weld"?" 个种焊点":" 个定位点")}</>}
            </div>}
          </div>
          <div className="inner-play entry-play">
            {view==="explode"&&has?<><button type="button" onClick={()=>spread(pull?0:1)}>{pull?"装回":"拆开"}</button>
              <input type="range" aria-label="拆开程度" min={0} max={1} step={.01} value={pull} onChange={e=>spread(+e.target.value)}/>
              <small>{inner?"内门 · 接地 · 立柱":"门板 · 固定点 · 资料盒"}</small></>:
              view==="whole"?<small>点击装配件选中 · 拖动旋转</small>:
                view==="detail"&&travel?<><button type="button" disabled={!travel.limit} onClick={swing}>{actual?"合上内门":"试开内门"}</button>
                  <input type="range" aria-label="内门开度" min={0} max={travel.limit} step={1} value={actual} onChange={e=>scrub(+e.target.value)}/>
                  <small>{actual?actual+"°":"拖动接地点"}</small></>:
                !has?<small>选择资料盒或添加内门</small>:editable?<><Move/><small>{inner?"拖动接地点":"拖动资料盒"} · 滚轮缩放</small>
                {m&&<button type="button" onClick={()=>position({across:"center",x:0})}>水平居中</button>}</>:<small>拖动旋转 · 滚轮缩放</small>}
          </div>
        </section>
        <aside className="fit-side">
          <div className="fit-controls" inert={busy}>
            <div className="inner-head">
              <strong>安装件</strong>
              {editable&&<button type="button" disabled={!history.current.length} onClick={()=>{fail("");set(history.current.pop()!);}}><Undo2/>撤销</button>}
            </div>
            {canAdd&&<div className="mount-add">
              {[a4,a3].map(code=><button type="button" key={code} aria-label={"添加 "+label(code)+" 资料盒"} disabled={!available.some(r=>r.code===code)}
                onClick={()=>add(code as Code)}><Plus/>{label(code)} 资料盒</button>)}
              {!dual&&!d.inner&&<button type="button" aria-label="添加内门" disabled={records.filter(innerAvailable).length!==3}
                onClick={()=>{if(source.structurePlan?.controls?.config.leaves.some(l=>l.stop)){fail("请先移除门限位器，再选配内门");return;}change({...d,inner:initialInner(s,link.settings.fixing?.innerDoor),selected:-1});go("detail");}}><Plus/>内门</button>}
            </div>}
            <div className="mount-tabs">
              {plan.boxes.map(b=><button type="button" key={b.mount.id} aria-pressed={b.index===i}
                onClick={()=>choose(b.index)} data-warn={!!b.issue}><FileText/>{label(b.mount.material.code)}
                {dual?(b.mount.hand==="left"?" 左门":" 右门"):" 资料盒"}{b.option.index>0?" · "+(b.option.index+1):""}</button>)}
              {d.inner&&<button type="button" aria-pressed={inner} onClick={()=>choose(-1)}><DoorOpen/>内门与接地</button>}
            </div>
            {!has&&<p className="mount-empty">{canAdd?"添加后可直接拖动定位":"请先在物料清单中选择资料盒或内门组件"}</p>}
            {m&&o&&<fieldset disabled={!editable} className="entry-fields" key={m.id}>
              <div className="mount-tools">
                <small>{m.size.join(" × ")} mm</small>
                {canAdd&&<><button type="button" onClick={()=>add(m.material.code as Code,o)} title="复制资料盒" aria-label="复制资料盒"><Copy/></button>
                  <button type="button" onClick={()=>change(removeBox(d,i))} title="移除资料盒" aria-label="移除资料盒"><Trash2/></button></>}
              </div>
              {dual&&<Switch items={[["left","左门"],["right","右门"]]} active={o.rule.face} label="安装门板"
                pick={face=>position({face})}/>}
              <div className="entry-pair">
                {dim("距铰链边",(m.hand==="left"?m.x:w-m.x)-m.w/2,x=>position({across:"hinge",x}))}
                {dim("距底边",m.y-m.h/2,y=>position({vertical:"bottom",y}))}
              </div>
              {fixedPattern?<div className="mount-sub">仅定位 · 长圆孔 {fixture.locateOnly.slot.join(" × ")} mm</div>:<>
                <div className="mount-sub">固定方式</div>
                <Switch label="资料盒固定方式" items={modes} active={o.mode} pick={mode=>patch({mode})}/>
              </>}
              <button type="button" className="entry-measure" onClick={()=>go(view==="points"?"detail":"points")}>
                <span>{o.count} 点 · {o.dx} × {o.dy} mm</span>
                <strong>{view==="points"?"看盒体":fixedPattern?"看定位点":"看固定点"}</strong>
              </button>
              {m.material.code===a3&&<small className="mount-trial">A3 试装点距，按实物核对</small>}
              <details className="mount-detail">
                <summary>点距与定位基准</summary>
                {!fixedPattern&&<>
                  <Switch label="固定点数量" items={[["4","四点"],["2","上排两点"]]} active={String(o.count)} pick={v=>patch({count:+v})}/>
                  <div className="entry-pair">
                    {dim("横向点距",o.dx,dx=>patch({dx}),10,1000)}{dim("纵向点距",o.dy,dy=>patch({dy}),10,1000)}
                  </div>
                </>}
                <Switch label="水平基准" items={[["hinge","铰链边"],["center","居中"],["latch","锁边"]]} active={o.rule.across}
                  pick={across=>position(positionRule(s,m,across==="center"?w/2:m.x,m.y,{...o.rule,across}))}/>
                <div className="entry-pair">
                  {dim(o.rule.across==="center"?"中心偏移":o.rule.across==="latch"?"锁边距":"水平偏移",o.rule.x,x=>position({x}),-5000)}
                  {dim("距顶边",h-m.y-m.h/2,y=>position({vertical:"top",y}))}
                </div>
                <button type="button" className="mount-reset" onClick={()=>patch(option(s,m.material,o.index))}><RotateCcw/>恢复试装位置和点距</button>
              </details>
              {!fixedPattern&&o.mode==="screw"&&<div className="entry-pair">
                {dim("通孔直径",o.bore,bore=>patch({bore}),2,16)}<small>每盒 {o.count} 套紧固件</small>
              </div>}
            </fieldset>}
            {inner&&d.inner&&<fieldset disabled={!editable} className="entry-fields">
              <div className="mount-tools"><small>立柱各 3 点 · M6 × 16</small>
                {canAdd&&<button type="button" title="移除内门组件" aria-label="移除内门组件" onClick={()=>change({...d,
                  selected:cfg.boxes.length?0:-1,inner:undefined,cfg:{...cfg,ground:blank.ground,mark:false}})}><Trash2/></button>}
              </div>
              <div className="mount-sub">随外门 · {innerDirection(d.inner.hand)}</div>
              <div className="entry-pair">
                {pairedLift(source)?<span>立柱随 TS015 · {liftSeat} mm</span>:
                  dim("立柱距外门外表面",postDistance(d.inner),v=>change({...d,inner:positionPost(d.inner!,v)}),41)}
                {dim("接地柱试装长度",cfg.ground.length,length=>ground({length}),4,80)}
              </div>
              <div className="mount-sub">M6 不锈钢接地螺柱</div>
              <Switch label="接地侧" active={cfg.ground.side} items={[["auto","跟随门轴"],["left","左侧"],["right","右侧"]]}
                pick={side=>ground({side})}/>
              <div className="entry-pair">
                {dim(left?"距内门左边":"距内门右边",cfg.ground.edge,edge=>ground({edge}))}
                {dim("距内门底边",cfg.ground.bottom,bottom=>ground({bottom}))}
              </div>
              <Switch label="内门固定点加工" active={cfg.mark?"mark":"locate"} items={[["locate","仅定位"],["mark","标注焊点"]]}
                pick={v=>change({...d,cfg:{...cfg,mark:v==="mark"}})}/>
              <small className="mount-trial">围板 6 点 · 内门 1 点 · 不开通孔</small>
              <button type="button" className="mount-reset" onClick={()=>ground(fixture.ground as Ground)}><RotateCcw/>恢复接地点</button>
            </fieldset>}
          </div>
          <div className="fit-actions">
            {problem?<span role="alert" className="fit-warning"><AlertTriangle/>{problem}
              {loadError&&<button type="button" onClick={reload}>重试</button>}</span>:
              <span role="status" className="fit-ok">{plan.holes.length||markCount?
                [plan.holes.length?plan.holes.length+" 孔":"",markCount?markCount+" 焊点":""].filter(Boolean).join(" · ")+" · ":""}{status}</span>}
            {editable&&currentBox?.issue&&<button type="button" className="core-go" disabled={busy} onClick={()=>{
              const hit=avoidBox(s,d,source,records,manual,i);
              if(hit)change(hit.next);else fail("同面未找到空位，请核对进深或资料盒规格");
            }}>自动避让</button>}
            <div><button type="button" disabled={busy} onClick={leave}>返回</button>
              {editable&&(sheet||toBom)&&<button type="button" className="fit-primary" disabled={!canSave} onClick={save}>
                <Check/>{busy?"正在应用…":!sheet?"带到非标 BOM":technical?"应用到工程":"应用到清单"}</button>}</div>
          </div>
        </aside>
      </div>
    </DialogContent>
  </Dialog>;
}

import {useEffect,useMemo,useRef,useState} from "react";
import {AlertTriangle,ArrowLeftRight,Check,Copy,DoorClosed,DoorOpen,Plus,Trash2,Undo2} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {assetUrl,materialRequest,type PriceRecord} from "./price-library-api";
import {CabinetBar,Switch,Value} from "./fitting-controls";
import {FittingStage} from "./fitting-stage";
import {useAssemblyMeshes} from "./fitting-data";
import {archivedModel,trialId,type Mount,type Spec} from "./fitting-layout";
import {mm} from "./ae-linkage";
import {defaultFixing,type Fixing} from "./fixing-layout";
import {planAssembly} from "./assembly-layout";
import {checkDoorClearance} from "./lock-clearance";
import {cross,crossAvailable,crossCodes,crossMount,crossName,crossSettings,crossShape,depthCentre,
  moveCrossbar,newCrossPosition,panelPosition,panelRows,planCrossbars,resizeCrossRows,seatBrackets,
  type CrossEntry,type CrossMode,type CrossPosition} from "./crossbar-layout";
import type {Sheet} from "./bom-data";
import "./inner-door.css";
import "./crossbar.css";

export type ApplyCross=(entries:CrossEntry[],fixing:Fixing,focus?:string)=>Promise<void>;
type Props={initial:Spec;records:PriceRecord[];close:()=>void;start?:PriceRecord;sheet?:Sheet;
  apply?:ApplyCross;positionOnly?:boolean;current?:Mount;assembly?:Mount[]};
type State={entries:CrossEntry[];active:string};
const message=(e:unknown)=>e instanceof Error?e.message:"面板与支架暂不可用";
const views:[CrossMode,string][]=[["cabinet","整柜"],["front","正看"],["side","侧看"],["points","看安装点"]];
const title="1U 面板与支架";

export function CrossbarStudio(props:Props){
  const [spec,setSpec]=useState<Spec>(()=>props.sheet?props.initial:{...props.initial,frameGauge:1.5});
  const [source,setSource]=useState(props.sheet);
  const [error,fail]=useState("");
  const [attempt,retry]=useState(0);
  const {model,width,height,depth,hinge}=spec;
  useEffect(()=>{
    if(props.sheet)return;
    const ctrl=new AbortController();
    fail("");
    materialRequest<Sheet>("bom",{document:crypto.randomUUID(),revision:0,units:1,steps:[],
      spec:{model,width,height,depth,hinge,door:model==="AE-101"?"single":"double",material:"steel",baseHeight:0,thickness:1.5}
    },ctrl.signal).then(data=>{
      if(!data.linkage)throw new Error("未找到柜型安装规则");
      if(!ctrl.signal.aborted)setSource(data);
    }).catch(e=>{if(!ctrl.signal.aborted)fail(message(e));});
    return ()=>ctrl.abort();
  },[attempt,model,width,height,depth,hinge]);
  if(!source?.linkage)return <Dialog open onOpenChange={v=>{if(!v)props.close();}}>
    <DialogContent className="arc-workbench-theme" title={title} closeLabel="返回">
      <p role="status">{error||"正在读取安装位置…"}</p>
      {error&&<button type="button" onClick={()=>retry(v=>v+1)}>重试</button>}
    </DialogContent></Dialog>;
  return <Editor {...props} source={source} key={model} spec={spec} setSpec={s=>{
    if(s.model!==model)setSource(undefined);
    setSpec({...s,frameGauge:1.5});
  }} refreshError={error} retry={()=>retry(v=>v+1)}/>;
}

function Editor({source,spec,setSpec,records,close,start,sheet,apply,positionOnly,current,assembly,refreshError,retry}:
  Props & {source:Sheet;spec:Spec;setSpec:(s:Spec)=>void;refreshError:string;retry:()=>void}){
  const link=source.linkage!,previous=sheet?.fixingPlan?.crossbars;
  const [base,setBase]=useState<Fixing>(source.fixingPlan?.settings??link.settings.fixing??defaultFixing);
  const [version,setVersion]=useState(link.revision);
  const opener=useRef(document.activeElement);
  const [mode,view]=useState<CrossMode>("cabinet");
  const [open,outer]=useState(true);
  const [error,fail]=useState(""),[note,say]=useState(""),[busy,pending]=useState(false);
  const editable=!sheet||!!apply,choose=editable&&!positionOnly;
  const catalog=useMemo(()=>records.filter(m=>crossAvailable(m,spec)).map(m=>{
    const row=sheet?.rows.find(r=>!r.depth&&r.id===m.id);
    return row&&row.modelVersion!==m.version?archivedModel(m,row.modelVersion,row.fitting)??m:m;
  }),[records,spec,sheet]);
  const material=(code:string)=>catalog.find(m=>m.code===code);
  const drawing=material(cross.panel)?.version===cross.panelLayout.version;
  const bracketDrawing=material(cross.bracket)?.version===cross.bracketLayout.version;
  const edition=(code:string)=>code===cross.bracket&&bracketDrawing?cross.bracketLayout.version:undefined;
  const [state,update]=useState<State>(()=>{
    let entries:CrossEntry[]=[];
    if(sheet){
      for(const p of previous?.parts??[])entries.push({id:trialId(p.item,p.index),code:p.code,position:p.position,
        modelVersion:p.modelVersion??edition(p.code),automatic:(drawing||!!edition(p.code))&&!base.crossbars?.[p.code]?.length});
    }else{
      const codes=(start?[start.code]:crossCodes).filter(material);
      for(const [i,code] of codes.entries()){
        const saved=base.crossbars?.[code];
        if(drawing&&code===cross.panel){
          entries.push(...panelRows(spec,saved?.length||undefined,saved));
          continue;
        }
        const lift=codes.length===1?0:(.5-i)*cross.spacing;
        const slots=saved?.length?saved:[{lift,offset:0}];
        for(const position of slots)entries.push({id:crypto.randomUUID(),code,modelVersion:edition(code),position,
          automatic:(drawing||!!edition(code))&&!saved?.length});
      }
      if(drawing||bracketDrawing)entries=seatBrackets(spec,entries);
    }
    return {entries,active:entries.find(e=>e.id===current?.id)?.id??entries[0]?.id??""};
  });
  const {entries,active}=state;
  const rowList=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const list=rowList.current;
    const selected=list?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if(!list||!selected)return;
    const dy=selected.getBoundingClientRect().top-list.getBoundingClientRect().top;
    if(dy<0)list.scrollTop+=dy;
    else if(dy+selected.offsetHeight>list.clientHeight)list.scrollTop+=dy+selected.offsetHeight-list.clientHeight;
  },[active,entries.length]);
  const history=useRef<State[]>([]),dragging=useRef(false);
  const [baseline,reset]=useState(entries);
  const dirty=JSON.stringify(baseline,["code","position","lift","offset","support"])!==
    JSON.stringify(entries,["code","position","lift","offset","support"]);
  const settings=crossSettings(entries,base.crossbars,sheet?undefined:baseline);
  const changed=crossCodes.filter(code=>settings[code]!==base.crossbars?.[code]);
  const refreshing=!sheet&&(source.spec.width!==spec.width||source.spec.height!==spec.height||
    source.spec.depth!==spec.depth||spec.model==="AE-101"&&source.spec.hinge!==spec.hinge);
  const outside=useMemo(()=>assembly??(refreshing?[]:planAssembly(source,records,[],false,spec.gauge).mounts),
    [assembly,source,records,spec.gauge,refreshing]);
  const {plan,parts,mounts}=useMemo(()=>{
    const plan=previous&&!editable?{...previous,parts:previous.parts.map(p=>({...p,item:trialId(p.item,p.index)}))}:
      planCrossbars(spec,entries,sheet?.fixingPlan);
    const parts=plan.parts.flatMap(p=>{
      const m=catalog.find(m=>m.code===p.code);
      return m?[crossMount(p,m,p.item)]:[];
    });
    const mounts=[...outside.filter(m=>!m.crossbar).map(m=>({...m})),...parts];
    checkDoorClearance(mounts,spec);
    return {plan,parts,mounts};
  },[catalog,spec,entries,previous,editable,sheet,outside]);
  const {assets,errors,reload}=useAssemblyMeshes(mounts);
  const loading=refreshing&&!refreshError||mounts.some(m=>!assets[m.material.id]&&!errors[m.material.id]);
  const loadError=Object.values(errors)[0];
  const selected=parts.find(m=>m.id===active);
  const part=plan.parts.find(p=>p.item===active);
  const shape=part&&crossShape(part.code,part.modelVersion);
  const other=part?.code===cross.panel?cross.bracket:cross.panel;
  const {top,bottom,front,rear}=plan.limits,mid=depthCentre(plan.limits);
  const problem=selected?.issue?selected:parts.find(m=>m.issue);
  const problemText=refreshError||loadError||(parts.length!==entries.length?"请核对物料适用柜型及模型版次":
    problem?crossName(problem.material.code)+" · "+problem.issue:"");
  const warning=problemText||error;
  const blocked=busy||loading||!!problemText||!dirty||!sheet&&!changed.length;
  const leave=()=>!busy&&(!dirty||window.confirm("放弃这次面板与支架调整？"));
  const back=()=>{if(leave())close();};
  function pick(id:string){
    if(!entries.some(e=>e.id===id))return;
    update({entries,active:id});fail("");say("");
  }
  function commit(next:CrossEntry[],id:string,hint="",drag=false){
    if(!editable||busy)return;
    if(drag&&next.every((e,i)=>e.position.lift===entries[i].position.lift&&e.position.offset===entries[i].position.offset))return;
    if(!drag||!dragging.current)history.current=[...history.current.slice(-29),state];
    dragging.current=drag;
    update({entries:next,active:id});fail("");say(hint);
    if(!next.length)view("cabinet");
  }
  function undo(){
    const prior=history.current.pop();
    if(prior){update(prior);fail("");say("");if(!prior.entries.length)view("cabinet");}
  }
  function shift(id:string,position:CrossPosition,hint="",drag=false){
    commit(entries.map(e=>e.id===id?{...e,position,automatic:false}:e),id,hint,drag);
  }
  function move(m:Mount,lift:number,offset:number,snap:boolean){
    const p=plan.parts.find(p=>p.item===m.id);
    if(!p)return;
    const next=moveCrossbar(p,plan,spec,lift,offset,snap,m.material.version);
    shift(m.id,next.position,next.hint,true);
  }
  const count=(code:string)=>entries.filter(e=>e.code===code).length;
  function add(code:string,copy=false){
    if(!choose||!material(code))return;
    if(count(code)>=cross.limit){fail("同款每台最多 12 件");return;}
    const modelVersion=edition(code);
    if(modelVersion&&!copy){
      const id=crypto.randomUUID(),saved=settings[code]?.[count(code)];
      const row={id,code,modelVersion,position:saved??{lift:0,offset:0},automatic:!saved};
      commit(seatBrackets(spec,[...entries,row]),id);
    }else if(drawing&&code===cross.panel&&!copy&&!count(code)){
      const rows=panelRows(spec,undefined,base.crossbars?.[code]);
      commit(seatBrackets(spec,[...entries,...rows]),rows[0].id);
    }else{
      const origin=(copy?part?.position:base.crossbars?.[code]?.[count(code)])??
        (drawing&&code===cross.panel?panelPosition(spec,count(code)):{lift:0,offset:0});
      const position=newCrossPosition(spec,plan,code,origin,copy,modelVersion);
      if(!position){fail("没有空排，请调整已有排高或加大柜高");return;}
      const id=crypto.randomUUID();
      commit([...entries,{id,code,modelVersion,position}],id);
    }
    outer(true);
    if(mode==="points")view("front");
  }
  function swap(){
    if(!choose||!part||!material(other))return;
    if(count(other)>=cross.limit){fail("同款每台最多 12 件");return;}
    if(!window.confirm("将这一排换为"+crossName(other)+"？四个安装点保持原位。"+(sheet?"清单将按新物料核价。":"")))return;
    commit(entries.map(e=>e.id===active?{...e,code:other,modelVersion:edition(other),automatic:false}:
      e.code===part.code?{...e,automatic:false}:e),active,"已换型 · 安装点保持原位");
  }
  function remove(){
    const next=entries.filter(e=>e.id!==active).map(e=>e.code===part?.code?{...e,automatic:false}:e);
    commit(next,next[0]?.id??"","已移除，可撤销");
  }
  async function save(){
    if(!editable||blocked)return;
    const fixing:Fixing={...base,crossbars:settings};
    if(!sheet&&!window.confirm("保存 "+spec.model+" 下"+changed.map(crossName).join("、")+"的默认安装位置？不改变选配数量、标配或价格。"))return;
    fail("");pending(true);
    try{
      if(apply){
        await apply(entries,fixing,part&&selected?trialId(selected.material.id,part.index):undefined);
        close();return;
      }
      const res=await materialRequest<{revision:number}>("linkage",{action:"linkage",model:spec.model,
        revision:version,settings:{...link.settings,fixing}});
      setVersion(res.revision);setBase(fixing);reset(entries);history.current=[];
      say("已保存位置 · V"+res.revision);window.dispatchEvent(new Event("nodo-materials-changed"));
    }catch(e){fail(message(e));}finally{pending(false);}
  }
  return <Dialog open onOpenChange={v=>{if(!v)back();}}>
    <DialogContent className="arc-workbench-theme fit-dialog" title={title} closeLabel={"关闭"+title}
      onCloseAutoFocus={e=>{
        const button=opener.current;
        if(button instanceof HTMLButtonElement&&button.isConnected){e.preventDefault();button.focus({preventScroll:true});}
      }}>
      <div className="fit-layout inner-layout cross-layout">
        <section className="fit-main" inert={busy}>
          <CabinetBar spec={spec} update={sheet?undefined:s=>{
            if(s.model!==spec.model&&!leave())return;
            if((drawing||bracketDrawing)&&s.model===spec.model&&(s.height!==spec.height||s.depth!==spec.depth)){
              const resize=(state:State):State=>{
                const rows=resizeCrossRows(state.entries,spec,s);
                return {entries:rows,active:rows.some(e=>e.id===state.active)?state.active:rows[0]?.id??""};
              };
              update(resize(state));reset(resizeCrossRows(baseline,spec,s));
              history.current=history.current.map(resize);
            }
            setSpec(s);say("");fail("");
          }}/>
          <div className="fit-work" onPointerDownCapture={()=>{dragging.current=false;}} onKeyDownCapture={()=>{dragging.current=false;}}>
            <FittingStage spec={spec} mounts={mounts} assets={assets} selected={selected} compact automatic
              open={open} setOpen={outer} crossView={mode} select={pick} onCross={editable?move:undefined}/>
            <Switch items={entries.length?views:views.slice(0,1)} label="横装视图" active={mode} pick={view}/>
            {loading&&<div className="fit-wait" role="status">正在装配…</div>}
          </div>
          <div className="inner-play">
            {mode==="cabinet"&&<button type="button" onClick={()=>outer(!open)}>
              {open?<DoorClosed/>:<DoorOpen/>}{open?"关外门":"开外门"}</button>}
            {mode==="points"?<span><i/>4 个安装点 · 横距 {cross.pitchX} · 竖距 {cross.pitchZ} mm</span>:
              mode==="side"?<span>柜前　←　进深　→　柜后</span>:<span>{entries.length?"每台 "+entries.length+" 排":"请选择物料加一排"}</span>}
            {entries.length>0&&<small>{mode==="points"?"原规格 498 × 69 mm":!editable?"仅查看":
              mode==="side"?"左右拖动调进深":mode==="cabinet"&&!open?"开门查看柜内位置":"上下拖动调高度"}</small>}
          </div>
        </section>
        <aside className="fit-side">
          <div className="fit-controls" inert={busy}>
            <div className="inner-head"><strong>{choose?"添加横装件":"柜内横装"}</strong>
              {editable&&<button type="button" disabled={!history.current.length} onClick={undo}><Undo2/>撤销</button>}</div>
            {choose&&<div className="cross-add">{crossCodes.map(code=>{
              const m=material(code),name=crossName(code);
              return <button key={code} type="button" aria-label={"添加"+name} disabled={!m} onClick={()=>add(code)}>
                {m?.imageUrl&&<img src={assetUrl(m.imageUrl)} alt=""/>}
                <span><Plus/>{name}</span>
              </button>;
            })}</div>}
            <div ref={rowList} className="inner-parts" role="group" aria-label="已选排位">
              {[...plan.parts].sort((a,b)=>b.centre[2]-a.centre[2]).map(p=>{
                const issue=parts.find(m=>m.id===p.item)?.issue;
                return <button key={p.item} type="button" aria-pressed={p.item===active}
                  data-risk={!!issue||undefined} title={issue||undefined} onClick={()=>pick(p.item)}>
                  <span>{issue&&<AlertTriangle aria-label="待核对"/>}{crossName(p.code)}</span><small>高 {p.centre[2]} mm</small>
                </button>;
              })}
            </div>
            {part&&shape&&<>
              <div className="cross-edit">
                <strong>{crossName(part.code)}</strong>
                {choose&&<button type="button" onClick={swap} disabled={!material(other)} title={"换为"+crossName(other)}><ArrowLeftRight/>换型</button>}
              </div>
              <small>{part.size.join(" × ")} mm · 板厚 {part.gauge} mm</small>
              <fieldset disabled={!editable}>
                <Switch label="横装侧支承" items={[["off","仅安装点"],["on","双侧支承"]]}
                  active={part.position.support?"on":"off"} pick={key=>shift(active,{...part.position,support:key==="on"?32:0})}/>
                {!!part.position.support&&<label>支承回边<Value label="支承回边" value={part.position.support} min={16} max={120}
                  change={v=>shift(active,{...part.position,support:v})}/>mm</label>}
                <label>中心距柜底<Value label="中心距柜底" value={part.centre[2]} min={0} max={spec.height}
                  change={v=>shift(active,{...part.position,lift:mm(v-spec.height/2)})}/>mm</label>
                <input type="range" aria-label="滑动调整排高" min={bottom+cross.height/2} max={Math.max(bottom+cross.height/2,top-cross.height/2)}
                  step="0.5" value={part.centre[2]} onPointerDown={()=>{dragging.current=false;}} onKeyDown={()=>{dragging.current=false;}}
                  onChange={e=>shift(active,{...part.position,lift:mm(+e.target.value-spec.height/2)},"",true)}/>
                <label>安装面距柜前<Value label="安装面距柜前" value={part.centre[1]} min={0} max={spec.depth}
                  change={v=>shift(active,{...part.position,offset:mm(v-mid)})}/>mm</label>
                <input type="range" aria-label="滑动调整进深" min={front+shape.ear-shape.min}
                  max={Math.max(front+shape.ear-shape.min,rear+shape.ear-shape.max)}
                  step="0.5" value={part.centre[1]} onPointerDown={()=>{dragging.current=false;}} onKeyDown={()=>{dragging.current=false;}}
                  onChange={e=>shift(active,{...part.position,offset:mm(+e.target.value-mid)},"",true)}/>
              </fieldset>
              {editable&&<div className="cross-actions">
                {choose&&<button type="button" onClick={()=>add(part.code,true)}><Copy/>复制一排</button>}
                <button type="button" onClick={()=>shift(active,{...part.position,lift:0,offset:0})}>居中</button>
                {choose&&<button type="button" className="inner-drop" onClick={remove}><Trash2/>移除</button>}
              </div>}
            </>}
          </div>
          <div className="fit-actions">
            {warning?<span className="fit-warning" role="alert">{warning}
              {(loadError||refreshError)&&<button type="button" onClick={refreshError?retry:reload}>重试</button>}</span>:
              <span className="fix-note" role="status">{note||(part?.position.support?"左右各一件 · 待核价，不开孔":"固定支承待核 · 柜板不开孔")}</span>}
            <div><button type="button" disabled={busy} onClick={back}>{dirty?"取消":"返回"}</button>
              {editable&&<button type="button" className="fit-primary" disabled={blocked} onClick={save}>
                <Check/>{busy?"正在应用…":!sheet?"保存默认位置":positionOnly?"应用到工程":"应用到清单"}</button>}</div>
          </div>
        </aside>
      </div>
    </DialogContent>
  </Dialog>;
}

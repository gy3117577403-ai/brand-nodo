import {useEffect,useMemo,useRef,useState} from "react";
import {AlertTriangle,Check,ChevronRight,Crosshair,Layers3,LocateFixed,RotateCcw,ScanLine,Undo2,Redo2} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {materialRequest,type PriceRecord} from "./price-library-api";
import {CabinetBar,Switch,Value} from "./fitting-controls";
import {FittingStage} from "./fitting-stage";
import {useAssemblyMeshes} from "./fitting-data";
import {presets,type Spec,type Mount} from "./fitting-layout";
import {mm,ranges,type LinkSettings} from "./ae-linkage";
import {defaultFixing,type Fixing} from "./fixing-layout";
import {planAssembly} from "./assembly-layout";
import type {Sheet} from "./bom-data";
import type {CabinetHole} from "./engineering-api";
import {sizing,coreDefault,coreRanges,padOf,align,structure,type Core,type CoreView,type Detail,type Pad} from "./structure-layout";
import {EntryEditor} from "./entry-studio";
import {ControlEditor} from "./control-studio";
import {PanelEditor,type ApplyPanels,type OpenBom} from "./panel-studio";
import {MountControls,StudControls} from "./mount-controls";
import {StudReadout} from "./mount-stud-rule";
import {EarthReadout,isSpecialGround} from "./earth-stud";
import type {EarthSide} from "./structure-layout";
import {boardRect,mountKey,pinHoles} from "./mount-layout";
import {StructureStage} from "./structure-stage";
import "./inner-door.css";
import "./structure.css";
import "./entry.css";

export type ApplyStructure=(settings:LinkSettings,controls?:boolean|"entry")=>Promise<void>;
type Props={initial:Spec;records:PriceRecord[];close:()=>void;sheet?:Sheet;assembly?:Mount[];
  entry?:number;device?:string;controls?:boolean;panels?:boolean;initialVent?:number;toBom?:OpenBom;onPanels?:ApplyPanels;apply?:ApplyStructure;technical?:(f:Fixing,reselect?:boolean,position?:boolean)=>void;manual?:CabinetHole[];start?:CoreView};
const title="基础结构";
const views:[CoreView,string][]=[["cabinet","整柜"],["plate","安装板"],["stud","看焊点"],["slot","看槽口"]];
const errorText=(e:unknown)=>e instanceof Error?e.message:"请重新读取基础结构";
const same=(a:Core,b:Core)=>Object.keys(coreDefault).every(k=>a[k as keyof Core]===b[k as keyof Core])&&
  mountKey(a.mounting)===mountKey(b.mounting)&&JSON.stringify(padOf(a.pad!))===JSON.stringify(padOf(b.pad!));

export function StructureStudio(props:Props){
  const [spec,resize]=useState<Spec>(()=>props.sheet?props.initial:{...presets[props.initial.model],hinge:props.initial.hinge,frameGauge:1.5});
  const [data,setData]=useState(props.sheet);
  const [error,fail]=useState("");
  const [attempt,retry]=useState(0);
  const {model,width,height,depth,hinge}=spec;
  useEffect(()=>{
    if(props.sheet)return;
    const ctrl=new AbortController();
    fail("");
    materialRequest<Sheet>("bom",{document:crypto.randomUUID(),revision:0,units:1,steps:[],
      spec:{model,width,height,depth,hinge,door:model==="AE-101"?"single":"double",material:"steel",baseHeight:0,thickness:1.5}
    },ctrl.signal).then(sheet=>{
      if(!sheet.structurePlan)throw new Error("未找到基础结构规则");
      if(!ctrl.signal.aborted)setData(sheet);
    }).catch(e=>{if(!ctrl.signal.aborted)fail(errorText(e));});
    return ()=>ctrl.abort();
  },[model,width,height,depth,hinge,attempt]);
  if(!data?.structurePlan||!data.linkage)return <Dialog open onOpenChange={v=>!v&&props.close()}>
    <DialogContent className="arc-workbench-theme" title={props.entry!=null?"底部进线":props.controls?"门控与照明":props.panels?"门板与通风":title} closeLabel="返回">
      <p role="status">{error||(props.panels?"正在匹配门板和锁具…":"正在读取结构…")}</p>
      {error&&<button type="button" onClick={()=>retry(v=>v+1)}>重试</button>}
    </DialogContent></Dialog>;
  if(props.entry!=null)return <EntryEditor {...props} key={model} source={data} spec={spec} requestError={error} resize={s=>{
    if(model!==s.model)setData(undefined);
    resize({...s,frameGauge:1.5});
  }}/>;
  if(props.controls)return <ControlEditor {...props} key={model} source={data} spec={spec} requestError={error} resize={s=>{
    if(model!==s.model)setData(undefined);
    resize({...s,frameGauge:1.5});
  }}/>;
  if(props.panels)return <PanelEditor {...props} key={model} source={data} spec={spec} requestError={error} resize={s=>{
    if(model!==s.model)setData(undefined);
    resize({...s,frameGauge:1.5});
  }}/>;
  return <Editor {...props} key={model} source={data} spec={spec} requestError={error} resize={s=>{
    if(model!==s.model)setData(undefined);
    resize({...s,frameGauge:1.5});
  }}/>;
}

function Editor({source,spec,resize,records,close,sheet,apply,technical,assembly,manual,start,requestError}:
  Props&{source:Sheet;spec:Spec;resize:(s:Spec)=>void;requestError:string}){
  const stored=source.structurePlan!,link=source.linkage!;
  const opener=useRef(document.activeElement);
  const [mode,setMode]=useState<CoreView>(start??"cabinet");
  const [top,upper]=useState(true),[ground,earth]=useState(false),[open,door]=useState(true);
  const [earthSide,selectSide]=useState<EarthSide>("left");
  const [orderMode,setOrderMode]=useState(false);
  const [spread,explode]=useState(0),[separation,lift]=useState(24);
  const [version,revision]=useState(link.revision);
  const [base,reset]=useState<Core>(()=>({...stored.config,pad:padOf(stored.pad)}));
  const [values,update]=useState(base);
  const [busy,pending]=useState(false),[error,fail]=useState(""),[message,say]=useState("");
  const undo=useRef<Core[]>([]),redo=useRef<Core[]>([]);
  const canEdit=!sheet||!!apply||!!technical;
  const dirty=!same(values,base);
  const dual=spec.model==="AE-202";
  const detail:Detail=mode==="slot"?(top?"top":"bottom"):mode==="stud"?(ground?"earth":"stud"):"plate";
  const refreshing=!sheet&&(source.spec.width!==spec.width||source.spec.depth!==spec.depth||
    source.spec.height!==spec.height||!dual&&source.spec.hinge!==spec.hinge);
  const activeHoles=useMemo(()=>values.mounting?.fixed?pinHoles(manual??[],boardRect(spec,base.mounting),
    boardRect(spec,values.mounting),!dual&&spec.hinge==="right"):manual??[],[values.mounting,manual,base,spec,dual]);
  const plan=useMemo(()=>{
    if(!canEdit)return stored;
    return structure(spec,values,stored,values.pad!,activeHoles,
      source.fixingPlan?.stations.filter(s=>s.kind==="wall"),source.fixingPlan);
  },[spec,values,stored,activeHoles,source.fixingPlan,canEdit]);
  const orderEditable=canEdit&&!!sheet;
  const customGround=orderMode||isSpecialGround(plan);
  const {gauge,pad,studs,folded}=plan;
  const leafRule=plan.outerDoorRule;
  const dim=sizing(spec,leafRule),model=dim.suggested;
  const board=dim.board(plan.wrap);
  const dimensions=[
    [dual?"每扇门":"门板",dim.leaf,gauge.door],["围板",dim.wrap,plan.wrap],
    ["顶板",board,plan.panel.top],["底板",board,plan.panel.bottom],
    ["安装板",[plan.width,plan.height],gauge.mount]
  ] as const;
  const seat=plan.slots[top?0:1];
  const scene:Spec={...spec,bodyCuts:activeHoles,structure:plan,frameGauge:plan.wrap,gauge:gauge.door};
  const mounts=useMemo(()=>{
    const list=assembly??(refreshing?[]:planAssembly(source,records,[],false,gauge.door).mounts);
    return list.map(m=>m.hardware!=="seal"?m:{...m,x:spec.width/2+pad.sealX,w:pad.sealWidth,h:pad.sealHeight,
      size:[pad.sealWidth,pad.sealHeight,pad.sealThickness] as [number,number,number],
      y:m.index?pad.sealBottom+pad.sealHeight/2:spec.height-pad.sealTop-pad.sealHeight/2,
      sealDepth:pad.sealDepth+pad.sealThickness/2,issue:plan.slots[m.index]?.issue??""});
  },[assembly,refreshing,source,records,gauge.door,spec,plan]);
  const {assets,errors,reload}=useAssemblyMeshes(mounts);
  const loading=mounts.some(m=>!assets[m.material.id]&&!errors[m.material.id]);
  const fault=error||requestError||plan.issues[0];
  const blocked=!!requestError||!!plan.issues.length||busy||refreshing||!dirty;
  const leave=()=>!busy&&(!dirty||window.confirm("放弃本次基础结构调整？"));
  const edit=(next:Core,merge=false)=>{
    if(!canEdit||busy||same(next,values))return;
    redo.current=[];
    if(!merge)undo.current=[...undo.current.slice(-39),values];
    update(next);fail("");say("");
  };
  function inspect(next:CoreView){
    setMode(next);
    if(next==="stud")earth(false);
  }
  function pick(id:string){
    const selected=mounts.find(m=>m.id===id);
    if(selected?.hardware==="seal"){upper(!selected.index);inspect("slot");}
  }
  async function save(){
    if(blocked||!canEdit)return;
    if(!sheet&&!window.confirm("保存 "+spec.model+" 基础结构默认值？仅用于新清单，不改已有工程或价格。"))return;
    const {pad:_,...flat}=values;
    const fixing={...(source.fixingPlan?.settings??link.settings.fixing??defaultFixing),structure:flat};
    const settings={...link.settings,...pad,fixing};
    pending(true);fail("");
    try{
      if(technical){technical({...fixing,structure:values});close();return;}
      if(apply){await apply(settings);close();return;}
      const saved=await materialRequest<{revision:number}>("linkage",{action:"linkage",model:spec.model,revision:version,settings});
      revision(saved.revision);undo.current=[];redo.current=[];reset(values);
      say("已保存默认值 · V"+saved.revision);window.dispatchEvent(new Event("nodo-materials-changed"));
    }catch(e){fail(errorText(e));}finally{pending(false);}
  }
  function field(k:keyof typeof coreDefault,label:string,actual?:number,locked=false){
    const [min,max]=coreRanges[k];
    return <label>{label}{locked?<b>{actual}</b>:<Value label={label} value={actual??values[k]} min={min} max={max}
      change={n=>edit({...values,[k]:n})}/>}{locked?"工程":"mm"}</label>;
  }
  function size(k:keyof Pad,label:string){
    return <label>{label}<Value label={label} value={pad[k]} min={ranges[k][0]} max={ranges[k][1]}
      change={n=>edit({...values,pad:{...pad,[k]:n}})}/>mm</label>;
  }
  const plate=folded?"双侧折边":"平板";
  const hint=mode==="slot"?"拖动胶块圆点微调":detail==="earth"?orderEditable&&customGround?"拖动圆点调整两侧接地":"拖动旋转 · 滚轮缩放":values.mounting?.stations?"在右侧逐点调整":"拖动左下圆点，对称联动";
  const view=views.filter(([k])=>dual||k!=="slot");
  return <Dialog open onOpenChange={v=>{if(!v&&leave())close();}}>
    <DialogContent className="arc-workbench-theme fit-dialog" title={title} closeLabel={"关闭"+title}
      onCloseAutoFocus={e=>{if(opener.current instanceof HTMLElement&&opener.current.isConnected){
        e.preventDefault();opener.current.focus({preventScroll:true});
      }}}>
      <div className="fit-layout inner-layout core-layout">
        <section className="fit-main" inert={busy}>
          <CabinetBar spec={spec} update={sheet?undefined:s=>{
            if(s.model!==spec.model&&!leave())return;
            resize(s);fail("");say("");
          }}/>
          <div className="fit-work" data-stud-view={mode==="stud"||undefined}>
            {mode==="cabinet"?<FittingStage spec={scene} mounts={mounts} assets={assets} compact automatic linked
              open={open} setOpen={door} select={pick} linkage={{...link.settings,...pad}} manualHoles={activeHoles} onFace={key=>{
                if(key==="mount")inspect("plate");
                if(key==="stud"||key==="earth"){inspect("stud");earth(key==="earth");}
                if(key==="slot")inspect("slot");
              }}/>:<StructureStage spec={scene} detail={detail} p={plan} earthSide={earthSide}
                edit={(detail==="earth"?orderEditable&&customGround:canEdit)?edit:undefined}
                pull={mode==="plate"?spread:mode==="slot"?separation:0}/>}
            <Switch items={view} label="基础结构视图" active={mode} pick={inspect}/>
            {mode==="cabinet"&&(loading||refreshing)&&!requestError&&<span className="fit-wait" role="status">正在装配…</span>}
          </div>
          <div className="inner-play">
            {mode==="cabinet"?<>
              <button type="button" onClick={()=>door(!open)}>{open?"关闭柜门":"打开柜门"}</button>
              <small>{open?"点选安装板看细节":"拖动旋转 · 滚轮缩放"}</small>
            </>:mode==="plate"?<>
              <small>拖中心移动 · 拖边缩放</small>
              <button type="button" onClick={()=>explode(spread?0:80)}>{spread?"装回":"拉出"}</button>
              <input type="range" aria-label="拉出安装板" value={spread} min={0} max={120} onChange={e=>explode(+e.target.value)}/>
              <output>{spread} mm</output>
            </>:mode==="slot"&&seat?<>
              <button type="button" onClick={()=>lift(separation?0:24)}>{separation?"贴合查看":"移开胶块"}</button>
              <input type="range" aria-label="移开密封胶" value={separation} min={0} max={40} onChange={e=>lift(+e.target.value)}/>
              <output>{separation} mm</output>
            </>:<small>{canEdit?hint:"拖动旋转 · 滚轮缩放"}</small>}
          </div>
        </section>
        <aside className="fit-side">
          <div className="fit-controls" inert={busy}>
            <div className="inner-head"><strong>{mode==="cabinet"?"柜体结构":mode==="plate"?"安装板":mode==="stud"?"种焊螺柱":"中缝密封胶"}</strong>
              {canEdit&&<div className="mp-history"><button type="button" disabled={!undo.current.length} onClick={()=>{
                const last=undo.current.pop();if(last){redo.current.push(values);update(last);say("");fail("");}
              }}><Undo2/>撤销</button>
              <button type="button" disabled={!redo.current.length} onClick={()=>{
                const next=redo.current.pop();if(next){undo.current.push(values);update(next);say("");fail("");}
              }}><Redo2/>重做</button></div>}</div>
            {mode==="cabinet"&&<div className="ae-size">
              <div><strong>{model?model==="AE-101"?"推荐单门":"推荐双门":"单双门自选"}</strong>
                {model&&model!==spec.model&&!sheet?<button type="button" onClick={()=>{
                  if(leave())resize({...presets[model],width:spec.width,height:spec.height,depth:spec.depth,frameGauge:spec.frameGauge});
                }}>试用 {model}</button>:<span>围板建议 {dim.range} mm</span>}</div>
              <details><summary>查看板件尺寸</summary>
                {dimensions.map(([key,values,t])=><div key={key}><span>{key}</span><b>{values.map(mm).join(" × ")}</b><span>厚 {t}</span></div>)}
                {leafRule&&<small>门缝 · 左右各 {leafRule.sideGap}，上下各 {leafRule.endGap}{dual&&`，中缝 ${leafRule.middleGap}`} mm</small>}
                {dual&&leafRule&&<small>右门先开 {leafRule.lead}°，关门时左门先合</small>}
                {spec.height>500&&spec.height<600&&<small>安装板默认 2 mm，分界待核。</small>}
              </details>
            </div>}
            {mode==="cabinet"&&<div className="core-index">
              <button type="button" onClick={()=>inspect("plate")}><Layers3/><span>安装板<small>{plan.width} × {plan.height} · {plate}</small></span><ChevronRight/></button>
              <button type="button" onClick={()=>inspect("stud")}><Crosshair/><span>种焊螺柱<small>安装 {studs.length} 根 · 接地 2 根</small></span><ChevronRight/></button>
              {dual&&<button type="button" onClick={()=>inspect("slot")}><ScanLine/><span>密封胶槽口<small>{!seat?"仅保留原槽":plan.slots.some(s=>s.issue)?"检查位置":"上、下各 1 件"}</small></span><ChevronRight/></button>}
            </div>}
            {(mode==="cabinet"||mode==="plate")&&<fieldset disabled={!canEdit}>
              {mode==="plate"&&<>
                <p className="core-stat">{plan.width} × {plan.height} <small>mm</small></p>
                <MountControls spec={spec} plan={plan} holes={activeHoles} edit={edit}/>
                <Switch label="安装板形式" active={String(values.fold)} pick={v=>edit({...values,fold:+v})}
                  items={[["0","自动"],["1","平板"],["2","双折边"]]}/>
                <small>当前{plate} · {studs.length} 处缺口</small>
                {folded&&field("lip","折边深度")}
              </>}
              {mode==="cabinet"&&<legend>基础板厚</legend>}
              {mode==="cabinet"&&<label>围板<b>{plan.wrap}</b>mm</label>}
              {(["door","mount"] as const).map(k=>{
                const lock=plan.locked.includes(k);
                if(k==="door"&&mode==="plate")return null;
                return <div key={k}>{field(k,k==="door"?"门板厚度":"安装板厚度",gauge[k],lock)}
                  {!lock&&values[k]!==0&&<button className="core-auto" type="button" onClick={()=>edit({...values,[k]:0})}>
                    <RotateCcw/>恢复自动 · {plan.recommended[k]} mm</button>}</div>;
              })}
              <small>{plan.locked.length?"指定板材在工程用料中调整":"外门板标准厚 2.0 mm，手动输入后固定"}</small>
              {mode==="plate"&&<button type="button" className="core-go" onClick={()=>inspect("stud")}>调整焊点与缺口<ChevronRight/></button>}
            </fieldset>}
            {mode==="stud"&&<>
              <Switch label="螺柱类型" active={ground?"earth":"stud"} pick={v=>earth(v==="earth")}
                items={[["stud","安装板 M8"],["earth","接地 M6"]]}/>
              {ground?<EarthReadout plan={plan} spec={spec} side={earthSide} selectSide={selectSide}
                edit={orderEditable?edit:undefined} custom={customGround} setCustom={setOrderMode}/>:<>
                <StudReadout spec={spec} plan={plan}/>
                {canEdit&&<details className="stud-custom"><summary>自定义焊点</summary>
                  <fieldset><StudControls spec={spec} plan={plan} edit={edit}/></fieldset>
                </details>}
              </>}
            </>}
            {mode==="slot"&&<>
              <Switch label="槽口位置" active={top?"top":"bottom"} pick={v=>upper(v==="top")} items={[["top","顶板"],["bottom","底板"]]}/>
              {!seat?<p>本清单未配密封胶，保留原槽</p>:<fieldset disabled={!canEdit}>
                <div className="core-spacing">{separation?"已移开预览":"安装位置"}<b>{seat.issue?"待核对":"覆盖原槽"}</b></div>
                {size("sealX","中缝偏移")}{top?size("sealTop","距柜顶"):size("sealBottom","距柜底")}{size("sealDepth","距柜前")}
                <button type="button" className="core-go" onClick={()=>edit({...values,pad:align(pad)})}>
                  <LocateFixed/>上下对齐原槽</button>
                <details><summary>胶块尺寸</summary>{size("sealWidth","胶宽")}{size("sealHeight","胶高")}{size("sealThickness","胶厚")}</details>
                <small>上下共用偏移和进深，原槽不变</small>
              </fieldset>}
            </>}
          </div>
          <div className="fit-actions">
            {fault?<span role="alert" className="fit-warning"><AlertTriangle/>{fault}</span>:
              Object.keys(errors).length?<span className="fit-warning">部分模型未载入<button onClick={reload} type="button">重试</button></span>:
              <span className="fit-ok" role="status">{message||(dirty?"本次调整尚未应用":sheet?canEdit?"仅当前"+(technical?"工程":"清单"):"查看已存版本":"试装不改变工程和价格")}</span>}
            <div><button type="button" onClick={()=>{if(leave())close();}} disabled={busy}>返回</button>
              {canEdit&&<button type="button" className="fit-primary" disabled={blocked} onClick={save}>
                <Check/>{busy?"正在应用…":technical?"应用到工程":sheet?"应用到清单":"保存默认值"}</button>}</div>
          </div>
        </aside>
      </div>
    </DialogContent>
  </Dialog>;
}

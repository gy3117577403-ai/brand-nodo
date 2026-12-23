import {avoidInside} from "./ae-smart";
import {useEffect,useRef,useState} from "react";
import {Check,Copy,FlipHorizontal2,Move,Plus,RotateCcw,Trash2,Undo2} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {assetUrl,materialRequest,type PriceRecord} from "./price-library-api";
import {CabinetBar,Value} from "./fitting-controls";
import {useAssemblyMeshes} from "./fitting-data";
import {FittingStage} from "./fitting-stage";
import {presets,trialId,type Mount,type Spec} from "./fitting-layout";
import {mm,type Linkage} from "./ae-linkage";
import {defaultFixing,type Fixing} from "./fixing-layout";
import type {Sheet} from "./bom-data";
import {checkDoorClearance} from "./lock-clearance";
import {availableInside,defaultPosition,depthMid,faceNames,insideMount,insideName,
  kit,mid,mirror,planInside,rails,removeEntry,setPosition,settingsFor,side,snapPosition,zone,
  type Entry,type Face,type Offset} from "./interior-layout";
import "./outfit.css";
import "./interior.css";

export type ApplyInside=(entries:Entry[],fixing:Fixing,focus?:string)=>Promise<void>;
type Props={
  initial:Spec;records:PriceRecord[];close:()=>void;start?:PriceRecord;sheet?:Sheet;
  apply?:ApplyInside;positionOnly?:boolean;current?:Mount;assembly?:Mount[];
};
const faces=Object.keys(faceNames) as Face[];
const railCode=(len:number)=>Object.keys(rails).find(code=>rails[code]===len);
const errorText=(e:unknown)=>e instanceof Error?e.message:"柜内安装暂不可用";
type State={entries:Entry[];active:string};

export function InteriorStudio(props:Props){
  const [spec,setSpec]=useState<Spec>(()=>{
    if(props.sheet)return props.initial;
    const length=rails[props.start?.code??""];
    return {...presets[props.initial.model],hinge:props.initial.hinge,frameGauge:1.5,
      depth:length?length+23:300};
  });
  const [link,setLink]=useState(props.sheet?.linkage);
  const [error,fail]=useState("");
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    if(props.sheet)return;
    const ctrl=new AbortController();
    fail("");setLink(undefined);
    materialRequest<Sheet>("bom",{document:crypto.randomUUID(),revision:0,units:1,steps:[],
      spec:{...spec,door:spec.model==="AE-101"?"single":"double",material:"steel",baseHeight:0,thickness:1.5}
    },ctrl.signal).then(data=>{
      if(!data.linkage)throw new Error("未找到柜型安装规则");
      if(!ctrl.signal.aborted)setLink(data.linkage);
    }).catch(e=>{if(!ctrl.signal.aborted)fail(errorText(e));});
    return ()=>ctrl.abort();
  },[spec.model,attempt]);
  if(!link)return <Dialog open onOpenChange={v=>{if(!v)props.close();}}>
    <DialogContent className="arc-workbench-theme" title="柜内安装" closeLabel="返回">
      <p role="status">{error||"正在读取安装位置…"}</p>
      {error&&<button type="button" onClick={()=>retry(v=>v+1)}>重试</button>}
    </DialogContent></Dialog>;
  return <Editor {...props} key={spec.model} spec={spec} defaults={link} setSpec={next=>{
    if(next.model!==spec.model)setLink(undefined);
    setSpec(next);
  }}/>;
}

function Editor({records,close,start,sheet,apply,positionOnly,current,assembly,spec,setSpec,defaults}:
  Props & {spec:Spec;defaults:Linkage;setSpec:(s:Spec)=>void}){
  const catalog=records.filter(m=>availableInside(m,spec));
  const material=(code:string)=>catalog.find(m=>m.code===code);
  const [base,setBase]=useState<Fixing>(sheet?.fixingPlan?.settings??defaults.settings.fixing??defaultFixing as Fixing);
  const id=useRef(0);
  const newId=()=>"in-"+(++id.current);
  const [state,update]=useState<State>(()=>{
    const entries:Entry[]=[];
    if(sheet){
      for(const p of sheet.fixingPlan?.interior?.parts??[]){
        entries.push({id:trialId(p.item,p.index),code:p.code,position:p.position});
      }
    }else{
      const example=railCode(zone(spec,"left").recommended);
      const codes=start?[start.code]:[example,kit.lamp,kit.strip];
      for(const code of codes)if(code&&material(code)){
        const preset=base.interior?.[code];
        const samplePair=!start&&rails[code]&&!preset?.length;
        const count=preset?.length||(samplePair?2:1);
        for(let i=0;i<count;i++){
          const position={...(preset?.[i]??defaultPosition(code,i,spec))};
          if(samplePair)position.pair=1;
          entries.push({id:newId(),code,position});
        }
      }
    }
    for(const e of entries)if(e.position.pair&&entries.filter(o=>e.code===o.code&&o.position.pair===e.position.pair).length!==2)
      e.position={...e.position,pair:0};
    return {entries,active:entries.find(e=>e.id===current?.id)?.id??entries[0]?.id??""};
  });
  const {entries,active}=state;
  const history=useRef<State[]>([]);
  const dragging=useRef(false);
  const [baseline,reset]=useState(entries);
  const dirty=JSON.stringify(baseline)!==JSON.stringify(entries);
  const positions=settingsFor(entries,base.interior,sheet?undefined:baseline);
  const changed=Object.keys(positions).filter(code=>positions[code]!==base.interior?.[code]);
  const [version,setVersion]=useState(defaults.revision);
  const [flat,setFlat]=useState(false);
  const [emptyFace,chooseFace]=useState<Face>();
  const [note,say]=useState("");
  const [busy,pending]=useState(false);
  const [error,fail]=useState("");
  const plan=planInside(spec,entries,sheet?.fixingPlan);
  const mounts=plan.parts.flatMap(p=>{
    const m=material(p.code);
    return m?[insideMount(p,m,p.item)]:[];
  });
  const others=assembly?.filter(m=>!m.interior).map(m=>m.inner||m.crossbar?{...m}:m)??[];
  if(others.length)checkDoorClearance([...mounts,...others],spec);
  const {assets,errors,reload}=useAssemblyMeshes(mounts);
  const missing=mounts.length!==entries.length;
  const problem=mounts.find(m=>m.issue);
  const loadError=Object.values(errors)[0];
  const loading=!loadError&&mounts.some(m=>!assets[m.material.id]);
  const selected=mounts.find(m=>m.id===active);
  const part=selected?.interior;
  const face=part?.position.face??emptyFace??"left";
  const limits=plan.zones[face];
  const allRails=Object.keys(rails).filter(code=>material(code));
  const longest=allRails.find(code=>rails[code]===limits.recommended);
  const isRail=!!part&&!!rails[part.code];
  const activePair=part?.position.pair;
  const editable=!sheet||!!apply;
  const allowParts=editable&&!positionOnly;
  const tools=editable&&!busy;
  const entryCode=part?.code??"";
  const count=entries.filter(e=>e.code===entryCode).length;
  const canLeave=()=>!dirty||window.confirm("放弃这次柜内安装调整？");
  const back=()=>{if(!busy&&canLeave())close();};
  function select(key:string){
    update(prev=>({...prev,active:key}));say("");fail("");
  }
  function commit(list:Entry[],key:string,message="",drag=false){
    if(!tools)return;
    if(!drag||!dragging.current)history.current=[...history.current.slice(-29),state];
    dragging.current=drag;
    update({entries:list,active:key});say(message);fail("");
  }
  function undo(){
    const prior=history.current.pop();
    if(!prior)return;
    dragging.current=false;update(prior);say("已撤销");fail("");
  }
  function move(id:string,pos:Offset){
    commit(setPosition(entries,id,pos),id);
  }
  function switchFace(next:Face){
    if(!part){chooseFace(next);return;}
    if(next===face||!tools)return;
    const mate=activePair&&side(next)&&entries.find(e=>e.code===part.code&&e.position.pair===activePair&&e.position.face===next);
    if(mate){select(mate.id);return;}
    move(active,{face:next,across:side(face)===side(next)?part.position.across:0,along:part.position.along,pair:0});
  }
  function drag(m:Mount,a:number,b:number,snap:boolean){
    const current=plan.parts.find(p=>p.item===m.id);
    if(!current)return;
    const result=snapPosition(current,plan,a,b,snap);
    commit(setPosition(entries,m.id,result.position),m.id,result.hint,true);
  }
  function add(code:string,copy=false){
    const qty=entries.filter(e=>e.code===code).length;
    if(qty>=12){fail("同款每台最多 12 件");return;}
    const next=newId();
    const origin=copy&&part?part.position:base.interior?.[code]?.[qty]??defaultPosition(code,qty,spec);
    const pos={...origin,pair:0};
    if(!copy&&(rails[code]&&(!!part||!base.interior?.[code]?.[qty])||!part&&emptyFace))pos.face=face;
    const choices:Offset[]=[];
    const offsets=[0,50,-50,100,-100,150,-150,200,-200,250,-250,300,-300];
    for(const shift of offsets)choices.push(rails[code]?{...pos,across:pos.across+shift}:{...pos,along:pos.along+shift});
    // Newly added pieces may look for a free slot. Never shift an existing piece on resize.
    const raw=material(code);
    const candidate=choices.find(position=>{
      const p=planInside(spec,[...entries,{id:next,code,position}],sheet?.fixingPlan).parts.at(-1);
      if(!p||p.issue||!raw)return false;
      const trial=insideMount(p,raw,next);
      if(others.length)checkDoorClearance([trial,...others],spec);
      return !trial.issue;
    });
    if(copy&&!candidate){fail("没有可复制的空位，请调整位置或换面");return;}
    commit([...entries,{id:next,code,position:candidate??pos}],next,
      !copy&&candidate&&candidate!==choices[0]?"已避让，放在相邻空位":"");
  }
  function swap(code:string){
    if(!part||code===part.code||!material(code))return;
    const change=(e:Entry)=>e.id===active||!!activePair&&e.code===part.code&&e.position.pair===activePair;
    if(entries.filter(e=>e.code===code||change(e)).length>12){fail("同款每台最多 12 件");return;}
    if(!window.confirm("将"+(activePair?"左右两根":"当前")+" "+rails[part.code]+" mm 扩展轨换为 "+rails[code]+" mm？"+(sheet?"清单将按新物料核价。":"")))return;
    const pair=activePair?freePair(code):0;
    const along=Math.abs(part.position.along)*2+rails[code]<=limits.clear?part.position.along:0;
    commit(entries.map(e=>change(e)?{...e,code,position:{...e.position,along,pair}}:e),active,"已更换为 "+rails[code]+" mm");
  }
  function freePair(code:string){
    return Array.from({length:12},(_,i)=>i+1).find(i=>!entries.some(e=>e.code===code&&e.position.pair===i))!;
  }
  function mirrorPart(){
    if(!part||!side(face))return;
    if(activePair){move(active,{...part.position,pair:0});return;}
    const peer=entries.find(e=>e.code===part.code&&!e.position.pair&&e.position.face===mirror(face)&&
      e.position.across===part.position.across&&e.position.along===part.position.along);
    if(!peer&&(count>=12||positionOnly)){fail(positionOnly?"请在工程中先加一件并对齐另一侧":"同款每台最多 12 件");return;}
    const pair=freePair(part.code);
    const next=entries.map(e=>e.id===active||e===peer?{...e,position:{...e.position,pair}}:e);
    if(!peer)next.push({id:newId(),code:part.code,position:{...part.position,face:mirror(face),pair}});
    commit(next,active,"左右同步移动");
  }
  function drop(){
    const left=removeEntry(entries,active);
    const ix=entries.findIndex(e=>e.id===active);
    chooseFace(face);
    commit(left,left[Math.min(ix,left.length-1)]?.id??"","已移除，可撤销");
  }
  async function save(){
    if(busy||!dirty||problem||missing||loading||loadError)return;
    const fixing:Fixing={...base,interior:positions};
    if(!sheet&&(!changed.length||!window.confirm("保存 "+spec.model+" 的默认位置？\n"+changed.map(insideName).join("、")+"\n不会改变标配、选料或价格。")))return;
    pending(true);fail("");
    try{
      if(apply){
        await apply(entries,fixing,part&&selected?trialId(selected.material.id,part.index):undefined);
        close();return;
      }
      const res=await materialRequest<{revision:number}>("linkage",{action:"linkage",model:spec.model,
        revision:version,settings:{...defaults.settings,fixing}});
      setVersion(res.revision);setBase(fixing);reset(entries);history.current=[];
      say("已保存位置 · V"+res.revision);window.dispatchEvent(new Event("nodo-materials-changed"));
    }catch(e){fail(errorText(e));}finally{pending(false);}
  }
  const alert=error||loadError||(missing?"已选物料不适用或模型版次不符，请在清单核对":"");
  const tile=(name:string,code?:string)=>{
    const m=code?material(code):undefined;
    return <button type="button" key={name} aria-label={"添加"+name} title={m?"添加"+name:"当前安装面无合适规格"}
      disabled={!m||busy} onClick={()=>code&&add(code)}>
      {m?.imageUrl?<img src={assetUrl(m.imageUrl)} alt=""/>:<Plus/>}
      <span><Plus/>{name}</span>
    </button>;
  };
  return <Dialog open onOpenChange={value=>{if(!value)back();}}>
    <DialogContent className="arc-workbench-theme fit-dialog" title="柜内安装" closeLabel="关闭柜内安装">
      <div className="fit-layout outfit-layout inside-layout">
        <section className="fit-main" inert={busy}>
          <CabinetBar spec={spec} update={sheet?undefined:s=>{
            if(s.model!==spec.model&&!canLeave())return;
            setSpec(s);say("");fail("");
          }}/>
          <div className="fit-work" onPointerDownCapture={()=>{dragging.current=false;}}
            onKeyDownCapture={()=>{dragging.current=false;}}>
            <FittingStage spec={spec} mounts={mounts} assets={assets} selected={selected}
              select={select} open={false} setOpen={()=>{}} compact automatic
              insideView={{face,flat,plan}} onFlat={setFlat} onInside={tools?drag:undefined}
              onFace={v=>{if(faces.includes(v as Face))switchFace(v as Face);}}/>
            <div className="inside-chip">{faceNames[face]} · {isRail?"轨长":"净深"} <strong>{isRail?rails[entryCode]:limits.clear}</strong> mm</div>
            {loading&&<div className="fit-wait" role="status">正在装配…</div>}
            <span className="fit-hint"><Move/>{!editable?(flat?"拖动画面 · 滚轮缩放":"拖动旋转 · 滚轮缩放"):!entries.length?"选择安装面，再添加物料":
              note||"拖动零件 · Alt 取消吸附 · 方向键微调"}</span>
          </div>
          <div className="inside-items" role="group" aria-label="柜内已装件">
            <strong>已装 {entries.length}</strong>
            <div>{mounts.map(m=>{
              const f=m.interior!.position.face;
              return <button key={m.id} type="button" aria-pressed={m.id===active} data-issue={!!m.issue||undefined}
                ref={el=>{if(el&&m.id===active&&el.parentElement){
                  const box=el.parentElement; if(el.offsetLeft<box.scrollLeft||el.offsetLeft+el.clientWidth>box.scrollLeft+box.clientWidth)
                    box.scrollLeft=el.offsetLeft-8;
                }}} onClick={()=>select(m.id)}>{m.issue&&<span aria-hidden="true">!</span>}{insideName(m.material.code)} · {faceNames[f]}</button>;
            })}{!entries.length&&<small>还没有柜内件</small>}</div>
            {editable&&<button type="button" disabled={!history.current.length} onClick={undo} aria-label="撤销柜内调整"><Undo2/>撤销</button>}
          </div>
        </section>
        <aside className="fit-side">
          <div className="fit-controls" inert={busy}>
            {allowParts&&<div className="inside-add">
              <div className="outfit-title"><strong>添加物料</strong></div>
              <div className="outfit-tiles">{tile("安装条",kit.strip)}{tile("扩展轨",longest)}{tile("灯支架",kit.lamp)}</div>
            </div>}
            <div className="outfit-title"><strong>{part?insideName(part.code):"安装面"}</strong>
              {part&&tools&&<button type="button" onClick={()=>move(active,{...part.position,across:0,along:0})}><RotateCcw/>居中</button>}
            </div>
            <div className="outfit-faces" role="group" aria-label="柜内安装面">
              {faces.map(f=><button key={f} type="button" aria-pressed={face===f}
                disabled={!!part&&!tools} onClick={()=>switchFace(f)}>{faceNames[f]}</button>)}
            </div>
            {(isRail||!part)&&<div className="inside-recommend">
              <div><span>{longest?"推荐 "+rails[longest]+" mm":"无可用规格"}</span>
                {isRail&&longest&&entryCode!==longest&&allowParts&&<button type="button" onClick={()=>swap(longest)}>换为推荐</button>}
              </div>
              {isRail&&<div className="outfit-faces" role="group" aria-label="扩展轨长度">
                {Object.keys(rails).map(code=><button key={code} type="button"
                  aria-pressed={code===entryCode} disabled={code!==longest||!material(code)||!allowParts}
                  onClick={()=>swap(code)}>{rails[code]}</button>)}
              </div>}
            </div>}
            {part&&<div className="outfit-detail">
              <label className="outfit-number">{side(face)?"中心距柜底":"中心距左边"}
                {tools?<Value key={active+"u"} label={side(face)?"中心距柜底":"中心距左边"} value={part.u} min={0}
                  max={side(face)?spec.height:spec.width} change={u=>move(active,{...part.position,across:mm(u-mid(limits))})}/>:<b>{part.u}</b>}mm</label>
              <label className="outfit-number">中心距柜前
                {tools&&!isRail?<Value key={active+"y"} label="中心距柜前" value={part.y} min={0} max={spec.depth}
                  change={y=>move(active,{...part.position,along:mm(y-depthMid(limits))})}/>:<b>{part.y}</b>}mm</label>
              <div className="inside-fasten"><i/>{part.code===kit.lamp?"固定点距 367 mm · 焊钉待核":isRail?
                "夹紧端朝门 · 孔距 25 mm":"长圆孔距 461 mm · 不开新孔"}</div>
              {tools&&<div className="inside-tools">
                {side(face)&&<button type="button" aria-pressed={!!activePair} onClick={mirrorPart}>
                  <FlipHorizontal2/>{activePair?"解除对称":"左右对称"}</button>}
                {allowParts&&<>
                  <button type="button" onClick={()=>add(part.code,true)}><Copy/>复制</button>
                  <button type="button" onClick={drop}><Trash2/>删除</button>
                </>}
              </div>}
            </div>}
          </div>
          <div className="fit-actions">
            {alert?<span className="fit-warning" role="alert">{alert}{loadError&&<button type="button" onClick={()=>{reload();fail("");}}>重试</button>}</span>
              :problem?<button type="button" className="inside-issue" disabled={busy} onClick={()=>select(problem.id)}>
                {problem.id===active?"":insideName(problem.material.code)+" · "+faceNames[problem.interior!.position.face]+" · "}{problem.issue}</button>
              :<span className="fix-note" role="status">{note.startsWith("已保存")?note:!editable?"此版本仅查看":
                sheet?(positionOnly?"仅调整本工程位置":"按每台用量更新清单"):dirty?"试装中 · 未保存":"试装不会改变清单"}</span>}
            {editable&&problem&&sheet&&<button type="button" className="core-go" disabled={busy} onClick={()=>{
              const hit=avoidInside(spec,entries,sheet,entries.findIndex(e=>e.id===problem.id),[...mounts,...others]);
              if(hit)commit(hit.next,problem.id,hit.label);else fail("当前面未找到空位，请换面或更换规格");
            }}>自动避让</button>}
            <div><button type="button" onClick={back} disabled={busy}>{dirty?"取消":"返回"}</button>
              {editable&&<button type="button" className="fit-primary" onClick={save}
                disabled={!dirty||busy||!!loadError||!!problem||loading||missing||(!sheet&&!changed.length)}>
                <Check/>{busy?"正在应用…":sheet?(positionOnly?"应用到工程":"应用到清单"):"保存默认位置"}</button>}</div>
          </div>
        </aside>
      </div>
    </DialogContent>
  </Dialog>;
}

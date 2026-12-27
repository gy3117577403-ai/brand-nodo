import {useState,useEffect,useRef} from "react";
import {ArrowLeft,ArrowRight,Box,Check,ChevronRight,CircleDot,Copy,Cylinder,FileUp,FlipVertical2,Focus,Layers,MoveUpRight,RotateCw,ScanLine,Settings2,Upload} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import {modelKinds,materialRequest,loadPrices,assetUrl,priceLabels,PriceRequestError,type ModelKind,type PriceRecord} from "./price-library-api";
import {type Model,type Size,type Rule,type Spec,presets,round,dimensions,dimLabels,flip} from "./fitting-layout";
import {surfaces,templates,solveMount,type Datum,type Surface,mountingFace,cabinetProfile} from "./datum-layout";
import {mm,geometry,solid,readModelFile,adopt,ends,contact,centerRule,type Geometry} from "./definition-mesh";
import {DefinitionStage} from "./definition-stage";
import {modelName,type ModelMatch} from "./model-audit";
import {trialPartPreview} from "./trial-part-preview";
import "./definition-studio.css";

type Props={kind:ModelKind; item?:PriceRecord; close:()=>void; saved:(s:string)=>void};
type ModelCheck={modelConflicts:ModelMatch[];modelTicket?:string};
const models=Object.keys(presets) as Model[];
const blank:Datum={mode:"fixed",surface:"door",pin:[0,0,0],normal:[0,0,1],offset:0,pitch:0,twist:0,diameter:18,bore:18.5,depth:8};
const icons={fixed:Layers,through:ScanLine,axis:CircleDot,pair:MoveUpRight};

const escapeError=(e:unknown)=>e instanceof Error?e.message:"操作未完成，请重试。";
const show=(v:number)=>Number(v.toFixed(3));
const span=(d:Datum)=>d.end?mm(Math.hypot(...d.pin.map((x,i)=>x-d.end![i]))):0;
const steps=["选择模型","定义基准","柜体试装"];
const onPanel=(r:Rule,s:Surface):Rule=>({...r,side:s==="mount"?"outside":r.side,
  ...(s!=="door"&&["hinge","latch"].includes(r.across)?{across:"center",x:0}:{})});
const keyAxes=[0,1,2];
const withValue=(src:Size,i:number,n:number)=>src.map((v,j)=>j===i?n:v) as Size;
const placeholder=(format:string)=>format==="block"||format==="cylinder";
function Numeric({label,value,unit="",min=-10000,max=10000,onChange}:{label:string;value:number;unit?:string;min?:number;max?:number;onChange:(v:number)=>void}){
  const [raw,set]=useState<string>();
  return <label className="df-num"><span>{label}</span><div><input aria-label={label} type="number" min={min} max={max} step="any"
    value={raw??value} onChange={e=>{
      const v=e.target.value,n=Number(v);set(v);if(v&&Number.isFinite(n)&&n>=min&&n<=max)onChange(n);
    }} onBlur={()=>set(undefined)} onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}/>{unit&&<small>{unit}</small>}</div></label>;
}
function AxisInput({normal,onChange}:{normal:Size;onChange:(n:Size)=>void}){
  const [next,write]=useState(normal);
  useEffect(()=>write(normal),[normal]);
  const length=Math.hypot(...next);
  return <details><summary>轴线方向 · {normal.map(show).join("，")}</summary>
    <div className="df-row">{keyAxes.map(i=><Numeric key={i} label={"方向 "+"XYZ"[i]} value={next[i]} onChange={v=>write(withValue(next,i,v))}/>)}</div>
    <button style={{marginTop:8,width:"100%"}} disabled={length<.0001} onClick={()=>onChange(next.map(x=>mm(x/length)) as Size)}>应用轴向</button>
  </details>;
}
function Anchor({rule:r,surface,change}:{rule:Rule;surface:Surface;change:(p:Partial<Rule>)=>void}){
  const side=surface==="left"||surface==="right",flat=surface==="top"||surface==="bottom";
  const x:Record<string,string>={center:"水平居中",left:side?"距前沿":"距左侧",right:side?"距后沿":"距右侧",ratio:"按宽度比例"};
  if(surface==="door")Object.assign(x,{hinge:"距铰链边",latch:"距锁边"});
  const y={center:flat?"进深居中":"垂直居中",bottom:flat?"距前沿":"距底部",top:flat?"距后沿":"距顶部",ratio:flat?"按进深比例":"按高度比例"};
  return <div className="df-anchor">{(["x","y"] as const).map((k,i)=>{
    const field=i?"vertical":"across",value=r[field],ratio=value==="ratio";
    return <div className="df-row" key={k}>
      <select aria-label={i?"纵向基准":"横向基准"} value={value} onChange={e=>change({[field]:e.target.value,[k]:e.target.value==="ratio"?50:e.target.value==="center"?0:50})}>
        {Object.entries(i?y:x).map(([key,label])=><option value={key} key={key}>{label}</option>)}</select>
      <Numeric label={i?"纵向偏移":"横向偏移"} value={r[k]} unit={ratio?"%":"mm"} min={ratio?0:-10000} max={ratio?100:10000} onChange={n=>change({[k]:n})}/>
    </div>})}</div>;
}
function similarParts(items:PriceRecord[],code:string,name:string,spec:string){
  const key=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/[×*]/g,"x").replace(/\s/g,"");
  const id=key(code),title=key(name),size=key(spec);
  return items.filter(p=>id&&[p.code,p.modelCode].some(c=>key(c||"")===id)
    ||title&&key(p.name)===title&&(!size||key(p.specification).includes(size)||size.includes(key(p.specification))));
}
export function DefinitionStudio({item,kind,close,saved}:Props){
  const clone=!!item&&(item.selectable===false||item.measure!=="piece"||item.previewKind==="jk"||
    item.previewKind==="gd60"||!!item.meshUrl&&!item.customModel&&!(item.fitting?.revision&&item.fitting.template==="panel"));
  const original=clone?undefined:item,fit=item?.fitting,source=fit?.datum;
  const [step,go]=useState(0),[g,setG]=useState<Geometry>(),[format,setFormat]=useState(item?.modelFormat??"json"),[replace,setReplace]=useState(false);
  const input=useRef<HTMLInputElement>(null),pane=useRef<HTMLElement>(null);
  const [stock,setStock]=useState(kind),[name,setName]=useState(item?.name??""),[code,setCode]=useState(original?.code??""),[specification,setDescription]=useState(item?.specification??"");
  const [d,set]=useState<Datum>({...blank,...source}),[snap,setSnap]=useState("center"),[point,choose]=useState<"pin"|"end">("pin");
  const [model,select]=useState<Model>((source?!fit?.rules["AE-101"]:original?.targets?.includes("AE-202")&&!original.targets.includes("AE-101"))?"AE-202":"AE-101");
  const [specs,resize]=useState<Record<Model,Spec>>(()=>Object.fromEntries(models.map(m=>[m,{...presets[m],frameGauge:1.5}])) as Record<Model,Spec>);
  const [rules,apply]=useState<Record<Model,Rule>>(()=>({"AE-101":source&&fit?.rules["AE-101"]||centerRule(),"AE-202":source&&fit?.rules["AE-202"]||centerRule()}));
  const [targets,scope]=useState<Model[]>(()=>{
    const ready=models.filter(m=>source?fit?.rules[m]:original?.targets?.includes(m));
    return ready.length?ready:models;
  });
  const [shape,size]=useState<Size>([80,50,25]),[count,copies]=useState(1),[opened,open]=useState(false);
  const [inventory,options]=useState<PriceRecord[]>([]),[loading,busy]=useState(item?.meshUrl?"读取模型…":""),[problem,warn]=useState(""),[hint,say]=useState("");
  const catalog=inventory.filter(m=>m.fitting?.datum&&m.fitting.bounds);
  const similar=!original?similarParts(inventory,code,name,specification):[];
  const [dirty,mark]=useState(false),[confirm,ask]=useState(false),[fileName,fileLabel]=useState(""),[scale,scaleBy]=useState(1);
  const [check,report]=useState<ModelCheck>({modelConflicts:[]});
  const [shared,acknowledge]=useState(false);
  const needsCheck=!!check.modelConflicts.length&&!shared;
  const abort=useRef(new AbortController());
  const spec=specs[model],r=rules[model],pair=d.mode==="pair",door=d.surface==="door",multiple=cabinetProfile(spec).leaves>1;
  const current=point==="end"&&pair&&d.end?d.end:d.pin;
  const currentRule=pair&&point==="end"&&d.to?d.to:r;
  const title=clone?"另存新件":original?"装配定义":"新增模型";
  const result=g&&solveMount(spec,d,r,g.bounds),dist=span(d);
  const lengthInfo=pair&&result?"原长 "+show(dist)+" · 点距 "+show(result.span??0)+" mm":"";
  const trialRule=(i:number)=>i%2&&multiple&&door?{...r,face:flip(r.face)}:r;
  let warning=result?.issue??"";
  if(g&&count>1){
    for(let i=1;i<count;i++){
      const next=solveMount(spec,d,trialRule(i),g.bounds,i);
      warning||=next.issue;
      if((!multiple||!door||i%2===0)&&result&&next.rect[0]<result.rect[2]&&next.rect[2]>result.rect[0])warning||="重复件位置重叠，请调整间距";
    }
  }
  useEffect(()=>{
    const controller=abort.current=new AbortController(),{signal}=controller;
    Promise.all(modelKinds.map(k=>loadPrices(k,undefined,signal))).then(lists=>{
      if(!signal.aborted)options(lists.flatMap(l=>l.items));
    }).catch(()=>{if(!signal.aborted)say("未能载入模板及查重资料，仍可手动定义。");});
    if(item?.meshUrl)fetch(assetUrl(item.meshUrl),{signal}).then(res=>{if(!res.ok)throw Error("原版网格不可用，请重新导入。");return res.json();})
      .then(async data=>{
        if(signal.aborted)return;
        const mesh=geometry((clone?trialPartPreview(data,item):data).parts);
        const audit=clone&&!placeholder(format)?await compare(mesh,signal):undefined;
        if(signal.aborted)return;
        if(audit)report(audit);
        setG(mesh);if(!source)set({...blank,...contact(mesh)});size(mesh.size);
      })
      .catch(e=>{if(!signal.aborted)warn(escapeError(e));}).finally(()=>{if(!signal.aborted)busy("");});
    return ()=>controller.abort();
  },[]);
  function touch(){mark(true);warn("");ask(false);say("");}
  function patch(p:Partial<Datum>){touch();set({...d,...p});}
  function change(p:Partial<Rule>){
    touch();
    if(point==="end"&&pair&&d.to)set({...d,to:{...d.to,...p}});
    else apply({...rules,[model]:{...r,...p}});
  }
  async function compare(next:Geometry, signal:AbortSignal, modelTicket?:string){
    return materialRequest<ModelCheck>("model-convert",{
      id:original?.id,geometry:{vertices:next.vertices,triangles:next.triangles},format,modelTicket
    },signal);
  }
  function attach(next:Geometry,type:string,audit?:ModelCheck){
    report({modelConflicts:audit?.modelConflicts??[],modelTicket:audit?.modelTicket});
    acknowledge(false);
    touch();setReplace(true);setFormat(type);setG(next);size(next.size);choose("pin");scaleBy(1);
    if(g){
      set(adopt(d,g.bounds,next));
      say("沿用原安装位置，基准已按外形映射，请复核贴合方向。");
    }else set({...d,...contact(next)});
  }
  async function upload(file?:File){
    if(!file||loading)return;
    if(file.size>24*1024*1024){warn("请导入 24 MB 内的模型。");return;}
    const type=file.name.split(".").pop()!.toLowerCase();
    busy("转换三维模型…");warn("");
    try{
      const data=await materialRequest<Geometry&ModelCheck>("model-convert",{id:original?.id,format:type,file:await readModelFile(file)},abort.current.signal);
      attach(data,type,data);fileLabel(file.name);
      if(data.modelConflicts?.length)pane.current?.scrollTo(0,0);
      if(!name)setName(file.name.replace(/\.[^.]+$/,"").slice(0,80));
    }catch(e){warn(escapeError(e));}finally{busy("");}
  }
  async function rescale(next:number){
    if(!g||loading)return;
    const result=geometry([{vertices:g.vertices.map(p=>p.map(v=>mm(v*next/scale))),triangles:g.triangles}]);
    if(Math.min(...result.size)<.001){warn("缩放后厚度不足，请重新选择单位。");return;}
    busy("核对模型…");warn("");
    try{
      const audit=await compare(result,abort.current.signal);
      attach(result,format,audit);scaleBy(next);
      if(audit.modelConflicts.length)pane.current?.scrollTo(0,0);
    }catch(e){warn(escapeError(e));}finally{busy("");}
  }
  function useShape(type:string,dims:Size=shape){
    attach(solid(type,dims),type);fileLabel("");
    if(type===format&&placeholder(type))say("");
  }
  function configure(mode:Datum["mode"]){
    if(!g)return;
    choose("pin");
    if(mode==="pair"){
      const ab=ends(g),length=span({...d,...ab});
      patch({mode,...ab,to:{...centerRule(),y:show(length/2)}});
      apply({...rules,...Object.fromEntries(models.map(m=>[m,{...rules[m],vertical:"center",y:-show(length/2)}]))});
      setSnap("point");
    }else{patch({mode,...(pair?contact(g):{})});setSnap("center");}
  }
  function copy(id:string){
    const prev=catalog.find(m=>m.id===id)?.fitting;
    if(!g||!prev?.datum||!prev.bounds)return;
    touch();choose("pin");set(adopt(prev.datum,prev.bounds,g));
    apply({"AE-101":prev.rules["AE-101"]??centerRule(),"AE-202":prev.rules["AE-202"]??centerRule()});
    const keys=models.filter(m=>prev.rules[m]);scope(keys);select(keys[0]);
    say("已套用定位规则，请在新件上核对基准。");
  }
  function move(x:number,y:number){
    const {width,height}=mountingFace(spec,d.surface);
    const hand=multiple?r.face:spec.hinge;
    const anchor=currentRule.across==="hinge"?hand:currentRule.across==="latch"?flip(hand):currentRule.across;
    const to=(u:number,m:string,l:number)=>show(m==="ratio"?u*100/l:m==="center"?u-l/2:m==="top"||m==="right"?l-u:u);
    change({x:to(x,anchor,width),y:to(y,currentRule.vertical,height)});
  }
  function changeSurface(surface:Surface){
    patch({surface,to:d.to&&onPanel(d.to,surface)});choose("pin");
    apply({"AE-101":onPanel(rules["AE-101"],surface),"AE-202":onPanel(rules["AE-202"],surface)});
    open(surface!=="door"||r.side==="inside");
  }
  function navigate(i:number){
    if(!g||loading)return;
    if(i>1&&pair&&!dist){warn("请选取两个不同的连接点。");return;}
    warn("");ask(false);choose("pin");go(i);pane.current?.scrollTo(0,0);
    if(i===2)open(!door||r.side==="inside");
  }
  async function submit(){
    if(loading||!g)return;
    if(needsCheck){pane.current?.scrollTo(0,0);return;}
    if(!name.trim()||!code.trim()){go(0);warn("请填写物料名称和独立图号。");return;}
    if(!targets.length){warn("请至少选择一种适用柜型。");return;}
    busy("保存装配定义…");warn("");
    try{
      const res=await materialRequest<{revision:number;version:number;name:string}>("model-mount",{
        ...(original?{id:original.id,version:original.version,revision:original.fitting?.revision??0,priceRevision:original.revision}:{}),
        kind:stock,code,name,specification:specification.trim()||g.size.map(show).join(" × ")+" mm",
        ...(!original||replace?{geometry:{vertices:g.vertices,triangles:g.triangles},format}:{}),
        modelTicket:check.modelTicket,confirmedModelIds:shared?check.modelConflicts.map(row=>row.id):undefined,
        datum:d,rules:Object.fromEntries(targets.map(m=>[m,rules[m]]))
      });
      window.dispatchEvent(new Event("nodo-materials-changed"));
      saved(res.name+" · 模型 V"+res.version+" · 装配规则 V"+res.revision+(original?" · 价格已保留":" · 待定价"));
    }catch(e){
      warn(escapeError(e));
      if(e instanceof PriceRequestError&&e.status===409&&e.message.includes("共用模型")){
        acknowledge(false);
        try{
          const next=await compare(g,abort.current.signal,check.modelTicket);
          report({...next,modelTicket:next.modelTicket??check.modelTicket});
          pane.current?.scrollTo(0,0);
        }catch(error){warn(escapeError(error));}
      }
    }finally{busy("");}
  }
  function leave(){if(loading)return;if(dirty&&!confirm){ask(true);return;}close();}
  const pinTabs=pair&&<div className="df-tabs">{(["pin","end"] as const).map((k,i)=><button key={k} aria-pressed={point===k} onClick={()=>choose(k)}>{i?"B 终点":"A 起点"}</button>)}</div>;
  const badge=placeholder(format)?"占位模型":format.toUpperCase();
  const uploadField=<input hidden ref={input} type="file" accept=".step,.stp,.sldprt,.stl,.obj,.json" onChange={e=>{upload(e.target.files?.[0]);e.target.value="";}}/>;
  return <Dialog open onOpenChange={next=>{if(!next)leave();}}>
    <DialogContent className="arc-workbench-theme fit-dialog df-dialog" title={title+(item?" · "+item.name:"")} closeLabel="关闭装配定义"
      onPointerDownOutside={e=>e.preventDefault()} onOpenAutoFocus={e=>e.preventDefault()}>
      <div className="df-layout">
        <nav aria-label="装配定义步骤">{steps.map((label,i)=><button key={label} aria-current={step===i?"step":undefined}
          disabled={!!loading||i>0&&!g} onClick={()=>navigate(i)}><span>{step>i?<Check/>:i+1}</span>{label}{i<2&&<ChevronRight/>}</button>)}</nav>
        <section className="df-stage" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!step)upload(e.dataTransfer.files[0]);}}>
          {uploadField}
          {g&&<>
            <DefinitionStage {...{g,d,step,spec,opened,rule:r,snap,point,count,move}}
              pick={(p,n)=>patch(pair?{[point]:p}:{pin:p,normal:n})}/>
            <div className="df-stamp"><b>{step===2?model:badge}</b>{step===2?dimensions.map(k=>spec[k]).join(" × "):g.size.map(show).join(" × ")} mm</div>
            {step===2&&<button className="df-open" onClick={()=>open(!opened)}>{opened?"关门":"开门"}</button>}
            <div className="df-tip">{!step?"拖动旋转 · 滚轮缩放":step===1?
              (pair?"在模型上选取 "+(point==="pin"?"A 起点":"B 终点"):"点击贴合面 · 紫点为基准，绿箭头为伸出方向"):
              "点选"+surfaces[d.surface]+"移动"+(pair?point==="pin"?"起点":"终点":"零件")+" · 拖动旋转"}</div>
          </>}
          {!g&&!loading&&<button className="df-drop" onClick={()=>input.current?.click()}><FileUp/>
            <strong>把零件拖到这里</strong><span>或点击选择本机文件</span><small>STEP · SLDPRT · STL · OBJ · NODO 网格</small></button>}
          {loading&&<div className="df-busy" role="status"><progress/>{loading}</div>}
        </section>
        <aside className="df-pane" ref={pane}>
          {!!check.modelConflicts.length&&<div className="df-info df-conflict">
            <strong role="status">与 {check.modelConflicts.length} 个型号共用模型</strong>
            <div>{check.modelConflicts.map(row=><small key={row.id}>{modelName(row)}</small>)}</div>
            <label><input type="checkbox" checked={shared} onChange={e=>acknowledge(e.target.checked)}/>已核对型号，确认共用</label>
          </div>}
          {step===0&&<>
            <h3><Box/>物料档案</h3>
            {clone&&<small>保留原件的专用联动与价格，使用新图号另存。</small>}
            {original?<div className="df-info"><strong>{original.code}</strong>
              <span>{original.specification} · {original.version?"模型 V"+original.version:"待补模型"}</span>
              {!!item?.modelHistory?.length&&<small>已留存 {item.modelHistory.map(v=>"V"+v.version).join("、")}</small>}</div>:
              <>
                <div className="df-tabs">{modelKinds.map(k=><button key={k} aria-pressed={stock===k} onClick={()=>{touch();setStock(k);}}>{priceLabels[k].replace("库","")}</button>)}</div>
                <label>名称<input placeholder="如 侧拉式门锁" maxLength={80} value={name} onChange={e=>{touch();setName(e.target.value);}}/></label>
                <label>图号 / 编码<input placeholder="独立编号" maxLength={80} value={code} onChange={e=>{touch();setCode(e.target.value);}}/></label>
                <label>规格<input placeholder="默认取模型外形尺寸" maxLength={160} value={specification} onChange={e=>{touch();setDescription(e.target.value);}}/></label>
                {similar.length>0&&<div className="df-info" role="status">
                  <strong>已有相近物料 · {similar.length} 项</strong>
                  {similar.slice(0,3).map(p=><small key={p.id}>{[priceLabels[p.kind],p.name,p.code,p.specification].filter(Boolean).join(" · ")}</small>)}
                  <small>请核对图号和规格。不同材质或规格可以分开建档。</small>
                </div>}
              </>}
            <hr/>
            <h3>三维模型</h3>
            <button className="df-upload" disabled={!!loading} onClick={()=>input.current?.click()}><Upload/>{g?"更换模型":"导入文件"}</button>
            {fileName&&<small>{fileName}</small>}
            {!g&&<small>支持 24 MB 内的文件。SLDPRT 需带显示网格。</small>}
            {g&&!placeholder(format)&&replace&&<label>原文件单位<select value={scale} disabled={!!loading} onChange={e=>void rescale(Number(e.target.value))}>
              <option value={1}>毫米 mm</option><option value={10}>厘米 cm</option><option value={25.4}>英寸 in</option><option value={1000}>米 m</option></select></label>}
            <div className="df-row">{(["block","cylinder"] as const).map((type,i)=><button key={type} disabled={!!loading} aria-pressed={format===type} onClick={()=>useShape(type)}>
              {i?<Cylinder/>:<Box/>}{i?"圆柱占位":"方块占位"}</button>)}</div>
            {placeholder(format)&&<>
              <div className="df-row">{keyAxes.filter(i=>i!==1||format==="block").map(i=><Numeric key={i} label={format==="cylinder"?i===0?"直径":"长度":["宽","高","厚"][i]} min={.01} value={shape[i]} onChange={n=>useShape(format,withValue(shape,i,n))}/>)}</div>
              <small>单位 mm · 占位仅用于试装，补原图后可换版。</small></>}
            {original&&replace&&<small>保存为新版本，原工程继续使用旧版。</small>}
          </>}
          {step===1&&g&&<>
            <h3><Settings2/>装配模板</h3>
            {!!catalog.length&&<label className="df-copy"><Copy/><select aria-label="套用已有规则" value="" onChange={e=>copy(e.target.value)}>
              <option value="">套用已有规则…</option>{catalog.map(c=><option key={c.id} value={c.id}>{c.name} · {c.code}</option>)}</select></label>}
            <div className="df-four">{(Object.keys(templates) as Datum["mode"][]).map(m=>{
              const Icon=icons[m];return <button key={m} aria-pressed={d.mode===m} onClick={()=>configure(m)}><Icon/>{templates[m]}</button>})}</div>
            <hr/>
            <h3><Focus/>{pair?"连接点":d.mode==="axis"?"轴心与轴向":d.mode==="through"?"穿入端中心":"贴合基准"}</h3>
            {pinTabs}
            <div className="df-tabs">{["center","point","vertex"].map((key,i)=><button key={key} aria-pressed={snap===key} onClick={()=>setSnap(key)}>{["投影中心","点选","吸附顶点"][i]}</button>)}</div>
            <div className="df-row" key={point}>{keyAxes.map(i=><Numeric key={i} min={-100000} max={100000} label={"XYZ"[i]} value={current[i]} onChange={n=>patch({[pair?point:"pin"]:withValue(current,i,n)})}/>)}</div>
            {pair?<div className="df-row"><small>端点距 {show(dist)} mm</small><button onClick={()=>configure("pair")}>按最长边重置</button></div>:
              <>
                <div className="df-row">
                  <select value={keyAxes.reduce((v,i)=>Math.abs(d.normal[i])===1?String(i*2+Number(d.normal[i]<0)):v,"")} aria-label="基准面" onChange={e=>{
                    const k=Number(e.target.value);patch(contact(g,k>>1,k%2?-1:1));}}>
                    <option value="" disabled>自选方向</option>
                    {["X−","X+","Y−","Y+","Z−","Z+"].map((v,i)=><option key={i} value={i}>{v} 面中心</option>)}
                  </select>
                  <button onClick={()=>patch({normal:d.normal.map(n=>-n) as Size})}><FlipVertical2/>反向</button>
                </div>
                {(d.mode==="axis"||d.mode==="through")&&<>
                  <AxisInput normal={d.normal} onChange={normal=>patch({normal})}/>
                  <div className="df-row">
                    <Numeric label="轴径" min={.1} max={3000} unit="mm" value={d.diameter!} onChange={diameter=>patch({diameter})}/>
                    <Numeric label="配合孔径" min={.1} max={3000} unit="mm" value={d.bore!} onChange={bore=>patch({bore})}/>
                  </div>
                  {d.mode==="through"&&<Numeric label="穿入深度" min={0} unit="mm" value={d.depth!} onChange={depth=>patch({depth})}/>}
                  <small>直径差 {show(d.bore!-d.diameter!)} mm · 仅核对配合，默认不开孔</small>
                </>}
              </>}
          </>}
          {step===2&&g&&<>
            <h3>适用柜型</h3>
            <div className="df-row">{models.map(m=><label className="df-check" key={m}>
              <input type="checkbox" checked={targets.includes(m)} onChange={e=>{
                touch();const items=e.target.checked?[...targets,m]:targets.filter(t=>t!==m);scope(items);
                if(e.target.checked)select(m);else if(items.length&&m===model)select(items[0]);
              }}/>{m}</label>)}</div>
            <div className="df-tabs">{models.map(m=><button key={m} aria-pressed={m===model} disabled={!targets.includes(m)} onClick={()=>{select(m);choose("pin");}}>{m} 试装</button>)}</div>
            <div className="df-row" key={model}>{dimensions.map(k=><Numeric key={k} min={k==="depth"?100:200} max={4000} label={dimLabels[k]} value={spec[k]} onChange={n=>resize({...specs,[model]:{...spec,[k]:n}})}/>)}</div>
            <hr/>
            <h3>安装位置 <small>{templates[d.mode]}</small></h3>
            <div className="df-row">
              <select aria-label="安装面" value={d.surface} onChange={e=>changeSurface(e.target.value as Surface)}>
                {Object.entries(surfaces).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
              {d.surface!=="mount"&&<select aria-label="安装侧" value={r.side} onChange={e=>{
                const side=e.target.value as Rule["side"];touch();apply({...rules,[model]:{...r,side}});open(side==="inside");}}>
                <option value="outside">外侧</option><option value="inside">内侧</option></select>}
              {door&&<select aria-label={multiple?"门扇":"试装门向"} value={multiple?r.face:spec.hinge} onChange={e=>{
                const hand=e.target.value as Rule["face"];
                if(multiple){touch();apply({...rules,[model]:{...r,face:hand}});}else resize({...specs,[model]:{...spec,hinge:hand}});
              }}><option value="left">{multiple?"左门":"左开"}</option><option value="right">{multiple?"右门":"右开"}</option></select>}
            </div>
            {pinTabs}
            <Anchor rule={currentRule} surface={d.surface} change={change}/>
            {pair&&<div className="df-info"><span>{lengthInfo}</span>
              <button onClick={()=>{
                const base=solveMount(spec,d,r,g.bounds),delta=d.to?solveMount(spec,d,d.to,g.bounds):base;
                const angle=Math.hypot(delta.y-base.y,delta.x-base.x)<.001?Math.PI/2:Math.atan2(delta.y-base.y,delta.x-base.x);
                patch({to:{...centerRule(),across:"left",vertical:"bottom",x:show(base.x+dist*Math.cos(angle)),y:show(base.y+dist*Math.sin(angle))}});
                choose("end");
              }}>按原长对齐终点</button></div>}
            <div className="df-row">
              <Numeric label="离面" unit="mm" value={d.offset} onChange={offset=>patch({offset})}/>
              <Numeric label="旋转" min={-360} max={360} unit="°" value={d.twist} onChange={twist=>patch({twist})}/>
              <button aria-label="旋转 90 度" onClick={()=>patch({twist:(d.twist+90)%360})}><RotateCw/>90°</button>
            </div>
            <details><summary>重复试装与间距</summary><div className="df-row">
              <Numeric label="预览数量" min={1} max={8} value={count} onChange={n=>copies(Math.floor(n))}/>
              <Numeric label="水平间距" unit="mm" value={d.pitch} onChange={pitch=>patch({pitch})}/></div>
              <small>保存间距，实际数量由工程选料决定。</small></details>
            {targets.length>1&&<button className="df-sync" onClick={()=>{
              touch();apply({"AE-101":r,"AE-202":r});say("已同步两种柜型的安装位置。");}}><Copy/>位置同步到另一柜型</button>}
          </>}
        </aside>
        <footer>
          {confirm?<><span>还有未保存的修改</span><Button variant="secondary" onClick={()=>ask(false)}>继续编辑</Button><Button onClick={close}>放弃修改</Button></>:<>
            <span role={problem||warning&&step>0?"alert":"status"}>{problem||(needsCheck?"请核对共用型号，或更换模型。":step>0&&warning?"待核 · "+warning:hint||(
              step===2?(pair?lengthInfo:surfaces[d.surface]+" · 仅试装，不加工"):step===1?"基准坐标使用 mm":original?"原价与历史工程保留":"新增物料单独定价"))}</span>
            {step>0&&<Button variant="secondary" disabled={!!loading} onClick={()=>navigate(step-1)}><ArrowLeft size={15}/>上一步</Button>}
            <Button disabled={!g||!!loading||step===2&&needsCheck} onClick={()=>step===2?submit():navigate(step+1)}>{step===2?<><Check size={16}/>{warning?"保存为待核":"保存定义"}</>:<>{steps[step+1]}<ArrowRight size={16}/></>}</Button>
          </>}
        </footer>
      </div>
    </DialogContent>
  </Dialog>;
}

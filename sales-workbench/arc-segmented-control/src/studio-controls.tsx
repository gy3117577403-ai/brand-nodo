import {useState,useEffect} from "react";
import {Plus,X,Check} from "lucide-react";
import {selectionMaterialOptions,selectionCoatingSpecifications,type DoorLockChoice,type InnerEquipment} from "./selection-api";
import {cabinetOptions} from "./selection-mount-material";
import {useAssembly} from "./quote-assembly-cache";
import {readChoices} from "./quote-color-field";
import {badge} from "./sales-gallery-source";
import {publicText} from "./sales-gallery";
import {colors,colorCode,doorName,fieldsOf,issue,metalName,pickPart,uid,type Context,type Cover,type Desk,
  type Lens,type Plan,type Site,type Zone} from "./sales-studio";
import {spaceReport,type Source} from "./studio-display";

type Editor={ctx:Context;plan:Plan;update:(plan:Plan)=>void};
const doorTypes=["LEFT_SINGLE","RIGHT_SINGLE","DOUBLE"];
const areas={body:"柜体",door:"门板",base:"底座"};
type Option={label:string;value:string};
function list(options:Option[],value:string){
  return <>{!options.some(x=>x.value===value)&&<option value={value} disabled>{metalName(value)||"请选择"}</option>}
    {options.map(x=><option key={x.value} value={x.value}>{x.label}</option>)}</>;
}
function Accessories({ctx,plan,update}:Editor){
  const s=plan.spec,fields=fieldsOf(ctx,plan);
  const change=(spec:Partial<Plan["spec"]>)=>update({...plan,spec:{...s,...spec}});
  const {data,loading,error,retry,message}=useAssembly({context:{quote:ctx.quote,line:ctx.line.key,model:fields.model,
    series:fields.series},fields,revision:ctx.line.revision,onChange:()=>{}});
  const [filter,search]=useState("");
  const inner=data?.innerEquipment;
  const included=new Set(data?.standard.map(v=>v.id));
  const picked=new Set(s.picks.map(v=>v.id));
  const available=data?.ready?data.options.filter(o=>!included.has(o.id)&&!picked.has(o.id)&&
    !data.independent?.includes(o.id)&&(!o.parentItemId||picked.has(o.parentItemId)||included.has(o.parentItemId))&&
    !o.conflicts?.some(k=>picked.has(k)||included.has(k))&&o.name.toLowerCase().includes(filter.trim().toLowerCase())):[];
  function remove(id:string){
    const ids=new Set([id]);
    const parents={...data?.optionParents};
    for(const v of data?.options??[])if(v.parentItemId)parents[v.id]=v.parentItemId;
    for(const parent of ids)for(const p of s.picks)if(parents[p.id]===parent)ids.add(p.id);
    change({picks:s.picks.filter(p=>!ids.has(p.id)),inner:inner&&ids.has(inner.parentItemId)?undefined:s.inner});
  }
  const innerValues={...inner?.settings,...s.inner};
  const innerItems={hinges:"内门铰链",brace:"内门弯角件",strip:"内门安装条",lift:"内门提升器"};
  return <>
    <h3>门锁与附件</h3>
    {loading&&<small>正在匹配适用附件…</small>}
    {error?<button onClick={retry}>重新匹配</button>:message&&<small>{message}</small>}
    {data?.invalid.map(i=><p className="st-alert" key={i.id}>{i.reason}</p>)}
    {data?.doorLock&&<label>外门锁<select value={s.lock} onChange={e=>change({lock:e.target.value as DoorLockChoice})}>
      {list(data.doorLock.options,s.lock)}</select></label>}
    {s.picks.map(p=><div key={p.id} className="st-row"><span>{p.name} × {p.perUnit}</span>
      <button title={"移除"+p.name} disabled={loading} onClick={()=>remove(p.id)}><X/></button></div>)}
    {inner&&picked.has(inner.parentItemId)&&<div className="st-slab">
      {inner.options.includes("lock")&&<label>内门锁<select value={innerValues.lock||"none"} onChange={e=>
        change({inner:{...innerValues,lock:e.target.value as InnerEquipment["lock"]}})}>
        <option value="none">不装锁</option><option value="auto">按内门高度</option>
        <option>MS813</option><option>MS821</option></select></label>}
      {(Object.keys(innerItems) as (keyof typeof innerItems)[]).filter(k=>inner.options.includes(k)).map(k=>
        <label className="st-check" key={k}><input type="checkbox" checked={!!innerValues[k]}
          disabled={k==="brace"&&innerValues.strip} onChange={e=>change({inner:{...innerValues,[k]:e.target.checked,
          ...(k==="strip"&&e.target.checked?{brace:true}:{})}})}/>{innerItems[k]}</label>)}
    </div>}
    {data?.ready&&<details><summary>添加随柜附件</summary>
      <input placeholder="按名称查找" aria-label="按名称查找附件" value={filter} onChange={e=>search(e.target.value)}/>
      <div className="st-picker">{available.map(o=><button key={o.id} title={o.specification} onClick={()=>
        change({picks:[...s.picks,pickPart({...o,note:"",perUnit:o.perUnit||1},o.kind)]})}>
        <Plus/>{o.name} × {o.perUnit||1}</button>)}{!available.length&&<small>暂无匹配项</small>}</div>
    </details>}
  </>;
}
export function DesignEditor(props:Editor){
  const {plan,update}=props,s=plan.spec;
  const [metals,load]=useState<Option[]>([]),[coats,finish]=useState<Option[]>([]);
  const [codes,setCodes]=useState(Object.keys(colors)),[failure,fail]=useState(false);
  const [zone,choose]=useState<Zone|"all">("all");
  useEffect(()=>{
    let live=true;
    const unavailable=()=>live&&fail(true);
    selectionMaterialOptions().then(r=>live&&load(cabinetOptions(r.items))).catch(unavailable);
    selectionCoatingSpecifications().then(r=>live&&finish([{label:"无",value:"无"},...r.items.filter(o=>o.value!=="无")])).catch(unavailable);
    readChoices().then(r=>{
      const hidden=r.hidden.map(colorCode);
      if(live)setCodes(Array.from(new Set([...r.saved.map(colorCode),...Object.keys(colors)]))
        .filter(v=>!hidden.includes(v)&&(/^RAL\d{4}$/.test(v)||v==="拉丝本色")));
    }).catch(unavailable);
    return ()=>{live=false;};
  },[]);
  const change=(spec:Partial<Plan["spec"]>)=>update({...plan,spec:{...s,...spec}});
  const shade=plan.paint[zone==="all"?"body":zone];
  function paint(color:string){update({...plan,paint:zone==="all"?{body:color,door:color,base:color}:{...plan.paint,[zone]:color}});}
  return <>
    <label>方案名称<input maxLength={24} value={plan.name} onChange={e=>update({...plan,name:e.target.value})}/></label>
    <div className="st-switch">{doorTypes.map(door=><button key={door} aria-pressed={s.door===door}
      onClick={()=>change({door,lock:s.door===door?s.lock:"stock"})}>{doorName(door)}</button>)}</div>
    <div className="st-inputs">{(["width","height","depth","thickness","baseHeight"] as const).map((k,i)=>
      <label key={k}>{["宽","高","深","料厚","底座高"][i]} · mm<input inputMode="decimal" value={s[k]} placeholder={i===4?"无":""}
        onChange={e=>{if(/^\d{0,5}(?:\.\d{0,2})?$/.test(e.target.value))change({[k]:e.target.value});}}/></label>)}</div>
    <div className="st-pair">
      <label>板材<select value={s.metal} onChange={e=>change({metal:e.target.value})}>{list(metals,s.metal)}</select></label>
      <label>表面处理<select value={s.finish} onChange={e=>change({finish:e.target.value})}>{list(coats,s.finish)}</select></label>
    </div>
    {failure&&<small>部分目录未加载，原选项保留。</small>}
    <h3>配色 <small>以实物色板为准</small></h3>
    <div className="st-switch">{(["all","body","door","base"] as const).map(k=>
      <button key={k} aria-pressed={zone===k} onClick={()=>choose(k)}>{k==="all"?"整柜":areas[k]}</button>)}</div>
    <div className="st-palette">{codes.filter(c=>colors[c]).map(c=>
      <button key={c} title={c} aria-label={c} aria-pressed={shade===c} style={{background:colors[c]}} onClick={()=>paint(c)}>
        {shade===c&&<Check/>}</button>)}</div>
    <div className="st-row"><select aria-label="色号" value={shade} onChange={e=>paint(e.target.value)}>
      {list(codes.map(value=>({value,label:value})),shade)}</select>
      <input type="color" aria-label="自选示意色" value={colors[shade]||(/^#/.test(shade)?shade:"#bdc8cf")} onChange={e=>paint(e.target.value)}/></div>
    {!colors[shade]&&shade&&!shade.startsWith("#")&&<small>该色号暂无色样，模型沿用原色。</small>}
    <Accessories {...props}/>
  </>;
}
export function SiteEditor({sources,desk,patch,lens,restore}:{sources:Source[];desk:Desk;
  patch:(v:Partial<Desk>)=>void;lens:Lens;restore:(v:Lens)=>void}){
  const site=desk.site,[name,text]=useState("");
  const set=(s:Partial<Site>)=>patch({site:{...site,...s}});
  return <>
    <h3>放置场景</h3>
    <div className="st-switch">{(["product","floor","wall","space"] as const).map((mode,i)=>
      <button key={mode} aria-pressed={site.mode===mode} onClick={()=>set({mode})}>
        {["展台","落地","壁挂","净空"][i]}</button>)}</div>
    <div className="st-pair"><label className="st-check"><input type="checkbox" checked={site.grid}
      onChange={e=>set({grid:e.target.checked})}/>参考网格</label>
      <label className="st-check"><input type="checkbox" checked={site.figure} onChange={e=>set({figure:e.target.checked})}/>人物 1.7 m</label></div>
    {site.mode==="wall"&&<label>柜底离地 · mm<input type="number" min="0" max="5000" value={site.wallHeight}
      placeholder="待确认" onChange={e=>set({wallHeight:e.target.value})}/></label>}
    <h3>开门空间估算</h3>
    <div className="st-pair">{(["clearance","aisle"] as const).map((k,i)=><label key={k}>{i?"预留通道":"门前净空"} · mm
      <input value={site[k]} inputMode="decimal" placeholder="待确认" onChange={e=>{
        if(/^\d{0,5}$/.test(e.target.value))set({[k]:e.target.value});
      }}/></label>)}</div>
    {sources.map((source,i)=>{
      const r=spaceReport(source,site);
      return <div key={i} className="st-slab"><b>{sources.length>1?(i?"右侧 · ":"左侧 · "):""}
        {r.reach?"门扇前伸约 "+Math.ceil(r.reach)+" mm":"开门轨迹待确认"}</b>
        {r.degrees.length>0&&<small>展开角度 {r.degrees.join("° / ")}°</small>}
        <strong className={r.short?"st-alert":""}>{r.note}</strong>
        {site.mode==="wall"&&<small>{site.wallHeight!==""&&Number(site.wallHeight)>=0&&Number(site.wallHeight)<=5000?
          "柜顶距地约 "+(r.height+Number(site.wallHeight))+" mm":"柜底离地待确认"}</small>}
      </div>;
    })}
    <small>仅作安装示意。把手、障碍物和检修空间需现场复核。</small>
    <h3>常用视角</h3>
    <div className="st-row"><input value={name} placeholder="命名当前视角" aria-label="视角名称" maxLength={20} onChange={e=>text(e.target.value)}/>
      <button disabled={desk.views.length>=20} onClick={()=>{
        patch({views:[{id:uid(),name:name.trim()||"视角 "+(desk.views.length+1),data:lens,site},...desk.views]});text("");
      }}>保存</button></div>
    {desk.views.map(v=><div className="st-row" key={v.id}><button className="st-grow" onClick={()=>{restore(v.data);patch({site:v.site});}}>{v.name}</button>
      <button aria-label={"删除视角"+v.name} onClick={()=>patch({views:desk.views.filter(e=>e!==v)})}><X/></button></div>)}
  </>;
}
export function CoverEditor({value,edit,notify}:{value:Cover;edit:(cover:Cover)=>void;notify:(s:string)=>void}){
  const [busy,set]=useState(false);
  return <div className="st-slab">
    <label className="st-check"><input type="checkbox" checked={value.enabled}
      onChange={e=>edit({...value,enabled:e.target.checked})}/>演示封面与客户版抬头</label>
    {value.enabled&&<>
      {(["title","company","name"] as const).map((k,i)=><label key={k}>{["展示标题","展示单位","演示人"][i]}
        <input maxLength={30} disabled={busy} placeholder={i===0?"AE 机柜方案":"选填"} value={value[k]}
          onChange={e=>edit({...value,[k]:e.target.value})}/>
        {!publicText(value[k],30)&&<small className="st-alert">格式不符或含敏感内容，将隐藏此项。</small>}</label>)}
      {value.logo?<div className="st-row"><img src={value.logo} alt="展示标识"/><button onClick={()=>edit({...value,logo:""})}>移除标识</button></div>:
        <label>展示标识<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
          onChange={async e=>{const f=e.target.files?.[0];e.target.value="";if(!f)return;set(true);
            try{edit({...value,logo:await badge(f,false)});}catch(ex){notify(issue(ex));}finally{set(false);}}}/></label>}
      <small>仅填写可公开的内容。请先检查标识中有无价格、电话或内部资料。</small>
    </>}
  </div>;
}

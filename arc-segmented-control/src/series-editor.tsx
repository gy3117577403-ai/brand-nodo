import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Camera, Check, Copy, MoveLeft, MoveRight, Pencil, Plus, X } from "lucide-react";
import Button from "./arc/button/button";
import { axes, axisNames, doorNames, loadDetail, materials, pictureUrl, prepareCover,
  type Background, type Book, type Change, type Family, type Profile } from "./series-data";
import { SeriesCover } from "./series-cover";

export const editData=(row?:Family, copy=false):Change=>({
  key:copy?"":row?.value||"", name:(row?.label||"")+(copy?" · 副本":""), code:copy?"":row?.code||"",
  children:copy?[]:row?.children||[],
  profile:row ? {...row.profile,...(copy?{enabled:false,doors:Array.from(new Set(row.profile.doors.map(d=>d==="DOUBLE"?d:"SINGLE")))}:{})} :
    {enabled:true, doors:["SINGLE","DOUBLE"],materials:[],thickness:"",bounds:{width:["",""],height:["",""],depth:["",""]},picture:""},
});
export type Order = {key:string;anchor:string;after:boolean};
type Actions = { back:()=>void; busy:boolean; message:(text:string)=>void };
const shortTime=(t:string)=>new Date(t).toLocaleString("zh-CN",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"});
function ranges(p:Profile) {
  return axes.flatMap(axis=>{
    const [min,max]=p.bounds[axis];
    return min||max?[axisNames[axis]+" "+(min||"不限")+" – "+(max||"不限")]:[];
  }).join("  /  ");
}

export function SeriesDetail({book,row,back,edit,order,busy,model,openStandard}:Actions & {
  book:Book;row:Family;edit:(copy:boolean)=>void;order?:(data:Order)=>void;model?:string;openStandard?:(target:string)=>void
}) {
  const [info,setInfo]=useState<Background>();
  const [error,report]=useState("");
  useEffect(()=>{
    if (!book.editable) return;
    const c=new AbortController();
    void loadDetail(row.value,c.signal).then(data=>{ if (!c.signal.aborted) setInfo(data); })
      .catch(e=>{if(!c.signal.aborted)report(e.message);});
    return ()=>c.abort();
  },[book.editable,row.value,book.revision]);
  const profile=row.profile;
  const same=book.rows.filter(r=>r.pinned===row.pinned);
  const index=same.indexOf(row);
  const notes=[...new Set(row.products.flatMap(p=>p.models).filter(m=>row.variant?m.endsWith(row.variant==="STANDARD"?"-2":"-1"):true))];
  return <div className="sc-subpage">
    <div className="sc-actionbar">
      <button type="button" className="sc-link" onClick={back}><ArrowLeft size={15}/>系列列表</button>
      {book.editable && <>
        {order&&<><button type="button" className="sc-icon" title="公共顺序前移" aria-label="公共顺序前移" disabled={busy||index<=0}
          onClick={()=>order({key:row.value,anchor:same[index-1].value,after:false})}><MoveLeft size={16}/></button>
        <button type="button" className="sc-icon" title="公共顺序后移" aria-label="公共顺序后移" disabled={busy||index>=same.length-1}
          onClick={()=>order({key:row.value,anchor:same[index+1].value,after:true})}><MoveRight size={16}/></button></>}
        <button type="button" className="sc-link" disabled={busy} onClick={()=>edit(true)}><Copy size={14}/>复制系列</button>
        <button type="button" className="sc-link" disabled={busy} onClick={()=>edit(false)}><Pencil size={14}/>编辑</button>
      </>}
    </div>
    <div className="sc-summary"><SeriesCover row={row} model={model}/><div><h3>{row.label}</h3>
      <small>{row.code}　{row.usable?"可选用":"已暂停选用"}　{row.revision?"V"+row.revision:"预置"}</small>
      <p>{row.profile.doors.map(v=>doorNames[v]).join(" · ")||"待设置门型"}</p></div>
    </div>
    <dl className="sc-facts">
      <dt>柜体材质</dt><dd>{profile.materials.join("、")||"按板料库"}</dd>
      <dt>默认料厚</dt><dd>{profile.thickness?profile.thickness+" mm":"沿用选型"}</dd>
      <dt>尺寸范围</dt><dd>{ranges(profile)?ranges(profile)+" mm":"按产品规格"}</dd>
      <dt>子型号</dt><dd>{row.children.map(c=>c.name+" · "+c.code+(c.active?"":"（停用）")).concat(notes).join("，")||"—"}</dd>
      <dt>产品编码</dt><dd>{row.value==="AE"?"AE_SINGLE、AE_DOUBLE":row.products.map(p=>p.product_code).join("、")||"待维护"}
        {row.variant && " · "+row.variant}</dd>
      <dt>标准配置</dt><dd>{row.configs.map(c=><div key={c.code}>
        {openStandard&&row.active?<button type="button" className="sc-link" title="打开标准配置" onClick={()=>openStandard(c.code)}>{c.code} ↗</button>:c.code}
        　{c.source}{c.draft?" · 含草稿":""}</div>)}</dd>
      <dt>价格库</dt><dd>{row.faces?"关联柜体面价 "+row.faces+" 项":"暂无关联柜体面价"}{row.value==="AE"?" · 按选型核算":""}</dd>
      <dt>技术模型</dt><dd>{row.technical.join("、")||"待开发"}</dd>
      <dt>完整性</dt><dd>{row.issues.join(" · ")||"已关联核价、标准与模型"}</dd>
      {book.editable&&<><dt>关联引用</dt><dd>{info ? (info.parts+" 项适配物料 · "+(info.used?"已有单据引用":"暂无单据引用")) :
        error||"正在读取引用…"}</dd></>}
    </dl>
    {book.editable&&info&&<details className="sc-versions"><summary>版本记录　{info.history.length}</summary>
      {!info.history.length&&<p>预置系列，尚无修改。</p>}
      {info.history.map(h=><details key={h.version}><summary>V{h.version}　{h.action}　{shortTime(h.stamp)}　{h.actor}</summary>
        <p>{h.name} · {h.code}</p>
        {h.profile&&<p>{h.profile.enabled?"可选用":"暂停选用"}　{h.profile.doors.map(k=>doorNames[k]).join("、")}　{h.profile.materials.join("、")}
          {h.profile.thickness&&"　"+h.profile.thickness+" mm"}　{ranges(h.profile)}</p>}</details>)}
    </details>}
  </div>;
}

export function SeriesEditor({data,update,row,copy,save,back,busy,message,grades}:Actions & {
  grades?:string[];
  data:Change;update:(c:Change)=>void;row?:Family;copy:boolean;save:()=>void
}) {
  const file=useRef<HTMLInputElement>(null);
  const [converting,setConverting]=useState(false);
  const p=data.profile;
  const patch=(change:Partial<Profile>)=>update({...data,profile:{...p,...change}});
  const patchChild=(index:number,key:"code"|"name",value:string)=>update({...data,
    children:data.children.map((c,i)=>index===i?{...c,[key]:value}:c)});
  const toggle=(key:"doors"|"materials",value:string)=>patch({
    [key]:p[key].includes(value)?p[key].filter(x=>x!==value):[...p[key],value]});
  const choices=row&&!copy?row.available:["SINGLE","DOUBLE"];
  return <div className="sc-subpage">
    <div className="sc-actionbar">
      <button type="button" className="sc-link" onClick={back} disabled={busy||converting}><ArrowLeft size={15}/>返回</button>
      <strong>{copy?"复制系列":row?"编辑系列":"新增系列"}</strong>
      <Button type="button" size="sm" disabled={busy||converting} onClick={save}>{busy?"保存中…":"保存系列"}</Button>
    </div>
    <fieldset className="sc-edit" disabled={busy||converting}>
      {copy&&<p className="sc-span">已复制基础规格与封面。请使用新编码，核价、子型号、标准配置和模型需独立关联。</p>}
      <label>系列名称<input value={data.name} maxLength={64} placeholder="填写名称" onChange={e=>update({...data,name:e.target.value})}/></label>
      <label>系列编码<input value={data.code} maxLength={48} placeholder="唯一编码" onChange={e=>update({...data,code:e.target.value.toUpperCase()})}/></label>
      <div className="sc-span sc-photo">
        {p.picture && <img src={pictureUrl(p.picture)} alt="封面"/>}
        <input hidden ref={file} type="file" accept="image/png,image/jpeg,image/webp" onChange={async e=>{
          const item=e.target.files?.[0];e.target.value=""; if(!item)return;
          setConverting(true);
          try { patch({picture:await prepareCover(item)}); } catch(err) {message((err as Error).message);}
          finally {setConverting(false);}
        }}/>
        <button type="button" className="sc-link" onClick={()=>file.current?.click()}><Camera size={15}/>{p.picture?"更换图片":"上传系列图片"}</button>
        {p.picture&&<button type="button" className="sc-link" onClick={()=>patch({picture:""})}>移除</button>}
      </div>
      <div className="sc-span sc-choices">适用门型{choices.map(v=><button type="button" aria-pressed={p.doors.includes(v)}
        className="sc-chip" key={v} onClick={()=>toggle("doors",v)}>{doorNames[v]}</button>)}</div>
      <div className="sc-span sc-choices">适用材质{Array.from(new Set([...(data.key==="AE"?materials:grades??materials),...p.materials])).map(v=><button type="button" aria-pressed={p.materials.includes(v)}
        className="sc-chip" key={v} onClick={()=>toggle("materials",v)}>{v}</button>)}{!p.materials.length&&<small>按板料库</small>}</div>
      <label>默认料厚（mm）<input inputMode="decimal" value={p.thickness} placeholder="沿用选型" onChange={e=>patch({thickness:e.target.value})}/></label>
      <label className="sc-enable"><input type="checkbox" checked={p.enabled} onChange={e=>patch({enabled:e.target.checked})}/>允许新选型使用</label>
      <div className="sc-span sc-bounds">{axes.map(axis=><div key={axis}>{axisNames[axis]}度（mm）
        <div>{["最小","最大"].map((name,i)=><input key={name} aria-label={name+axisNames[axis]} placeholder={name}
          inputMode="decimal" value={p.bounds[axis][i]} onChange={e=>{
            const span:[string,string]=[...p.bounds[axis]];span[i]=e.target.value;
            patch({bounds:{...p.bounds,[axis]:span}});
          }}/>)}</div></div>)}</div>
      <div className="sc-span sc-actionbar"><span>子型号</span><button type="button" className="sc-link" onClick={()=>update({
        ...data,children:[...data.children,{name:"",code:"",active:true,key:""}]})}><Plus size={14}/>添加型号</button></div>
      {data.children.map((child,i)=><div className="sc-span sc-child" key={i}>
        <input aria-label="型号名称" placeholder="型号名称" value={child.name} maxLength={64} onChange={e=>patchChild(i,"name",e.target.value)}/>
        <input aria-label="型号编码" placeholder="型号编码" value={child.code} maxLength={48} onChange={e=>patchChild(i,"code",e.target.value.toUpperCase())}/>
        {!child.key?<button type="button" className="sc-icon" title="移除此行" onClick={()=>update({...data,children:data.children.filter((_,j)=>i!==j)})}><X size={14}/></button>
          :<span title="保留已有引用"><Check size={14}/></span>}
      </div>)}
      <small className="sc-span">保留已有引用。变更只用于后续选型，停用不会删除历史单据。</small>
    </fieldset>
  </div>;
}

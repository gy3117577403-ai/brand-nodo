import { useEffect, useRef, useState } from "react";
import { ChevronRight, Copy, History, Plus, Trash2, X } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { loadAssemblyPrices, loadPrices, materialRequest, modelKinds, type MaterialCatalog, type PriceRecord } from "./price-library-api";
import { cabinetName, inZone } from "./material-zone";
import { notifyLibrary } from "./material-pricing";
import { axes, captions, configuration, describeRule, errorText, methods, modes, operators, options,
  rulesIn, titleOf, type Condition, type Standard, type StandardRule } from "./standard-config";
import "./standard-config.css";

type Archive = Standard & { actor: string; created: string };
type BadgeProps = { item: PriceRecord; info: MaterialCatalog; scope: string };
const nameOf = (info: MaterialCatalog, key: string) =>
  info.cabinetIndex[key] ? cabinetName(info.cabinetIndex[key]) : key;
const initialTest = (): Condition => ({field:"height",op:"<=",value:800});
function fresh(target: string): StandardRule {
  return {target, mode:"standard", qty:{type:"fixed", value:1}, variant:"", group:"", exclusive:true, groups:[]};
}
export function StandardBadge({item,info,scope,open}: BadgeProps & { open?: ()=>void }) {
  const rules = rulesIn(item, info, scope);
  const labels = configuration(item, info, scope);
  const scopes = rules.map(r=>nameOf(info,r.target)+" · "+modes[r.mode]+" · "+describeRule(r,[]));
  const mode = labels.length > 1 && rules.length ? "按柜型配置" : labels[0];
  const first = rules[0];
  const same = first && rules.every(r=>r.qty.value === first.qty.value && r.qty.type === first.qty.type &&
    JSON.stringify(r.groups)===JSON.stringify(first.groups));
  const test = same && first.groups.length === 1 && first.groups[0].length === 1 ? first.groups[0][0] : undefined;
  const short = test && ["width","height","depth"].includes(test.field) && test.op!=="range" ?
    captions[test.field] + operators[test.op]+test.value : "";
  const hint = same && !first.tree && mode !== "选配" && first.qty.type==="fixed" ? (short ? " · "+short : "") + " ×" + first.qty.value : "";
  const title = scopes.join("\n") || (item.standard?.trees ? "未加入标准配置库" : "未设规则，默认为选配");
  const content = <><i/>{mode}{hint}{open && <ChevronRight size={13}/>}</>;
  return open ? <button type="button" className="std-tag" data-mode={mode} title={title} aria-label={"配置规则 "+titleOf(item)+" "+mode+hint}
    onClick={e=>{e.stopPropagation();open();}}>{content}</button> :
    <span className="std-tag" data-mode={mode} title={title}>{content}</span>;
}

export function useParts(enabled=true,assembly=false,installed:string[]=[]) {
  const [items, setItems] = useState<PriceRecord[]>([]);
  const [error, setError] = useState("");
  const ids=JSON.stringify(installed);
  useEffect(()=>{
    if(!enabled)return;
    const source = new AbortController();
    setError("");
    Promise.all(modelKinds.map(kind=>assembly?loadAssemblyPrices(kind,source.signal,JSON.parse(ids)):loadPrices(kind,undefined,source.signal)))
      .then(groups=>{if(!source.signal.aborted)setItems(groups.flatMap(group=>group.items.filter(i=>i.selectable)));})
      .catch(e=>{if(!source.signal.aborted)setError(errorText(e));});
    return ()=>source.abort();
  },[enabled,assembly,ids]);
  return {items,error};
}

export function Choices({values}:{values: Record<string,string>}) {
  return <>{Object.entries(values).map(([k,v])=><option key={k} value={k}>{v}</option>)}</>;
}
function PartOptions({items}:{items:PriceRecord[]}) {
  return <><option value="">选择物料</option>
    {items.map(p=><option key={p.id} value={p.id}>{titleOf(p)} · {p.code}</option>)}</>;
}
function Conditions({groups, set, items}:{groups: Condition[][]; set:(groups:Condition[][])=>void; items:PriceRecord[]}) {
  return <div className="std-groups">
    {groups.map((g,i)=>{
      function replace(next: Condition[]) { set(groups.map((row,n)=>n===i?next:row).filter(row=>row.length)); }
      return <div className="std-clause" key={i}>
        <div className="std-line"><strong>{i?"或者":"满足以下条件"}</strong>
          <Button type="button" variant="ghost" size="sm" onClick={()=>replace([...g,initialTest()])}><Plus size={14}/>且</Button></div>
        {g.map((c,j)=>{
          function change(next:Condition){replace(g.map((test,n)=>n===j?next:test));}
          return <div className="std-condition" key={j}>
            <select aria-label="条件字段" value={c.field} onChange={e=>{
              const field=e.target.value;
              change({field,op:options[field]||field==="has"?"=":"<=",value:options[field]?Object.keys(options[field])[0]:field==="has"?"":0});
            }}><Choices values={captions}/></select>
            {c.field==="has" || options[c.field] ? <select aria-label="匹配条件" className="std-wide" value={c.value}
              onChange={e=>change({...c,value:e.target.value})}>
              {c.field==="has"?<PartOptions items={items}/>:<Choices values={options[c.field]}/>}
            </select> : <>
              <select aria-label="比较方式" value={c.op} onChange={e=>change({...c,op:e.target.value,max:Number(c.value)})}>
                <Choices values={operators}/></select>
              <div className="std-value"><input aria-label="条件数值" required type="number" min="0" step="any" value={c.value}
                onChange={e=>change({...c,value:e.target.value===""?"":Number(e.target.value)})}/>
                {c.op==="range" && <>至<input aria-label="区间上限" required type="number" min={c.value} step="any" value={c.max??""}
                  onChange={e=>change({...c,max:e.target.value===""?undefined:Number(e.target.value)})}/></>}
                {c.field==="doors"?"扇":"mm"}</div>
            </>}
            <button type="button" className="std-icon" aria-label="移除条件" disabled={groups.length===1&&g.length===1}
              onClick={()=>replace(g.filter((_,n)=>n!==j))}><X size={15}/></button>
          </div>;
        })}
      </div>;
    })}
    <Button type="button" size="sm" variant="ghost" onClick={()=>set([...groups,[initialTest()]])}><Plus size={14}/>或添加条件组</Button>
  </div>;
}

export function RuleEditor({item: live,info,scope,close,done}: BadgeProps & {close:()=>void;done:(text:string)=>void}) {
  const [item] = useState(live);
  const allowed = info.families.flatMap(f=>[f,...f.models]).filter(m=>item.targets?.includes("*") ||
    item.targets?.includes(m.code) || (!!m.parent && item.targets?.includes(m.parent)));
  const initial = item.standard?.rules || [];
  const [rules,setRules] = useState(initial);
  const [index,setIndex] = useState(Math.max(0,initial.findIndex(r=>r.target===scope)));
  const [versions,setVersions] = useState<Archive[]>();
  const [log,setLog] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [discard,setDiscard] = useState(false);
  const focus = useRef(document.activeElement as HTMLElement);
  const source=useParts();
  const rule=rules[index];
  const qty=rule?.qty;
  const items=source.items.filter(i=>i.id!==item.id);
  const related=items.filter(i=>rule && inZone(i,info,rule.target));
  const dirty=JSON.stringify(initial)!==JSON.stringify(rules);
  const valid=rules.every(r=>allowed.some(m=>m.code===r.target));
  const preferred=allowed.find(m=>m.code===scope) || allowed[0];
  function update(next:StandardRule[],position=index){
    setError("");setDiscard(false);setIndex(Math.max(0,Math.min(position,next.length-1)));setRules(next);
  }
  function patch(partial:Partial<StandardRule>){update(rules.map((r,n)=>n===index?{...r,...partial}:r));}
  function append(copy?:StandardRule) {
    const target=!rules.length ? preferred : allowed.find(m=>!rules.some(r=>r.target===m.code)) || preferred;
    if(target)update([...rules,copy?{...copy,target:target.code}:fresh(target.code)],rules.length);
  }
  function cancel(){
    if(busy)return;
    if(log){setLog(false);return;}
    if (dirty) setDiscard(true); else close();
  }
  async function versionLog(){
    setLog(true);setError("");
    try{setVersions(await materialRequest<Archive[]>("standards?id="+encodeURIComponent(item.id)));}
    catch(e){setError(errorText(e));}
  }
  async function save(){
    if(busy||!dirty||!valid)return;
    setBusy(true);setError("");
    try {
      const saved=await materialRequest<Standard>("standards",{id:item.id,rules,revision:item.standard?.revision||0,
        managementVersion:item.managementVersion||0,priceVersion:item.revision});
      notifyLibrary();done(item.name+" 的配置规则已保存 · V"+saved.revision);
    }catch(e){setError(errorText(e));}finally{setBusy(false);}
  }
  return <Dialog open onOpenChange={open=>{if(!open)cancel();}}>
    <DialogContent className="arc-workbench-theme mat-dialog std-editor std-ui" closeLabel="关闭"
      title={log?"配置版本":"配置规则"} description={titleOf(item)}
      onCloseAutoFocus={e=>{if(focus.current?.isConnected){e.preventDefault();focus.current.focus({preventScroll:true});}}}>
      <form onSubmit={e=>{e.preventDefault();void save();}} onKeyDown={e=>{
        if(e.key==="Enter"&&(e.nativeEvent.isComposing||e.target instanceof HTMLInputElement))e.preventDefault();
      }}>
        <div className="std-layout">
          <div className="std-nav">
            {rules.map((r,i)=><button type="button" key={i} aria-pressed={i===index&&!log}
              onClick={()=>{setIndex(i);setLog(false);setError("");}}>
              <strong>{nameOf(info,r.target)} · {modes[r.mode]}</strong>
              <small>{describeRule(r,items)}</small>
            </button>)}
            {allowed.length>0&&<Button type="button" size="sm" variant="secondary" disabled={busy}
              onClick={()=>{setLog(false);append();}}><Plus size={15}/>新增规则</Button>}
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={versionLog}><History size={15}/>版本记录</Button>
          </div>
          <fieldset disabled={busy} className="std-form">
            {log ? <>
              <strong>载入后可检查并另存为新版本</strong>
              {!versions? "正在读取…":!versions.length?"暂无保存记录":versions.map(v=><div key={v.revision} className="std-clause">
                <div className="std-line"><strong>V{v.revision} · {v.actor}</strong><small>{new Date(v.created).toLocaleString("zh-CN")}</small></div>
                {v.rules.map((r,i)=><p key={i}>{nameOf(info,r.target)} · {modes[r.mode]} · {describeRule(r,items)}</p>)}
                <Button type="button" size="sm" variant="secondary" onClick={()=>{update(v.rules,0);setLog(false);}}>载入此版</Button>
              </div>)}
            </>:!rule ? <div className="std-blank">
              <strong>{preferred?"当前为选配":"请先标注适用柜型"}</strong>
              {preferred&&<><p>为不同柜型设置带入方式和每台用量。</p>
                <div className="std-line">{Object.entries(modes).map(([mode,label])=>
                  <Button type="button" size="sm" variant={mode==="standard"?"primary":"secondary"} key={mode}
                    onClick={()=>update([{...fresh(preferred.code),mode:mode as StandardRule["mode"],
                      groups:mode==="conditional"?[[initialTest()]]:[]}],0)}>{label}</Button>)}</div></>}
            </div> : <>
              <div className="std-line">
                <label className="std-flex">适用柜型<select value={rule.target} onChange={e=>patch({target:e.target.value})}>
                  {!allowed.some(t=>t.code===rule.target)&&<option value={rule.target}>已失效 · {rule.target}</option>}
                  {allowed.map(t=><option key={t.code} value={t.code}>{cabinetName(t)}{!t.parent && info.families.find(f=>f.code===t.code)?.models.length?" · 全系列":""}</option>)}
                </select></label>
                <button type="button" className="std-icon" title="复制到另一柜型" aria-label="复制规则" disabled={!preferred}
                  onClick={()=>append(rule)}><Copy size={16}/></button>
                <button type="button" className="std-icon" title="移除规则" aria-label="移除规则"
                  onClick={()=>update(rules.filter((_,i)=>i!==index))}><Trash2 size={16}/></button>
              </div>
              <div className="std-modes" role="group" aria-label="配置属性">
                {Object.entries(modes).map(([mode,label])=><button type="button" key={mode}
                  aria-pressed={rule.mode===mode} onClick={()=>patch({mode:mode as StandardRule["mode"],
                    groups:mode==="conditional"?(rule.groups.length?rule.groups:[[initialTest()]]):[]})}>{label}</button>)}
              </div>
              {rule.mode==="conditional"&&<Conditions groups={rule.groups} set={groups=>patch({groups})} items={related}/>}
              <div className="std-pair">
                <label>数量方式<select value={qty.type} onChange={e=>patch({qty:{type:e.target.value as typeof qty.type,value:1,
                  ...(e.target.value==="length"?{axis:"width",offset:0}:{})}})}>
                  {Object.entries(methods).map(([k,v])=><option key={k} value={k} disabled={k==="length"&&item.measure!=="metre"}>
                    {v}{k==="length"&&item.measure!=="metre"?"（限按米）":""}</option>)}
                </select></label>
                <label>{qty.type==="fixed"?"每台用量（"+item.unit+"）":qty.type==="door"?"每扇门用量":"倍数"}
                  <input required type="number" step={item.measure==="metre"?".001":"1"} min={item.measure==="metre"?".001":"1"}
                    value={qty.value||""} onChange={e=>patch({qty:{...qty,value:Number(e.target.value)}})}/></label>
              </div>
              {qty.type==="follow"&&<label>跟随物料<select required value={qty.source||""}
                onChange={e=>patch({qty:{...qty,source:e.target.value}})}><PartOptions items={related}/></select></label>}
              {qty.type==="length"&&<div className="std-pair">
                <label>长度依据<select value={qty.axis} onChange={e=>patch({qty:{...qty,axis:e.target.value}})}><Choices values={axes}/></select></label>
                <label>增减量（mm）<input type="number" step="any" value={qty.offset??0}
                  onChange={e=>patch({qty:{...qty,offset:Number(e.target.value)}})}/></label></div>}
              <div className="std-pair">
                <label>适用材质<select value={rule.variant} onChange={e=>patch({variant:e.target.value})}>
                  <option value="">不限材质</option><Choices values={options.material}/></select></label>
                <label>替换组<input value={rule.group} maxLength={40} placeholder="选填，如门锁" list="std-group-names"
                  onChange={e=>patch({group:e.target.value})}/></label>
              </div>
              <datalist id="std-group-names">{Array.from(new Set(["门锁","资料盒","防雨顶","底座",...items.flatMap(i=>i.standard?.rules.map(r=>r.group)||[])]))
                .filter(Boolean).map(g=><option key={g} value={g}/>)}</datalist>
              {rule.group&&<label className="std-check"><input type="checkbox" checked={rule.exclusive}
                onChange={e=>patch({exclusive:e.target.checked})}/>同组只允许带入一款</label>}
            </>}
          </fieldset>
        </div>
        {(error||source.error||!valid)&&<p role="alert" className="mat-warning">{error||source.error||"请修改或移除失效柜型的规则。"}</p>}
        <div className="mat-footer">
          {discard?<><span role="alert">放弃未保存的规则？</span>
            <Button type="button" variant="ghost" size="sm" onClick={close}>放弃修改</Button>
            <Button type="button" size="sm" onClick={()=>setDiscard(false)}>继续编辑</Button></>:
            <><span className="mat-count">{item.standard?.revision?"V"+item.standard.revision:initial.length?"沿用原标配":"默认选配"} · {rules.length} 条规则</span>
            <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={cancel}>{log?"返回编辑":"取消"}</Button>
            {!log&&<Button type="submit" size="sm" disabled={busy||!dirty||!valid}>{busy?"保存中…":"保存规则"}</Button>}</>}
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

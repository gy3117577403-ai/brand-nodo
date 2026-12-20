import {useEffect,useRef,useState} from "react";
import {ArrowDown,ArrowUp,Check,ChevronLeft,Combine,PackagePlus,Plus,Power,Trash2} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {Input} from "./arc/input/input";
import Button from "./arc/button/button";
import {Select} from "./arc/select/select";
import {SearchField} from "./arc/search-field/search-field";
import Segments from "./arc/segmented-control/segmented-control";
import {Checkbox} from "./arc/checkbox/checkbox";
import {materialRequest,PriceRequestError} from "./price-library-api";
import {partTitle} from "./part-review-data";
import {errorText} from "./standard-config";
import {labels,type Subject,type Data} from "./mount-review";
import {Location,tint,tones} from "./mount-directory-parts";
import {boardIds,groupItems,itemKey,modelCode,tidy,unique,type Directory,type Entry,type Type} from "./mount-directory-data";

export type EditTarget={kind:Type;mode?:"add"|"assign"};
type Props={data:Data;selected:EditTarget;list:Subject[];visible:Subject[];close:()=>void;change:(d:Directory)=>void};
type Mode="edit"|"add"|"assign"|"merge"|"delete"|"toggle";
const fresh=():Entry=>({id:"",name:"",active:true,color:"sky",targets:[]});
const titles={groups:"分类",places:"安装位置"};
const reserved={groups:"other",places:"unset"};

export function DirectoryEditor({data,selected,list,visible,close,change}:Props){
  const [kind,tab]=useState(selected.kind);
  const [mode,setMode]=useState<Mode>(selected.mode??"edit");
  const d=data.directory, entries=d[kind],isPlace=kind==="places",title=titles[kind];
  const [draft,set]=useState<Entry>(mode==="add"?fresh():entries.find(e=>e.active)!);
  const [busy,wait]=useState(false),[problem,fail]=useState(""),[stale,setStale]=useState(false);
  const [message,say]=useState(""),[leave,ask]=useState<{run:()=>void}>();
  const [to,target]=useState(""),[keys,mark]=useState<string[]>([]),[q,search]=useState("");
  const [range,scope]=useState("visible");
  const [model,restrict]=useState("");
  const form=useRef<HTMLFormElement>(null),submitting=useRef(false);
  useEffect(()=>{
    form.current?.parentElement?.querySelector<HTMLElement>("nav button[aria-pressed=true]")?.scrollIntoView({block:"nearest",inline:"nearest"});
  },[draft.id,kind]);
  const old=entries.find(e=>e.id===draft.id),locked=draft.id===reserved[kind];
  const modifications=mode==="assign"?keys.length>0:mode==="add"?!!draft.name:
    mode==="edit"&&JSON.stringify(draft)!==JSON.stringify(old);
  const guard=(run:()=>void)=>{
    if(busy||leave)return;
    if(modifications)ask({run});else run();
  };
  const assignments=(key:string)=>isPlace?boardIds(d,key):[d.links.groups[key]];
  const count=(id:string)=>unique(list.filter(s=>assignments(itemKey(s,kind)).includes(id)).map(s=>s.item.id)).length;
  const reset=(entry:Entry,action:Mode="edit")=>{
    set(entry);setMode(action);fail("");say("");target("");search("");mark([]);restrict("");
    if(form.current)form.current.scrollTop=0;
  };
  const run=async(task:string)=>{
    if(submitting.current||stale)return;
    submitting.current=true;wait(true);fail("");say("");
    try{
      const result=await materialRequest<Directory>("mount-directory",{
        revision:d.revision,kind,task,id:draft.id,name:draft.name,color:draft.color,targets:draft.targets,to,keys
      });
      const active=result[kind].find(r=>task==="add"?!entries.some(e=>e.id===r.id):r.id===(task==="merge"?to:draft.id));
      change(result);
      reset(active??result[kind][0]);
      say(task==="assign"?"已更新 "+keys.length+(isPlace?" 个安装场景":" 条物料"):
        task==="merge"?"已合并到 "+active?.name:task==="delete"?"已删除空"+title:"已保存");
    }catch(e){
      setStale(e instanceof PriceRequestError&&e.status===409);fail(errorText(e));
    }finally{submitting.current=false;wait(false);}
  };
  const options=entries.filter(e=>e.active&&e.id!==draft.id).map(e=>({value:e.id,label:e.name}));
  const i=entries.indexOf(old!);
  const name=old?.name??"";
  const affected=count(draft.id);
  const askAction=mode==="delete"||mode==="merge"||mode==="toggle";
  const command=mode==="toggle"?(draft.active?"停用":"启用"):mode==="delete"?"删除":mode==="merge"?"合并":
    mode==="assign"?"应用到所选":"保存"+title;
  const valid=mode==="merge"?!!to:mode==="assign"?keys.length>0:askAction||!!draft.name.trim()&&modifications;
  const models=data.info.families.flatMap(g=>g.models.length?g.models:[g]);
  const sample=(range==="visible"?visible:list).filter(r=>
    (!model||r.scope===model)&&(!draft.targets?.length||draft.targets.includes(modelCode(r)))&&
    tidy([partTitle(r.item),r.item.name,r.item.code,r.item.specification].join(" ")).includes(tidy(q)));
  const choices=groupItems(sample);
  const allKeys=unique(sample.map(s=>itemKey(s,kind)));
  const check=(subset:string[],checked:boolean)=>mark(current=>checked?unique([...current,...subset]):current.filter(k=>!subset.includes(k)));
  const checked=(subset:string[])=>subset.length>0&&subset.every(k=>keys.includes(k))?true:subset.some(k=>keys.includes(k))?"indeterminate":false;
  const sources=unique(data.info.categories.map(x=>x.name)).filter(n=>!entries.some(e=>e.name===n));
  return <Dialog open onOpenChange={value=>{if(!value)guard(close);}}>
    <DialogContent title="装配目录设置" closeLabel="关闭目录设置" className="arc-workbench-theme mr-sub md-editor"
      onOpenAutoFocus={e=>{if(mode==="add"){e.preventDefault();form.current?.querySelector("input")?.focus();}}}
      onCloseAutoFocus={e=>{e.preventDefault();document.querySelector<HTMLButtonElement>('.md-bar [aria-label="目录设置"]')?.focus({preventScroll:true});}}
      onPointerDownOutside={e=>e.preventDefault()} onEscapeKeyDown={e=>{e.preventDefault();if(leave)ask(undefined);else guard(close);}}>
      <div className="md-editor-body" inert={busy||!!leave}>
        <div className="md-tabs">
          <Segments label="管理项目" value={kind} onValueChange={v=>{if(v!==kind)guard(()=>{tab(v as Type);reset(d[v as Type][0]);});}}
            options={[{value:"groups",label:"分类管理"},{value:"places",label:"安装位置管理"}]}/>
          <span className="mr-spacer"/>
          <Button variant="secondary" size="sm" onClick={()=>guard(()=>reset(fresh(),"add"))}><Plus/>新增{title}</Button>
        </div>
        <div className="md-split">
          <nav aria-label={title+"列表"}>{entries.map(e=><button type="button" key={e.id} aria-pressed={e.id===draft.id}
            onClick={()=>{if(e.id!==draft.id||mode!=="edit")guard(()=>reset(e,mode==="assign"&&e.active?"assign":"edit"));}}>
            {isPlace&&<i style={tint(e.color)}/>}<span>{e.name}{!e.active?" · 已停用":""}</span><small>{count(e.id)}</small>
          </button>)}</nav>
          <form ref={form} onSubmit={e=>{e.preventDefault();if(valid&&!leave)void run(mode);}}>
            {mode==="assign"?<>
              <div className="md-line"><strong>{isPlace?"设置位置":"移入分类"}</strong>
                {isPlace?<Location entry={draft}/>:<b>{name}</b>}
                <span className="mr-spacer"/><small>已选 {keys.length} {isPlace?"项":"件"}</small></div>
              <div className="md-line">
                <Segments label="选择物料范围" value={range} onValueChange={v=>{if(v!==range){scope(v);mark([]);restrict("");}}}
                  options={[{value:"visible",label:"当前筛选"},{value:"all",label:"全部物料"}]}/>
                {isPlace&&<Select label="选择门向" hideLabel popupClassName="md-select" value={model||"all"}
                  onValueChange={v=>{restrict(v==="all"?"":v);mark([]);}}
                  options={[{value:"all",label:"全部门向"},...unique(list.map(r=>r.scope)).filter(c=>
                    !draft.targets?.length||draft.targets.includes(c.split(":")[0])).map(c=>({value:c,label:labels[c]||c}))]}/>}
              </div>
              <div className="md-search"><SearchField label="查找物料" value={q} onValueChange={search} clearLabel="清空" placeholder="输入物料名称、规格或编码"/></div>
              <div className="md-picklist">
                <Checkbox label={"全选当前结果（"+choices.size+" 件）"} checked={checked(allKeys)} disabled={!allKeys.length}
                  onCheckedChange={v=>check(allKeys,v===true)}/>
                {[...choices].map(([id,rows])=>{
                  const p=rows[0].item,subset=unique(rows.map(s=>itemKey(s,kind)));
                  const from=unique(subset.flatMap(assignments).map(k=>entries.find(e=>e.id===k)?.name)).join("、");
                  return <Checkbox key={id} checked={checked(subset)}
                    label={partTitle(p)+(p.specification?.includes("钢")?" · "+p.specification:"")}
                    description={from+(isPlace?"　"+rows.map(r=>labels[r.scope]).join("、"):"")}
                    onCheckedChange={v=>check(subset,v===true)}/>;
                })}
                {!choices.size&&<small>{range==="visible"&&!visible.length?"当前筛选为空。可切换到「全部物料」后选择。":"此范围没有适用物料"}</small>}
              </div>
            </>:askAction?<>
              <strong>{command}「{name}」</strong>
              <p>{mode==="merge"?"将 "+affected+" 条关联物料转移至所选"+title+"，原"+title+"将移除。":
                mode==="toggle"?"已关联的 "+affected+" 条物料保留归属。停用后不能新增关联，可随时恢复。":
                  "此"+title+"没有关联物料。删除后不再显示。"}</p>
              {mode==="merge"&&<Select label={"合并至"+title} value={to} onValueChange={target}
                options={options} placeholder={"选择目标"+title} popupClassName="md-select"/>}
            </>:<>
              <div className="md-line"><strong>{mode==="add"?"新增"+title:"编辑"+title}</strong>
                <span className="mr-spacer"/>
                {mode==="edit"&&!locked&&<>
                  <Button type="button" size="sm" variant="ghost" disabled={i===0||modifications} title="上移" aria-label="上移" onClick={()=>run("up")}><ArrowUp/></Button>
                  <Button type="button" size="sm" variant="ghost" disabled={i>=entries.length-2||modifications} title="下移" aria-label="下移" onClick={()=>run("down")}><ArrowDown/></Button>
                </>}
              </div>
              {locked?<p>系统保留项，可将待整理的物料移到这里。</p>:<>
                <Input key={draft.id} autoFocus={mode==="add"} maxLength={24} label={title+"名称"} placeholder={"输入"+title+"名称"}
                  value={draft.name} onChange={e=>set({...draft,name:e.target.value})}/>
                {!isPlace&&mode==="add"&&!!sources.length&&<Select label="沿用物料库分类名称" placeholder="可选"
                  popupClassName="md-select" onValueChange={name=>set({...draft,name})} options={sources.map(n=>({value:n,label:n}))}/>}
                {isPlace&&<>
                  <div className="md-line"><strong>标签颜色</strong><Location entry={{...draft,name:draft.name||"位置预览"}}/></div>
                  <div className="md-colors">{Object.entries(tones).map(([value,label])=>
                    <button key={value} type="button" style={tint(value)} title={label} aria-label={label}
                      aria-pressed={draft.color===value} onClick={()=>set({...draft,color:value})}>{draft.color===value&&<Check/>}</button>)}</div>
                  <div className="md-line"><strong>适用柜型</strong><small>不勾选表示不限柜型</small></div>
                  <div className="md-models">{models.filter(m=>m.active||draft.targets?.includes(m.code)).map(m=><Checkbox key={m.code}
                    label={/[:_]/.test(m.displayCode)?m.name:m.displayCode}
                    checked={draft.targets?.includes(m.code)??false} onCheckedChange={v=>set({...draft,
                      targets:v?[...draft.targets??[],m.code]:draft.targets?.filter(c=>c!==m.code)})}/>)}</div>
                </>}
              </>}
              {mode==="edit"&&<>
                <div className="md-line md-assign"><Button variant="secondary" size="sm" type="button" disabled={!draft.active||modifications}
                  onClick={()=>reset(draft,"assign")}><PackagePlus/>{isPlace?"批量设置位置":"批量归类"}</Button>
                  <small>已关联 {affected} 件</small></div>
                {!locked&&<div className="md-line md-actions">
                  <Button type="button" variant="ghost" disabled={modifications} size="sm" onClick={()=>reset(draft,"toggle")}><Power/>{draft.active?"停用":"启用"}</Button>
                  <Button type="button" variant="ghost" disabled={modifications} size="sm" onClick={()=>reset(draft,"merge")}><Combine/>合并</Button>
                  <Button type="button" variant="ghost" disabled={!!affected||modifications} size="sm" title={affected?"请先合并或移出关联物料":"删除空项"}
                    onClick={()=>reset(draft,"delete")}><Trash2/>删除</Button></div>}
              </>}
            </>}
          </form>
        </div>
      </div>
      <footer className="md-editor-foot">
        {leave?<><span>放弃未保存的修改？</span><span className="mr-spacer"/>
          <Button autoFocus variant="secondary" onClick={()=>ask(undefined)}>继续编辑</Button>
          <Button variant="danger" onClick={()=>{ask(undefined);leave.run();}}>放弃修改</Button></>:<>
          {problem?<span role="alert">{problem}</span>:<span role="status">{message||"仅整理装配清单，保留价格和三维安装基准"}</span>}
          <span className="mr-spacer"/>
          <Button variant="secondary" disabled={busy} onClick={()=>mode==="edit"&&!modifications?close():reset(old??entries[0])}>
            {mode==="edit"&&!modifications?"完成":<><ChevronLeft/>取消</>}</Button>
          {(!locked||mode==="assign")&&<Button variant={mode==="delete"?"danger":"primary"} loading={busy} disabled={!valid||stale}
            onClick={()=>run(mode)}>{command}</Button>}
        </>}
      </footer>
    </DialogContent>
  </Dialog>;
}

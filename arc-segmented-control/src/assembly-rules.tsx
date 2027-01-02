import {useLayoutEffect,useMemo,useRef,useState,type ReactNode} from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import {ArrowLeft,ChevronsDownUp,ChevronsUpDown,ChevronRight,Calculator,Check,Ellipsis,GitCompare,Plus,Search,Undo2,X,CornerDownRight,PenLine,CircleAlert} from "lucide-react";
import Button from "./arc/button/button";
import {StandardNodeEditor} from "./standard-node-editor";
import {AssemblyRates} from "./assembly-rates";
import {Readout,useRuleTrial} from "./assembly-rule-trial";
import {arranged,byId,formula,primary,names,role,scope} from "./assembly-rule-text";
import {nodeKeys,type Hand} from "./assembly-readout";
import {directory} from "./assembly-directory";
import {RuleFamilies,useRuleView} from "./assembly-rule-groups";
import {ruleDiff} from "./assembly-rule-tools";
import type {ConfigBook,ConfigNode,ConfigSpec} from "./standard-api";
import "./assembly-rules.css";

type Row=ConfigNode;
const filters=[["","全部"],["standard","固定标配"],["conditional","条件标配"],["optional","选配"],["linked","随主件"],["off","已停用"],["issue","有冲突"]];
type Props={
  door:string;
  paused:boolean;book:ConfigBook;nodes:Row[];spec:ConfigSpec;setSpec:(s:ConfigSpec)=>void;review:boolean;busy:boolean;dirty:boolean;
  current?:Row;reveal:(id:string)=>void;edit:(next:Row[])=>void;close:(cancel?:boolean)=>void;
  add:(parent:string)=>void;remove:(node:Row)=>void;duplicate:(node:Row)=>void;undo?:()=>void;
  returnToList?:(()=>void);other?:(()=>void);manage:ReactNode;
  action:(intent:"reuse"|"changes"|"publish"|"check"|"trial"|"save")=>void;
};
export function RuleBoard(props:Props) {
  const {book,nodes,spec,current,dirty,busy,review,action,edit,reveal,close,undo,add,remove,duplicate}=props;
  const trial=useRuleTrial(book,nodes,spec,current,props.paused);
  const catalog=useMemo(()=>byId(book.items),[book.items]);
  const choices=useMemo(()=>book.items.filter(i=>!book.references?.[i.id]?.plate||
    !!current&&nodeKeys(current).includes(i.id)),[book,current]);
  const diff=useMemo(()=>ruleDiff(book.liveNodes,nodes,book.items),[book.liveNodes,nodes,book.items]);
  const changed=new Set(diff.map(v=>v.id));
  const count=trial.result?.errors.length||trial.errors.size;
  const enabled=book.editable&&!busy;
  const [rate,openRate]=useState("");
  const {view,scroll,position,term,activeFilter,collapsed,change,fold}=useRuleView(book.target,props.door);
  const content=useRef<HTMLDivElement>(null);
  const last=useRef("");
  const [hiddenEditor,hideEditor]=useState("");
  // A structural plate already belongs to the cabinet. Never put it into the paid rule tree.
  const plate=useMemo(()=>book.structure?directory(book,spec.hinge as Hand).find(r=>r.id==="@mount"):undefined,[book,spec.hinge]);
  const sections=useMemo(()=>{
    const places=arranged(nodes,catalog);
    if(plate&&!places.some(([place])=>place===plate.section)){
      places.push([plate.section,{rank:plate.rank,rows:[],folders:[]}]);
      places.sort((a,b)=>a[1].rank-b[1].rank);
    }
    return places;
  },[nodes,catalog,plate]);
  const display=sections.map(([place,section])=>{
    const rows=section.rows.filter(({n,off})=>{
      if(current?.id===n.id)return true;
      if(view.filter&&(view.filter==="issue"?!trial.errors.has(n.id):view.filter==="off"?!off:off||role(n)!==view.filter))return false;
      if(!term)return true;
      return [place,n.name,primary(n,nodes)?.name,...nodeKeys(n).map(k=>catalog.get(k)).flatMap(i=>[i?.name,i?.code,i?.specification])]
        .join(" ").toLowerCase().includes(term);
    });
    const builtIn=plate?.section===place&&(!view.filter||view.filter==="standard"||view.filter==="issue"&&plate.errors.length>0)&&
      [place,plate.name,...plate.items.map(i=>i.code)].join(" ").toLowerCase().includes(term)?plate:undefined;
    return {place,rows,folders:section.folders,builtIn};
  }).filter(s=>s.rows.length||s.builtIn||s.folders.length&&!activeFilter);
  const places=display.map(s=>s.place);
  const editing=current&&display.find(g=>g.rows.some(r=>r.n.id===current.id)||g.folders.some(f=>f.id===current.id))?.place;
  // Jumping to a rule reveals its section without changing the saved layout.
  // Explicitly folding the section must leave the editor and undo stack intact.
  const folded=(place:string)=>collapsed.includes(place)&&(place!==editing||hiddenEditor===current?.id);
  function foldAll(value:boolean){
    hideEditor(value&&current?current.id:"");
    fold(value?places:[]);
    if(scroll.current)scroll.current.scrollTop=0;
    position.current=0;
  }
  function toggle(place:string,button:HTMLButtonElement){
    const opening=folded(place);
    if(place===editing)hideEditor(!opening&&current?current.id:"");
    if(!opening&&scroll.current){
      const title=button.parentElement,section=title?.parentElement;
      // Keep a pinned heading under the pointer as its rows close.
      if(section&&title)scroll.current.scrollTop-=Math.max(0,title.getBoundingClientRect().top-section.getBoundingClientRect().top);
    }
    fold(opening?collapsed.filter(k=>k!==place):[...new Set([...collapsed,place])]);
  }
  useLayoutEffect(()=>{
    hideEditor("");
    if(!current){
      const row=last.current&&document.getElementById("std-"+last.current);
      if(row){
        const target=row.closest("[inert]")?row.closest(".ar-section")?.querySelector<HTMLButtonElement>(".ar-toggle"):row.querySelector("button");
        target?.focus({preventScroll:true});
      }
      last.current="";return;
    }
    last.current=current.id;
    content.current?.scrollTo(0,0);
    document.getElementById("std-"+current.id)?.scrollIntoView({block:"nearest"});
    document.getElementById("ar-title")?.focus({preventScroll:true});
  },[current?.id]);
  const owner=current&&nodes.find(n=>n.id===current.parent);
  const followers=nodes.filter(n=>n.parent===current?.id);
  const hit=trial.result?.rows.find(r=>r.id===current?.id);
  const selected=!!current;
  const canPublish=enabled&&nodes.length>0&&(dirty||book.revision!==book.published||book.sample);
  const applies=scope(book.target);
  const groupCount=display.reduce((sum,g)=>sum+g.rows.length+Number(!!g.builtIn),0);
  const disabled=busy||!!rate;
  return <section className="ab-editor" aria-label="装配规则">
    <header className="ar-tools">
      <div className="ar-flex">
        {props.returnToList&&<button onClick={props.returnToList}><ArrowLeft/>返回清单</button>}
        <b>{applies||"当前柜型"}</b>
        {book.editable&&<Button size="sm" disabled={!enabled} onClick={()=>add("")}><Plus size={15}/>新增规则</Button>}
        {(props.other||book.editable)&&<Menu.Root modal={false}><Menu.Trigger className="ar-icon" disabled={busy} aria-label="更多规则操作"><Ellipsis/></Menu.Trigger>
          <Menu.Portal><Menu.Content className="ad-menu" sideOffset={6}>
            {book.editable&&<Menu.Item onSelect={()=>action("reuse")}><GitCompare size={14}/>从其他柜型复用</Menu.Item>}
            {props.other&&<Menu.Item onSelect={props.other}>{book.target==="AE"?"返回 AE 单门":"系列通用规则"}</Menu.Item>}
          </Menu.Content></Menu.Portal></Menu.Root>}
      </div>
      <div className="ar-flex">
        {undo&&<button onClick={undo} disabled={busy}><Undo2/>撤销</button>}
        {diff.length>0&&<button onClick={()=>action("changes")} disabled={busy}>{diff.length} 处变更</button>}
        {!!nodes.length&&<button onClick={()=>action("check")} disabled={busy} data-error={!!count||!!trial.failure}
          title={trial.failure||"检查规则与边界"}>{count||trial.failure?<CircleAlert/>:<Check/>}
          {trial.loading?"检查中":trial.failure?"重新检查":count?count+" 项问题":"规则检查"}</button>}
        <button disabled={busy} onClick={()=>action("trial")}><Calculator/>试算</button>
        {book.editable&&<>
          <Button variant="secondary" size="sm" disabled={!enabled||(!dirty&&!book.sample)} onClick={()=>action("save")}>保存草稿</Button>
          <Button size="sm" disabled={!canPublish} onClick={()=>action("publish")}>发布</Button>
        </>}
      </div>
    </header>
    <div className="ar-work" data-open={selected}>
      <section className="ar-catalog" aria-label="按位置查看装配规则">
        <div className="ar-query">
          <div className="ar-segments">{filters.map(([value,name])=>
            <button key={value} aria-pressed={view.filter===value} onClick={()=>change({filter:value})}>{name}</button>)}</div>
          <div className="ar-fold-tools" role="group" aria-label="组件收放">
            <button aria-label="全部展开" title="全部展开" disabled={!places.some(folded)}
              onClick={()=>foldAll(false)}><ChevronsUpDown/><span>全部展开</span></button>
            <button aria-label="全部收起" title="全部收起" disabled={places.every(folded)}
              onClick={()=>foldAll(true)}><ChevronsDownUp/><span>全部收起</span></button>
          </div>
          <label><Search/><input type="search" placeholder="物料、型号或编码" aria-label="查找装配规则" value={view.text}
            onChange={e=>change({text:e.target.value})}/></label>
        </div>
        <div className="ar-scroller" ref={scroll} onScroll={e=>{position.current=e.currentTarget.scrollTop;}}>
          <div className="ar-grid ar-columns"><span>物料名称</span><span>装配方式</span><span>生效条件</span><span>每台用量</span><span>操作</span></div>
          {display.map(({place,rows,folders,builtIn})=>{
            const closed=folded(place);
            const label=book.editable?"编辑分组":"查看分组";
            return <section key={place} className="ar-section" data-closed={closed} data-revealing={!closed&&collapsed.includes(place)||undefined}>
              <div className="ar-group">
                <button className="ar-toggle" aria-expanded={!closed} onClick={e=>toggle(place,e.currentTarget)}>
                  <ChevronRight/><span>{place}</span><small>{rows.length+Number(!!builtIn)} 项</small>
                </button>
                {folders.map(f=><button key={f.id} className="ar-group-edit" aria-pressed={current?.id===f.id} disabled={disabled}
                  onClick={()=>reveal(f.id)} title={label+" · "+f.name} aria-label={label+" · "+f.name}
                  data-error={!f.enabled}><PenLine/>{folders.length===1?label:f.name}{!f.enabled?" · 已停用":""}</button>)}
              </div>
              <div className="ar-panel" inert={closed}><div>
                {builtIn&&<div className="ar-grid ar-line">
                  <b className="ar-built-in">{builtIn.name}</b><span className="ar-badge" data-kind="standard">固定标配</span>
                  <span className="ar-description">{builtIn.why}{builtIn.errors.map(msg=><small key={msg} className="ar-error">{msg}</small>)}</span>
                  <span className="ar-count">{builtIn.qty}</span><small className="ar-controls">柜体自带</small>
                </div>}
                <RuleFamilies rows={rows}>{({n,off})=>{
                  const {when,amount}=formula(n,nodes,catalog);
                  const issue=trial.errors.get(n.id);
                  const kind=role(n);
                  const fixed=catalog.get(n.itemId)?.kind==="inner";
                  const kit=nodeKeys(n).some(k=>catalog.get(k)?.kind==="kit");
                  return <div key={n.id} id={"std-"+n.id} className="ar-grid ar-line" data-active={n.id===current?.id}
                    data-off={off} data-edited={changed.has(n.id)}>
                    <button className="ar-title" disabled={disabled} onClick={()=>reveal(n.id)}>
                      <span>{n.name||"未命名"}</span></button>
                    <span className="ar-badge" data-kind={off?"off":kind}>{off?n.enabled?"上级停用":"已停用":names[kind]}</span>
                    <button className="ar-description" disabled={disabled} title={when} onClick={()=>reveal(n.id)}>
                      <span>{when}</span>{issue&&<strong className="ar-error">{issue}</strong>}</button>
                    <span className="ar-count">{fixed?"随技术装配":amount}</span>
                    <div className="ar-controls"><button disabled={disabled} onClick={()=>reveal(n.id)} aria-label={(book.editable?"编辑":"查看")+n.name}>
                      {book.editable?"编辑":"查看"}</button>
                      {book.editable&&<Menu.Root modal={false}><Menu.Trigger disabled={disabled} aria-label={n.name+"更多操作"}><Ellipsis/></Menu.Trigger>
                        <Menu.Portal><Menu.Content className="ad-menu" sideOffset={5} align="end">
                          {!fixed&&<Menu.Item onSelect={()=>add(n.id)}>添加随件</Menu.Item>}
                          <Menu.Item onSelect={()=>{
                            if(current&&current!==n)close();
                            edit(nodes.map(r=>n===r?{...r,enabled:!n.enabled}:r));
                          }}>{n.enabled?"停用":"启用"}规则</Menu.Item>
                          {!fixed&&!kit&&<Menu.Item onSelect={()=>duplicate(n)}>复制规则和随件</Menu.Item>}
                          <Menu.Item onSelect={()=>remove(n)}>删除规则</Menu.Item>
                        </Menu.Content></Menu.Portal></Menu.Root>}
                    </div>
                  </div>;
                }}</RuleFamilies>
              </div></div>
            </section>;
          })}
          {!groupCount&&<div className="ar-empty">{activeFilter?<button onClick={()=>change({text:"",filter:""})}>没有匹配的规则 · 清空筛选</button>:
            book.editable?<button onClick={()=>add("")}>新增第一条装配规则</button>:"当前柜型暂无装配规则"}</div>}
        </div>
      </section>
      {current&&<aside className="ar-drawer" aria-label="规则详情" onKeyDown={e=>{
        if(e.key==="Escape"&&!e.defaultPrevented&&e.currentTarget.contains(e.target as Node)&&
          !(e.target as Element).closest('[aria-expanded="true"]')&&!busy){e.preventDefault();close();}
      }}>
        <header className="ar-flex"><h3 id="ar-title" tabIndex={-1}>{current.name||"新规则"}</h3>
          <button aria-label="收起规则详情" disabled={busy} onClick={()=>close()}><X/></button></header>
        <div ref={content} className="ar-content">
          <div className="ar-note"><b>{applies||"当前柜型"} · {names[role(current)]}</b>
            <span>{formula(current,nodes,catalog).when}</span></div>
          {(owner||followers.length>0)&&<div className="ar-links">
            {owner&&<button onClick={()=>reveal(owner.id)}>{owner.mode==="group"?"所属":"主件"} · {owner.name}</button>}
            {followers.map(p=><button key={p.id} onClick={()=>reveal(p.id)}><CornerDownRight/>{p.name}</button>)}</div>}
          <StandardNodeEditor key={current.id} node={current} nodes={nodes} items={choices} hit={hit?.ruleIndex}
            material={spec.material} tryMaterial={material=>props.setSpec({...spec,material,measurements:{}})}
            readOnly={!enabled} onChange={value=>edit(nodes.map(n=>n===current?value:n))}/>
          {props.manage}
        </div>
        {current.mode!=="group"&&<Readout {...{book,nodes,spec,trial,review}} node={current} update={props.setSpec}
          open={()=>action("trial")} price={()=>openRate("foam")}/>}
        <footer className="ar-flex">
          {book.editable&&<button onClick={()=>close(true)} disabled={busy}>取消本次编辑</button>}
          <Button size="sm" disabled={busy} onClick={()=>close()}>{book.editable?"完成编辑":"关闭"}</Button>
        </footer>
      </aside>}
    </div>
    {rate&&<AssemblyRates start={rate} close={()=>openRate("")}/>}
  </section>;
}

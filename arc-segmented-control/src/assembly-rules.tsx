import {useMemo} from "react";
import {ArrowLeft,ChevronRight,Plus,Search} from "lucide-react";
import Button from "./arc/button/button";
import {arranged,byId,names,role,scope,ruleLabel,ruleSentence} from "./assembly-rule-text";
import {nodeKeys,type Hand} from "./assembly-readout";
import {directory} from "./assembly-directory";
import {RuleFamilies,useRuleView} from "./assembly-rule-groups";
import type {ConfigBook,ConfigNode} from "./standard-api";
import "./assembly-rules.css";

type Props={
  book:ConfigBook;nodes:ConfigNode[];door:Hand;active?:string;busy:boolean;dirty:boolean;
  pending:boolean;reveal:(id:string)=>void;add:()=>void;returnToList?:()=>void;
  save:()=>void;publish:()=>void;
};

export function RuleBoard({book,nodes,door,active,busy,dirty,pending,reveal,add,returnToList,save,publish}:Props){
  const catalog=useMemo(()=>byId(book.items),[book.items]);
  const {view,scroll,position,term,collapsed,change,fold}=useRuleView(book.target,door);
  const plate=useMemo(()=>book.structure?directory(book,door).find(r=>r.id==="@mount"):undefined,[book,door]);
  const sections=useMemo(()=>{
    const groups=arranged(nodes,catalog);
    if(plate&&!groups.some(([place])=>place===plate.section)){
      groups.push([plate.section,{rank:plate.rank,rows:[]}]);
      groups.sort((a,b)=>a[1].rank-b[1].rank);
    }
    return groups;
  },[nodes,catalog,plate]);
  const matches=(values:(string|undefined)[])=>!term||values.join(" ").toLowerCase().includes(term);
  const display=sections.map(([place,section])=>{
    const rows=section.rows.filter(({n})=>matches([place,ruleLabel(n,catalog),
      ...nodeKeys(n).map(k=>catalog.get(k)).flatMap(i=>[i?.name,i?.code,i?.specification])]));
    const builtIn=plate?.section===place&&matches([place,plate.name,...plate.items.map(i=>i.code)])?plate:undefined;
    return {place,rows,builtIn};
  }).filter(s=>s.rows.length||s.builtIn);
  function toggle(place:string,button:HTMLButtonElement){
    const opening=collapsed.includes(place);
    if(!opening&&scroll.current){
      const section=button.closest(".ar-section");
      if(section)scroll.current.scrollTop-=Math.max(0,button.getBoundingClientRect().top-section.getBoundingClientRect().top);
      position.current=scroll.current.scrollTop;
    }
    fold(opening?collapsed.filter(k=>k!==place):[...collapsed,place]);
  }
  return <section className="ab-editor" aria-label="装配规则">
    <header className="ar-tools">
      {returnToList&&<button className="ar-back" onClick={returnToList}><ArrowLeft/>返回清单</button>}
      <b>{scope(book.target)}</b>
      <label className="ar-search"><Search/><input type="search" placeholder="搜索物料" aria-label="搜索物料"
        value={view.text} onChange={e=>change(e.target.value)}/></label>
      {book.editable&&<>
        <Button size="sm" variant={dirty||pending?"secondary":"primary"} disabled={busy} onClick={add}><Plus size={15}/>新增规则</Button>
        {dirty&&<Button variant="secondary" size="sm" disabled={busy} onClick={save}>保存草稿</Button>}
        {(dirty||pending)&&<Button size="sm" disabled={busy||!nodes.length} onClick={publish}>发布</Button>}
      </>}
    </header>
    <div className="ar-work">
      <div className="ar-scroller" ref={scroll} onScroll={e=>{position.current=e.currentTarget.scrollTop;}}>
        <div className="ar-grid ar-columns"><span>物料名称</span><span>装配方式</span><span>装配规则</span><span>操作</span></div>
        {display.map(({place,rows,builtIn})=>{
          const closed=collapsed.includes(place);
          return <section key={place} className="ar-section" data-closed={closed}>
            <div className="ar-group">
              <button type="button" className="ar-toggle" aria-expanded={!closed} onClick={e=>toggle(place,e.currentTarget)}>
                <ChevronRight/><span>{place}</span><small>{rows.length+Number(!!builtIn)} 项</small>
              </button>
            </div>
            <div className="ar-panel" inert={closed}><div>
              {builtIn&&<div className="ar-grid ar-line">
                <b className="ar-built-in">{builtIn.name}</b><span className="ar-badge" data-kind="standard">固定标配</span>
                <span className="ar-description">随柜体自动装配，{builtIn.qty}</span><span className="ar-controls">—</span>
              </div>}
              <RuleFamilies rows={rows}>{({n,off})=>{
                const name=ruleLabel(n,catalog),kind=role(n);
                const description=ruleSentence(n,nodes,catalog);
                return <div key={n.id} id={"std-"+n.id} className="ar-grid ar-line" data-active={n.id===active} data-off={off}>
                  <button className="ar-title" disabled={busy} onClick={()=>reveal(n.id)}>{name}</button>
                  <span className="ar-badge" data-kind={off?"off":kind}>{off?"已停用":names[kind]}</span>
                  <span className="ar-description" title={description}>{description}</span>
                  <div className="ar-controls"><button disabled={busy} onClick={()=>reveal(n.id)}
                    aria-label={(book.editable?"编辑":"查看")+name}>{book.editable?"编辑":"查看"}</button></div>
                </div>;
              }}</RuleFamilies>
            </div></div>
          </section>;
        })}
        {!display.length&&<div className="ar-empty">{term?"未找到匹配的物料":"当前柜型暂无装配规则"}</div>}
      </div>
    </div>
  </section>;
}

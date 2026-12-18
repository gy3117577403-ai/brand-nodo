import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {ArrowRight,Check,Flag,Maximize2,Minimize2,SearchX,ShieldCheck,X} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import Progress from "./arc/progress/progress";
import type {SortState} from "./arc/sortable-data-table/sortable-data-table";
import DirectoryTable from "./directory-table";
import { recent, refreshSnapshot } from "./workspace-snapshot";
import {errorText} from "./standard-config";
import {loadLibrary,subjects,states,isMain,type RecordEntry,type Subject,type Data,type Dims} from "./mount-review";
import {RuleDetail} from "./mount-review-detail";
import {partTitle} from "./part-review-data";
import type {PriceRecord} from "./price-library-api";
import {clearFilter,cleanFilter,criteria,makeDirectory,queueFor,useEvidence,canReview,
  type Filter,type Facet,type Directory} from "./mount-directory-data";
import {StateBar,Sidebar,Toolbar,type Manage} from "./mount-directory-filters";
import {DirectoryEditor,type EditTarget} from "./mount-directory-editor";
import {columns,Preview} from "./mount-directory-parts";
import "./mount-review.css";
import "./roof-review.css";
import "./part-review.css";
import "./mount-directory.css";

type Preferences={filter:Filter;folded:boolean;last:string;top:number;side:number;sort?:SortState};
const resume="nodo.mountReview.list.v2.";
function read(d:Directory):Preferences{
  const blank={filter:clearFilter,folded:false,last:"",top:0,side:0};
  try{
    const v=JSON.parse(localStorage.getItem(resume+d.preferenceKey)??"null");
    if(!v||!Array.isArray(v.filter?.scopes)||!Array.isArray(v.filter?.places)||typeof v.filter.query!=="string")return blank;
    return {...blank,...v,filter:cleanFilter({...clearFilter,...v.filter},d)};
  }catch{return blank;}
}

export type ReviewLaunch={id?:string;scope?:string;dims?:Dims};
type Props={open:boolean;close:()=>void;start?:ReviewLaunch};
export function MountReviewLibrary({open,close,start}:Props){
  const [data,set]=useState<Data>();
  const [error,fail]=useState("");
  const [reload,revive]=useState(0);
  const [filter,filterBy]=useState<Filter>(clearFilter);
  const [sort,sortBy]=useState<SortState>();
  const [edit,manage]=useState<EditTarget>(),[item,preview]=useState<PriceRecord>();
  const [batch,continuous]=useState(false);
  const [wide,max]=useState(false),[small,fold]=useState(false);
  const [active,focus]=useState(""),[queue,order]=useState<string[]>([]);
  const [notice,say]=useState("");
  const [busy,wait]=useState(false),[dirty,change]=useState(false);
  const [discard,ask]=useState<{run:()=>void}>();
  const initial=useRef(start);
  const table=useRef<HTMLDivElement>(null);
  const memory=useRef({top:0,side:0,last:""});
  const again=useCallback(()=>{revive(n=>n+1);},[]);
  const editing=useRef(false);
  editing.current=!!(active||edit||item||busy||dirty);
  useLayoutEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    const warm=!initial.current?.id&&!reload?recent<Data>("mount-directory"):undefined;
    fail("");say("");ask(undefined);change(false);focus("");continuous(false);
    const initialise=(value:Data)=>{
      const prefs=read(value.directory);
      memory.current={last:prefs.last,top:prefs.top,side:prefs.side};
      filterBy(prefs.filter);fold(prefs.folded);sortBy(prefs.sort);
      set(value);
      const target=initial.current;
      if(target?.id){
        const list=subjects(value);
        const match=list.find(q=>q.item.id===target.id&&q.scope===target.scope)??list.find(q=>q.item.id===target.id);
        if(match){
          const relevant=queueFor(list.filter(q=>isMain(q)===isMain(match)));
          order(relevant.map(q=>q.key));focus(match.key);
        }else say("此物料尚未关联 AE，已打开全库。");
        memory.current={last:match?.key??"",top:0,side:0};
        filterBy({...clearFilter,group:match&&!isMain(match)?"related":""});
        initial.current=undefined;
      }
    };
    if(warm)initialise(warm);else set(undefined);
    refreshSnapshot("mount-directory",loadLibrary,controller.signal).then(value=>{
      if(controller.signal.aborted||warm===value)return;
      if(!warm)initialise(value);
      else if(!editing.current){
        filterBy(old=>cleanFilter(old,value.directory));
        set(value);
      }
    }).catch(e=>{
      if(controller.signal.aborted)return;
      if(warm&&editing.current){say(errorText(e));return;}
      set(undefined);fail(errorText(e));
    });
    return ()=>controller.abort();
  },[open,reload]);
  useEffect(()=>{
    if(!notice)return;
    const t=setTimeout(()=>say(""),3400);return ()=>clearTimeout(t);
  },[notice]);
  const list=useMemo(()=>data?subjects(data):[],[data]);
  const entry=list.find(q=>q.key===active);
  const evidence=useEvidence(list,open?filter.advanced:clearFilter.advanced,reload);
  const view=useMemo(()=>data?makeDirectory(list,data.directory,data.info,filter,evidence,sort):undefined,
    [data,list,filter,evidence,sort]);
  const selected=queue.indexOf(active);
  const following=selected<0?undefined:queue.slice(selected+1).find(key=>{
    const candidate=list.find(q=>q.key===key);
    return candidate?.ready&&(canReview(candidate)||(["missing","issue"].includes(filter.status)&&candidate.state===filter.status));
  });
  const siblings=entry?list.filter(q=>q.item.id===entry.item.id&&(!batch||queue.includes(q.key))):[];
  const go=(key="")=>{
    change(false);focus(key);ask(undefined);
    if(key)memory.current.last=key;
  };
  const guard=(action=close)=>{
    if(busy)return;
    if(dirty)ask({run:action});else action();
  };
  const visit=(key?:string)=>guard(()=>{
    if(key&&!queue.includes(key)){
      // Explicit parent/model jump gets its own local context, never a silent all-parts queue.
      continuous(false);
      order(list.filter(q=>q.item.id===list.find(x=>x.key===key)?.item.id).map(q=>q.key));
    }
    go(key);
  });
  const begin=(s:Subject,run=false)=>{
    if(!view)return;
    const cases=run?view.pending:view.ordered;
    continuous(run);order(cases.map(q=>q.key));go(s.key);say("");
  };
  const remember=useCallback(()=>{
    if(!data?.directory.preferenceKey)return;
    try{localStorage.setItem(resume+data.directory.preferenceKey,JSON.stringify({...memory.current,filter,folded:small,sort}));}catch{/* storage unavailable */}
  },[data?.directory.preferenceKey,filter,small,sort]);
  useEffect(()=>{remember();},[active,remember]);
  const waiting=evidence.loading;
  useLayoutEffect(()=>{
    if(!open||active||!data||waiting||!table.current)return;
    const scroll=table.current.querySelector<HTMLElement>("div:has(> table)");
    const nav=table.current.closest(".md-main")?.querySelector<HTMLElement>("nav");
    if(nav)nav.scrollTop=memory.current.side;
    if(scroll)scroll.scrollTop=memory.current.top;
    const last=table.current.querySelector<HTMLButtonElement>(".md-item[data-selected] .md-name");
    if(last&&scroll){
      last.focus({preventScroll:true});
      const box=scroll.getBoundingClientRect(),item=last.getBoundingClientRect();
      if(item.top<box.top+36||item.bottom>box.bottom)scroll.scrollTop+=item.top-box.top-box.height/2;
    }
  },[open,active,!!data,waiting]);
  function update(patch:Partial<Filter>){
    filterBy(old=>{
      const next={...old,...patch};
      if(next.group!=="related"&&next.scopes.includes("unbound")){
        if(patch.scopes)next.group="related";
        else next.scopes=[];
      }
      return next;
    });
    const node=table.current?.querySelector<HTMLElement>("div:has(> table)");
    if(node)node.scrollTop=0;
    memory.current.top=0;memory.current.last="";
  }
  function changed(directory:Directory){
    if(!data)return;
    set({...data,directory:{...directory,preferenceKey:data.directory.preferenceKey}});
    filterBy(f=>cleanFilter(f,directory));
  }
  function saved(log:RecordEntry,next:boolean){
    if(!data||!entry)return;
    const {item,entry:old,scope}=entry;
    const revised={...old,revision:log.revision,active:log.edition??old.active,history:[log,...old.history].filter((e,i)=>i<30||e.matches&&e.edition)};
    set({...data,index:{...data.index,[item.id]:{...data.index[item.id],[scope]:revised}}});
    change(false);
    if(next)go(following);
    say(partTitle(entry.item)+" · "+(log.edition?"V"+log.edition.number+" 已生效":states[log.state])+(next&&!following?"，本轮已结束":""));
  }
  const settings:Manage=(kind,mode)=>manage({kind,mode});
  const props=data&&view?{data,list,view,f:filter,update,manage:settings,folded:small,fold:()=>fold(!small),refresh:again}:undefined;
  const fields=Object.keys(filter.advanced) as Facet[];
  return <Dialog open={open} onOpenChange={v=>{if(!v){if(discard)ask(undefined);else guard();}}}>
    <DialogContent className="arc-workbench-theme fit-dialog mr-dialog" title={entry?partTitle(entry.item):"装配规则库"}
      data-wide={wide||undefined} closeLabel="关闭装配规则库" onPointerDownOutside={e=>e.preventDefault()}
      onEscapeKeyDown={e=>{if(discard||busy||entry){e.preventDefault();if(discard)ask(undefined);else if(entry)visit();}}}>
      <button className="mr-max" type="button" aria-label={wide?"还原窗口":"最大化"} onClick={()=>max(!wide)}>{wide?<Minimize2/>:<Maximize2/>}</button>
      <div className="mr-body" inert={!!discard}>
        {!data||!view||!props?<div className="mr-message" role="status">{error?<>{error}<Button onClick={again}>重新读取</Button></>:<><span className="mr-spin"/>正在读取装配规则…</>}</div>:
        entry?<RuleDetail key={entry.key} subject={entry} data={data} siblings={siblings}
          projectSize={entry.scope===start?.scope?start?.dims:undefined}
          progress={batch?(selected+1)+" / "+queue.length:undefined}
          before={queue[selected-1]} after={queue[selected+1]} advance={!!following} visit={visit} save={saved} guard={guard}
          busy={busy} wait={wait} onDirty={change} refresh={again}/>:<section className="md-library">
          <Toolbar {...props}/>
          <div className="md-main" data-fold={small||undefined} onScrollCapture={e=>{
            if(!open)return;
            const el=e.target as HTMLElement;
            if(el.tagName==="NAV")memory.current.side=el.scrollTop;
            else if(el.querySelector(":scope > table"))memory.current.top=el.scrollTop;
            else return;
            remember();
          }}>
            <Sidebar {...props}/>
            <div className="md-results">
              <StateBar {...props}/>
              {(!!fields.length||small&&filter.group)&&<div className="md-applied">
                {small&&filter.group&&<Button variant="secondary" size="sm" onClick={()=>update({group:""})}>
                  {data.directory.groups.find(g=>g.id===filter.group)?.name??(view.related?"关联参考":"参考模型")}<X/></Button>}
                {fields.map(k=><Button key={k} size="sm" variant="secondary" onClick={()=>{
                  const advanced={...filter.advanced};delete advanced[k];update({advanced});
                }}>{criteria[k]} · {filter.advanced[k]?"是":"否"}<X/></Button>)}
              </div>}
              {evidence.problem&&<div className="md-failure" role="alert">{evidence.problem}<Button variant="ghost" size="sm" onClick={again}>重新读取</Button></div>}
              {!!evidence.failures&&<small className="md-failure">{evidence.failures} 个试装场景需复核，暂未计入孔位或配套筛选</small>}
              <div className="md-table" ref={table} onClick={e=>{
                const hit=e.target as HTMLElement;
                if(!hit.closest("button")){
                  const id=hit.closest("tr")?.querySelector<HTMLElement>("[data-item]")?.dataset.item;
                  const row=view.rows.find(x=>x.id===id);
                  if(row)begin(row.first);
                }
              }}>
                {waiting?<div className="mr-message" role="status">{!evidence.problem&&<><span className="mr-spin"/>正在核对装配资料…</>}</div>:
                !view.rows.length?<div className="mr-message"><SearchX/>没有匹配的物料<Button variant="secondary" size="sm" onClick={()=>update(clearFilter)}>清空筛选</Button></div>:
                <DirectoryTable rows={view.rows} caption="装配规则清单" defaultSort={sort} onSortChange={sortBy}
                  top={memory.current.top} minWidth={871} locate={row=>row.cases.some(c=>c.key===memory.current.last)}
                  columns={columns(view,filter,memory.current.last,s=>begin(s),preview,update,r=>begin(r.first))}/>}
              </div>
            </div>
          </div>
          <footer className="md-footer">
            {view.related?<small>关联参考仅供比对，不计入核对进度</small>:<>
              <div className="md-progress"><ShieldCheck/><span id="mr-progress-description">柜型与门向</span>
                <b>{view.done} / {view.progress.length}</b>
                <Progress value={view.done} max={Math.max(1,view.progress.length)} aria-labelledby="mr-progress-description"/></div>
              <small>{view.independent} 件可独立核对　·　{view.reference} 件仅参考</small>
              <span className="mr-spacer"/>
              <Button disabled={!view.pending.length||waiting} onClick={()=>begin(view.pending[0],true)}
                title={"按当前筛选和排序核对 "+view.pending.length+" 个场景"}>
                {waiting?"读取中":!view.pending.length?"当前无待核对项":view.done?"继续核对":"开始连续核对"}{!!view.pending.length&&<ArrowRight/>}</Button></>}
          </footer>
          <Preview item={item} close={()=>preview(undefined)}/>
          {edit&&<DirectoryEditor selected={edit} data={data} list={list} visible={view.ordered} change={changed} close={()=>manage(undefined)}/>}
        </section>}
      </div>
      {discard&&<div className="mr-discard" role="alertdialog" aria-label="尚未保存"><div>
        <Flag/><strong>放弃尚未保存的校正或备注？</strong>
        <Button autoFocus variant="secondary" onClick={()=>ask(undefined)}>继续编辑</Button>
        <Button variant="danger" onClick={()=>{ask(undefined);change(false);discard.run();}}>放弃修改</Button>
      </div></div>}
      <div role="status" className="mr-toast">{notice&&<span><Check/>{notice}</span>}</div>
    </DialogContent>
  </Dialog>;
}

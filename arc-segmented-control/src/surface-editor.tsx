import {type ComponentProps,createContext,useContext,useEffect,useRef,useState} from "react";
import {WebGLRenderer} from "three";
import {ArrowLeft,Box,ChevronDown,RotateCcw,TriangleAlert} from "lucide-react";
import Button from "./arc/button/button";
import {materialRequest} from "./price-library-api";
import {errorText} from "./standard-config";
import {type Subject,type Data,type Dims,type RecordEntry,identity,labels} from "./mount-review";
import {PositionEditor,locationName,usePlacement} from "./mount-placement";
import {useBoardInspection} from "./mount-face-controls";
import {PanelMenu} from "./mount-board-picker";
import {ParentList} from "./mount-parent-fields";
import {paintBoards} from "./mount-board-thumbs";
import {RuleActions,RulePanel,ValueLine,type RuleSection} from "./rule-workspace";
import {details,step,useRuleFeedback} from "./rule-feedback";
import {Sizes,TrialStage,useTrialData,type Trial} from "./mount-trial";
import {partTitle} from "./part-review-data";
import {axisText,seats} from "./mount-rule-layout";
import type {Target} from "./surface-sites";
import type {ParentSample} from "./mount-parents";
import type {BoardFace} from "./mount-faces";
import type {Face} from "./window-attachment";
import type {Located} from "./mount-rule-layout";
import type {Spec} from "./fitting-layout";

export type Selection={windows?:{seats:Face[];side:Face};key:string;target:Target;dims:Dims;label:string;face?:BoardFace;parent?:ParentSample};
type Context={data:Data;open:(v:Selection)=>void};
export const SurfaceContext=createContext<Context|undefined>(undefined);
type Props={windows?:Selection["windows"];s:Subject;dims:Dims;trial?:Trial;role?:string;index?:number;name?:string;location:string;board?:BoardFace};

type MenuProps=Pick<ComponentProps<typeof PanelMenu>,"root"|"view"|"spec">&{
  editor:ComponentProps<typeof ParentList>["editor"];label:string;
};
// A single interaction contract for the stock part view, welded components,
// the drawing controls and the active trial, including future part types.
export function SurfaceMenu({root,view,spec,editor,label}:MenuProps){
  const {trial}=editor;
  return <PanelMenu root={root} view={view} spec={spec} boards={trial?.sheet.boards}
    mounts={trial?.plan.mounts??[]} reselect onParts={!!editor.parent}
    other={close=><ParentList editor={editor} close={close}/>}>
    <button type="button" className="mp-support mg-support" aria-label="选择安装位置">
      <Box size={17}/>安装面<strong aria-live="polite">{label}</strong><ChevronDown size={15}/>
    </button>
  </PanelMenu>;
}

// Editors with dedicated drawing controls use the same board gallery and the
// same parent chooser. A temporary renderer is needed only while this gallery
// is open, because an internal member scene may have no cabinet.
export function SurfaceSelector({s,dims,trial,role="",index=0,name,location,board,windows}:Props){
  const ctx=useContext(SurfaceContext);
  const [root,display]=useState<HTMLDivElement|null>(null);
  const current=s.entry.active?.sites?.[role||String(index)]?.placement;
  const spec:Spec=trial?.plan.spec??{...dims,model:s.scope==="AE-202"?"AE-202":"AE-101",hinge:s.scope.endsWith(":right")?"right":"left"};
  useEffect(()=>{
    if(!root)return;
    let renderer:WebGLRenderer|undefined;
    try{
      renderer=new WebGLRenderer({antialias:true,alpha:true});
      renderer.setSize(164,164,false);
      paintBoards(renderer,spec,{root},{});
    }catch{
      // Keep keyboard-accessible labels if no additional GPU context is available.
      root.querySelectorAll("canvas").forEach(c=>c.hidden=true);
    }finally{renderer?.dispose();renderer?.forceContextLoss();}
  },[root]);
  if(!ctx||s.project||s.tryScope||!s.ready)return <ValueLine title="安装面">{location}</ValueLine>;
  const selection={key:s.key,dims,windows,target:{role,index},label:name??(role.startsWith("window/")?location:partTitle(s.item))};
  const startHost=(parent:ParentSample)=>ctx.open({...selection,parent});
  const pick=(face:BoardFace)=>ctx.open({...selection,face});
  const value=current?.host?undefined:current??board;
  return <div className="ur-placement">
    <SurfaceMenu root={display} spec={spec} view={{value,moving:s.item.id,pick}} label={current?locationName(current):location}
      editor={{context:{data:ctx.data,s,ready:true,setParent:()=>{}},trial,parent:current?.host,startHost}}/>
    {current&&<Button size="sm" variant="ghost" onClick={()=>ctx.open(selection)}>调整安装位置</Button>}
  </div>;
}

export function SurfaceSummary({p,check=false}:{p:Located;check?:boolean}){
  return <div className="br-section">
    <ValueLine title="配件基准">{seats[p.layout.seat]} · {p.turn*90}°</ValueLine>
    <ValueLine title="定位">{axisText(p,"x")} · {axisText(p,"y")}</ValueLine>
    <ValueLine title="法向偏移">{p.layout.gap} mm</ValueLine>
    {check&&<ValueLine title="实物配合">待确认</ValueLine>}
  </div>;
}

export function SurfaceAssembly({s,dims}:{s:Subject;dims:Dims}){
  const ctx=useContext(SurfaceContext)!;
  const trial=useTrialData(s,ctx.data.items,dims);
  return <TrialStage s={s} instance={0} trialData={trial} boardView={undefined}
    moves={{}} pick={()=>{}} original={false} all={false} apply={()=>{}} adjust={false}/>;
}

export function SurfaceEditor({s,data,selection,back,undo,save,onDirty,busy,wait}:{
  s:Subject;data:Data;selection:Selection;back:()=>void;undo:()=>void;save:(log:RecordEntry)=>void;
  onDirty:(v:boolean)=>void;busy:boolean;wait:(v:boolean)=>void;
}){
  const {target}=selection;
  const current=s.entry.active?.sites?.[target.role||String(target.index)]?.placement;
  const [dims,resize]=useState(selection.dims),[sizing,expand]=useState(false);
  const [tab,select]=useState<RuleSection>("place");
  const [parent,setParent]=useState<ParentSample|undefined>(()=>selection.parent??(!selection.face&&current?.host?
    {id:current.host.id,count:current.host.count}:undefined));
  const [fault,fail]=useState(""),[reset,restore]=useState(false);
  const request={target,bare:!parent};
  const trialData=useTrialData(s,data.items,dims,undefined,false,undefined,undefined,parent,undefined,request);
  const {trial,held,ready}=trialData;
  const view=useBoardInspection(s.key,true);
  const e=usePlacement(trial??held,true,view,{s,data,sampleParent:parent,setParent,ready});
  const started=useRef(false),saving=useRef(false);
  useEffect(()=>{
    if(!ready||!e.initial||started.current)return;
    started.current=true;
    if(selection.parent)e.startHost(selection.parent);
    else if(selection.face)e.boardView?.pick(current&&!current.host&&current.board===selection.face.board?current:selection.face);
    else e.set(e.initial);
  },[ready,e.initial]);
  const changed=reset||e.changed;
  useEffect(()=>onDirty(changed),[changed,onDirty]);
  useEffect(()=>fail(""),[e.draft,tab,dims,reset]);
  const pick=e.draft?.kind==="panel"?e.draft:undefined;
  const problem=fault||trialData.error||(!reset&&e.problem)||(!reset&&ready&&!e.initial?"未找到对应的安装实例":"");
  const blocked=!ready||!e.offer||!reset&&(!pick||!!e.pending||!!e.problem||!e.selected?.site);
  async function store(){
    if(blocked||saving.current||busy)return;
    saving.current=true;wait(true);fail("");
    try{
      const record=await materialRequest<RecordEntry>("mount-reviews",{...identity(s),operation:"surface",...request,
        dims,sampleParent:parent,supportToken:e.offer?.token,...reset?{restoreSite:true}:{placement:pick}});
      onDirty(false);save(record);
    }catch(error){fail(errorText(error));help.show("save",errorText(error));}
    finally{wait(false);saving.current=false;}
  }
  const label=(selection.label===partTitle(s.item)?s.item.code:selection.label)+(e.offer?.kind==="panel"&&(e.offer.surface?.count??0)>1?" · "+(target.index+1)+" 号":"");
  const help=useRuleFeedback({subject:label+" · 安装面",pending:trialData.busy||!!e.pending,
    reasons:[details(problem||(!e.offer?"缺少当前安装面数据":"尚未匹配可用的安装位置"),
      "请核对安装面、父件和当前实例。",step("查看安装位置",()=>select("place")),step("重新试装",trialData.retry))]});
  return <section className="mr-detail br-editor ur-editor" aria-label="安装面编辑">
    <div className="mr-detailbar site-bar">
      <Button size="sm" variant="ghost" disabled={busy} onClick={back}><ArrowLeft/>返回</Button>
      <b title={label}>{label}</b><span>{labels[s.scope]}</span>
      <Button size="sm" variant="secondary" disabled={busy} aria-expanded={sizing} title="调整试装柜体尺寸"
        onClick={()=>expand(!sizing)}>{[dims.width,dims.height,dims.depth].join(" × ")} mm<ChevronDown/></Button>
      <span className="mr-spacer"/>
      {current&&!reset&&<Button variant="ghost" size="sm" disabled={busy} onClick={()=>{restore(true);setParent(undefined);}}><RotateCcw/>恢复原安装面</Button>}
    </div>
    {sizing&&<Sizes s={s} dims={dims} change={resize}/>}
    <div className="mr-split" inert={busy}>
      <TrialStage s={s} boardView={reset?undefined:e.boardView&&{...e.boardView,close:back}} placement={reset?undefined:e}
        trialData={trialData} instance={reset?target.index:0} pick={()=>{}} moves={{}} adjust={false} original={false} all={false} apply={()=>{}}/>
      <RulePanel tab={tab} select={select} meta={<span>V{s.entry.active?.number??1} · {changed?"试装":current?"已生效":"当前规则"}</span>}>
        {!reset&&e.problem&&!e.selected?.site&&<div className="mr-callout" role="alert">{e.problem}</div>}
        {reset?<ValueLine title="安装面">恢复原装配基准</ValueLine>:<>
          {tab==="check"&&pick&&<div className="br-section">
            <h4>{selection.label}</h4>
            <ValueLine title="安装面">{locationName(pick)}</ValueLine>
            <ValueLine title="配件基准">{seats[pick.layout.seat]} · {pick.turn*90}°</ValueLine>
            <ValueLine title="定位">{axisText(pick,"x")} · {axisText(pick,"y")}</ValueLine>
          </div>}
          <PositionEditor editor={e} section={tab}/>
          {tab==="check"&&pick&&<div className="br-section">
            <ValueLine title="安装范围">{!ready?"计算中":e.problem||!e.selected?.site?"未通过":"符合当前尺寸规则"}</ValueLine>
            <ValueLine title="实物配合">{e.selected?.hardware==="seal"?"密封胶示意 · 待确认":"待确认"}</ValueLine>
          </div>}
        </>}
      </RulePanel>
    </div>
    <footer className="mr-foot">
      <div className="br-status" role="status" data-warn={!!problem||undefined}>
        {problem?<><TriangleAlert/><span title={problem}>{problem}</span></>:changed?"修改未保存":""}
      </div><span className="mr-spacer"/>
      <RuleActions help={help} editOnly tab={tab} select={select} changed={changed} busy={busy} undo={undo} save={store} blocked={blocked}/>
    </footer>
    {help.dialog}
  </section>;
}

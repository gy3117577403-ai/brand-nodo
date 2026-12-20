import {SurfaceSelector,SurfaceMenu,SurfaceSummary} from "./surface-editor";
import type {RuleSection} from "./rule-workspace";
import {useMemo,useState,useEffect,useRef} from "react";
import {startPosition,solveSite,inheritWindows,type SurfaceOffer} from "./surface-sites";
import {Box,RotateCcw} from "lucide-react";
import {axisText,initLayout,seatDatum,seats,atPoint,onBoard,mm,type Located,type Panel} from "./mount-rule-layout";
import {PanelFields,WindowFields,windowSpace} from "./mount-rule-fields";
import Button from "./arc/button/button";
import {pose,overlaps,type Mount,type Rule,type Size} from "./fitting-layout";
import {type Datum,type Surface} from "./datum-layout";
import {boardNames,faceTitle,installedFace,doorPanel,type BoardFace} from "./mount-faces";
import type {Inspector} from "./mount-face-controls";
import type {Trial} from "./mount-trial";
import {accepts} from "./mount-registry";
import {isFace,seatName} from "./window-attachment";
import {sides,type OutfitPart} from "./outfit-layout";
import {fixture} from "./assembly-layout";
import type {Correction} from "./review-pose";
import {partTitle} from "./part-review-data";
import {hostTitle,bindChildren,type ParentRule,type ParentSample,type HostOffer,type ParentChoice} from "./mount-parents";
import {ParentFields,chooseHost,type Context} from "./mount-parent-fields";
import "./mount-placement.css";
import "./mount-parent.css";

export type WindowSeat={kind:"window";parent:string;version:number;side:string;clearance?:number};
export type Placement=Panel|WindowSeat;
type Draft=Located|WindowSeat;
export type Support={token:string}&({kind:"panel";surface?:SurfaceOffer["surface"];asset?:string;version?:number;canopy?:OutfitPart;topMove?:Correction;parent?:HostOffer;bounds:[Size,Size];datum:Datum;digest:string}|
  {kind:"window";parent:string;version:number;name:string;number:number;windows:string[];options?:Record<string,Pick<OutfitPart,"width"|"height"|"depth"|"seat"|"issue">>});
export type WindowPick={apertureOnly?:boolean;parent:string;side?:string;turn:number;pick:(side:string)=>void};
export const locationName=(p:Placement)=>p.kind==="window"?"底座"+sides[p.side]+"窗":p.host?hostTitle(p.host):boardNames[p.board]+faceTitle(p);
export function placementText(p:Placement){
  const location=locationName(p);
  if(p.kind==="window")return location+" · 随窗居中"+(p.clearance?" · 最小留边 "+p.clearance+" mm":"");
  if(!p.layout)return location+" · 偏移 "+p.x+" / "+p.y+" mm · "+p.turn*90+"°";
  const l=p.layout,v={...p,layout:l};
  return [location,seats[l.seat],l.measure==="edge"?"按外缘":"按基准点",axisText(v,"x"),axisText(v,"y"),
    p.turn*90+"°",l.gap?"法向 "+l.gap+" mm":"",l.clearance?"最小留边 "+l.clearance+" mm":"",
    l.fit==="extend"?"允许外伸":l.fit==="contain"?"自动内移":"越界停止"].filter(Boolean).join(" · ");
}
function equal(a:Draft,b?:Draft){
  if(a.kind==="window"&&b?.kind==="window")return a.parent===b.parent&&a.version===b.version&&a.side===b.side&&a.clearance===b.clearance;
  if(a.kind!=="panel"||b?.kind!=="panel")return false;
  return JSON.stringify(a.host)===JSON.stringify(b.host)&&a.board===b.board&&a.inside===b.inside&&a.x===b.x&&a.y===b.y&&a.turn===b.turn&&
    Object.entries(a.layout).every(([k,v])=>v===b.layout[k as keyof Located["layout"]]);
}
function onTop(p:Located){return p.board==="top"&&!p.inside&&!p.host;}
function originalRoof(turn=0):Located{
  return {kind:"panel",board:"top",inside:false,x:0,y:0,turn,
    layout:{across:"center",vertical:"center",measure:"edge",seat:"model",gap:0,clearance:0,fit:"extend"}};
}
function origin(trial:Trial,m:Mount,offer:Support):Draft|undefined{
  if(offer.kind==="panel"&&offer.surface)return startPosition(m,trial.plan.spec,offer as SurfaceOffer);
  const saved=trial.sheet.rows.find(r=>!r.depth&&r.id===m.material.id)?.mountEdition;
  if(saved&&!saved.native&&Object.keys(saved.moves).length&&!(offer.kind==="panel"&&offer.canopy))return;
  const current=saved?.placement;
  if(offer.kind==="window")return m.outfit?.side?{kind:"window",side:m.outfit.side,parent:offer.parent,version:offer.version,
    clearance:current?.kind==="window"?current.clearance??0:0}:undefined;
  if(offer.canopy&&current?.kind!=="panel")return originalRoof(offer.topMove?.[5]);
  const v=installedFace(m,trial.plan.spec);
  if(!v||v.board==="inner")return;
  if(current?.kind==="panel"&&current.layout)return {...current,layout:current.layout};
  // Old panel editions measure from the pin. Legacy boxes use their edges.
  return {kind:"panel",...v,x:m.rule.x,y:m.rule.y,layout:initLayout(m,offer.datum),
    turn:m.pose?m.rule.turn:v.inside?(4-m.rotation)%4:m.rotation};
}

// Project the draft through the production solver. Only the trial's selected
// instance is replaced; the previous plan and mesh assets remain immutable.
function preview(trial:Trial,m:Mount,offer:Support,p:Draft){
  const {spec,mounts}=trial.plan;
  let candidate:Mount;
  if(p.kind==="panel"&&offer.kind==="panel"){
    if(offer.surface){
      const h=p.host,host=offer.parent,plane=host?.faces.find(f=>f.id===h?.face);
      const link=h&&host&&plane&&h.id===host.id&&host.version===h.version&&host.digest===h.digest?
        {...h,plane,bounds:host.bounds,asset:host.asset,kind:host.kind}:undefined;
      if(h&&!link)return;
      const {count,role}=offer.surface;
      candidate=solveSite(spec,m,role,{placement:p,source:offer as SurfaceOffer,count,link},mounts.filter(x=>x.material.id===h?.id));
      if(!candidate.site)return {...trial,problem:candidate.issue,pieces:[candidate]};
      const others=mounts.filter(x=>x.id!==m.id).map(q=>q.outfit?.parent?{...q}:q);
      const conflict=others.find(other=>(other.pose||!other.hardware||other.direction)&&overlaps(candidate,other));
      if(conflict)candidate.issue||="与"+partTitle(conflict.material)+"重叠";
      const next=[...others,candidate];
      if(!role)inheritWindows(next);
      return {...trial,problem:candidate.issue,plan:{...trial.plan,mounts:next},pieces:[candidate]};
    }
    const canopy=offer.canopy;
    if(canopy&&onTop(p)){
      const c=canopy;
      candidate=fixture(m.material,0,"weld",spec.hinge,(c.left??(spec.width-c.width)/2)+c.width/2,
        spec.height+c.height/2,[c.width,c.height,c.depth],c.issue);
      candidate.outfit=c;candidate.editionPose=offer.topMove;
      return {...trial,problem:c.issue,pieces:[candidate],plan:{...trial.plan,
        mounts:[...mounts.filter(q=>q.material.id!==m.material.id),candidate]}};
    }
    const surface=(doorPanel(p.board)?"door":p.board) as Surface;
    const rule:Rule={...m.rule,frame:undefined,face:p.board==="door:left"?"left":p.board==="door:right"?"right":spec.hinge,
      side:p.inside?"inside":"outside",across:p.layout.across,vertical:p.layout.vertical,x:p.x,y:p.y,turn:p.turn};
    const fitting={...m.material.fitting!,...(canopy?{canopy,size:offer.bounds[1],revision:0,rules:{}}:{}),
      template:"panel" as const,datum:{...seatDatum(offer.datum,offer.bounds,p.layout),surface,profile:m.material.fitting?.datum?.profile},
      bounds:offer.bounds,digest:offer.digest};
    candidate=pose(spec,{...m.material,fitting},canopy?offer.bounds[1]:m.size,rule,m.index);
    const others=mounts.filter(x=>x.material.id!==m.material.id);
    if(p.host){
      const h=p.host,source=offer.parent,plane=source?.faces.find(f=>f.id===h.face);
      if(!source||!plane||source.id!==h.id||source.version!==h.version||source.digest!==h.digest)return;
      const {asset,bounds,kind}=source;
      const host:ParentRule={...h,plane,asset,bounds,kind};
      fitting.datum.host=host;fitting.datum.pitch=0;
      const group=others.filter(x=>x.material.id===h.id);
      const parts=Array.from({length:h.mode==="each"?source.count:1},(_,index)=>({...candidate,index}));
      const {issue,children}=bindChildren(spec,parts,group,host);
      if(!children.length)return {...trial,problem:issue,pieces:[],plan:{...trial.plan,mounts:others}};
      for(const child of children){
        const conflict=others.find(o=>overlaps(o,child));
        if(conflict)child.issue||="与"+partTitle(conflict.material)+"重叠";
      }
      return {...trial,problem:issue||children.find(q=>q.issue)?.issue||"",pieces:children,
        plan:{...trial.plan,mounts:[...others,...children]}};
    }
    const conflict=others.find(other=>other.id!==m.id&&(other.pose||!other.hardware||other.direction)&&overlaps(candidate,other));
    if(conflict)candidate.issue||="与"+partTitle(conflict.material)+"重叠";
  }else if(p.kind==="window"&&offer.kind==="window"&&m.outfit){
    const host=mounts.find(x=>x.material.id===p.parent&&x.outfit?.kind==="base");
    if(!host?.outfit)return;
    const panel={...m.outfit,...offer.options?.[p.side],side:p.side,parent:p.parent};
    candidate={...m,outfit:panel,editionPose:host.editionPose};
    const space=windowSpace(p,host.outfit,panel);
    candidate.issue=host.issue||panel.issue||(Math.min(...space)<(p.clearance??0)?"盖板与底座边缘间距不足":"");
  }else return;
  return {...trial,problem:candidate.issue,plan:{...trial.plan,mounts:[...mounts.filter(q=>q.material.id!==m.material.id),candidate]},pieces:[candidate]};
}

export function usePlacement(trial:Trial|undefined,enabled:boolean,view:Inspector,context:Context){
  const [draft,set]=useState<Draft>();
  const [gallery,setGallery]=useState<HTMLDivElement|null>(null);
  const offer=trial?.sheet.support,surface=offer?.kind==="panel"?offer.surface:undefined;
  const m=surface?trial?.pieces.find(q=>q.index===surface.index):trial?.pieces[0];
  const initial=useMemo(()=>trial&&m&&offer?origin(trial,m,offer):undefined,[trial,m,offer]);
  const {setParent,ready}=context;
  const [pending,awaitHost]=useState<ParentSample>();
  const [pinMode,markPoint]=useState(false);
  const [overview,showAll]=useState(false);
  const original=useRef<Draft|undefined>(undefined);
  if(!draft&&initial)original.current=initial;
  const source=offer?.kind==="panel"?offer.parent:undefined;
  const active=(enabled||!!draft)&&!!view&&!!initial;
  const startHost=(sample:ParentSample)=>{
    if(!draft&&initial)set(initial);
    setParent(sample);awaitHost(sample);markPoint(false);showAll(false);
  };
  useEffect(()=>{
    if(ready&&pending&&pending.id===source?.id&&draft?.kind==="panel"&&source){
      set(chooseHost(draft,source,context.data,context.s.scope));
      awaitHost(undefined);
    }
  },[ready,pending,source,draft,context.data,context.s.scope]);
  const live=useMemo(()=>trial&&m&&offer&&draft?preview(trial,m,offer,draft):undefined,[trial,m,offer,draft]);
  const selected=live?.pieces[0];
  const parent=draft?.kind==="panel"?draft.host:undefined;
  const problem=live?.problem||(!live&&parent&&!pending?"请重新选择安装面":"");
  const parentMounts=trial?.plan.mounts.filter(t=>t.material.id===parent?.id)??[];
  const target=selected?.rule.frame?.parent??parentMounts[parent?.index??0]?.id??parentMounts[0]?.id;
  const facePick=parent&&draft?.kind==="panel"&&source&&target?{target,source,point:pinMode,
    targets:parent.mode==="each"?parentMounts.map(q=>q.id):undefined,
    pick:(id:string,at?:[number,number])=>{
      const face=source.faces.find(f=>f.id===id);
      if(!face)return;
      const next=chooseHost(draft,source,context.data,context.s.scope,face);
      if(pinMode&&at){
        next.host={...next.host!,point:at};
        next.layout={...next.layout,measure:"pin",across:"center",vertical:"center"};
        next.x=0;next.y=0;markPoint(false);
      }
      set(next);
    }}:undefined;
  const value=useMemo(()=>draft?.kind==="panel"&&!draft.host?{board:draft.board,inside:draft.inside}:undefined,[draft?.kind,!!parent,
    draft?.kind==="panel"&&draft.board,draft?.kind==="panel"&&draft.inside]);
  function pick(v:BoardFace){
    if(!trial||initial?.kind!=="panel"||v.board==="inner"||!accepts(trial.sheet.boards,v))return;
    const before=draft?.kind==="panel"?draft:initial;
    const next=offer?.kind==="panel"&&offer.canopy&&v.board==="top"&&!v.inside?
      originalRoof(offer.topMove?.[5]):onBoard(before,v,m!.hand);
    setParent(undefined);awaitHost(undefined);markPoint(false);
    const moved=v.at&&preview(trial,m!,offer!,next)?.pieces[0];
    if(offer?.kind==="panel"&&offer.canopy&&onTop(next)&&equal(next,original.current)){set(undefined);return;}
    set(moved?.pose&&v.at?atPoint(next,moved,v.at):next);
  }
  const reset=()=>{setParent(undefined);awaitHost(undefined);markPoint(false);showAll(false);};
  const back=()=>{reset();set(undefined);view?.close();};
  const panel=active&&initial.kind==="panel";
  const base=active&&initial.kind==="window"?trial?.plan.mounts.find(q=>q.material.id===initial.parent&&q.outfit?.kind==="base"):undefined;
  const windowPick:WindowPick|undefined=base&&initial?.kind==="window"&&offer?.kind==="window"?{
    parent:base.id,turn:base.editionPose?.[5]??0,side:draft?.kind==="window"?draft.side:undefined,
    pick:side=>{if(offer.windows.includes(side))set({...(draft?.kind==="window"?draft:initial),side});}}:undefined;
  const boardView=panel?{value,pick,close:back,moving:m!.id}:windowPick?undefined:view;
  const modelPreview=useMemo(()=>!draft&&initial&&trial&&m&&offer&&active&&!("canopy" in offer)?
    preview(trial,m,offer,initial)?.pieces[0]:undefined,[draft,trial,m,offer,initial,active]);
  return {draft,initial,offer,live,modelPreview,boardView,windowPick,base,selected,back,set,gallery,setGallery,context,
    startHost,source,pending,parent,problem,facePick,overview,showAll,markPoint,fallback:m,trial,
    start:active?()=>{reset();set(original.current??initial);}:undefined,changed:!!draft&&(!!surface&&!surface.current||!equal(draft,original.current)||!!context.s.entry.newPanel&&!context.s.entry.active?.placement),
    change:draft?.kind==="panel"&&!(offer?.kind==="panel"&&offer.canopy&&onTop(draft))?(r:Rule)=>set({...draft,x:mm(r.x),y:mm(r.y)}):undefined};
}
export type PlacementEditor=ReturnType<typeof usePlacement>;

export function PositionEditor({editor:e,section}:{editor:PlacementEditor;section:RuleSection}){
  const {offer}=e,p=e.draft??e.initial;
  const m=e.selected??e.modelPreview??e.fallback;
  if(!p||!m||!offer)return null;
  const first=e.context.s.entry.newPanel&&!e.context.s.entry.active?.placement&&!e.draft;
  const native=p.kind==="panel"&&offer.kind==="panel"&&offer.canopy&&onTop(p);
  return <div className="ur-placement">
    {section==="place"&&<>
      {p.kind==="panel"&&e.boardView&&e.trial?
        <SurfaceMenu root={e.setGallery} view={{...e.boardView,value:first||p.host?undefined:{board:p.board,inside:p.inside}}}
          editor={e} spec={e.trial.plan.spec} label={first?"选择板件或部件":p.host?p.host.name:locationName(p)}/>:
        p.kind==="window"&&e.trial?<SurfaceSelector s={e.context.s} dims={{width:e.trial.plan.spec.width,height:e.trial.plan.spec.height,depth:e.trial.plan.spec.depth}} trial={e.trial} role={"window/"+p.side}
          location={isFace(p.side)?seatName(p.side,e.base?.editionPose?.[5]):locationName(p)}/>:
        <div className="mp-support"><Box size={17}/><span>{offer.kind==="window"?offer.name:"安装面"}</span>
          <strong aria-live="polite">{p.kind==="window"&&isFace(p.side)?seatName(p.side,e.base?.editionPose?.[5]):locationName(p)}</strong></div>}
      {p.kind==="panel"&&p.host&&e.source&&<ParentFields editor={{...e,draft:p}} p={p} host={p.host} source={e.source}/>}
    </>}
    {!first&&!native&&p.kind==="panel"&&m.pose&&offer.kind==="panel"?
      <PanelFields section={section} envelope={e.context.s.entry.newPanel} p={p} m={m} datum={offer.datum} set={e.set}/>:
      p.kind==="window"&&m.site?.role==="window/"+p.side?<SurfaceSummary p={m.site.placement} check={section==="check"}/>:
      p.kind==="window"&&e.base?.outfit&&m.outfit&&offer.kind==="window"?
      <WindowFields section={section} p={p} host={e.base.outfit} part={m.outfit} turn={e.base.editionPose?.[5]} windows={offer.windows} set={e.set}/>:null}
  </div>;
}

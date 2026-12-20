import {SurfaceSelector,SurfaceSummary} from "./surface-editor";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {ArrowRight,ArrowUpRight,Check,ClipboardList,FileStack,History,Info,Move,RefreshCw,Repeat2,Scan} from "lucide-react";
import {createPortal} from "react-dom";
import {ValueLine,type RuleSection} from "./rule-workspace";
import {RoofHoles} from "./roof-holes";
import {RoofList} from "./roof-viewers";
import {type CanopyRules} from "./mount-parameter-studio";
import {locationName} from "./mount-placement";
import {axisNames,axisText,seats} from "./mount-rule-layout";
import {installedFace} from "./mount-faces";
import Button from "./arc/button/button";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {NumberField} from "./arc/number-field/number-field";
import {materialRequest} from "./price-library-api";
import {identity} from "./mount-review";
import {errorText} from "./standard-config";
import Segments from "./arc/segmented-control/segmented-control";
import Table,{type DataColumn} from "./arc/sortable-data-table/sortable-data-table";
import {type Correction,zero} from "./review-pose";
import {Adjust,roofDirection,type Trial} from "./mount-trial";
import {type ReviewProps,useOriginals} from "./roof-review";
import {RoofDrawings,listColumns,type Originals} from "./roof-viewers";
import {mm,partTitle,type PositionField,type ReviewView,writePose} from "./part-review-data";
import {PartDiagram} from "./part-diagram";
import {mechanismFor,MechanismTrial} from "./part-mechanism";

type Properties=ReviewProps & {
  section:RuleSection;tools:HTMLDivElement|null;branch?:ReactNode;fields?:ReactNode;canopy?:CanopyRules;
  namedLocation?:string;first?:boolean;panelEditor?:boolean;
  instance:number;pick:(i:number)=>void;all:boolean;sync:(v:boolean)=>void;
  parent?:{name:string;key:string};visit:(key:string)=>void;orphan:boolean;
};
type Field={name:string;value:ReactNode};
type Popup="holes"|"drawing"|"list"|"info"|"mechanism";

export function Bill({trial,included,pending}:{trial:Trial;included:Originals["included"];
  pending?:Pick<Properties,"s"|"dims"|"moves">}){
  const {pieces}=trial;
  const [update,set]=useState<Trial["sheet"]>();
  const [error,fail]=useState("");
  const [retry,again]=useState(0);
  const token=pending&&JSON.stringify({...identity(pending.s),dims:pending.dims,previewMoves:pending.moves});
  useEffect(()=>{
    if(!token)return;
    const ctrl=new AbortController();
    materialRequest<Trial["sheet"]>("mount-trial",JSON.parse(token),ctrl.signal)
      .then(data=>{if(!ctrl.signal.aborted)set(data);})
      .catch(e=>{if(!ctrl.signal.aborted)fail(errorText(e));});
    return ()=>ctrl.abort();
  },[token,retry]);
  if(token&&!update)return <div className="mr-message" role={error?"alert":"status"}>
    {error?<>{error}<Button variant="secondary" size="sm" onClick={()=>{fail("");again(n=>n+1);}}>重试</Button></>:"正在更新配套尺寸…"}
  </div>;
  const sheet=update??trial.sheet;
  const focus=pieces[0].material,view=sheet.reviewView;
  const rows=[focus.id,...view?.related??[]].flatMap(id=>{
    const r=sheet.rows.find(q=>q.id===id&&!q.depth);
    return r?[{name:partTitle(r)+(r.rod?.length?" · "+r.rod.length+" mm":""),
      source:r.kind==="accessory"?"自制件":"采购件",quantity:r.perUnit+" "+(r.unit||"件")}]:[];
  });
  for(const item of included)rows.push({name:item.name,source:"总成内含",quantity:item.quantity*pieces.length+" 件"});
  for(const kit of view?.kits??[])rows.push({name:kit.name,source:"安装配套",quantity:kit.perUnit+" "+(kit.unit||"套")});
  return <div className="roof-list">
    <div className="roof-bar"><strong>{partTitle(focus)}</strong><span>{sheet.spec.model} · 单柜用量</span></div>
    <div className="roof-table"><Table rows={rows} rowKey="name" columns={listColumns} caption="配套清单"/></div>
    <small>{included.length?"内含焊件不重复计价。":"仅显示本次安装涉及的物料。"}</small>
  </div>;
}

function direction(view:ReviewView,pose:Correction){
  if(view.kind==="slope")return roofDirection(false,pose);
  const turn=view.turn===null?0:pose[view.turn];
  const [original,reverse]=({
    lock:["传动轴下偏","传动轴上偏"],box:["盒口朝上","盒口朝下"],bar:["横向安装","上下调转"],
    rail:["原向安装","前后调转"],lamp:["原向安装","前后调转"],strip:["原向安装","前后调转"],
    base:["原向安装","前后调转"],rod:["扁杆立装","绕长轴 180°"]
  } as Partial<Record<ReviewView["kind"],string[]>>)[view.kind]??["原向安装","旋转 180°"];
  return turn===0?original:turn===2?reverse:"旋转 "+turn*90+"°";
}

export function PartPanel({s,boardView,section,tools,branch,fields,canopy,namedLocation,first,panelEditor,scopeName,items,dims,trial,moves,edit,editing,preview,linked,original,dirty,
  restore,select,note,source,adjacent,instance,pick,all,sync,parent,visit,orphan}:Properties){
  const [popup,open]=useState<Popup>();
  const [wide,enlarge]=useState(false);
  const [advanced,more]=useState(false);
  const anchor=useRef<HTMLElement|null>(null),scroller=useRef<HTMLDivElement>(null);
  const typing=useRef<number|undefined>(undefined),pending=useRef<number|undefined>(undefined);
  const {query,files,retry}=useOriginals(s);
  const item=s.item,name=partTitle(item),view=trial?.sheet.reviewView;
  const mechanism=!s.ready?mechanismFor(item.code):undefined;
  const seat=view?.seats[instance],pose=original?zero:moves[instance]??zero;
  const editable=!!trial&&!original&&!restore&&!panelEditor;
  const adjusting=editing&&!preview&&!original&&editable;
  const ready=!!trial?.sheet.rows.some(r=>r.id===item.id&&!r.depth);
  const data=items.find(p=>p.id===view?.parent);
  const group=parent??(data?{key:data.id+"@"+s.scope,name:partTitle(data)}:undefined);
  useEffect(()=>{scroller.current?.scrollTo(0,0);more(false);},[preview,editing]);
  useEffect(()=>{
    if(popup||pending.current===undefined||!adjusting)return;
    const field=scroller.current?.querySelector<HTMLInputElement>('[data-axis="'+pending.current+'"] input');
    if(field){field.focus();field.select();pending.current=undefined;}
  },[trial,popup,adjusting,instance]);
  function show(page:Popup){
    anchor.current=document.activeElement as HTMLElement;
    enlarge(false);open(page);
  }
  function adjust(index?:number){
    if(!adjusting)select("place");
    pending.current=index;
  }
  function change(axis:number,delta:number){
    if(!delta||!trial)return;
    const next={...moves},first=typing.current!==axis;
    typing.current=axis<3&&document.activeElement?.closest(".roof-number input")?axis:undefined;
    for(let i=0;i<trial.pieces.length;i++){
      if(i!==instance&&!all)continue;
      const v:Correction=[...(moves[i]??zero)];
      v[axis]=axis<3?Math.min(5000,Math.max(-5000,mm(v[axis]+delta))):(v[axis]+delta)%4;
      writePose(next,i,v);
    }
    if(!adjusting)select("place");
    edit(next,first);
  }
  function position({label,axis,value,sign}:PositionField){
    const relative=view?.kind==="base"||view?.kind==="slope";
    // Live paired trials can be a few keystrokes behind the numeric input.
    // Remove the displacement already present in the returned seat first.
    const applied=linked&&view?.kind==="lock"?
      trial?.sheet.rows.find(r=>r.id===item.id&&!r.depth)?.mountEdition?.moves[instance]?.[axis]??0:undefined;
    const n=mm(value+(applied!=null?(pose[axis]-applied)*sign:linked&&!relative?0:pose[axis]*sign));
    const caption=label.includes("偏移")&&n===0?(axis===0?"居中":"原位"):n+" mm";
    if(!adjusting)return caption;
    const base=mm(n-pose[axis]*sign);
    const step=Math.round(base*1000)%10===0 ? .01 : .001;
    return <div className="roof-number" data-axis={axis} onBlurCapture={()=>{typing.current=undefined;}}
      onPointerDownCapture={()=>{typing.current=undefined;}}
      onKeyDownCapture={e=>{if(e.key==="Enter"||e.key.startsWith("Arrow"))typing.current=undefined;}}>
      <NumberField label={label} value={n} step={step} largeStep={1} suffix=" mm" size="sm" limitHint={false}
        formatOptions={{maximumFractionDigits:3}} min={base-5000} max={base+5000} onValueChange={v=>change(axis,(v-n)*sign)}/>
    </div>;
  }
  const piece=trial?.pieces[instance]??trial?.pieces[0];
  const target=piece?.site?.placement??s.entry.active?.placement;
  const location=piece?.site?locationName(piece.site.placement):namedLocation??(target?locationName(target):seat?.location??s.place);
  // A cover follows a window. Its drawing shows the parent's cabinet holes.
  // A box moved off its original support must not inherit the old door drilling.
  const cover=view?.kind==="cover";
  const showDatum=!panelEditor||cover||!dirty&&view?.kind==="box";
  const count=showDatum?view?.panels.reduce((n,p)=>n+p.points.length,0)??0:0;
  const conflict=showDatum&&view?.panels.some(p=>p.points.some(t=>t.conflict));
  const changeable=s.ready&&!!view&&!panelEditor;
  const title={holes:canopy?"联动孔位":view?.action??"定位点",drawing:"原始图纸",list:"配套清单",info:"物料详情",mechanism:"机构试装"};
  const size=piece?.size.map(mm).join(" × ");
  const drawing=files?.sheets.length;
  const opening=piece?.outfit?.points;
  const controls=!!seat?.axes.length||view?.turn!=null;
  const facts=source.filter(([k])=>!["装配分类","位置标签","物料编码","规格","安装位置","物料名称","安装","水平","垂直","中心距底","宽 × 深 × 高","安装孔距"].includes(k));
  const sizes=<div className="br-section">
    <h4>{panelEditor?"配件外形":"装配尺寸"}</h4>
    {piece?.outfit?<ValueLine title="宽 × 深 × 高">{[piece.outfit.width,piece.outfit.depth,piece.outfit.height].join(" × ")} mm</ValueLine>:
      size?<ValueLine title="模型外形">{size} mm</ValueLine>:item.specification&&<ValueLine title="原规格">{item.specification}</ValueLine>}
    {view?.kind==="rod"&&<ValueLine title="装配长度">{view.length} mm</ValueLine>}
    {view?.kind==="tube"&&<ValueLine title="焊接管长">25 mm</ValueLine>}
    {view?.kind==="hinge"&&piece?.tubeLength!=null&&<ValueLine title="配套管长">{piece.tubeLength} mm</ValueLine>}
    {view?.kind==="inner"&&<ValueLine title="随动方式">内门与立柱同步</ValueLine>}
    {!!piece?.outfit?.pitchX&&<ValueLine title="安装孔距">{piece.outfit.pitchX} × {piece.outfit.pitchY} mm</ValueLine>}
    {!panelEditor&&!canopy&&facts.slice(0,5).map(([k,v],i)=><ValueLine key={i} title={k}>{v}</ValueLine>)}
  </div>;
  const paired=s.scope==="AE-202"&&(view?.kind==="hinge"||view?.kind==="tube");
  const sibling=view?.kind==="seal";
  return <>
    {tools&&createPortal(<>
      <Button size="sm" variant="ghost" disabled={!files||(!drawing&&!files.failed)}
        title={files?.failed?"重试载入图纸":drawing?"原始图纸":"无匹配图纸"} onClick={()=>files?.failed?retry():show("drawing")}>
        {files?.failed?<RefreshCw/>:<FileStack/>}{files?.failed?"重试":"图纸"}</Button>
      <Button size="sm" variant="ghost" disabled={!ready||first} onClick={()=>show("list")}><ClipboardList/>清单</Button>
      <Button size="sm" variant="ghost" onClick={()=>select("history")} disabled={!!restore||dirty}><History/>记录</Button>
      <Button variant="ghost" size="sm" aria-label="物料详情" title="物料详情" onClick={()=>show("info")}><Info/></Button>
    </>,tools)}
    <div className="ur-part" ref={scroller}>
      {branch??<>
      {trial&&trial.pieces.length>1&&<div className="part-picker" data-paired={paired||undefined}>
        {paired&&view?<><Segments fullWidth label="选择门扇" value={String(instance%2)}
          options={[{value:"0",label:"左门"},{value:"1",label:"右门"}]} onValueChange={v=>pick(instance-instance%2+Number(v))}/>
          <Segments fullWidth label="选择高度" value={String(Math.floor(instance/2))}
            options={view.seats.filter((_,i)=>i%2===0).map((seat,i)=>({value:String(i),label:seat.label.slice(1)}))}
            onValueChange={v=>pick(Number(v)*2+instance%2)}/></>:
          <Segments fullWidth label="选择安装实例" value={String(instance)}
            options={trial.pieces.map((_,i)=>({value:String(i),label:view?.seats[i]?.label??String(i+1)}))}
            onValueChange={v=>pick(Number(v))}/>}
      </div>}
      {orphan&&<p role="alert">当前实例已减少。<Button size="sm" variant="ghost" onClick={()=>edit({})}>清空校正</Button></p>}
      {section==="place"&&<>
        {(!panelEditor||canopy)&&<div className="br-section">
          <h4>安装基准</h4>
          {!panelEditor&&(group&&!s.ready?<ValueLine title="所属总成">{partTitle(group)}</ValueLine>:
            <SurfaceSelector s={s} dims={dims} trial={trial} index={piece?.index??instance} location={location}
              board={piece&&trial?installedFace(piece,trial.plan.spec):boardView?.value}/>)}
          {view?.turn!=null&&!panelEditor&&!piece?.site&&<ValueLine title="安装方向">
            <Button variant="secondary" size="sm" disabled={!editable}
              title={"绕"+["左右轴","前后轴","竖直轴"][view.turn-3]+"旋转 "+view.step*90+"°"}
              onClick={()=>change(view.turn!,view.step)}>{direction(view,pose)}<Repeat2/></Button></ValueLine>}
          {!s.ready&&s.reason&&<span className="ur-note">{s.reason}</span>}
        </div>}
        {fields}
        {piece?.site&&!panelEditor&&<SurfaceSummary p={piece.site.placement}/>}
        {!panelEditor&&!canopy&&s.ready&&trial&&!piece?.site&&<div className="br-section">
          <h4>位置调整</h4>
          {seat?.axes.map(a=><ValueLine key={a.axis} title={a.label}>{position(a)}</ValueLine>)}
          {(!controls||!view)&&adjusting&&<Adjust parts={trial.pieces} instance={instance} moves={moves} apply={edit} together={all} sync={sync} hideGroup/>}
          {adjusting&&trial.pieces.length>1&&<label className="part-sync"><input type="checkbox" checked={all} onChange={e=>sync(e.target.checked)}/>同步全部 {trial.pieces.length} 件</label>}
          {adjusting&&paired&&<small>同高度左右同步</small>}
          {adjusting&&sibling&&<small>横向与进深同步</small>}
          {adjusting&&controls&&<details className="roof-axes" open={advanced} onToggle={e=>more(e.currentTarget.open)}>
            <summary>更多轴向调整</summary>
            {advanced&&<Adjust parts={trial.pieces} instance={instance} moves={moves} apply={edit} together={all} sync={sync} hideGroup/>}
          </details>}
          {adjacent}
        </div>}
        {group&&<Button size="sm" variant="secondary" onClick={()=>visit(group.key)}>前往{partTitle(group)}<ArrowRight/></Button>}
      </>}
      {section==="size"&&<>
        {sizes}
        {fields}
        {first&&<Button size="sm" variant="secondary" onClick={()=>select("place")}>选择安装面<ArrowRight/></Button>}
        {piece?.site&&!panelEditor&&<SurfaceSummary p={piece.site.placement}/>}
        {!piece?.site&&!fields&&!panelEditor&&!canopy&&!!seat?.axes.length&&<div className="br-section">
          <h4>定位尺寸</h4>{seat.axes.map(a=><ValueLine key={a.axis} title={a.label}>{position(a)}</ValueLine>)}
        </div>}
      </>}
      {section==="check"&&<>
        <div className="br-section">
          <h4>装配关系</h4>
          <ValueLine title="柜型与门向">{scopeName}</ValueLine>
          <ValueLine title="安装位置">{first?"未选择":location}</ValueLine>
          {s.ready&&trial&&!first&&<ValueLine title="安装数量">{trial.pieces.length} 件</ValueLine>}
          {piece?.site?<ValueLine title="实物配合">待确认</ValueLine>:s.ready&&!first&&<ValueLine title={cover?"底座与柜体":"安装孔位"}>
            {canopy&&opening?.length?<Button variant="secondary" size="sm" onClick={()=>show("holes")}>查看 {opening.length} 个孔<ArrowUpRight/></Button>:
              count?<Button className="roof-holes-link" size="sm" variant="ghost" data-conflict={conflict||undefined} onClick={()=>show("holes")}>
                <Scan/>{view?.action??"查看孔位"} · {count} 处<ArrowUpRight/></Button>:
              trial?"无独立孔位数据":"—"}</ValueLine>}
          {canopy&&canopy.pin>=0&&opening?.[canopy.pin]&&<ValueLine title={(canopy.pin+1)+" 号孔"}>
            距左 {opening[canopy.pin].x} · 距前 {opening[canopy.pin].y} mm</ValueLine>}
          {!piece?.site&&showDatum&&!cover&&view?.note&&<span className="ur-note">{view.note}</span>}
          {mechanism&&<Button variant="secondary" size="sm" onClick={()=>show("mechanism")}><Move/>机构试装</Button>}
          {conflict&&<p role="alert" className="mr-callout">安装孔位存在冲突</p>}
          {!s.ready&&s.reason&&<span className="ur-note">{s.reason}</span>}
        </div>
        {fields}
        {trial?.problem&&<p className="mr-callout">{trial.problem}</p>}
      {!!s.entry.history[0]&&!s.entry.history[0].matches&&<p className="mr-callout">模型或规则已变化，旧版记录仍可查看。</p>}
      {note&&<p className="mr-callout">{note}</p>}
      {!!trial?.sheet.warnings.length&&<details><summary>装配提示 · {trial.sheet.warnings.length}</summary>
        {trial.sheet.warnings.map((msg,i)=><p key={i}>{msg}</p>)}</details>}
      </>}
      </>}
    </div>
    <Dialog open={!!popup} onOpenChange={next=>{if(!next)open(undefined);}}>
      <DialogContent className="arc-workbench-theme fit-dialog mr-dialog roof-popup" data-page={popup} data-wide={wide||undefined}
        title={popup?name+" · "+title[popup]:name} closeLabel="关闭预览"
        onCloseAutoFocus={e=>{e.preventDefault();anchor.current?.focus({preventScroll:true});}}>
        <div className="mr-body roof-content">
          {popup==="mechanism"&&mechanism&&<MechanismTrial item={mechanism} s={s} dims={dims}/>}
          {popup==="holes"&&canopy&&<RoofHoles s={{...s,tryScope:true}} parameters={canopy.rule.parameters} items={items}
            dims={dims} moves={moves} initialOriginal={false} adjust={()=>{open(undefined);select("place");}}/>}
          {popup==="holes"&&!canopy&&view&&<PartDiagram s={s} items={items} dims={dims} moves={moves} initialOriginal={original}
            instance={instance} adjust={editable&&changeable?(i)=>{anchor.current=null;pick(i);adjust(view.seats[i]?.axes[0]?.axis);open(undefined);}:undefined}/>}
          {popup==="drawing"&&files&&<RoofDrawings name={name} sheets={files.sheets} query={query} wide={wide} enlarge={enlarge}/>}
          {popup==="list"&&trial&&canopy&&<RoofList trial={trial} quantity={trial.pieces.length} included={files?.included??[]}/>}
          {popup==="list"&&!canopy&&trial&&<Bill trial={trial} included={files?.included??[]}
            pending={!linked&&!original&&Object.keys(moves).length?{s,dims,moves}:undefined}/>}
          {popup==="info"&&<div className="roof-info">
            <dl className="mr-facts">{[["物料名称",item.name],["物料编码",item.code],["原规格",item.specification],
              ["模型版本",item.version?"V"+item.version:""],["规则来源",s.type],...source].map(([k,v],i)=>v?
              <div key={i}><dt>{k}</dt><dd>{v}</dd></div>:null)}</dl>
            {!!s.usage.length&&<details><summary>数量与选用条件</summary>{s.usage.map((line,i)=><p key={i}>{line}</p>)}</details>}
            {!!trial&&<details><summary>同柜配套物料</summary>{trial.sheet.rows.filter(q=>q.id!==item.id&&!q.depth)
              .map(q=><p key={q.id}>{q.name} × {q.perUnit}</p>)}</details>}
          </div>}
        </div>
      </DialogContent>
    </Dialog>
  </>;
}

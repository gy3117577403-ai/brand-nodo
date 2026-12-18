import {useEffect,useRef,useState,type ReactNode} from "react";
import {ArrowRight,ArrowUpRight,Check,ClipboardList,FileStack,History,Info,Move,RefreshCw,Repeat2,Scan} from "lucide-react";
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
  instance:number;pick:(i:number)=>void;all:boolean;sync:(v:boolean)=>void;
  parent?:{name:string;key:string};visit:(key:string)=>void;orphan:boolean;
};
type Field={name:string;value:ReactNode};
type Popup="holes"|"drawing"|"list"|"info"|"mechanism";

function Bill({trial,included,pending}:{trial:Trial;included:Originals["included"];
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

export function PartPanel({s,items,dims,trial,moves,edit,editing,preview,linked,releasing,original,dirty,version,
  restore,select,status,note,source,adjacent,instance,pick,all,sync,parent,visit,orphan}:Properties){
  const [popup,open]=useState<Popup>();
  const [wide,enlarge]=useState(false);
  const [advanced,more]=useState(false);
  const anchor=useRef<HTMLElement|null>(null),scroller=useRef<HTMLDivElement>(null);
  const typing=useRef<number|undefined>(undefined),pending=useRef<number|undefined>(undefined);
  const {query,files,retry}=useOriginals(s);
  const item=s.item,name=partTitle(item),view=trial?.sheet.reviewView;
  const mechanism=!s.ready?mechanismFor(item.code):undefined;
  const seat=view?.seats[instance],pose=original?zero:moves[instance]??zero;
  const editable=!!trial&&!original&&!restore;
  const adjusting=editing&&!preview&&!original;
  const ready=!!trial?.sheet.rows.some(r=>r.id===item.id&&!r.depth);
  const data=items.find(p=>p.id===view?.parent);
  const group=parent??(data?{key:data.id+"@"+s.scope,name:partTitle(data)}:undefined);
  const current=restore?"回退到 V"+restore:preview?"V"+version+" → V"+(version+1):original?"原位对照":
    dirty?"未保存":releasing?"待生效":s.ready?"当前值":group?"随总成核对":"资料核对";
  const columns:DataColumn<Field>[]=[
    {key:"name",label:preview?"联动预览":"装配属性",sortable:false,width:"34%"},
    {key:"value",label:current,numeric:true,sortable:false,width:"66%",render:(_,row)=>row.value}
  ];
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
    if(!adjusting)select("adjust");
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
    if(!adjusting)select("adjust");
    edit(next,first);
  }
  function position({label,axis,value,sign}:PositionField){
    const relative=view?.kind==="base"||view?.kind==="slope";
    const n=mm(value+(linked&&!relative?0:pose[axis]*sign));
    const caption=label.includes("偏移")&&n===0?(axis===0?"居中":"原位"):n+" mm";
    if(!adjusting)return <Button variant="ghost" size="sm" disabled={!editable}
      title={"调整"+label} onClick={()=>adjust(axis)}>{caption}<Move/></Button>;
    const base=mm(n-pose[axis]*sign);
    const step=Math.round(base*1000)%10===0 ? .01 : .001;
    return <div className="roof-number" data-axis={axis} onBlurCapture={()=>{typing.current=undefined;}}
      onPointerDownCapture={()=>{typing.current=undefined;}}
      onKeyDownCapture={e=>{if(e.key==="Enter"||e.key.startsWith("Arrow"))typing.current=undefined;}}>
      <NumberField label={label} value={n} step={step} largeStep={1} suffix=" mm" size="sm" limitHint={false}
        formatOptions={{maximumFractionDigits:3}} min={base-5000} max={base+5000} onValueChange={v=>change(axis,(v-n)*sign)}/>
    </div>;
  }
  const rows:Field[]=[],add=(name:string,value:ReactNode)=>rows.push({name,value});
  add("生效范围",s.scope==="reference"?"未绑定":s.scope.split(":")[0]);
  if(item.specification?.includes("钢"))add("材质",item.specification.replace("配置",""));
  if(s.ready){
    add("安装位置",seat?.location??s.place);
    if(view?.turn!=null){
      const axis=view.turn;
      add("安装方向",<Button variant="ghost" size="sm" disabled={!editable}
        title={"绕"+["左右轴","前后轴","竖直轴"][axis-3]+"旋转 "+view.step*90+"°"}
        onClick={()=>change(axis,view.step)}>{direction(view,pose)}<Repeat2/></Button>);
    }
    if(view?.kind==="rod")add("装配长度",view.length+" mm");
    if(view?.kind==="tube")add("焊接管长","25 mm");
    if(view?.kind==="hinge")add("配套管长",(trial?.pieces[instance]?.tubeLength??21.2)+" mm");
    if(view?.kind==="inner")add("安装方式","内门与立柱同步");
    for(const field of seat?.axes??[])add(field.label,position(field));
    const count=view?.panels.reduce((n,p)=>n+p.points.length,0)??0;
    const conflict=!!linked&&view?.panels.some(p=>p.points.some(t=>t.conflict));
    add("加工",count&&view?<Button className="roof-holes-link" size="sm" variant="ghost"
      data-conflict={conflict||undefined} onClick={()=>show("holes")}><Scan/>{view.action} · {count} 处<ArrowUpRight/></Button>:
      trial?"无独立孔位":"—");
  }else{
    if(group)add("所属总成",partTitle(group));
    else add("核对方式",s.scope==="reference"?"原件对照":"随机构核对");
    for(const [k,v] of source.slice(0,4))add(k,<span className="part-wrap">{v}</span>);
    add("加工",mechanism&&mechanism!=="stop"?<Button className="roof-holes-link" size="sm" variant="ghost"
      onClick={()=>show("mechanism")}><Scan/>随机构核对焊点<ArrowUpRight/></Button>:"无独立孔位");
  }
  add("图纸与清单",<div className="roof-resources">
    <Button size="sm" variant="secondary" loading={!files} title={files?.failed?"重试载入图纸":!files?"正在查找图纸":files.sheets.length?"查看原图":"暂无匹配图纸"}
      disabled={!files||(!files.failed&&!files.sheets.length)} data-ready={!!files?.sheets.length||undefined}
      onClick={()=>files?.failed?retry():show("drawing")}>{files?.failed?<RefreshCw/>:<FileStack/>}{files?.failed?"重试":"图纸"}</Button>
    <Button size="sm" variant="secondary" disabled={!ready} data-ready={ready||undefined}
      title={ready?"查看配套清单":"无独立清单"} onClick={()=>show("list")}><ClipboardList/>清单</Button>
  </div>);
  const changeable=s.ready&&(!view||!!seat?.axes.length||view.turn!==null);
  const title={holes:view?.action??"定位点",drawing:"原始图纸",list:"配套清单",info:"物料详情",mechanism:"机构试装"};
  const paired=s.scope==="AE-202"&&(view?.kind==="hinge"||view?.kind==="tube");
  const sibling=view?.kind==="seal";
  return <>
    <div className="roof-head part-head"><strong title={item.name}>{name}</strong>{status}
      <span className="mr-spacer"/>
      <Button variant="ghost" size="sm" aria-label="物料详情" title="物料详情" onClick={()=>show("info")}><Info/></Button>
      <Button variant="ghost" size="sm" title="查看版本与回退记录" disabled={!!restore} onClick={()=>select("history")}><History/>记录</Button>
    </div>
    <div className="mr-editor roof-editor part-review" ref={scroller}>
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
      <div className="roof-table"><Table rows={rows} columns={columns} rowKey="name" caption={name+"装配属性"}/></div>
      {orphan&&<p role="alert">本规格的实例数量已减少。<Button size="sm" variant="ghost" onClick={()=>edit({})}>清空校正</Button></p>}
      {trial?.problem&&<p className="mr-callout">{trial.problem}</p>}
      {!preview&&!original&&<div className="roof-actions">
        {mechanism&&<Button variant="secondary" size="sm" onClick={()=>show("mechanism")}><Move/>机构试装</Button>}
        {changeable&&<Button size="sm" variant={adjusting?"ghost":"secondary"} disabled={!trial} onClick={()=>select(adjusting?"rule":"adjust")}>
          {adjusting?<Check/>:<Move/>}{adjusting?"完成调整":view?.kind==="rod"?"调整方向":"调整位置"}</Button>}
        {group&&<Button size="sm" variant="secondary" onClick={()=>visit(group.key)}>
          {s.ready?"前往":"核对"}{partTitle(group)}<ArrowRight/></Button>}
        {!group&&(adjusting?trial&&trial.pieces.length>1?
          <label className="part-sync"><input type="checkbox" checked={all} onChange={e=>sync(e.target.checked)}/>同步全部 {trial.pieces.length} 件</label>:
          <span>可拖动三维轴微调</span>:adjacent)}
      </div>}
      {adjusting&&paired&&<small>同一高度的左右两侧同步调整</small>}
      {adjusting&&sibling&&<small>横向与进深同步，上下间距可单独调整</small>}
      {adjusting&&trial&&<details className="roof-axes" open={advanced} onToggle={e=>more(e.currentTarget.open)}>
        <summary>更多轴向调整</summary>
        {advanced&&<Adjust parts={trial.pieces} instance={instance} moves={moves} apply={edit} together={all} sync={sync} hideGroup/>}
      </details>}
      {!s.ready&&s.reason&&!source.some(([,v])=>v===s.reason)&&<p className="mr-callout">{s.reason}</p>}
      {!!s.entry.history[0]&&!s.entry.history[0].matches&&<p className="mr-callout">模型或规则已变化，旧版记录仍可查看。</p>}
      {note&&<p className="mr-callout">{note}</p>}
      {!!trial?.sheet.warnings.length&&<details><summary>装配提示 · {trial.sheet.warnings.length}</summary>
        {trial.sheet.warnings.map((msg,i)=><p key={i}>{msg}</p>)}</details>}
    </div>
    <Dialog open={!!popup} onOpenChange={next=>{if(!next)open(undefined);}}>
      <DialogContent className="arc-workbench-theme fit-dialog mr-dialog roof-popup" data-page={popup} data-wide={wide||undefined}
        title={popup?name+" · "+title[popup]:name} closeLabel="关闭预览"
        onCloseAutoFocus={e=>{e.preventDefault();anchor.current?.focus({preventScroll:true});}}>
        <div className="mr-body roof-content">
          {popup==="mechanism"&&mechanism&&<MechanismTrial item={mechanism} s={s} dims={dims}/>}
          {popup==="holes"&&view&&<PartDiagram s={s} items={items} dims={dims} moves={moves} initialOriginal={original}
            instance={instance} adjust={editable&&changeable?(i)=>{anchor.current=null;pick(i);adjust(view.seats[i]?.axes[0]?.axis);open(undefined);}:undefined}/>}
          {popup==="drawing"&&files&&<RoofDrawings name={name} sheets={files.sheets} query={query} wide={wide} enlarge={enlarge}/>}
          {popup==="list"&&trial&&<Bill trial={trial} included={files?.included??[]}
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

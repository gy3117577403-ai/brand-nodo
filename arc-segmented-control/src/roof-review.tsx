import {useEffect,useRef,useState,type ReactNode} from "react";
import {ArrowUpRight,Check,ClipboardList,FileStack,History,Info,Move,RefreshCw,Repeat2,Scan} from "lucide-react";
import Button from "./arc/button/button";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {NumberField} from "./arc/number-field/number-field";
import Table,{type DataColumn} from "./arc/sortable-data-table/sortable-data-table";
import {materialRequest,type PriceRecord} from "./price-library-api";
import {outfitCodes} from "./outfit-layout";
import {type Changes,type Correction,zero} from "./review-pose";
import {type Dims,type Subject} from "./mount-review";
import {Adjust,roofDirection,type Trial} from "./mount-trial";
import {RoofHoles} from "./roof-holes";
import {RoofDrawings,RoofList,type Originals} from "./roof-viewers";

export const roofSample=(p:PriceRecord)=>p.code===outfitCodes.weld&&p.selectable!==false;
export type ReviewProps={
  s:Subject;items:PriceRecord[];dims:Dims;trial?:Trial;moves:Changes;edit:(moves:Changes,first?:boolean)=>void;
  editing:boolean;preview:boolean;linked:boolean;releasing:boolean;original:boolean;dirty:boolean;version:number;restore?:number;
  select:(mode:string)=>void;status:ReactNode;note:string;source:[string,string][];adjacent:ReactNode;
};
type Property={name:string;value:ReactNode};
const names={holes:"联动孔位",drawing:"原始图纸",list:"配套清单",info:"物料详情"};
type Popup=keyof typeof names;

export function useOriginals(s:Subject){
  const query=new URLSearchParams({id:s.item.id,scope:s.scope,stamp:s.entry.stamp}).toString();
  const [count,again]=useState(0);
  const [result,set]=useState<Originals & {query:string;failed?:boolean}>();
  useEffect(()=>{
    const request=new AbortController();
    materialRequest<Originals>("review-sheets?"+query,undefined,request.signal)
      .then(data=>{if(!request.signal.aborted)set({query,...data});})
      .catch(()=>{if(!request.signal.aborted)set({query,sheets:[],included:[],failed:true});});
    return ()=>request.abort();
  },[query,count]);
  return {query,files:result?.query===query?result:undefined,retry:()=>{set(undefined);again(n=>n+1);}};
}
const round=(v:number)=>Math.round(v*100)/100;

// While drag handles move the mesh locally, project the same delta onto the original
// panel coordinates. A linked trial already has the server's final positions.
function foldConflicts(trial:Trial|undefined,linked:boolean,[dx,dy,dz,a,b,c]:Correction){
  const plate=trial?.sheet.reviewPlate,part=trial?.pieces[0]?.outfit;
  if(!trial||!plate||!part||dz||a||b)return [];
  if(linked||!(dx||dy||c))return plate.conflicts;
  const {width,hinge}=trial.plan.spec;
  return part.points.flatMap((pt,i)=>{
    const x=pt.x-width/2,y=pt.y-part.front-part.depth/2;
    const [rx,ry]=[[x,y],[-y,x],[-x,-y],[y,-x]][c];
    const u=round(pt.u+(hinge==="right"?-1:1)*(dx+rx-x)),v=round(pt.v-(dy+ry-y));
    return Math.min(u,plate.width-u,v,plate.depth-v)<pt.diameter/2+plate.clearance?[i]:[];
  });
}

export function RoofPanel({s,items,dims,trial,moves,edit,editing,preview,linked,releasing,original,dirty,version,
  restore,select,status,note,source,adjacent}:ReviewProps){
  const [popup,open]=useState<Popup>();
  const [wide,enlarge]=useState(false);
  const [advanced,more]=useState(false);
  const anchor=useRef<HTMLElement|null>(null),scroller=useRef<HTMLDivElement>(null);
  const typing=useRef<number|undefined>(undefined);
  const pendingAxis=useRef<number|undefined>(undefined);
  const {query,files,retry}=useOriginals(s);
  useEffect(()=>{scroller.current?.scrollTo(0,0);more(false);},[preview,editing]);
  useEffect(()=>{
    if(!popup&&trial&&pendingAxis.current!==undefined&&editing&&!preview){
      const input=scroller.current?.querySelector<HTMLInputElement>('[data-axis="'+pendingAxis.current+'"] input');
      if(input){input.focus();input.select();pendingAxis.current=undefined;}
    }
  },[trial,popup,editing,preview]);
  const part=trial?.pieces[0]?.outfit;
  const bom=trial?.sheet.rows.find(r=>r.id===s.item.id&&!r.depth);
  const pose=original?zero:moves[0]??zero;
  const [dx,dy,dz,a,b,c]=pose;
  const base=part?part.front+part.depth-dims.depth:0;
  const rear=round(base+dy+(part&&c%2?(part.width-part.depth)/2:0));
  const editable=!!trial&&!original&&!restore;
  const adjusting=editing&&!preview&&!original;
  const offPlane=!!(dz||a||b);
  const invalid=foldConflicts(trial,linked,pose);
  const prior=s.entry.history[0];
  const current=restore?"回退到 V"+restore:preview?"V"+version+" → V"+(version+1):original?"原位对照":dirty?"未保存":releasing?"待生效":"当前值";
  const columns:DataColumn<Property>[]=[
    {key:"name",label:preview?"联动预览":"装配属性",sortable:false,width:"34%"},
    {key:"value",label:current,numeric:true,sortable:false,width:"66%",render:(_,row)=>row.value}
  ];
  function set(index:number,value:number){
    const next:Correction=[...pose];
    next[index]=round(value);
    if(pose[index]===next[index])return;
    const first=typing.current!==index;
    typing.current=index<2&&document.activeElement?.closest(".roof-number input")?index:undefined;
    if(!adjusting)select("adjust");
    edit(next.some(Boolean)?{0:next}:{},first);
  }
  function show(page:Popup){
    anchor.current=document.activeElement as HTMLElement;
    enlarge(false);open(page);
  }
  function adjust(index:number){
    if(!adjusting)select("adjust");
    pendingAxis.current=index;
  }
  function offset(index:number,label:string,value:number,caption:string){
    if(!part)return "—";
    if(!adjusting)return <Button variant="ghost" size="sm" disabled={!editable} onClick={()=>adjust(index)} title={"调整"+label}>
      {caption}<Move/></Button>;
    const bias=value-pose[index];
    return <div className="roof-number" data-axis={index} onBlurCapture={()=>{typing.current=undefined;}}
      onPointerDownCapture={()=>{typing.current=undefined;}}
      onKeyDownCapture={e=>{if(e.key==="Enter"||e.key.startsWith("Arrow"))typing.current=undefined;}}>
      <NumberField label={label} step={.1} largeStep={1} value={value} suffix=" mm" size="sm" limitHint={false}
        formatOptions={{maximumFractionDigits:2}} min={-5000+bias} max={5000+bias} onValueChange={n=>set(index,n-bias)}/>
    </div>;
  }
  const rows:Property[]=[
    {name:"生效范围",value:s.scope.split(":")[0]},
    {name:"安装位置",value:"柜体顶部"},
    {name:"安装方向",value:<Button variant="ghost" size="sm" disabled={!editable} title="前后调转 180°"
      onClick={()=>set(5,(c+2)%4)}>{roofDirection(true,pose)}<Repeat2/></Button>},
    {name:adjusting?"左右偏移":"水平位置",value:offset(0,"左右偏移",dx,dx?(dx<0?"左移 ":"右移 ")+Math.abs(dx)+" mm":"居中")},
    {name:adjusting?"后伸量":"前后位置",value:offPlane?"待贴合":offset(1,"后伸量",rear,(rear>=0?"后伸 ":"内缩 ")+Math.abs(rear)+" mm")},
    {name:"加工",value:<Button className="roof-holes-link" variant="ghost" size="sm" disabled={!part?.points.length||offPlane}
      data-conflict={!!invalid.length||undefined} onClick={()=>show("holes")}><Scan/>联动孔位{part?" · "+part.points.length+" 处":""}<ArrowUpRight/></Button>},
    {name:"图纸与清单",value:<div className="roof-resources">
      <Button size="sm" variant="secondary" title={files?.failed?"重试载入图纸":!files?"正在查找图纸":files.sheets.length?"查看原图":"暂无匹配图纸"}
        disabled={!files||(!files.failed&&!files.sheets.length)} data-ready={!!files?.sheets.length||undefined}
        onClick={()=>files?.failed?retry():show("drawing")}>{files?.failed?<RefreshCw/>:<FileStack/>}{files?.failed?"重试":"图纸"}</Button>
      <Button size="sm" variant="secondary" disabled={!bom} data-ready={!!bom||undefined}
        title={bom?"查看防雨顶清单":"暂无配套清单"} onClick={()=>show("list")}><ClipboardList/>清单</Button>
    </div>}
  ];
  return <>
    <div className="roof-head"><strong>防雨顶</strong>{status}
      <span className="mr-spacer"/>
      <Button variant="ghost" size="sm" aria-label="物料详情" title="物料详情" onClick={()=>show("info")}><Info/></Button>
      <Button variant="ghost" size="sm" title="查看版本与回退记录" disabled={!!restore} onClick={()=>select("history")}><History/>记录</Button>
    </div>
    <div className="mr-editor roof-editor" ref={scroller}>
      <div className="roof-table"><Table rows={rows} columns={columns} rowKey="name" caption="防雨顶装配属性"/></div>
      {!!invalid.length?<button type="button" className="roof-conflict" onClick={()=>show("holes")}>
        {invalid.map(i=>i+1).join("、")} 号孔靠近折边 · 查看孔位 <ArrowUpRight/></button>:
      trial?.problem&&<p className="mr-callout">{trial.problem}</p>}
      {offPlane&&<p className="mr-callout">偏离安装面，仅供试装。<Button size="sm" variant="ghost"
        disabled={!editable} onClick={()=>edit({0:[dx,dy,0,0,0,c]})}>贴合顶板</Button></p>}
      {!preview&&!original&&<div className="roof-actions">
        <Button size="sm" variant={adjusting?"ghost":"secondary"} disabled={!trial} onClick={()=>select(adjusting?"rule":"adjust")}>
          {adjusting?<Check/>:<Move/>}{adjusting?"完成调整":"调整位置"}</Button>
        {adjusting?<span>左负右正 · 可拖动三维轴</span>:adjacent}
      </div>}
      {adjusting&&trial&&<details className="roof-axes" open={advanced} onToggle={e=>more(e.currentTarget.open)}>
        <summary>更多轴向调整</summary>
        {advanced&&<Adjust parts={trial.pieces} instance={0} moves={moves} apply={edit} together={false} sync={()=>{}}/>}
      </details>}
      {!!prior&&!prior.matches&&<p className="mr-callout">模型或规则已变化，旧版记录仍可查看。</p>}
      {note&&<p className="mr-callout">{note}</p>}
      {!!trial?.sheet.warnings.length&&<details><summary>装配提示 · {trial.sheet.warnings.length}</summary>
        {trial.sheet.warnings.map((msg,i)=><p key={i}>{msg}</p>)}</details>}
    </div>
    <Dialog open={!!popup} onOpenChange={next=>{if(!next)open(undefined);}}>
      <DialogContent className="arc-workbench-theme fit-dialog mr-dialog roof-popup" data-page={popup} data-wide={wide||undefined}
        title={popup?"防雨顶 · "+names[popup]:"防雨顶"} closeLabel="关闭预览"
        onCloseAutoFocus={e=>{e.preventDefault();anchor.current?.focus({preventScroll:true});}}>
        <div className="mr-body roof-content">
          {popup==="holes"&&<RoofHoles s={s} items={items} dims={dims} moves={moves} initialOriginal={original}
            adjust={editable?index=>{anchor.current=null;adjust(index);open(undefined);}:undefined}/>}
          {popup==="drawing"&&files&&<RoofDrawings sheets={files.sheets} query={query} wide={wide} enlarge={enlarge}/>}
          {popup==="list"&&trial&&bom&&<RoofList trial={trial} quantity={bom.perUnit} included={files?.included??[]}/>}
          {popup==="info"&&<div className="roof-info">
            <dl className="mr-facts">{[["物料名称",s.item.name],["图号",s.item.code],["原规格",s.item.specification],
              ["模型版本","V"+s.item.version],["规则来源",s.type],...source].map(([k,v])=>
              <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
            {!!s.usage.length&&<details><summary>数量与选用条件</summary>{s.usage.map((line,i)=><p key={i}>{line}</p>)}</details>}
            <details><summary>同柜配套物料</summary>{trial?.sheet.rows.filter(q=>q.id!==s.item.id&&!q.depth)
              .map(q=><p key={q.id}>{q.name} × {q.perUnit}</p>)}</details>
          </div>}
        </div>
      </DialogContent>
    </Dialog>
  </>;
}

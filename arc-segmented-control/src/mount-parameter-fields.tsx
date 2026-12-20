import {useState} from "react";
import {Link2,Unlink2,Plus,X} from "lucide-react";
import Button from "./arc/button/button";
import {NumberField} from "./arc/number-field/number-field";
import {Select} from "./arc/select/select";
import {Input} from "./arc/input/input";
import {SearchField} from "./arc/search-field/search-field";
import Segments from "./arc/segmented-control/segmented-control";
import type {PriceRecord} from "./price-library-api";
import type {Dims} from "./mount-review";
import type {OutfitPart} from "./outfit-layout";
import {zero,type Correction} from "./review-pose";
import Accordion from "./arc/accordion/accordion";
import {bases,edgeMode,edgeNames,edgeText,customAxis,evaluate,fixed,matches,rounded,
  type Edge,type Formula,type Metric,type Parameters,type ParameterTemplate,type WorkingRule} from "./mount-parameter-data";

export function Millimetres({label,n,change,min=-5000,max=5000,step=.01,unit}:{
  label:string;n:number;change:(value:number)=>void;min?:number;max?:number;step?:number;unit?:string;
}){
  return <NumberField size="sm" label={label} suffix={unit} value={n} min={min} max={max} step={step} largeStep={Math.max(step*10,1)}
    scrub limitHint={false} formatOptions={{minimumFractionDigits:0,maximumFractionDigits:3,useGrouping:false}} onValueChange={change}/>;
}

type Props={
  section:import("./rule-workspace").RuleSection;
  kitRules?:import("./roof-kit-data").KitRules;
  rule:WorkingRule;template:ParameterTemplate;dims:Dims;part?:OutfitPart;
  update:(diff:Partial<WorkingRule>)=>void;items:PriceRecord[];itemId:string;pin:number;pick:(index:number)=>void;
  edges:Record<Edge,number>;linked:boolean;link:(v:boolean)=>void;changeEdge:(k:Edge,v:number,convert?:boolean)=>void;
};
const options=(names:Record<string,string>)=>Object.entries(names).map(([value,label])=>({value,label}));
const modeOptions=options({out:"伸出",flush:"齐平",in:"内缩"});
function Margin({k,props}:{k:Edge;props:Props}){
  const {edges,linked,changeEdge}=props,v=edges[k],joined=k==="left"&&linked;
  const label=joined?"左右各":edgeNames[k];
  const [pending,choose]=useState("");
  const mode=v?edgeMode(v):pending||"flush";
  const enter=(n:number)=>{choose(n===0?mode:"");changeEdge(k,mode==="in"?-n:n);};
  return <div className="par-line">
    <span className="par-name">{label}</span>
    <Select label={label+"安装方式"} hideLabel options={modeOptions} value={mode}
      onValueChange={next=>{
        choose(v?"":next);
        if(next==="flush")changeEdge(k,0);
        else if(v)changeEdge(k,next==="in"?-Math.abs(v):Math.abs(v));
      }} popupClassName="arc-workbench-theme mst-options"/>
    <div className="par-amount">
      {mode==="flush"?<button className="par-flush" type="button" aria-label={"编辑"+label+"边距"}
        onClick={()=>{choose("out");requestAnimationFrame(()=>document.getElementById("edge-"+k)?.querySelector("input")?.focus());}}>0 mm</button>:
        <div id={"edge-"+k} onBlur={()=>{if(v===0)choose("");}}><Millimetres label={label+"边距 (mm)"} n={Math.abs(v)} min={0} change={enter} unit="mm"/></div>}
    </div>
  </div>;
}

export function ParameterFields(props:Props){
  const {rule,template,dims,part,update,items,itemId,pin,pick,edges,linked,link,changeEdge}=props;
  const [query,search]=useState("");
  const p=rule.parameters,pose=rule.moves[0]??zero,values=evaluate(p,dims);
  const set=(patch:Partial<Parameters>)=>update({parameters:{...p,...patch}});
  function direction(n:string){
    const next:Correction=[...pose];next[5]=Number(n);update({moves:next.some(Boolean)?{0:next}:{}});
  }
  const field=(k:string,name=template.items[k])=><span className="par-name">{name}</span>;
  const amount=(k:string,n:number,change:(v:number)=>void,min=0,max=5000,step=.01)=>
    <div className="par-fixed" key={k}>{field(k)}
      <div className="par-amount"><Millimetres label={template.items[k]} n={n} min={min} max={max} step={step}
        unit={k==="quantity"?"套":"mm"} change={change}/></div></div>;
  const {kitRules}=props;
  const linkedPlates=kitRules?[kitRules.left,kitRules.right]:[];
  const kit=part?.structure?.schema===2?part.structure:undefined;
  function metric(k:Metric){
    const f=p.formulas[k],name=template.items[k],v=values[k],alt=f.when&&matches(f.when,dims);
    const term=alt?f.when!.use:f;
    const change=(formula:Formula)=>set({formulas:{...p.formulas,[k]:formula}});
    const normal=template.defaults.formulas[k],follow=normal.source!=="fixed";
    const mode=f.when||f.source!==normal.source&&f.source!=="fixed"?"custom":f.source==="fixed"?"fixed":"follow";
    const list=options({...(mode==="custom"?{custom:f.when?"已有分段":"沿用原比例"}:{}),fixed:"固定",
      ...(follow?{follow:k==="rise"?"保持坡度":"随"+bases[normal.source]}:{})});
    function adjust(n:number){
      // A dimension edits the current branch only. Existing relationships remain in place.
      const changed=k==="rise"&&term.source==="spanY"&&!term.add&&values.spanY>0?
        {...term,times:n,over:values.spanY}:{...term,add:rounded(term.add+n-v)};
      change(alt?{...f,when:{...f.when!,use:changed}}:changed);
    }
    return <div key={k} className="par-line">
      {field(k,k==="support"?"固定板长":name)}
      {list.length>1?<Select hideLabel label={name+"方式"} options={list} value={mode}
        onValueChange={m=>change(m==="fixed"?fixed(v):k==="rise"?{...normal,times:v,over:values.spanY}:
          {...normal,add:rounded(v-values[normal.source])})} popupClassName="arc-workbench-theme mst-options"/>:
        <small>固定</small>}
      <div className="par-amount"><Millimetres label={name+" (mm)"} n={v} change={adjust} unit="mm"/></div>
    </div>;
  }
  const point=part?.points[pin];
  const names=items.filter(i=>i.id!==itemId&&i.id&&i.code&&!p.excludes.includes(i.id)&&
    (i.name+" "+i.code).toLowerCase().includes(query.trim().toLowerCase())).slice(0,12);
  const convert=(a:Edge,b:Edge)=><div className="par-custom">
    <span>{edgeNames[a]+edgeText(edges[a])} · {edgeNames[b]+edgeText(edges[b])}</span>
    <Button variant="secondary" size="sm" onClick={()=>changeEdge(a,edges[a],true)}>改用当前两侧边距</Button>
  </div>;
  return <>
    {props.section==="place"&&<>
    <div className="par-direction">
      {field("direction")}
      <Segments label="排水方向" fullWidth value={String(pose[5])}
        options={[{label:"前排",value:"0"},{label:"后排",value:"2"}]} onValueChange={direction}/>
    </div>
    <div className="par-edge-title">
      <strong>边缘位置</strong>
      {!customAxis(p,"left")&&<Button variant="ghost" size="sm" disabled={!linked&&edges.left!==edges.right}
        title={linked?"分别编辑左右两侧":edges.left!==edges.right?"两侧相同时可同步编辑":"一起编辑左右两侧"}
        aria-pressed={linked} onClick={()=>link(!linked)}>{linked?<Link2/>:<Unlink2/>}左右同步</Button>}
    </div>
    {customAxis(p,"left")?convert("left","right"):<>
      <Margin k="left" props={props}/>{!linked&&<Margin k="right" props={props}/>}
    </>}
    {customAxis(p,"front")?convert("front","back"):<>
      <Margin k="front" props={props}/><Margin k="back" props={props}/>
    </>}
    </>}
    {props.section==="size"&&<div className="par-sections" onClickCapture={e=>{if((e.target as Element).closest("button[aria-expanded]"))pick(-1);}}>
      <Accordion defaultOpen={0} items={[
        {title:"坡度与结构",content:<>
          {kitRules&&<div className="par-positions">顶板和固定板随动 · 总成结构</div>}
          {(!kitRules||kitRules.lid.lowMode==="parent")&&metric("low")}{(!kitRules||kitRules.lid.riseMode==="parent")&&metric("rise")}{(!kitRules||kitRules.lid.gaugeMode==="parent")&&amount("gauge",p.gauge,gauge=>set({gauge}),.01)}
          {(!kitRules||linkedPlates.some(r=>r.lengthMode==="parent"))&&metric("support")}{(!kitRules||linkedPlates.some(r=>r.gaugeMode==="parent"))&&amount("supportGauge",p.supportGauge,supportGauge=>set({supportGauge}),.01)}
        </>},
        {title:"安装孔位",content:<>
          {kit&&!part?.invalid&&<div className="par-positions">固定板定位 · {part?.pitchX} × {part?.pitchY} mm</div>}
          {(!kitRules||linkedPlates.some(r=>r.across==="holes"))&&metric("pitchX")}{(!kitRules||linkedPlates.some(r=>r.pitchMode==="parent"))&&metric("pitchY")}{amount("diameter",p.diameter,diameter=>set({diameter}),6,9)}
          <div className="par-positions">
            <Segments label="查看孔位" value={String(pin)} options={[-1,0,1,2,3].map(i=>({value:String(i),label:i<0?"顶盖":(i+1)+" 号孔"}))}
              onValueChange={v=>pick(Number(v))}/>
            {pin>=0&&<span>{point?"距左 "+point.x+" · 距前 "+point.y+" mm":"等待孔位"}</span>}
          </div>
        </>},
        {title:"配套与限制",content:<>
          {field("kit")}
          <div className="par-amount"><Input label="紧固件名称" value={p.kit} maxLength={60} onChange={e=>set({kit:e.target.value})}/></div>
          {amount("quantity",p.quantity,quantity=>set({quantity}),1,999,1)}
          <h4>适用尺寸<small>0 为不限</small></h4>
          {(["width","height","depth"] as const).map(k=>{
            const range=p.limits[k];
            function bound(i:number,key:string){
              return amount(key,range[i],n=>{
                const pair:[number,number]=[...range];pair[i]=n;
                set({limits:{...p.limits,[k]:pair}});
              },template.defaults.limits[k][i]);
            }
            return <div key={k}>{bound(0,k+"Min")}{bound(1,k+"Max")}</div>;
          })}
          {field("excludes","互斥物料")}
          <div className="par-tags"><span>FJD1 防雨顶</span><span>吊环</span></div>
          {p.excludes.map(id=><Button key={id} className="par-exclude" variant="secondary" size="sm"
      onClick={()=>set({excludes:p.excludes.filter(x=>x!==id)})}>{items.find(i=>i.id===id)?.name??id}<X/></Button>)}
          <SearchField label="新增互斥物料" placeholder="搜索物料名称或编码" value={query} onValueChange={search}/>
          {query.trim()&&<div className="par-found">{names.map(i=><button key={i.id} type="button"
      onClick={()=>{set({excludes:[...p.excludes,i.id]});search("");}}>
      <Plus size={14}/><span>{i.name}</span><small>{i.code}</small></button>)}
      {!names.length&&<p>未找到匹配物料</p>}</div>}

        </>}
      ]}/>
    </div>}
  </>;
}

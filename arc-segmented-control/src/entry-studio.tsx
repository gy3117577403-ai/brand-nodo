import {useMemo,useRef,useState} from "react";
import {AlertTriangle,Check,Link2,Move,Unlink2,Undo2} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {CabinetBar,Switch,Value} from "./fitting-controls";
import {defaultFixing,type Fixing} from "./fixing-layout";
import type {Spec} from "./fitting-layout";
import type {OpenBom} from "./panel-studio";
import type {ApplyStructure} from "./structure-studio";
import type {Draft,Sheet} from "./bom-data";
import type {CabinetHole} from "./engineering-api";
import {blank,layout,preset,range,recommended,update,mm,rule,type View,type Plate,type Config} from "./entry-layout";
import {EntryStage} from "./entry-stage";

type Props={entry?:number;spec:Spec;source:Sheet;sheet?:Sheet;resize:(s:Spec)=>void;
  close:()=>void;requestError:string;apply?:ApplyStructure;toBom?:OpenBom;technical?:(f:Fixing)=>void;manual?:CabinetHole[]};
const views:[View,string][]=[["whole","整柜"],["bottom","看底部"],["explode","拆开看"],["holes","看孔"]];
const none:CabinetHole[]=[];
const counts=["整体底板","单板","双板"];
const emptyPlan={issues:[],holes:[],marks:[],kits:[],check:"",pending:false};
const fmt=(v:number)=>Math.round(v*100)/100;

export function EntryEditor({entry,spec:input,source,sheet,resize,close,requestError,apply,toBom,technical,manual=none}:Props){
  const core=source.structurePlan!,link=source.linkage!;
  const spec=useMemo(()=>({...input,structure:core,gauge:core.gauge.door}),[input,core]);
  const fixed=core.entry?.standard?core.entry:undefined;
  const flat=fixed?.rule?.direction==="outside";
  const editable=!fixed&&(!sheet||!!technical||!!apply);
  const original=fixed?.config??core.config.entry??blank;
  const [cfg,set]=useState<Config>(()=>sheet||fixed?original:preset(spec));
  const [active,choose]=useState(entry??0),[view,mode]=useState<View>("bottom");
  const [pull,spread]=useState(1),[error,fail]=useState(""),[busy,wait]=useState(false);
  const [draft,transfer]=useState<Draft>();
  const opener=useRef(document.activeElement);
  const history=useRef<Config[]>([]),latest=useRef(cfg);
  const count=cfg.plates.length,pair=count===2,index=pair?active:0,p=cfg.plates[index];
  const plan=useMemo(()=>({...layout(spec,cfg,manual,source.fixingPlan),...fixed}),[fixed,spec,cfg,manual,source.fixingPlan]);
  const scene=useMemo(()=>({...spec,structure:{...core,entry:fixed??(count?{...emptyPlan,plates:plan.plates,config:cfg}:undefined)}}),
    [spec,core,count,plan,cfg]);
  const a=plan.plates[index],suggest=recommended(spec),dirty=JSON.stringify(cfg)!==JSON.stringify(original);
  const ready=sheet||source.spec.width===spec.width&&source.spec.height===spec.height&&source.spec.depth===spec.depth&&
    (input.model==="AE-202"||source.spec.hinge===spec.hinge);
  const problem=error||requestError||plan.issues[0];
  const change=(next:Config,merge=false)=>{
    if(!editable||busy)return;
    if(!merge){
      history.current.push(latest.current);
      if(history.current.length>64)history.current.shift();
    }
    const {approved:_,...value}=next;
    latest.current=value;set(value);fail("");
  };
  const patch=(v:Partial<Plate>)=>change(update(cfg,index,v));
  const go=(v:View)=>{mode(v);if(v==="explode")spread(1);};
  const switchCount=(n:number)=>{
    if(n===count)return;
    let next=preset(spec,n);
    if(n&&p){
      const plates=next.plates.map(v=>({...p,inner:n===2?v.inner:p.side}));
      next={...next,plates,cut:cfg.cut};
    }
    choose(0);change(next);go("bottom");
  };
  const undo=()=>{
    const old=history.current.pop();
    if(old){latest.current=old;set(old);if(old.plates.length<2)choose(0);fail("");}
  };
  const sync=()=>{
    if(cfg.sync)change({...cfg,sync:false});
    else if(JSON.stringify(cfg.plates[0])===JSON.stringify(cfg.plates[1])||
      window.confirm("以"+(index?"右板":"左板")+"为准，镜像更新另一块板？")){
      change({...cfg,sync:true,plates:[p,p]});
    }
  };
  const leave=()=>{
    if(!busy&&(!sheet||!dirty||window.confirm("放弃这次底部进线调整？")))close();
  };
  async function save(){
    if(!dirty||!ready||busy||requestError||plan.issues.length)return;
    const structure={...core.config};
    if(count)structure.entry=cfg;else delete structure.entry;
    const fixing={...(source.fixingPlan?.settings??link.settings.fixing??defaultFixing),structure};
    const settings={...link.settings,fixing};
    if(toBom&&!sheet){
      const s=source.spec;
      transfer({document:crypto.randomUUID(),revision:0,title:"",spec:s,units:1,steps:[{
        type:"linkage",id:s.model,settings,spec:s,units:1,reason:"从底部进线带入",performed:new Date().toISOString()}]});
      return;
    }
    wait(true);
    try{if(technical)technical(fixing);else if(apply)await apply(settings,"entry");close();}
    catch(e){fail(e instanceof Error?e.message:"请核对进线板位置");}
    finally{wait(false);}
  }
  if(draft&&toBom)return toBom(draft,()=>transfer(undefined));
  const dim=(name:string,value:number,min:number,max:number,save:(v:number)=>void)=>
    <label>{name}<span><Value label={name} value={fmt(value)} min={min} max={max} change={save}/>mm</span></label>;
  const field=(label:string,k:keyof typeof rule.limits)=>dim(label,p[k],...range(k),v=>patch({[k]:v}));
  const maxWidth=spec.width/(pair?2:1)-(p?.side??0),maxDepth=spec.depth-(p?.front??0);
  const bolts=plan.plates.reduce((n,v,i)=>n+(cfg.plates[i].stud?0:v.points.length),0);
  const marks=plan.plates.reduce((n,v,i)=>n+(cfg.plates[i].stud?v.points.length:0),0);
  const holes=[count+" 个开口",bolts?bolts+" 个固定孔":"",marks?marks+" 个焊点":""].filter(Boolean).join(" · ");
  const state=fixed?.hold??(!editable?"查看已存版本":!ready?"正在匹配规格…":!count?"沿用原底板":!cfg.cut?"仅定位 · 底板不开孔":
    !sheet?"试装尺寸 · 出图前须核对":core.entry?.check&&!core.entry.pending&&!dirty?"本版底板已核对":"底板开孔须技术岗核对");
  return <Dialog open onOpenChange={v=>{if(!v)leave();}}>
    <DialogContent className="arc-workbench-theme fit-dialog" title="底部进线" closeLabel="关闭底部进线"
      onCloseAutoFocus={e=>{if(opener.current instanceof HTMLElement&&opener.current.isConnected){
        e.preventDefault();opener.current.focus({preventScroll:true});
      }}}>
      <div className="fit-layout inner-layout core-layout panels-layout entry-layout">
        <section className="fit-main" inert={busy}>
          <CabinetBar spec={spec} update={sheet?undefined:s=>{
            if([s.width,s.height,s.depth].some(n=>n>10000)){fail("请检查柜体尺寸");return;}
            fail("");resize(s);
          }}/>
          <div className="fit-work">
            <EntryStage spec={scene} plan={plan} active={index} view={view} pull={pull}
              pick={choose} edit={editable?change:undefined}/>
            <Switch label="进线视图" items={views} active={view} pick={go}/>
            {view==="holes"&&p&&<div className="entry-caption">{plan.issues.length?"位置待调整":flat?"净开口 · 焊点仅定位":cfg.cut?holes:"仅定位 · 虚线为开口范围"}</div>}
          </div>
          <div className="inner-play entry-play">
            {view==="explode"&&a?<><button type="button" onClick={()=>spread(pull?0:1)}>{pull?"装回":"拆开"}</button>
              <input type="range" aria-label="拆开程度" min={0} max={1} step={.01} value={pull} onChange={e=>spread(+e.target.value)}/>
              <small>{flat?"螺柱留在底板 · 仅拆下盖板":"底板 · 密封圈 · 盖板 · 紧固件"}</small></>:
              view==="bottom"&&p&&editable?<><Move/><small>拖板移动 · 拖边点改大小</small>
                <button type="button" disabled={a.depth<=0||a.width<=0} onClick={()=>patch({front:(spec.depth-a.depth)/2+10,rear:(spec.depth-a.depth)/2-10,
                  ...(!pair?{side:(spec.width-a.width)/2,inner:(spec.width-a.width)/2}:{})})}>居中</button></>:
              <small>{!p?"整体底板 · 未加进线板":view==="holes"?(flat?"金色为焊点 · 底板不穿孔":"虚线为板边 · 绿色为切口 · 金色为定位"):"拖动旋转 · 滚轮缩放"}</small>}
          </div>
        </section>
        <aside className="fit-side">
          <div className="fit-controls" inert={busy}>
            <div className="inner-head">
              <strong>底部进线</strong>
              {editable&&<button type="button" disabled={!history.current.length} onClick={undo}><Undo2/>撤销</button>}
            </div>
            {fixed?.standard&&fixed.rule?<div className="entry-fields">
              <strong>{fixed.standard.code} · {count} 块</strong>
              <p>盖板 {a.width} × {a.depth} mm</p>
              {"frameGap" in fixed.rule?<><p>净开口 {a.clearWidth} × {a.clearDepth} mm · 中心偏后 {fixed.rule.openingShift} mm</p>
              <p>{fixed.frameWindow?"距后翻边内缘 "+fixed.rule.frameGap:"距底板后沿 "+fixed.rule.rear} mm</p>
              <p>向柜外 {a.points.length} × {fixed.rule.thread} · 盖板孔 Ø{fixed.rule.bore}</p>
              <p>{fixed.hold}</p></>:<>
              <p>开口 {a.clearWidth} × {a.clearDepth} mm · R{fixed.standard.opening[2]}</p>
              <p>向柜内成形 · 总高 {fixed.rule.formedHeight} mm</p>
              <p>开口距底板后沿 {fixed.rule.rear} mm</p>
              <p>每块 {a.points.length} × {fixed.rule.thread} · Ø{fixed.rule.bore} / Ø{fixed.rule.pilot}</p></>}
              {pair&&<Switch label="选中进线板" active={String(index)} pick={v=>choose(+v)} items={[["0","左板"],["1","右板"]]}/>}
            </div>:<>
            <fieldset className="entry-choice" disabled={!editable}>
              <Switch label="进线布局" active={String(count)} pick={k=>switchCount(Number(k))}
                items={counts.map((name,i)=>[String(i),name])}/>
              {suggest!==count&&editable&&<button type="button" className="entry-suggest" onClick={()=>switchCount(suggest)}>
                试用推荐{counts[suggest]} · 柜宽 {spec.width} mm</button>}
            </fieldset>
            {p&&a&&<>
              {pair&&<div className="entry-select">
                <Switch label="选中进线板" active={String(index)} pick={v=>choose(+v)} items={[["0","左板"],["1","右板"]]}/>
                <button type="button" aria-pressed={cfg.sync} disabled={!editable} onClick={sync}>
                  {cfg.sync?<><Link2/>左右同步</>:<><Unlink2/>独立调整</>}</button>
              </div>}
              <fieldset className="entry-fields" disabled={!editable}>
                {p.boss>0&&!fixed&&<Switch label="盖板形式" active={p.boss?"boss":"flat"} pick={v=>{
                  if((v==="boss")===!!p.boss)return;
                  patch({boss:v==="flat"?0:24});
                  if(v==="boss"&&view==="bottom")go("explode");
                }}
                  items={[["flat","普通进线板"],["boss","凸台底盖"]]}/>}
                <div className="entry-pair">
                  {dim("板宽",Math.max(0,a.width),1,Math.max(1,maxWidth),n=>patch({inner:mm(maxWidth-n)}))}
                  {dim("板深",Math.max(0,a.depth),1,Math.max(1,maxDepth),n=>patch({rear:mm(maxDepth-n)}))}
                  {field("搭边","lap")}{field("板厚","gauge")}
                  {p.boss>0&&field("凸台高度","boss")}
                  {pair&&cfg.sync&&dim("板间距",plan.gap,0,rule.limits.inner[1]*2,n=>patch({inner:mm(n/2)}))}
                </div>
                <button type="button" className="entry-measure" onClick={()=>go(view==="holes"?"bottom":"holes")}>
                  <span>净开口</span><b>{Math.max(0,a.clearWidth)} × {Math.max(0,a.clearDepth)} mm</b>
                  <span>{view==="holes"?"看盖板":"看孔"}</span></button>
                <details>
                  <summary>安装位置</summary>
                  <div className="entry-pair">
                    {field(pair?"距外侧":"距左侧","side")}{field(pair?"距中线":"距右侧","inner")}
                    {field("距前","front")}{field("距后","rear")}
                  </div>
                </details>
                <details>
                  <summary>固定与密封 <small>{p.stud?"种焊":"螺栓"} · {a.points.length} 点</small></summary>
                  <Switch label="固定方式" active={p.stud?"stud":"bolt"} pick={v=>patch({stud:v==="stud"})}
                    items={[["bolt","螺栓通孔"],["stud","种焊螺柱"]]}/>
                  <div className="entry-pair">{field("盖板孔径","bore")}{field("孔边距","edge")}
                    {field("最大孔距","pitch")}{field("密封带宽","seal")}</div>
                  {p.stud&&<small>盖板开孔，底板固定点只标焊位</small>}
                </details>
                <div className="entry-cut"><span>底板加工</span>
                  <Switch label="底板加工" active={cfg.cut?"cut":"locate"} pick={v=>change({...cfg,cut:v==="cut"})}
                    items={[["locate","仅定位"],["cut","联动开孔"]]}/>
                </div>
              </fieldset>
            </>}
            </>}
          </div>
          <div className="fit-actions">
            {problem?<span role="alert" className="fit-warning"><AlertTriangle/>{problem}</span>:
              <span role="status" className="fit-ok">{state}</span>}
            <div><button type="button" disabled={busy} onClick={leave}>返回</button>
              {(sheet||toBom)&&editable&&<button type="button" className="fit-primary" disabled={busy||!dirty||!ready||!!plan.issues.length||!!requestError} onClick={save}>
                <Check/>{busy?"正在应用…":!sheet?"带到非标 BOM":technical?"应用到工程":"应用到清单"}</button>}</div>
          </div>
        </aside>
      </div>
    </DialogContent>
  </Dialog>;
}

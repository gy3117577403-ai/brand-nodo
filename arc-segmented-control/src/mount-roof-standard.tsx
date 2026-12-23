import {useEffect,useState} from "react";
import {ArrowLeft,ChevronRight,History,LockKeyhole,Pencil} from "lucide-react";
import Button from "./arc/button/button";
import Segments from "./arc/segmented-control/segmented-control";
import {NumberField} from "./arc/number-field/number-field";
import {type Data,type Dims,type Subject,labels} from "./mount-review";
import {Sizes,TrialStage,useTrialData} from "./mount-trial";
import {RulePanel,type RuleSection,ValueLine} from "./rule-workspace";
import {materialRequest} from "./price-library-api";
import {errorText} from "./standard-config";
import "./mount-roof-standard.css";

const fields={
  side:"每侧外伸",rear:"向后外伸",low:"低侧高度",rise:"坡面高差",
  inset:"孔心距柜侧",subtract:"柜深减量",datum:"后孔距顶后沿",
  frontGap:"板前留位",rearGap:"板后留位",steel:"顶盖板厚",gauge:"固定板厚",
  diameter:"柜顶孔径",slotX:"横向槽宽",slotY:"纵向槽长"
};
type Field=keyof typeof fields;
type Values=Record<Field,number>&{seat:"plate"|"edge"};
export type TrialRule={revision:number;fingerprint:string;values:Values};
type Book=TrialRule & {scopes:string[];history:{revision:number;created:string;values:Values}[]};
type Props={pdfScope?:string;subject:Subject;data:Data;published:()=>void;visit:(key?:string)=>void;
  busy:boolean;wait:(busy:boolean)=>void;onDirty:(dirty:boolean)=>void};
const mm=(n:number)=>Number(n.toFixed(2));
const minus=(n:number)=>n>0?"−"+mm(n):n<0?"＋"+mm(-n):"";
const sample=(scope:string):Dims=>({width:scope==="AE-202"?1000:400,height:800,depth:250});
const seatLabel=(v:Values)=>v.seat==="plate"?"带孔面贴柜顶":"顶盖下沿齐柜顶";
const readBook=(s:Subject,signal?:AbortSignal)=>materialRequest<Book>("mount-trial",
  {operation:"roofStandard",id:s.item.id,scope:s.scope,action:"read"},signal);

export function RoofStandard(props:Props){
  const {subject:s,visit,published}=props;
  const [book,setBook]=useState<Book>(),[failure,fail]=useState(""),[retry,again]=useState(0);
  useEffect(()=>{
    const request=new AbortController();
    fail("");
    readBook(s,request.signal)
      .then(result=>{if(!request.signal.aborted){
        if(!result.values||!result.scopes)throw Error("未读取到 PDF 试装规则，请核对本机服务版本。");
        setBook(result);
      }}).catch(e=>{if(!request.signal.aborted)fail(errorText(e));});
    return ()=>request.abort();
  },[s.item.id,s.scope,retry]);
  if(failure||!book)return <section className="mr-detail br-editor ur-editor">
    <div className="mr-detailbar">
      <Button variant="ghost" size="sm" onClick={()=>visit()}><ArrowLeft/>返回清单</Button>
      <span role="status">{failure||"正在读取试装规则…"}</span>
      {failure&&<Button size="sm" variant="secondary" onClick={()=>again(n=>n+1)}>重新读取</Button>}
      <span className="mr-spacer"/><Button size="sm" variant="secondary" onClick={published}>原装配规则</Button>
    </div>
  </section>;
  return <TrialSession {...props} book={book} update={setBook} fail={fail}/>;
}

function TrialSession({subject,pdfScope,data,book,update,fail,visit,busy,wait,onDirty,published}:Props&{book:Book;update:(b:Book)=>void;fail:(text:string)=>void}){
  const initial=pdfScope&&book.scopes.includes(pdfScope)?pdfScope:subject.scope;
  const [scope,choose]=useState(initial),[dims,size]=useState(()=>sample(initial));
  const [tab,select]=useState<RuleSection>("size"),[sizing,expand]=useState(false);
  const [pin,pick]=useState(-1),[draft,setDraft]=useState<Values>(),[revision,view]=useState(book.revision);
  const [message,report]=useState(""),[history,journal]=useState(false);
  const base=book.history.find(v=>v.revision===revision)?.values??book.values;
  const v=draft??base;
  const dirty=!!draft&&(v.seat!==book.values.seat||Object.keys(fields).some(k=>v[k as Field]!==book.values[k as Field]));
  useEffect(()=>onDirty(dirty),[dirty,onDirty]);
  const s={...subject,scope,key:subject.item.id+"|pdf|"+scope,tryScope:true,
    roofTrial:{revision:book.revision,fingerprint:book.fingerprint,values:v}};
  const result=useTrialData(s,data.items,dims);
  const trial=result.trial,p=trial?.pieces[0]?.outfit,q=p?.structure?.plates[0];
  const seat=p?.roofSeat,drop=seat?.drop??0;
  const gap=q?mm((q.bearing==="top"?q.height-q.gauge:0)-drop):undefined;
  const clearance=gap?"带孔面距柜顶 "+gap+" mm，安装高度待核。":"";
  const front=mm(v.subtract+v.rear-v.datum-v.frontGap),rear=mm(v.datum-v.rearGap);
  const slotIssue=front<=v.slotY/2?"前排槽孔超出固定板前端，请核对柜深减量、板前留位和后孔位置。":
    rear<=v.slotY/2?"后排槽孔超出固定板后端，请核对板后留位和后孔位置。":"";
  const issue=slotIssue||[...new Set([...(trial?.sheet.trialIssues??[]),trial?.problem,result.error].filter(Boolean))].join(" · ");
  const packet={id:s.item.id,scope,operation:"roofStandard",action:"save",...s.roofTrial};
  function reset(){setDraft(undefined);report("");}
  async function save(){
    if(busy)return;
    if(book.revision&&!dirty){report("规则没有变化，请先修订参数。");return;}
    if(!result.ready||issue){report(issue||"请等当前规格计算完成，再保存试装版。");return;}
    wait(true);report("");
    try{
      const saved=await materialRequest<{revision:number}>("mount-reviews",packet);
      onDirty(false);
      try{
        const fresh=await readBook(subject);
        update(fresh);setDraft(undefined);view(saved.revision);journal(false);
      }catch{fail("试装版 R"+saved.revision+" 已保存，请重新读取版本记录。");}
    }catch(e){report(errorText(e));}
    finally{wait(false);}
  }
  const edit=(keys:Field[])=><section className="br-section"><h4>修订共用参数 <small>mm</small></h4>
    {keys.map(k=><NumberField key={k} size="sm" label={fields[k]} value={v[k]} step={0.5} min={0} max={5000}
      onValueChange={n=>{report("");setDraft({...v,[k]:n});}}/>)}
  </section>;
  return <section className="mr-detail br-editor ur-editor standard-roof" aria-label="焊接式防雨顶 PDF 试装规则">
    <div className="mr-detailbar">
      <Button variant="ghost" size="sm" disabled={busy} onClick={()=>visit()}><ArrowLeft/>返回清单</Button>
      <Segments label="试装柜型" value={scope} options={book.scopes.map(value=>({value,label:labels[value],disabled:busy}))}
        onValueChange={next=>{
          if((scope==="AE-202")!==(next==="AE-202"))size({...dims,width:sample(next).width});
          choose(next);pick(-1);report("");
        }}/>
      <Button size="sm" variant="secondary" aria-expanded={sizing} onClick={()=>expand(!sizing)}>
        {[dims.width,dims.height,dims.depth].join(" × ")} mm <ChevronRight className={sizing?"mr-down":""}/></Button>
      <span className="mr-spacer"/>
      <Button size="sm" variant="secondary" disabled={busy} onClick={published}>原装配规则</Button>
    </div>
    {sizing&&<Sizes s={s} dims={dims} change={next=>{size(next);report("");}}/>}
    <div className="mr-split" inert={busy}>
      <TrialStage s={s} boardView={undefined} trialData={result} moves={{}} original={false} instance={0} pick={()=>{}}
        adjust={false} all={false} apply={()=>{}} parameterView pins={tab==="check"?{index:pin,pick}:undefined}/>
      <RulePanel tab={tab} select={select} meta={<><span>{revision?"试装版 R"+revision:"试装草案"} · 未生效</span>
        <Button variant="ghost" size="sm" disabled={!!draft} onClick={()=>journal(!history)}><History/>{history?"返回规则":"版本记录"}</Button></>}>
        {history?<section className="br-section"><h4>试装版记录</h4>
          {!book.history.length&&<span>尚未保存试装版</span>}
          {book.history.map(r=><article key={r.revision} className="mr-log">
            <strong>R{r.revision}{r.revision===book.revision?" · 最新":""}</strong>
            <span>{new Date(r.created).toLocaleString("zh-CN",{hour12:false})}</span>
            <span>孔距 W{minus(2*r.values.inset)} × D{minus(r.values.subtract)}</span>
            <span>{seatLabel(r.values)}</span>
            <button type="button" className="br-link" onClick={()=>{view(r.revision);journal(false);select("size");report("");}}>查看该版</button>
          </article>)}
        </section>:<>
          <div className="standard-heading"><strong>PDF · 焊接式防雨顶</strong><span>{draft?<><Pencil/>修订中</>:<><LockKeyhole/>共用规则</>}</span></div>
          {tab==="place"&&<>
            <section className="br-section"><h4>户外选配 · 每柜一顶</h4>
              <ValueLine title="安装面">柜顶外侧</ValueLine>
              {draft?<Segments label="高度基准" fullWidth value={v.seat}
                options={[{value:"plate",label:"带孔面贴柜顶"},{value:"edge",label:"顶盖下沿齐柜顶"}]}
                onValueChange={seat=>{report("");setDraft({...v,seat:seat as Values["seat"]});}}/>:
                <ValueLine title="高度基准">{seatLabel(v)}</ValueLine>}
              {seat&&q&&<ValueLine title="整体下移">{q.height} − {q.gauge} ＝ {drop} mm</ValueLine>}
              <ValueLine title="带孔面间隙">{gap==null?"":gap+" mm"+(gap?" · 待核":" · 贴合")}</ValueLine>
              <ValueLine title="左右居中">两侧各伸 {v.side} mm</ValueLine>
              <ValueLine title="门侧齐平">向后伸 {v.rear} mm</ValueLine>
              <ValueLine title="向后排水">前高后低 · 门向不影响</ValueLine>
              <ValueLine title="适用试装">{book.scopes.map(k=>labels[k]).join("、")}</ValueLine>
            </section>
            <section className="br-section"><h4>两块固定板 · 贴内侧壁</h4>
              <ValueLine title="距顶盖前沿">{v.frontGap} mm</ValueLine>
              <ValueLine title="距顶盖后沿">{v.rearGap} mm</ValueLine>
              <ValueLine title="孔心距板端">前 {front} / 后 {rear} mm</ValueLine>
              <ValueLine title="孔心距柜侧">左右各 {v.inset} mm</ValueLine>
            </section>
            {draft&&edit(["side","rear","frontGap","rearGap","datum","inset"])}
          </>}
          {tab==="size"&&<>
            <section className="br-section"><h4>随柜宽 W、柜深 D 联动 <small>mm</small></h4>
              <div className="br-grid standard-dims">
                <div><span>尺寸</span><span>公式</span><span>试装值</span></div>
                {[
                  ["顶盖宽","W"+minus(-2*v.side),p?.width],
                  ["顶盖深","D"+minus(-v.rear),p?.depth],
                  ["固定板长度","D"+minus(v.frontGap+v.rearGap-v.rear),q?.length],
                  ["左右孔距","W"+minus(2*v.inset),p?.pitchX],
                  ["前后孔距","D"+minus(v.subtract),p?.pitchY]
                ].map(([name,formula,value])=><div key={name}><span>{name}</span><span>{formula}</span><b>{value}</b></div>)}
              </div>
            </section>
            <section className="br-section"><h4>固定尺寸 <small>mm</small></h4>
              <ValueLine title="顶盖前高 / 后高">{mm(v.low+v.rise)} / {v.low}</ValueLine>
              {p&&<ValueLine title="高出柜顶">{mm(p.height-drop)} / {mm(v.low-drop)}</ValueLine>}
              {seat&&<ValueLine title="装配总高">{trial?.sheet.fixingPlan?.outfit?.totalHeight}</ValueLine>}
              <ValueLine title="顶板 / 固定板">{v.steel} / {v.gauge} 厚</ValueLine>
              <ValueLine title="固定板截面">{q?q.width+" × "+q.height+" · 2 件":""}</ValueLine>
              <ValueLine title="后孔距顶后沿">{v.datum}</ValueLine>
              <ValueLine title="柜顶孔 / 槽孔">Ø{v.diameter} / {v.slotX} × {v.slotY}</ValueLine>
            </section>
            {draft?edit(["subtract","low","rise","steel","gauge","diameter","slotX","slotY"]):
              <section className="br-section"><h4>原图对照 · 柜深 250 mm</h4>
                <ValueLine title="前后孔距">原图 120 / 试装 {mm(250-v.subtract)} mm</ValueLine>
                <span className="standard-note">旧孔位仅作对照。固定板槽孔和柜顶孔位一起变化。</span>
              </section>}
          </>}
          {tab==="check"&&<>
            <section className="br-section"><h4>四孔配合 <small>mm</small></h4>
              <div className="br-grid">
                <div><span>拟开孔</span><span>距柜左</span><span>距柜前</span><span>孔径</span></div>
                {p?.points.map((point,i)=><button type="button" key={i} aria-pressed={i===pin} onClick={()=>pick(i)}>
                  <b>{i+1} 号</b><span>{point.x}</span><span>{point.y}</span><span>Ø{point.diameter}</span>
                </button>)}
              </div>
              <ValueLine title="左右 × 前后">{p?p.pitchX+" × "+p.pitchY+" mm":""}</ValueLine>
              <ValueLine title="孔位和折边">{issue?"请核对提示":result.ready?"四孔对齐，未见折边冲突":"计算中…"}</ValueLine>
              <ValueLine title="带孔面间隙">{gap==null?"":gap+" mm"+(gap?" · 待核":" · 贴合")}</ValueLine>
              {seat&&<>
                <ValueLine title="折边距柜侧">左右各 {seat.side} mm</ValueLine>
                <ValueLine title="后沿距柜背">{seat.rear} mm</ValueLine>
                <ValueLine title="前沿下口">高出柜顶 {seat.front} mm</ValueLine>
              </>}
            </section>
            <section className="br-section"><h4>随防雨顶配套</h4>
              <ValueLine title="顶盖固定板">{p?.structure?p.structure.plates.length+" 件":""}</ValueLine>
              <ValueLine title="紧固件">{p?.kit} {p?.kitQty} 套</ValueLine>
              <span className="standard-note">仅作模型试装，不开孔，不更改工程或生效版本。</span>
            </section>
          </>}
        </>}
      </RulePanel>
    </div>
    <footer className="mr-foot">
      <div className="br-status" role="status" data-warn={!!issue||!!message||!!clearance||undefined}>
        {issue||message||clearance||(draft?"三种柜型共用本次修订，保存后保留旧版。":
          seat?"整体下移 "+drop+" mm · 两块固定板贴合柜顶":"仅试装 · 修改尺寸会同步更新焊件和孔位")}
      </div>
      <span className="mr-spacer"/>
      {draft?<Button variant="ghost" size="sm" disabled={busy} onClick={reset}>取消修订</Button>:
        <Button variant="secondary" size="sm" disabled={busy||history} onClick={()=>{if(tab==="check")select("size");setDraft(base);report("");}}><Pencil/>修订规则</Button>}
      {!book.revision||draft?<Button size="sm" disabled={busy} onClick={()=>void save()}>{book.revision?"保存为新试装版":"保存试装版"}</Button>:
        tab!=="check"&&<Button size="sm" disabled={busy} onClick={()=>{journal(false);select("check");}}>核对装配<ChevronRight/></Button>}
    </footer>
  </section>;
}

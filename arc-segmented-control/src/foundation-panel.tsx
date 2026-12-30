import {useEffect, useState} from "react";
import {ArrowRight, CircleAlert, History} from "lucide-react";
import Button from "./arc/button/button";
import {Select} from "./arc/select/select";
import {Input} from "./arc/input/input";
import {create, Editor, normalize} from "./foundation-library";
import {editData, SeriesDetail, SeriesEditor} from "./series-editor";
import {hubRequest,type Book,type Change,type RecordOption} from "./series-data";
import {activeRate,adjust,clean,fmt,groups,impact,permitted,pricesFor,sheet,terms,unit,valid,
  type Catalog,type Group,type Info,type Row,type Sheet,type Terms,type Write} from "./foundation-pricing";

export type Plan={task:string; title:string; ops:Write[]; lines:string[]; form?:object; next?:string};
export type Panel={mode:"edit"|"copy"|"view"|"history"|"batch"|"add";row?:Row};
type Props={panel:Panel; kind:Group; catalog:Catalog; book:Book; selected:Row[]; busy:boolean; close:()=>void;
  change:(p:Panel)=>void; review:(p:Plan)=>void; report:(message:string)=>void; dirty:()=>void; openStandard?:(k:string)=>void};

export function compare(c:Catalog,k:Group,r:Row,op:Write) {
  const before=r.rate?.amount;
  const name=r.label===r.code?r.label:r.code+" · "+r.label;
  const amount=k==="color"?"附加价 ":"";
  const oldPrice=before?fmt(before):k==="color"&&!r.rate?.surcharge?"0.00":"待补价";
  const price=amount+oldPrice+" → "+fmt(op.price)+" "+unit(k);
  const lines=[name,price+" · "+op.basis,impact(c,k,r)];
  if(k==="color"&&r.rate&&op.price){
    if(op.activate)lines.push("启用该色号附加价");
    lines.push(pricesFor(c,{...r.rate,surcharge:true},op.price)+" 元/㎡");
  }
  return lines.join("\n");
}

const options=(arr:string[])=>arr.map(value=>({label:value,value}));
const bases=(k:Group)=>options(k==="material"?["业务价","参考价","试算参考价"]:["业务价","参考价"]);
function Trail({kind,row}:{kind:Group;row:Row}) {
  const [info,update]=useState<Info>(),[error,report]=useState("");
  useEffect(()=>{
    const ctrl=new AbortController();
    hubRequest<Info>({task:"details",kind,code:row.value},ctrl.signal).then(update)
      .catch(e=>{if(!ctrl.signal.aborted)report(e.message);});
    return ()=>ctrl.abort();
  },[kind,row.value]);
  return <section className="fh-trail">
    <h4>使用情况</h4>
    {!info?<p role="status">{error||"读取中…"}</p>:<>
      <p>{info.used?"已有历史单据使用":"未检出单据引用"}</p>
      {info.links.length>0&&<p>{info.links.join("、")}</p>}
      <h4><History size={14}/> 修改记录</h4>
      {!info.history.length&&<p>暂无修改记录</p>}
      {info.history.map((h,i)=><div key={i}>
        <b>{h.action}　{h.actor}</b>
        <time>{new Date(h.stamp).toLocaleString("zh-CN",{hour12:false})}</time>
        {(h.before||h.after)&&<p>{h.before?fmt(h.before):"—"} <ArrowRight size={12}/> {h.after?fmt(h.after):"—"} {unit(kind)}　{h.basis}</p>}
      </div>)}
    </>}
  </section>;
}

function Batch({kind,catalog,selected,review,busy,report,dirty}:Props) {
  const [mode,select]=useState("set"),[value,set]=useState(""),[basis,pick]=useState("keep"),[note,write]=useState("");
  const rows=selected.map(r=>({r,op:{code:r.value,activate:kind==="color"&&!r.rate!.surcharge,
    price:adjust(kind==="color"&&!r.rate!.surcharge?"0":r.rate!.amount,mode,clean(value)),
    basis:basis==="keep"?r.rate!.basis||"业务价":basis,note:note.trim()}}));
  const blocked=rows.some(({op})=>!valid(op.price));
  return <div className="fh-stack" onChange={dirty}>
    <Select label="调整方式" value={mode} options={[{value:"set",label:"设为统一单价"},{value:"delta",label:"增加或减少固定金额"},
      {value:"percent",label:"按百分比调整"}]} onValueChange={v=>{dirty();select(v);}}/>
    <Input label={(kind==="color"?"色号附加价":"调整值")+"（"+(mode==="percent"?"%":unit(kind))+"）"} value={value}
      placeholder={mode==="set"?"输入单价":"降低请输入负数"} onChange={e=>set(e.currentTarget.value)}/>
    <Select label="性质" value={basis} options={[{value:"keep",label:"保留原性质"},...bases(kind)]} onValueChange={v=>{dirty();pick(v);}}/>
    <Input label="取价依据" value={note} maxLength={240} onChange={e=>write(e.currentTarget.value)}/>
    <h4>调整预览 · {rows.length} 项</h4>
    {rows.map(({r,op})=><div className="fh-pair" key={r.value}>
      <span>{r.code}</span><span>{kind==="color"&&!r.rate!.surcharge?"0.00":fmt(r.rate!.amount)} → {valid(op.price)?fmt(op.price):"—"}</span></div>)}
    {value&&blocked&&<p role="alert">请核对缺价项、精度和调整结果，单价需大于零。</p>}
    <Button type="button" size="sm" className="fh-primary" disabled={busy||!value||blocked} onClick={()=>{
      if(!note.trim()){report("请填写取价依据。");return;}
      review({task:"price",title:"批量改价",ops:rows.map(t=>t.op),lines:rows.map(t=>compare(catalog,kind,t.r,t.op))});
    }}>核对改价</Button>
  </div>;
}

export function PanelContent(p:Props) {
  const {panel:{mode,row},book,kind,catalog,close,dirty,change,busy,review,report,openStandard}=p;
  const copy=mode==="copy",r=row?.rate,asSeries=kind==="series",original=copy?undefined:r;
  const [data,form]=useState<Change>(()=>editData(row?.family,copy));
  const [item,patch]=useState<RecordOption>(()=>{
    if(kind==="series")return create("color");
    if(!r)return create(kind);
    const {code,label,value,revision,active,gauges,allow,swatch,rate,surcharge}=r;
    const cleanRow={code,label,value,revision,active,gauges,allow,swatch,rate,surcharge,link:"",issue:""};
    if(!copy)return cleanRow;
    return {...cleanRow,active:false,revision:-1,code:"",value:"",label:label.slice(0,54)+" · 副本",surcharge:false,
      rate:rate==="无"?"":rate};
  });
  const [t,termsTo]=useState<Terms>(()=>terms(original));
  const [meta,stock]=useState<Sheet>(()=>sheet(original));
  const [adjusting,priceOn]=useState(false);
  const priceOnly=!catalog.editable||r?.priceOnly;
  const writable=permitted(kind,catalog)&&activeRate(kind,item)&&!original?.conflict;
  const asView=mode==="view"||mode==="history";
  const start=()=>{dirty();priceOn(true);};
  const price=(data:Partial<Terms>)=>{start();termsTo({...t,...data});};
  const details=(data:Partial<Sheet>)=>{start();stock({...meta,...data});};
  if(mode==="batch")return <Batch {...p}/>;
  if(asSeries){
    if(row?.family&&asView)return <SeriesDetail row={row.family} book={book} edit={dup=>change({mode:dup?"copy":"edit",row})}
      back={close} busy={busy} message={report} openStandard={openStandard}
      order={order=>review({task:"order",title:"调整公共顺序",ops:[{code:order.key}],form:{...order,revision:catalog.revision},
        lines:[row.label+" · 对所有用户的默认顺序生效"]})}/>;
    return <SeriesEditor row={row?.family} data={data} update={v=>{dirty();form(v);}} copy={copy} busy={busy} message={report} back={close}
      grades={catalog.groups.material.filter(g=>g.active&&!g.priceOnly).map(g=>g.code)} save={()=>{
        if(!data.code.trim()||!data.name.trim()){report("请填写系列名称和唯一编码。");return;}
        review({task:"save",title:copy?"复制系列":row?"保存系列":"新增系列",ops:[{code:data.key||data.code}],
          form:{...data,revision:catalog.revision},lines:[data.code+" · "+data.name+"\n"+(data.profile.enabled?"允许选用":"暂停选用")+" · "+data.children.length+" 个子型号"]});
      }}/>;
  }
  if(asView&&row&&r)return <div className="fh-stack">
    <h3>{row.code}　{r.label!==row.code?r.label:""}</h3>
    <div className="fh-pair"><span>适用范围</span><b>{row.scope}</b></div>
    <div className="fh-pair"><span>价格</span><b>{kind==="color"?pricesFor(catalog,r,r.amount):fmt(r.amount)} {unit(kind)}</b></div>
    {r.rateRevision&&<><div className="fh-pair"><span>{kind==="color"?"附加价":"价格性质"}</span>
      <b>{kind==="color"&&fmt(r.amount)+" · "}{r.basis}　V{r.rateRevision}</b></div>
      <div className="fh-pair"><span>取价依据</span><span>{r.note}</span></div></>}
    {r.effective&&<div className="fh-pair"><span>生效日期</span><span>{r.effective}</span></div>}
    {r.issue&&<p role="alert">{r.issue}</p>}
    {(catalog.editable||permitted(kind,catalog))&&<Trail kind={kind} row={row}/>}
    {(catalog.editable||writable)&&<Button className="fh-primary" size="sm" onClick={()=>change({mode:"edit",row})}>编辑档案</Button>}
  </div>;

  function save() {
    if(kind==="series")return;
    const code=normalize(kind,item.code);
    if(!code||!item.label.trim()||kind==="finish"&&!item.rate){report("请补齐编码、名称和工艺。");return;}
    if(!original&&catalog.groups[kind].some(v=>v.code===code)){report("编码已存在，请编辑原档案。");return;}
    const op:Write={code};
    if(!priceOnly)op.entry={...item,code,value:code,label:item.label.trim(),gauges:item.gauges?.filter(Boolean)};
    const scope=kind==="material"?(r?.mountOnly?"仅安装板":item.gauges?.filter(Boolean).join("、")||"不限料厚"):
      item.allow?.join("、")||"全部适用";
    const lines=[code+" · "+item.label+"\n"+(item.active?"启用":"停用")+"　"+scope];
    if(writable&&(adjusting||priceOnly||kind==="color"&&item.surcharge&&!original?.surcharge)){
      if(!valid(clean(t.price))||!t.note.trim()){report("请填写正单价和取价依据，最多四位小数。");return;}
      if(kind==="material"){
        if(!valid(meta.density)||Number(meta.density)>=100){report("请核对板料密度。");return;}
        op.sheet=meta;
        lines.push(meta.category+" · "+meta.density+" g/cm³"+(meta.effectiveFrom?" · "+meta.effectiveFrom:""));
      }
      Object.assign(op,{...t,price:clean(t.price),note:t.note.trim()});
      lines.push(original&&row?compare(catalog,kind,row,op):fmt(op.price)+" "+unit(kind)+" · "+t.basis);
    }else if(kind==="color"&&original?.surcharge&&!item.surcharge)lines.push("取消附加价，后续按工艺单价计费。");
    if(kind==="finish"&&item.rate!==code)lines.push("采用 "+item.rate+" 的现行价格");
    if(kind==="color"&&(!op.price||!original))lines.push(pricesFor(catalog,item,op.price||original?.amount||"")+" 元/㎡");
    review({task:priceOnly?"price":"save",title:original?"保存修改":"新增"+groups[kind],ops:[op],lines});
  }
  return <>
    <div className="fh-stack">
      {!priceOnly?<Editor kind={kind} item={item} book={book} change={v=>{dirty();patch(v);}}/>:<h3>{row?.label} · {row?.code}</h3>}
      {kind==="color"&&<div className="fh-hint">{pricesFor(catalog,item,t.price)} 元/㎡</div>}
      {original?.conflict&&<p role="alert"><CircleAlert size={14}/> 存在多份价格，已禁止覆盖。</p>}
      {kind==="finish"&&item.rate&&item.rate!==item.code&&<div className="fh-hint">{item.rate}　{fmt(catalog.groups.finish.find(r=>r.code===item.rate)?.amount)} 元/㎡</div>}
      {writable&&<>
        <h4>{kind==="color"?"色号附加价":"价格"}</h4>
        {kind==="material"&&<>
          <div className="fh-two">
            <Select label="板材类别" value={meta.category} disabled={!!original?.rateRevision}
              options={options(["冷轧板","不锈钢板","镀锌板","碳钢"])} onValueChange={category=>details({category})}/>
            <Input label="密度（g/cm³）" value={meta.density} onChange={e=>details({density:e.currentTarget.value})}/>
          </div>
          <Input type="date" label="生效日期" value={meta.effectiveFrom} onChange={e=>details({effectiveFrom:e.currentTarget.value})}/>
        </>}
        <div className="fh-two">
          <Input label={kind==="color"?"附加价（元/㎡）":"单价（"+unit(kind)+"）"} value={t.price}
            placeholder="待补价" onChange={e=>price({price:e.currentTarget.value})}/>
          <Select label="性质" options={bases(kind)} value={t.basis} onValueChange={basis=>price({basis})}/>
        </div>
        <Input label="取价依据" value={t.note} maxLength={240} onChange={e=>price({note:e.currentTarget.value})}/>
      </>}
    </div>
    <div className="fh-end"><Button size="sm" variant="ghost" onClick={close}>取消</Button>
      <Button size="sm" className="fh-primary" disabled={busy} onClick={save}>保存</Button></div>
  </>;
}

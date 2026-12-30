import {useEffect,useMemo,useRef,useState} from "react";
import {ChevronUp,ChevronDown,GripVertical,ImagePlus,Check,RotateCcw} from "lucide-react";
import type {SalesSource} from "./sales-customer";
import {contactError,defaultTitle,designation,publicText,type Card,type ExhibitAsset,type Gallery} from "./sales-gallery";
import {badge,prepareItem,type Item} from "./sales-gallery-source";

const blank:Card={company:"",logo:"",name:"",phone:"",wechat:"",qr:""};
const keyOf=(actor:string)=>"nodo.gallery.card.v2."+actor;
const safeImage=(url:string)=>/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(url)&&url.length<=440000;
function load(actor:string):Card{
  if(actor)try{
    const record=JSON.parse(localStorage.getItem(keyOf(actor))||"null");
    if(record&&Object.keys(blank).every(k=>typeof record[k]==="string")){
      const {name,company,phone,wechat,logo,qr}=record;
      return {name,company,phone,wechat,logo:safeImage(logo)?logo:"",qr:safeImage(qr)?qr:""};
    }
  }catch{/* Optional template only. */}
  return blank;
}
type MapOf<T>=Record<string,T>;
export function useGallery(source:SalesSource){
  const {actor,collection:lines}=source;
  const [ids,choose]=useState([source.line]),[names,rename]=useState<MapOf<string>>({});
  const [items,put]=useState<MapOf<Item>>({}),[failed,fail]=useState<MapOf<string>>({});
  const [title,titleTo]=useState(""),[water,setWater]=useState(""),[mark,stamp]=useState(false);
  const [card,setCard]=useState<Card>(()=>load(actor)),[brand,showBrand]=useState(false),[contact,enable]=useState(false);
  const [permissions,policy]=useState([1,1,1]),[info,say]=useState(""),[upload,uploading]=useState(false);
  const [notify,remind]=useState(()=>{
    try{return !!actor&&localStorage.getItem(keyOf(actor)+".alert")==="1";}catch{return false;}
  });
  const [retry,again]=useState(0);
  const selected=ids.map(key=>lines.find(l=>l.key===key)).filter(row=>!!row);
  const stampKey=JSON.stringify(lines.map(l=>[l.key,l.revision,l.blocked]));
  const valid=lines.filter(l=>!l.blocked);
  const mounted=useRef(true),pending=useRef(false);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  // One in-flight scene at a time, always prefer the first missing selection.
  useEffect(()=>{
    if(pending.current)return;
    const row=selected.find(l=>!l.blocked&&!failed[l.key]&&items[l.key]?.check.revision!==l.revision);
    if(!row)return;
    pending.current=true;
    prepareItem(row,source).then(item=>{
      if(mounted.current)put(prev=>({...prev,[row.key]:item}));
    },()=>{if(mounted.current)fail(prev=>({...prev,[row.key]:"资料未就绪，点击重试"}));})
      .finally(()=>{pending.current=false;if(mounted.current)again(n=>n+1);});
  },[stampKey,ids,items,failed,retry]);
  const built=useMemo(()=>{
    const problems:string[]=[],assets:ExhibitAsset[]=[],checks:Item["check"][]=[];
    const products:Gallery["products"]=[];
    const slots=new Map<string,number>();
    if(!ids.length)problems.push("请至少选一台 AE 箱。");
    if(selected.length!==ids.length||selected.some(l=>!!l.blocked))problems.push("产品已变更，请重新选择。");
    const name=title.trim(),wm=water.trim();
    const validTitle=publicText(name,30),validMark=publicText(wm,24)&&!!wm;
    if(!validTitle)problems.push("标题请使用对外名称，去掉编号、价格或特殊字符。");
    if(mark&&!validMark)problems.push("请填写不含内部信息的水印。");
    const company=card.company.trim(),validBrand=publicText(company,24)&&!!(company||card.logo);
    if(brand&&!validBrand)problems.push("请提供对外企业名称或标志。");
    const personal={name:card.name.trim(),phone:card.phone.trim(),wechat:card.wechat.trim(),qr:card.qr};
    const err=contactError(personal);
    if(contact&&err)problems.push(err);
    if(upload)problems.push("正在处理图片。");
    let memory=0;
    for(const line of selected){
      const result=items[line.key];
      if(!result||result.check.revision!==line.revision||line.blocked){
        problems.push(failed[line.key]?"有产品需要重新准备。":"正在准备所选产品和四个视图。");continue;
      }
      const {asset,product,check}=result;
      const title=(names[line.key]||"").trim();
      const safe=publicText(title,22);
      if(!safe)problems.push("第 "+(line.index+1)+" 项请使用简短对外名称，去掉内部编号。");
      if(!slots.has(check.signature)){
        slots.set(check.signature,assets.length);assets.push(asset);
        memory+=asset.views.reduce((n,url)=>n+url.length,0)+asset.mesh.parts.reduce((n,p)=>n+(p[2].length+p[3].length)*7,0);
      }
      checks.push(check);
      products.push({...product,name:safe&&title?title:designation(product.door),slot:slots.get(check.signature)!});
    }
    if(memory>41500000)problems.push("展示包过大，请减少柜型或分组分享。");
    const gallery:Gallery={v:2,title:validTitle&&name?name:defaultTitle,mark:mark&&validMark?wm:"",
      brand:brand&&validBrand?{company,logo:card.logo}:null,contact:contact&&!err?personal:null,permissions,products};
    return {bundle:{gallery,assets},checks,problems:[...new Set(problems)]};
  },[stampKey,items,ids,names,failed,card,contact,title,brand,mark,water,permissions,upload]);
  function toggle(id:string){
    if(!ids.includes(id)&&ids.length>=10){say("一份方案最多展示 10 台。");return;}
    choose(ids.includes(id)?ids.filter(i=>id!==i):[...ids,id]);say("");
  }
  function move(id:string,index:number){
    if(!ids.includes(id)||index<0||index>=ids.length)return;
    const next=ids.filter(k=>k!==id);next.splice(index,0,id);choose(next);
  }
  function template(save:boolean){
    try{
      if(save)localStorage.setItem(keyOf(actor),JSON.stringify(card));
      else {localStorage.removeItem(keyOf(actor));setCard(blank);enable(false);showBrand(false);}
      say(save?"已保存到本机当前账号。下次仍需手动开启。":"本机名片已清除。");
    }catch{say("浏览器无法保存名片，仅本次有效。");}
  }
  async function image(field:"qr"|"logo",file?:File){
    if(!file)return;
    uploading(true);say("");
    try{const url=await badge(file,field==="qr");setCard(c=>({...c,[field]:url}));}
    catch(e){say(e instanceof Error?e.message:"图片处理失败。");}
    finally{uploading(false);}
  }
  function alarm(next:boolean){
    remind(next);
    try{localStorage.setItem(keyOf(actor)+".alert",next?"1":"0");}catch{say("提醒设置仅本次有效。");}
  }
  return {lines,actor,valid,selected,ids,choose,names,rename,items,failed,fail,title,titleTo,water,setWater,mark,stamp,
    card,setCard,brand,showBrand,contact,enable,permissions,policy,info,say,upload,notify,alarm,toggle,move,template,image,...built};
}
type Config=ReturnType<typeof useGallery>;
export function Products({g}:{g:Config}){
  const drag=useRef("");
  const {ids,lines,valid,selected,items,names,failed,choose}=g;
  const [over,hover]=useState("");
  const all=valid.length>0&&ids.length===Math.min(valid.length,10);
  return <div className="sx-form">
    <label>方案标题<input maxLength={30} value={g.title} placeholder={defaultTitle} onChange={e=>g.titleTo(e.target.value)}/></label>
    <div className="sx-row"><b>已选 {ids.length} / {lines.length} 台</b>
      <button onClick={()=>choose(all?[]:valid.slice(0,10).map(l=>l.key))}>{all?"清空选择":valid.length>10?"选前 10 台":"全选可用"}</button></div>
    <small>拖动调整顺序，首台作为封面。原名仅供核对，空白时对外显示柜型。</small>
    <div className="sx-products">{[...selected,...lines.filter(l=>!ids.includes(l.key))].map(row=>{
      const key=row.key,index=ids.indexOf(key),on=index>=0,ready=items[key]?.check.revision===row.revision;
      return <article key={key} data-picked={on} data-over={over===key}
        onDragOver={e=>{if(on&&drag.current){e.preventDefault();hover(key);}}}
        onDrop={e=>{e.preventDefault();g.move(drag.current,index);hover("");drag.current="";}}>
        <div className="sx-choice-line">
          {on&&<span className="sx-grip" draggable aria-label="拖动排序" onDragStart={e=>{
            drag.current=key;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain","AE");
          }} onDragEnd={()=>{drag.current="";hover("");}}><GripVertical/></span>}
          <label><input type="checkbox" checked={on} disabled={!on&&!!row.blocked} onChange={()=>g.toggle(key)}/>
            <span title={row.label}>{row.index+1} · {row.label||"柜体"}</span></label>
          {!on&&<em>{row.blocked==="选择产品系列"?"未选型":row.blocked||"可选"}</em>}
          {on&&ids.length>1&&<><button aria-pressed={!index} aria-label="设为封面" onClick={()=>g.move(key,0)}>{!index?"封面":"置顶"}</button>
            <button aria-label="上移" disabled={!index} onClick={()=>g.move(key,index-1)}><ChevronUp/></button>
            <button aria-label="下移" disabled={index===ids.length-1} onClick={()=>g.move(key,index+1)}><ChevronDown/></button></>}
        </div>
        {on&&<div className="sx-alias">
          <input aria-label={"第 "+(row.index+1)+" 项对外名称"} maxLength={22} placeholder={ready?designation(items[key].product.door):"对外名称（可选）"}
            value={names[key]||""} onChange={e=>g.rename({...names,[key]:e.target.value})}/>
          {failed[key]?<button onClick={()=>g.fail({...failed,[key]:""})}><RotateCcw/>重试</button>:
            ready?<Check aria-label="资料已准备"/>:<span>准备中</span>}
        </div>}
        {on&&ready&&items[key].product.partial&&<small>部分附件未展示，客户页面会注明。</small>}
      </article>;
    })}</div>
  </div>;
}

export function Persona({g}:{g:Config}){
  const text=(k:keyof Card,label:string,max:number)=><label>{label}<input autoComplete="off" value={g.card[k]} maxLength={max}
    onChange={e=>g.setCard({...g.card,[k]:e.target.value})}/></label>;
  const badge=(k:"logo"|"qr",name:string)=><div className="sx-row">
    <label className="sx-upload"><ImagePlus/>{name}<input type="file" disabled={g.upload} accept="image/png,image/jpeg,image/webp"
      onChange={e=>{void g.image(k,e.target.files?.[0]);e.target.value="";}}/></label>
    {g.card[k]&&<><img alt={name} src={g.card[k]}/><button onClick={()=>g.setCard({...g.card,[k]:""})}>移除</button></>}</div>;
  const toggle=(title:string,value:boolean,fn:(v:boolean)=>void)=><div className="sx-row"><b>{title}</b>
    <button role="switch" aria-label={title} aria-checked={value} onClick={()=>fn(!value)}><i/></button></div>;
  return <div className="sx-form">
    {toggle("企业标识",g.brand,g.showBrand)}
    {g.brand&&<div className="sx-inset">{text("company","对外企业名",24)}{badge("logo","企业标志")}</div>}
    {toggle("联系销售",g.contact,g.enable)}
    {g.contact&&<div className="sx-inset">{text("name","公开称呼",16)}{text("phone","联系电话",23)}
      {text("wechat","微信号",24)}{badge("qr","微信二维码")}</div>}
    <div className="sx-actions"><button disabled={!g.actor||g.upload||(!g.contact&&!g.brand)}
      onClick={()=>g.template(true)}>保存名片模板</button>
      <button disabled={!g.actor} onClick={()=>g.template(false)}>清除本机模板</button></div>
    <small>本机按账号保存。请核对公开信息和图片，勿上传内部资料。</small>
    {toggle("展示水印",g.mark,g.stamp)}
    {g.mark&&<input value={g.water} aria-label="水印内容" placeholder="经授权的企业名或客户简称" maxLength={24} onChange={e=>g.setWater(e.target.value)}/>}
    <b className="sx-sub">方案资料</b>
    {["高清图片","演示视频","PDF 方案书"].map((label,i)=><div className="sx-row" key={label}><span>{label}</span>
      <div className="sx-choice" role="group" aria-label={label}>
        {["关闭","仅看","可下载"].map((name,j)=><button key={j} aria-pressed={g.permissions[i]===j}
          onClick={()=>g.policy(g.permissions.map((n,k)=>k===i?j:n))}>{name}</button>)}
      </div></div>)}
    <small>资料随展示版本固定。关闭资料入口仍可看柜体，权限无法阻止截屏。</small>
  </div>;
}

import {useState} from "react";
import {Combobox} from "./arc/combobox/combobox";
import Button from "./arc/button/button";
import {type ConfigNode,type ConfigBook} from "./standard-api";
import {nodeKeys} from "./assembly-readout";
import {axes,names,specName,type Axis} from "./assembly-rule-text";
import profile from "./ae-linkage.json" with {type:"json"};

const hints={
  standard:"每台柜都带入",conditional:"按尺寸或材质决定",optional:"销售选中后带入",linked:"随主件自动带入",
};
type Props={book:ConfigBook;nodes:ConfigNode[];parent:string;apply:(n:Omit<ConfigNode,"id">)=>void};
export function NewRule({book,nodes,parent,apply}:Props){
  const [mode,set]=useState<ConfigNode["mode"]>(parent&&nodes.find(n=>n.id===parent)?.mode!=="group"?"linked":"standard");
  const [owner,where]=useState(parent);
  const [id,pick]=useState("");
  const [title,name]=useState("");
  const [qty,amount]=useState(1);
  const [axis,field]=useState<Axis>("height");
  const [cut,setCut]=useState("");
  const [operator,op]=useState(">=");
  const root=nodes.find(n=>n.id===owner);
  const ownerCodes=new Set(root?book.items.filter(i=>nodeKeys(root).includes(i.id)).map(i=>i.code):[]);
  const rodDriver=profile.followerFamilies.find(f=>f.key==="MS821")!.code;
  const inner=ownerCodes.has(profile.innerDoor.codes.leaf);
  const available=book.items.filter(i=>{
    if(book.references?.[i.id]?.plate)return false;
    if(i.kind==="inner")return mode==="optional"&&inner&&!nodes.some(n=>n.itemId===i.id);
    if(i.kind==="kit")return mode==="linked"&&i.parts?.length===2&&!nodes.some(n=>nodeKeys(n).includes(i.id))&&
      (i.id==="kit:ae:rods"?ownerCodes.has(rodDriver):inner);
    return i.kind!=="process"||mode==="standard"||mode==="linked";
  });
  const item=available.find(i=>i.id===id);
  const group=mode==="group",ruled=mode==="conditional",process=item?.kind==="process";
  const kit=item?.kind==="kit";
  const valid=group?!!title.trim():item&&qty>0&&qty<=10000&&(item.measure!=="piece"||Number.isInteger(qty))&&
    (!ruled||Number(cut)>0)&&(mode!=="linked"||root&&root.mode!=="group");
  function add(){
    if(!valid)return;
    if(id==="kit:ae:rods"&&item&&!group){
      const one={type:"fixed" as const,value:1};
      apply({name:item.name,mode:"conditional",parent:owner,enabled:true,replaceable:false,
        itemId:"",qty:one,rules:[{itemId:id,qty:one,groups:[[{field:"parentCode",op:"=",value:rodDriver}]]}]});
      return;
    }
    const value:ConfigNode["qty"]={type:process?"length":mode==="linked"?"follow":"fixed",value:process||item?.kind==="inner"||group||kit?1:qty};
    apply({name:group?title.trim():item!.name,mode,parent:owner,enabled:true,replaceable:false,
      itemId:group||ruled?"":id,qty:value,rules:ruled?[{itemId:id,qty:value,
        groups:[[{field:axis,op:operator,value:Number(cut)}]]}]:[]});
  }
  return <div className="ar-new">
    <h3>这件物料什么时候装？</h3>
    <div className="ar-kinds">{(Object.keys(hints) as (keyof typeof hints)[]).map(k=>
      <button key={k} aria-pressed={mode===k} onClick={()=>set(k)}><b>{names[k]}</b><small>{hints[k]}</small></button>)}</div>
    <div className="std-dims"><label>{mode==="linked"?"跟随哪个主件":"所属分组或主件"}
      <select value={owner} onChange={e=>where(e.target.value)}>
        <option value="">{mode==="linked"?"选择主件":"独立规则"}</option>
        {nodes.filter(n=>!book.items.some(i=>i.id===n.itemId&&i.kind==="inner")).map(n=>
          <option key={n.id} disabled={mode==="linked"&&n.mode==="group"} value={n.id}>{n.name} · {names[n.mode]}</option>)}</select></label>
      {!group&&!process&&!kit&&item?.kind!=="inner"&&<label>{mode==="linked"?"每个主件用量":"每台用量"}
        <input type="number" min=".001" step="any" value={qty||""} onChange={e=>amount(Number(e.target.value))}/></label>}</div>
    {group?<div className="std-dims"><label>分组名称<input value={title} maxLength={120} onChange={e=>name(e.target.value)}/></label></div>:
      <Combobox label="从物料总库选用" placeholder="搜索物料、规格或编码" emptyMessage="当前柜型没有可用物料"
        options={available.map(i=>({value:i.id,label:specName(i)+" · "+i.code}))} value={item?.id??""} onValueChange={v=>{pick(v);amount(1);}}/>}
    {kit&&<small>随主件带入 1 套，两件合并计量。</small>}
    {ruled&&<div className="std-dims"><label>生效条件<select value={axis} onChange={e=>field(e.target.value as Axis)}>
      {Object.entries(axes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label>比较<select value={operator} onChange={e=>op(e.target.value)}>{["<","<=","=",">=",">"].map(k=><option key={k}>{k}</option>)}</select></label>
      <label>尺寸 (mm)<input type="number" value={cut} onChange={e=>setCut(e.target.value)}/></label></div>}
    <div className="std-head">
      <Button size="sm" variant="ghost" onClick={()=>set(group?"standard":"group")}>{group?"返回添加物料":"仅建分组"}</Button>
      <Button size="sm" disabled={!valid} onClick={add}>加入编辑区</Button>
    </div>
  </div>;
}

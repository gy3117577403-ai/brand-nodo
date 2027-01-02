import {Combobox} from "./arc/combobox/combobox";
import {type ConfigNode,type ConfigBook,type ConfigItem} from "./standard-api";
import {nodeKeys} from "./assembly-readout";
import {byId,specName} from "./assembly-rule-text";
import profile from "./ae-linkage.json" with {type:"json"};

export const lift=profile.liftingRule;
export const lockCode=profile.followerFamilies.find(f=>f.key==="MS821")!.code;
export const innerCode=profile.innerDoor.codes.leaf;
export const isAE=(book:ConfigBook)=>["AE","AE-101","AE-202"].includes(book.target);
export function emptyRule():ConfigNode{
  return {id:"n"+Array.from(crypto.getRandomValues(new Uint32Array(3)),i=>i.toString(36)).join(""),
    name:"",mode:"standard",enabled:true,parent:"",itemId:"",qty:{type:"fixed",value:1},rules:[],replaceable:false};
}

export function parentsFor(node:ConfigNode,nodes:ConfigNode[],items:ConfigItem[],code?:string){
  const blocked=new Set([node.id]),index=byId(items);
  for(const id of blocked)for(const n of nodes)if(n.parent===id)blocked.add(n.id);
  return nodes.filter(p=>p.mode!=="group"&&!blocked.has(p.id)&&p.enabled&&
    !nodeKeys(p).some(k=>["kit","inner","process"].includes(index.get(k)?.kind||""))&&
    (!code||nodeKeys(p).some(k=>index.get(k)?.code===code)));
}

export function positionName(n:ConfigNode,nodes:ConfigNode[],item:ConfigItem|undefined){
  const parent=nodes.find(p=>p.id===n.parent);
  if(item?.kind==="inner")return "内门板";
  if(item?.kind==="process")return parent&&parent.mode!=="group"?"内门板":"外门板";
  const code=item?.code;
  if(code===lift.code||code===lift.plate||code===profile.outfitCodes.slope||code===profile.outfitCodes.weld)return "顶板";
  if(code===profile.doorStripRule.code)return "外门板";
  if(code===innerCode)return "内门板";
  if(code===profile.outfitCodes.base||code===profile.outfitCodes.cover)return "柜底";
  if(code&&Object.hasOwn(profile.interior.rails,code))return "柜内";
  if(parent&&parent.mode==="group"&&["外门板","内门板","顶板"].includes(parent.name))return parent.name;
  return ({"顶部组件":"顶板","外门组件":"外门板","内门组件":"内门板","背部组件":"背板",
    "底部组件":"柜底","底座组件":"底座","内部安装":"柜内","柜体组件":"柜体"} as Record<string,string>)[item?.section||""]||"随模型";
}

export function doorPosition(n:ConfigNode,nodes:ConfigNode[],inside:string):ConfigNode{
  if(inside)return {...n,parent:inside,mode:"linked"};
  const outside=nodes.find(p=>p.mode==="group"&&p.name==="外门板"&&p.enabled);
  return {...n,parent:outside?.id||"",mode:"standard"};
}

function defaultRule(node:ConfigNode,i:ConfigItem,book:ConfigBook,nodes:ConfigNode[]):ConfigNode{
  const next={...emptyRule(),id:node.id,itemId:i.id,name:i.name};
  const owner=(code:string)=>parentsFor(node,nodes,book.items,code)[0]?.id||"";
  if(i.kind==="process")return doorPosition({...next,qty:{type:"length",value:1}},nodes,"");
  if(i.kind==="inner")return {...next,mode:"optional",parent:owner(innerCode)};
  if(i.id==="kit:ae:rods")return {...next,itemId:"",parent:owner(lockCode),mode:"conditional",
    rules:[{itemId:i.id,qty:next.qty,groups:[[{field:"parentCode",op:"=",value:lockCode}]]}]};
  if(i.kind==="kit"||isAE(book)&&i.code===lift.plate)
    return {...next,mode:"linked",parent:owner(i.kind==="kit"?innerCode:lift.code),qty:{type:"follow",value:1}};
  const where=positionName(next,nodes,i);
  next.parent=nodes.find(p=>p.mode==="group"&&p.name===where&&p.enabled)?.id||"";
  if(isAE(book)&&i.code===lift.code){
    return {...next,mode:"optional",itemId:"",rules:["<",">="].map((op,k)=>({itemId:i.id,
      qty:{type:"fixed",value:k?lift.deepQuantity:lift.quantity},groups:[[{field:"depth",op,value:lift.fourFromDepth}]]}))};
  }
  if(isAE(book)&&i.code===profile.doorStripRule.code)return {...next,mode:"optional",qty:{type:"door",value:1}};
  if(isAE(book)&&book.references?.[i.id]?.present)return {...next,mode:"optional",qty:{type:"model",value:1}};
  return next;
}

type Props={book:ConfigBook;nodes:ConfigNode[];node:ConfigNode;change:(n:ConfigNode)=>void};
export function NewRule({book,nodes,node,change}:Props){
  const current=nodeKeys(node)[0]||"";
  const used=new Set(nodes.flatMap(nodeKeys));
  const options=book.items.filter(i=>{
    if(book.references?.[i.id]?.plate)return false;
    if((i.kind==="kit"||i.kind==="inner")&&used.has(i.id))return false;
    if(i.kind==="kit"&&i.parts?.length!==2)return false;
    const required=i.id==="kit:ae:rods"?lockCode:i.kind==="kit"||i.kind==="inner"?innerCode:
      isAE(book)&&i.code===lift.plate?lift.code:"";
    return !required||parentsFor(node,nodes,book.items,required).length>0;
  });
  return <Combobox label="物料" value={current} placeholder="搜索物料、规格或编码" emptyMessage="没有适用物料"
    options={options.map(i=>({value:i.id,label:specName(i),keywords:[i.code]}))}
    onValueChange={key=>{
      const i=options.find(p=>p.id===key);
      change(i?defaultRule(node,i,book,nodes):{...emptyRule(),id:node.id});
    }}/>;
}

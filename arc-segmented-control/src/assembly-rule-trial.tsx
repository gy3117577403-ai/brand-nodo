import type {ConfigBook,ConfigNode,ConfigSpec} from "./standard-api";
import {previewBook} from "./standard-api";
import {nodeKeys,forDoor} from "./assembly-readout";
import {errorOwners,byId,primary,localIssues,sampling,ruleLabel} from "./assembly-rule-text";
import {isAE,lift} from "./assembly-rule-new";

function ruleError(node:ConfigNode,book:ConfigBook,nodes:ConfigNode[]){
  const catalog=byId(book.items),owner=primary(node,nodes);
  const issue=localIssues(nodes,book).get(node.id);
  if(issue)return issue;
  if(!node.enabled)return "";
  if(node.mode==="linked"&&!owner)return "请选择跟随的主件";
  if(node.mode==="conditional"&&!node.rules.length)return "请填写装配条件";
  for(const [i,row] of (node.rules.length?node.rules:[node]).entries()){
    const item=catalog.get(row.itemId||node.itemId);
    if(!item||book.references?.[item.id]?.plate)return "请选择当前柜型的物料";
    const prefix=node.rules.length>1?"第 "+(i+1)+" 条规则，":"";
    const q=row.qty;
    if(!(q.value>=.001&&q.value<=10000))return prefix+"用量应大于零且不超过 10000";
    if(item.measure==="piece"&&!Number.isInteger(q.value))return prefix+"计件数量必须是整数";
    if(q.type==="follow"&&!owner)return "请指定跟随的主件";
    if(q.type==="length"&&item.measure==="piece")return "计件物料不能按长度计量";
    const groups=node.rules[i]?.groups;
    if(groups&&(!groups.length||groups.some(g=>!g.length||g.some(c=>c.value===""||
        typeof c.value==="number"&&(!Number.isFinite(c.value)||c.value<0)))))
      return prefix+"请补全条件";
  }
  return "";
}

// Match the registered AE fitting before accepting a new rule. These quantities also
// drive technical hole placement, so they cannot be overridden by a price-only edit.
function fittingError(nodes:ConfigNode[],book:ConfigBook){
  if(!isAE(book))return "";
  const catalog=byId(book.items);
  const has=(n:ConfigNode,code:string)=>nodeKeys(n).some(id=>catalog.get(id)?.code===code);
  const fitting=(list:ConfigNode[])=>list.filter(n=>has(n,lift.code)||has(n,lift.plate));
  if(JSON.stringify(fitting(nodes))===JSON.stringify(fitting(book.liveNodes)))return "";
  const active=(n:ConfigNode):boolean=>{
    let current:ConfigNode|undefined=n;
    const seen=new Set<string>();
    while(current){
      if(!current.enabled||seen.has(current.id))return false;
      seen.add(current.id);
      const parent:string=current.parent;
      current=nodes.find(p=>p.id===parent);
    }
    return true;
  };
  const enabled=nodes.filter(active);
  for(const n of enabled){
    if(has(n,lift.code)){
      const paired=enabled.filter(p=>p.parent===n.id&&has(p,lift.plate));
      if(paired.length!==1)return "吊环需配套一条加强板规则";
      if(n.mode!=="optional"||!n.rules.length||n.rules.some(r=>{
        const bounds=r.groups.flat().filter(c=>c.field==="depth");
        const op=bounds[0]?.op;
        return r.groups.length!==1||bounds.length!==1||Number(bounds[0].value)!==lift.fourFromDepth||
          (op!=="<"&&op!==">=")||r.qty.type!=="fixed"||r.qty.value!==(op==="<"?lift.quantity:lift.deepQuantity);
      }))return "吊环用量与技术装配的柜深分段不一致";
    }
    if(has(n,lift.plate)&&(!enabled.some(p=>p.id===n.parent&&has(p,lift.code))||
        n.mode!=="linked"||n.qty.type!=="follow"||n.qty.value!==1))return "每个吊环应随装一块吊环加强板";
  }
  return "";
}

export async function validateRules(book:ConfigBook,nodes:ConfigNode[],spec:ConfigSpec,signal:AbortSignal,edited?:ConfigNode){
  const issue=edited?ruleError(edited,book,nodes):localIssues(nodes,book).values().next().value||fittingError(nodes,book);
  if(issue)return [issue];
  const sample=edited?sampling(edited,nodes,spec):spec;
  const specs=[sample];
  if(book.target==="AE-101"){
    const other=forDoor(sample,sample.hinge==="left"?"right":"left");
    specs.push({...other,selected:sample.selected});
  }
  const answers=await Promise.all(specs.map(s=>previewBook(book.target,nodes,s,signal)));
  const messages=new Set<string>(),catalog=byId(book.items);
  answers.forEach(({errors},i)=>{
    for(const error of errors){
      const owners=errorOwners(error,nodes,catalog);
      if(edited&&owners.length&&!owners.some(o=>o.id===edited.id||o.parent===edited.id))continue;
      if(i&&answers[0].errors.includes(error))continue;
      const label=i?(specs[i].hinge==="left"?"左单门":"右单门")+" · ":"";
      messages.add(label+error);
    }
  });
  return [...messages];
}

export function commitDraft(book:ConfigBook,nodes:ConfigNode[],draft:ConfigNode){
  // Existing rules retain their original names and keys for history and downstream references.
  if(nodes.some(n=>n.id===draft.id))return nodes.map(n=>n.id===draft.id?draft:n);
  return [...nodes,{...draft,name:ruleLabel(draft,byId(book.items))}];
}

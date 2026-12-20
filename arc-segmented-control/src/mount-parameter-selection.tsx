import type {Dims,RecordEntry} from "./mount-review";
import {edgeDistances,edgeText,customAxis,fieldNames,xEdges,yEdges,withEdges,
  type Formula,type Metric,type ParameterTemplate,type WorkingRule} from "./mount-parameter-data";
import {zero,type Correction} from "./review-pose";

type Installation=Pick<WorkingRule,"parameters"|"moves">;
const metrics=["low","rise","pitchX","pitchY","support"] as const;
const fixed=["gauge","supportGauge","diameter","kit","quantity","excludes"] as const;
const dimensions=["width","height","depth"] as const;
const axes=[{pair:xEdges,span:"spanX",offset:"x",anchor:"anchorX",move:"dx",index:0},
  {pair:yEdges,span:"spanY",offset:"y",anchor:"anchorY",move:"dy",index:1}] as const;
const term=(f:Formula)=>[f.source,f.add,f.times,f.over,
  f.when&&[f.when.by,f.when.op,f.when.cut,f.when.use.source,f.when.use.add,f.when.use.times,f.when.use.over]];
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);

// Compare installation requirements, never the resulting size of a particular sample.
export function changes(base:Installation,rule:Installation,dims:Dims){
  const a=base.parameters,b=rule.parameters,from=base.moves[0]??zero,to=rule.moves[0]??zero;
  const keys:string[]=[];
  if(from[5]!==to[5])keys.push("direction");
  const before=edgeDistances(base,dims),after=edgeDistances(rule,dims);
  for(const {pair,span,offset,anchor,move,index} of axes){
    if(customAxis(b,pair[0])||from[index]!==to[index]){
      // A stored segmented formula or a position correction must survive a history restore.
      if(from[index]!==to[index])keys.push(move);
      if(a[anchor]!==b[anchor])keys.push(anchor);
      for(const k of [span,offset])if(!same(term(a.formulas[k]),term(b.formulas[k])))keys.push(k);
    }else if(customAxis(a,pair[0]))keys.push(...pair);
    else for(const k of pair)if(before[k]!==after[k])keys.push(k);
  }
  for(const k of metrics)if(!same(term(a.formulas[k]),term(b.formulas[k])))keys.push(k);
  for(const k of fixed)if(!same(a[k],b[k]))keys.push(k);
  for(const k of dimensions)for(const i of [0,1])if(a.limits[k][i]!==b.limits[k][i])keys.push(k+(i?"Max":"Min"));
  return keys;
}

// The server releases only the edited keys. Preserve unrelated pending values in its
// separate remainingDraft, without showing them in the live preview or treating them as edits.
export function preserveDraft(rule:Installation,keys:string[],draft:RecordEntry|undefined,dims:Dims){
  if(!draft?.parameters||!keys.length)return rule;
  const src=rule.parameters,pose=rule.moves[0]??zero;
  let parameters=structuredClone(draft.parameters);
  const move:Correction=[...(draft.moves[0]??zero)];
  if(keys.includes("direction"))move[5]=pose[5];
  const moves={0:move};
  for(const axis of axes){
    const {pair,span,offset,anchor,index}=axis;
    if([span,offset,anchor,axis.move].some(k=>keys.includes(k))){
      parameters.formulas[span]=src.formulas[span];parameters.formulas[offset]=src.formulas[offset];
      parameters[anchor]=src[anchor];move[index]=pose[index];
      continue;
    }
    const edited=pair.filter(k=>keys.includes(k));
    if(!edited.length)continue;
    // A legacy variable edge cannot be split into two fixed offsets. Leave the
    // original in history and use the edited pair in this working copy only.
    const values=edgeDistances({parameters,moves},dims),current=edgeDistances(rule,dims);
    for(const k of customAxis(parameters,pair[0])?pair:edited)values[k]=current[k];
    parameters=withEdges({parameters,moves},pair[0],values);
  }
  for(const k of metrics)if(keys.includes(k))parameters.formulas[k]=src.formulas[k];
  for(const k of fixed)if(keys.includes(k))Object.assign(parameters,{[k]:src[k]});
  for(const k of dimensions)for(const i of [0,1]){
    if(keys.includes(k+(i?"Max":"Min")))parameters.limits[k][i]=src.limits[k][i];
  }
  return {parameters,moves:move.some(Boolean)?moves:{}};
}

export function describeChanges(template:ParameterTemplate,rule:Installation,dims:Dims,keys:string[]){
  const distances=edgeDistances(rule,dims);
  return keys.map(k=>{
    if(k==="direction")return rule.moves[0]?.[5]===2?"后排":"前排";
    const label=fieldNames(template,[k]);
    if(k in distances)return label+edgeText(distances[k as keyof typeof distances]);
    if(k in rule.parameters.formulas)return label+(rule.parameters.formulas[k as Metric].when?"（分段）":"");
    if(k==="quantity")return label+" "+rule.parameters.quantity+" 套";
    if(k==="gauge"||k==="supportGauge"||k==="diameter")return label+" "+rule.parameters[k]+" mm";
    return label;
  }).join("、");
}

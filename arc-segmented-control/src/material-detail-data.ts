import {boundCost,complete,modelPriceRows,sameDims,selectedRule,validSale,type Dimensions} from "./material-cost";
import {catalogSources,orderedSpecifications,parentDrawing,specificationGroups,specificationKeys,specificationParents} from "./price-list-data";
import type {CostLibrary,DisplayDefault,PriceRecord} from "./price-library-api";
import {trialKind,validTrialSize} from "./trial-part-shapes";

// The anchor identifies the family preference only. Its position or price never sets the standard.
export function familyAnchor(items:PriceRecord[]){
  const drawings=items.filter(parentDrawing);
  return drawings.length===1?drawings[0].id:items.map(p=>p.id).sort()[0];
}

export function detailIndex(items:PriceRecord[]){
  const {models,rates,groups}=catalogSources(items);
  const parents=specificationParents(models);
  const keys=specificationKeys(models,parents);
  const families=specificationGroups(models.filter(p=>!p.kitId&&!groups.get(p.id)?.paired),keys);
  return {parents,keys,families,rates,groups};
}

export function matchesDisplay(p:PriceRecord,choice:DisplayDefault){
  return p.id===choice.id&&p.unit===choice.unit&&p.specification===choice.specification&&
    (p.material||"")===choice.material&&(p.costRuleVersion||"")===choice.ruleVersion;
}

export function facts(p:PriceRecord,label:string,material:string){
  // Older lifting eyes describe the thread on their model, and the steel in the specification.
  const steel=/^(不锈钢|普钢|碳钢)配置$/.exec(label)?.[1];
  const thread=p.modelNote?.match(/(?:^|[·\s])(M\d+(?:[×x]\d+(?:\.\d+)?)?)\s*吊环(?:\s|·|$)/)?.[1];
  const metal=(steel||material||"").replace(/^(不锈钢|普钢|碳钢)配置$/,"$1");
  let spec=steel?(thread||""):label;
  if(metal&&spec.endsWith(" · "+metal))spec=spec.slice(0,-metal.length-3);
  return {spec:spec||"—",metal:metal||"—"};
}

function trialDimensions(p:PriceRecord,dims?:Dimensions){
  if(!dims||!trialKind(p))return;
  const size={width:dims["柜宽"]??dims["宽"],height:dims["柜高"]??dims["高"]};
  return validTrialSize(size)?size:undefined;
}

function lineFor(model:PriceRecord,variant:ReturnType<typeof modelPriceRows>[number],library?:CostLibrary){
  const {p,material,dims,issue}=variant;
  const formula=p.kind==="accessory"&&p.costRule&&!p.priceHidden;
  const rule=formula?selectedRule(library,p.costRule?.rule):undefined;
  const size=dims??p.costRule?.cabinet;
  const trial=formula?boundCost(p,library,dims):undefined;
  const reason=p.facePriceIssue||trial?.reason||"";
  const faceIssue=reason||issue||trial?.faceIssue;
  const sale=trial?trial.sale:variant.sale;
  const price=reason?null:trial?trial.total:p.price;
  const spec=variant.spec===p.name&&!p.specification?"":variant.spec;
  const actual=rule&&size&&complete(rule,size)?size:undefined;
  const identity=JSON.stringify([p.id,dims&&rule?.dimensions.map(d=>dims[d])]);
  return {p,model,key:identity,...facts(p,spec,material),trial,reason,faceIssue,price,
    original:!dims,dims:actual,trialSize:trialDimensions(model,actual),
    sale:!faceIssue&&validSale(sale)?sale:null,rule};
}
export type DetailLine=ReturnType<typeof lineFor>;
export type DetailFamily=ReturnType<typeof detailFamily>;

export function detailFamily(item:PriceRecord,index:ReturnType<typeof detailIndex>,library?:CostLibrary,
  defaults?:Record<string,DisplayDefault>){
  const key=index.keys(item);
  const members=item.kitId||index.groups.get(item.id)?.paired?[item]:index.families.get(key)??[item];
  const anchor=familyAnchor(members);
  const saved=defaults?.[anchor];
  const lines:DetailLine[]=[];
  for(const model of orderedSpecifications(members,key)){
    const rate=index.rates.get(model.id)??model;
    if(rate.priceHidden||model.priceHidden)continue;
    const parent=index.parents.get(model.id);
    const geometry=parent?.kind==="auxiliary"&&parent.meshUrl?parent:
      model.meshUrl?model:parent?.meshUrl?parent:model;
    // A drawing shared by purchasing rates does not itself own an extra price.
    if(members.length>1&&parentDrawing(model)&&!rate.salesPrice&&!rate.facePrices?.length&&
      members.some(other=>!parentDrawing(other)))continue;
    for(const price of modelPriceRows([rate],library))lines.push(lineFor(geometry,price,library));
  }
  const own=index.rates.get(item.id)??item;
  const base=lines.find(l=>l.p.id===own.id&&l.original);
  const original=lines.filter(l=>l.original);
  const marked=original.filter(l=>/^(标准|标准规格|标准款|标配)$/.test(l.p.specification.trim()));
  const drawing=original.filter(l=>parentDrawing(l.p)&&l.sale);
  const standard=saved?lines.find(l=>matchesDisplay(l.p,saved)&&
    (saved.dims?!!l.rule&&!!l.dims&&sameDims(l.rule,l.dims,saved.dims):l.original)):
    original.length===1?original[0]:marked.length===1?marked[0]:drawing.length===1?drawing[0]:undefined;
  // Never use order, minimum sale or workbook reference values as an implicit standard.
  return {anchor,saved,lines,standard,base};
}

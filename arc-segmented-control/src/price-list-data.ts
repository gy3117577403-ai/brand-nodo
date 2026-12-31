import type { CostLibrary, MaterialCatalog, PriceRecord } from "./price-library-api";
import { attachmentCategory } from "./attachment-categories";
import { kitWords } from "./ae-kits";
import { boundCost, specificationLabel, validSale } from "./material-cost";
import { drawingReview, groupName, priceGroups, type PriceGroup } from "./price-material-groups";
import { registeredTrial } from "./fixing-layout";
import type {Directory} from "./mount-directory-data";
import { cabinetName, cabinetShortName, inZone, progress } from "./material-zone";
import { describeRule, modes, rulesIn } from "./standard-config";
import type { SortState } from "./arc/sortable-data-table/sortable-data-table";

export const categoryOf = (item:PriceRecord) => attachmentCategory(item);
export const firstCategoryOf = (item:PriceRecord) => item.firstCategory?.trim() || "待分类";
export const normalize = (s:string) => s.normalize("NFKC").toLowerCase().replace(/[×*]/g,"x").trim();
export const editable = (p:PriceRecord) => p.editable && !p.priceHidden && p.selectable !== false;
export const otherScopes:Record<string,string> = {
  "*":"通用", pending:"柜型待分类", single:"单一柜型", multiple:"多柜型", noPurpose:"用途未分类", readonly:"参考模型"
};
export function targetName(info:MaterialCatalog,code:string,full=false) {
  const entry=info.cabinetIndex[code];
  if (!entry) return otherScopes[code] || code || "全部柜型";
  return (full || !entry.parent ? cabinetName(entry) : cabinetShortName(entry))+(entry.active?"":"（停用）");
}

export type Query = {assembly?:string;hand?:string;automatic?:boolean;origin?:import("./material-hub-data").Source;
  affiliation?:string; eligibility?:string;text:string;category:string;firstCategory:string;config:string;rate:string;
  formula:string;face:string;mesh:string;progress:string[]};
export const emptyQuery:Query = {assembly:"",text:"",category:"",firstCategory:"",config:"",rate:"",formula:"",face:"",mesh:"",progress:[]};
export const costLabel=(_kind:string)=>"单价";
export const columnNames:Record<string,string> = {name:"名称 / 型号",spec:"规格 / 材质",unit:"单位",price:"单价（元）",face:"面价（元）",cabinet:"适用柜型",config:"配置属性",assembly:"装配状态"};
export const minimum:Record<string,number> = {name:172,spec:128,unit:56,price:116,face:116,cabinet:136,config:100,assembly:118};
export type Layout = {collapsed:boolean;hidden:string[];widths:Record<string,number>};
export const defaults:Layout={collapsed:false,hidden:[],widths:{}};
export type Resume = {query:Query;sort?:SortState;scope:string;top:number;last:string;byCode:boolean};

export function preferences(key:string,scope:string,privatePrices:boolean) {
  let layout=defaults;
  const resume:Resume={query:emptyQuery,scope,top:0,last:"",byCode:privatePrices};
  if (key) try {
    const saved=JSON.parse(localStorage.getItem(key)||"null");
    if (saved && Array.isArray(saved.hidden) && saved.widths) {
      const widths:Layout["widths"]={};
      for(const [id,n] of Object.entries(minimum)){
        const w=saved.widths[id];
        if(Number.isFinite(w)&&w>=n&&w<=520)widths[id]=w;
      }
      layout={collapsed:!!saved.collapsed,hidden:saved.hidden.filter((v:string)=>["code","spec","price","face","assembly"].includes(v)),widths};
    }
    const view=JSON.parse(sessionStorage.getItem(key)||"null");
    if (view?.scope===scope && Array.isArray(view.query?.progress) && typeof view.query.text==="string"){
      resume.query={...emptyQuery,...view.query};
      const q=resume.query;
      if(!["已有","未填"].includes(q.rate))q.rate="";
      if(!["已有","未填"].includes(q.face))q.face="";
      if(q.formula==="待匹配")q.formula="未匹配";
      if(!["已匹配","未匹配"].includes(q.formula))q.formula="";
      if(q.mesh==="待核")q.mesh="";
      q.progress=q.progress.filter(v=>v!=="待定价"&&v!=="待核对");
      if(resume.query.assembly==="未匹配")resume.query.assembly="待适配";
      if(scope!=="AE-101")resume.query.hand="";
      resume.top=Number(view.top)||0;
      resume.last=view.last;
      resume.byCode=privatePrices||!!view.byCode;
      if (view.sort?.key!=="unit" && !(scope&&view.sort?.key==="cabinet") && columnNames[view.sort?.key] && !layout.hidden.includes(view.sort.key)) resume.sort=view.sort;
      if (privatePrices) {
        resume.query.rate="";
        resume.query.face="";
        resume.query.formula="";
        resume.query.progress=resume.query.progress.filter(v=>v!=="已完成"&&v!=="待定价");
        if(resume.sort?.key==="price"||resume.sort?.key==="face")resume.sort=undefined;
      }
    }
  } catch { /* Storage is optional in private windows. */ }
  return {layout,resume};
}

// These scopes affect the engineering price view only. Never extend the product's targets.
export function extraTrialModels(p:PriceRecord,info:MaterialCatalog,d?:Directory){
  if(!d?.adaptations?.[p.id]?.admitted.length||!p.selectable||!p.meshUrl)return [];
  return ["AE-101","AE-202"].filter(model=>{
    if(!info.cabinetIndex[model]?.active||inZone(p,info,model))return false;
    const scopes=model==="AE-101"?["AE-101:left","AE-101:right"]:[model];
    return scopes.some(s=>(d.roofSample?.id===p.id&&d.roofSample.scopes.includes(s))||registeredTrial(p,s,d));
  });
}
export function coversTrial(models:string[],info:MaterialCatalog,scope:string){
  return !!info.cabinetIndex[scope]?.active&&models.some(m=>scope===m||info.cabinetIndex[m]?.parent===scope);
}
export function trialLabel(models:string[]){
  return models.length>1?"单开、双开仅试装":models[0]==="AE-202"?"双开仅试装":models[0]==="AE-101"?"单开仅试装":"";
}


// Display families only. Each selected variant keeps its own ID, unit, scope and formula.
function specificationName(p:PriceRecord){
  if(p.kind!=="accessory"||p.selectable===false||!p.name?.trim())return p.id;
  let name=normalize(p.name).replace(/\s+/g,"");
  if(p.code?.startsWith("FJ.AE.KZG."))name=name.replace(/^(ae箱深度扩展轨)\d+$/,"$1");
  if(p.code==="FJ.AE.HDXBGJ.40")name=name.replace(/40$/,"");
  if(p.code?.startsWith("FJ.AE.FJD1."))name=name.replace(/fjd1$/,"");
  if(p.code?.startsWith("JN-ATT-037-GD-")&&name==="福马轮")return "family:JN-ATT-037-GD";
  // Cabinet and enclosure accessories have separate size lists even for the same material.
  const category=categoryOf(p);
  if(category==="控制柜附件"||category==="控制箱附件")return "family:"+category+":"+name;
  return "family:"+name;
}

function materialKey(p:PriceRecord){
  const label=p.costRule?.material?.trim()||p.material?.trim()||
    p.specification?.split("·").map(s=>s.trim()).find(s=>/^(SECC|SUS\s*(?:304|316)L?|冷轧板|镀锌板|钢制|不锈钢|304\s*不锈钢|316\s*不锈钢)$/i.test(s));
  return normalize(label||"").replace(/\s+/g,"").replace(/^(304|316)不锈钢$/,"sus$1");
}

// JP side panels share a drawing across materials. The selected SKU still owns its prices.
const jpPanelDrawing="JN-ATT-001";
export const jpPanelFamily="family:"+jpPanelDrawing;

// Resolve once before filtering. An unmarked drawing can share a sole material,
// but a search must never assign it to one of several distinct materials.
const baseDrawing="FJ.AE.DZ.500.100.250";
const catalogueLinks=[
  {kind:"auxiliary",model:"JN-ATT-009-LIMIT",codes:/^JN-XL-13-078$/},
  {kind:"auxiliary",model:"JN-ATT-009-LIGHT",codes:/^JN-XL-(14-079|15-080|16-081|17-082)$/},
  {kind:"auxiliary",model:"JN-ATT-012",codes:/^JN-XL-(20-085|21-086|22-087|23-088|24-089|25-090|26-091|27-092|28-093|29-094|30-095)$/},
  {kind:"auxiliary",model:"JN-ATT-013",codes:/^JN-XL-(31-096|32-097|33-098|34-099|35-100|36-101|37-102|38-103)$/},
  {kind:"accessory",model:baseDrawing,codes:/^(JN-FIXED-BASE|JN-XL-11-0(4[2-9]|5[0-9]))$/},
];

// Only link known catalogue codes to a unique drawing in the same folder.
// Purchasing rates remain separate records with their original units and revision.
export function specificationParents(items:PriceRecord[]){
  const parents=new Map<string,PriceRecord>();
  for(const {kind,model,codes} of catalogueLinks){
    const eligible=items.filter(p=>p.kind===kind&&p.selectable!==false);
    const drawings=eligible.filter(p=>p.code===model);
    if(drawings.length!==1)continue;
    const head=drawings[0];
    for(const p of eligible){
      if(codes.test(p.code)&&categoryOf(p)===categoryOf(head)){
        parents.set(p.id,head);
        parents.set(head.id,head);
      }
    }
  }
  return parents;
}

export function specificationKeys(items:PriceRecord[],parents=specificationParents(items)){
  const drawing=items.find(p=>p.code===jpPanelDrawing&&p.kind==="accessory"&&p.selectable!==false);
  const panelName=drawing&&specificationName(drawing);
  const materials=new Map<string,Set<string>>();
  const records=items.map(p=>{
    const name=specificationName(p);
    const material=materialKey(p);
    if(!materials.has(name))materials.set(name,new Set());
    if(material)materials.get(name)!.add(material);
    return {id:p.id,name,material};
  });
  const keys=new Map(records.map(({id,name,material})=>
    [id,name===panelName?jpPanelFamily:materials.get(name)!.size>1?JSON.stringify([name,material]):name]));
  // Purchased variants have independent drawings, prices and assembly records.
  // Only collapse rows the specification picker can distinguish unambiguously.
  const purchases=new Map<string,PriceRecord[]>();
  for(const p of items){
    if(p.kind!=="auxiliary"||p.selectable===false||p.customModel||p.kitId||
       parents.has(p.id)||!p.name?.trim()||!p.specification?.trim())continue;
    const series=p.code?.match(/^JN-ATT-\d+(?:-GD)?(?=-|$)/)?.[0]??"";
    const key=JSON.stringify(["purchase",categoryOf(p),normalize(p.name),p.unit,p.measure,series]);
    const group=purchases.get(key);
    if(group)group.push(p);
    else purchases.set(key,[p]);
  }
  for(const [key,variants] of purchases){
    if(variants.length<2)continue;
    const labels=new Set(variants.map(p=>normalize(specificationLabel(p)||p.code)));
    if(labels.size===variants.length)for(const p of variants)keys.set(p.id,key);
  }
  for(const [id,head] of parents)keys.set(id,"family:"+head.code);
  return (p:PriceRecord)=>keys.get(p.id)??p.id;
}

const drawingCodes=new Set([jpPanelDrawing,...catalogueLinks.map(link=>link.model),"JN-ATT-023","JN-ATT-029","JN-ATT-030","JN-ATT-047"]);
export const parentDrawing=(p:PriceRecord)=>drawingCodes.has(p.code);

const specOrder=new Intl.Collator("zh-CN",{numeric:true});
export function orderedSpecifications(items:PriceRecord[],key:string){
  return [...items].sort((a,b)=>
    (key===jpPanelFamily?specOrder.compare(materialKey(a),materialKey(b)):0)||
    specOrder.compare(a.code||"",b.code||""));
}

export function specificationPrices(items:PriceRecord[],keyOf=specificationKeys(items)){
  const families=specificationGroups(items,keyOf);
  for(const [key,members] of families){
    // A parent drawing with no independent sale is a selector entry only.
    const prices=members.filter(p=>!p.priceHidden&&(!parentDrawing(p)||validSale(p.salesPrice)||p.facePrices?.length));
    if(members.length<2||!prices.length)families.delete(key);
    else families.set(key,orderedSpecifications(prices,key));
  }
  return families;
}

export function specificationGroups(items:PriceRecord[],keyOf=specificationKeys(items)) {
  const groups=new Map<string,PriceRecord[]>();
  for(const p of items){
    const key=keyOf(p);
    const members=groups.get(key);
    if(members)members.push(p);
    else groups.set(key,[p]);
  }
  return groups;
}

// Each grounding wire has a distinct drawing and a separate purchase archive.
// Resolve before filtering so either code finds the same model and its own rate.
const earthWires=[
  ["JN-ATT-036-GREEN-YELLOW","JN-XL-62-223"],
  ["JN-ATT-036-SILVER","JN-XL-63-224"],
] as const;
export function catalogSources(items:PriceRecord[]) {
  const groups=priceGroups(items);
  const rates=new Map<string,PriceRecord>();
  const linked=new Set<string>();
  for(const [modelCode,rateCode] of earthWires){
    const models=items.filter(p=>p.code===modelCode&&p.kind==="auxiliary");
    const prices=items.filter(p=>p.code===rateCode&&p.kind==="auxiliary");
    if(models.length!==1||prices.length!==1)continue;
    const [model]=models,[rate]=prices;
    if([model,rate].some(p=>p.customModel||p.selectable===false||p.kitId)||
       model.unit!==rate.unit||model.measure!==rate.measure||!!model.priceHidden!==!!rate.priceHidden||
       model.price!=null||model.salesPrice!=null||model.facePrices?.length)continue;
    rates.set(model.id,rate);
    linked.add(rate.id);
  }
  const models=items.filter(p=>!linked.has(p.id)&&(groups.get(p.id)?.head.id??p.id)===p.id);
  return {models,rates,groups};
}

export function catalogEntries(items:PriceRecord[],info:MaterialCatalog,scope:string,library?:CostLibrary,
  single?:WeakMap<PriceRecord,Entry>):Entry[] {
  const {models,rates,groups}=catalogSources(items);
  // Recompute membership every time. Only a standalone archive can reuse
  // its description without consulting other members or the linked rate.
  const standalone=(row:PriceRecord)=>{
    const cached=single?.get(row);
    if(cached)return cached;
    const value=describe(row,info,scope,library);
    single?.set(row,value);
    return value;
  };
  return models.map(p=>{
      const group=groups.get(p.id);
      if(group?.paired)return kitEntry(group,info,scope,library);
      const model=group?describe(p,info,scope,library,group):standalone(p);
      const rate=rates.get(p.id);
      if(!rate)return model;
      const linkedRate=standalone(rate);
      return {...model,linkedRate,price:linkedRate.price,face:linkedRate.face,
        faceIssue:linkedRate.faceIssue,text:model.text+" "+normalize([rate.code,rate.name,rate.specification].join(" "))};
    });
}

// Keep kit quantities out of specifications. Never promote a single part's
// dimensions or material to a property of the whole pair.
export function partFacts(part:PriceRecord){
  const raw=specificationLabel(part).trim();
  const neutral=/^(通用|标准规格|未注明|图纸未注明|—|上锁杆|下锁杆|铰链侧立柱|锁侧立柱)$/;
  const clean=(v:string)=>neutral.test(v)?"":v.replace(/(钢)配置$/,"$1");
  const spec=raw===part.name||raw===part.kitPartName||raw===part.code?"":clean(raw);
  const steel=/^(不锈钢|普钢|碳钢)配置$/.exec(raw)?.[1];
  const metal=clean(steel||part.costRule?.material||part.material?.trim()||"");
  return [spec,metal].filter((v,i)=>v&&(i===0||!spec.split(" · ").includes(v))).join(" · ")||"—";
}
function kitSpecification(parts:PriceRecord[]){
  const labels=parts.map(partFacts);
  return labels.every(v=>v===labels[0])?labels[0]:labels.join(" / ");
}

export function kitEntry(group:PriceGroup&{paired:true},info:MaterialCatalog,scope:string,library?:CostLibrary){
  const row=describe(group.head,info,scope,library,group);
  const partFilters=group.parts.map((part,index)=>{
    const entry=describe(part,info,scope,library);
    return {...entry,text:[entry.text,group.labels[index],row.name,normalize(part.name.replace(/\s/g,"")),row.review.split(" · ")[0]].join(" ")};
  });
  // Both sides must be priced independently. Never write this display total to the head article.
  function sum(field:"price"|"face"){
    let total=0;
    for(const entry of partFilters){
      const value=entry[field];
      if(entry.p.priceHidden||value===null||!Number.isFinite(value)||value<=0)return null;
      total+=Math.round(value*10000);
    }
    return total/10000;
  }
  const price=sum("price"),face=sum("face");
  return {...row,partFilters,price,face,
    warnings:[...new Set(partFilters.flatMap(part=>part.warnings))]};
}

export function describe(p:PriceRecord,info:MaterialCatalog,scope:string,library?:CostLibrary,group?:PriceGroup) {
  const targets=p.targets??[];
  const rules=rulesIn(p,info,scope);
  const names=targets.map(k=>targetName(info,k,true));
  const configs=p.selectable===false?["仅参考"]:!rules.length?["待设置"]:[...new Set(rules.map(r=>modes[r.mode]))];
  const peers=Object.entries(info.relations?.[p.id]??{}).map(([id,item])=>({id,...item}));
  const details=rules.map(rule=>[targetName(info,rule.target),modes[rule.mode],describeRule(rule,peers)].join(" · "));
  const related=peers.filter(peer=>!info.cabinetIndex[scope]||peer.models.some(k=>k===scope||info.cabinetIndex[k]?.parent===scope));
  for(const type of ["child","parent"]){
    const names=related.filter(peer=>peer.direction===type).map(peer=>peer.name);
    if(names.length)details.push((type==="child"?"配套件":"关联物料")+" · "+[...new Set(names)].join("、"));
  }
  const review=drawingReview(p);
  const warnings:string[]=review?[review]:[];
  if(targets.some(k=>k!=="*"&&!info.cabinetIndex[k]?.active))warnings.push("有关联柜型已停用，请核对适用范围");
  if(p.modelStatus==="unmatched")warnings.push("未匹配到对应三维模型");
  if(p.modelStatus==="retired")warnings.push("原模型已停用");
  // "pending" is also used for the original linked stock. Keep it in the progress
  // filter and the detail menu, and reserve the row warning for actionable exceptions.
  if(!review&&!p.meshUrl&&p.modelStatus==="no_mesh")warnings.push("暂无三维，请核对模型资料");
  const name=groupName(p,group);
  const paired=!!group?.paired;
  const spec=paired?kitSpecification(group.parts):specificationLabel(p).replace(/(钢)配置$/,"$1");
  const cabinet=names.join("、")||"未关联";
  const firstCategory=firstCategoryOf(p);
  const formula=!paired&&!p.priceHidden&&p.kind==="accessory"&&!!p.costRule;
  const trial=formula?boundCost(p,library):undefined;
  const rateIssue=formula&&p.costRule?.material?library?.materials.find(m=>m.code===p.costRule?.material)?.rateIssue:undefined;
  const reason=p.priceHidden||paired?"":rateIssue||p.facePriceIssue||trial?.reason||"";
  const faceIssue=reason||trial?.faceIssue||"";
  if(faceIssue)warnings.push("价格待核 · "+faceIssue);
  const price=p.priceHidden||paired||reason?null:formula?trial?.total??null:p.price===null?null:Number(p.price);
  // A reference from the formula workbook must never become a maintained face price.
  const sale=p.priceHidden||paired||faceIssue?null:formula?trial?.sale:p.salesPrice;
  const face=validSale(sale)?Number(sale):null;
  const aliases=group?.parts.flatMap(part=>[part.name,part.name.replace(/\s/g,""),part.code,part.specification,kitWords(part.code)])??[];
  return {p,id:p.id,name,spec,group,review,price,face,formula,reason,rateIssue,faceIssue,firstCategory,
    cabinet,config:configs.join("、"),configs,details,warnings,
    text:normalize([name,p.name,p.section,p.sectionGroup,p.code,p.modelCode,p.specification,p.modelNote?.match(/M\d+(?:[×x]\d+)?\s*吊环/)?.[0],p.material,firstCategory,categoryOf(p),cabinet,...targets,...configs,
      ...aliases,paired?spec:"",review?"模型待核":"",review.split(" · ")[0],p.previewKind==="plate"?"AE03":""].join(" "))};
}
type PartEntry=ReturnType<typeof describe>;
export type Entry=PartEntry&{partFilters?:PartEntry[];linkedRate?:PartEntry};
// Only this directory uses the live formula result for completion. A quotation
// picker and all price writes still receive the original catalogue record.
export function listProgress(row:Entry,info:MaterialCatalog,scope:string):ReturnType<typeof progress> {
  if(row.partFilters){
    const states=new Set(row.partFilters.flatMap(part=>listProgress(part,info,scope)));
    if(states.size>1)states.delete("已完成");
    return [...states];
  }
  const p=row.p;
  const states=progress((row.formula||row.linkedRate)&&!p.priceHidden ? {...p,price:row.price===null?null:String(row.price)} : p,info,scope);
  if(!row.review&&(!row.faceIssue||p.priceHidden))return states;
  if(!states.includes("待核对"))states.push("待核对");
  return states.filter(s=>s!=="已完成");
}
function matchesPart(row:Entry,q:Query) {
  const p=row.linkedRate?.p??row.p;
  const match=(filter:string,value:number|null)=>!filter||(!p.priceHidden&&p.selectable!==false&&
    (filter==="已有"?value!==null:value===null));
  return match(q.rate,row.price)&&match(q.face,row.face)
    && (!q.formula||(!p.priceHidden&&p.kind==="accessory"&&(row.formula?"已匹配":"未匹配")===q.formula))
    && (!q.config||row.configs.includes(q.config));
}
export function matchingPart(row:Entry,q:Query,words:string[],trial="") {
  // Match an exact code before its prefix (03 and 03.01) and keep filters on one real part.
  // A kit qualifies only when every charged part has the requested price.
  if(row.partFilters&&(q.rate||q.face)){
    if(!matchesPart(row,{...q,formula:"",config:""}))return;
    q={...q,rate:"",face:""};
  }
  const parts=row.partFilters??[row];
  const exact=parts.find(part=>words.includes(normalize(part.p.code)));
  return (exact?[exact]:parts).find(part=>
    words.every(w=>part.text.includes(w)||trial.includes(w))
    && (!q.firstCategory||q.firstCategory===part.firstCategory)
    && (!q.mesh || (q.mesh==="待核" ? !!row.review : q.mesh==="有三维" ? !!part.p.meshUrl : !part.p.meshUrl))
    && matchesPart(part,q));
}
export const matches=(row:Entry,q:Query,words:string[],trial="")=>!!matchingPart(row,q,words,trial);
export const inGroup=(p:PriceRecord,key:string)=>!key || (key===":reference"?p.selectable===false:
  key===":pending"?!categoryOf(p):categoryOf(p)===key);

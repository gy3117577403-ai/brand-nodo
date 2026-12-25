import type { MaterialCatalog, PriceRecord } from "./price-library-api";
import { registeredTrial } from "./fixing-layout";
import type {Directory} from "./mount-directory-data";
import { cabinetName, cabinetShortName, inZone } from "./material-zone";
import { describeRule, modes, rulesIn } from "./standard-config";
import type { SortState } from "./arc/sortable-data-table/sortable-data-table";

export const categoryOf = (item:PriceRecord) => item.purpose ?? item.category;
export const normalize = (s:string) => s.normalize("NFKC").toLowerCase().replace(/[×*]/g,"x").trim();
export const editable = (p:PriceRecord) => p.editable && !p.priceHidden && p.selectable !== false;
export const rateOf = (p:PriceRecord) => p.priceHidden ? "" : p.selectable === false ? "仅参考" :
  p.price === null ? "待定价" : p.basis === "业务价" ? "业务价" : "参考价";
export const otherScopes:Record<string,string> = {
  "*":"通用", pending:"柜型待分类", single:"单一柜型", multiple:"多柜型", noPurpose:"用途未分类", readonly:"参考模型"
};
export function targetName(info:MaterialCatalog,code:string,full=false) {
  const entry=info.cabinetIndex[code];
  if (!entry) return otherScopes[code] || code || "全部柜型";
  return (full || !entry.parent ? cabinetName(entry) : cabinetShortName(entry))+(entry.active?"":"（停用）");
}

export type Query = {assembly?:string;text:string;category:string;config:string;rate:string;mesh:string;progress:string[]};
export const emptyQuery:Query = {assembly:"",text:"",category:"",config:"",rate:"",mesh:"",progress:[]};
export const columnNames:Record<string,string> = {name:"名称 / 型号",spec:"规格 / 材质",price:"单价",cabinet:"适用柜型",config:"配置属性",assembly:"装配状态"};
export const minimum:Record<string,number> = {name:178,spec:112,price:105,cabinet:128,config:105,assembly:140};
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
      layout={collapsed:!!saved.collapsed,hidden:saved.hidden.filter((v:string)=>["code","spec","price","assembly"].includes(v)),widths};
    }
    const view=JSON.parse(sessionStorage.getItem(key)||"null");
    if (view?.scope===scope && Array.isArray(view.query?.progress) && typeof view.query.text==="string"){
      resume.query={...emptyQuery,...view.query};
      if(!["已匹配","未匹配"].includes(resume.query.assembly??""))resume.query.assembly="";
      resume.top=Number(view.top)||0;
      resume.last=view.last;
      resume.byCode=privatePrices||!!view.byCode;
      if (columnNames[view.sort?.key] && !layout.hidden.includes(view.sort.key)) resume.sort=view.sort;
      if (privatePrices) {
        resume.query.rate="";
        resume.query.progress=resume.query.progress.filter(v=>v!=="已完成"&&v!=="待定价");
        if(resume.sort?.key==="price")resume.sort=undefined;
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

export function describe(p:PriceRecord,info:MaterialCatalog,scope:string) {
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
  const warnings:string[]=[];
  if(targets.some(k=>k!=="*"&&!info.cabinetIndex[k]?.active))warnings.push("有关联柜型已停用，请核对适用范围");
  if(p.modelStatus==="unmatched")warnings.push("未匹配到对应三维模型");
  if(p.modelStatus==="retired")warnings.push("原模型已停用");
  // "pending" is also used for the original linked stock. Keep it in the progress
  // filter and the detail menu, and reserve the row warning for actionable exceptions.
  if(!p.meshUrl&&p.modelStatus==="no_mesh")warnings.push("暂无三维，请核对模型资料");
  const spec=p.specification.replace(/(钢)配置$/,"$1");
  const cabinet=names.join("、")||"待分类";
  return {p,id:p.id,name:p.name,spec,price:p.priceHidden||p.price===null?null:Number(p.price),
    cabinet,config:configs.join("、"),configs,details,warnings,
    text:normalize([p.name,p.code,p.modelCode,p.specification,categoryOf(p),cabinet,...targets,...configs].join(" "))};
}
export type Entry=ReturnType<typeof describe>;
export function matches(row:Entry,q:Query,words:string[]) {
  const {p}=row;
  return words.every(w=>row.text.includes(w))
    && (!q.rate||(!p.priceHidden&&(q.rate==="已定价"?p.price!==null:rateOf(p)===q.rate)))
    && (!q.config||row.configs.includes(q.config)||(q.config==="选配"&&row.config==="待设置"))
    && (!q.mesh || (q.mesh==="有三维" ? !!p.meshUrl : !p.meshUrl));
}
export const inGroup=(p:PriceRecord,key:string)=>!key || (key===":reference"?p.selectable===false:
  key===":pending"?!categoryOf(p):categoryOf(p)===key);

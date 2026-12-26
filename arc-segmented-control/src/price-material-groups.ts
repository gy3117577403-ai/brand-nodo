import profile from "./ae-linkage.json" with {type:"json"};
import type {PriceRecord} from "./price-library-api";

const {post03,post0301}=profile.innerDoor.codes;
const {base,weld}=profile.outfitCodes;
export type PriceGroup={
  name:string;
  head:PriceRecord;
  parts:PriceRecord[];
  paired:boolean;
};

// Only the price browser groups these drawings. Do not synthesize a price ID or
// replace any record passed to the editor, assembly rules, quote picker or BOM.
export function priceGroups(items:readonly PriceRecord[]){
  const groups=new Map<string,PriceGroup>();
  const byCode=new Map<string,PriceRecord|null>();
  for(const p of items){
    if(p.kind!=="accessory"||p.supplySource)continue;
    byCode.set(p.code,byCode.has(p.code)?null:p);
  }
  function drawing(code:string){
    const p=byCode.get(code);
    return p?.version===1&&p.modelCode===code?p:undefined;
  }
  function register(group:PriceGroup){
    groups.set(group.head.id,group);
    for(const p of group.parts)groups.set(p.id,group);
  }
  const hinge=drawing(post03),lock=drawing(post0301);
  const scopes=(p:PriceRecord)=>JSON.stringify([...(p.targets??[])].sort());
  if(hinge&&lock&&hinge.selectable!==false&&lock.selectable!==false&&scopes(hinge)===scopes(lock)){
    register({name:"内门立柱",head:hinge,parts:[hinge,lock],paired:true});
  }
  for(const [code,name] of [[base,"底座"],[weld,"防雨顶（焊接款）"]]){
    const head=drawing(code);
    if(!head||head.selectable===false)continue;
    const parts=[".01",".02"].map(suffix=>drawing(code+suffix)).filter((p):p is PriceRecord=>
      p?.selectable===false&&scopes(p)===scopes(head));
    register({name,head,parts,paired:false});
  }
  return groups;
}

export function groupName(p:PriceRecord,group?:PriceGroup){
  return group&&(group.paired||group.head.id===p.id)?group.name:p.name;
}

// Drawing reviews are visible to both roles and never change pricing eligibility.
export function drawingReview(p:PriceRecord){
  if(p.version!==1||p.code!==p.modelCode||p.kind!=="accessory"||p.supplySource)return "";
  switch(p.code){
    case post03:return "尺寸待核 · 铰链侧图纸宽 45 mm，当前按 50 mm 试装。";
    case "JN-ATT-002":
    case "JN-ATT-024":return "模型待核 · 安装板与 JK 安装板的预览几何相同，请核对原图。";
    case "JN-ATT-037-GD-60-F-PUS":
    case "JN-ATT-037-GD-100-F-PUS":return "模型待核 · GD-60-F-PUS 与 GD-100-F-PUS 共用相同模型，请核对型号。";
    default:return "";
  }
}

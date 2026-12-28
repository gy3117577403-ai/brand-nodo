import profile from "./ae-linkage.json" with {type:"json"};
import type {PriceRecord} from "./price-library-api";
import { aeKits, aeKitPartName } from "./ae-kits";

const {post03}=profile.innerDoor.codes;
const rodSlots=profile.followerFamilies.find(f=>f.key==="MS821")!.slots;
const {base,weld}=profile.outfitCodes;
export type PriceGroup=({paired:true;kitId:string;labels:readonly string[]}|{paired:false})&{
  head:PriceRecord;
  name:string;
  parts:PriceRecord[];
};

const scopes=(p:PriceRecord)=>JSON.stringify([...(p.targets??[])].sort());
function branches(p:PriceRecord){
  const rules=(p.standard?.rules??[]).map(r=>JSON.stringify(
    "kitBranch" in r&&r.kitBranch?[r.target,r.kitBranch]:
      [r.target,r.mode,r.tree,r.variant,r.qty,r.groups],
  )).sort();
  return JSON.stringify([scopes(p),Object.entries(p.standard?.trees??{}).sort(),rules]);
}

// The kit identifies one catalogue entry. Prices and models still belong to its members.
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
  for(const kit of aeKits){
    const kitId="kit:ae:"+kit.id;
    const members=items.filter(p=>p.kitId===kitId);
    if(members.length){
      const roles=kit.id==="posts"?["hinge","lock"]:["top","bottom"];
      const [head,other]=roles.map(role=>members.find(p=>p.kitRole===role));
      if(members.length===2&&head&&other&&head.id!==other.id&&head.unit===other.unit){
        register({kitId,head,parts:[head,other],paired:true,name:head.kitName||kit.name,
          labels:[head.kitPartName||kit.labels[0],other.kitPartName||kit.labels[1]]});
      }
      continue;
    }
    // Historical snapshots predate kit IDs. Require an unambiguous drawing match.
    const parts=kit.codes.map(code=>{
      if(kit.id==="posts")return drawing(code);
      const slot=rodSlots.find(s=>s.code===code);
      const rows=items.filter(p=>p.kind==="auxiliary"&&p.supplySource&&p.code===code);
      const p=rows[0];
      return rows.length===1&&slot&&p.version===slot.version&&p.modelCode===slot.model?p:undefined;
    });
    const [head,other]=parts;
    if(!head||!other||head.kitId||other.kitId||head.id===other.id||!head.targets?.length||head.unit!==other.unit||
       parts.some(p=>p?.selectable===false||p?.customModel||p?.measure==="metre"||p?.modelStatus==="retired")||
       branches(head)!==branches(other))continue;
    register({kitId,name:kit.name,head,parts:[head,other],paired:true,labels:kit.labels});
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
  return group&&(group.paired||group.head.id===p.id)?group.name:p.kitPartName||aeKitPartName(p.code,p.name);
}

// Drawing reviews are visible to both roles and never change pricing eligibility.
export function drawingReview(p:PriceRecord){
  if(p.version!==1||p.code!==p.modelCode||p.kind!=="accessory"||p.supplySource||p.customModel)return "";
  switch(p.code){
    case post03:return "加工待核 · 铰链侧按 50 mm 试装，原图标注 45 mm。锁侧按 45 mm 试装。";
    case "JN-ATT-024":return "图纸待核 · JK 安装板缺少专用图纸，已撤下误用的预览。";
    case "JN-ATT-037-GD-60-F-PUS":
      return p.previewKind==="gd60"&&!p.imageUrl&&!p.meshUrl?"模型待核 · GD-60 重建文件暂不可用。":"";
    case "JN-ATT-037-GD-100-F-PUS":return "轮径待核 · 原厂模型实测约 73 mm，厂家二维图标注 75 mm。";
    default:return "";
  }
}

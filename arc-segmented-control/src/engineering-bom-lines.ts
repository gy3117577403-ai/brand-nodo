import {rodNote} from "./ae-linkage";
import {hardwareRule,usesBrace,usesFoam,usesHingeJoint} from "./ae-assembly-policy";
import {parameter,stockName} from "./assembly-mass";
import {braceId,pinId,stripId,tubeId} from "./assembly-structure";
import type {BomRow,Sheet} from "./bom-data";
import {braceVariant} from "./door-brace";
import {controlKitListed,kitBasis,type EngineeringKit} from "./engineering-kit-basis";
import {innerKitId} from "./inner-door-layout";
import {describeRule} from "./standard-config";

export type EngineeringBomLine={
  id:string;name:string;code:string;spec:string;category:"自制件"|"采购件"|"配套件"|"工艺"|"其他";
  delivery?:import("./engineering-delivery").DeliveryRow;
  perUnit:number;quantity:number;unit:string;source:string;
  issues:string[];notes:string[];fields:[string,string][];
  target?:string;row?:BomRow;depth:number;parent?:string;
};

const mm=(...values:number[])=>values.join(" × ")+" mm";
const modelIssues:Record<string,string>={
  pending:"模型待核",unlinked:"模型待核 · 尚未关联",unmatched:"模型待核 · 尚未匹配",
  retired:"模型待核 · 已停用",no_mesh:"模型待核 · 暂无三维",
};

function materialLine(sheet:Sheet,row:BomRow,parent?:string):EngineeringBomLine{
  const {name,id,code,drawing,modelCode,modelVersion,perUnit,quantity,unit,source,depth}=row;
  const fields:[string,string][]=[],issues:string[]=[],notes:string[]=[];
  const material=stockName(code,modelVersion,row.material);
  if(drawing&&code&&drawing!==code)fields.push(["图号",drawing]);
  if(material)fields.push(["材质",material]);
  if(modelCode)fields.push(["模型",modelCode+(modelVersion?" · V"+modelVersion:"")]);
  if(row.mountEdition)fields.push(["装配规则","V"+row.mountEdition.number]);
  if(row.ruleVersion)fields.push(["配置版本","V"+row.ruleVersion]);
  const reason=row.innerFollower?"随内门板带入":row.lockFollower?"随 MS821 大锁带入":
    row.rule?describeRule(row.rule,row.dependencies??sheet.rows):"";
  if(reason)fields.push(["带入依据",reason]);
  if(depth&&row.factor!=null)fields.push(["每套用量",row.factor+" "+unit]);
  if(row.companions?.length)fields.push(["配套来源",row.companions.map(v=>
    (sheet.rows.find(r=>!r.depth&&r.id===v.id)?.name??v.id)+" × "+v.count).join("、")]);
  if(row.rod?.length!=null)fields.push(["装配长度",mm(row.rod.length)]);
  if(row.seal&&!row.seal.issue)fields.push(["密封垫示意",mm(...row.seal.size)]);
  const applied=hardwareRule(sheet,row);
  if(applied&&!row.mountEdition)fields.push(["装配规则",applied]);
  if(!applied&&modelIssues[row.modelStatus])issues.push(modelIssues[row.modelStatus]);
  if(row.fitting?.placeholder)issues.push("模型待核 · 简化占位，禁止作为加工依据");
  const fixing=sheet.fixingPlan;
  const outfit=!depth&&fixing?.outfit?.parts?.filter(p=>p.item===id&&(!row.coverFaces||p.side&&row.coverFaces.includes(p.side)));
  const inner=!depth&&fixing?.innerDoor?.parts?.find(p=>p.item===id);
  const problems=[row.mountLink?.issue,rodNote(row.rod),row.seal?.issue];
  if(outfit&&outfit.length){
    const part=outfit[0];
    if(part.kind==="base"&&!part.invalid){
      fields.push(["总成内含","底座焊件 1、2 各 1 件"],["宽 × 高 × 深",mm(part.width,part.height,part.depth)],
        ["前后孔距",mm(part.pitchY)],["前沿缩进",mm(part.front)]);
    }
    if(part.kind==="weld")fields.push(["总成内含","防雨顶板 1 件、左右固定板各 1 件"]);
    problems.push(...outfit.map(p=>p.issue));
  }
  if(inner){
    fields.push(["装配尺寸",mm(...inner.size)]);
    problems.push(inner.issue);
  }
  for(const message of new Set(problems))if(message)issues.push("装配待核 · "+message);
  if(row.charged===false)notes.push("总成明细，未另计价");
  // Omitted prices can be permission-filtered. A missing price only belongs
  // in business notes when the bill explicitly reports it on a charged leaf.
  else if(row.charged && row.mode!=="children" && row.price===null)notes.push("待核价");
  return {id:"row/"+row.path,row,name,code:code||drawing||"",spec:parameter(row.specification),
    category:row.kind==="accessory"?"自制件":"采购件",perUnit,quantity,unit,source,depth,parent,fields,issues,notes};
}

type Part=Pick<EngineeringBomLine,"id"|"name"|"perUnit"|"unit"|"source">&Partial<EngineeringBomLine>;

// Display only. The snapshot owns the item counts, even while meshes load.
// Derived rows never become priced BOM rows or inputs to assembly selection.
export function engineeringBomLines(sheet:Sheet):EngineeringBomLine[]{
  const lines:EngineeringBomLine[]=[],p=sheet.structurePlan,f=sheet.fixingPlan;
  const panel=p?.panels,strip=panel?.strips,rule=p?.doorStripRule;
  function add(part:Part){
    lines.push({code:"",spec:"",category:"配套件",depth:0,fields:[],issues:[],notes:[],
      quantity:part.perUnit*sheet.units,...part});
  }
  if(p){
    const mount=p.mountPlateRule;
    const fields:[string,string][]=[["形式",p.folded?"双侧折边 "+p.config.lip+" mm":"平板"]];
    if(mount?.material)fields.push(["规则材质",mount.material]);
    add({id:"mount",target:"structure/mount",name:mount?.name??"安装板",code:mount?.code??"",
      category:"自制件",source:p.config.mounting?.edition?"自选":"标配",spec:mm(p.width,p.height,p.gauge.mount),
      perUnit:1,unit:"块",fields,issues:p.folded&&mount?.lipPending?["加工待核 · 折边尺寸待核"]:[]});
  }
  if(panel?.brace&&!panel.config.braceDisabled){
    const b=panel.brace,base=p?.doorBraceRule,variant=braceVariant(panel.config.braceVariant);
    const code=panel.config.braceVariant||(base?.code??"FJ.WJJ")+"."+b.length;
    const fields:[string,string][]=[["安装位置","外门板内侧"],["端孔","Ø"+b.endBore+" mm"]];
    const profile=variant??base;
    if(profile)fields.push(["排孔",b.count+" × Ø"+profile.bore+" mm"],["孔距",mm(profile.pitch)]);
    if(variant){
      fields.push(["材质",variant.material],["板厚",mm(variant.thickness)]);
      if(variant.unitKg!=null)fields.push(["单重",variant.unitKg+" kg"]);
    }
    const applied=usesBrace(sheet.spec,base,b,panel.config.braceVariant);
    if(applied)fields.push(["装配规则","门板弯角件 V1"]);
    const issues=panel.config.braceVariant?["加工待核 · 弯角件试装，孔位与装配待核"]:
      !applied&&(b.endPending??base?.pending)?["试装待核 · 端孔 Ø"+b.endBore+" mm"]:[];
    add({id:"brace",target:braceId,category:"自制件",name:base?.name??"弯角件",code,
      spec:(variant?variant.profile+" 型 · ":"")+mm(b.length),source:panel.config.braceVariant?"手选":"随门板",
      perUnit:b.perUnit??(sheet.spec.model==="AE-202"?4:2),unit:"根",issues,fields});
  }
  if(strip&&rule&&!sheet.rows.some(r=>!r.depth&&r.assemblyRole==="strip")){
    add({id:"strip",target:stripId,category:"自制件",source:"自选",name:rule.name,code:rule.code,
      spec:mm(strip.length,rule.width,rule.depth),perUnit:strip.perUnit,unit:"根",
      fields:[["材质",rule.material],["板厚",mm(rule.thickness)]]});
  }

  // Keep the archive's parent/child order. A cover with several sizes has
  // a single catalogue row but one engineering line per distinct size.
  const parents:string[]=[];
  for(const row of sheet.rows){
    parents.length=row.depth;
    const parent=parents.at(-1);
    parents.push(row.name);
    if(row.coverSizes?.length){
      for(const v of row.coverSizes)lines.push(materialLine(sheet,{...row,...v,
        coverFaces:v.sides,path:row.path+"/"+v.sides[0]},parent));
    }else lines.push(materialLine(sheet,row,parent));
  }

  function kits(group:string,source:string,items?:EngineeringKit[]){
    items?.forEach((kit,i)=>{
      if(group==="control"&&controlKitListed(sheet.rows,kit))return;
      const {perUnit,code,unit}=kit;
      const issues:string[]=[];
      if(kit.pending)issues.push("装配待核 · 长度及锁紧方式");
      if(kit.latchPending)issues.push("装配待核 · 实际锁紧方式");
      if(kit.name.endsWith("（试装待核）"))issues.push("试装待核");
      let name=kit.name.replace(/（试装待核）$/,"");
      let spec=kit.specification??(kit.length==null?"":mm(kit.length));
      let target=group==="inner"&&kit.kind?innerKitId(kit.kind):undefined;
      if(group==="structure"){
        const stud=p?.studRule,earth=p?.earthRule;
        if(name===(stud?stud.name+" "+stud.code:"安装板种焊螺柱 M8×32"))target="structure/stud";
        if(name===(earth?earth.name+" "+earth.code:"接地种焊螺柱 M6×14"))target="structure/earth";
        if(target){
          const split=name.lastIndexOf(" ");
          spec=name.slice(split+1);name=name.slice(0,split);
        }
      }
      add({id:"kit/"+group+"/"+i,target,name,code:code??"",spec,perUnit,unit:unit??"套",source,issues,
        fields:[["核算方式",kitBasis(kit,group==="inner")]]});
    });
  }
  kits("fastening","紧固件",p?.fastening?.kits);
  kits("entry","进线板",p?.entry?.kits);
  kits("control","门控配套",p?.controls?.kits);
  kits("panel","板件配套",panel?.kits);
  kits("structure","柜体配套",p?.kits);
  kits("crossbar","横装配套",f?.crossbars?.kits);
  kits("inner","随内门",f?.innerDoor?.kits);
  kits("outfit","总成配套",f?.outfit?.kits);
  const hinge=sheet.hingePlan;
  if(hinge?.joint){
    const {rule,length,manual,endGap}=hinge.joint;
    const applied=usesHingeJoint(sheet.spec,hinge);
    const fields:[string,string][]=applied?[["装配规则","动静铰链 V2"]]:[];
    add({id:"tube",target:tubeId,name:"动铰链管",code:rule.tubeCode,spec:mm(length),
      perUnit:hinge.count,unit:"根",source:manual?"手选":"随铰链",fields:[...fields,["上下端间隙","各 "+mm(endGap)]],
      issues:applied?[]:["试装待核 · 凸焊贴合"],notes:["未另计价"]});
    add({id:"pin",target:pinId,name:"铰链插销",spec:"Ø"+mm(rule.pinDiameter,rule.pinLength),
      perUnit:hinge.count,unit:"根",source:"随铰链",fields,issues:applied?[]:["试装待核 · 插销供货"],notes:["未另计价"]});
  }
  if(sheet.linkage?.foam){
    const {settings,foam}=sheet.linkage,seal=settings.foamRule;
    const fields:[string,string][]=[],issues:string[]=[];
    if(foam.strip!=null){
      if(foam.left!=null)fields.push([foam.openRuns===2?"左门三边":"左门整圈",mm(foam.left)]);
      if(foam.right!=null)fields.push([foam.openRuns?"右门三边":"右门整圈",mm(foam.right)]);
      fields.push(["左搭边纵条",mm(foam.strip)]);
    }else if(foam.perDoor!=null)fields.push(["每扇用量",mm(foam.perDoor)]);
    if(foam.issue)issues.push("用量待核 · "+foam.issue);
    else if(foam.perUnit==null||foam.totalLength==null)issues.push("用量待核 · 缺少长度");
    if(usesFoam(sheet.spec,seal)&&settings.radius===seal?.radius)fields.push(["装配规则","门板发泡 V1"]);
    else if(seal?.pending)issues.push("试装待核 · 外角轨迹与合门压缩量");
    add({id:"foam",target:"foam",name:seal?.name??"发泡条",spec:"R"+settings.radius,
      perUnit:foam.perUnit??NaN,quantity:foam.totalLength??NaN,unit:"mm",source:foam.manual?"自选":"随门",
      fields,issues,notes:seal?[]:["仅计长度"]});
  }
  return lines;
}

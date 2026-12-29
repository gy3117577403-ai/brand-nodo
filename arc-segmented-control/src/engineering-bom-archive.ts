import { aeKitPartName, aeKits, aeMountedPartName } from "./ae-kits";
import { cadTarget } from "./assembly-structure";
import { rememberKit } from "./assembly-kits";
import type { Sheet } from "./bom-data";
import type { Delivery, DeliveryRow } from "./engineering-delivery";
import type { EngineeringBomLine as Line } from "./engineering-bom-lines";
import { groupedBom } from "./engineering-bom-filter";

function category(kind:string):Line["category"] {
  switch(kind) {
    case "自制": case "自制件": return "自制件";
    case "采购": case "采购件": return "采购件";
    case "配套": case "配套件": case "紧固件": return "配套件";
    case "工艺": return "工艺";
    default: return "其他";
  }
}

export function costBasis(row:DeliveryRow) {
  if(row.charge===false)return "不重复计价";
  if(row.item)return "核对原单业务价";
  const kind=category(row.kind);
  return kind==="采购件" || kind==="配套件" ? "仅列用量" : "按工艺核对";
}

// Earlier archives printed a blanket price warning on derived studs. Retain
// actual process notes, including mixed technical and business comments.
export function engineeringNote(row:DeliveryRow) {
  if(!row.item && /^(配套待核价|待核价，未计入金额)$/.test(row.note?.trim()))return "";
  if(!row.item && row.key.startsWith("kit/") && row.note==="规格及价格待核")return "规格待核";
  return row.note;
}

export function technicalIssue(text:string) {
  return !/^(?:配套)?(?:待核价|待补价|缺价|价格待补|单价待补)(?:，未计入金额)?[。.]?$/.test(text.trim());
}

function repeated(values:string[]) {
  const seen=new Set<string>(), duplicates=new Set<string>();
  for(const value of values) {
    if(seen.has(value))duplicates.add(value);
    seen.add(value);
  }
  return duplicates;
}

// The archive is the sole quantity owner. Use the frozen selection only to
// recover scene targets and details, never to append or re-price archive rows.
export function archiveBom(data:Delivery,sheet:Sheet|undefined,selection:Line[],revision?:number) {
  const spec=sheet?.spec;
  const versionMatches = revision!=null && data.revision==="V"+String(revision).padStart(2,"0");
  const matched = !!sheet && !!spec && versionMatches && data.bomRevision===sheet.revision &&
    data.cabinet===spec.model && data.qty===sheet.units && data.size.join("/") === [spec.width,spec.height,spec.depth].join("/");
  const warnings = new Set(data.issues.filter(i=>!i.no || !data.rows.some(r=>r.no===i.no)).map(i=>i.text));
  if (!versionMatches || sheet && !matched) warnings.add("归档与选型的修订、规格或台数不一致，仅展示归档明细，未关联三维。");
  if (matched) for(const warning of sheet.warnings??[]) warnings.add(warning);
  const duplicateKeys=repeated(data.rows.map(row=>row.key)), duplicateNos=repeated(data.rows.map(row=>row.no));
  const sources = matched ? selection : [];
  const byPath = new Map(sources.map(line=>[line.id,line]));
  const roles=sources.filter(line=>!line.depth&&line.row?.assemblyRole);
  const lookup = (row:DeliveryRow) => {
    if (row.key.startsWith("item/")) return byPath.get("row/"+row.key.slice(5));
    if (row.key.startsWith("kit/controls/")){
      const selected=roles.filter(line=>line.row!.assemblyRole!=="strip" && (row.item
        ? line.row!.id===row.item : line.row!.assemblyKit && "kit/controls/"+line.row!.assemblyKit===row.key));
      if(selected.length===1)return selected[0];
    }
    // bill_instances emits selected door strips as a CAD group, not an item/path.
    if(row.part==="strip" && row.key.startsWith("cad/")){
      const selected=roles.filter(line=>line.row!.assemblyRole==="strip" && (!row.item || line.row!.id===row.item));
      if(selected.length===1)return selected[0];
    }
    if (row.key==="hinge-pin") return byPath.get("pin");
    if (row.key==="foam") return byPath.get("foam");
    if (row.part && ["brace","mount","tube","strip"].includes(row.part)) return byPath.get(row.part);
    const options=sources.filter(line=>!line.row && (
      row.code ? row.code===line.code : row.name===line.name || row.key.endsWith("/"+line.name)));
    return options.length===1 ? options[0] : undefined;
  };
  const found=new Set<string>();
  const lines:Line[]=data.rows.map((row,i)=>{
    const source=lookup(row);
    const comments=data.issues.filter(item=>item.no===row.no).map(item=>item.text);
    const issues=new Set(comments.filter(technicalIssue));
    const notes=new Set([engineeringNote(row),...source?.notes??[]].filter(Boolean));
    notes.delete(costBasis(row));
    if(row.charge!==false && row.item && comments.some(text=>!technicalIssue(text)))notes.add("待核价");
    const fields:[string,string][]=[["工程序号",row.no],["部位",row.area],["物料类别",row.kind]];
    if (row.material) fields.push(["材料",row.material]);
    if (row.mark) fields.push(["加工识别码",row.mark]);
    fields.push(["核算方式",costBasis(row)]);
    if (source) {
      found.add(source.id);
      for(const issue of source.issues)issues.add(issue);
      for(const field of source.fields)if(!fields.some(([key])=>key===field[0]))fields.push(field);
      if (source.row && source.unit!==row.unit)issues.add("单位待核 · 选型为"+source.unit+"，工程为"+row.unit);
      if (source.row && source.unit===row.unit && Math.abs(source.perUnit-row.per)>.0001)issues.add("用量待核 · 单台用量与选型不一致");
      if (source.row && row.code && row.code!==source.row.code)issues.add("编码待核 · 与归档选型不一致");
    }
    if(duplicateKeys.has(row.key)||duplicateNos.has(row.no))issues.add("重复待核 · 工程标识或序号重复");
    if(!row.unit?.trim())issues.add("单位待核 · 缺少物料单位");
    if(!Number.isFinite(row.per) || !Number.isFinite(row.total) || Math.abs(row.total-row.per*data.qty)>.0001)
      issues.add("用量待核 · 合计与工程台数不一致");
    const target=matched && row.key.startsWith("cad/") ? cadTarget(row.key.slice(4),spec.model==="AE-202",spec.hinge==="right") : undefined;
    return {
      ...source,delivery:row,id:"archive/"+i+"/"+row.key,
      name:row.kitRole || (source?.row?.rod ? aeMountedPartName({...source.row,name:row.name}) : aeKitPartName(row.code,row.name)),
      code:row.code || source?.code || "",spec:row.spec || source?.spec || "",category:category(row.kind),
      perUnit:row.per,quantity:row.total,unit:row.unit,source:row.source,depth:row.depth??source?.depth??0,
      fields,issues:[...issues],notes:[...notes],
      target:target??source?.target,
    };
  });
  for (const line of sources) {
    if (!line.row || found.has(line.id))continue;
    warnings.add("缺件待核 · "+line.name+" 未匹配本版工程明细");
  }
  for (const {row,pair} of groupedBom(lines,matched ? sheet : undefined)) {
    const kit=aeKits.find(kit=>kit.codes.includes(row.code));
    if(!kit||row.depth)continue;
    if(pair&&pair.parts.every(item=>item.delivery?.kitCount==null||item.delivery.kitCount===item.perUnit)){
      rememberKit(row,pair);
    }else for(const part of pair?.parts??[row]){
      rememberKit(part);
      part.issues.push(kit.name+"待核 · 分件不完整、重复或用量不一致");
    }
  }
  for(const page of data.pages??[]) {
    const ids=new Set(page.nos);
    if(page.nos.some(no=>!data.rows.some(row=>row.no===no)) || page.hits.some(hit=>!ids.has(hit.no)))
      warnings.add("图纸待核 · "+page.key+" 序号未匹配本版明细");
  }
  return {lines,warnings:[...warnings],matched};
}

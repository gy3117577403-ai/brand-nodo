import {UnitSummary} from "./ae-unit-summary";
import type {ReactNode} from "react";
import {groupStops,stopPosition,stayHead,type Comparison} from "./assembly-edit-model";
import type {RowAction,RowFacts} from "./assembly-edit-tools";
import type {Sheet} from "./bom-data";
import {assemblySide} from "./assembly-layout";
import {entryMatches} from "./assembly-entries";
import {groupedMaterials,matchesMaterial,selectedMaterial,summaryRows,type MaterialLine,type MaterialSnapshot} from "./cabinet-materials";
import type {FitReview} from "./fit-review";
import {MaterialTreeView,type Selection} from "./material-tree-view";

const tree={groupedMaterials,matchesMaterial,selectedMaterial:(rows:MaterialLine[],active?:string,preferred?:string)=>
  selectedMaterial(rows.filter(line=>line.id!==stayHead),active,preferred)};
type Props=Selection&{sheet:Sheet;compare?:Comparison;actions?:(row:MaterialLine)=>RowAction[];bottom?:ReactNode;
  onQuestion?:(name:string)=>void;hover?:(id?:string)=>void;rows:(MaterialLine & {entry:NonNullable<MaterialLine["entry"]>})[];fit?:Pick<FitReview,"pending">};

export function CabinetMaterialList(p:Props){
  const rows=p.rows.map(row=>({...row}));
  for(const row of rows){
    const entry=row.entry;
    const clash=p.fit?.pending.find(({fit})=>[fit.a,fit.b].some(id=>id&&entryMatches(entry,id)));
    if(clash)row.risk=clash.title;
  }
  const dual=p.sheet.spec.model==="AE-202";
  const display=groupStops(rows,dual);
  const changes=new Map(p.compare?.rows.map(v=>[v.id,v.kind]));
  function facts(row:MaterialLine):RowFacts{
    const e=row.entry,source=e?.row??e?.roleItem;
    const main=row.owner&&display.find(r=>r.id===row.owner);
    const stay=row.id===stayHead||!!stopPosition(row.id,dual);
    const position=row.id===stayHead?display.filter(v=>v.owner===stayHead).map(v=>v.name).join("、"):
      stopPosition(row.id,dual)||[...new Set(e?.parts.map(assemblySide))].join("、")||
      (main?main.name:"");
    const rule=stay?p.sheet.stayRule:undefined;
    const code=row.code||rule?.code||source?.modelCode||"";
    const actions=p.disabled?[]:p.actions?.(row)??[];
    if(p.onQuestion)actions.push({label:"提出疑问",run:()=>p.onQuestion?.(stopPosition(row.id,dual)?"门限位器 · "+position:row.name)});
    const info:[string,string][]=[
      ["型号",code],["规格",row.specification||(rule?rule.angle+"° · 距铰链侧 "+rule.side+" mm":"")],
      ["每台用量",row.qty],["安装位置",position],["来源",e?.source||(row.standard?"标配":"选配")],
      ["主件",main?main.name:""],["规则版本",rule?"R"+rule.revision:""],["核对",row.risk||""]
    ];
    return {actions,info,change:changes.get(row.id),hover:id=>p.hover?.(id?row.entry?.id??row.meshId:undefined)};
  }
  return <MaterialTreeView<MaterialLine> {...tree} summary={<UnitSummary sheet={p.sheet}/>} rows={display} selection={p} facts={facts} compare={p.compare} bottom={p.bottom}/>;
}

export function CabinetMaterialSummary({message,selectedPart,onSelect,...snapshot}:MaterialSnapshot&{
  message?:ReactNode;selectedPart?:string|null;onSelect?:(id:string)=>void;
}){
  return <MaterialTreeView<MaterialLine> {...tree} summary={<UnitSummary sheet={snapshot.sheet}/>} rows={groupStops(summaryRows(snapshot),snapshot.sheet?.spec.model==="AE-202")} message={message}
    facts={item=>({actions:[],info:[["型号",item.code||""],["规格",item.specification||""],["每台用量",item.qty],
      ["来源",item.standard?"标配":"选配"],["核对",item.risk||""]]})}
    selection={onSelect?{active:selectedPart??"",select:onSelect}:undefined}/>;
}

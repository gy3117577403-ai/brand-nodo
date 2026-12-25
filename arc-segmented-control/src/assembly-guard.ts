import {planAssembly} from "./assembly-layout";
import {inspectCabinet,type Note} from "./cabinet-review";
import {blocks,problems} from "./ae-issues";
import {activeHoles} from "./hole-policy";
import type {Sheet} from "./bom-data";
import type {CabinetDraft} from "./engineering-api";
import type {PriceRecord} from "./price-library-api";

// The cabinet report is never filtered. An incremental edit owns only its new
// conflicts. Keep the part, feature and measured contact in the comparison so
// equal messages at different stations (or a worse contact) cannot cancel out.
function findings(sheet:Sheet,d:CabinetDraft,records:PriceRecord[],known?:Note[]){
  const holes=activeHoles(d);
  const collected=()=>{
    const plan=planAssembly(sheet,records,d.parts,false,sheet.structurePlan?.gauge.door,
      sheet.linkage?.settings,d.lockRules,holes,false,d.hingeSettings);
    plan.spec.braceGauge=d.sheetStock.brace?.thickness;
    return inspectCabinet(sheet,plan,holes).notes;
  };
  const notes=known??collected();
  const list=problems(sheet,notes,holes,"","",d.holeReview,sheet.holeFindings,d.fitReview)
    .filter(blocks).map(p=>({text:p.title,key:JSON.stringify([p.level,p.go,p.title,p.target,p.face,
      p.point,p.fit?.key,p.finding?.key,p.contact])}));
  for(const gap of sheet.fitFindings??[])if(!d.fitReview?.[gap.key])
    list.push({text:gap.title,key:JSON.stringify(["fit",gap.target,gap.other,gap.key,gap.title])});
  return {list,notes};
}

export function assemblyDelta(before:Sheet|undefined,d:CabinetDraft,after:Sheet,next:CabinetDraft,
  records:PriceRecord[],notes?:Note[]){
  const current=findings(after,next,records,notes);
  const prior=before?findings(before,d,records):undefined;
  const remaining=new Map<string,number>();
  for(const item of prior?.list??[])remaining.set(item.key,(remaining.get(item.key)??0)+1);
  const added=current.list.filter(item=>{
    const count=remaining.get(item.key)??0;
    if(!count)return true;
    remaining.set(item.key,count-1);
    return false;
  });
  const existing=new Set([...(prior?.list??[]).map(p=>p.text),...(prior?.notes??[]).map(n=>n.text),
    ...(before?.warnings??[]),...(before?.trialIssues??[])]);
  if(before?.hingePlan?.issue)existing.add(before.hingePlan.issue);
  for(const item of added)existing.delete(item.text);
  return {added,existing};
}

export function editConflict(before:Sheet,d:CabinetDraft,after:Sheet,next:CabinetDraft,records:PriceRecord[]){
  const warning=after.warnings?.find(w=>!before.warnings?.includes(w));
  if(warning)return warning;
  const {added}=assemblyDelta(before,d,after,next,records);
  return added[0]?.text;
}

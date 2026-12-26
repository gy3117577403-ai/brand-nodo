import type {BomRow,Sheet} from "./bom-data";
import type {CabinetDraft} from "./engineering-api";
import type {PriceRecord} from "./price-library-api";
import {isLock,lockMode,lockPatch,lockSet,removals,restoreRow,rootsOf} from "./assembly-choices";
import {braceStandard} from "./door-brace";
import {changeBrace,asDefault} from "./cabinet-brace";
import {defaultFixing,type Fixing} from "./fixing-layout";
import {permitsLockSelection} from "./door-lock-policy";
import {isAE} from "./fitting-layout";

// A mounting surface or a quantity reference alone does not make a manually
// selected part a follower. Only the owning rule can remove generated pieces.
export function automaticChild(row:BomRow){
  return !!(row.depth||row.lockFollower||row.innerFollower||row.rod||
    row.source==="关联"||row.companions?.length&&row.standard);
}

// Restoring a stock slot never creates a manual price-library selection.
// An old removal for another hand, height or material cannot admit a new SKU.
export function stockRecovery(sheet:Sheet,d:CabinetDraft,p:PriceRecord){
  if(isAE(d.model)&&!permitsLockSelection(p))return;
  const stock=sheet.stockChoices?.find(r=>r.id===p.id&&r.code===p.code);
  if(!stock||!p.selectable||!p.version||stock.modelVersion!=null&&p.version!==stock.modelVersion)return;
  const roots=rootsOf(sheet);
  if(roots.some(r=>r.id===p.id)||d.parts.some(r=>r.id===p.id))return;
  if(isLock(p.code)){
    if(roots.some(r=>lockSet(r.code))||!["none","stock"].includes(lockMode(sheet)))return;
    if(lockMode(sheet)==="none"||sheet.assemblyChanges?.some(e=>e.slot==="group:门锁"))
      return {quantity:stock.perUnit,slot:"group:门锁"};
  }
  const removed=removals(sheet,d).find(r=>r.id===p.id);
  if(removed)return {quantity:stock.perUnit,slot:removed.slot};
}

export function restoreStock(sheet:Sheet,d:CabinetDraft,p:PriceRecord){
  const item=stockRecovery(sheet,d,p);
  if(!item)throw Error("本柜标配已变化，请重新选择。");
  return item.slot==="group:门锁"?lockPatch(sheet,d,"stock"):
    restoreRow(d,{id:p.id,label:p.name,slot:item.slot});
}

export function toggleFoam(d:CabinetDraft,enabled:boolean){
  const assemblyOptions={...d.assemblyOptions,foam:enabled};
  delete assemblyOptions.foamRevision;
  return {assemblyOptions};
}

// Keep editable coordinates in config. Only the resolved plan owns geometry,
// holes and BOM quantities; strips are suspended with their supporting pair.
export function setBraces(d:CabinetDraft,sheet:Sheet,enabled:boolean){
  const core=sheet.structurePlan!;
  const fix:Fixing=d.fixingSettings??sheet.fixingPlan?.settings??defaultFixing;
  const structure=fix.structure??core.config;
  const panels={...(structure.panels??core.panels!.config)};
  if(enabled)delete panels.braceDisabled;
  else panels.braceDisabled=true;
  delete panels.approved;
  return {fixingSettings:{...fix,structure:{...structure,panels}}};
}

export function resetBrace(d:CabinetDraft,sheet:Sheet){
  const rule=sheet.structurePlan?.doorBraceRule??braceStandard,position=asDefault(rule);
  return changeBrace({...d,...setBraces(d,sheet,true)},
    {rule,position,manual:true,count:sheet.spec.model==="AE-202"?4:2},{position,restore:true});
}

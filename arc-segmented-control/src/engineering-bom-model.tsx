import { useCallback, useEffect, useState } from "react";
import { WorkContext } from "./ae-workflow";
import { assemblyEntries } from "./assembly-entries";
import { planAssembly } from "./assembly-layout";
import { structureGroup, structureItems } from "./assembly-structure";
import type { Sheet } from "./bom-data";
import type { CabinetDraft, CabinetDrawingStatus } from "./engineering-api";
import { useAssemblyMeshes, useFittingData } from "./fitting-data";
import { matchesCabinet } from "./fitting-geometry";
import type { MeshData, Mount, TrialItem } from "./fitting-layout";
import { FittingStage } from "./fitting-stage";
import { activeHoles } from "./hole-policy";
import type { EngineeringBomLine as Line } from "./engineering-bom-lines";

export type EngineeringBomSource = {
  revision?: number;
  archive?: {
    task:string; revision:number; workspace:boolean; view?:CabinetDrawingStatus;
  };
  openDrawing?:(key:string,no:string)=>void;
  openHoles?:(point?:string,face?:string)=>void;
  draftPreview?: boolean;
  draft?: CabinetDraft;
  items: TrialItem[];
  braceGauge?: number;
  mesh?: MeshData;
  loading: boolean;
  error?: string;
};

type Props = {
  sheet: Sheet;
  source: EngineeringBomSource;
  line?: Line;
  focus: number;
  lines: Line[];
  select: (id: string) => void;
};

function forLine(line: Line, mounts: Mount[]) {
  const row = line.row;
  if (!row || row.depth || row.assemblyRole) return [];
  return mounts.filter(m => m.material.id === row.id && (!row.coverFaces ||
    (m.outfit?.side && row.coverFaces.includes(m.outfit.side))));
}

// Resolve a location only from the current revision's assembly. A purchasing
// subrow, a missing mesh or a different model version must not select a lock.
export function EngineeringBomModel({ sheet, source, line, focus, lines, select }: Props) {
  const { draft, mesh } = source;
  const { records, status } = useFittingData({model: sheet.spec.model}, true, "project", sheet.rows);
  const manual = draft && activeHoles(draft);
  const settings = sheet.linkage?.settings;
  const fixing = draft?.fixingSettings ?? sheet.fixingPlan?.settings ?? settings?.fixing;
  const config = settings && {...settings, fixing};
  const hp = sheet.hingePlan;
  const hinges = hp && (draft?.hingeSettings ?? {hingeTop: hp.top, hingeBottom: hp.bottom, sides: hp.sides, middle: hp.middle});
  const gauge = draft?.sheetStock.door?.thickness ?? sheet.structurePlan?.gauge.door;
  const { spec, mounts, checks } = planAssembly(sheet, records, source.items, false, gauge, config,
    draft?.lockRules, manual, !!mesh && !draft, hinges);
  spec.braceGauge = source.braceGauge;
  const { assets, errors, reload } = useAssemblyMeshes(mounts);
  const structure = structureItems(sheet, mounts);
  const { entries } = assemblyEntries({sheet, spec, mounts, structure, draft, issue: () => undefined});
  const roles = entries.filter(e => e.roleItem);
  const targets = (item: Line) => {
    if (item.depth) return [];
    if (item.target) return [item.target];
    if (item.row?.assemblyRole) return roles.filter(e => e.roleItem?.id === item.row?.id).map(e => e.target);
    return forLine(item, mounts).map(m => m.id);
  };
  const ids = line ? targets(line) : [];
  const part = mounts.find(m => m.id === ids[0]);
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState(0);
  const [match, setMatch] = useState<{id: string; found: boolean}>();
  const selected = line?.id ?? "";
  const loading = mounts.some(m => !assets[m.material.id] && !errors[m.material.id]);
  const ready = !status && !loading && !source.loading;
  const report = useCallback((found: boolean) => {
    if (selected) setMatch(prior => prior?.id === selected && prior.found === found ? prior : {id: selected, found});
  }, [selected]);
  useEffect(() => {
    if (ready) setZoom(n => n + 1);
  }, [selected, focus, ready]);
  const selectTarget = (target: string) => {
    if (!target) { select(""); return; }
    const key = target.startsWith("entry/") ? "entry" : structureGroup(target);
    const next = lines.find(item => targets(item).includes(target))
      ?? lines.find(item => targets(item).some(id=>structureGroup(id)===key));
    if (next) select(next.id);
  };
  const cause = line && (checks.find(check => check.row.id === line.row?.id)?.reason ||
    (line.row && errors[line.row.id]) || (line.target === "foam" && sheet.linkage?.foam?.issue));
  const hit = match?.id === selected ? match.found : undefined;
  const error = !source.loading && (source.error || (!mesh && !draft ? "本版暂无可用三维网格" :
    mesh && !matchesCabinet(spec, mesh) ? "网格与当前规格不一致，无法定位" : ""));
  const notice = source.loading ? "正在读取本版网格…" : error || status || (loading ? "正在装配…" :
    cause || (line && (!ids.length || hit === false) ? "本版没有匹配的独立三维位置" :
      line && hit ? "已定位 · " + line.name : ""));
  const inspection = {
    ids, focus: zoom, locate: () => setZoom(n => n + 1),
    through: !!line && (!part || part.rule.side === "inside" || part.hardware === "hinge"), isolate: false,
  };
  return <div className="eb-model">
    <div className="fit-live">
      {!source.loading && !error && <WorkContext.Provider value={null}>
        <FittingStage spec={spec} cabinet={mesh} assets={assets} mounts={mounts} selected={part}
          materialTargets={new Set(structure.map(item => item.id))}
          linkage={config} linked={!!hp} manualHoles={manual} highlightFoam={line?.target === "foam"}
          inspection={inspection} onInspectionMatch={report} select={selectTarget} onFace={selectTarget}
          open={open} setOpen={setOpen} lockOnly compact automatic/>
      </WorkContext.Provider>}
    </div>
    {(!!notice || line) && <div role="status" className="eb-notice">{notice || "正在定位…"}
      {!!Object.keys(errors).length && <button type="button" onClick={reload}>重新加载</button>}
    </div>}
  </div>;
}

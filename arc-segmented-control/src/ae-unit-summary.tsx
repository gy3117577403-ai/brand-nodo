import {useMemo} from "react";
import {ChevronRight} from "lucide-react";
import type {Sheet} from "./bom-data";
import {sheetUnits} from "./ae-unit-list";
import "./ae-unit-summary.css";

/** A per-unit business view alongside the editable, part-level technical tree. */
export function UnitSummary({sheet}:{sheet?:Sheet}){
  const view=useMemo(()=>sheet&&sheetUnits(sheet),[sheet]);
  if(!view?.count||!sheet)return null;
  return <details className="ae-unit-summary" key={[sheet.document,sheet.revision,sheet.spec.model].join("/")}>
    <summary><ChevronRight size={14} aria-hidden/>标配 <b>{view.count} 项</b><span>每台</span></summary>
    <div className="ae-unit-body">
      {view.groups.map(group=><div className="ae-unit-group" key={group.name}>
        <div>{group.name}<span>{group.items.length} 项</span></div>
        {group.items.map(row=><div key={row.id} data-follow={!!row.parent||undefined}>
          <span>{row.name}</span>
          <b>{row.perUnit==null?"待取量":row.perUnit+" "+row.unit}</b>
        </div>)}
      </div>)}
    </div>
  </details>;
}

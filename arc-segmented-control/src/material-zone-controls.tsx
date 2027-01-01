import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Box, CircleCheck, CircleHelp, Coins, SlidersHorizontal } from "lucide-react";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import type { FilterChip, FilterField } from "./arc/filter-toolbar/filter-toolbar";
import type { MaterialCatalog, PriceRecord } from "./price-library-api";
import { cabinetName, distinctGroups, inZone, progress, progressOptions, type Progress } from "./material-zone";
import "./material-zone.css";

const Zone = createContext<{ scope: string; select: (key: string) => void } | null>(null);
function readScope() {
  const params = new URLSearchParams(window.location.search);
  return params.get("view") === "prices" ? params.get("cabinet") || "" : "";
}

export function MaterialZoneProvider({ children }: { children: ReactNode }) {
  const [scope, setScope] = useState(readScope);
  const route = location.search;
  useEffect(() => {
    // pushState navigation between the price tabs does not emit popstate.
    const next = readScope();
    if (next !== scope) setScope(next);
    const params = new URLSearchParams(route);
    const library = params.get("library");
    if (params.get("view") === "prices" && (next || !library || ["materials", "accessory", "auxiliary"].includes(library))) {
      window.dispatchEvent(new CustomEvent("nodo:cabinet-scope", {detail: next}));
    }
  }, [route, scope]);
  useEffect(() => {
    const restore = () => setScope(readScope());
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  function select(key: string) {
    setScope(key);
    // Keep a link to the selected cabinet without adding a history entry for every click.
    const url = new URL(window.location.href);
    if (url.searchParams.get("view") !== "prices") return;
    if ((url.searchParams.get("cabinet") || "") === key) return;
    if (key) url.searchParams.set("cabinet", key);
    else url.searchParams.delete("cabinet");
    window.history.replaceState(window.history.state, "", url);
  }
  return <Zone.Provider value={{ scope, select }}>{children}</Zone.Provider>;
}

export function useCabinetScope(picking: boolean) {
  const zone = useContext(Zone);
  const local = useState("");
  return !picking && zone ? [zone.scope, zone.select] as const : local;
}

export function CabinetStrip({ info, items, scope, select, statuses }: {
  info: MaterialCatalog; items: PriceRecord[]; scope: string; select: (key: string) => void;
  statuses: FilterChip[];
}) {
  const active = info.cabinetIndex[scope];
  const family = info.families.find(f => f.code === (active?.parent || scope));
  const ae = info.families.find(f => f.code === "AE");
  const option = (value: string, label: string) => {
    const count = distinctGroups(items.filter(item => {
      if (!inZone(item, info, value)) return false;
      if (!statuses.length) return true;
      const states = progress(item, info, value);
      return statuses.every(chip => states.some(s => s === chip.value));
    })).length;
    return { value, label, accessory: <span className="zone-total">{count}</span> };
  };
  const primary = [option("", "全部物料"), ...(ae ? [option(ae.code, cabinetName(ae))] : []),
    option("*", "通用"), option("pending", "待分类"), option("readonly", "参考模型")];
  const key = family?.code ?? scope;
  return <div className="zone-nav">
    <SegmentedControl label="物料专区" options={primary} value={key} onValueChange={select} />
    <select aria-label="适用柜型" className="zone-more"
      value={primary.some(p => p.value === key) ? "" : scope} onChange={e => select(e.target.value)}>
      <option value="" disabled>更多柜型</option>
      {info.families.filter(f => f !== ae).map(f => <optgroup key={f.code} label={cabinetName(f)}>
        <option value={f.code}>{cabinetName(f)}{f.models.length ? " · 全系列" : ""}</option>
        {f.models.map(m => <option key={m.code} value={m.code}>{cabinetName(m)}</option>)}
      </optgroup>)}
      <optgroup label="其他范围">
        <option value="noPurpose">用途未分类</option>
        <option value="single">仅单一柜型</option>
        <option value="multiple">多柜型</option>
      </optgroup>
    </select>
    {!!family?.models.length && <SegmentedControl className="zone-models" label={family.name + "型号"}
      options={[option(family.code, "全系列"), ...family.models.map(m => option(m.code, cabinetName(m)))]}
      value={scope} onValueChange={select} />}
  </div>;
}

const icons = { 待建模: Box, 待配置: SlidersHorizontal, 待定价: Coins, 待核对: CircleHelp, 已完成: CircleCheck };
export const statusFilter = (chip: FilterChip) => chip.id.startsWith("progress/");

export function addFilter(previous: FilterChip[], chip: FilterChip) {
  if (chip.id !== "progress") return [...previous.filter(f => f.id !== chip.id), chip];
  const id = "progress/" + chip.value;
  if (previous.some(f => f.id === id)) return previous.filter(f => f.id !== id);
  const keep = previous.filter(f => !statusFilter(f) || (chip.value !== "已完成" && f.value !== "已完成"));
  return [...keep, { ...chip, id }];
}

export function progressField(items: PriceRecord[], current: Map<string, Progress[]>, hidden: boolean,
                              filters: FilterChip[]): FilterField {
  const selected = filters.filter(statusFilter);
  return { id: "progress", label: "完善状态", icon: <SlidersHorizontal size={15} />,
    options: progressOptions.filter(value => !hidden || (value !== "待定价" && value !== "已完成")).map(value => {
      const Icon = icons[value];
      const keep = selected.filter(f => value !== "已完成" && f.value !== "已完成");
      const count = distinctGroups(items.filter(item => {
        const states = current.get(item.id);
        return states?.includes(value) && keep.every(f => states.some(s => s === f.value));
      })).length;
      return { value, icon: <Icon size={15} />, hint: (selected.some(f => f.value === value) ? "已选 · " : "") + count };
    }) };
}

export function MaterialProgress({ item, info, full = false, status }: {
  item: PriceRecord; info?: MaterialCatalog; full?: boolean; status?: Progress[];
}) {
  const zone = useContext(Zone);
  if (!zone || !info) return null;
  const states = status ?? progress(item, info, zone.scope);
  if (!states.length) return null;
  return <span className="zone-status" title={states.join("、")} aria-label={states.join("、")}>
    {states.slice(0, full ? undefined : 1).map(state => {
      const Icon = icons[state];
      return <span key={state} data-progress={state}><Icon size={14} aria-hidden="true" />{state}</span>;
    })}
    {!full && states.length > 1 && <small>+{states.length - 1}</small>}
  </span>;
}

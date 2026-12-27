import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import { sheetCategories, type CabinetBoard, type CabinetDraft, type CabinetSpec, type CabinetStock, type SheetCategory, type SheetChoice, type SheetKey } from "./engineering-api";
import { loadPrices, type PriceRecord } from "./price-library-api";
import { explain } from "./selection-api";

const rules = [
  ["wrap", "围板", "body", 1.5], ["top", "顶板", "body", 1.5],
  ["bottom", "底板", "body", 1.5], ["door", "门板", "door", 2],
  ["mount", "安装板", "mount", 2.5], ["brace", "门内加强件", "body", 1.5],
] as const;
const groups = { body: "柜体", door: "门板", mount: "安装板" };
const defaults = { body: "cold_rolled", door: "cold_rolled", mount: "galvanized" } as const;
const categories = Object.entries(sheetCategories).map(([value, label]) => ({ value, label }));

export function resolveDraftBoards(stock: CabinetStock, double: boolean, plan?:import("./structure-layout").Structure,
  linkedDoor = false): CabinetBoard[] {
  return rules.map(([key, name, group, defaultGauge]) => {
    const override = key === group ? undefined : stock[key];
    const parent = stock[group];
    const value = override ?? parent;
    const inherited = key === "door" && linkedDoor && !parent ? stock.body : undefined;
    const category = value?.category ?? inherited?.category ?? defaults[group];
    const gauge=plan&&!parent&&(key==="door"||key==="mount")?plan.gauge[key]:undefined;
    return {
      key, group, name: name + (key === "door" && double ? "（双门共用）" : ""),
      category, material: sheetCategories[category],
      thickness: gauge ?? override?.thickness ?? (key === "brace" ? defaultGauge : parent?.thickness ?? defaultGauge),
      grade: value?.grade ?? inherited?.grade, condition: value?.condition, finish: value?.finish, note: value?.note,
      materialSource: inherited ? "跟随柜体" : override ? "独立板件" : parent ? "跟随" + groups[group] : "原图模板",
      thicknessSource: gauge&&plan&&(key==="door"||key==="mount")?(plan.config[key]?"结构指定":"结构推荐"):override ? "独立板件" : parent && key !== "brace" ? "跟随" + groups[group] : "原图模板",
      override: Boolean(override),
    };
  });
}

// The assembly facts need a metal for mass calculations, but a derived door
// must never be sent back as a manual stock or gauge override.
export function assemblyStock(spec?: CabinetDraft | CabinetSpec, gauge?: number): CabinetStock | undefined {
  const stock = spec?.sheetStock;
  if (!spec?.cabinetMaterial || !stock?.body || stock.door) return stock;
  const door = "boards" in spec ? spec.boards.find(board => board.key === "door") : undefined;
  const { category, grade } = stock.body;
  return { ...stock, door: { category, grade, thickness: door?.thickness ?? gauge ?? 2 } };
}

export const sheetName = (choice: SheetChoice) =>
  [sheetCategories[choice.category], choice.grade].filter(Boolean).join(" · ");

export function SheetStockDialog({ board, choice, editable, catalog = false, restore, onApply, onClose, onCloseFocus }: {
  board: CabinetBoard;
  choice?: SheetChoice;
  editable: boolean;
  catalog?: boolean;
  restore?: () => void;
  onApply: (value: SheetChoice) => void;
  onClose: () => void;
  onCloseFocus?: (event: Event) => void;
}) {
  const [value, setValue] = useState<SheetChoice>(() => choice ?? {
    category: board.category, thickness: board.thickness, grade: board.grade,
    condition: board.condition, finish: board.finish, note: board.note,
  });
  const [gauge, setGauge] = useState(String(value.thickness));
  const [prices, setPrices] = useState<PriceRecord[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!editable || !catalog) return;
    const request = new AbortController();
    loadPrices("sheet", undefined, request.signal)
      .then(next => { if (!request.signal.aborted) setPrices(next.items); })
      .catch(cause => { if (!request.signal.aborted) setError(explain(cause)); });
    return () => request.abort();
  }, [editable, catalog]);

  const choices = prices.filter(entry => Number(entry.thicknessMm) > 0 &&
    categories.some(category => category.label === entry.category));
  function useCatalog(id: string) {
    const item = choices.find(entry => entry.id === id);
    const category = categories.find(entry => entry.label === item?.category);
    if (!item || !category) return;
    setValue({
      id: item.id, revision: item.revision, category: category.value as SheetCategory, grade: item.code,
      condition: item.supplyCondition, thickness: Number(item.thicknessMm),
    });
    setGauge(item.thicknessMm!);
  }
  function edit(next: Partial<SheetChoice>) {
    setValue(before => ({ ...before, ...next, id: undefined, revision: undefined }));
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="arc-workbench-theme eng-theme eng-config-dialog"
      title={board.name + "用料"} onCloseAutoFocus={onCloseFocus}>
      <div className="eng-config-dialog-body">
        {editable ? <>
          {!!choices.length && <Select label="选库内规格" placeholder="选择板材、牌号与厚度"
            value={choices.some(item => item.id === value.id) ? value.id : ""}
            options={choices.map(item => ({ value: item.id,
              label: [item.category, item.code, item.supplyCondition, item.thicknessMm + " mm"].filter(Boolean).join(" · "),
            }))} onValueChange={useCatalog} />}
          {error && <p role="status" className="eng-config-note">{error}</p>}
          <div className="eng-config-two">
            <Select label="材质" value={value.category} options={categories}
              onValueChange={category => edit({ category: category as SheetCategory, grade: "" })} />
            <Input label="板厚（mm）" type="number" min={.1} step=".001" value={gauge}
              onChange={event => { setGauge(event.target.value); edit({}); }} />
          </div>
          <div className="eng-config-two">
            <Input label="牌号" value={value.grade ?? ""} maxLength={120}
              onChange={event => edit({ grade: event.target.value })} />
            <Input label="来料状态或镀层" value={value.condition ?? ""} maxLength={120}
              onChange={event => edit({ condition: event.target.value })} />
          </div>
          <Input label="表面处理" value={value.finish ?? ""} maxLength={120}
            onChange={event => edit({ finish: event.target.value })} />
          <Input label="材料依据" value={value.note ?? ""} maxLength={120}
            onChange={event => edit({ note: event.target.value })} />
        </> : <dl className="eng-config-facts">
          <div><dt>材质</dt><dd>{sheetName(board)}</dd></div>
          <div><dt>板厚</dt><dd>{board.thickness} mm</dd></div>
          <div><dt>材料来源</dt><dd>{board.materialSource}</dd></div>
          <div><dt>厚度来源</dt><dd>{board.thicknessSource}</dd></div>
          {board.condition && <div><dt>来料状态或镀层</dt><dd>{board.condition}</dd></div>}
          {board.finish && <div><dt>表面处理</dt><dd>{board.finish}</dd></div>}
          {board.note && <div><dt>材料依据</dt><dd>{board.note}</dd></div>}
        </dl>}
      </div>
      <div className="eng-config-dialog-actions">
        {editable && restore && <Button variant="ghost" size="sm" onClick={restore}>恢复跟随</Button>}
        <Button variant="secondary" size="sm" onClick={onClose}>{editable ? "取消" : "关闭"}</Button>
        {editable && <Button variant="primary" size="sm" className="eng-primary-action"
          disabled={!(Number(gauge) > 0)} onClick={() => onApply({ ...value, thickness: Number(gauge) })}>应用到配置</Button>}
      </div>
    </DialogContent>
  </Dialog>;
}

export function CabinetBoardList({ boards, onOpen }: {
  boards: CabinetBoard[];
  onOpen: (board: CabinetBoard, opener: HTMLButtonElement) => void;
}) {
  return <ul className="eng-config-rows" aria-label="各板件用料">
    {boards.map(board => <li key={board.key}>
      <button type="button" className="eng-config-row" onClick={event => onOpen(board, event.currentTarget)}>
        <span><strong>{board.name}</strong><small>{sheetName(board)}</small></span>
        <span>{board.thickness} mm</span><ChevronRight size={14} aria-hidden="true" />
      </button>
    </li>)}
  </ul>;
}

export function SalesSheetStock({ stock, double, onChange }: {
  stock: CabinetStock;
  double: boolean;
  onChange: (stock: CabinetStock) => void;
}) {
  const [open, setOpen] = useState<{ board: CabinetBoard; opener: HTMLButtonElement } | null>(null);
  return <details className="sel-engineering sel-sheet-stock">
    <summary>逐板用料</summary>
    <CabinetBoardList boards={resolveDraftBoards(stock, double)} onOpen={(board, opener) => setOpen({ board, opener })} />
    {open && <SheetStockDialog board={open.board} choice={stock[open.board.key]} editable
      onClose={() => setOpen(null)} onCloseFocus={event => { event.preventDefault(); open.opener.focus(); }}
      restore={stock[open.board.key] ? () => {
        const next = { ...stock };
        delete next[open.board.key];
        onChange(next);
        setOpen(null);
      } : undefined}
      onApply={choice => { onChange({ ...stock, [open.board.key]: choice }); setOpen(null); }} />}
  </details>;
}

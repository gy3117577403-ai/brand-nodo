import { useRef, type Ref } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { CirclePause, CirclePlay, CircleMinus, ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, ChevronRight, Copy,
  Box, Download, FilePlus2, FileUp, Ellipsis, Pencil, Plus, Puzzle, Trash2, type LucideIcon } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import menu from "./arc/button-group/button-group.module.css";
import { selectionFileUrl, type Original, type SelectionLine } from "./selection-api";
import { TimedLoad } from "./quote-cost-progress";
import "./quote-product-menu.css";

export type ProductActions = {
  disposition?: (item: SelectionLine, state: "later" | "cancelled" | "active") => void;
  rename: (item: SelectionLine) => void;
  copy: (item: SelectionLine) => void;
  supplement: (item: SelectionLine, button: HTMLButtonElement) => void;
  replace: (item: SelectionLine, file: Original, button: HTMLButtonElement) => void;
  remove: (item: SelectionLine, button: HTMLButtonElement) => void;
  deleteBlock: (item: SelectionLine) => string;
  copyBlock: (item: SelectionLine) => string;
};

type Props = {
  item: SelectionLine;
  index: number;
  count: number;
  disabled: boolean;
  actions: ProductActions;
  move: (index: number) => void;
};

const surface = "arc-workbench-theme quote-product-menu " + menu.menu;
type Handoff = (action: (button: HTMLButtonElement) => void) => void;

export function ProductAddMenu({ button, disabled, accessoryBlock, addCabinet, addAccessory }: {
  button: Ref<HTMLButtonElement>; disabled: boolean; accessoryBlock: string;
  addCabinet: () => void; addAccessory: () => void;
}) {
  const handoff = useRef(false);
  return <Dropdown.Root modal={false} onOpenChange={opened => { if (opened) handoff.current = false; }}>
    <Dropdown.Trigger asChild>
      <button ref={button} type="button" className="button quote-product-add" aria-label="添加产品" title="添加产品"
        disabled={disabled}><Plus size={15} aria-hidden /></button>
    </Dropdown.Trigger>
    <Dropdown.Portal>
      <Dropdown.Content className={surface} aria-label="添加产品" sideOffset={5} align="end" collisionPadding={8}
        loop onCloseAutoFocus={event => { if (handoff.current) event.preventDefault(); }}>
        <Dropdown.Item className={menu.item} disabled={disabled} onSelect={() => { handoff.current = true; addCabinet(); }}>
          <span className={menu.itemIcon}><Box aria-hidden /></span>新增柜体产品
        </Dropdown.Item>
        <Dropdown.Item className={menu.item} disabled={disabled || !!accessoryBlock} title={accessoryBlock || undefined}
          aria-label="新增独立附件" onSelect={() => { handoff.current = true; addAccessory(); }}>
          <span className={menu.itemIcon}><Puzzle aria-hidden /></span>新增独立附件
        </Dropdown.Item>
        {accessoryBlock && <Dropdown.Label className="quote-product-add-reason">{accessoryBlock}</Dropdown.Label>}
      </Dropdown.Content>
    </Dropdown.Portal>
  </Dropdown.Root>;
}

// Radix only mounts the open menu. A change to the configuration should not
// allocate every action and attachment submenu for every product in the quote.
function ProductCommands({ item, index, count, disabled, actions, move, open }: Props & { open: Handoff }) {
  const separator = () => <Dropdown.Separator className="quote-product-menu-divider" />;
  const command = (name: string, Icon: LucideIcon, execute: () => void, block = "", danger = false) => (
    <Dropdown.Item className={menu.item + (danger ? " " + menu.destructive : "")}
      disabled={disabled || Boolean(block)} title={block || undefined} onSelect={execute}>
      <span className={menu.itemIcon}><Icon aria-hidden /></span>{name}
    </Dropdown.Item>
  );
  function drawings(replace: boolean) {
    const name = replace ? "替换图纸" : "下载原图";
    const Icon = replace ? FileUp : Download;
    const icon = <span className={menu.itemIcon}><Icon aria-hidden /></span>;
    const choice = (file: Original, single: boolean) => {
      const body = <>{single && icon}<span className={menu.itemLabel}>{single ? name : file.name}</span></>;
      return replace
        ? <Dropdown.Item key={name + file.id} className={menu.item} disabled={disabled} title={file.name}
            onSelect={() => open(button => actions.replace(item, file, button))}>{body}</Dropdown.Item>
        : <Dropdown.Item key={name + file.id} className={menu.item} disabled={disabled} asChild>
            <a href={selectionFileUrl(file.id)} download={file.name} title={file.name}>{body}</a>
          </Dropdown.Item>;
    };
    if (!item.files.length) return <Dropdown.Item className={menu.item} disabled title="尚未附图">{icon}{name}</Dropdown.Item>;
    if (item.files.length === 1) return choice(item.files[0], true);
    return <Dropdown.Sub>
      <Dropdown.SubTrigger className={menu.item} disabled={disabled}>
        {icon}{name}<ChevronRight size={14} aria-hidden />
      </Dropdown.SubTrigger>
      <Dropdown.Portal>
        <Dropdown.SubContent className={surface} aria-label={name} sideOffset={4} collisionPadding={8} loop>
          {item.files.map(file => choice(file, false))}
        </Dropdown.SubContent>
      </Dropdown.Portal>
    </Dropdown.Sub>;
  }
  return <>
    {command("重命名", Pencil, () => open(() => actions.rename(item)))}
    {actions.disposition && !item.engineering && <>
      {item.quoteDisposition ? command("恢复报价", CirclePlay, () => actions.disposition?.(item, "active"))
        : command("暂不报价", CirclePause, () => actions.disposition?.(item, "later"))}
      {item.quoteDisposition !== "cancelled" && command("取消该项报价", CircleMinus, () => actions.disposition?.(item, "cancelled"))}
    </>}
    {command("复制产品", Copy, () => actions.copy(item), actions.copyBlock(item))}
    {separator()}
    {command("上移", ArrowUp, () => move(index - 1), index === 0 ? "已在首位" : "")}
    {command("下移", ArrowDown, () => move(index + 1), index === count - 1 ? "已在末位" : "")}
    {command("置顶", ArrowUpToLine, () => move(0), index === 0 ? "已在首位" : "")}
    {command("置底", ArrowDownToLine, () => move(count - 1), index === count - 1 ? "已在末位" : "")}
    {separator()}
    {command("补充原图", FilePlus2, () => open(button => actions.supplement(item, button)))}
    {drawings(true)}
    {drawings(false)}
    {separator()}
    {command("删除产品", Trash2, () => open(button => actions.remove(item, button)), actions.deleteBlock(item), true)}
  </>;
}

// The row and its menu trigger are siblings. Radix owns the menu's keyboard
// navigation and portal, with the same item states and motion as Arc ButtonGroup.
export function QuoteProductMenu(props: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const handoff = useRef(false);
  const label = "产品操作 " + props.item.number + " · " + props.item.name;
  const open: Handoff = action => {
    if (props.disabled || !trigger.current) return;
    handoff.current = true;
    action(trigger.current);
  };
  return <Dropdown.Root modal={false} onOpenChange={opened => { if (opened) handoff.current = false; }}>
    <Dropdown.Trigger asChild>
      <Button ref={trigger} type="button" variant="ghost" size="sm" className="quote-product-more"
        aria-label={label} title={label} disabled={props.disabled}><Ellipsis size={16} aria-hidden /></Button>
    </Dropdown.Trigger>
    <Dropdown.Portal>
      <Dropdown.Content className={surface} aria-label={label} sideOffset={5} align="start" collisionPadding={8}
        loop onCloseAutoFocus={event => {
          if (handoff.current) event.preventDefault();
        }}>
        <ProductCommands {...props} open={open} />
      </Dropdown.Content>
    </Dropdown.Portal>
  </Dropdown.Root>;
}

export function ProductDeleteDialog({ items, batch, quantity, busy, error, onCancel, onConfirm, restoreFocus }: {
  items: SelectionLine[];
  batch: boolean;
  quantity: (item: SelectionLine) => string;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
  restoreFocus: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const [item] = items;
  const drawings = items.reduce((n, product) => n + product.files.length, 0);
  return <Dialog open={Boolean(item)} onOpenChange={open => { if (!open && !busy) onCancel(); }}>
    <DialogContent className="arc-workbench-theme quote-product-delete-dialog" title={batch ? "批量删除产品" : "删除产品"} closeLabel="关闭"
      description={item && (batch
        ? `将删除 ${items.length} 项产品及其选型配置${drawings ? "和 " + drawings + " 份图纸" : ""}，此操作无法撤销。`
        : `确定删除第 ${item.number} 项「${item.name}」（${quantity(item)}）吗？选型配置和 ${item.files.length} 份图纸将一并删除，此操作无法撤销。`)}
      onOpenAutoFocus={event => { event.preventDefault(); cancel.current?.focus(); }}
      onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
      {batch && <ol className="quote-batch-delete-list" aria-label="待删除的产品">
        {items.map(product => <li key={product.key}>
          <span>{product.number}</span><strong>{product.name}</strong><span>{quantity(product)}</span>
        </li>)}
      </ol>}
      {busy && batch && <TimedLoad compact label="正在删除产品" />}
      {error && <p role="alert">{error}</p>}
      <div className="quote-product-delete-actions">
        <Button ref={cancel} type="button" variant="secondary" size="sm" disabled={busy} onClick={onCancel}>取消</Button>
        <Button type="button" variant="danger" size="sm" disabled={!item || busy} loading={busy}
          onClick={onConfirm}>确认删除</Button>
      </div>
    </DialogContent>
  </Dialog>;
}

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { Copy, Trash2 } from "lucide-react";
import { Checkbox } from "./arc/checkbox/checkbox";
import Button from "./arc/button/button";
import { TimedLoad } from "./quote-cost-progress";
import { statusNames, type SelectionLine, type Specs } from "./selection-api";
import { QuoteProductMenu, type ProductActions } from "./quote-product-menu";

export const progressText = { idle: "待配置", editing: "配置中", confirmed: "已完成配置", error: "保存异常" };
export type ProductProgress = keyof typeof progressText;

type Props = {
  lines: SelectionLine[];
  selected: string;
  disabled: boolean;
  actions?: ProductActions;
  batch?: {
    keys: Set<string>;
    setKeys: (keys: Set<string>) => void;
    close: () => void;
    copy: () => void;
    remove: (button: HTMLButtonElement) => void;
    copyBlock: string;
    deleteBlock: string;
    copying: boolean;
  };
  progress: (line: SelectionLine) => ProductProgress;
  drafts: Record<string, {fields: Specs}>;
  onSelect: (key: string) => void;
  onMove: (key: string, index: number) => Promise<void>;
};

type Placement = { key: string; index: number };
type Drag = Placement & { width: number; height: number };
const holdTime = 320;

export function QuoteProductList({ lines, selected, disabled, actions, batch, drafts, progress, onSelect, onMove }: Props) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const [pending, setPending] = useState<Placement | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const before = useRef<Map<HTMLElement, DOMRect> | null>(null);
  const shifts = useRef(new Map<HTMLElement, Animation>());
  const floatingCard = useRef<HTMLDivElement>(null);
  const position = useRef({ left: 0, top: 0, width: 0 });
  const cancel = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);
  const anchor = useRef<string | null>(null);
  const selectAll = useRef<HTMLButtonElement>(null);
  const movable = !batch && Boolean(actions) && !disabled && !pending && lines.length > 1;
  useEffect(() => () => cancel.current?.(), [movable, lines]);
  useLayoutEffect(() => {
    anchor.current = null;
    if (batch) selectAll.current?.focus({ preventScroll: true });
  }, [Boolean(batch)]);

  useLayoutEffect(() => {
    if (batch) return;
    listRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({
      block: "nearest", inline: "nearest", behavior: "instant",
    });
  }, [selected, Boolean(batch)]);

  function capturePositions() {
    if (!listRef.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    before.current = new Map(Array.from(listRef.current.querySelectorAll<HTMLElement>(".quote-product-row"))
      .filter(card => !card.hasAttribute("data-moving"))
      .map(card => [card, card.getBoundingClientRect()]));
  }

  useLayoutEffect(() => {
    const positions = before.current;
    before.current = null;
    if (!positions) return;
    for (const [card, previous] of positions) {
      shifts.current.get(card)?.cancel();
      shifts.current.delete(card);
      if (card.hasAttribute("data-moving") || !card.isConnected) continue;
      const current = card.getBoundingClientRect();
      const x = previous.left - current.left;
      const y = previous.top - current.top;
      if (x || y) shifts.current.set(card, card.animate(
        [{ transform: "translate(" + x + "px, " + y + "px)" }, { transform: "translate(0, 0)" }],
        { duration: 150, easing: "ease-out" },
      ));
    }
  }, [drag, pending, lines]);

  function moveTo(key: string, index: number) {
    if (!movable || index < 0 || index >= lines.length || lines[index]?.key === key) return;
    capturePositions();
    setPending({ key, index });
    void onMove(key, index).finally(() => {
      capturePositions();
      setPending(null);
    });
  }

  function start(event: PointerEvent<HTMLButtonElement>, key: string, from: number) {
    suppressClick.current = false;
    if (!movable || event.button !== 0 || event.pointerType !== "mouse" || !event.isPrimary) return;
    const button = event.currentTarget;
    const row = button.parentElement!;
    const list = listRef.current!;
    const horizontal = getComputedStyle(list).display === "flex";
    const scroller = list;
    const { pointerId, clientX, clientY } = event;
    const origin = button.getBoundingClientRect();
    const offsetX = clientX - origin.left;
    const offsetY = clientY - origin.top;
    position.current = { left: origin.left, top: origin.top, width: origin.width };
    let x = clientX, y = clientY, target = from, active = false, frame = 0;
    const cards = Array.from(list.querySelectorAll<HTMLElement>(".quote-product-row"));
    const preview = (index: number) => ({ key, index, width: origin.width, height: origin.height });
    button.setPointerCapture(pointerId);
    const timer = window.setTimeout(() => {
      active = true;
      suppressClick.current = true;
      setDrag(preview(from));
      update();
    }, holdTime);

    function update() {
      position.current.left = x - offsetX;
      position.current.top = y - offsetY;
      if (floatingCard.current) {
        floatingCard.current.style.left = position.current.left + "px";
        floatingCard.current.style.top = position.current.top + "px";
      }
      const point = horizontal ? x : y;
      const bounds = scroller.getBoundingClientRect();
      const near = horizontal ? bounds.left : bounds.top;
      const far = horizontal ? bounds.right : bounds.bottom;
      const delta = point < near + 24 ? -8 : point > far - 24 ? 8 : 0;
      if (delta) {
        const axis = horizontal ? "scrollLeft" : "scrollTop";
        const previous = scroller[axis];
        scroller[axis] += delta;
        if (scroller[axis] !== previous) frame = requestAnimationFrame(update);
      }
      const listBounds = list.getBoundingClientRect();
      const start = horizontal
        ? listBounds.left + list.clientLeft - list.scrollLeft
        : listBounds.top + list.clientTop - list.scrollTop;
      let index = 0;
      for (const card of cards) {
        if (card === row) continue;
        // Offset measurements ignore the animation while the neighbouring cards move.
        const center = horizontal ? card.offsetLeft + card.offsetWidth / 2 : card.offsetTop + card.offsetHeight / 2;
        if (point < start + center) break;
        index++;
      }
      if (target !== index) {
        capturePositions();
        target = index;
        setDrag(preview(index));
      }
    }
    function move(e: globalThis.PointerEvent) {
      if (e.pointerId !== pointerId) return;
      x = e.clientX;
      y = e.clientY;
      if (!active) {
        if (Math.hypot(x - clientX, y - clientY) > 6) {
          suppressClick.current = true;
          stop();
        }
        return;
      }
      cancelAnimationFrame(frame);
      update();
    }
    function stop() {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      button.removeEventListener("pointermove", move);
      button.removeEventListener("pointerup", drop);
      button.removeEventListener("pointercancel", stop);
      button.removeEventListener("lostpointercapture", stop);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", stop);
      if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
      cancel.current = null;
      if (active) {
        capturePositions();
        setDrag(null);
      }
    }
    function drop(e: globalThis.PointerEvent) {
      if (e.pointerId !== pointerId) return;
      const bounds = scroller.getBoundingClientRect();
      const inside = e.clientX >= bounds.left && e.clientX <= bounds.right &&
        e.clientY >= bounds.top && e.clientY <= bounds.bottom;
      stop();
      if (active && inside && from !== target) moveTo(key, target);
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      stop();
    }
    cancel.current = stop;
    button.addEventListener("pointermove", move);
    button.addEventListener("pointerup", drop);
    button.addEventListener("pointercancel", stop);
    button.addEventListener("lostpointercapture", stop);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", stop);
  }

  const from = drag ? lines.findIndex(line => line.key === drag.key) : -1;
  const lifted = lines[from];
  const itemStatus = (item: SelectionLine) => {
    const fields = drafts[item.key]?.fields ?? item.fields;
    const state = progress(item);
    const missing = item.status === "missing" && state === "idle";
    const text = item.quoteDisposition === "cancelled" ? "已取消报价" : item.quoteDisposition === "later" ? "暂不报价"
      : missing ? statusNames.missing : progressText[state];
    return <>
      {item.quoteDisposition ? <span className="sel-product-qty">{text}</span> :
      <span className="sel-product-status" data-state={missing ? "missing" : state} data-tip={text}
        title="" aria-label={text} role="img" />}
      <span className="sel-product-qty">{fields.quantity || item.quantity} {fields.unit || item.unit}</span>
    </>;
  };
  const order = [...lines];
  if (pending) {
    const source = order.findIndex(item => item.key === pending.key);
    if (source >= 0) order.splice(pending.index, 0, ...order.splice(source, 1));
  }
  const blocked = disabled || Boolean(pending);
  if (batch) {
    const count = batch.keys.size;
    const toggle = (index: number, range: boolean) => {
      const key = lines[index].key;
      const first = range ? lines.findIndex(row => row.key === anchor.current) : -1;
      const next = new Set(batch.keys);
      const add = !next.has(key);
      const start = first < 0 ? index : first;
      for (let i = Math.min(start, index); i <= Math.max(start, index); i++) {
        if (add) next.add(lines[i].key);
        else next.delete(lines[i].key);
      }
      anchor.current = key;
      batch.setKeys(next);
    };
    return <div className="quote-batch-products" onKeyDown={event => {
      if (event.key === "Escape" && !blocked) {
        event.preventDefault();
        event.stopPropagation();
        batch.close();
      }
    }}>
      <div className="quote-batch-toolbar">
        <div className="quote-batch-heading">
          <Checkbox ref={selectAll} label="全选" aria-label="全选产品" disabled={blocked}
            checked={count === lines.length || (count ? "indeterminate" : false)}
            onCheckedChange={all => {
              anchor.current = null;
              batch.setKeys(new Set(all ? lines.map(row => row.key) : []));
            }} />
          <span role="status" className="sel-muted">已选 {count} 项</span>
          <Button type="button" variant="ghost" size="sm" disabled={blocked} onClick={batch.close}>取消</Button>
        </div>
        <div className="quote-batch-actions">
          <Button type="button" variant="secondary" size="sm" aria-label="批量复制"
            disabled={blocked || !count || Boolean(batch.copyBlock)} onClick={batch.copy}>
            <Copy size={14} aria-hidden />复制
          </Button>
          <Button type="button" variant="secondary" size="sm" aria-label="批量删除"
            disabled={blocked || !count || Boolean(batch.deleteBlock)} onClick={e => batch.remove(e.currentTarget)}>
            <Trash2 size={14} aria-hidden />删除
          </Button>
        </div>
        {batch.copying && <TimedLoad compact label="正在复制产品" />}
        {batch.copyBlock && <p role="status">{batch.copyBlock}</p>}
        {batch.deleteBlock && <p role="status">{batch.deleteBlock}</p>}
      </div>
      <div className="sel-product-list">
        {lines.map((item, index) => <div key={item.key} className="quote-product-row quote-batch-row">
          <Checkbox aria-label={`选择第 ${item.number} 项 ${item.name}`} className="quote-batch-box"
            title={item.name + "\n按住 Shift 连选"} disabled={blocked}
            checked={batch.keys.has(item.key)} onClick={e => toggle(index, e.shiftKey)} />
          <div className="quote-batch-name"><strong>{item.name}</strong>{itemStatus(item)}</div>
        </div>)}
      </div>
    </div>;
  }
  const buttons = order.map((item, index) => {
    return <div key={item.key} className="quote-product-row" data-moving={from === index || undefined}>
      <button type="button" data-product-key={item.key} data-progress={progress(item)}
        aria-pressed={item.key === selected} disabled={blocked}
        title={item.name + (actions ? "\n双击名称或按 F2 重命名" : "") +
          (movable ? "\n长按左键拖动排序，或按 Alt + ↑ / ↓ 调整顺序" : "")}
        aria-keyshortcuts={actions ? movable ? "F2 Alt+ArrowUp Alt+ArrowDown" : "F2" : undefined}
        onPointerDown={event => start(event, item.key, index)}
        onKeyDown={event => {
          if (actions && event.key === "F2") {
            event.preventDefault();
            actions.rename(item);
          } else if (movable && event.altKey && ["ArrowUp", "ArrowDown"].includes(event.key)) {
            event.preventDefault();
            moveTo(item.key, index + (event.key === "ArrowUp" ? -1 : 1));
          }
        }}
        onClick={event => {
          if (event.detail === 0 || (!suppressClick.current && event.detail === 1)) onSelect(item.key);
          suppressClick.current = false;
        }}
        onDoubleClick={event => {
          // Pointer capture during drag detection can retarget the click to the button.
          const rect = event.currentTarget.querySelector("strong")?.getBoundingClientRect();
          if (rect && event.clientY >= rect.top && event.clientY <= rect.bottom &&
            event.clientX >= rect.left && event.clientX <= rect.right) actions?.rename(item);
        }}>
        <strong>{item.name}</strong>
        {itemStatus(item)}
      </button>
      {actions && <QuoteProductMenu item={item} index={index} count={order.length}
        disabled={blocked || Boolean(drag)} actions={actions} move={to => moveTo(item.key, to)} />}
    </div>;
  });
  if (drag && lifted) {
    const slot = drag.index + Number(drag.index >= from);
    buttons.splice(slot, 0, <div key="drop-position" className="quote-product-slot" aria-hidden="true"
      style={{ minBlockSize: drag.height, minInlineSize: drag.width }} />);
  }
  return (
    <div ref={listRef} className="sel-product-list" data-sorting={drag ? true : undefined} aria-busy={pending ? true : undefined}>
      {buttons}
      {lifted && createPortal(
        <div ref={floatingCard} className="quote-product-float" style={{ ...position.current }} aria-hidden="true">
          <strong>{lifted.name}</strong>
          {itemStatus(lifted)}
        </div>,
        document.body,
      )}
    </div>
  );
}

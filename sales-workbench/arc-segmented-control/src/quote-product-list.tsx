import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { statusNames, type SelectionLine, type Specs } from "./selection-api";

export const progressText = { idle: "待配置", editing: "配置中", confirmed: "已确认", error: "保存异常" };
export type ProductProgress = keyof typeof progressText;

type Props = {
  lines: SelectionLine[];
  selected: string;
  disabled: boolean;
  editable: boolean;
  progress: (line: SelectionLine) => ProductProgress;
  drafts: Record<string, {fields: Specs}>;
  onSelect: (key: string) => void;
  onMove: (key: string, index: number) => Promise<void>;
};

type Placement = { key: string; index: number };
type Drag = Placement & { width: number; height: number };
const holdTime = 320;

export function QuoteProductList({ lines, selected, disabled, editable, drafts, progress, onSelect, onMove }: Props) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const [pending, setPending] = useState<Placement | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const before = useRef<Map<HTMLElement, DOMRect> | null>(null);
  const shifts = useRef(new Map<HTMLElement, Animation>());
  const floatingCard = useRef<HTMLDivElement>(null);
  const position = useRef({ left: 0, top: 0, width: 0 });
  const cancel = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);
  const movable = editable && !disabled && !pending && lines.length > 1;
  useEffect(() => () => cancel.current?.(), [movable, lines]);

  function capturePositions() {
    if (!listRef.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    before.current = new Map(Array.from(listRef.current.querySelectorAll<HTMLButtonElement>("[data-product-key]"))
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

  function start(event: PointerEvent<HTMLButtonElement>, key: string, from: number) {
    suppressClick.current = false;
    if (!movable || event.button !== 0 || event.pointerType !== "mouse" || !event.isPrimary) return;
    const button = event.currentTarget;
    const list = button.parentElement!;
    const horizontal = getComputedStyle(list).display === "flex";
    const scroller = horizontal ? list : list.parentElement!;
    const { pointerId, clientX, clientY } = event;
    const origin = button.getBoundingClientRect();
    const offsetX = clientX - origin.left;
    const offsetY = clientY - origin.top;
    position.current = { left: origin.left, top: origin.top, width: origin.width };
    let x = clientX, y = clientY, target = from, active = false, frame = 0;
    const cards = Array.from(list.querySelectorAll<HTMLButtonElement>("[data-product-key]"));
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
        if (card === button) continue;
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
      if (active && inside && from !== target) {
        setPending({ key, index: target });
        void onMove(key, target).finally(() => {
          capturePositions();
          setPending(null);
        });
      }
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
    return <span className="sel-product-status" data-state={state}>
      {item.status === "missing" && state === "idle" ? statusNames.missing : progressText[state]}
      {" · "}{fields.quantity || item.quantity} {fields.unit || item.unit}
    </span>;
  };
  const order = [...lines];
  if (pending) {
    const source = order.findIndex(item => item.key === pending.key);
    if (source >= 0) order.splice(pending.index, 0, ...order.splice(source, 1));
  }
  const buttons = order.map((item, index) => (
        <button key={item.key} type="button" data-product-key={item.key} aria-pressed={item.key === selected} disabled={disabled || Boolean(pending)}
      title={item.name + (movable ? "\n长按左键拖动排序，或按 Alt + ↑ / ↓ 调整顺序" : "")}
          aria-keyshortcuts={movable ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
      data-moving={from === index || undefined} data-progress={progress(item)}
          onPointerDown={event => start(event, item.key, index)}
          onKeyDown={event => {
            if (!movable || !event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
            event.preventDefault();
            const next = index + (event.key === "ArrowUp" ? -1 : 1);
            if (next >= 0 && next < lines.length) void onMove(item.key, next);
          }}
          onClick={event => {
            if (event.detail === 0 || !suppressClick.current) onSelect(item.key);
            suppressClick.current = false;
          }}>
          <strong>{item.name}</strong>
      {itemStatus(item)}
        </button>
  ));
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

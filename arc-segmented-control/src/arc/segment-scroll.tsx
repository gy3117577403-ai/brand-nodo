import { useCallback, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode, type RefObject } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import styles from "./segment-scroll.module.css";
import "./workbench-segments.css";

type Props = Omit<ComponentPropsWithoutRef<"div">, "children"> & {
  active: string;
  variant?: "workbench";
  children: (ref: RefObject<HTMLDivElement | null>) => ReactNode;
};

export function SegmentScroll({ active, variant, children, className, ...props }: Props) {
  const reduced = useReducedMotion();
  const shell = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ overflow: false, left: false, right: false });
  const update = useCallback(() => {
    const frame = shell.current;
    const scroll = viewport.current;
    if (!frame || !scroll) return;
    const max = Math.max(0, scroll.scrollWidth - scroll.clientWidth);
    const next = { overflow: max > 1, left: scroll.scrollLeft > 1, right: scroll.scrollLeft < max - 1 };
    setEdges(previous => previous.overflow === next.overflow && previous.left === next.left && previous.right === next.right ? previous : next);
  }, []);
  const reveal = useCallback((item: HTMLElement | null) => {
    const scroll = viewport.current;
    if (!scroll || !item) return;
    const frame = scroll.getBoundingClientRect();
    const bounds = item.getBoundingClientRect();
    const max = Math.max(0, scroll.scrollWidth - scroll.clientWidth);
    const left = frame.left + (scroll.scrollLeft > 1 ? 34 : 0);
    const right = frame.right - (scroll.scrollLeft < max - 1 ? 34 : 0);
    const delta = bounds.left < left ? bounds.left - left : bounds.right > right ? bounds.right - right : 0;
    if (delta) scroll.scrollBy({ left: delta, behavior: reduced ? "instant" : "smooth" });
  }, [reduced]);

  useLayoutEffect(() => {
    const frame = shell.current, scroll = viewport.current, content = list.current;
    if (!frame || !scroll || !content) return;
    const observer = new ResizeObserver(update);
    observer.observe(frame);
    observer.observe(scroll);
    observer.observe(content);
    scroll.addEventListener("scroll", update, { passive: true });
    update();
    return () => { observer.disconnect(); scroll.removeEventListener("scroll", update); };
  }, [update]);
  useLayoutEffect(() => {
    if (active) reveal(list.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(active)}"]`) ?? null);
  }, [active, reveal]);

  const step = (direction: number) => viewport.current?.scrollBy({
    left: direction * (viewport.current?.clientWidth ?? 0) * .75,
    behavior: reduced ? "instant" : "smooth",
  });
  return <div {...props} ref={shell} className={[styles.shell, className].filter(Boolean).join(" ")} data-segment-style={variant}
    data-overflow={edges.overflow} data-left={edges.left} data-right={edges.right}
    onPointerDownCapture={event => { if (variant) event.currentTarget.setAttribute("data-segment-pointer", ""); }}
    onKeyDownCapture={event => event.currentTarget.removeAttribute("data-segment-pointer")}
    onBlurCapture={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.removeAttribute("data-segment-pointer");
    }}>
    {edges.overflow && <button type="button" className={`${styles.scrollButton} ${styles.scrollLeft}`} aria-label="向左查看更多选项"
      disabled={!edges.left} onClick={() => step(-1)}><ChevronLeft size={17} aria-hidden="true"/></button>}
    <motion.div ref={viewport} layoutScroll className={styles.viewport} onFocusCapture={event => {
      if (event.target instanceof HTMLElement && event.target.hasAttribute("data-value")) reveal(event.target);
    }}>{children(list)}</motion.div>
    {edges.overflow && <button type="button" className={`${styles.scrollButton} ${styles.scrollRight}`} aria-label="向右查看更多选项"
      disabled={!edges.right} onClick={() => step(1)}><ChevronRight size={17} aria-hidden="true"/></button>}
  </div>;
}

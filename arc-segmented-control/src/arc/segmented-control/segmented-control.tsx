"use client";

import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { motionTokens } from "../lib/motion-tokens";
import { SegmentScroll } from "../segment-scroll";
import stripStyles from "../segment-scroll.module.css";
import styles from "./segmented-control.module.css";

export interface Segment {
  value: string;
  label: string;
  /** Optional content after the label, such as a badge. */
  accessory?: ReactNode;
  disabled?: boolean;
  title?: string;
}
export interface SegmentedControlProps {
  options: Segment[];
  value: string;
  onValueChange: (value: string) => void;
  label?: string;
  controls?: string;
  /** Called when the pointer or focus reaches an option, before it is chosen. Use it to start loading what that option shows. */
  onOptionIntent?: (value: string) => void;
  /** Stretch to the container's width and share it equally between the segments, like an iOS segmented control on a phone. */
  fullWidth?: boolean;
  className?: string;
  variant?: "workbench";
}

export default function SegmentedControl({ options, value, onValueChange, label, controls, onOptionIntent, fullWidth, className, variant }: SegmentedControlProps) {
  const id = useId();
  const reduced = useReducedMotion();
  const track = useRef<HTMLDivElement>(null);

  // When the options are wider than the container, the track scrolls inside itself. Edges fade only on the side with more to see.
  useLayoutEffect(() => {
    const node = track.current;
    if (variant || !node) return;
    const edges = () => {
      const rest = node.scrollWidth - node.clientWidth - node.scrollLeft;
      node.toggleAttribute("data-fade-start", node.scrollLeft > 1);
      node.toggleAttribute("data-fade-end", rest > 1);
    };
    edges();
    node.addEventListener("scroll", edges, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(edges);
    observer?.observe(node);
    return () => { node.removeEventListener("scroll", edges); observer?.disconnect(); };
  }, [options.length, variant]);

  // The selected option is always scrolled fully into view, with a little room so it clears the fade.
  const first = useRef(true);
  useEffect(() => {
    if (variant) return;
    const node = track.current;
    const button = node?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!node || !button || node.scrollWidth <= node.clientWidth) { first.current = false; return; }
    const room = 20, start = button.offsetLeft - room, end = button.offsetLeft + button.offsetWidth + room - node.clientWidth;
    const left = node.scrollLeft > start ? start : node.scrollLeft < end ? end : node.scrollLeft;
    if (left !== node.scrollLeft) node.scrollTo({ left: Math.max(0, left), behavior: first.current || reduced ? "auto" : "smooth" });
    first.current = false;
  }, [value, reduced, variant]);

  // Arrow keys, Home and End move the selection like a tab list; only the selected option is a tab stop.
  const enabled = options.filter(option => !option.disabled);
  const selectedIndex = Math.max(0, enabled.findIndex(option => option.value === value));
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const last = enabled.length - 1;
    const direction = event.key === "ArrowRight" || (!variant && event.key === "ArrowDown") ? 1
      : event.key === "ArrowLeft" || (!variant && event.key === "ArrowUp") ? -1 : 0;
    const target = direction && enabled.length ? (selectedIndex + direction + enabled.length) % enabled.length
        : event.key === "Home" ? 0 : event.key === "End" ? last : -1;
    const next = enabled[target];
    if (!next) return;
    event.preventDefault();
    if (next.value !== value) onValueChange(next.value);
    track.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(next.value)}"]`)?.focus({ preventScroll: true });
  };

  const buttons = options.map(option => <button key={option.value} id={`${id}-${option.value}`} className={styles.button} type="button"
    data-value={option.value} aria-pressed={value === option.value} aria-controls={controls} disabled={option.disabled}
    title={option.title} tabIndex={option.value === enabled[selectedIndex]?.value ? 0 : -1}
    onClick={() => { if (!variant || option.value !== value) onValueChange(option.value); }} onKeyDown={onKeyDown}
    onPointerEnter={!option.disabled && onOptionIntent ? () => onOptionIntent(option.value) : undefined}
    onFocus={onOptionIntent ? () => onOptionIntent(option.value) : undefined}>
    {value === option.value && <motion.span className={styles.selection} layoutId="selection" layoutDependency={value} transition={reduced ? { duration: 0 } : motionTokens.spring.morph} aria-hidden="true" />}
    <span className={styles.label}>{option.label}{option.accessory}</span>
  </button>);

  if (variant) return <LayoutGroup id={id}>
    <SegmentScroll active={value} variant={variant} className={className} role="group" aria-label={label} data-full-width={fullWidth || undefined}>
      {list => <div ref={node => { list.current = track.current = node; }} className={stripStyles.list}>{buttons}</div>}
    </SegmentScroll>
  </LayoutGroup>;

  return <div className={`${styles.root} ${className ?? ""}`} role="group" aria-label={label} data-full-width={fullWidth || undefined}>
    <LayoutGroup id={id}><motion.div ref={track} layoutScroll className={styles.track}>{buttons}</motion.div></LayoutGroup>
  </div>;
}

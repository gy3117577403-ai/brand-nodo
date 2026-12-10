import { Hand, Maximize, Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Button } from "./arc/button/button";
import { dimensionsOf, profilePath, type Bounds, type Outline, type Point } from "./engineering-hole-placement";

export function HoleOutline({ shape, point, state, holeId, reverseU }: {
  shape: Outline; point: Point; state: string; holeId?: string; reverseU?: boolean;
}) {
  const [width, height] = dimensionsOf(shape);
  const radius = shape.type === "slot" ? Math.min(width, height) / 2 : 0;
  const attributes = { className: "eng-import-outline", "data-state": state, "data-hole-id": holeId, vectorEffect: "non-scaling-stroke" };
  if (shape.type === "profile" && shape.contour?.length) {
    return <path {...attributes} d={profilePath(shape.contour, point, reverseU)} />;
  }
  return shape.type === "circle"
    ? <circle {...attributes} cx={point.x} cy={-point.y} r={width / 2} />
    : <rect {...attributes} x={point.x - width / 2} y={-point.y - height / 2} width={width} height={height} rx={radius} />;
}

export function ImportMarker({ point, state, size }: { point: Point; state: string; size: number }) {
  return <path className="eng-import-marker" data-state={state} vectorEffect="non-scaling-stroke"
    d={`M ${point.x - size} ${-point.y} h ${2 * size} M ${point.x} ${-point.y - size} v ${2 * size}`} />;
}

const boxBetween = (a: Point, b: Point): Bounds => ({
  left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), bottom: Math.min(a.y, b.y), top: Math.max(a.y, b.y),
});
const project = (event: { clientX: number; clientY: number }, inverse: DOMMatrix) => {
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
  return { x: point.x, y: -point.y };
};

type Drag = { pointer: number; inverse: DOMMatrix; from: Point; shift: Point; client: Point; pan: boolean };
const fittedView = { zoom: 1, shift: { x: 0, y: 0 } };
const scaledZoom = (zoom: number, multiplier: number) => Math.max(.5, Math.min(20, zoom * multiplier));

export function HoleCanvas({ label, bounds, children, onPoint, onBox, onHover, focusArea, pending, fitText, wheelZoom,
  labeledControls, onKeyDown, boxMode, pickWhilePanning }: {
  label: string;
  bounds: Bounds;
  children: ReactNode;
  onPoint?: (point: Point, radius: number) => void;
  onBox?: (bounds: Bounds) => void;
  onHover?: (point: Point | null, radius: number) => void;
  focusArea?: Bounds | null;
  pending?: boolean;
  fitText?: string;
  wheelZoom?: boolean | "pointer";
  labeledControls?: boolean;
  onKeyDown?: (event: KeyboardEvent<SVGSVGElement>) => void;
  boxMode?: boolean;
  pickWhilePanning?: boolean;
}) {
  const [{ zoom, shift }, setView] = useState(fittedView);
  const [pan, setPan] = useState(false);
  const hand = pan && !boxMode;
  const [box, setBox] = useState<Bounds | null>(null);
  const drag = useRef<Drag | null>(null);
  const canvas = useRef<SVGSVGElement>(null);
  const centerX = (bounds.left + bounds.right) / 2;
  const centerY = (bounds.top + bounds.bottom) / 2;
  useEffect(() => {
    const element = canvas.current;
    if (!wheelZoom || !element) return;
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      if (drag.current) return;
      const matrix = wheelZoom === "pointer" ? element?.getScreenCTM() : null;
      const anchor = matrix ? project(event, matrix.inverse()) : null;
      const scale = event.deltaMode === 0 ? event.deltaY : event.deltaY * 16;
      setView(view => {
        const nextZoom = scaledZoom(view.zoom, Math.exp(-scale * .002));
        if (nextZoom === view.zoom) return view;
        if (!anchor) return { ...view, zoom: nextZoom };
        const factor = 1 - view.zoom / nextZoom;
        // Keep the CAD point under the pointer still while the view changes scale.
        return { zoom: nextZoom, shift: {
          x: view.shift.x + (anchor.x - centerX - view.shift.x) * factor,
          y: view.shift.y + (anchor.y - centerY - view.shift.y) * factor,
        } };
      });
    }
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [wheelZoom, centerX, centerY]);
  const width = Math.max(1, bounds.right - bounds.left);
  const height = Math.max(1, bounds.top - bounds.bottom);
  const padding = Math.max(width, height) * .07;
  useEffect(() => {
    if (!focusArea) return;
    const localWidth = Math.max(1, focusArea.right - focusArea.left);
    const localHeight = Math.max(1, focusArea.top - focusArea.bottom);
    const localPadding = Math.max(localWidth, localHeight) * .12;
    setView({ zoom: scaledZoom(1, Math.min((width + padding * 2) / (localWidth + localPadding * 2),
      (height + padding * 2) / (localHeight + localPadding * 2))), shift: {
      x: (focusArea.left + focusArea.right) / 2 - centerX, y: (focusArea.bottom + focusArea.top) / 2 - centerY,
    } });
    setPan(false);
  }, [focusArea, width, height, padding, centerX, centerY]);
  const w = (width + 2 * padding) / zoom;
  const h = (height + 2 * padding) / zoom;
  const x = centerX + shift.x - w / 2;
  const y = -centerY - shift.y - h / 2;
  const changed = (event: PointerEvent<SVGSVGElement>, active: Drag) =>
    Math.hypot(event.clientX - active.client.x, event.clientY - active.client.y) >= 5;

  function pointerDown(event: PointerEvent<SVGSVGElement>) {
    if (drag.current || (event.button !== 0 && event.button !== 1)) return;
    if (event.button === 1) event.preventDefault();
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const inverse = matrix.inverse();
    drag.current = { pointer: event.pointerId, inverse, from: project(event, inverse), shift, client: { x: event.clientX, y: event.clientY },
      pan: hand || event.button === 1 };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function pointerMove(event: PointerEvent<SVGSVGElement>) {
    const active = drag.current;
    if (!active && !hand && onHover) {
      const inverse = event.currentTarget.getScreenCTM()?.inverse();
      if (inverse) onHover(project(event, inverse), Math.hypot(inverse.a, inverse.b) * 12);
      return;
    }
    if (active?.pointer !== event.pointerId || !changed(event, active)) return;
    const at = project(event, active.inverse);
    if (active.pan) {
      setView(view => ({ ...view, shift: { x: active.shift.x + active.from.x - at.x, y: active.shift.y + active.from.y - at.y } }));
    } else if (onBox) setBox(boxBetween(active.from, at));
  }

  function pointerUp(event: PointerEvent<SVGSVGElement>) {
    const active = drag.current;
    if (active?.pointer !== event.pointerId) return;
    drag.current = null;
    setBox(null);
    if (active.pan && (!pickWhilePanning || event.button !== 0 || changed(event, active))) return;
    const at = project(event, active.inverse);
    if (changed(event, active) && onBox) onBox(boxBetween(active.from, at));
    else if (!changed(event, active) && onPoint) onPoint(at, Math.hypot(active.inverse.a, active.inverse.b) * 12);
  }

  function cancelDrag(event: PointerEvent<SVGSVGElement>) {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    setBox(null);
  }

  return <div className="eng-import-canvas" role="region" aria-label={label}>
    <svg ref={canvas} viewBox={`${x} ${y} ${w} ${h}`} aria-hidden={!onKeyDown}
      tabIndex={onKeyDown ? 0 : undefined} aria-label={onKeyDown ? label : undefined} onKeyDown={onKeyDown} data-pan={hand || undefined}
      data-pick={pending || Boolean(onPoint) || undefined} onPointerDown={pointerDown}
      onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag}
      onPointerLeave={() => onHover?.(null, 0)}>
      {children}
      {box && <rect className="eng-import-box" x={box.left} y={-box.top} vectorEffect="non-scaling-stroke"
        width={box.right - box.left} height={box.top - box.bottom} />}
    </svg>
    <div className="eng-import-canvas-tools" data-labeled={labeledControls || undefined}>
      <Button size="sm" type="button" variant="secondary" aria-label={label + "平移"} aria-pressed={hand}
        disabled={boxMode} title={hand ? "退出平移" : "拖动画布"} onClick={() => { onHover?.(null, 0); setPan(value => !value); }}>
        <Hand size={14} aria-hidden="true" />{labeledControls && "平移"}
      </Button>
      <Button size="sm" type="button" variant="secondary" aria-label={label + "缩小"} disabled={zoom <= .5}
        title="缩小" onClick={() => setView(view => ({ ...view, zoom: scaledZoom(view.zoom, 1 / 1.5) }))}><Minus size={15} aria-hidden="true" /></Button>
      {labeledControls && <span className="eng-import-zoom-level" aria-label="缩放比例">{Math.round(zoom * 100)}%</span>}
      <Button size="sm" type="button" variant="secondary" aria-label={label + "放大"} disabled={zoom >= 20}
        title="放大" onClick={() => setView(view => ({ ...view, zoom: scaledZoom(view.zoom, 1.5) }))}><Plus size={15} aria-hidden="true" /></Button>
      <Button size="sm" type="button" variant="secondary" aria-label={fitText ?? label + "适应画布"}
        title={fitText ?? "适应画布"} onClick={() => { setView(fittedView); setPan(false); }}>
        <Maximize size={14} aria-hidden="true" />{fitText}
      </Button>
    </div>
  </div>;
}

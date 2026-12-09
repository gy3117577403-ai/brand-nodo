import { Hand, Maximize, Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Button } from "./arc/button/button";
import { dimensionsOf, type Bounds, type Outline, type Point } from "./engineering-hole-placement";

export function HoleOutline({ shape, point, state, holeId }: { shape: Outline; point: Point; state: string; holeId?: string }) {
  const [width, height] = dimensionsOf(shape);
  const radius = shape.type === "slot" ? Math.min(width, height) / 2 : 0;
  const attributes = { className: "eng-import-outline", "data-state": state, "data-hole-id": holeId, vectorEffect: "non-scaling-stroke" };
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
const project = (event: PointerEvent<SVGSVGElement>, inverse: DOMMatrix) => {
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
  return { x: point.x, y: -point.y };
};

type Drag = { inverse: DOMMatrix; from: Point; shift: Point; client: Point; pan: boolean };

export function HoleCanvas({ label, bounds, children, onPoint, onBox, pending, fitText, wheelZoom, onKeyDown }: {
  label: string;
  bounds: Bounds;
  children: ReactNode;
  onPoint?: (point: Point, radius: number) => void;
  onBox?: (bounds: Bounds) => void;
  pending?: boolean;
  fitText?: string;
  wheelZoom?: boolean;
  onKeyDown?: (event: KeyboardEvent<SVGSVGElement>) => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [shift, setShift] = useState<Point>({ x: 0, y: 0 });
  const [pan, setPan] = useState(false);
  const [box, setBox] = useState<Bounds | null>(null);
  const drag = useRef<Drag | null>(null);
  const canvas = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!wheelZoom || !element) return;
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const scale = event.deltaMode === 0 ? event.deltaY : event.deltaY * 16;
      setZoom(value => Math.max(.5, Math.min(20, value * Math.exp(-scale * .002))));
    }
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [wheelZoom]);
  const width = Math.max(1, bounds.right - bounds.left);
  const height = Math.max(1, bounds.top - bounds.bottom);
  const padding = Math.max(width, height) * .07;
  const w = (width + 2 * padding) / zoom;
  const h = (height + 2 * padding) / zoom;
  const x = (bounds.left + bounds.right) / 2 + shift.x - w / 2;
  const y = -(bounds.top + bounds.bottom) / 2 - shift.y - h / 2;
  const changed = (event: PointerEvent<SVGSVGElement>, active: Drag) =>
    Math.hypot(event.clientX - active.client.x, event.clientY - active.client.y) >= 5;

  function pointerDown(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0 && event.button !== 1) return;
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const inverse = matrix.inverse();
    drag.current = { inverse, from: project(event, inverse), shift, client: { x: event.clientX, y: event.clientY },
      pan: pan || event.button === 1 };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function pointerMove(event: PointerEvent<SVGSVGElement>) {
    const active = drag.current;
    if (!active || !changed(event, active)) return;
    const at = project(event, active.inverse);
    if (active.pan) {
      setShift({ x: active.shift.x + active.from.x - at.x, y: active.shift.y + active.from.y - at.y });
    } else if (onBox) setBox(boxBetween(active.from, at));
  }

  function pointerUp(event: PointerEvent<SVGSVGElement>) {
    const active = drag.current;
    drag.current = null;
    setBox(null);
    if (!active || active.pan) return;
    const at = project(event, active.inverse);
    if (changed(event, active) && onBox) onBox(boxBetween(active.from, at));
    else if (!changed(event, active) && onPoint) onPoint(at, Math.hypot(active.inverse.a, active.inverse.b) * 12);
  }

  return <div className="eng-import-canvas" role="region" aria-label={label}>
    <svg ref={canvas} viewBox={`${x} ${y} ${w} ${h}`} aria-hidden={!onKeyDown}
      tabIndex={onKeyDown ? 0 : undefined} aria-label={onKeyDown ? label : undefined} onKeyDown={onKeyDown} data-pan={pan || undefined}
      data-pick={pending || Boolean(onPoint) || undefined} onPointerDown={pointerDown}
      onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={() => { drag.current = null; setBox(null); }}>
      {children}
      {box && <rect className="eng-import-box" x={box.left} y={-box.top} vectorEffect="non-scaling-stroke"
        width={box.right - box.left} height={box.top - box.bottom} />}
    </svg>
    <div className="eng-import-canvas-tools">
      <Button size="sm" type="button" variant="secondary" aria-label={label + "平移"} aria-pressed={pan}
        onClick={() => setPan(value => !value)}><Hand size={14} aria-hidden="true" /></Button>
      <Button size="sm" type="button" variant="secondary" aria-label={label + "缩小"} disabled={zoom <= .5}
        onClick={() => setZoom(value => Math.max(.5, value / 1.5))}><Minus size={15} aria-hidden="true" /></Button>
      <Button size="sm" type="button" variant="secondary" aria-label={label + "放大"} disabled={zoom >= 20}
        onClick={() => setZoom(value => Math.min(20, value * 1.5))}><Plus size={15} aria-hidden="true" /></Button>
      <Button size="sm" type="button" variant="secondary" aria-label={fitText ?? label + "适应画布"}
        onClick={() => { setZoom(1); setShift({ x: 0, y: 0 }); setPan(false); }}>
        <Maximize size={14} aria-hidden="true" />{fitText}
      </Button>
    </div>
  </div>;
}

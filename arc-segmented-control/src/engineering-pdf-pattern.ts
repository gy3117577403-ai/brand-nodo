export type Cut = { x: number; y: number; width: number; height: number; type: "circle" | "rectangle" };

// Materialise the calibrated pattern in millimetres. No cabinet dimensions are
// accepted here. Translation and rotation happen only in the placement editor.
export function dxf(holes: Cut[], origin?: { page:number; rotation:number; x:number; y:number }) {
  const text: (string | number)[] = [0,"SECTION",2,"HEADER",9,"$ACADVER",1,"AC1015",9,"$INSUNITS",70,4,
    0,"ENDSEC",0,"SECTION",2,"ENTITIES"];
  // Keep equal patterns on different areas of one sheet from sharing a fixed datum.
  if (origin) text.push(999, "NODO " + [origin.page,origin.rotation,origin.x.toFixed(5),origin.y.toFixed(5)].join(" "));
  let handle = 256;
  const mm = (n: number) => Number(n.toFixed(6));
  for (const {x, y, width, height, type} of holes) {
    text.push(0, type === "circle" ? "CIRCLE" : "LWPOLYLINE", 5,(handle++).toString(16).toUpperCase(),
      100,"AcDbEntity",8,"0");
    if (type === "circle") text.push(100,"AcDbCircle",10,mm(x),20,mm(y),30,0,40,mm(width/2));
    else {
      text.push(100,"AcDbPolyline",90,4,70,1);
      for (const [i,j] of [[-1,-1],[1,-1],[1,1],[-1,1]]) text.push(10,mm(x+i*width/2),20,mm(y+j*height/2));
    }
  }
  return [...text,0,"ENDSEC",0,"EOF",""].join("\r\n");
}

export function patternGroups(paths: Cut[]) {
  const groups: Cut[][] = [];
  for (const p of paths) {
    const group = groups.find(([q]) => p.type === q.type &&
      Math.abs(p.width/q.width - 1) < .045 && Math.abs(p.height/q.height - 1) < .045);
    if (group) group.push(p);
    else groups.push([p]);
  }
  return groups.sort((a,b) => b.length - a.length);
}

// Keep irregular pitches and vacant positions. Only place centres in the
// same row/column if their coordinates coincide within PDF stroke precision.
export function gridFor(cuts: Cut[]) {
  function axis(key: "x" | "y", size: "width" | "height") {
    const sorted = cuts.map((cut,i) => ({v: cut[key], i})).sort((a,b) => a.v-b.v);
    const index: number[] = [], coords: number[] = [];
    for (const {v,i} of sorted) {
      if (!coords.length || v-coords[coords.length-1] > cuts[i][size]*.025) coords.push(v);
      index[i] = coords.length-1;
    }
    return { index, coords, gaps: coords.slice(1).map((v,i) => v-coords[i]) };
  }
  const x = axis("x","width"), y = axis("y","height");
  const row = cuts.map((_,i) => i).filter(i => !y.index[i]).sort((a,b) => x.index[a]-x.index[b]);
  const a = row[0] ?? 0, b = row.length > 1 ? row[row.length-1] : y.index.indexOf(y.coords.length-1);
  return {x, y, a, b};
}

type Grid = ReturnType<typeof gridFor>;
export function solvePattern(cuts: Cut[], grid: Grid, a: number, b: number,
  spec: { width: string; height: string; distance: string; columns: string; rows: string }) {
  const {x,y} = grid;
  const width = Number(spec.width), height = cuts[0]?.type === "circle" ? width : Number(spec.height);
  const distance = Number(spec.distance);
  const valid = (n: number) => Number.isFinite(n) && n >= .001 && n < 100000;
  const pitch = (xs: number[], ys: number[]) => Math.hypot(xs[x.index[b]]-xs[x.index[a]],ys[y.index[b]]-ys[y.index[a]]);
  const scale = cuts.length < 2 ? 1 : distance / pitch(x.coords, y.coords);
  const ready = cuts.length === 1 || valid(distance) && a !== b && isFinite(scale);
  const suggest = (axis: Grid["x"]) => ready ? axis.gaps.map(v => +((v*scale).toFixed(3))) : [];
  const columns = suggest(x), rows = suggest(y);
  function positions(input: string, expected: number[]) {
    let gaps = input.trim() ? input.trim().split(/[\s,，、]+/).map(Number) : expected;
    if (gaps.length === 1 && expected.length > 1) gaps = Array(expected.length).fill(gaps[0]);
    if (gaps.length !== expected.length || !gaps.every(valid)) return;
    const positions = [0];
    for (const gap of gaps) positions.push(positions[positions.length-1] + gap);
    return positions;
  }
  const xs = positions(spec.columns,columns), ys = positions(spec.rows,rows);
  const error = !cuts.length ? "请选择完整孔位" : !ready ? "请按图纸填写 A、B 两孔中心距" :
    !valid(width) || !valid(height) ? "请按图纸填写开孔尺寸" :
    !xs || !ys ? "填写一个等距值，或依次填写各段孔距" :
    cuts.length > 1 && Math.abs(pitch(xs,ys)-distance) > .01 ? "孔距合计与 A、B 中心距不符" : "";
  const holes = error || !xs || !ys ? [] : cuts.map((c,i) => ({
    type: c.type, width, height, x: xs[x.index[i]], y: -ys[y.index[i]]
  }));
  return {error, columns, rows, holes};
}

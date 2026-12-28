import type { PDFPageProxy } from "pdfjs-dist";

type Bounds = { x:number; y:number; width:number; height:number };
type HolePath = Bounds & { type:"circle"|"rectangle" };
type Point = { x:number; y:number };
type Matrix = ArrayLike<number>;

// PDF.js 6.5 OPS and packed DrawOPS. The reader loads PDF.js lazily from the
// office assets, so this module deliberately has no second runtime import.
const op = { dash:6, save:10, restore:11, transform:12, stroke:20, closeStroke:21,
  beginForm:74, endForm:75, path:91 };
const draw = { move:0, line:1, cubic:2, close:4 };

function compose(a: Matrix, b: Matrix): number[] {
  return [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1],
    a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3],
    a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]];
}

function circle(nodes: Point[]): HolePath | undefined {
  // A closed stroke from four quarter-circle Beziers. Leader lines, glyphs
  // and centre marks are separate paths, even when they touch the circle.
  const first=nodes[0], last=nodes[12];
  if (Math.hypot(first.x-last.x, first.y-last.y)>.01) return;
  const x=(first.x+nodes[6].x)/2, y=(first.y+nodes[6].y)/2;
  const radius=(Math.hypot(first.x-nodes[6].x, first.y-nodes[6].y)+
    Math.hypot(nodes[3].x-nodes[9].x, nodes[3].y-nodes[9].y))/4;
  if (!(radius>.15)) return;
  let direction=0;
  for (let i=0;i<12;i+=3) {
    const a=nodes[i], b=nodes[i+1], c=nodes[i+2], d=nodes[i+3];
    const cross=((a.x-x)*(d.y-y)-(a.y-y)*(d.x-x))/(radius*radius);
    if (Math.abs(cross)<.90 || (direction && direction*cross<0)) return;
    direction=cross;
    for (const t of [0,.25,.5,.75]) {
      const s=1-t;
      const at=(axis:"x"|"y")=>s**3*a[axis]+3*s*s*t*b[axis]+3*s*t*t*c[axis]+t**3*d[axis];
      if (Math.abs(Math.hypot(at("x")-x,at("y")-y)-radius)>.055*radius) return;
    }
  }
  return { type:"circle", x,y,width:radius*2,height:radius*2 };
}

/** Only closed strokes fully inside the crop. Coordinates are relative to
 * the visual crop, not the PDF media box. The caller calibrates in mm. */
export async function pdfPaths(page: PDFPageProxy, rotation:0|90|180|270, region:Bounds): Promise<HolePath[]> {
  const view=page.getViewport({scale:1, rotation:(page.rotate+rotation)%360});
  const ox=view.width*region.x, oy=view.height*region.y;
  const width=region.width*view.width, height=region.height*view.height;
  if (!(width>0 && height>0)) return [];
  const {fnArray, argsArray}=await page.getOperatorList({annotationMode:0});
  const results=new Map<string,HolePath>();
  const inside=(x:number,y:number)=>x>0 && x<width && y>0 && y<height;
  const quant=(v:number)=>Math.round(v*100);
  const emit=(hole:HolePath)=>{
    const {x,y,width:w,height:h,type}=hole;
    if (!inside(x-w/2,y-h/2)||!inside(x+w/2,y+h/2)) return;
    const key=[type,...[x,y,w,h].map(quant)].join(":");
    results.set(key,{type, x:x/width, y:y/height, width:w/width, height:h/height});
  };
  // CAD writers often stroke the four sides separately. Match only complete
  // coincident endpoints, never arbitrary intersections of dimension lines.
  const horizontal=new Map<string,{left:Point;end:number}>(), vertical=new Map<string,Point>();
  // Stroked dimensions such as 3 × □92 may look exactly like another hole.
  // Identify the adjoining multiplication glyph by two crossing diagonals.
  const diagonals=new Map<string,number>(), crosses:HolePath[]=[];
  function line(a:Point,b:Point) {
    const dx=b.x-a.x,dy=b.y-a.y;
    if (Math.min(Math.abs(dx),Math.abs(dy))>.25) {
      const x=(a.x+b.x)/2,y=(a.y+b.y)/2,w=Math.abs(dx),h=Math.abs(dy);
      const key=[x,y,w,h].map(quant).join(":");
      if ((diagonals.get(key)??0)*dx*dy<0) crosses.push({x,y,width:w,height:h,type:"rectangle"});
      else diagonals.set(key,dx*dy);
      return;
    }
    if (!inside(a.x,a.y) || !inside(b.x,b.y)) return;
    if (Math.abs(a.y-b.y)<.001 && Math.abs(a.x-b.x)>.3) {
      const [l,r]=a.x<b.x?[a,b]:[b,a];
      horizontal.set([l.x,l.y,r.x].map(quant).join(":"),{left:l,end:r.x});
    }
    if (Math.abs(a.x-b.x)<.001 && Math.abs(a.y-b.y)>.3) {
      const [top,bottom]=a.y<b.y?[a,b]:[b,a];
      vertical.set([top.x,top.y,bottom.y].map(quant).join(":"),bottom);
    }
  }
  let matrix:Matrix=view.transform, dashed=false;
  const stack:{matrix:Matrix; dashed:boolean}[]=[];
  for (let i=0;i<fnArray.length;i++) {
    const id=fnArray[i], args=argsArray[i];
    if (id===op.save || id===op.beginForm) {
      stack.push({matrix,dashed});
      if (id===op.beginForm && args?.[0]?.length===6) matrix=compose(matrix,args[0]);
    } else if (id===op.restore || id===op.endForm) {
      const saved=stack.pop();
      if (saved) ({matrix,dashed}=saved);
    } else if (id===op.transform) matrix=compose(matrix,args);
    else if (id===op.dash) dashed=!!args[0]?.length;
    else if (id===op.path && !dashed && (args[0]===op.stroke || args[0]===op.closeStroke)) {
      const code:ArrayLike<number>|undefined=args[1]?.[0];
      if (!code || code[0]!==draw.move || code.length>32) continue;
      const point=(index:number)=>({
        x:code[index]*matrix[0]+code[index+1]*matrix[2]+matrix[4]-ox,
        y:code[index]*matrix[1]+code[index+1]*matrix[3]+matrix[5]-oy,
      });
      const close=code[code.length-1]===draw.close && [10,13,16,32].includes(code.length);
      const len=code.length-(close?1:0);
      if (len===31 && [3,10,17,24].every(j=>code[j]===draw.cubic)) {
        const nodes=[point(1)];
        for(let j=4;j<31;j+=7) nodes.push(point(j),point(j+2),point(j+4));
        const candidate=circle(nodes);
        if (candidate) emit(candidate);
      } else if ([6,12,15].includes(len)) {
        const nodes=[point(1)];
        for(let j=3;j<len && code[j]===draw.line;j+=3) nodes.push(point(j+1));
        if (nodes.length*3!==len) continue;
        if (close || args[0]===op.closeStroke) nodes.push(nodes[0]);
        for(let k=1;k<nodes.length;k++) line(nodes[k-1],nodes[k]);
      }
    }
  }
  const downs=new Map<string,Point[]>();
  for(const [key,p] of vertical) {
    const corner=key.slice(0,key.lastIndexOf(":"));
    if (!downs.has(corner)) downs.set(corner,[]);
    downs.get(corner)!.push(p);
  }
  for(const [key,{left,end:rx}] of horizontal) {
    const [x,y,right]=key.split(":");
    const sides=downs.get(x+":"+y);
    if (!sides || sides.length>32) continue;
    for(const bottom of sides) {
      const end=quant(bottom.y);
      if (!vertical.has([right,y,end].join(":")) || !horizontal.has([x,end,right].join(":"))) continue;
      const w=rx-left.x,h=bottom.y-left.y;
      const cx=left.x+w/2, cy=left.y+h/2;
      if (Math.abs(w-h)<.05*w && crosses.some(c=>{
        const dx=Math.abs(cx-c.x)/w, dy=Math.abs(cy-c.y)/h;
        const near=(e:number)=>e>.72&&e<1.32;
        return (dx<.08 && near(dy) && Math.abs(c.width/w-1)<.1) ||
          (dy<.08 && near(dx) && Math.abs(c.height/h-1)<.1);
      })) continue;
      emit({ type:"rectangle", x:cx,y:cy,width:w,height:h });
    }
  }
  return [...results.values()].sort((a,b)=>a.y-b.y || a.x-b.x);
}

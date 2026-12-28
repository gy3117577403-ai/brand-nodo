import assert from "node:assert/strict";
import { test } from "node:test";
import { dxf, gridFor, patternGroups, solvePattern } from "../arc-segmented-control/src/engineering-pdf-pattern.ts";
import { pdfPaths } from "../arc-segmented-control/src/engineering-pdf-paths.ts";

const circle = (x, y=0) => ({ type:"circle", x,y, width:22.5, height:22.5 });
const spec = { width:"22.5", height:"", distance:"400", columns:"80", rows:"80" };
const solve = (points,attrs = {}) => {
  const grid = gridFor(points);
  return solvePattern(points,grid,grid.a,grid.b,{...spec,...attrs});
};

test("保留不等距孔组，标注中心距不能被等距输入覆盖", () => {
  const x = [0,80,160,240,320,400,520,600,680];
  const points = x.map((v,i)=>circle(v + i%3 * .14));
  assert.equal(solve(points,{distance:"680",rows:""}).holes.length,0);
  const result = solve(points,{distance:"680",columns:"80 80 80 80 80 120 80 80",rows:""});
  assert.deepEqual(result.holes.map(h=>h.x),x);
  assert.equal(result.holes.length,9);
  assert.deepEqual(result.holes.map(h=>h.width),x.map(()=>22.5));
  assert.match(dxf(result.holes),/\$INSUNITS\r\n70\r\n4\r\n/);
});

test("两排标注孔距校正量图误差，保留空位，预览向下转换成工程负 Y", () => {
  const points = [0,80.24,159.88,240,320,400].flatMap((x,i)=>i===3 ? [circle(x)] : [circle(x),circle(x,79.92)]);
  const {holes} = solve(points);
  assert.equal(holes.length,11);
  assert.deepEqual(holes.filter(h=>h.y===-80).map(h=>h.x),[0,80,160,320,400]);
  assert.equal(solve(points,{rows:"-80"}).holes.length,0);
  const origin = {page:1,rotation:90,x:.32,y:.1};
  assert.notEqual(dxf(holes,origin),dxf(holes,{...origin,y:.45}));
});

test("不同孔径和矩形分组，单矩形不要求第二个参考孔", () => {
  const rect = { type:"rectangle", width:52, height:40, x:300, y:0 };
  assert.equal(patternGroups([circle(0),circle(80),{...circle(160),width:19,height:19},rect]).length,3);
  const {holes} = solve([rect],{width:"197",height:"141",distance:"",rows:"",columns:""});
  assert.equal(holes[0].width,197);
  assert.equal(holes[0].height,141);
  assert.match(dxf(holes),/LWPOLYLINE/);
});

test("仅提取框内完整实线圆孔，中心线、虚线和截断边缘均排除", async () => {
  const q = .55228475*10;
  const path = [0,10,0,2,10,q,q,10,0,10,2,-q,10,-10,q,-10,0,2,-10,-q,-q,-10,0,-10,2,q,-10,10,-q,10,0,4];
  const mark = [20,[path]];
  const page = {
    rotate:0,
    getViewport:({rotation})=>{assert.equal(rotation,90);return {width:200,height:100,transform:[1,0,0,1,50,50]};},
    getOperatorList:async()=>({
      fnArray:[91,91,91,10,12,6,91,11,12,91],
      argsArray:[mark,mark,[20,[[0,-20,0,1,20,0]]],[],[1,0,0,1,30,0],[[1,1]],mark,[],[1,0,0,1,45,0],mark]
    })
  };
  assert.deepEqual(await pdfPaths(page,90,{x:0,y:0,width:.5,height:1}),[
    {type:"circle",x:.5,y:.5,width:.2,height:.2}
  ]);
});

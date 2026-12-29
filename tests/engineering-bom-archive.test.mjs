import assert from "node:assert/strict";
import { test } from "node:test";
import {hook} from "./engineering-bom-runtime.mjs";
const {aeKits}=await import("../arc-segmented-control/src/ae-kits.ts");
const {engineeringBomLines}=await import("../arc-segmented-control/src/engineering-bom-lines.ts");
const {archiveBom,costBasis}=await import("../arc-segmented-control/src/engineering-bom-archive.ts");
const {groupedBom,bomResults}=await import("../arc-segmented-control/src/engineering-bom-filter.ts");
hook.deregister();

function row(no,kind,props={}) {
  return {no,key:"item/"+no,item:no,kind,name:"物料"+no,code:no,per:1,total:1,unit:"件",
    spec:"",material:"",area:"门板",source:"选配",note:"",docs:[],points:[],...props};
}
function fixture(rows) {
  const size=[1000,1800,600],revision="V02";
  const s={spec:{model:"AE-101",width:size[0],height:size[1],depth:size[2],hinge:"right"},
    units:1,revision:0,rows:[],warnings:[]};
  const d={revision,bomRevision:0,size,cabinet:s.spec.model,qty:1,rows,issues:[],pages:[],changes:[]};
  return {s,d};
}

test("archive owns quantities and numbers, kit summaries never add a row to the bill",()=>{
  const rows=aeKits.flatMap(kit=>kit.codes.map((code,i)=>row(code,"采购",{
    code,kitKey:"kit:ae:"+kit.id,kitName:kit.name,kitRole:kit.labels[i],kitCount:1,kitUnit:"套",
  })));
  const {s,d}=fixture(rows);
  const before=structuredClone(d);
  const {lines,matched}=archiveBom(d,s,[],2);
  assert.ok(matched);
  const groups=groupedBom(lines,s);
  assert.equal(groups.length,2);
  assert.equal(lines.length,4);
  assert.deepEqual(groups.map(g=>g.pair.parts.map(l=>l.name)),aeKits.map(k=>k.labels));
  assert.deepEqual(groups.flatMap(g=>g.pair.parts.map(l=>l.delivery.no)),rows.map(r=>r.no));
  assert.equal(bomResults(lines,"全部","内门立柱",false).length,2);
  assert.deepEqual(before,d);
});

test("the procurement summary includes procurement aliases, associated parts and fasteners",()=>{
  const {s,d}=fixture(["采购","采购件","配套","配套件","紧固件","自制","自制件","工艺","旧类"].map((kind,i)=>row(String(i),kind)));
  d.rows[2].charge=false;
  const {lines}=archiveBom(d,s,[],2);
  assert.equal(lines.length,9);
  assert.equal(bomResults(lines,"采购汇总","",false).length,5);
  assert.equal(bomResults(lines,"自制件","",false).length,2);
  assert.equal(bomResults(lines,"配套件","",false).length,3);
  assert.equal(bomResults(lines,"其他","",false).length,1);
  assert.equal(costBasis(d.rows[2]),"不重复计价");
});

test("one upper stay has one archived quantity, its model and installation point",()=>{
  const item="stay",name="门限位器 2519.000";
  const {s,d}=fixture([row("18","采购件",{item,key:"kit/controls/"+name,name,code:"2519.000",points:[
    {id:"aux/stop/0",xyz:[894,20,1766],side:"右门上框",mode:"限位器中心"}]})]);
  s.rows.push({id:item,path:item,name,code:"2519.000",source:"选配",kind:"auxiliary",unit:"件",perUnit:1,
    assemblyRole:"stay",assemblyKit:name,depth:0,modelStatus:"available",specification:"",quantity:1});
  const {lines,warnings}=archiveBom(d,s,engineeringBomLines(s),2);
  assert.equal(lines.length,1);
  assert.equal(lines[0].row.assemblyRole,"stay");
  assert.equal(lines[0].perUnit,1);
  assert.equal(lines[0].delivery.points[0].side,"右门上框");
  assert.deepEqual(warnings,[]);
});

test("incomplete pairs, duplicate IDs, unit and revision mismatches stay visible without cross-linking",()=>{
  const {s,d}=fixture([row("12","采购",{code:aeKits[0].codes[0],unit:""}),row("12","配套")]);
  d.pages.push({key:"AZ-01",nos:["missing"],hits:[]});
  const {lines,matched,warnings}=archiveBom(d,s,[],3);
  assert.ok(!matched);
  assert.equal(lines.length,2);
  assert.ok(lines.every(line=>line.issues.some(text=>text.includes("重复"))));
  assert.ok(lines[0].issues.some(text=>text.includes("单位")));
  assert.ok(lines[0].issues.some(text=>text.includes("分件")));
  assert.ok(warnings.some(text=>text.includes("修订")));
  assert.ok(warnings.some(text=>text.includes("图纸")));
  assert.equal(bomResults(lines,"全部","",true).length,2);
  assert.equal(groupedBom(lines).length,2);
});

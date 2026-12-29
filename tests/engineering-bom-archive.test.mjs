import assert from "node:assert/strict";
import { test } from "node:test";
import {hook} from "./engineering-bom-runtime.mjs";
const {aeKits,aeKitPartName}=await import("../arc-segmented-control/src/ae-kits.ts");
const {mountedBomSheet}=await import("../arc-segmented-control/src/assembly-kits.tsx");
const {engineeringBomLines}=await import("../arc-segmented-control/src/engineering-bom-lines.ts");
const {archiveBom,costBasis}=await import("../arc-segmented-control/src/engineering-bom-archive.ts");
const {groupedBom,bomResults}=await import("../arc-segmented-control/src/engineering-bom-filter.ts");
const {drawingReviews,reviewItems,categoryLabel}=await import("../arc-segmented-control/src/engineering-bom-summary.ts");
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
  assert.equal(categoryLabel("配套件",true),"其中配套件");
  assert.equal(categoryLabel("配套件",false),"配套件");
  assert.equal(categoryLabel("采购汇总",true),"采购汇总");
});

test("pending counts follow visible groups and keep cabinet warnings separate",()=>{
  const members=aeKits[0].codes.map((code,i)=>row(String(i),"采购",{code,kitKey:"set",kitCount:1,kitUnit:"套"}));
  const {s,d}=fixture([...members,row("2","自制"),row("3","采购")]);
  d.issues=[{no:"0",text:"孔位待核"},{no:"0",text:"长度待核"},{no:"1",text:"长度待核"},
    {no:"2",text:"固定方式待核"},{no:"",text:"整柜未定位"}];
  const before=structuredClone(d);
  assert.deepEqual(drawingReviews(d,s,2),{count:2,label:"待核 2 项 · 整柜提示 1 条"});
  const {lines}=archiveBom(d,s,[],2);
  const visible=(category,query="")=>reviewItems(groupedBom(bomResults(lines,category,query,false),s));
  assert.equal(visible("采购汇总"),1);
  assert.equal(visible("采购汇总","物料3"),0);
  assert.equal(visible("自制件"),1);
  assert.deepEqual(d,before);
  d.issues=[d.issues.at(-1)];
  assert.deepEqual(drawingReviews(d,s,2),{count:0,label:"整柜提示 1 条"});
});

test("quantity-only parts have no inferred business price or technical price alert",()=>{
  const {s,d}=fixture([row("1","采购",{item:undefined,note:"配套待核价"}),
    row("2","配套",{item:undefined,note:"仅列用量"}),row("3","配套",{charge:false}),row("4","采购")]);
  d.issues=[{no:"4",text:"待补价"}];
  const before=structuredClone(d);
  const {lines}=archiveBom(d,s,[],2);
  assert.deepEqual(d.rows.map(costBasis),["仅列用量","仅列用量","不重复计价","核对原单业务价"]);
  assert.deepEqual(lines.map(line=>line.notes),[[],[],[],["待核价"]]);
  assert.equal(drawingReviews(d,s,2).count,0);
  assert.deepEqual(d,before);
  Object.assign(d.rows[1],{key:"kit/outfit/紧固件",note:"规格及价格待核"});
  assert.deepEqual(archiveBom(d,s,[],2).lines[1].notes,["规格待核"]);
  d.issues.push({no:"4",text:"孔位待核，价格待补"});
  assert.equal(drawingReviews(d,s,2).count,1);
});

test("draft price notes distinguish explicit missing prices from redaction and included parts",()=>{
  const {s}=fixture([]);
  const part=(id,values)=>({id,path:id,code:id,name:id,kind:"auxiliary",depth:0,modelStatus:"available",
    unit:"件",perUnit:1,quantity:1,source:"选配",specification:"",charged:true,mode:"leaf",...values});
  s.rows=[part("missing",{price:null}),part("hidden",{}),part("included",{charged:false,price:null}),
    part("priced",{price:"0.00"}),part("parent",{mode:"children",price:null})];
  const before=structuredClone(s),lines=engineeringBomLines(s);
  assert.deepEqual(lines.map(line=>line.notes),[["待核价"],[],["总成明细，未另计价"],[],[]]);
  assert.equal(reviewItems(groupedBom(lines,s)),0);
  assert.deepEqual(s,before);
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

test("a selected strip belongs to its CAD row, with missing items and quantity drift still visible",()=>{
  const code="FJ.AE.AZT.477",name="门安装条";
  const {s,d}=fixture([row("21","自制",{key:"cad/strip_0",part:"strip",name,code,unit:"根",
    item:undefined,per:3,total:3})]);
  s.rows.push({id:"strip-item",path:"strip-item",depth:0,assemblyRole:"strip",code,name,
    kind:"accessory",modelStatus:"available",specification:"",unit:"根",perUnit:3,quantity:3});
  const selection=engineeringBomLines(s);
  const before=structuredClone(s);
  const bill=archiveBom(d,s,selection,2);
  assert.deepEqual(bill.warnings,[]);
  assert.deepEqual(bill.lines.map(line=>[line.row.id,line.quantity,line.delivery.no]),[["strip-item",3,"21"]]);
  assert.equal(bill.lines[0].issues.length,0);
  d.rows[0].per=d.rows[0].total=2;
  assert.match(archiveBom(d,s,selection,2).lines[0].issues.join(),/用量待核/);
  d.rows.length=0;
  assert.match(archiveBom(d,s,selection,2).warnings.join(),/缺件待核/);
  assert.deepEqual(s,before);
});

test("a differently identified control is not proof the selected item is present",()=>{
  const name="门提升器 TS015";
  const {s,d}=fixture([row("22","采购件",{key:"kit/controls/"+name,item:"unrelated",name})]);
  s.rows.push({id:"lift",path:"lift",depth:0,assemblyRole:"lift",assemblyKit:name,code:"TS015",name,
    kind:"auxiliary",modelStatus:"available",specification:"",unit:"件",perUnit:1,quantity:1});
  const result=archiveBom(d,s,engineeringBomLines(s),2);
  assert.equal(result.lines[0].row,undefined);
  assert.match(result.warnings.join(),/缺件待核/);
});

test("reverse drive in a draft uses mounted ends and retains codes, ownership and actual filtered members",()=>{
  const {s}=fixture([]);
  s.configuration={parentItemIds:{a:"lock",b:"lock"}};
  s.rows=["a","b"].map((id,i)=>({id,path:id,name:"配套锁杆",code:aeKits[0].codes[i],mode:"leaf",
    kind:"auxiliary",depth:0,modelStatus:"available",specification:"",unit:"件",perUnit:1,quantity:1,
    rod:{side:i?"top":"bottom",length:870+i},drawing:i?"drawing-B":"drawing-A"}));
  const before=structuredClone(s);
  const sheet=mountedBomSheet(s),lines=engineeringBomLines(sheet);
  assert.deepEqual(lines.map(l=>[l.code,aeKitPartName(l.code,l.name)]),
    [["30199000155","下锁杆"],["30199000156","上锁杆"]]);
  const [full]=groupedBom(lines,sheet);
  assert.equal(full.pair.parts.length,2);
  const [hit]=groupedBom(bomResults(lines,"全部","drawing-B",false),sheet);
  assert.equal(hit.pair.key,full.pair.key);
  assert.deepEqual(hit.pair.parts,[lines[1]]);
  assert.deepEqual(s,before);
  assert.equal(aeKitPartName("30199000155","旧名称"),"上锁杆");
});

test("archive filters keep the confirmed kit but never manufacture one out of a duplicate",()=>{
  const [a,b]=aeKits[0].codes;
  const member=(n,code,mark)=>row(n,"采购",{code,mark,kitKey:"lock",kitCount:1,kitUnit:"套"});
  const {s,d}=fixture([member("31",a,"both-1"),member("32",b,"both-2")]);
  d.issues=[{no:"32",text:"长度待核"}];
  const before=structuredClone(d);
  const {lines}=archiveBom(d,s,[],2);
  const [full]=groupedBom(lines,s);
  for(const hits of [bomResults(lines,"采购汇总","both-2",false),bomResults(lines,"全部","",true)]){
    const [result]=groupedBom(hits,s);
    assert.equal(result.pair.key,full.pair.key);
    assert.deepEqual(result.pair.parts.map(p=>p.delivery.no),["32"]);
  }
  assert.deepEqual(before,d);
  d.rows.push(member("33",a,"third"));
  const duplicate=archiveBom(d,s,[],2);
  assert.equal(groupedBom(bomResults(duplicate.lines,"全部","both-",false),s).length,2);
  d.rows.pop();
  for(const item of d.rows)item.kitCount=2;
  const inflated=archiveBom(d,s,[],2);
  assert.equal(groupedBom(inflated.lines,s).length,2);
  assert.ok(inflated.lines.every(l=>l.issues.some(text=>text.includes("用量不一致"))));
});

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Match the extensionless local imports used by the Vite project.
const hook=registerHooks({resolve(name, context, next) {
  return next(context.parentURL?.includes("/arc-segmented-control/src/") && /^\.\/[\w-]+$/.test(name) ? name+".ts" : name,context);
}});
const {planAssembly,fixedToBody}=await import("../arc-segmented-control/src/assembly-layout.ts");
const {defaultLink,rodProfile,foamPath,balancedLift,hitsRodEnd}=await import("../arc-segmented-control/src/ae-linkage.ts");
const {initialRule,positionRule,archivedModel}=await import("../arc-segmented-control/src/fitting-layout.ts");
const {groupsFor}=await import("../arc-segmented-control/src/ae-machining.ts");
const {lockPattern,recommended,lockFit}=await import("../arc-segmented-control/src/lock-pattern.ts");
const {accessory,locate,enclosure,disposeTree,sealPaths,lockDoors}=await import("../arc-segmented-control/src/fitting-geometry.ts");
const {motionIssues,stations,moveStation,axisOf}=await import("../arc-segmented-control/src/hinge-layout.ts");
const {jointGeometry,isolateJoint,splitReturns}=await import("../arc-segmented-control/src/hinge-geometry.ts");
const {advance,goalPose,closed,defaultMotion}=await import("../arc-segmented-control/src/lock-motion.ts");
const {createClearance,checkDoorClearance,envelopeDepth}=await import("../arc-segmented-control/src/lock-clearance.ts");
const {drive}=await import("../arc-segmented-control/src/lock-rig.ts");
const {playback}=await import("../arc-segmented-control/src/lock-playback.ts");
const {defaultFixing,adjustPoint,dragFixing,liveStation,wallCodes,plateCode,resizePanels}=await import("../arc-segmented-control/src/fixing-layout.ts");
const {initialUnits}=await import("../arc-segmented-control/src/cabinet-selection.ts");
const {catalogMeasure}=await import("../arc-segmented-control/src/assembly-physical.ts");
const {fixingPlate}=await import("../arc-segmented-control/src/fixing-geometry.ts");
const {outfitCodes}=await import("../arc-segmented-control/src/outfit-layout.ts");
const {outfitPlate,positionOutfit}=await import("../arc-segmented-control/src/outfit-geometry.ts");
const {reviewBase,adjustPose}=await import("../arc-segmented-control/src/review-pose.ts");
const inside=await import("../arc-segmented-control/src/interior-layout.ts");
const {insideMarkers}=await import("../arc-segmented-control/src/interior-geometry.ts");
const doors=await import("../arc-segmented-control/src/inner-door-layout.ts");
const points=await import("../arc-segmented-control/src/fastening-layout.ts");
const {innerTravel,placeInner,innerMesh}=await import("../arc-segmented-control/src/inner-door-geometry.ts");
const bar=await import("../arc-segmented-control/src/crossbar-layout.ts");
const {seatCrossbar,crossMarkers,crossFrame}=await import("../arc-segmented-control/src/crossbar-geometry.ts");
const mountLayout=await import("../arc-segmented-control/src/mount-layout.ts");
const core=await import("../arc-segmented-control/src/structure-layout.ts");
const {detailModel}=await import("../arc-segmented-control/src/structure-geometry.ts");
const panels=await import("../arc-segmented-control/src/panel-layout.ts");
const {braceChoice,changeBrace}=await import("../arc-segmented-control/src/cabinet-brace.ts");
const panelMesh=await import("../arc-segmented-control/src/panel-geometry.ts");
const devices=await import("../arc-segmented-control/src/control-layout.ts");
const {buildRig,focusPoint}=await import("../arc-segmented-control/src/control-rig.ts");
const entry=await import("../arc-segmented-control/src/entry-layout.ts");
const bottom=await import("../arc-segmented-control/src/entry-geometry.ts");
const audit=await import("../arc-segmented-control/src/cabinet-review.ts");
const {classifyContacts}=await import("../arc-segmented-control/src/fit-check.ts");
const refs14=await import("../arc-segmented-control/src/reference-trial.ts");
const smart=await import("../arc-segmented-control/src/ae-smart.ts");
const layoutAdvice=await import("../arc-segmented-control/src/ae-layout-advice.ts");
const {choice,exchange,selection,exchangeSteps}=await import("../arc-segmented-control/src/ae-choice.ts");
const {lockOptions,installedLock,isDrawingLock,lockDirectory}=await import("../arc-segmented-control/src/assembly-locks.ts");
const {lockAssembly,drawingLock,doorLayer}=await import("../arc-segmented-control/src/assembly-lock-model.ts");
const {windowRange:lockWindow}=await import("../arc-segmented-control/src/table-window.ts");
const {lockPatch,difference}=await import("../arc-segmented-control/src/assembly-choices.ts");
const {registeredTrial}=await import("../arc-segmented-control/src/fixing-layout.ts");
const {default:trialProfile}=await import("../arc-segmented-control/src/ae-linkage.json",{with:{type:"json"}});
test("registered review trials never bypass item identity, target or version checks",()=>{
  const lift=trialProfile.liftingRule,wall=trialProfile.wallRule;
  const hanger={selectable:true,version:wall.modelVersion,code:wall.variants[2].code,modelCode:wall.variants[2].code,meshUrl:"sample"};
  const ring={selectable:true,version:lift.modelVersion,code:lift.code,modelCode:"AE-PUR-"+lift.code,targets:["AE-101"]};
  const plate={...ring,code:lift.plate,modelCode:lift.plate};
  for(const scope of wall.scopes)assert.equal(registeredTrial(hanger,scope,trialProfile),true);
  for(const p of [ring,plate,hanger]){
    assert.equal(registeredTrial(p,"AE-202",trialProfile),true);
    for(const override of [{version:2},{modelCode:"other"},{selectable:false}])
      assert.equal(registeredTrial({...p,...override},"AE-202",trialProfile),false);
    assert.equal(registeredTrial(p,"AE-202",{}),false);
  }
  assert.equal(registeredTrial({...ring,targets:[]},"AE-202",trialProfile),false);
  assert.equal(registeredTrial({...hanger,meshUrl:null},"AE-202",trialProfile),false);
});
hook.deregister();

const make = (code,modelCode="AE-PUR-"+code,template="panel",size=null) => {
  const rule=model=>initialRule(template,model,modelCode);
  return {id:code,version:1,code,modelCode,meshUrl:"test",name:code,
    fitting:{template,revision:0,size,rules:size?{"AE-101":rule("AE-101"),"AE-202":rule("AE-202")}:{}}};
};
const hinge=make("30209000001"), ring=make("30315000020"), short=make("30199000155"), long=make("30199000156");
const small=make("30102000002","JN-MS813-ZINC","lock",[31,35,35]);
const big=make("30104000002","JN-MS821-PLASTIC","lock",[28,117,28]);
const a3=make("A3","JN-ATT-010","box",[342,431,90]), a4=make("FJ.A4","FJ.A4","box",[270,230,30]);
const spec={model:"AE-101",width:600,height:800,depth:250,thickness:2,hinge:"right"};
function sheet(items,params={}) {
  return {spec:{...spec,...params},units:7,rows:items.map(([m,n=1,depth=0])=>({
    ...m,measure:"piece",perUnit:n,quantity:7*n,depth,modelVersion:m.version
  }))};
}

test("MS821 · 新选锁沿用总成版本与门向，保留本柜人工版本",()=>{
  const picker=sheet([[small]],{material:"steel"});
  picker.structurePlan={config:{}};
  const article={...big,targets:["AE"],confirmedMounts:{"AE-101:left":4,"AE-101:right":5}};
  const choice=lockOptions(picker,[article]).find(v=>v.kind==="MS821");
  const d={parts:[],mountUpdates:{["AE-101:left|"+big.id]:2}};
  const patch=lockPatch(picker,d,choice.kind,choice.count,undefined,choice.article);
  assert.equal(patch.mountUpdates["AE-101:right|"+big.id],5);
  assert.equal(patch.mountUpdates["AE-101:left|"+big.id],2);
  assert.equal(patch.fixingSettings.structure.panels.lock.followAssembly,true);
  assert.equal(patch.fixingSettings.structure.panels.lock.cut,false);
  const current=sheet([[big],[short],[long]]);
  current.structurePlan={config:{}};
  assert.equal(lockPatch(current,d,"MS821",1,undefined,article).mountUpdates,undefined);
});

const tube=make("30209000002");
const double={...spec,model:"AE-202",width:1000,height:1100,hinge:"both"};
test("Lock picker matches AE family, door hand, cabinet range and material without treating standard height as a ban",()=>{
  const zinc={...small,targets:["AE"]},plastic={...big,targets:["AE-202"]};
  const stainless={...small,targets:["AE-101"],id:"inox",modelCode:"JN-MS813-STAINLESS"};
  const catalog=[zinc,plastic,stainless];
  const list=(s,items=catalog)=>lockOptions(sheet([],{material:"steel",...s}),items).map(o=>o.value);
  const actions=["stock","none"];
  assert.deepEqual(list(spec),["MS813","MS813-pair",...actions]);
  assert.deepEqual(list(double),["MS813-pair","MS821",...actions]);
  assert.deepEqual(list({...double,material:"stainless"}),actions);
  assert.deepEqual(list({...spec,material:"stainless"}),["MS813","MS813-pair",...actions]);
  assert.deepEqual(list({...spec,model:"other"}),[]);
  const rules={...zinc.fitting.rules,"AE-101:left":{...initialRule("lock"),maxHeight:800}};
  const restricted={...zinc,fitting:{...zinc.fitting,rules}};
  assert.equal(list({...spec,hinge:"left"},[restricted])[0],"MS813");
  assert.deepEqual(list({...spec,height:801,hinge:"left"},[restricted]),actions);
  assert.equal(list({...spec,height:801},[restricted])[0],"MS813");
});
test("Lock picker excludes duplicates, reference models, inactive rules and mismatched article identities",()=>{
  const match={...big,targets:["*"]};
  const has=items=>lockOptions(sheet([],{material:"steel"}),items).some(v=>v.kind==="MS821");
  assert.ok(has([match]));
  assert.ok(!has([match,{...match,id:"duplicate"}]));
  for(const patch of [{selectable:false},{applicable:false},{meshUrl:null},{code:small.code},
    {modelCode:big.modelCode+"-copy"},{fitting:{...big.fitting,rules:{"AE-101":{enabled:false}}}},
    {standard:{rules:[{target:"AE",variant:"steel"},{target:"AE-101",variant:"stainless"}]}}]){
    assert.ok(!has([{...match,...patch}]),JSON.stringify(patch));
  }
});
test("Lock picker searches only eligible options and keeps a long directory bounded",()=>{
  const choices=lockOptions(sheet([],{material:"steel"}),[{...small,name:"小方锁",targets:["AE"]}]);
  const find=q=>lockDirectory(choices,q).map(v=>v.value);
  assert.deepEqual(find("小方锁 双锁"),["MS813-pair"]);
  assert.deepEqual(find(small.code),["MS813","MS813-pair"]);
  assert.deepEqual(find("ms713c"),[]);
  assert.deepEqual(find("ms821"),[]);
  assert.deepEqual(find(""),["MS813","MS813-pair"]);
  const sample=Array.from({length:1000},(_,i)=>({...choices[0],label:"样例"+i,value:String(i)}));
  const rows=lockDirectory(sample,"样例");
  const {indices}=lockWindow(rows.length,0,320,true,999);
  assert.ok(indices.length<20);
  assert.equal(rows[indices.at(-1)].value,"999");
  assert.equal(lockDirectory(sample,"样例999").length,1);
});
test("Lock picker reads the effective BOM for stock, double, drawing and no-lock previews",()=>{
  assert.equal(installedLock(sheet([[small,1,1],[big]])).kind,"MS821");
  assert.equal(installedLock(sheet([[small,2]])).count,2);
  assert.equal(installedLock(sheet([])).kind,"none");
  for(const kind of Object.keys(panels.drawings.templates)){
    const drawing={...sheet([]),structurePlan:{config:{panels:{lock:{kind}}}}};
    assert.ok(isDrawingLock(installedLock(drawing).kind));
    const group=drawingLock(kind);
    const profiles=group.children.filter(c=>c.name==="图纸孔型");
    const holes=panels.drawings.templates[kind];
    assert.equal(profiles.length,holes.length);
    profiles.forEach(({geometry},i)=>{
      geometry.computeBoundingBox();
      const {min,max}=geometry.boundingBox;
      const {width,height,diameter,dy}=holes[i];
      assert.ok(Math.abs(max.x-min.x-(width??diameter))<.01);
      assert.ok(Math.abs(max.z-min.z-(height??diameter))<.01);
      assert.ok(Math.abs((max.z+min.z)/2-dy)<.01);
    });
    disposeTree(group);
    const cfg={...panels.defaults,lock:{...panels.stock(double,kind),top:55}};
    const {base,sites:[site]}=lockAssembly({spec:{...double,structure:{config:{panels:cfg}}},mounts:[]},{},kind);
    assert.equal(site.hand,"right");
    assert.equal(site.edge,cfg.lock.edge);
    assert.equal(site.point.x,double.width/2+2.5+cfg.lock.edge);
    assert.equal(site.height,(double.height-6)*55/100);
    disposeTree(base);
  }
  const empty=lockAssembly(planAssembly(sheet([]),[]),{});
  assert.ok(empty.base.children.length && !empty.sites.length);
  disposeTree(empty.base);
});
test("Lock picker preserves actual door handing, saved lock spacing and unscaled geometry",()=>{
  const mesh={parts:[{name:"R_锁面壳",vertices:[[0,0,0],[3,0,0],[0,10,0]],triangles:[[0,1,2]]}]};
  const before=JSON.stringify(mesh);
  for(const box of [spec,{...spec,hinge:"left"},double]){
    const data=sheet([[small,2]],box);
    data.lockPlan=[76,24].map((y,i)=>({id:small.id+"/"+i,rule:{...small.fitting.rules[box.model],vertical:"ratio",y}}));
    const plan=planAssembly(data,[small]);
    const {base,sites}=lockAssembly(plan,{[small.id]:mesh});
    assert.equal(sites.length,2);
    assert.ok(Math.abs(sites[0].point.z-sites[1].point.z-(box.height-6)*.52)<.001);
    assert.ok(sites.every(s=>s.hand===(box===double?"right":box.hinge)));
    assert.ok(sites.every(s=>Math.abs(s.point.x-(box===double?557.5:box.hinge==="left"?542.5:57.5))<.001));
    const placed=new Map();
    base.traverse(o=>{if(o.userData.item)placed.set(o.userData.item,o);});
    for(const m of plan.mounts){
      const lock=placed.get(m.id);
      const installed=accessory(mesh,m,plan.spec);
      locate(installed,m,plan.spec,false);
      assert.ok(installed.quaternion.angleTo(lock.quaternion)<1e-6);
      assert.ok(lock.position.equals(installed.position));
      assert.deepEqual(lock.scale.toArray(),[1,1,1]);
      disposeTree(installed);
    }
    disposeTree(base);
  }
  assert.equal(JSON.stringify(mesh),before);
});
test("Lock picker mounts MS821 and only the paired BOM rods on the active door",()=>{
  const data=sheet([[big],[short],[long]],double);
  data.linkage={settings:defaultLink};
  const mesh={parts:[{vertices:[[0,0,0],[2,0,0],[0,3,0]],triangles:[[0,1,2]]}]};
  const parts=[big,short,long];
  const plan=planAssembly(data,parts);
  const {base,sites}=lockAssembly(plan,Object.fromEntries(parts.map(p=>[p.id,mesh])));
  const placed=[];
  base.traverse(o=>{if(o.userData.item)placed.push(o);});
  assert.equal(sites.length,1);
  assert.equal(sites[0].edge,35);
  assert.equal(placed.length,3);
  assert.ok(placed.every(o=>o.parent.userData.hand==="right"&&o.position.x===35&&o.layers.isEnabled(doorLayer)));
  assert.equal(placed.filter(o=>o.layers.isEnabled(sites[0].layer)).length,1);
  disposeTree(base);
});
test("AE assembly decisions are per instance and depend on the two poses and the cabinet",()=>{
  const review=sheet([[a4,2]]);
  const pair=planAssembly(review,[a4]);
  const [one,two]=pair.mounts;
  assert.ok(one&&two);
  const keys=()=>{
    const notes=[];
    classifyContacts(notes,pair,review);
    return notes.map(n=>n.fit.key);
  };
  const original=keys();
  assert.equal(original.length,1);
  assert.deepEqual(keys(),original);
  one.y+=.5;
  assert.notDeepEqual(keys(),original);
  one.y-=.5;
  pair.spec.depth+=1;
  assert.notDeepEqual(keys(),original);
  two.y+=240;
  assert.deepEqual(keys(),[]);
});
test("Overlapping fan instances only link to the matching group on the same sheet",()=>{
  const review=sheet([]),plan=planAssembly(review,[]);
  const issue="与其他孔组重叠",note="9801A · 3 · "+issue;
  const groups=["left","door","door"].map((face,i)=>({face,bounds:[100,110,202,212],
    name:"9801A · "+(i+1),issue:i===2?issue:""}));
  const panels={groups,config:{vents:groups},issues:[note]};
  const notes=[{text:note,level:"干涉"}];
  classifyContacts(notes,plan,{...review,structurePlan:{panels}});
  assert.equal(notes.length,1);
  assert.deepEqual([notes[0].fit.a,notes[0].fit.b],["panel/v2","panel/v1"]);
});

test("Exact inner door replay enriches the process issue, a second travel event stays separate",()=>{
  const review=sheet([]);
  const plan=planAssembly(review,[]);
  const event="内门开至约 0° 时与门板行程开关干涉";
  const replay=(angle)=>({level:"干涉",target:"leaf",text:"内门与门板行程开关 · 开至约 "+angle+"°",
    contact:{id:"leaf",label:"内门与门板行程开关",other:"control/sensor/0",inner:angle}});
  const notes=[{level:"干涉",text:event},replay(0),replay(22.5)];
  const inner=planAssembly(sheet([[a4]]),[a4]).mounts[0];
  inner.id="leaf";inner.inner={kind:"leaf"};
  plan.mounts=[inner];
  classifyContacts(notes,plan,{...review,structurePlan:{issues:[event]}});
  assert.equal(notes.length,2);
  assert.equal(notes[0].fit.kind,"process");
  assert.equal(notes[0].contact.inner,0);
  assert.equal(notes[1].contact.inner,22.5);
});
const offsets={hingeBottom:65,hingeTop:80};
function rig(s,count,purchased=0,gauge=2){
  const rows=sheet(purchased?[[hinge,count],[tube,purchased]]:[[hinge,count]],s);
  rows.hingePlan={count,tubeCount:purchased,version:1,top:80,bottom:65,issue:"",levels:stations(s,count,offsets).levels};
  return planAssembly(rows,[hinge,tube],[],false,gauge);
}
test("Editing returns removes the old pair of bores without altering the archived wrap",()=>{
  const vertices=[[2,20,3.6],[2,20,796.4],[20,20,21.6],[598,21.5,3.6],[598,21.5,796.4],[580,21.5,21.6],[2,210,20]];
  const wrap={id:"wrap",thickness:1.5,vertices,triangles:[[0,1,2],[3,4,5],[1,2,6]]};
  const current=splitReturns(wrap,spec);
  assert.deepEqual(current.wrap.triangles,[[1,2,6]]);
  assert.deepEqual(current.profile,{near:2,far:20,low:3.6,high:21.6,t:1.5});
  assert.equal(wrap.triangles.length,3);
});
test("End datums and equal pitch stay symmetric across leaves",()=>{
  assert.deepEqual(stations(double,8,offsets).levels,[65,383.333333,701.666667,1020]);
  const moved=moveStation(double,{...offsets,confirmed:"old"},4,"hingeTop",1065);
  assert.equal(moved.confirmed,undefined);
  assert.deepEqual(stations(double,8,moved).levels,[65,398.333333,731.666667,1065]);
  assert.equal(moveStation(double,offsets,4,"hingeBottom",1200).hingeBottom,840);
  assert.match(stations(double,5,offsets).issue,/对称/);
  assert.match(stations({...spec,height:250},4,offsets).issue,/60 mm/);
});
test("Optional sleeves replace welds and stay concentric through rotation",()=>{
  for(const [s,n,q] of [[spec,3,1],[{...spec,hinge:"left"},2,0],[double,8,3]]) {
    const {spec:box,mounts,checks}=rig(s,n,q,1.5);
    assert.deepEqual(checks,[]);
    const {base,doors}=enclosure(box,undefined,true,true,true);
    const hinges=mounts.filter(m=>m.hardware==="hinge");
    const joints=jointGeometry(base,doors,box,hinges,false);
    const sleeves=mounts.filter(m=>m.hardware==="tube");
    assert.equal(sleeves.length,q);
    assert.equal(hinges.length,n);
    assert.equal(axisOf(box),8.6);
    assert.equal(joints.filter(o=>o.userData.joint&&o.children.length).length,n-q);
    for(const t of sleeves) {
      const h=hinges[t.index];
      assert.equal(h.tubeLength,25);
      assert.equal(h.y,t.y+3);
      assert.equal(h.hand,t.hand);
    }
    if(s.model==="AE-202")assert.deepEqual(sleeves.map(m=>m.hand),["left","right","left"]);
    for(const m of hinges){
      const roller=joints.find(o=>o.userData.joint&&o.userData.item===m.id);
      const pin=joints.find(o=>o.name==="hinge-axis"&&o.userData.item===m.id);
      for(const a of [0,37,90,110]){
        doors[m.hand].parent.rotation.z=(m.hand==="right"?1:-1)*a*Math.PI/180;
        base.updateMatrixWorld(true);
        assert.ok(roller.getWorldPosition(pin.position.clone()).distanceTo(pin.position)<1e-8);
      }
    }
    isolateJoint(base,doors,joints,hinges[0],"holes",mounts,false);
    const returns=joints.find(o=>o.name==="returns");
    assert.equal(returns.children.length,2);
    assert.ok(returns.visible&&joints.filter(o=>o.name==="hinge-axis").every(o=>!o.visible));
    const pos=returns.children[0].geometry.getAttribute("position");
    for(const z of [...new Set(hinges.map(h=>h.y))]) for (const d of [-8.75,8.75]){
      let count=0;
      for (let i=0;i<pos.count;i++) if(Math.abs(Math.hypot(pos.getX(i)-10.5,pos.getZ(i)-z-d)-2.5)<.001)count++;
      assert.ok(count>12);
    }
    disposeTree(base);
  }
});

test("Contour review distinguishes empty corners, intersections, seal crossings and duplicate IDs",()=>{
  const data={...sheet([]),linkage:{settings:defaultLink}},p={face:"door",type:"profile",id:"H1",u:130,v:130,
    width:30,height:30,contour:[[-15,-15,0],[15,-15,0],[-15,15,0]]};
  const circle=(id,u,v)=>({face:"door",id,type:"circle",u,v,diameter:5});
  const cuts=[p,circle("H2",140,140),circle("H3",121,121),circle("H4",defaultLink.inset,300),
    {...circle("H4",200,300),sourceId:"other"},{...p,id:"H5",u:300,contour:[[-8,-8,0],[8,8,0],[8,-8,0],[-8,8,0]]}];
  const notes=audit.inspectCabinet(data,{spec,mounts:[],checks:[]},cuts).notes;
  assert.ok(!notes.some(n=>n.point==="H2"));
  for(const [id,t] of [["H3","重叠"],["H4","发泡"],["H4","同一孔号"],["H5","孔轮廓"]])
    assert.ok(notes.some(n=>n.point===id&&n.text.includes(t)),t);
});
test("Trial mounting does not implicitly enable plate machining",()=>{
  assert.equal(entry.preset(spec).cut,false);
  assert.equal(panels.stock(spec,"MS813",2).cut,false);
  assert.equal(panels.makeVent("door",0).cut,false);
});

test("A moved hole must still coincide with its fitting, the boss opening and every fastener",()=>{
  const cfg={...entry.preset(spec),cut:true},plates=entry.layout(spec,cfg).plates;
  const q=plates[0],h={type:"rectangle",id:"H6",face:"bottom",width:q.clearWidth,height:q.clearDepth,u:q.u+2,v:q.v};
  const data={...sheet([]),structurePlan:{...structureOf(spec),entry:{config:cfg,plates,holes:[h],marks:[],issues:[],kits:[],check:"test"}}};
  const notes=audit.inspectCabinet(data,{spec,mounts:[],checks:[]}).notes;
  assert.equal(notes.filter(n=>n.text.includes("不同轴")).length,q.points.length+1);
});

test("Leaf datums agree with the working switch tip and low guide, including mirror and undo",()=>{
  for(const hinge of ["left","right"])for(const height of [800,1200]){
    const s={...spec,hinge,width:800,height,depth:400,gauge:2};
    for(const fit of ["jp","bridge","side"]){
      const cfg=devices.defaultSettings(s,true),low=fit!=="jp";
      Object.assign(cfg.leaves[0],{low,fit,down:86,guideDrop:25.1,sense:156});
      const source={structurePlan:{wrap:1.5,panel:{top:1.5},studs:[],earth:[42,30],controls:{config:cfg}}};
      const ops=audit.operations(s,source).filter(r=>r.face==="door");
      const point=name=>ops.find(q=>q.owner===name);
      assert.equal(point("限位门销").v,height-(low?25.1:86)-3);
      assert.equal(point("行程开关触点").v,height-(low?26:41.5)-3);
      assert.ok(ops.every(r=>r.state==="不加工"));
    }
  }
});

test("bottom recommendations, size following and right-hand drawing datums",()=>{
  const s={model:"AE-101",width:600,height:800,depth:300,hinge:"right",frameGauge:1.5};
  assert.equal(entry.recommended({...s,width:1100}),1);
  assert.equal(entry.recommended({...s,model:"AE-202",width:999}),1);
  const cfg=entry.update(entry.preset(s),0,{side:94});
  const plate=entry.layout(s,cfg).plates[0];
  assert.deepEqual([plate.x,plate.y,plate.u,plate.v,plate.clearWidth,plate.clearDepth],[307,160,291.5,138.4,378,112]);
  const left=entry.layout({...s,hinge:"left"},cfg).plates[0];
  assert.equal(left.u,305.5);
  const dual={...s,model:"AE-202",width:1000};
  const pair=entry.preset(dual);
  const wide=entry.layout({...dual,width:1200,depth:350},pair);
  assert.deepEqual(wide.plates.map(p=>[p.width,p.depth,p.x,p.y]),[[500,210,330,185],[500,210,870,185]]);
  assert.equal(entry.layout({...dual,width:920},pair).plates.length,2);
  assert.equal(entry.layout(dual,entry.blank).plates.length,0);
});

test("dragging and resizing in physical coordinates preserve sync or independent layouts",()=>{
  const s={model:"AE-202",width:1000,height:800,depth:300};
  const cfg=entry.preset(s);
  const moved=entry.drag(cfg,0,"move",12,4);
  const a=entry.layout(s,moved);
  assert.deepEqual(a.plates.map(p=>[p.width,p.x,p.y]),[[400,292,164],[400,708,164]]);
  assert.equal(a.gap,16);
  assert.equal(a.issues.length,0);
  const b=entry.layout(s,entry.drag({...moved,sync:false},1,"right",-12,0));
  assert.deepEqual(b.plates[0],a.plates[0]);
  assert.equal(b.plates[1].clearWidth,340);
  assert.equal(b.plates[1].points.at(-1).x,a.plates[1].points.at(-1).x-12);
  assert.equal(entry.layout(s,entry.drag(cfg,0,"front",0,8)).plates[0].clearDepth,104);
  assert.match(entry.layout(s,entry.drag(cfg,0,"move",14,0)).issues[0],/中缝/);
  assert.match(entry.layout(s,entry.update(cfg,0,{lap:16})).issues[0],/密封带/);
  assert.match(entry.layout(s,cfg,[{face:"bottom",id:"H7",type:"circle",u:200,v:140,diameter:7}]).issues[0],/H7/);
  assert.match(entry.layout(s,cfg,[],{interior:{parts:[{bounds:[70,90,4,250,300,12],code:"rail"}]}}).issues[0],/rail/);
  assert.match(entry.layout(s,entry.update(cfg,0,{rear:40}),[],{outfit:{parts:[{kind:"base",height:100,points:[]}]}}).issues[0],/底座/);
});

test("explosion is reversible and the cover holes stay concentric with the drilled floor",()=>{
  const s={model:"AE-202",width:1000,height:900,depth:300};
  s.structure=structureOf(s);
  const cfg=entry.update({...entry.preset(s,2,true),cut:true,sync:false},1,{stud:true,front:100});
  const plan=entry.layout(s,cfg);
  const {root,pose}=bottom.underside(s,plan,0,false);
  const floor=root.children.find(m=>m.userData.surface==="bottom");
  const paths=floor.geometry.parameters.shapes.holes;
  assert.equal(paths.length,8);
  const covers=root.children.filter(m=>m.name==="cover");
  const face=covers[0].children.at(-1);
  const holes=face.geometry.parameters.shapes.holes;
  assert.equal(holes.length,7);
  assert.deepEqual(paths.slice(1,7).map(h=>h.getPoints()),holes.slice(0,6).map(h=>h.getPoints()));
  const positions=()=>root.children.map(m=>m.position.z);
  const initial=positions();
  for(const t of [.5,1,.3,.8,0,1,0]){
    pose(t);
    assert.equal(floor.position.z,0);
    assert.equal(covers[0].position.z,covers[1].position.z);
    if(t>=.5){
      assert.ok(root.children.find(m=>m.name==="fix").position.z<covers[0].position.z);
      assert.ok(covers[0].position.z<root.children.find(m=>m.name==="seal").position.z);
    }
  }
  assert.deepEqual(positions().map(n=>n+0),initial);
  disposeTree(root);
  const body=enclosure({...s,structure:{...s.structure,entry:plan}}).base;
  assert.equal(body.children.filter(m=>m.name==="cover").length,2);
  assert.equal(body.children.find(m=>m.userData.surface==="bottom").geometry.parameters.shapes.holes.length,8);
  disposeTree(body);
  const off=bottom.underside(s,entry.layout(s,{...cfg,cut:false}),0,true).root;
  assert.deepEqual(off.children.find(m=>m.userData.surface==="bottom").geometry.parameters.shapes.holes,[]);
  disposeTree(off);
});

test("AE limit linkage respects slot travel throughout either hand and alternating leaves",()=>{
  for(const hand of ["left","right"]){
    const s={...spec,hinge:hand}, c=devices.defaultSettings(s,true);
    const p=devices.plan(s,c);
    assert.deepEqual(p.issues,[]);
    const limit=p.leaves[0].limit;
    assert.ok(110<limit&&limit<120);
    for(let a=0;a<=limit;a+=.5){
      const {span}=devices.mechanism(s,c.leaves[0],a);
      assert.ok(span>=24&&span<=120);
    }
    const result=devices.limitAngles(s,p,{left:140,right:140});
    assert.equal(result[hand],110);
    c.leaves[0].angle=120;
    assert.match(devices.plan(s,c).issues[0],/行程不足/);
    assert.equal(devices.limitAngles(s,p,{left:140,right:140})[hand],limit);
    c.leaves[0].angle=90;
    c.leaves[0].down=60;
    assert.match(devices.plan(s,c).issues.join(),/摆动/);
  }
});
test("AE rig keeps each fixed slider on its moving arm, rotates the lift and moves the plunger",()=>{
  const s={...spec,model:"AE-202",width:1000};
  const cfg=devices.defaultSettings(s,true);
  const plan=devices.plan(s,cfg);
  assert.deepEqual(plan.issues,[]);
  const rig=buildRig(s,plan,{}),root=rig.root;
  const get=key=>root.getObjectByName(key);
  const lamp=get("light").children.find(v=>v.isSpotLight);
  root.updateMatrixWorld(true);
  for(const hand of ["left","right"]){
    const bounds=name=>{
      const m=get(hand+"-"+name);
      m.geometry.computeBoundingBox();
      return m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld);
    };
    const foot=bounds("foot"),post=bounds("post"),ramp=bounds("ramp");
    assert.equal(foot.min.z,1.5);
    assert.ok(Math.abs(foot.max.z-post.min.z)<1e-5 && post.intersectsBox(ramp));
  }
  assert.equal(lamp.intensity,0);
  assert.equal(get("right-plunger").position.x,-2);
  assert.equal(get("right-follower").position.z,4);
  for(const hand of ["left","right"]){
    for(const angle of [0,.2,25,90,110]){
      const angles={...closed,[hand]:angle};
      rig.pose(angles);
      root.updateMatrixWorld(true);
      const slider=get(hand+"-slider"),arm=get(hand+"-arm");
      const v=arm.worldToLocal(slider.getWorldPosition(slider.position.clone()));
      assert.ok(Math.abs(v.y)<1e-6&&v.x<-24&&v.x>=-120);
      assert.equal(lamp.intensity>0,devices.lit(s,cfg,angles));
      assert.ok(Number.isFinite(focusPoint(s,plan,{item:"lift",index:0},angles).point.x));
    }
    assert.ok(lamp.intensity>0);
    assert.ok(Math.abs(get(hand+"-plunger").position.x)<.001);
    assert.equal(get(hand+"-follower").position.z,0);
    assert.equal(get((hand==="left"?"right":"left")+"-plunger").position.x,-2);
  }
  rig.pose(closed);
  assert.equal(lamp.intensity,0);
  rig.pose(closed,true);
  assert.ok(lamp.intensity>0);
  disposeTree(root);
});
test("AE sensor release, excess movement and lift gap stay independent of quote state",()=>{
  const c=devices.defaultSettings(spec,true),l=c.leaves[0];
  assert.equal(devices.contact(spec,l,0).state,"已触发");
  assert.equal(devices.contact(spec,l,10).state,"已释放");
  assert.equal(devices.contact(spec,{...l,press:6},0).state,"压入过量");
  l.press=.4;l.gap=5;
  const p=devices.plan(spec,c);
  assert.match(p.issues.join(),/未搭接/);
  assert.match(p.issues.join(),/未触发/);
  assert.equal(devices.lit(spec,c,closed),true);
  assert.equal(devices.recommends(spec),false);
  assert.equal(devices.recommends({...spec,height:801}),true);
  assert.equal(devices.enabled(devices.defaultSettings(spec)),false);
});
test("AE supports use the same top marks, mirror only in the drawing, and never stretch long lamps",()=>{
  const c=devices.defaultSettings(spec,true),s={...spec,hinge:"left"};
  const left=devices.plan(s,c),right=devices.plan(spec,c);
  assert.equal(left.marks.length,4);
  assert.equal(left.marks[0].u,right.marks[1].u);
  assert.equal(right.marks[0].x+left.marks[1].x,s.width);
  const rig=buildRig(s,left,{},"marks");
  assert.equal(rig.root.getObjectsByProperty("name","weld").length,4);
  disposeTree(rig.root);
  const m=left.marks[0];
  assert.match(devices.plan(s,c,undefined,[{id:"H7",face:"top",u:m.u,v:m.v,type:"circle",diameter:6}]).issues.join(),/H7/);
  const moved=devices.moved(c,s,{item:"light",index:0},30,20);
  const lamp=devices.plan(s,moved);
  assert.equal(lamp.marks[3].x-left.marks[3].x,30);
  // At D250 the switch holds the lamp at 65% without overwriting the manual move.
  assert.equal(lamp.support.y,162.5);
  assert.equal(lamp.marks[2].y,left.marks[2].y);
  const withoutSwitch={...c,leaves:c.leaves.map(leaf=>({...leaf,sensor:false}))};
  const free=devices.plan(s,{...moved,leaves:withoutSwitch.leaves});
  assert.equal(free.marks[0].y-devices.plan(s,withoutSwitch).marks[0].y,20);
  assert.equal(c.light.offset,0);
  const custom=devices.moved(moved,s,{item:"sensor",index:0},10,0);
  assert.equal(devices.plan(s,custom).marks[0].x-m.x,10);
  c.light.original=true;
  assert.match(devices.plan(s,c).issues.join(),/净空/);
  c.light.original=false;
  const support={code:devices.refs.holder,position:{face:"top"},u:315,y:152};
  const existing={fixingPlan:{interior:{parts:[support]}}};
  assert.deepEqual(devices.plan(s,c,existing).support,{x:315,y:162.5,reuse:true});
  assert.deepEqual(devices.plan(s,withoutSwitch,existing).support,{x:315,y:152,reuse:true});
  for(const mount of ["strip","rail"]){
    c.light.mount=mount;
    const support=devices.plan(s,c);
    assert.equal(support.marks.length,2);
    assert.deepEqual(support.issues,[]);
    if(mount==="rail"){
      assert.deepEqual(support.support.rails.map(q=>q.length),[227,227]);
      assert.match(devices.plan({...s,depth:220},c).issues.join(),/无 D−23 标准扩展轨/);
      const shifted=devices.moved(c,s,{item:"light",index:0},-55,0);
      assert.match(devices.plan(s,shifted).issues.join(),/扩展轨与门板行程开关重叠/);
    }
  }
});

function structureOf(spec,config={},source={},holes=[],wall=[]) {
  return core.structure(spec,{...core.coreDefault,...config},{
    wrap:1.5,locked:[],panel:{top:1.5,bottom:1.5},slots:[{}],kits:[{perUnit:4},{perUnit:2}],...source
  },config.pad??core.padOf(defaultLink),holes,wall);
}

test("plate gauge, bent sides and weld pattern follow independent thresholds",()=>{
  for (const [width,height,n,mount,door,folded] of [[599,599,4,2,2,false],[600,600,6,2.5,2,false],
    [601,501,6,2,2,false],[500,800,4,2.5,2,false],[600,801,6,2.5,2,true]]){
    const s={width,height,model:"AE-101",depth:250};
    const p=structureOf(s);
    assert.deepEqual([p.width,p.height,p.studs.length,p.kits[0].perUnit,p.folded],[width-55,height-35,n,n,folded]);
    assert.deepEqual(p.gauge,{mount,door});
    assert.deepEqual([p.slots,p.issues],[[],[]]);
    const root=detailModel(s,p,"plate",80);
    const plates=root.children.filter(m=>m.userData.surface==="mount");
    assert.equal(plates.length,folded?3:1);
    assert.equal(plates[0].position.y,s.depth-25-80);
    const posts=root.children.filter(m=>m.userData.surface==="stud");
    assert.deepEqual(posts.map(m=>[m.position.x,m.position.z]),p.studs);
    assert.ok(posts.every(m=>m.position.y===s.depth-1.5-16));
    disposeTree(root);
  }
});

test("M6 ground datums stay fixed on both sides, holes and plate returns can interfere",()=>{
  for(const s of [{...spec,hinge:"left"},{...spec,hinge:"right"},double]){
    for(const depth of [150,250,350])for(const height of [500,800,1100]){
      const size={...s,height,depth};
      const p=structureOf(size);
      assert.deepEqual(p.earth,[62,30]);
      assert.equal(p.kits[1].perUnit,2);
      assert.deepEqual(p.issues,[]);
      for(const face of ["left","right"]){
        const holes=[{type:"circle",diameter:4,id:"H90",u:depth-62,v:35,face}];
        assert.ok(structureOf(size,{earthBase:35},{},holes).issues.some(s=>s.includes("接地螺柱靠近孔位 H90")));
        assert.deepEqual(structureOf(size,{earthBase:20},{},holes).issues,[]);
      }
    }
  }
  const mounting={...mountLayout.standard,width:980};
  const s={...double,width:1000,height:800,depth:250};
  assert.deepEqual(structureOf(s,{mounting}).issues,[]);
  assert.ok(structureOf(s,{mounting,earthFront:204}).issues.includes("接地螺柱与安装板或折边重叠"));
});

test("draft enclosure has only rule-based studs and no extra pins on the outer doors",()=>{
  for(const s of [{...spec,hinge:"left"},spec,{...double,height:800,depth:300},{...spec,width:500}]){
    const p=structureOf(s,{panels:panels.defaults});
    const structure={...p,panels:{config:panels.defaults,holes:[]}};
    const {base,doors}=enclosure({...s,structure},undefined,true,true,true);
    for(const door of Object.values(doors)){
      assert.equal(door.children.filter(m=>m.geometry?.type==="CylinderGeometry").length,0,s.model+" "+door.userData.hand);
    }
    const pins=base.children.filter(m=>m.geometry?.type==="CylinderGeometry");
    const studs=pins.filter(m=>m.userData.surface==="stud");
    const earth=pins.filter(m=>m.userData.surface==="earth");
    assert.equal(pins.length,p.studs.length+2,s.model+" "+s.hinge);
    assert.deepEqual(studs.map(m=>m.position.toArray()),p.studs.map(([x,z])=>[x,s.depth-p.wrap-16,z]));
    assert.deepEqual(earth.map(m=>m.position.toArray()),[p.wrap+7,s.width-p.wrap-7].map(x=>[x,...p.earth]));
    for(const m of pins){
      const {radiusTop,radiusBottom,height}=m.geometry.parameters;
      assert.deepEqual([radiusTop,radiusBottom,height],m.userData.surface==="stud"?[4,4,32]:[3,3,14]);
    }
    disposeTree(base);
  }
});

test("M8 automatic welds use cabinet W and H even with a resized or offset mounting plate",()=>{
  for(const [w,pw,n] of [[599,560,4],[600,544,6],[600,545,6],[1000,945,6]]){
    const s={...(w===1000?double:spec),width:w,height:800};
    const cfg={mounting:{...mountLayout.standard,width:pw,height:768,dz:1}};
    const p=structureOf(s,cfg);
    const xs=[50,w-50,...n===6?[w/2]:[]];
    assert.deepEqual(p.studs,xs.flatMap(x=>[[x,27.5],[x,772.5]]));
    assert.deepEqual(p.kits.map(k=>k.perUnit),[n,2]);
    assert.deepEqual(p.issues,[]);
    const rows=mountLayout.stations(s,mountLayout.boardRect(s,cfg.mounting),p.config);
    assert.deepEqual(rows.slice(0,2).map(r=>r[1]),[10.5,12.5]);
  }
});

test("custom plate datums keep every anchor stationary and flag uncovered cabinet welds",()=>{
  const s={width:600,height:800,depth:300,model:"AE-101",hinge:"right"};
  const {locate,boardRect,standard,dragBoard,pinHoles}=mountLayout;
  const b={x:35,z:65,width:485,height:520};
  for(let anchor=0;anchor<9;anchor++){
    const m=locate(s,{...standard,anchor,width:b.width,height:b.height},b);
    assert.deepEqual(boardRect(s,m),b);
    const p=structureOf(s,{mounting:m});
    assert.deepEqual(p.origin,[35,65]);
    assert.equal(p.kits[0].perUnit,6);
    assert.match(p.issues[0],/无法覆盖标准焊点/);
    const moved=dragBoard(s,p,4,6,-7);
    assert.deepEqual(boardRect(s,moved.mounting),{...b,x:41,z:58});
    assert.deepEqual(boardRect(s,dragBoard(s,p,2,8,15).mounting),{...b,width:493,height:535});
    assert.deepEqual(structureOf(s,{mounting:{...m,count:6}}).studs[4],[277.5,75]);
  }
  const h=[{face:"mount",type:"circle",diameter:1.5,u:120,v:118,sourceDatum:{to:{x:18,y:20}}},{face:"door",u:10,v:50}];
  const other={...b,width:500,x:41,z:58};
  const right=pinHoles(h,b,other,true);
  assert.deepEqual([right[0].u,right[0].v,right[0].sourceDatum.to],[141,125,{x:39,y:27}]);
  assert.equal(right[1],h[1]);
  assert.equal(pinHoles(h,b,other,false)[0].u,114);
  assert.equal(h[0].u,120);
});

test("right hinge: fit overshooting H2 in local or cabinet coordinates without a leftward jump",()=>{
  const s={width:600,height:800},h={face:"mount",id:"H2",type:"circle",diameter:1.5,u:375,v:60};
  const m={...mountLayout.standard,width:315,height:520,dx:60,dz:90,anchor:6};
  const grown=mountLayout.growPlate(s,m,[h],true,27.5);
  assert.deepEqual(mountLayout.boardRect(s,grown),{x:60,z:90,width:387.75,height:520});
  assert.ok(!grown.fixed);
  const pin={...m,fixed:true,dx:145};
  const fixed=mountLayout.growPlate(s,pin,[h],true,27.5);
  assert.equal(fixed.fixed,true);
  const b=mountLayout.boardRect(s,fixed);
  assert.equal(b.x+b.width,460);
  assert.equal(b.x,72.25);
});
test("custom plate has its own folded mesh, slots, welds, independent hole and edge checks",()=>{
  const spec={width:800,height:1000,depth:300,model:"AE-101",hinge:"right"};
  const mounting={...mountLayout.standard,anchor:6,dx:60,dz:40,width:420,height:290,
    stations:[[25,11,0],[70,18,1],[375,10,0],[395,15,1]]};
  const holes=[{face:"mount",id:"H1",type:"circle",diameter:1.5,u:120,v:175}];
  const p=structureOf(spec,{mounting},{},holes);
  assert.deepEqual(p.issues,[]);
  assert.equal(p.folded,true);
  const root=detailModel({...spec,bodyCuts:holes},p,"plate",0);
  const plate=root.children.find(m=>m.userData.surface==="mount");
  assert.deepEqual(plate.position.toArray(),[60,275,40]);
  assert.deepEqual(p.studs,[[85,51],[130,312],[435,50],[455,315]]);
  const vs=plate.geometry.attributes.position;
  assert.ok(Array.from({length:vs.count},(_,i)=>[vs.getX(i),vs.getY(i)]).some(([x,y])=>Math.abs(x-300.75)<.001&&Math.abs(y-175)<.001));
  const edge=structureOf(spec,{mounting},{},[{...holes[0],v:0.5}]);
  assert.deepEqual(edge.issues,[]);
  const bad=structureOf(spec,{mounting},{},[{...holes[0],u:450},{...holes[0],id:"H77",u:350,v:275}]);
  assert.ok(bad.issues.some(x=>x.includes("超出板面 H1")));
  assert.ok(bad.issues.some(x=>x.includes("缺口靠近孔位 H77")));
  disposeTree(root);
});

test("dragged welds mirror and avoid manual holes, mount slots and rear brackets",()=>{
  const {spec:s}=linked();
  const initial=structureOf(s);
  const config=core.dragCore("stud",s,initial,7,4.5);
  const p=structureOf(s,config);
  assert.deepEqual(p.studs,[57,s.width-57,s.width/2].flatMap(x=>[[x,32],[x,s.height-32]]));
  const shifted=core.dragCore("earth",s,p,13,13);
  const holes=[["back",57,32],["left",s.depth-75,43],["mount",29.5,15],["mount",4,200]]
    .map(([face,u,v],i)=>({id:"H"+i,type:"circle",diameter:6,face,u,v}));
  const bad=structureOf(s,shifted,{},holes,[{x:57,z:32,diameter:10}]);
  assert.deepEqual(bad.earth,[75,43]);
  assert.equal(bad.issues.length,5);
  assert.ok(holes.every(h=>bad.issues.some(v=>v.endsWith(h.id))));
  assert.deepEqual(initial.studs[0],[50,27.5]);
  const locked=structureOf(s,{mount:2,door:1.8},{locked:["mount"],gauge:{mount:3}});
  assert.deepEqual(locked.gauge,{mount:3,door:1.8});
});

test("double door pads slide independently and register on the native socket for either panel thickness",()=>{
  const {spec:s,mounts}=linked();
  const p=structureOf(s,{}, {panel:{top:1.2,bottom:2}});
  assert.equal(createClearance({...s,structure:p},mounts,defaultMotion).at(closed),undefined);
  assert.deepEqual(p.slots.map(v=>[v.x,v.y,v.z,v.issue]),[[500,20,1088.085,""],[500,20,11.915,""]]);
  const shifted=core.dragCore("bottom",s,p,0,9);
  assert.equal(shifted.pad.sealTop,p.pad.sealTop);
  assert.match(structureOf(s,shifted).issues[0],/下胶/);
  assert.match(core.seats(s,{...p.pad,sealDepth:11})[0].issue,/穿入/);
  assert.deepEqual(core.align({...shifted.pad,sealX:7,sealDepth:8}),p.pad);
  for(const mode of ["top","bottom"]){
    const root=detailModel(s,p,mode,0);
    const pad=root.children.find(m=>m.userData.surface==="pad");
    const lip=root.children[0];
    assert.equal(lip.position.y-p.panel[mode],20);
    assert.equal(lip.geometry.parameters.shapes.holes.length,1);
    assert.equal(pad.position.y+p.pad.sealThickness/2,20);
    disposeTree(root);
  }
  assert.deepEqual(structureOf(s,{},{slots:[]}).slots,[]);
});

test("fold and earth adjustments detect collisions with existing internal equipment",()=>{
  const {spec:s}=linked();
  const parts=[{name:"支架",bounds:[28,s.depth-38,50,41,s.depth-35,100]},
    {name:"导轨",bounds:[2,55,23,12,75,40]}];
  const run=cfg=>core.structure(s,{...core.coreDefault,...cfg},structureOf(s),core.padOf(defaultLink),[],[],{crossbars:{parts}});
  assert.deepEqual(run({}).issues,["支架与安装板或折边重叠","导轨与接地螺柱重叠"]);
  assert.deepEqual(run({fold:1,earthBase:75}).issues,[]);
});

test("Double MS813 keeps one active leaf, symmetric centres and two true cuts after handing and resizing",()=>{
  for(const s of [spec,{...spec,hinge:"left"},{...spec,model:"AE-202",width:1000,height:1100}]){
    const c={...panels.defaults,lock:{...panels.stock(s,"MS813",2),cut:true}};
    const start=panels.layout(s,c,sheet([]));
    assert.equal(start.groups.length,2);
    assert.deepEqual(start.faults,[]);
    assert.equal(start.holes.length,2);
    const moved=panels.move(s,c,c.lock,"l1",0,15);
    const a=panels.layout(s,moved,sheet([]));
    assert.ok(Math.abs(a.holes[0].v+a.holes[1].v-(s.height-6))<1e-5);
    assert.ok(Math.abs(a.holes[0].v-start.holes[0].v+15)<1e-5);
    assert.ok(a.holes.every(h=>h.face===panels.mainFace(s)&&h.width===21.2));
    const b=panels.move(s,c,{...c.lock,sync:false},"l0",0,-12);
    assert.equal(b.lock.bottom,c.lock.bottom);
  }
});
test("Drawing locks are independent contours and never punch twice",()=>{
  for(const [kind,n] of [["MS705",1],["MS713-C",1],["MS830",4],["MS821",3],["MS813",1]]){
    const p={...panels.defaults,lock:{...panels.stock(spec,kind,1),cut:true}};
    const plan=panels.layout(spec,p,sheet([]));
    assert.equal(plan.holes.length,n);
    assert.deepEqual(plan.faults,[]);
    const bare=panels.layout(spec,{...p,lock:{...p.lock,cut:false}},sheet([]));
    assert.equal(bare.holes.length,0);
    assert.equal(plan.groups.length,1);
  }
});
test("Vent footprints stay in drawing coordinates on both hands and reserve welds and manual holes",()=>{
  for(let i=0;i<6;i++){
    const v={...panels.makeVent("door",i),cut:true};
    const p={...panels.defaults,vents:[v]};
    const plan=panels.layout(spec,p,{...sheet([]),lockPlan:[]});
    assert.equal(plan.holes.length,5);
    assert.deepEqual(plan.faults,[]);
    const h=plan.holes[0];
    assert.equal(h.width,panels.drawings.vents[i].size);
    assert.equal(plan.holes[4].u-plan.holes[1].u,panels.drawings.vents[i].pitch);
    assert.match(panels.layout(spec,p,sheet([]),[{...h,id:"H99"}]).faults[0],/H99/);
    assert.match(panels.layout(spec,{...p,vents:[v,v]},sheet([])).faults[0],/重叠/);
    assert.equal(panels.layout(spec,{...p,vents:[{...v,cut:false}]},{...sheet([]),lockPlan:[]}).holes.length,0);
  }
  assert.equal(panels.ventPatch(panels.makeVent("left",5),{kit:"filter"}).cut,false);
  const v=panels.makeVent("left",0,35,45);
  assert.equal(panels.duplicate(spec,v,true).face,"right");
  assert.equal(panels.duplicate({...spec,model:"AE-202"},{...v,face:"door"},true).face,"door_right");
  for(const hinge of ["left","right"]){
    const right=hinge==="right",s={...spec,hinge};
    for(const face of ["left","right","back","door"]){
      const frame=panelMesh.frame(s,face);
      const p=frame.position.clone().set(90,0,170);
      frame.localToWorld(p);
      if(face==="left"||face==="right"){
        assert.ok(Math.abs(p.x-((face==="left")===right?s.width:0))<.001);
        assert.equal(p.y,s.depth-90);
      }else assert.equal(p.x,right?panels.span(s,face).width-90:90);
      assert.equal(p.z,170);
    }
  }
});
test("A single vent cut is shared by two parts and travels with its leaf, not the body",()=>{
  const s={...spec,model:"AE-202",width:1000,height:1100};
  const cfg={...panels.defaults,vents:[panels.makeVent("door_right"),panels.makeVent("left")].map(v=>({...v,cut:true})),brace:{inset:34,end:35}};
  const p=panels.layout(s,cfg,{...sheet([]),lockPlan:[]});
  const plan=structureOf(s,{panels:cfg});
  const scene={...s,structure:{...plan,panels:{config:cfg,holes:p.holes}}};
  const {base,doors}=enclosure(scene,undefined,true,true,true);
  lockDoors(base,doors,scene,[],[]);
  assert.equal(doors.right.userData.sketch.geometry.userData.omitted,0);
  assert.equal(doors.left.userData.sketch,undefined);
  const groups={};
  base.traverse(o=>{if(o.userData.pick)groups[o.userData.pick]=o;});
  const point=o=>o.getWorldPosition(o.position.clone());
  const side=point(groups.v1),before=point(groups.v0);
  doors.right.parent.rotation.z=.7;
  assert.ok(point(groups.v0).distanceTo(before)>100);
  assert.ok(point(groups.v1).distanceTo(side)<1e-6);
  assert.equal(groups.b0.children[2].geometry.userData.omitted,0);
  assert.equal(p.brace.length,1030);
  disposeTree(base);
});
test("A custom MS821 rod only blocks the matching leaf of an AE-202",()=>{
  const s={...spec,model:"AE-202",width:1000,height:1100};
  const lock={...panels.stock(s,"MS821"),edge:165};
  const faults=face=>panels.layout(s,{...panels.defaults,lock,vents:[panels.makeVent(face,0,200/3,25)]},sheet([])).faults;
  assert.deepEqual(faults("door"),[]);
  assert.match(faults("door_right")[0],/与锁杆重叠/);
});

const bars=bar.crossCodes.map(code=>({...make(code,code),targets:["AE-101","AE-202"]}));
test("1U V2 · 柜高只联动图纸版的默认数量，手调、旧版本和独立支架不联动",()=>{
  const [old,bracket]=bars,panel={...old,version:2};
  const draft={model:spec.model,dimensions:{height:"800"},parts:[]};
  assert.equal(initialUnits(panel,draft),4);
  assert.equal(initialUnits(panel,draft,2),4);
  assert.equal(initialUnits(panel,{...draft,dimensions:{height:"1000"},model:"AE-202"}),5);
  assert.equal(initialUnits(panel,{...draft,dimensions:{height:"900"}}),1);
  assert.equal(initialUnits(old,draft),1);
  assert.equal(initialUnits(bracket,draft),1);
  const parts=[{...panel,perUnit:4},{...bracket,perUnit:4}];
  const tall=resizePanels(parts,spec.model,"800","1000");
  assert.deepEqual(tall.map(p=>p.perUnit),[5,4]);
  assert.deepEqual(resizePanels(tall,spec.model,1000,800),parts);
  assert.equal(resizePanels(parts,spec.model,800,900),parts);
  assert.equal(resizePanels(parts,spec.model,800,1000,{crossbars:{[panel.code]:[{lift:160,offset:0}]}}),parts);
  for(const item of [{...old,perUnit:4},{...panel,perUnit:3}]){
    assert.equal(initialUnits(panel,{...draft,parts:[item]}),item.perUnit);
    assert.equal(resizePanels([item],spec.model,800,1000)[0],item);
  }
});
test("1U V2 · 横装画布、BOM 和模型按同一安装面排布，V1 仍使用归档模型",()=>{
  const [old,bracket]=bars,panel={...old,version:2,modelHistory:[old]};
  const tall={...spec,height:1000,depth:200};
  assert.ok(bar.crossAvailable(panel,spec));
  assert.ok(!bar.crossModel({...panel,version:3})&&!bar.crossModel({...bracket,version:3}));
  assert.deepEqual(catalogMeasure({...panel,modelVersion:2},[]),{material:"冷轧板",gauge:"2 mm"});
  const rows=bar.panelRows(spec);
  assert.deepEqual(bar.planCrossbars(spec,rows).parts.map(p=>p.centre),[700,550,400,250].map(z=>[300,175,z]));
  const next=bar.resizeCrossRows(rows,spec,tall);
  const seats=bar.planCrossbars(tall,next);
  assert.deepEqual(seats.parts.map(p=>p.centre),[900,750,600,450,300].map(z=>[300,125,z]));
  assert.deepEqual(seats.parts[0].points,[[62,125,887.5],[62,125,912.5],[538,125,887.5],[538,125,912.5]]);
  assert.deepEqual(bar.crossSettings(next),{});
  const doc=sheet([[panel,5]],tall);
  doc.fixingPlan={crossbars:bar.planCrossbars(tall,next.map(e=>({...e,id:panel.id}))),stations:[],settings:defaultFixing};
  const model=planAssembly(doc,[panel]);
  assert.equal(model.mounts.length,5);
  assert.ok(model.mounts.every(m=>m.hardware==="crossbar"&&!m.issue));
  assert.deepEqual(bar.crossSteps(doc,[panel],rows).map(s=>[s.type,s.qty]),[["quantity",4]]);
  const legacy=sheet([[old]]);
  legacy.fixingPlan={crossbars:bar.planCrossbars(spec,[barRow(old)]),stations:[],settings:defaultFixing};
  assert.equal(planAssembly(legacy,[panel]).mounts[0].material.version,1);
  const custom=bar.panelRows(spec,4,[{lift:250,offset:15,support:32}]);
  assert.equal(bar.resizeCrossRows(custom,spec,tall),custom);
  assert.equal(bar.crossSettings(custom)[old.code][0].support,32);
  const free={...barRow(bracket),automatic:true};
  const mix=bar.seatBrackets(spec,[free,...rows]);
  assert.deepEqual(bar.planCrossbars(spec,mix).issues,[]);
  assert.deepEqual(bar.seatBrackets(spec,[barRow(bracket),...rows])[0].position,{lift:0,offset:0});
});
test("Crossbar slot centres match their ear plane and the raw folded parts keep their size",()=>{
  for(const material of bars){
    const panel=material.code===bar.cross.panel;
    const ear=panel?2:36;
    const part={vertices:[[0,0,panel?0:-10.5],[498,0,ear],[0,69,panel?10:36]],triangles:[[0,1,2]]};
    const mesh=accessory({parts:[part]},{id:material.code,material,profile:"panel",hardware:"crossbar"});
    for(const centre of [[300,130,400],[580,178,530],[300,130,400]]){
      seatCrossbar(mesh,material.code,centre);
      crossMarkers(mesh,true);
      const marks=mesh.children[1].children,points=bar.crossPoints(...centre);
      assert.equal(marks.length,4);
      const local=mesh.children[0];
      const world=(x,y,z)=>local.localToWorld(mesh.position.clone().set(x,y,z)).toArray().map(n=>Math.round(n*100)/100);
      for(const [i,[x,y]] of [[11,22],[11,47],[487,22],[487,47]].entries()){
        assert.deepEqual(world(x,y,ear),points[i]);
        assert.ok(marks[i].getWorldPosition(mesh.position.clone()).distanceTo(mesh.position.clone().fromArray(points[i]))<1e-6);
      }
      assert.equal(world(498,0,0)[0]-world(0,0,0)[0],498);
      assert.equal(world(0,69,0)[2]-world(0,0,0)[2],69);
      assert.equal(world(0,0,part.vertices[2][2])[1]-world(0,0,part.vertices[0][2])[1],panel?10:46.5);
      crossMarkers(mesh,false);
      assert.equal(mesh.children[1].visible,false);
    }
    disposeTree(mesh);
  }
});
test("Changing cabinets disposes each front and side guide",()=>{
  const frame=crossFrame(spec);
  assert.equal(frame.children.length,6);
  let released=0;
  for(const line of frame.children){
    line.material.addEventListener("dispose",()=>released++);
    line.geometry.addEventListener("dispose",()=>released++);
  }
  disposeTree(frame);
  assert.equal(released,12);
});
const barRow=(m,lift=0,offset=0)=>({id:m.id,code:m.code,position:{lift,offset}});
test("凹凸支架 V2 · 单双门首件距底125、距背75，独立选配及额外排避让",()=>{
  const bracket={...bars[1],version:2},free={...barRow(bracket),modelVersion:2,automatic:true};
  assert.ok(bar.crossAvailable(bracket,spec));
  assert.ok(!bar.crossModel({...bracket,modelCode:"other"}));
  assert.deepEqual(catalogMeasure({...bracket,modelVersion:2},[]),{material:"冷轧板",gauge:"1.5 mm"});
  for(const [model,width] of [["AE-101",600],["AE-202",1000]]){
    const s={...spec,model,width},tall={...s,height:1000,depth:200};
    const draft={model,dimensions:{height:"800"},parts:[]};
    assert.equal(initialUnits(bracket,draft,4),1);
    assert.equal(initialUnits(bracket,{...draft,parts:[{...bracket,perUnit:3}]}),3);
    assert.deepEqual(bar.seatBrackets(s,[]),[]);
    const rows=bar.seatBrackets(s,[free]);
    assert.deepEqual(bar.planCrossbars(s,rows).parts.map(p=>p.centre),[[width/2,175,125]]);
    assert.deepEqual(bar.crossSettings(rows),{});
    const next=bar.resizeCrossRows(rows,s,tall);
    assert.deepEqual(bar.planCrossbars(tall,next).parts.map(p=>p.centre),[[width/2,125,125]]);
    const other={...tall,height:900};
    const old=bar.resizeCrossRows(next,tall,other);
    assert.deepEqual(bar.planCrossbars(other,old).parts[0].centre,[width/2,97.5,450]);
    assert.deepEqual(bar.resizeCrossRows(old,other,s),rows);
    const manual={...free,automatic:false,position:{lift:-180,offset:12,support:32}};
    assert.equal(bar.resizeCrossRows([manual],s,tall)[0],manual);
    assert.deepEqual(bar.crossSettings([manual]),{[bracket.code]:[manual.position]});
    for(const box of [s,tall]){
      const panels=bar.panelRows(box),pair=[free,{...free,id:"second"}];
      const mixed=bar.seatBrackets(box,[...pair,...panels]);
      const plan=bar.planCrossbars(box,mixed);
      assert.deepEqual(plan.issues,[]);
      assert.deepEqual(plan.parts[0].centre,[width/2,box.depth-75,125]);
      assert.equal(plan.parts[1].centre[1],box.depth-75);
      assert.ok(Math.abs(plan.parts[1].centre[2]-125)>=69);
      assert.deepEqual(mixed.slice(2),panels);
      assert.deepEqual(bar.seatBrackets(box,[...panels,...pair]).slice(-2),mixed.slice(0,2));
    }
  }
});
test("凹凸支架 V2 · 安装耳和网格实装朝柜后，限位、槽心与 V1 存档分开",()=>{
  const legacy=bars[1],bracket={...legacy,version:2,modelHistory:[legacy]};
  const box={...spec,height:1000,depth:200};
  const rows=bar.seatBrackets(box,[{...barRow(bracket),modelVersion:2,automatic:true}]);
  const plan=bar.planCrossbars(box,rows),part=plan.parts[0];
  assert.deepEqual(part.bounds,[51,123.5,90.5,549,170,159.5]);
  assert.deepEqual(part.size,[498,69,46.5]);
  assert.equal(bar.moveCrossbar(part,plan,box,0,200,false).position.offset,30);
  assert.equal(bar.moveCrossbar(part,plan,box,0,-200,false).position.offset,-73.5);
  assert.match(bar.planCrossbars(box,[{...rows[0],position:{lift:0,offset:31}}]).issues[0],/进深/);
  const doc=sheet([[bracket]],box);
  doc.fixingPlan={crossbars:plan,stations:[],settings:defaultFixing};
  const mounted=planAssembly(doc,[bracket]);
  assert.deepEqual(mounted.checks,[]);
  assert.equal(mounted.mounts.length,1);
  const mount=mounted.mounts[0];
  const mesh=accessory({parts:[{vertices:[[0,0,0],[498,0,1.5],[0,69,46.5]],triangles:[[0,1,2]]}]},mount);
  locate(mesh,mount,box,false);
  const world=(x,y,z)=>mesh.children[0].localToWorld(mesh.position.clone().set(x,y,z)).toArray().map(n=>Math.round(n*100)/100);
  assert.deepEqual(world(0,0,0),[51,123.5,90.5]);
  assert.deepEqual(world(498,69,46.5),[549,170,159.5]);
  for(const [i,[x,y]] of [[11,22],[11,47],[487,22],[487,47]].entries())assert.deepEqual(world(x,y,1.5),part.points[i]);
  disposeTree(mesh);
  assert.deepEqual(bar.crossSteps(doc,[bracket],[]).map(s=>[s.type,s.qty]),[["remove",0]]);
  const saved=sheet([[legacy]],box);
  saved.fixingPlan={...doc.fixingPlan,crossbars:bar.planCrossbars(box,[barRow(legacy)])};
  const prior=planAssembly(saved,[bracket]).mounts[0];
  assert.equal(prior.material.version,1);
  assert.deepEqual(prior.crossbar.bounds,[51,51,465.5,549,97.5,534.5]);
});
test("Changing SKU preserves all four slot centres, while height and depth follow cabinet size",()=>{
  for(const s of [spec,double]){
    const one=bars.map(m=>bar.planCrossbars(s,[barRow(m,75,20)]).parts[0]);
    assert.deepEqual(one[0].points,one[1].points);
    assert.deepEqual(one[1].centre,[s.width/2,142.5,s.height/2+75]);
    const next=bar.planCrossbars({...s,height:s.height+200,depth:310},[barRow(bars[1],75,20)]);
    assert.deepEqual(next.parts[0].centre,[s.width/2,172.5,s.height/2+175]);
    assert.deepEqual(next.parts[0].size,[498,69,46.5]);
    const doc=sheet([[bars[0]],[bars[1]]],s);
    assert.equal(planAssembly(doc,bars).mounts.length,0);
    const crossbars=bar.planCrossbars(s,[barRow(bars[0],100),barRow(bars[1],-100)]);
    doc.fixingPlan={crossbars,stations:[],settings:defaultFixing};
    const trial=planAssembly(doc,bars);
    assert.equal(trial.mounts.length,2);
    assert.ok(trial.mounts.every(m=>fixedToBody(m)&&!m.issue));
    assert.equal(planAssembly(doc,bars,[{id:bars[1].id,placement:{}}]).mounts.length,1);
    assert.equal(planAssembly(doc,bars.map(m=>({...m,version:2}))).mounts.length,0);
  }
});
test("Adding, copying and snapping rows respects pitch, stock, depth and current positions",()=>{
  const p=barRow(bars[0],0,21);
  const plan=bar.planCrossbars(spec,[p]);
  assert.deepEqual(bar.newCrossPosition(spec,plan,p.code,p.position,true),{lift:-100,offset:21});
  const short={...spec,height:112};
  assert.equal(bar.newCrossPosition(short,bar.planCrossbars(short,[p]),p.code,p.position,true),undefined);
  const pair=bar.planCrossbars(spec,[p,barRow(bars[1],100)]);
  assert.deepEqual(bar.moveCrossbar(pair.parts[1],pair,spec,-101,19,true).position,{lift:-100,offset:21});
  assert.deepEqual(bar.moveCrossbar(pair.parts[1],pair,spec,-101,19,false).position,{lift:-101,offset:19});
  assert.deepEqual(bar.moveCrossbar(pair.parts[1],pair,spec,800,-300,true).position,{lift:364,offset:-53.5});
  assert.match(bar.planCrossbars(spec,[p,barRow(bars[1],69-1,42)]).issues[0],/同排/);
  assert.match(bar.planCrossbars({...spec,width:500},[p]).issues[0],/净宽/);
  assert.match(bar.planCrossbars(spec,[barRow(bars[1],0,-54)]).issues[0],/进深/);
});
test("Row changes restore a removed SKU before setting quantity, without changing saved defaults",()=>{
  const [a,b]=bars,doc=sheet([[a,2]]);
  doc.edits={prior:{id:b.id,type:"remove"}};
  const row=barRow(b);
  assert.deepEqual(bar.crossSteps(doc,bars,[row]).map(s=>[s.type,s.id,s.qty]),
    [["remove",a.id,0],["restore","prior",undefined],["quantity",b.id,1]]);
  const prior={[a.id]:[{lift:125,offset:-15}]};
  assert.deepEqual(bar.crossSettings([row],prior,[barRow(a)]),{...prior,[b.id]:[row.position]});
  assert.deepEqual(bar.crossSettings([row],prior),{[b.id]:[row.position]});
  assert.deepEqual(bar.crossSettings([],prior),{});
});
test("Fixed rows are obstacles to moving door accessories and the inner door",()=>{
  const bin={id:"bin",profile:"box",material:a4,rule:initialRule("box"),hand:"right",
    x:300,y:397,w:270,h:230,size:[270,230,30]};
  for(const offset of [-93,0]){
    const p=bar.planCrossbars(spec,[barRow(bars[0],0,offset)]).parts[0];
    const m=bar.crossMount(p,bars[0]);
    checkDoorClearance([bin,m],spec);
    assert.equal(!!m.issue,offset<0);
    assert.equal(!!createClearance(spec,[bin,m],defaultMotion).at(closed),offset<0);
    const {mounts}=doorAssembly(spec,doorPlan(spec,{recess:80}));
    const reset=bar.crossMount(p,bars[0]);
    checkDoorClearance([...mounts,reset],spec);
    assert.equal(!!reset.issue,offset<0);
    assert.equal(!!mounts.find(m=>m.inner.kind==="leaf").issue,offset<0);
  }
});
test("Moving envelopes distinguish the stepped seam, a fitting and a clear open leaf",()=>{
  const {mounts,spec:box}=rig(double,8);
  const at=(left,right)=>motionIssues(box,mounts,{left,right});
  assert.equal(at(0,0).size,0);
  assert.match(at(1,0).get("seam"),/重叠/);
  assert.match(at(82,0).get("seam"),/先开右门/);
  assert.equal(at(82,82).size,0);
  const fixture={...mounts[0],hardware:undefined,profile:"box",id:"box",material:a4,x:18,y:62,w:30,h:60,
    size:[30,60,30],rule:{side:"inside"}};
  mounts.push(fixture);
  assert.match(at(0,90).get("box"),/重叠/);
  fixture.x=210;
  assert.equal(at(90,90).size,0);
});

const seal=make("30215000004","JN-AE-DOUBLE-SEAL");
function linked(inputs={},dimensions={}) {
  const s=sheet([[seal,2],[big],[short],[long]],{model:"AE-202",width:1000,height:1100,...dimensions});
  s.linkage={settings:{...defaultLink,...inputs}};
  return planAssembly(s,[seal,big,short,long]);
}
test("A short cabinet can trial a balanced shaft without changing the default gaps or rigid ends",()=>{
  for(const reverse of [true,false]){
    const c={...defaultLink,reverse};
    const original=linked(c,{height:550});
    assert.match(original.checks[0].reason,/直杆段不足/);
    const lock=original.mounts.find(m=>m.material.id===big.id);
    const lift=balancedLift(lock.y,lock.rotation,544,c);
    assert.equal(lift,15);
    const fixed=linked({...c,lift},{height:550});
    assert.deepEqual(fixed.checks,[]);
    assert.deepEqual(fixed.mounts.filter(m=>m.rod).map(m=>m.h),[230.5,230.5]);
    assert.equal(c.lift,0);
    assert.equal(balancedLift(247,0,494,c),undefined);
    assert.equal(balancedLift(272,0,544,{...c,automatic:false}),undefined);
    assert.equal(balancedLift(272,2,544,c),-15);
    assert.equal(balancedLift(397,0,794,c),undefined);
  }
});
test("link rods to the real shaft point and holding gaps, not half the outer height",()=>{
  for (const height of [801,1100,1200,1700]) for (const reverse of [true,false]) {
    const {mounts,checks}=linked({lift:21,topGap:26,bottomGap:38,reverse},{height});
    const rods=mounts.filter(m=>m.rod);
    assert.deepEqual(checks,[]);
    assert.equal(rods.length,2);
    const shaft=(height-6)/2+21-15;
    for (const m of rods) {
      assert.equal(m.issue,"");
      assert.equal(m.direction===1,(m.material.id===short.id)!==reverse);
      assert.equal(m.y-m.direction*(m.h/2-8.5),shaft);
      assert.equal(m.y+m.direction*m.h/2,m.direction===1?height-6-26:38);
    }
  }
  const dims=linked().mounts.filter(m=>m.rod).map(m=>m.h);
  assert.deepEqual(dims,[520.5,490.5]);
  assert.equal(linked({}, {height:1200}).mounts.find(m=>m.direction===1).rod.extension,49.9);
  const bad=linked({automatic:false,topLength:223,bottomLength:580});
  assert.match(bad.checks[0].reason,/直杆段/);
  assert.match(bad.mounts.find(m=>m.direction<0).issue,/超出门板/);
  assert.equal(linked({lift:800}).checks.length,2);
});
test("resize only the straight shaft, leave both ends rigid and the source mesh untouched",()=>{
  for (const m of linked({lift:31}).mounts.filter(m=>m.direction)) {
    const {stock,start,end}=rodProfile(m.material.code);
    const xs=[0,8.5,start,(start+end)/2,end,stock-15,stock];
    const mesh={parts:[{vertices:xs.map(x=>[x,1,2]),triangles:[[0,1,2]]}]};
    const obj=accessory(mesh,m);
    const pos=obj.children[0].children[0].geometry.getAttribute("position");
    const diff=m.h-stock;
    for (let i=0;i<xs.length;i++) {
      const expected=xs[i]+(i<3?0:i===3?diff/2:diff);
      assert.ok(Math.abs(pos.getX(i)-expected)<.0001);
      assert.equal(pos.getY(i),1);
      assert.equal(pos.getZ(i),2);
      assert.equal(mesh.parts[0].vertices[i][0],xs[i]);
    }
    disposeTree(obj);
  }
});
test("upper and lower pads stay on the cabinet while both watertight foam loops follow the doors",()=>{
  const {spec,mounts}=linked({sealTop:11,sealBottom:9,sealX:-7,sealHeight:16});
  const {base,doors}=enclosure(spec,undefined,true,true);
  const pads=mounts.filter(m=>m.hardware==="seal");
  assert.deepEqual(pads.map(m=>[m.x,m.y]),[[493,1081],[493,17]]);
  const fixed=pads.map(m=>{
    const obj=accessory({parts:[]},m);base.add(obj);locate(obj,m,spec,false);return obj;
  });
  const paths=sealPaths(spec,doors,defaultLink,false);
  assert.equal(paths.length,2);
  for (const path of paths) {
    const edges=new Map(),index=path.geometry.index.array;
    for(let i=0;i<index.length;i+=3) for(let j=0;j<3;j++){
      const a=index[i+j],b=index[i+(j+1)%3];
      const key=Math.min(a,b)+"/"+Math.max(a,b);
      edges.set(key,(edges.get(key)||0)+1);
    }
    assert.ok([...edges.values()].every(n=>n===2));
    path.geometry.computeBoundingBox();
    const {min,max}=path.geometry.boundingBox;
    assert.equal(min.x,11);assert.equal(max.x,495-11);
    assert.equal(max.y-min.y,6);
    const world=()=>path.localToWorld(path.position.clone().set(100,2,20));
    const p=world();
    path.parent.parent.rotation.z+=.7;
    assert.ok(world().distanceTo(p)>1);
    assert.deepEqual(fixed.map(o=>o.getWorldPosition(o.position.clone()).x),[493,493]);
  }
  assert.ok(Math.abs(foamPath(495,1094,defaultLink).length-(2*(495+1094-68-64)+32*Math.PI))<.0001);
  assert.equal(sealPaths(spec,doors,{...defaultLink,foam:false},false).length,0);
  assert.equal(sealPaths(spec,doors,{...defaultLink,inset:300},false).length,0);
  assert.match(linked({sealTop:1090}).mounts.find(m=>m.hardware==="seal").issue,/超界/);
  disposeTree(base);
});

test("one cabinet, root rows only, hinge hand and double-door copies",()=>{
  const records=[hinge,small,a3];
  const s=sheet([[hinge,3],[small],[a3],[small,2,1]]);
  const first=planAssembly(s,records);
  assert.equal(first.mounts.length,5);
  assert.deepEqual(first.mounts.slice(0,3).map(m=>m.y),[57.5,400,742.5]);
  assert.equal(first.mounts[3].x,55);
  assert.equal(first.mounts[4].x,297.5);
  s.spec.hinge="left";
  s.spec.width=700;
  assert.equal(planAssembly(s,records).mounts[3].x,640);
  const double=planAssembly(sheet([[hinge,6],[a3,2]],{model:"AE-202",width:1000}),records);
  assert.deepEqual(double.mounts.map(m=>m.hand),["left","right","left","right","left","right","right","left"]);
  assert.equal(double.mounts.filter(m=>m.issue).length,0);
  assert.equal(planAssembly(sheet([[a3]]),records).mounts.length,1);
});
test("full length rods follow the upright lock, can swap and report overflow, roof hardware stays on frame",()=>{
  const records=[short,long,ring,big];
  const s=sheet([[short],[ring,2],[big],[long]],{height:1100});
  const plan=planAssembly(s,records);
  assert.deepEqual(plan.mounts.filter(m=>m.direction).map(m=>[m.direction,m.h,!!m.issue]),[[1,520.6,false],[-1,854.6,true]]);
  const flipped=planAssembly(s,records,[],true).mounts.filter(m=>m.direction);
  assert.deepEqual(flipped.map(m=>m.direction),[-1,1]);
  assert.ok(flipped[1].issue.includes("门板"));
  assert.deepEqual(plan.mounts.filter(m=>m.hardware==="ring").map(m=>[m.x,m.y]),[[50,1100],[550,1100]]);
  s.spec.height=1800;
  assert.equal(planAssembly(s,records).mounts.filter(m=>m.issue).length,0);
  s.rows=s.rows.filter(r=>r.code!==big.code);
  assert.equal(planAssembly(s,records).checks.length,2);
});
test("disabled, mismatched, missing and overlapping models never count as placed",()=>{
  const both=sheet([[a3],[a4]]);
  assert.equal(planAssembly(both,[a3,a4]).mounts.filter(m=>m.issue).length,2);
  const s=sheet([[a4]]);
  assert.equal(planAssembly(s,[{...a4,version:2}]).checks.length,1);
  assert.equal(planAssembly(s,[]).checks.length,1);
  const rule=initialRule("box");
  const disabled={...a4,fitting:{...a4.fitting,rules:{"AE-101":{...rule,enabled:false}}}};
  assert.equal(planAssembly(s,[disabled]).mounts.length,1); // frozen rule
  assert.equal(planAssembly(sheet([[disabled]]),[a4]).mounts.length,0);
  const custom={...a4,fitOverrides:{"AE-101:right":[{...rule,x:25}]}};
  assert.equal(planAssembly(s,[a4],[custom]).mounts[0].x,322.5);
  assert.ok(planAssembly(sheet([[a4]],{width:200}),[a4]).mounts[0].issue);
});
test("rod meshes remain full size and move with the leaf, while body fittings stay fixed",()=>{
  const records=[short,long,big,hinge,ring];
  const s=sheet([[short],[long],[big],[hinge,3],[ring,2]],{height:1800});
  const {spec,mounts}=planAssembly(s,records);
  const {base,doors}=enclosure(spec,undefined,true);
  for (const m of mounts.filter(m=>m.direction)) {
    const model={parts:[{vertices:[[0,0,0],[m.h,0,0],[0,1,0]],triangles:[[0,1,2]]}]};
    const obj=accessory(model,m);
    doors.right.add(obj);
    locate(obj,m,spec,false);
    const p=x=>obj.children[0].localToWorld(obj.position.clone().set(x,0,0));
    assert.ok(Math.abs(p(m.h).z-p(0).z-m.direction*m.h)<.0001);
    assert.ok(Math.abs(p(8.5).z-(spec.height/2-15))<.0001);
  }
  const ringOnTop=mounts.find(m=>m.hardware==="ring");
  const eye=accessory({parts:[{vertices:[[-20,0,31],[20,0,31],[0,0,-26]],triangles:[[0,1,2]]}]},ringOnTop);
  base.add(eye);
  locate(eye,ringOnTop,spec,false);
  doors.right.parent.rotation.z=2;
  const bottom=eye.children[0].localToWorld(eye.position.clone().set(0,0,31));
  assert.equal(bottom.z,spec.height);
  assert.equal(bottom.x,50);
  disposeTree(base);
});
test("manual overrides take priority over built-in placements and no seal position is invented",()=>{
  const seal=make("30215000004","JN-AE-DOUBLE-SEAL");
  const custom={...hinge,fitting:{template:"panel",size:[20,20,15],revision:1,rules:{"AE-101":initialRule("panel")}}};
  const plan=planAssembly(sheet([[seal,2],[custom]]),[seal,hinge]);
  assert.equal(plan.checks[0].reason,"待设置安装规则");
  assert.equal(plan.mounts.length,1);
  assert.equal(plan.mounts[0].hardware,undefined);
});
test("document box back flange is flush and CAD single right door rotates with its accessory",()=>{
  const model={parts:[{vertices:[[0,0,0],[270,0,0],[0,230,30]],triangles:[[0,1,2]]}]};
  const m=planAssembly(sheet([[a4]]),[a4]).mounts[0];
  const {base,doors}=enclosure(spec,{...model,parts:[{...model.parts[0],id:"door",group:"door_right"}],
    doorHinge:"right",dimensions:{width:600,height:800,depth:250}},true);
  assert.equal(doors.right.children.length,1);
  const obj=accessory(model,m);
  doors.right.add(obj);
  locate(obj,m,spec,false);
  const point=(x,y,z)=>obj.children[0].localToWorld(obj.position.clone().set(x,y,z));
  assert.ok(Math.abs(point(0,230,30).y-2)<.0001);
  assert.ok(Math.abs(point(0,0,0).y-32)<.0001);
  doors.right.parent.rotation.z=1.2;
  assert.ok(point(0,230,30).y<0);
  disposeTree(base);
});

test("Lock openings keep real through area in both face directions and restore the door after removal",()=>{
  for(const hand of ["left","right"]) for(const model of [small,big]) {
    const s=sheet([[model]],{hinge:hand});
    const {spec:box,mounts:[m]}=planAssembly(s,[model]);
    const holes=lockPattern(m,box);
    assert.equal(holes.length,model===small?1:3);
    const {base,doors}=enclosure(box);
    const door=doors[hand];
    lockDoors(base,doors,box,[m],[],hand);
    assert.equal(door.userData.sheet.visible,false);
    const sketch=door.userData.sketch;
    assert.equal(sketch.visible,true);
    const p=sketch.geometry.getAttribute("position");
    let area=0;
    for(let i=0;i<p.count;i+=3) {
      if (![0,1,2].every(k=>Math.abs(p.getY(i+k))<.001)) continue;
      area+=Math.abs((p.getX(i+1)-p.getX(i))*(p.getZ(i+2)-p.getZ(i))-
        (p.getZ(i+1)-p.getZ(i))*(p.getX(i+2)-p.getX(i)))/2;
    }
    const theoretical=model===small?21.2**2:2*(18.5*42+6*4+Math.PI*3**2/2)+Math.PI*2.6**2;
    assert.ok(Math.abs(595*794-area-theoretical)<.1);
    lockDoors(base,doors,box,[{...m,y:m.y+27}],[],hand);
    assert.notEqual(door.userData.sketch,sketch);
    assert.equal(sketch.parent,null);
    lockDoors(base,doors,box,[],[]);
    assert.equal(door.userData.sheet.visible,true);
    assert.equal(door.userData.sketch,undefined);
    disposeTree(base);
  }
});

test("Project drag applies linkage lift only once and retains the MS821 opening centre",()=>{
  const data=sheet([[big],[short],[long]],{model:"AE-202",width:1000,height:1100});
  data.linkage={settings:{...defaultLink,lift:29}};
  data.lockPlan=[];
  const rule={...initialRule("lock"),x:35,y:12};
  const calc=(rule)=>planAssembly(data,[big,short,long],[],false,2,data.linkage.settings,{[big.id+"/0"]:{rule}});
  const [lock,...rods]=calc(rule).mounts;
  assert.equal(lock.y,588);
  assert.deepEqual(lockPattern(lock,calc(rule).spec).map(h=>[h.face,h.u,h.v]),[
    ["door_right",460,616.5],["door_right",460,559.5],["door_right",460,588]]);
  const move=positionRule(calc(rule).spec,lock,lock.x,lock.y+41);
  const [m,up,down]=calc(move).mounts;
  assert.equal(m.y,629);
  assert.equal(up.h,rods[0].h-41);
  assert.equal(down.h,rods[1].h+41);
  assert.equal(lockPattern({...m,rule:{...m.rule,cut:false}},calc(rule).spec).length,0);
});

test("External core and internal tongue follow named features, independent of cap order",()=>{
  const part=name=>({name,vertices:[[0,0,0],[1,0,0],[0,1,0]],triangles:[[0,1,2]]});
  const names=["H_锁芯_工具孔","H_后安装板_尺寸待核验","H_后部传动壳_无内部齿轮","R_锁舌_轴心至端44"];
  for(const model of [small,big]) for(const sequence of [names,[...names].reverse()]){
    const {spec:box,mounts:[m]}=planAssembly(sheet([[model]],{thickness:1.5}),[model]);
    const mesh=accessory({parts:sequence.map(part)},m,box);
    const pieces=mesh.children[0].children;
    assert.equal(pieces[sequence.indexOf(names[0])].position.z,0);
    const i=model===small?3:2;
    assert.equal(pieces[sequence.indexOf(names[i])].position.z,model===small?-1:-2);
    disposeTree(mesh);
  }
});

function lockScene(s=spec,lock=small,x,reverse=false) {
  const items=lock===big?[lock,short,long]:[lock];
  const data=sheet(items.map(m=>[m]),{...s,thickness:1.5});
  const custom=x===undefined?undefined:{[lock.id+"/0"]:{rule:{...initialRule("lock"),x}}};
  return planAssembly(data,items,[],false,2,{...defaultLink,reverse},custom);
}

test("The lock finishes turning before either leaf moves, including reversals and skipped frames",()=>{
  for(const box of [spec,{...spec,hinge:"left"},double]) {
    const open=goalPose(box,true,false);
    const path=advance(closed,open,Infinity);
    assert.deepEqual(path[0],{...closed,release:1});
    assert.deepEqual(path.at(-1),open);
    if(box===double)assert.ok(!path[1].left&&path[1].right>0);
    const reverse=advance(open,closed,Infinity);
    assert.deepEqual(reverse.at(-2),{...closed,release:1});
    assert.deepEqual(reverse.at(-1),closed);
    let p=closed;
    for(const [goal,frames] of [[open,6],[closed,3],[open,33],[closed,5],[open,50],[closed,70]]) {
      for(let i=0;i<frames;i++)for(const f of advance(p,goal,23)){
        if(f.left||f.right)assert.equal(f.release,1);
        if(box===double && f.left)assert.ok(f.right>=f.left);
        p=f;
      }
    }
    assert.deepEqual(p,closed);
  }
  assert.deepEqual(goalPose(spec,false,false,{left:91,right:0}),closed);
  assert.deepEqual(goalPose(double,false,false,{left:10,right:82}),{left:10,right:82,release:1});
});

test("Only a change of lock family resets the two rail offsets; retain manual length and ownership",()=>{
  for(const box of [spec,{...spec,hinge:"left"},{...double,height:800}]){
    const custom={inset:70,seam:80,end:37};
    const original={...panels.defaults,brace:custom,braceRevision:3};
    const core={config:{panels:original},lockBraceRule:trialProfile.lockBraceRule};
    const source={...sheet([[small,2]],box),structurePlan:core};
    const apply=(s,kind,n,a)=>lockPatch(s,{parts:[]},kind,n,undefined,a).fixingSettings.structure.panels;
    assert.deepEqual(apply(source,"MS813",2,small).brace,custom);
    const next=apply(source,"MS821",1,big);
    assert.equal(next.braceRevision,3);
    assert.deepEqual(next.brace,{inset:31,end:37});
    const large={...sheet([[big]],box),structurePlan:{...core,config:{panels:{...next,brace:custom}}}};
    assert.deepEqual(apply(large,"MS821",1,big).brace,custom);
    const back=apply(large,"MS813",2,small);
    assert.deepEqual(back.brace,{inset:31,end:37});
    assert.equal(back.braceRevision,3);
    assert.ok(difference(source,large).some(v=>v.includes("弯角件边距")));
    assert.deepEqual(original.brace,custom);
  }
});

test("MS813 V2 uses the new paired datum but preserves manual offsets, drilling and frozen poses",()=>{
  const data=sheet([[small,2]],{...double,height:800});
  const current=trialProfile.lockBraceRule;
  const v1={...current,revision:1,double:{...current.double,MS813:{edge:35,end:50,hinge:55,latch:55}}};
  const original=["top","bottom"].map(vertical=>({...small.fitting.rules["AE-202"],vertical,x:35,y:50,cut:false,allowance:.15}));
  const before=structuredClone(original);
  const rules=Object.fromEntries(original.map((rule,i)=>[small.id+"/"+i,{rule}]));
  function run(profile,entries=rules,local=[],archived=false){
    const source={...data,lockBraceRule:profile};
    return planAssembly(source,[small],local,false,2,undefined,entries,[],archived).mounts;
  }
  const expected=[[35,744,false,.15],[35,50,false,.15]];
  assert.deepEqual(run(current,{}).map(m=>[m.x,m.y]),[[55,744],[55,50]]);
  assert.deepEqual(run(v1,{}).map(m=>m.x),[35,35]);
  const actual=mounts=>mounts.map(m=>[m.x,m.y,m.rule.cut,m.rule.allowance]);
  assert.deepEqual(actual(run(current)),expected);
  assert.deepEqual(actual(run(current,{},[{...small,perUnit:2,fitOverrides:{"AE-202":original}}])),expected);
  for(const mounts of [run(v1),run(undefined),run(current,rules,[],true)])assert.deepEqual(mounts.map(m=>m.x),[35,35]);
  const manual=structuredClone(rules);
  manual[small.id+"/0"].confirmed="approved";
  manual[small.id+"/1"].rule.y=51;
  assert.deepEqual(run(current,manual).map(m=>[m.x,m.y]),[[35,744],[35,51]]);
  assert.deepEqual(original,before);
});

test("MS813 V2 links both AE-202 rails to 25 mm and keeps explicit positions until restoring standard",()=>{
  const r=trialProfile.doorBraceRule,linked=trialProfile.lockBraceRule;
  const data={lockPlan:[{kind:"MS813"}],structurePlan:{lockBraceRule:linked}};
  const d={model:"AE-202",dimensions:{height:"800"},fixingSettings:{structure:{panels:{
    ...panels.defaults,braceRevision:1,brace:{end:38,inset:31}}}}};
  const selection=()=>braceChoice(r,d,undefined,data).brace;
  assert.deepEqual(selection().position,{inset:31,seam:31,end:38});
  d.fixingSettings.structure.panels.brace={inset:61,seam:61,end:38};
  assert.deepEqual(selection().position,{inset:61,seam:61,end:38});
  Object.assign(d,changeBrace(d,selection(),{restore:true}));
  assert.deepEqual(selection().position,{inset:31,seam:31,end:30});
  assert.equal(selection().manual,false);
  data.lockPlan[0].kind="MS821";
  assert.deepEqual(selection().position,{inset:31,seam:66,end:30});
});

test("MS813 and MS821 follow each door's edges and release before a complete 90 degree swing",()=>{
  const part=name=>({name,vertices:[[0,0,0],[1,0,0],[0,1,0]],triangles:[[0,1,2]]});
  for(const box of [spec,{...spec,hinge:"left"},{...double,height:800}]){
    const dual=box.model==="AE-202",end=dual?50:100,h=box.height-6;
    const sheet813=sheet([[small,2]],{...box,thickness:1.5});
    const pair=planAssembly(sheet813,[small]);
    const {spec:s,mounts}=pair;
    assert.deepEqual(mounts.map(m=>m.y),[h-end,end]);
    assert.deepEqual(mounts.map(m=>m.lockFrame),dual?["top","bottom"]:[undefined,undefined]);
    for(const m of mounts){
      const fit=lockFit(m,s);
      assert.equal(fit.issue,"");
      assert.equal(fit.edge,55);
      assert.equal(fit.overlap,dual?13:8.5);
      if(!dual)continue;
      const root=accessory({parts:[part("R_锁舌_轴心至端44"),part("R_面板")]},m,s);
      locate(root,m,s,false);
      const tongue=root.children[0].children[0];
      const tip=()=>tongue.localToWorld(tongue.position.clone().set(-44,0,-21));
      assert.ok(Math.abs(tip().z-m.y-(m.lockFrame==="top"?44:-44))<1e-6);
      drive(root,m,s,1,defaultMotion);
      assert.ok(Math.abs(tip().x-m.x-44)<1e-6);
      disposeTree(root);
    }
    const base={...sheet813,structurePlan:{config:{},lockBraceRule:trialProfile.lockBraceRule}};
    for(const [kind,article,count,edge] of [["MS821",big,1,35],["MS813",small,2,55]]){
      const lock=lockPatch(base,{parts:[]},kind,count,undefined,article).fixingSettings.structure.panels.lock;
      assert.equal(lock.followAssembly,true);assert.equal(lock.edge,edge);assert.equal(lock.cut,false);
      const plan=kind==="MS813"?pair:lockScene(box,big);
      const scan=createClearance(plan.spec,plan.mounts,defaultMotion);
      const open=goalPose(plan.spec,true,false,{left:90,right:90});
      if(kind==="MS813"&&dual) assert.match(scan.sweep(closed,{left:0,right:2,release:0}).label,/锁舌与[上下]框/);
      let p=closed;
      for(const goal of [open,closed])for(const stop of advance(p,goal,Infinity)){
        assert.equal(scan.sweep(p,stop),undefined);
        p=stop;
      }
    }
  }
});

test("MS813 turns about the spindle on either hand without moving the escutcheon, hole or sheet",()=>{
  const part=name=>({name,vertices:[[0,0,0],[1,0,0],[0,1,0]],triangles:[[0,1,2]]});
  for(const box of [spec,{...spec,hinge:"left"},double]){
    const {spec:s,mounts:[m]}=lockScene(box);
    const before=lockPattern(m,s);
    const root=accessory({parts:["R_锁舌_轴心至端44","R_面板","H_锁芯_工具孔","H_后锁体"].map(part)},m,s);
    locate(root,{...m,rule:{...m.rule,side:"inside"}},s,false);
    const [tongue,face,core,back]=root.children[0].children;
    const point=(o,x,z)=>o.localToWorld(o.position.clone().set(x,0,z));
    for(const down of [true,false]) {
      drive(root,m,s,0,defaultMotion);
      assert.ok(point(face,0,7).y<0);
      assert.ok(point(tongue,-44,-21).y>21.5);
      assert.equal(Math.round(point(tongue,-44,-21).x-m.x),m.hand==="right"?-44:44);
      drive(root,m,s,1,{...defaultMotion,down});
      const end=point(tongue,-44,-21);
      assert.ok(Math.abs(end.x-m.x)<1e-6);
      assert.equal(Math.round(end.z-m.y),down?-44:44);
      assert.equal(tongue.rotation.z,core.rotation.z);
      assert.equal(back.rotation.z,0);assert.equal(face.rotation.z,0);
    }
    assert.deepEqual(lockPattern(m,s),before);
    disposeTree(root);
  }
});

test("MS821 uses only catalog solids, two undirected slot poses and the installed rod datums",()=>{
  const feature=(name,y,width,height)=>({name,vertices:[[-width,y-height,0],[width,y-height,0],[0,y+height,0]],triangles:[[0,1,2]]});
  const parts=[feature("R_锁面壳",58.5,14,58.5),feature("H_锁芯_工具孔",43.5,4,1.3),
    feature("H_锁芯中心定位柱",43.5,.9,.9),feature("H_传动轴_静态示意",43.5,5,5),feature("H_镀铬锁芯环",43.5,8,8)];
  for(const box of [spec,{...spec,hinge:"left"},double]){
    const {spec:s,mounts:[m,...rods]}=lockScene(box,big);
    const root=accessory({parts},m,s);
    locate(root,m,s,false);
    const local=root.children[0];
    assert.deepEqual(local.children.map(o=>o.name),parts.map(p=>p.name));
    const [face,slot,pin,shaft,ring]=local.children;
    const at=()=>slot.localToWorld(slot.position.clone().set(0,43.5,0));
    const axis=at(), pattern=lockPattern(m,s);
    const pair=rods.map(r=>{
      const rod={...r,editionPose:[1,2,-3,0,0,0]};
      const object=accessory({parts:[feature("杆",0,1,1)]},rod,s);
      locate(object,rod,s,false);
      return {rod,object,seat:object.position.clone()};
    });
    for(const release of [0,.25,.5,1,.75,.2,1,0]){
      drive(root,m,s,release,defaultMotion);
      assert.ok(axis.distanceTo(at())<1e-6);
      assert.equal(face.rotation.z,0);assert.equal(ring.rotation.z,0);
      assert.equal(pin.rotation.z,slot.rotation.z);assert.equal(shaft.rotation.z,slot.rotation.z);
      assert.ok([0,Math.PI/2].includes(Math.abs(slot.rotation.z)));
      if(release===.5)assert.equal(slot.material.opacity,0);
      if(release===0||release===1){
        assert.equal(slot.material.opacity,1);
        assert.equal(Math.abs(slot.rotation.z),release*Math.PI/2);
      }
      for(const {object,rod,seat} of pair){
        drive(object,rod,s,release,defaultMotion);
        assert.deepEqual(object.position.toArray(),[seat.x,seat.y,seat.z-rod.direction*defaultMotion.stroke*release]);
      }
    }
    assert.deepEqual(lockPattern(m,s),pattern);
    for(const {object} of pair)disposeTree(object);
    disposeTree(root);
  }
});

test("MS821 stands both 3 × 13 straps on edge, seats the guides toward the skin and retracts axially",()=>{
  for(const box of [spec,{...spec,hinge:"left"},double])for(const reverse of [false,true]){
    const {spec:s,mounts:[lock,...rods]}=lockScene(box,big,undefined,reverse);
    assert.equal(rods.length,2);
    const snapshot=JSON.stringify([lock,...rods]);
    const before=lockPattern(lock,s);
    const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<.0001,actual+" != "+expected);
    const panel={...s,gauge:reverse?1.5:2};
    for(const rod of rods) {
      const isShort=rod.material.code===short.code;
      const stock=isShort?520.6:854.6,reach=isShort?26.3:26.15;
      // Catalog coordinates of the drive tab and outermost guide point.
      const vertices=[[0,-1.5,-6.5],[0,1.5,-6.5],[0,1.5,6.5],[stock,-10.5,-reach]];
      const root=accessory({parts:[{vertices,triangles:[[0,1,2]]}]},rod,panel);
      locate(root,rod,panel,false);
      const local=root.children[0];
      const point=(...xyz)=>local.localToWorld(root.position.clone().set(...xyz));
      const axis=rod.y-rod.direction*(rod.h/2-8.5);
      assert.ok(Math.abs(axis-(lock.y-15))<.001);
      assert.equal(rod.direction,isShort!==reverse?1:-1);
      assert.deepEqual(rod.size,[21.85,rod.h,33.4]);
      for(const r of [0,.25,1,.5,0]) {
        drive(root,rod,panel,r,{...defaultMotion,stroke:17});
        assert.equal(root.position.x,lock.x);
        assert.equal(root.position.z,rod.y-r*rod.direction*17);
        assert.deepEqual(root.scale.toArray(),[1,1,1]);
        const [a,b,c]=vertices.slice(0,3).map(v=>point(...v));
        near(b.x-a.x,rod.direction*3);near(b.y-a.y,0);
        near(c.y-b.y,13);near(c.x-b.x,0);
        near(point(8.5,0,0).x,lock.x+10.5*rod.direction);
        near(point(8.5,0,0).z,axis-rod.direction*r*17);
        const foot=point(rod.h,-10.5,-reach);
        near(foot.x,lock.x);near(foot.y,panel.gauge);
        near(foot.z,axis+rod.direction*(rod.h-8.5-r*17));
        near(point(rod.h,-10.5,33.4-reach).y,panel.gauge+33.4);
      }
      disposeTree(root);
    }
    assert.deepEqual(lockPattern(lock,s),before);
    assert.equal(JSON.stringify([lock,...rods]),snapshot);
  }
});

test("MS821 guide footprint stays centred on the lock through hand and stock swaps",()=>{
  const data={linkage:{drive:{shaft:272}},rows:["top","bottom"].map(side=>({rod:{side,length:230.5}}))};
  for(const hand of ["left","right"])for(const z of [70,450]){
    const lock={kind:"MS821",u:439,hand};
    const hit=(x,X)=>hitsRodEnd(data,lock,x,z,X,z+18);
    assert.equal(hit(76,418.55),false);
    assert.equal(hit(76,428.6),false);
    assert.equal(hit(76,428.7),true);
    assert.equal(hit(449.3,500),true);
    assert.equal(hit(449.4,500),false);
  }
});

test("Swept contacts detect a locked tongue within a fraction of a degree and clear on release",()=>{
  for(const box of [spec,{...spec,hinge:"left"},double]){
    // A legacy AE-202 single point latch locks into the seam at its original offset.
    const {spec:s,mounts}=lockScene(box,small,box===double?35:undefined);
    if(box===double)s.structure=structureOf(s,{panels:{...panels.defaults,brace:{inset:61,seam:61,end:30}}});
    const scan=createClearance(s,mounts,defaultMotion);
    const goal=goalPose(s,true,false);
    const blocked={...goal,release:0,left:box===double?0:goal.left};
    assert.equal(scan.at(closed),undefined);
    assert.equal(scan.at(blocked),undefined);
    const hit=scan.sweep(closed,blocked);
    assert.match(hit.label,/锁舌与(左框|右框|中缝搭边)/);
    assert.ok(Math.max(hit.pose.left,hit.pose.right)<.3);
    let p=closed;
    for(const target of [goal,closed])for(const stop of advance(p,target,Infinity)){
      assert.equal(scan.sweep(p,stop),undefined);
      p=stop;
    }
  }
});

test("MS821 defaults to 35 mm on both cabinets, including alignment, all three cuts and both rods",()=>{
  for(const code of ["JN-MS821-PLASTIC","JN-MS821-STAINLESS"]){
    const lock=make(big.code,code,"lock",big.fitting.size);
    const items=[lock,short,long];
    for(const width of [1000,1200]){
      const data=sheet(items.map(m=>[m]),{...double,width});
      data.linkage={settings:defaultLink};
      const {spec:s,mounts}=planAssembly(data,items);
      assert.deepEqual(mounts.map(m=>m.x),[35,35,35]);
      assert.equal(recommended(mounts[0],s).x,35);
      assert.equal(recommended(mounts[0],spec).x,35);
      assert.deepEqual(lockPattern(mounts[0],s).map(h=>h.u),Array(3).fill(width/2-5-35));
      const frozen=structuredClone(data);
      frozen.rows[0].fitting.rules["AE-202"].x=38;
      const old=planAssembly(frozen,items).mounts;
      assert.deepEqual(old.map(m=>m.x),[38,38,38]);
      assert.deepEqual(old.map(m=>[m.y,m.h]),mounts.map(m=>[m.y,m.h]));
      assert.equal(recommended(old[0],s).x,35);
      assert.equal(frozen.rows[0].fitting.rules["AE-202"].x,38);
    }
  }
  const smallLock=lockScene(double).mounts[0];
  assert.equal(smallLock.x,55);
  assert.equal(recommended(smallLock,double).x,55);
  assert.equal(recommended(smallLock,spec).x,55);
});

test("Upright rods clear the old 38 and default 35 mm returns but detect a close sweep",()=>{
  for(const reverse of [true,false])for(const x of [22,38,undefined]){
    const {spec:s,mounts}=lockScene(double,big,x,reverse);
    assert.deepEqual(mounts.map(m=>m.x),Array(3).fill(x??35));
    const scan=createClearance(s,mounts,defaultMotion);
    const open=goalPose(s,true,false),unlocked={...closed,release:1};
    assert.equal(scan.at(closed),undefined);
    assert.equal(scan.at(open),undefined);
    for(const [from,to] of [[unlocked,open],[open,unlocked]]) {
      // Keep the latch-side leaf ahead of the return, as in actual playback.
      let hit,prev=from;
      for(const stop of advance(from,to,Infinity)) {
        hit??=scan.sweep(prev,stop);
        prev=stop;
      }
      if (x===22)assert.equal(hit.label,"下锁杆与中缝搭边");
      else assert.equal(hit,undefined);
    }
  }
});

test("Playback tracks brief contacts through slider changes, a dragged lock and a reduced motion jump",()=>{
  const {spec:s,mounts}=lockScene(double,big,22);
  let ui;
  const player=playback(reading=>ui=reading);
  const axis={x:9.1,y:8.5};
  const input={spec:s,mounts,trial:defaultMotion,open:false,released:false};
  player.update(input,axis);
  assert.equal(player.tick(0).hit,undefined);
  for(const right of [8,32,82]){
    player.update({...input,angles:{left:0,right}},axis);
    const frame=player.tick(Infinity);
    assert.equal(frame.hit.label,"下锁杆与中缝搭边");
    assert.match(ui.tip,/35 mm/);
    assert.deepEqual(frame.pose,{left:0,right,release:1});
  }
  player.update({...input,open:true,mounts:mounts.map(m=>({...m,x:35}))},axis);
  assert.equal(player.tick(Infinity).hit,undefined);
  assert.equal(ui.warning,undefined);
  assert.equal(ui.phase,"已开门");
  player.update({...input,mounts:[]},axis);
  assert.deepEqual(player.tick(Infinity).pose,closed);
  assert.equal(ui.phase,"已锁闭");
});

test("Inward parts that only intersect the turning tongue midway are reported by identity",()=>{
  const {spec:s,mounts:[m]}=lockScene();
  const blocker={...m,id:"tray",profile:"box",material:a4,rule:initialRule("box"),
    x:m.x-24,y:m.y+26,w:6,h:6,size:[6,6,30]};
  const scan=createClearance(s,[m,blocker],defaultMotion);
  const released={...closed,release:1};
  assert.equal(scan.at(closed),undefined);
  assert.equal(scan.at(released),undefined);
  const hit=scan.sweep(closed,released);
  assert.equal(hit.other,blocker.id);
  assert.ok(hit.pose.release>0 && hit.pose.release<1);
  assert.match(hit.label,/锁舌/);
});

test("Rear screen handedness, individual adjustments, snapping and resize",()=>{
  const rear={index:0,kind:"wall",face:"back"};
  for(const s of [spec,{...spec,hinge:"left"},double]){
    const factory=liveStation(s,defaultFixing,rear,0,[]);
    assert.equal(factory.source,"native");
    assert.equal(factory.x,s.width-20);
    const one=adjustPoint(defaultFixing,"wall",0,{a:75,b:45,turn:1},false);
    assert.equal(one.wall.points[1].a,20);
    const moved=liveStation(s,one,rear,0,[]);
    assert.equal(moved.u,s.hinge==="right"?75:s.width-75);
    assert.equal(moved.v,s.height-45);
    assert.equal(moved.source,"new");
    const reused=liveStation(s,one,rear,0,[{id:"H8001",type:"circle",face:"back",u:moved.u,v:moved.v,diameter:8.5}]);
    assert.equal(reused.source,"manual");
    const snapped=dragFixing(one,s,moved,s.width-22,s.height-19,true);
    assert.equal(liveStation(s,snapped,rear,0,[]).source,"native");
    assert.match(liveStation(s,dragFixing(one,s,moved,s.width-22,s.height-19,false),rear,0,[]).issue,/压型/);
    const grouped=adjustPoint(one,"wall",0,{},true);
    assert.deepEqual(grouped.wall.points.map(p=>p.a),[75,75,75,75]);
    assert.equal(liveStation(s,grouped,{...rear,index:3},0,[]).z,45);
  }
});

test("Both brackets use the folded flange bore, not the bounding-box centre",()=>{
  for(const code of wallCodes){
    const bracket=make(code,code),input=sheet([[bracket,4]]);
    input.fixingPlan={settings:defaultFixing,stations:Array.from({length:4},(_,index)=>
      liveStation(spec,defaultFixing,{index,kind:"wall",face:"back",item:code},0,[]))};
    const {mounts,checks}=planAssembly(input,[bracket]);
    assert.deepEqual(checks,[]);
    assert.equal(mounts.length,4);
    const v=code.endsWith(".40")?47:10;
    for(const m of mounts){
      const part=accessory({parts:[{vertices:[[0,0,0],[54,0,0],[27,v,2]],triangles:[[0,1,2]]}]},m,spec);
      locate(part,m,spec,false);
      part.updateMatrixWorld(true);
      const axis=part.children[0].localToWorld(part.position.clone().set(27,v,0));
      assert.ok(axis.distanceTo(part.position)<1e-6);
      const tip=part.children[0].localToWorld(part.position.clone().set(27,v+(v===47?-30:30),12));
      assert.ok(tip.y>spec.depth);
      assert.equal(tip.z>m.y,m.index<2);
      disposeTree(part);
    }
  }
});

test("Lifting eye follows the top plate on both axes, with one bore per assembly",()=>{
  const plate=make(plateCode,plateCode);
  const input=sheet([[ring,2],[plate,2]],{height:1000,depth:300});
  input.fixingPlan={top:2.5,wrap:1.5,settings:defaultFixing,stations:[0,1].map(index=>({
    kind:"ring",index,item:ring.id,face:"top"
  }))};
  const config=adjustPoint(defaultFixing,"ring",0,{a:60,b:15});
  const {mounts,checks}=planAssembly(input,[ring,plate],[],false,undefined,{...defaultLink,fixing:config});
  assert.deepEqual(checks,[]);
  assert.deepEqual(mounts.map(m=>m.x),[60,540,60,540]);
  assert.equal(mounts[0].fix,mounts[2].fix);
  assert.equal(mounts[0].fix.y,175);
  assert.equal(mounts[0].fix.u,538.5);
  assert.equal(mounts[0].fix.v,123.4);
  const skin=fixingPlate(input.spec,mounts[0],mounts,[],false);
  assert.equal(skin.children.length,3);
  assert.equal(skin.children.at(-1).geometry.userData.omitted,0);
  disposeTree(skin);
  const next=dragFixing(config,input.spec,mounts[1].fix,520,163,true);
  assert.deepEqual(next.ring.points.map(p=>[p.a,p.b]),[[80,0],[80,0]]);
  assert.equal(liveStation(input.spec,next,mounts[0].fix,1,[]).x,300);
});

test("Review turns the actual welded roof around its centre and restores the unmodified assembly",()=>{
  const item=make(outfitCodes.weld,outfitCodes.weld);
  const data=sheet([[item]],{depth:300});
  const roof={kind:"weld",index:0,item:item.id,face:"top",gauge:1.5,width:610,depth:320,
    height:54.63,front:0,pitchX:559,pitchY:170,issue:"",points:[]};
  data.fixingPlan={stations:[],settings:defaultFixing,wrap:1.5,outfit:{parts:[roof]}};
  const {mounts:[m],spec}=planAssembly(data,[item]);
  const mesh=accessory({parts:[]},m,spec);
  locate(mesh,m,spec,false);
  const original=JSON.stringify(data);
  const restore=reviewBase(mesh,m);
  const pivot=mesh.userData.reviewPivot;
  assert.ok(Math.abs(pivot.x-300)<.01 && Math.abs(pivot.y-160)<.01, JSON.stringify(pivot));
  const eave=mesh.children[0],edge=eave.getWorldPosition(pivot.clone());
  for(let i=0;i<5;i++){
    adjustPose(mesh,[0,5,0,0,0,2]);
    const turned=eave.getWorldPosition(pivot.clone());
    assert.ok(Math.abs(turned.y+edge.y-325)<.01);
    assert.ok(Math.abs(turned.z-edge.z)<.01);
    restore();
    assert.ok(edge.distanceTo(eave.getWorldPosition(pivot.clone()))<1e-8);
  }
  assert.equal(JSON.stringify(data),original);
  disposeTree(mesh);
});

test("Published roof and lifting offsets survive repeated selection and remain editable at actual coordinates",()=>{
  const item=make(outfitCodes.weld,outfitCodes.weld);
  const data=sheet([[item]],{depth:300});
  const roof={kind:"weld",index:0,item:item.id,face:"top",gauge:1.5,width:610,depth:320,
    height:54.63,front:0,pitchX:559,pitchY:170,issue:"",points:[]};
  data.fixingPlan={stations:[],settings:defaultFixing,wrap:1.5,outfit:{parts:[roof]}};
  const prior=planAssembly(data,[item]).mounts[0];
  data.rows[0].mountEdition={number:2,count:1,moves:{0:[0,5,0,0,0,2]}};
  const {mounts:[m],spec}=planAssembly(data,[item]);
  assert.equal(m.editionNumber,2);
  const mesh=accessory({parts:[]},m,spec);
  locate(mesh,prior,spec,false);
  const eave=mesh.children[0],original=eave.getWorldPosition(mesh.position.clone());
  for(const selected of [true,false,true]){
    locate(mesh,m,spec,selected);
    const at=eave.getWorldPosition(mesh.position.clone());
    assert.ok(Math.abs(at.y+original.y-325)<.01);
    assert.ok(Math.abs(at.x+original.x-600)<.01);
  }
  locate(mesh,prior,spec,false);
  assert.ok(original.distanceTo(eave.getWorldPosition(mesh.position.clone()))<1e-8);
  disposeTree(mesh);
  const source={kind:"ring",index:0,offset:[7,3,0]};
  const dragged=dragFixing(defaultFixing,spec,source,65,185,false);
  const fresh=liveStation(spec,dragged,source,2,[]);
  assert.deepEqual([fresh.x,fresh.y],[65,185]);
});

test("Plinth and rain roof follow the body, preserve bores and reassemble without drift",()=>{
  for(const key of ["base","weld","slope"]){
    const item=make(outfitCodes[key],outfitCodes[key]);
    const data=sheet([[item]],{depth:300});
    const base=key==="base",weld=key==="weld";
    const p={kind:key,index:0,item:item.id,face:base?"bottom":"top",gauge:1.5,
      width:base?599:weld?610:660,depth:base?280:weld?320:330.1,height:base?100:weld?54.63:60,
      front:base?20:weld?0:-30.1,pitchX:base?478:weld?559:570,pitchY:base?206.6:weld?170:210,issue:""};
    p.points=[-1,1].flatMap(i=>[-1,1].map(j=>{
      const x=300+i*p.pitchX/2,y=160+j*p.pitchY/2-(key==="slope"?5:0);
      return {x,y,u:598.5-x,v:298.4-y,diameter:base?9:7,source:"preview"};
    }));
    data.fixingPlan={stations:[],settings:defaultFixing,wrap:1.5,outfit:{parts:[p]}};
    const {mounts,checks,spec}=planAssembly(data,[item]);
    assert.deepEqual(checks,[]);
    assert.equal(mounts.length,1);
    const m=mounts[0], mesh=accessory({parts:[]},m,spec);
    assert.ok(mesh.children.length>=4);
    if(key==="slope"){
      const vertices=[];
      mesh.traverse(o=>{
        if(!o.isMesh)return;
        const v=o.geometry.attributes.position;
        for(let i=0;i<v.count;i++){
          const a=o.localToWorld(o.position.clone().fromBufferAttribute(v,i));
          if(Math.abs(a.z-800)<.01)vertices.push(a);
        }
      });
      for(const a of p.points){
        const ring=vertices.filter(v=>Math.abs(Math.hypot(v.x-a.x,v.y-a.y)-4.5)<.001);
        assert.ok(ring.length>=24,"each flange bore must match its own panel cut");
      }
      assert.ok(vertices.some(v=>Math.abs(v.y+30.1)<.001),"front return faces the door");
    }
    const original=mesh.children.map(o=>o.position.toArray());
    for(let j=0;j<3;j++){
      positionOutfit(mesh,m,true);
      assert.equal(mesh.position.z,base?-80:92);
      locate(mesh,m,spec,true);
      assert.deepEqual(mesh.position.toArray(),[0,0,0]);
      assert.deepEqual(mesh.children.map(o=>o.position.toArray()),original);
    }
    const plate=outfitPlate(spec,m,mounts,[],false);
    assert.equal(plate.children.length,5);
    assert.equal(plate.children.at(-1).geometry.userData.omitted,0);
    for(const a of p.points){
      const v=plate.children.at(-1).geometry.attributes.position;
      const r=Array.from({length:v.count},(_,n)=>Math.hypot(v.getX(n)+1.5-a.x,298.4-v.getZ(n)-a.y));
      assert.ok(Math.abs(Math.min(...r)-a.diameter/2)<.001);
    }
    disposeTree(plate);disposeTree(mesh);
    delete data.fixingPlan;
    assert.equal(planAssembly(data,[item]).mounts.length,0);
  }
});

test("Four service covers use distinct faces on a resized base",()=>{
  const base=make(outfitCodes.base,outfitCodes.base),cover=make(outfitCodes.cover,outfitCodes.cover);
  const data=sheet([[base],[cover,4]],{width:700,depth:350});
  const parts=[{kind:"base",width:699,height:130,depth:330,item:base.id,index:0,face:"bottom"},
    ...["front","back","left","right"].map((side,index)=>({kind:"cover",item:cover.id,index,face:"bottom",
      side,width:180,height:80,depth:1.5}))];
  data.fixingPlan={stations:[],settings:defaultFixing,outfit:{parts}};
  const {mounts,spec}=planAssembly(data,[base,cover]);
  assert.equal(mounts.length,5);
  const positions=mounts.slice(1).map(m=>{
    const g=accessory({parts:[]},m,spec);
    const point=g.children[0].children[0].localToWorld(g.position.clone().set(90,40,0));
    disposeTree(g);return point.toArray().map(v=>Number(v.toFixed(1)));
  });
  assert.deepEqual(positions,[[350,20,-65],[350,350,-65],[.5,185,-65],[699.5,185,-65]]);
});

const internalSpec={...spec,depth:300,frameGauge:1.5};
const int=inside.kit;
test("KZG V2 follows the R3 tangent, neck and ramp without changing pinned V1 eligibility",()=>{
  assert.equal(inside.railRule.revision,2);
  assert.equal(core.railReach(0,0),18.5);
  assert.equal(core.railReach(3,0),15.5);
  assert.ok(Math.abs(core.railReach(4.117,0)-7.789)<.0005);
  assert.equal(core.railReach(0,18),0);
  for(const code of Object.keys(inside.rails)){
    for(const version of [1,2,3])assert.equal(inside.insideModel({code,modelCode:code,version}),version<3);
  }
  assert.equal(inside.insideModel({code:int.strip,modelCode:int.strip,version:2}),false);
});
function item(code,id,face,across=0,along=0,pair=0){
  return {id,code,position:{face,across,along,pair}};
}
test("KZG snapshots infer the old section only when the rail version is missing",()=>{
  for(const [code,length] of Object.entries(inside.rails)){
    const s={...internalSpec,width:600,height:800,depth:length+23};
    const current=inside.planInside(s,[item(code,"rail","bottom")]).parts[0];
    const old={...current,size:[35,length,24.62]};
    const check=part=>core.structure(s,core.coreDefault,structureOf(s),core.padOf(defaultLink),[],[],
      {interior:{parts:[part]}}).issues.filter(issue=>issue.includes("与安装板或折边重叠"));
    assert.match(check(old).join(),/重叠 1\.94 mm/);
    assert.deepEqual(check(current),[]);
    assert.deepEqual(check({...old,railVersion:2}),[]);
    assert.match(check({...current,railVersion:1}).join(),/重叠 1\.94 mm/);
  }
});
test("A tight side rail clears the central lock or hinge, with saved positions still authoritative",()=>{
  for(const hinge of ["left","right"]){
    for(const [code,len] of Object.entries(inside.rails)){
      const s={...internalSpec,height:800,depth:len+23,hinge};
      assert.deepEqual([0,1,2].map(i=>inside.defaultPosition(code,i,s).across),[75,75,-75]);
      assert.equal(inside.defaultPosition(code,0,{...s,depth:len+73}).across,0);
      assert.equal(inside.planInside(s,[item(code,"saved","left")]).parts[0].u,400);
    }
  }
});
test("Recommendations require an exact depth match on all four faces",()=>{
  for(const [d,recommended] of [[200,0],[210,187],[249,0],[250,227],[300,277],[350,327],[400,0]]){
    const depth={...internalSpec,depth:d};
    const view=inside.planInside(depth,[item("FJ.AE.KZG.277","rail","left")]);
    assert.equal(view.zones.left.recommended,recommended);
    assert.equal(view.parts[0].size[1],277);
    assert.equal(!!view.parts[0].issue,d!==300);
  }
  assert.equal(inside.zone(internalSpec,"top").recommended,277);
});
test("All six rigid bodies align their mounting datums on each face without changes on reselect",()=>{
  for(const code of inside.insideCodes)for(const f of Object.keys(inside.faceNames)){
    const s={...internalSpec,depth:400};
    const p=inside.planInside(s,[item(code,"one",f,5,3)]).parts[0];
    const m=inside.insideMount(p,make(code,code));
    const obj=accessory({parts:[{vertices:[[0,0,0],[1,0,0],[0,1,0]],triangles:[[0,1,2]]}]},m,s);
    for(let i=0;i<3;i++){
      locate(obj,m,s,i%2===1);insideMarkers(obj,p,true);
      const world=(x,y,z)=>obj.children[0].localToWorld(obj.position.clone().set(x,y,z)).toArray().map(n=>Math.round(n*100)/100);
      let expected=p.points.map(pt=>inside.atFace(p,...pt));
      const measured=code===int.lamp?[world(16.51,0,35.5),world(383.49,0,35.5)]:
        code===int.strip?[world(8,12.5,0),world(469,12.5,0)]:[world(13.38,17.5,18.5)];
      const sort=list=>list.map(v=>JSON.stringify(v)).sort();
      assert.deepEqual(sort(measured),sort(expected));
      assert.equal(obj.children.length,2);
      assert.equal(obj.children[1].children.length,expected.length);
    }
    disposeTree(obj);
  }
});
test("Drag snaps to slot and pitch, Alt remains free, mirrored deletion releases the survivor",()=>{
  const entries=[item(int.strip,"a","left",0,0,1),item(int.strip,"b","right",0,0,1)];
  const plan=inside.planInside(internalSpec,entries);
  let move=inside.snapPosition(plan.parts[0],plan,27,76);
  assert.equal(move.position.across,25);assert.equal(move.position.along,75);
  const moved=inside.setPosition(entries,"a",move.position);
  assert.deepEqual(moved[1].position,{...moved[0].position,face:"right"});
  const left=inside.removeEntry(moved,"b");
  assert.equal(left.length,1);assert.equal(left[0].position.pair,0);
  assert.equal(inside.snapPosition(plan.parts[0],plan,27,76,false).position.along,76);
  plan.blocks.push({face:"left",u:180,y:133,bore:6.5,a:6.5,b:6.5,title:"H1"});
  move=inside.snapPosition(plan.parts[0],plan,12,-26);
  assert.equal(move.hint,"吸附 H1");assert.equal(move.position.across,10.5);
  assert.equal(move.position.along,-27);
});
test("Saving one adjusted default does not write sample pairs or truncate other presets",()=>{
  const rail="FJ.AE.KZG.277";
  const sample=[item(rail,"a","left",0,0,1),item(rail,"b","right",0,0,1),item(int.lamp,"c","top")];
  const moved=inside.setPosition(sample,"c",{...sample[2].position,along:20});
  const previous={[int.strip]:[inside.defaultPosition(int.strip),inside.defaultPosition(int.strip,1)]};
  const saved=inside.settingsFor(moved,previous,sample);
  assert.deepEqual(saved,{...previous,[int.lamp]:[moved[2].position]});
  assert.equal(inside.settingsFor(moved,previous)[rail].length,2);
  const after=inside.setPosition(moved,"b",{...moved[1].position,across:30});
  const twice=inside.settingsFor(after,saved,moved);
  assert.equal(twice[rail][0].across,30);
  assert.deepEqual(twice[int.lamp],saved[int.lamp]);
});
test("BOM rows combine repeated placements, maintain frozen layouts and do not invent a rule for old rows",()=>{
  const m=make(int.lamp,int.lamp), data=sheet([[m]],{thickness:1.5,depth:300});
  assert.equal(planAssembly(data,[m]).mounts.length,0);
  const positions=[item(m.code,m.id,"top")];
  data.fixingPlan={stations:[],settings:defaultFixing,interior:inside.planInside(internalSpec,positions)};
  const layout=planAssembly(data,[m]);
  assert.equal(layout.mounts[0].hardware,"interior");
  assert.equal(layout.mounts[0].interior.position.face,"top");
  assert.equal(inside.deltaSteps(data,[m],positions).length,0);
  assert.equal(inside.deltaSteps(data,[m],[])[0].type,"remove");
  const copy=inside.deltaSteps(data,[m],[...positions,item(m.code,"b","bottom")]);
  assert.equal(copy[0].qty,2);assert.equal(copy[0].type,"quantity");
  assert.equal(data.rows[0].perUnit,1);
});
test("Straight drags keep the untouched axis even near an opposite hole column",()=>{
  const plan=inside.planInside(internalSpec,[item(int.lamp,"lamp","top"),item(int.strip,"strip","bottom")]);
  const moved=inside.snapPosition(plan.parts[0],plan,0,-52);
  assert.equal(moved.position.across,0);
  assert.equal(moved.position.along,-50);
});
test("A full rail clears the lock only by moving up the same side, never by moving rearward",()=>{
  const {spec:s,mounts:[lock]}=lockScene(internalSpec);
  const code="FJ.AE.KZG.277",m=make(code,code);
  const rail=(z,offset)=>inside.insideMount(inside.planInside(s,[item(code,"rail","left",z,offset)]).parts[0],m);
  const front=rail(0,-45),rear=rail(75,45);
  assert.equal(front.interior.y,rear.interior.y);
  checkDoorClearance([lock,front,rear],s);
  assert.match(front.issue,/锁舌/);assert.equal(rear.issue,"");
  const player=playback(()=>{});
  const update=r=>player.update({spec:s,mounts:[lock,r],trial:defaultMotion,open:false,released:false},{x:9.1,y:8.5});
  update(front);
  assert.equal(player.tick(0).hit.other,front.id);
  update(rear);
  assert.equal(player.tick(0).hit,undefined);
});
test("Cabinet editing warns about the same partial release as the MS813 player before applying a pair",()=>{
  // Preserve this legacy offset to exercise the rail collision after the switch to 55 mm.
  const {spec:s,mounts:[lock]}=lockScene({...internalSpec,hinge:"left"},small,52.5);
  const code="FJ.AE.KZG.277",m=make(code,code);
  for(const z of [50,inside.defaultPosition(code,0,s).across]){
    const rail=inside.insideMount(inside.planInside(s,[item(code,"rail","right",z)]).parts[0],m);
    const mounts=[rail,lock],probe=createClearance(s,mounts,defaultMotion);
    assert.equal(probe.at(closed),undefined);
    checkDoorClearance(mounts,s);
    const hit=probe.sweep(closed,{...closed,release:1});
    if(z===50){
      assert.equal(hit.other,rail.id);
      assert.match(rail.issue,/解锁.*锁舌/);
      assert.ok(rail.issue.includes(Math.round(hit.pose.release*100)+"%"));
    }else{
      assert.equal(rail.issue,"");assert.equal(hit,undefined);
    }
  }
});
test("Door-mounted bins are checked against interior pieces during motion even on a lock-free sheet",()=>{
  const s=internalSpec;
  const bin={...lockScene(s).mounts[0],id:"bin",profile:"box",material:a4,rule:initialRule("box"),
    x:147.5,y:397,w:270,h:230,size:[270,230,30]};
  const code="FJ.AE.KZG.277";
  const p=inside.planInside(s,[item(code,"rail","left")]).parts[0];
  const m=inside.insideMount(p,make(code,code));
  const scan=createClearance(s,[bin,m],defaultMotion);
  const open=goalPose(s,true,false);
  assert.equal(scan.at(open),undefined);
  assert.equal(scan.sweep(open,closed).other,m.id);
  assert.equal(createClearance(s,[{...bin,x:300},m],defaultMotion).at(closed),undefined);
});
test("Interference sees the other face, peers and fixed points, and keeps disjoint copies clear",()=>{
  const layout=placements=>inside.planInside(internalSpec,placements);
  const first=item(int.lamp,"a","top");
  assert.equal(layout([first,item(int.lamp,"b","top",0,50)]).parts[0].issue,"");
  assert.ok(layout([first,item(int.lamp,"b","top",0,20)]).parts.every(p=>p.issue));
  assert.ok(layout([item(int.lamp,"a","top",-90),item(int.strip,"b","left",155)]).parts[0].issue);
  const result=inside.planInside(internalSpec,[first],{stations:[{kind:"ring",x:180,y:150}]});
  assert.match(result.parts[0].issue,/吊环/);
});

const innerRecords=doors.innerCodes.map(code=>({...make(code,code),targets:["AE-101"]}));
const doorPlan=(s=spec,patch={},inside)=>doors.previewInner(s,{...doors.innerDefault,...patch},innerRecords,undefined,inside);
function doorAssembly(s,plan){
  const data=sheet(innerRecords.map(m=>[m]),s);
  data.fixingPlan={innerDoor:plan,settings:defaultFixing,stations:[],holes:[],issues:[]};
  return planAssembly(data,innerRecords);
}
test("AE-101 inner set follows the panel once, repairs one post, and never invents historical placements",()=>{
  const baseline=sheet([]);baseline.edits={};
  const [leaf,left,right]=innerRecords;
  const act=doors.innerSteps(baseline,innerRecords,true);
  assert.deepEqual(act.map(v=>v.id),[leaf.id]);
  const existing=sheet([[leaf],[left],[right]]);
  existing.edits={};existing.rows[1].innerFollower=existing.rows[2].innerFollower=true;
  assert.equal(doors.innerSteps(existing,innerRecords,true).length,0);
  assert.deepEqual(doors.innerSteps(existing,innerRecords,false).map(v=>v.id),[leaf.id]);
  assert.equal(planAssembly(existing,innerRecords).mounts.length,0);
  existing.rows.pop();
  existing.edits.dropped={id:right.id,type:"remove"};
  assert.deepEqual(doors.innerSteps(existing,innerRecords,true).map(v=>v.type),["restore"]);
  assert.throws(()=>doors.innerSteps(baseline,[leaf,left],true));
  assert.equal(doorAssembly(spec,doorPlan()).mounts.length,3);
  assert.equal(doorAssembly(double,doorPlan()).mounts.length,0);
});
test("AE-101 inner V5 clears both hands, retains V4 conflicts and reserves space without a double-door bill",async()=>{
  const {postMeasures}=await import("../arc-segmented-control/src/inner-post-rule.ts");
  for(const hinge of ["left","right"]){
    const s={...spec,model:"AE-101",width:600,height:800,depth:250,gauge:2,hinge};
    const cfg={...doors.innerDefault,hand:hinge},build=c=>doors.previewInner(s,c,innerRecords,undefined,undefined,doors.innerStandard);
    const p=build(cfg);
    assert.equal(p.parts.find(r=>r.kind==="leaf").equipment.length,3);
    assert.deepEqual(p.kits.slice(2).map(t=>t.perUnit),[3,3,3]);
    assert.deepEqual(doors.innerJointConflicts(p),[]);
    assert.deepEqual(p.pivot,[hinge==="left"?38.05:561.95,57.9]);
    const post=p.parts.find(q=>q.kind==="post03");
    assert.deepEqual(post.size,[50,740,30]);
    assert.equal(post.joint.holeX,38);
    assert.deepEqual(post.joint.levels,[54.5,370,685.5]);
    assert.deepEqual(build({...cfg,equipment:{hinges:false}}).parts.find(q=>q.kind==="post03").joint.levels,[]);
    assert.match(doors.innerJointConflicts(build({...cfg,pivot:7.9})).join(),/夹持面.*固定臂/);
    const oldRule={...doors.innerStandard,revision:4,gap:2,recess:53,joint:undefined};
    const legacy=doors.previewInner(s,{hand:hinge,recess:53,axis:5,pivot:7},innerRecords,undefined,undefined,oldRule);
    const hits=doors.innerJointConflicts(legacy);
    assert.equal(hits.length,2);
    assert.match(hits[0],/1\.55 mm/);
    assert.match(hits[1],/03 立柱/);
    const assembly=doorAssembly(s,legacy),target=assembly.mounts.find(m=>m.inner.kind==="leaf").id;
    const notes=hits.map(text=>({level:"干涉",text,target}));
    classifyContacts(notes,assembly,{fixingPlan:{innerDoor:legacy}});
    assert.deepEqual(notes.map(n=>n.fit.kind),["process","process"]);
    assert.deepEqual(doors.innerJointConflicts(build({...cfg,equipment:{hinges:false}})),[]);
    assert.equal(innerTravel(s,p).limit,90);
  }
  const q={...double,model:"AE-202",width:1000,height:800,depth:300};
  const blank={...sheet([],q),innerSpaceRule:doors.innerStandard,structurePlan:{wrap:1.5,gauge:{mount:2.5}}};
  const room=postMeasures(blank);
  assert.equal(room.dual,true);
  assert.deepEqual(room.rows.map(r=>r.value),[902,172.5,740]);
  assert.equal(room.studs.length,0);
  assert.equal(blank.rows.length,0);
});
test("Nested doors interlock on both hands, reverse mid-swing and respect a blocked path",()=>{
  for(const hand of ["left","right"]){
    const s={...spec,hinge:hand};
    const plan=doors.previewInner(s,{...doors.innerDefault,hand},innerRecords,undefined,undefined,doors.innerStandard);
    const {mounts}=lockScene(s);
    const assembly={spec:s,mounts:[...mounts,...doorAssembly(s,plan).mounts],released:false,trial:defaultMotion};
    const drive={key:hand,hand,pivot:plan.pivot,locked:true,...innerTravel(s,plan)};
    const axis={x:9.05,y:7.9},opened={...closed,[hand]:90,release:1};
    let ui;
    const player=playback(r=>ui=r);
    const aim=(open,innerOpen,innerDrive=drive)=>player.update({...assembly,open,innerOpen,innerDrive},axis);
    aim(true,true);
    let frame;
    for(let i=0;i<120;i++){
      frame=player.tick(16);
      assert.equal(frame.hit,undefined);
      if(frame.innerPose.release)assert.deepEqual(frame.pose,opened);
      if(frame.innerPose[hand]>20)break;
    }
    assert.equal(frame.innerPose.release,1);
    assert.ok(frame.innerPose[hand]>20&&frame.innerPose[hand]<90);
    aim(false,false);
    for(let i=0;i<120&&frame.playing;i++){
      frame=player.tick(16);
      if(frame.pose[hand]<90)assert.deepEqual(frame.innerPose,closed);
    }
    assert.deepEqual(frame.pose,closed);
    aim(true,true);
    assert.deepEqual(player.tick(Infinity).innerPose,opened);
    aim(true,false);
    frame=player.tick(Infinity);
    assert.deepEqual(frame.innerPose,closed);
    assert.deepEqual(frame.pose,opened);
    for(const limit of [42,0]){
      aim(true,true,{...drive,key:hand+limit,limit,warning:"内门行程受限"});
      frame=player.tick(Infinity);
      assert.equal(frame.innerPose[hand],limit);
      assert.equal(ui.warning,"内门行程受限");
      assert.equal(frame.playing,false);
    }
    aim(false,false);
    assert.deepEqual(player.tick(Infinity).pose,closed);
    assert.equal(ui.warning,undefined);
  }
});
test("Blank inner sheet follows either outer hinge, keeps front origin, optional templates and pivot",async()=>{
  const {innerPatterns,appendInner,innerBoard,mirrorInner,rebaseInner}=await import("../arc-segmented-control/src/inner-openings.ts");
  for(const hand of ["left","right"]){
    const s={...spec,width:700,height:950,gauge:2.5,hinge:hand},left=hand==="left";
    const plan=doorPlan(s,{hand:left?"right":"left",axis:5,recess:92,pivot:2});
    assert.deepEqual(plan.issues,[]);
    assert.deepEqual(plan.windows,[]);
    const a=left?35:665;
    assert.deepEqual(plan.pivot,[a,94]);
    const leaf=doorAssembly(s,plan).mounts.find(m=>m.inner.kind==="leaf");
    const obj=accessory({parts:[]},leaf,s);
    const at=(x,y,z)=>obj.children[0].localToWorld(obj.position.clone().set(x,y,z)).toArray().map(v=>Math.round(v*100)/100);
    const panel=obj.children[0].children[0].geometry;
    assert.equal(panel.parameters.shapes.holes.length,0);
    assert.equal(panel.parameters.options.depth,2.5);
    for(const angle of [0,40,90,0,90,0]){
      placeInner(obj,leaf.inner,{mode:"inner",angle,pivot:plan.pivot});
      assert.deepEqual(at(left?5:635,0,2),[a,94,30]);
      if(!angle)assert.deepEqual(at(0,890,0),[30,92,920]);
      if(angle===90)assert.deepEqual(at(left?640:0,890,2),[a,-541,920]);
    }
    const {windows,lock}=innerPatterns(640,890,hand);
    assert.deepEqual(windows.map(p=>p.v),[820,670,520,370]);
    assert.equal(lock.u,left?590:50);
    const cuts=appendInner([], [...windows,lock],innerBoard(640,890,2.5)).holes;
    const cut=accessory({parts:[]},{...leaf,inner:{...leaf.inner,cuts}},s);
    assert.equal(cut.children[0].children[0].geometry.parameters.shapes.holes.length,5);
    const draft={holes:[...cuts,{face:"inner",type:"circle",id:"H9",u:92,v:50,diameter:12}],dimensions:s,doorHinge:left?"right":"left"};
    rebaseInner(draft);
    assert.equal(draft.holes[4].u,left?50:590);
    assert.equal(draft.holes[5].u,92);
    assert.equal(mirrorInner(draft.holes,640)[5].u,548);
    disposeTree(obj);disposeTree(cut);
  }
});
test("Both handed uprights retain slot end distances, mirror with the pivot and stay still during swing",()=>{
  const s={...spec,height:950,frameGauge:1.5};
  const mesh={parts:[{vertices:[[0,50,12],[0,370,12],[0,690,12],[0,740,16]],triangles:[[0,1,3],[1,2,3]]}]};
  for(const hand of ["left","right"]){
    const plan=doorPlan({...s,hinge:hand},{hand});
    const pillars=doorAssembly(s,plan).mounts.filter(m=>m.inner.kind!=="leaf");
    assert.equal(pillars.length,2);
    for(const m of pillars){
      const p=m.inner,obj=accessory(mesh,m,s),x=p.hand==="left"?1.5:598.5;
      assert.equal(p.hand===hand,p.kind==="post03");
      assert.deepEqual(p.studs,[80,475,870].map(z=>[x,82,z]));
      const body=obj.children[0].children[0];
      for(const angle of [0,90]){
        placeInner(obj,p,{mode:"studs",angle,pivot:plan.pivot});
        assert.equal(obj.children[1].children.length,3);
        const points=[0,1,2].map(i=>body.localToWorld(obj.position.clone().fromBufferAttribute(body.geometry.attributes.position,i)).toArray().map(v=>Math.round(v*100)/100));
        assert.deepEqual(points,p.studs);
      }
      disposeTree(obj);
    }
  }
});
test("Inner swing and exterior sweep report actual obstructions while leaving room at the trial setting",()=>{
  for(const hand of ["left","right"]){
    assert.deepEqual(innerTravel(spec,doorPlan(spec,{hand})),{limit:90,warning:""});
    assert.match(innerTravel(spec,doorPlan(spec,{hand,axis:24})).warning,/立柱/);
    const obstacle={parts:[{bounds:[570,24,100,590,78,300],name:"扩展轨"}]};
    if(hand==="left")assert.match(innerTravel(spec,doorPlan(spec,{hand}),obstacle).warning,/扩展轨/);
  }
  assert.equal(doorPlan({...spec,width:510}).fits,true);
  assert.equal(doorPlan({...spec,height:580}).fits,true);
  assert.ok(doorPlan({...spec,depth:125}).issues.length);
  const s=spec,bin={...lockScene(s).mounts[0],id:"bin",profile:"box",material:a4,rule:initialRule("box"),
    x:300,y:397,w:270,h:230,size:[270,230,30]};
  for(const recess of [26,80]){
    const {mounts}=doorAssembly(s,doorPlan(s,{recess}));
    const leaf=mounts.find(m=>m.inner.kind==="leaf");
    checkDoorClearance([bin,...mounts],s);
    assert.equal(!!leaf.issue,recess===26);
    const probe=createClearance(s,[bin,...mounts],defaultMotion);
    assert.equal(!!probe.at(closed),recess===26);
  }
});

const bigBox=make("JN-ATT-010","JN-ATT-010","box",[342.1,430.8,90]);
const fixtureRecords=[...innerRecords,a4,bigBox];
const tryPoints=(s,d,manual=[])=>points.preview(s,d,sheet([],s),fixtureRecords,manual);
test("An inner door may require a different face but never a shorter rail",()=>{
  for(const [depth,long] of [[250,227],[300,277],[350,327]]){
    const s={...spec,depth};
    const source={...sheet([],s),fixingPlan:{innerDoor:doorPlan(s,{hand:"left",recess:80})}};
    const advice=choice(source,"FJ.AE.KZG."+long);
    assert.equal(advice.alternative,undefined);
    assert.equal(choice(source,"FJ.AE.KZG.187").state,"blocked");
    assert.equal(advice.state,"adjust");
    assert.equal(source.rows.length,0);
    assert.equal(source.fixingPlan.innerDoor.config.recess,80);
  }
});
test("The entry moves with the strip on a shallow cabinet but the lift seat and manual cuts remain fixed",()=>{
  const s={...spec,width:500,height:550,depth:200,thickness:1.5,frameGauge:1.5,hinge:"left"};
  const e={id:"strip",code:inside.kit.strip,position:inside.defaultPosition(inside.kit.strip,0,s)};
  const interior=inside.planInside(s,[e]);
  const f={stations:[],interior,settings:{}};
  const cfg={...entry.preset(s,1,true),cut:true,approved:"old"};
  const bottom=entry.layout(s,cfg,[],f);
  const source={...sheet([],s),fixingPlan:f,structurePlan:{entry:{...bottom,issues:["进线板与安装条重叠"]},
    controls:{seats:[{name:"提升座",bounds:[363.5,22,1.5,395.5,38,53]}]}}};
  const pins=["strip/0","entry"];
  for(const pin of pins)assert.equal(smart.stripWithEntry(s,source,[],[],[pin]),undefined);
  const move=smart.stripWithEntry(s,source,[],[]);
  assert.equal(move.entry.approved,undefined);
  assert.equal(move.entry.plates[0].front,67);
  const revised=inside.planInside(s,[{...e,position:move.interior[e.code][0]}]);
  assert.equal(revised.parts[0].bounds[1],40);
  const next=entry.layout(s,move.entry,[],{...f,interior:revised});
  assert.equal(next.plates[0].depth,bottom.plates[0].depth);
  assert.deepEqual(next.issues,[]);
  assert.equal(cfg.approved,"old");
  assert.equal(smart.stripWithEntry(s,source,[{id:"H71",face:"bottom",u:200,v:60,type:"circle",diameter:10}],[]),undefined);
});
test("The short AE door offers a joint stack only if neither box is pinned",()=>{
  for(const hinge of ["left","right"]){
    const s={...spec,width:500,height:550,depth:200,hinge};
    const first=points.addBox(points.startState(),s,a4);
    const d=points.addBox(first,s,a4,first.cfg.boxes[0]);
    const source={...sheet([[a4,2]],s),structurePlan:{fastening:tryPoints(s,d)}};
    const before=structuredClone(source);
    for(const pin of ["FJ.A4/0","FJ.A4/1"])assert.equal(smart.stackBoxes(s,source,fixtureRecords,[],[pin]),undefined);
    const proposal=smart.stackBoxes(s,source,fixtureRecords,[]);
    const plan=tryPoints(s,proposal.next);
    assert.deepEqual(plan.issues,[]);
    assert.equal(plan.boxes[1].mount.y-plan.boxes[0].mount.y,234);
    assert.equal(plan.holes.length,0);
    assert.deepEqual(before,source);
  }
});
test("The double door lift affects the box on the same leaf only",()=>{
  for(const hand of ["right","left"]){
    const s={...double,height:800,width:1200};
    const d=points.addBox(points.startState(),s,a4);
    d.cfg.boxes[0].rule.face=hand;
    const box=tryPoints(s,d).boxes[0].mount;
    const controls=devices.defaultSettings(s);
    const index=devices.hands(s).indexOf(hand);
    const source={...sheet([[a4]],s),structurePlan:{controls:{config:controls}}};
    for(const l of controls.leaves)Object.assign(l,{lift:true,rise:box.y+3,liftX:296});
    controls.leaves[index].lift=false;
    assert.equal(smart.avoidBox(s,d,source,fixtureRecords,[],0),undefined);
    controls.leaves[index].lift=true;
    assert.ok(smart.avoidBox(s,d,source,fixtureRecords,[],0));
  }
});
test("Envelope overlap depth is symmetric for angled boxes, touching and clear faces give zero",async()=>{
  const {OBB}=await import("three/addons/math/OBB.js");
  const a=new OBB(),b=new OBB();
  for(const q of [a,b])q.halfSize.set(2,2,2);
  for(const x of [4,5]){b.center.x=x;assert.equal(envelopeDepth(a,b),0);}
  b.center.x=3;
  assert.equal(envelopeDepth(a,b),1);
  b.rotation.makeRotation(Math.PI/4);
  assert.equal(envelopeDepth(a,b),1.83);
  assert.equal(envelopeDepth(b,a),1.83);
});
test("AE A4 drawing centres follow the door and the hinge side without projecting to both panels",()=>{
  const d=points.addBox(points.startState(),spec,a4);
  assert.equal(tryPoints(spec,d).holes.length,0);
  const b=points.replaceBox(d,0,{mode:"screw",rule:{...d.cfg.boxes[0].rule,x:22}});
  for(const [hinge,u] of [["left",319.5],["right",275.5]]){
    const plan=tryPoints({...spec,hinge},b);
    assert.deepEqual(plan.issues,[]);
    assert.deepEqual(new Set(plan.holes.map(h=>h.u)),new Set([u-126.5,u+126.5]));
    assert.deepEqual(new Set(plan.holes.map(h=>h.v)),new Set([90,260]));
    assert.ok(plan.holes.every(h=>h.face==="door"&&h.diameter===5.5));
  }
  const [m]=tryPoints(spec,d).mounts;
  assert.equal(points.moveBox(spec,m,298,140).x,0);
  assert.equal(points.moveBox(spec,m,320.5,155).y,40);
  assert.equal(tryPoints(spec,b,[{face:"door",u:200,v:130,type:"circle",id:"H12",diameter:8}]).holes.length,0);
});
test("FJ.A4 V2 keeps four location points out of machining and retains its V1 mesh",()=>{
  const item={...a4,version:2,modelHistory:[{version:1,fitting:a4.fitting}]};
  const source=sheet([[item]]),draft=points.addBox(points.startState(),spec,item);
  const view=d=>points.preview(spec,d,source,[item],[]);
  const plan=view(draft);
  assert.deepEqual(plan.issues,[]);
  assert.equal(plan.boxes[0].points.length,4);
  const fastening={boxes:[{...plan.boxes[0],code:item.code}]};
  assert.deepEqual(groupsFor({},{...source,structurePlan:{fastening}}),[]);
  for(const patch of [{mode:"screw"},{mode:"weld"},{count:2},{dx:254},{dy:169}]){
    const stale=view(points.replaceBox(draft,0,patch));
    assert.match(stale.issues[0],/仅支持原图四点定位/);
    assert.equal(stale.holes.length,0);
    assert.equal(stale.mounts[0].fastening.mode,"locate");
  }
  assert.equal(archivedModel(item,1).meshUrl,"test?version=1");
  assert.equal(planAssembly(sheet([[a4]]),[item]).mounts[0].material.meshUrl,"test?version=1");
});
test("two leaves use separate counters, machining and BOM deltas on copy and removal",()=>{
  const b=points.replaceBox(points.addBox(points.startState(),double,a4),0,{mode:"screw"});
  const both=points.replaceBox(points.addBox(b,double,a4,b.cfg.boxes[0]),1,{mode:"weld"});
  const plan=tryPoints(double,both);
  assert.deepEqual(plan.issues,[]);
  assert.ok(plan.holes.every(h=>h.face==="door_right"));
  assert.equal(plan.holes.length,4);
  assert.ok(plan.boxes[1].points.every(h=>h.face==="door"));
  const one=points.removeBox(both,0);
  assert.equal(tryPoints(double,one).holes.length,0);
  assert.equal(one.cfg.boxes[0].index,0);
  assert.deepEqual(points.pointSteps(sheet([[a4,2]],double),[a4],one),[{type:"quantity",id:a4.id,qty:1}]);
  assert.deepEqual(points.pointSteps(sheet([[a4]]),[a4],points.removeBox(one,0)),[{type:"remove",id:a4.id}]);
});
test("independent A3 trial pattern reports inner leaf and brace collisions",()=>{
  const d=points.addBox({...points.startState(),inner:doors.innerDefault},spec,bigBox);
  assert.notEqual(d.cfg.boxes[0].dx,253);
  assert.match(tryPoints(spec,d).issues[0],/内门/);
  const deeper={...d,inner:{...d.inner,recess:115}};
  assert.deepEqual(tryPoints(spec,deeper).issues,[]);
  assert.match(tryPoints(spec,points.replaceBox(deeper,0,{rule:{...d.cfg.boxes[0].rule,x:100}})).issues[0],/弯角件/);
});
test("inner earth stud follows opening leaf, fixed posts keep their datums",()=>{
  for(const hand of ["left","right"]){
    const d={...points.startState(),inner:{...doors.innerDefault,hand}};
    const p=tryPoints({...spec,hinge:hand},d),x=hand==="left"?45:495;
    assert.deepEqual([p.ground.x,p.ground.y],[x,35]);
    assert.equal(p.inner.parts.flatMap(t=>t.studs).length,6);
    const m=p.mounts.find(m=>m.inner.kind==="leaf");
    const leaf=innerMesh({parts:[]},m.inner,m.id);
    const pos=angle=>{
      placeInner(leaf,m.inner,{mode:"inner",pivot:p.inner.pivot,angle});
      leaf.updateMatrixWorld(true);
      const pin=leaf.children[0].children.find(v=>v.userData.earth);
      return pin.getWorldPosition(pin.position.clone()).toArray().map(v=>Math.round(v));
    };
    assert.deepEqual(pos(0),[x+30,57,65]);
    assert.notDeepEqual(pos(65),pos(0));
    assert.equal(pos(65)[2],65);
    const spot={side:"left",edge:200,bottom:655,length:14};
    assert.equal(points.contact(p.inner,spot,spec).issue,"");
    p.inner.parts.find(q=>q.kind==="leaf").cuts=[{type:"circle",u:200,v:655,diameter:12}];
    assert.match(points.contact(p.inner,spot,spec).issue,/开孔/);
  }
});
test("automatic assembly uses the reviewed box rule and the matching version only",()=>{
  const d=points.addBox(points.startState(),spec,a4),o=d.cfg.boxes[0];
  const data=sheet([[a4]]);
  data.structurePlan={gauge:{door:2},config:{},fastening:{boxes:[{option:{...o,rule:{...o.rule,x:42}}}]}};
  assert.equal(planAssembly(data,[a4]).mounts[0].x,339.5);
  data.structurePlan.fastening.boxes[0].option.version=2;
  assert.equal(planAssembly(data,[a4]).mounts[0].x,297.5);
});

test("AE formed top and bottom use the wrap gauge and the drawing's rear clearance",()=>{
  for (const [cabinet,expected] of [
    [{...spec,width:380,height:300,depth:210},[377,188.4]],
    [{...spec,hinge:"left"},[597,228.4]],
    [spec,[597,228.4]],
    [{...double,height:800,depth:300},[997,278.4]]
  ]) {
    const plan=structureOf(cabinet);
    assert.deepEqual(core.sizing(cabinet).board(plan.wrap),expected);
  }
  const mixed=structureOf(spec,{},{wrap:1.2,panel:{top:1.5,bottom:1.8}});
  assert.deepEqual(core.sizing(spec).board(mixed.wrap),[597.6,228.7]);
  assert.deepEqual(mixed.panel,{top:1.5,bottom:1.8});
});

test("AE width recommendations share 800, preserve the actual leaf and use a uniform outer gauge",()=>{
  for(const [width,expected] of [[799,"AE-101"],[800,""],[801,"AE-202"],[999,"AE-202"],[1000,"AE-202"]])
    assert.equal(core.sizing({...spec,width}).suggested,expected);
  for(const [height,mount] of [[500,2],[501,2],[599,2],[600,2.5]])
    assert.equal(core.sizing({...spec,height}).recommended.mount,mount);
  assert.equal(core.sizing({...spec,width:380,height:300}).recommended.door,2);
  assert.deepEqual(core.sizing(double).leaf,[495,1094]);
  assert.equal(core.sizing({...spec,height:600,depth:249}).minimum,1.2);
  assert.equal(core.sizing({...spec,height:600,depth:250}).minimum,1.5);
});

test("Seat adjustment changes switch engagement and lamp support spacing is bounded by available length",()=>{
  const c=devices.defaultSettings(spec,true),l={...c.leaves[0],saddle:26,roller:8,pad:1};
  assert.equal(devices.contact(spec,l,0).depth,3);
  assert.equal(devices.contact(spec,l,60).pressed,false);
  assert.equal(devices.contact(spec,{...l,pad:3},0).state,"压入过量");
  assert.ok(devices.liftStroke(spec,l,0)>devices.liftStroke(spec,l,15));
  const lamp=clip=>devices.plan(spec,{...c,leaves:[l],light:{...c.light,clip,drop:7}});
  assert.ok(lamp(190).seats.some(q=>q.name.includes("限位支座")));
  assert.ok(!lamp(190).issues.some(t=>t.includes("灯夹")));
  assert.ok(lamp(360).issues.some(t=>t.includes("灯夹")));
});

test("Crossbar returns move with the row, clear the vent after raising it and never add a cut",()=>{
  const a=barRow(bars[0]);a.position.support=38;
  const s={...double,depth:300},p=bar.planCrossbars(s,[a]),part=p.parts[0];
  const moved=bar.moveCrossbar(part,p,s,120,0,false).position;
  const q=bar.planCrossbars(s,[{...a,position:moved}]);
  assert.equal(moved.support,38);
  for(const [i,box] of q.parts[0].supports.entries()){
    assert.equal(box[4]-box[1],38);
    assert.equal(box[2]-part.supports[i][2],120);
  }
  const check=crossbars=>panels.layout(s,{...panels.defaults,lock:panels.stock(s,"none"),
    vents:[{model:0,kit:"pair",face:"right",x:50,z:50,bore:6,cut:true}]},
    {fixingPlan:{holes:[],crossbars}});
  assert.ok(check(p).groups.some(r=>r.issue.includes("横装侧支承")));
  assert.equal(check(q).holes.length,5);
  assert.ok(!check(q).groups.some(r=>r.issue));
  const rows=audit.operations(s,{fixingPlan:{crossbars:q}});
  assert.equal(rows.filter(r=>r.face==="projection"&&r.state==="不加工").length,4);
  assert.equal(rows.filter(r=>r.kind==="开孔").length,0);
});

const transmissionConfig=()=>({...panels.defaults,lock:{...panels.stock(spec,"MS830"),drive:{...panels.drawings.transmission}}});
test("MS830 drive releases in opposite directions, follows the four existing cuts and meets fixed obstructions",()=>{
  const cfg=transmissionConfig(),g=panelMesh.frame(spec,"door");
  cfg.lock.cut=true;
  panelMesh.hardware(g,spec,cfg,"door");
  const group=g.getObjectByName("ms830-drive");
  group.userData.slide(1);
  assert.equal(group.getObjectByName("ms830-upper").position.z,-12);
  assert.equal(group.getObjectByName("ms830-lower").position.z,12);
  disposeTree(g);
  const a=panels.layout(spec,cfg,sheet([])),b=panels.layout(spec,panels.move(spec,cfg,cfg.lock,"l0",0,40),sheet([]));
  assert.equal(a.holes.length,4);
  for(const [i,h] of b.holes.entries())assert.ok(Math.abs(h.v-a.holes[i].v-40)<1e-4);
  assert.equal(b.drive.upper.length,a.drive.upper.length-40);
  assert.equal(b.drive.lower.length,a.drive.lower.length+40);
  const s={...spec,gauge:2,structure:{...structureOf(spec),panels:{config:cfg,groups:[],holes:[],kits:[],issues:[],pending:[]},
    controls:{seats:[{name:"测试支承",bounds:[50,13,550,75,22,610]}]}}};
  assert.match(createClearance(s,[],defaultMotion).at(closed).label,/MS830/);
});

test("Assembly review reports missing rows, retains both hinge sides, deduplicates and separates operations in CSV",()=>{
  const cfg=transmissionConfig(),h={face:"door",id:"H1",u:120,v:110,type:"circle",diameter:6};
  const structurePlan={...structureOf(spec),panels:{config:cfg,groups:[],holes:[h],kits:[],issues:[],pending:["MS830"]}};
  const data={...sheet([[a4]]),structurePlan,hingePlan:{levels:[57.5,400,742.5]},warnings:[]};
  const s={...spec,gauge:2,structure:structurePlan};
  const report=audit.inspectCabinet(data,{spec:s,mounts:[],checks:[]},[h]);
  const {rows,notes}=report;
  assert.ok(notes.some(n=>n.level==="缺项"&&n.text.includes("已装 0 / 1")));
  assert.equal(rows.filter(r=>r.face==="returns").length,12);
  assert.equal(rows.filter(r=>r.owner==="换向预留").length,6);
  assert.equal(rows.filter(r=>r.owner==="接地"&&r.kind==="种焊").length,2);
  assert.equal(rows.filter(r=>r.id==="H1").length,1);
  assert.equal(rows.find(r=>r.id==="H1").state,"待技术复核");
  assert.equal(rows.filter(r=>r.owner==="MS830 导向座"&&r.kind==="定位").length,2);
  const csv=audit.reviewCSV({...report,rows:[...rows,{...rows[0],owner:'=A"B'}]},spec);
  assert.equal(csv.split("\r\n").length,rows.length+2);
  assert.ok(csv.includes('"\'=A""B"')&&csv.includes("待技术复核")&&csv.includes("不加工"));
});

test("Five reference candidates compare real mesh extents with temporary offsets and no sheet mutation",()=>{
  const mesh={parts:[{vertices:[[-2,-8,0],[10,10,11]]}]},data=sheet([[hinge]]);
  const before=structuredClone(data);
  assert.equal(refs14.choices.length,5);
  assert.deepEqual(refs14.dimensionsOf(mesh),[12,18,11]);
  for(const [i,pair] of refs14.choices.entries()){
    const a=refs14.samplePose(i,false,mesh,spec,data,[0,0,0],0,true);
    const b=refs14.samplePose(i,true,mesh,spec,data,[16,0,-6],1,true);
    assert.equal(a.key,pair[0]);assert.equal(b.key,pair[2]);
    assert.deepEqual(b.at,[a.at[0]+16,a.at[1],a.at[2]-6]);
  }
  assert.deepEqual(before,data);
});

test("Archived and imported cuts keep their origin and localise offset overlaps or edges without flagging circle corners",()=>{
  const circle=(id,u,v,diameter=10)=>({face:"back",id,u,v,type:"circle",diameter});
  const manual=[circle("H1",100,100),circle("H2",108,108),{...circle("H3",114,110),sourceId:"part"},
    circle("H4",spec.width-2,400),{face:"mount",id:"H5",u:180,v:180,type:"slot",width:50,height:8},
    {...circle("H6",205,180),face:"mount"}];
  const out=audit.inspectCabinet(sheet([]),{spec,mounts:[],checks:[]},manual);
  assert.match(out.notes.find(n=>n.point==="H4").text,/超出板面/);
  assert.ok(out.notes.some(n=>n.face==="back"&&n.point==="H3"&&n.text.includes("H2")));
  assert.ok(!out.notes.some(n=>n.point==="H2"));
  assert.equal(out.rows.find(r=>r.id==="H3").owner,"导入孔");
  assert.ok(out.notes.some(n=>n.face==="mount"&&n.point==="H6"&&n.text.includes("H5")));
  assert.ok(out.notes.some(n=>n.text.includes("历史版本")));
});

test("The inner-door preview and assembly review stop at the same fixed switch or crossbar return",()=>{
  const s={...spec,height:801,depth:300,hinge:"left"},innerDoor=doorPlan(s,{hand:"left",recess:110});
  const seat={name:"门板行程开关",bounds:[413.5,39.8,735.5,474.5,93.8,799.5]};
  const controls=devices.plan(s,devices.defaultSettings(s));
  const source={...sheet([],s),structurePlan:{...structureOf(s),controls:{...controls,seats:[seat]}},fixingPlan:{innerDoor,stations:[]}};
  const swing=innerTravel(s,innerDoor,undefined,undefined,source);
  assert.match(swing.warning,/行程开关/);
  assert.equal(swing.limit,2);
  assert.deepEqual(audit.inspectCabinet(source,{spec:{...s,structure:source.structurePlan},mounts:[],checks:[]}).swing,swing);
  const bar={name:"1U",bounds:[250,205,440,410,220,510],points:[],supports:[seat.bounds]};
  const other={fixingPlan:{crossbars:{parts:[bar]}}};
  assert.match(innerTravel(s,innerDoor,undefined,undefined,other).warning,/横装侧支承/);
  assert.equal(innerTravel(s,innerDoor).limit,90);
});

test("AE size advice follows clear depth, assembly dependencies and intentional exclusions",()=>{
  const small=sheet([],{height:550,depth:200,width:500,thickness:1.5});
  for(const code of ["FJ.AE.KZG.187",outfitCodes.cover,outfitCodes.base,outfitCodes.weld,
    doors.inner.codes.leaf,bar.cross.panel,bar.cross.bracket])
    assert.equal(choice(small,code).state,"blocked",code);
  assert.equal(choice(small,big.code).state,"adjust");
  const wider=sheet([],{thickness:1.5});
  assert.equal(choice(wider,"FJ.AE.KZG.327").alternative,"FJ.AE.KZG.227");
  assert.equal(choice(wider,"FJ.AE.KZG.227").state,"ok");
  assert.equal(choice(wider,outfitCodes.cover).alternative,outfitCodes.base);
  assert.equal(choice(sheet([[ring,2]]),outfitCodes.slope).state,"blocked");
  const both=sheet([[ring,2],[make(plateCode),2]]);
  assert.equal(exchange(both,outfitCodes.weld).length,2);
  assert.equal(selection(both,outfitCodes.weld).state,"adjust");
  assert.equal(selection({...both,spec:small.spec},outfitCodes.weld).state,"blocked");
  assert.equal(exchange(sheet([[make(outfitCodes.slope)]]),ring.code).length,1);
  assert.equal(choice(sheet([],double),ring.code).state,"blocked");
  assert.equal(both.rows.length,2);
  const roof=make(outfitCodes.weld);
  const toLid=exchangeSteps({...both,edits:{}},roof.code,{type:"add",id:roof.id,qty:1});
  assert.deepEqual(toLid.map(s=>s.type+":"+s.id),["remove:"+ring.id,"add:"+roof.id]);
  const restore=exchangeSteps({...sheet([[roof]]),edits:{["part:"+ring.id]:{type:"remove"}}},ring.code,{type:"add",id:ring.id,qty:2});
  assert.deepEqual(restore.map(s=>s.type+":"+s.id),["remove:"+roof.id,"restore:part:"+ring.id]);
  assert.equal(choice(sheet([],{model:"JA"}),outfitCodes.cover),undefined);
});

test("Entry avoidance keeps size, boss, seal and manual datum intact and expires approval",()=>{
  const s={...spec,depth:300};
  const cfg={...entry.preset(s,1,true),approved:"previous"};
  const holes=[{face:"bottom",id:"H7",type:"circle",u:entry.layout(s,cfg).plates[0].u,v:62,diameter:7}];
  const before=entry.layout(s,cfg,holes);
  assert.match(before.issues[0],/H7/);
  const {next}=smart.avoidEntry(s,cfg,sheet([]),holes);
  const after=entry.layout(s,next,holes);
  assert.equal(next.approved,undefined);
  assert.equal(cfg.approved,"previous");
  assert.deepEqual(after.issues,[]);
  assert.equal(after.plates[0].depth,before.plates[0].depth);
  assert.equal(next.plates[0].boss,24);
  assert.equal(holes[0].v,62);
});

test("Vent avoidance moves only the chosen group and respects independent manual holes",()=>{
  const a={...panels.makeVent("door",0,50,50),cut:true},b={...a};
  const cfg={...panels.defaults,vents:[a,b],approved:"stale"};
  const data={...sheet([]),lockPlan:[]};
  const plan=panels.layout(spec,cfg,data);
  assert.match(plan.faults[0],/其他孔组/);
  const {u,v}=plan.groups[0];
  const manual=[{id:"H7",face:"door",u,v:v+105,type:"circle",diameter:10}];
  const hit=smart.avoidVent(spec,cfg,data,manual,[],1);
  assert.equal(hit.next.approved,undefined);
  assert.deepEqual(hit.next.vents[0],a);
  assert.deepEqual(cfg.vents[1],a);
  assert.deepEqual(panels.layout(spec,hit.next,data,manual).faults,[]);
  assert.equal(panels.layout(spec,hit.next,data,manual).holes.length,10);
  assert.equal(smart.avoidVent(spec,hit.next,data,manual,[],1),undefined);
  assert.equal(manual[0].v,v+105);
});

test("Right-hand cabinet maps drawing-side vents to the physical rail, never the opposite wall",()=>{
  const source={...sheet([]),lockPlan:[],fixingPlan:{holes:[],interior:{parts:[
    {name:"侧轨",position:{face:"left"},bounds:[1.5,30,380,20,230,420]}]}}};
  const draw=face=>({...panels.defaults,vents:[panels.makeVent(face,0,50,50)]});
  assert.match(panels.layout(spec,draw("right"),source).faults[0],/侧轨/);
  assert.equal(panels.layout(spec,draw("left"),source).faults.length,0);
  const hit=smart.avoidVent(spec,draw("right"),source,[],[],0);
  assert.equal(panels.layout(spec,hit.next,source).faults.length,0);
  assert.equal(hit.next.vents[0].face,"right");
});

test("Light proposal does not mutate the original or carry a prior approval",()=>{
  const s={...spec,depth:200};
  const cfg=devices.defaultSettings(s);
  cfg.light={...cfg.light,enabled:true,original:true,mount:"rail"};
  cfg.approved="historical";
  const move=smart.avoidLight(s,cfg,sheet([],s),[],[]);
  assert.ok(move);
  assert.equal(move.next.light.mount,"weld");
  assert.equal(move.next.light.original,false);
  assert.equal(move.next.approved,undefined);
  assert.equal(cfg.light.original,true);
  assert.equal(cfg.approved,"historical");
});

test("AE full kit retains travel and uses a separate trial shoe, with no mutation of the original",()=>{
  for(const hinge of ["left","right"]){
    const s={...spec,width:800,height:1000,depth:350,hinge,gauge:2};
    const c=devices.defaultSettings(s,true),door=doorPlan(s,{hand:"left"});
    const source={...sheet([],s),structurePlan:{config:{controls:c},wrap:1.5,panel:{top:1.5,bottom:1.5}},
      fixingPlan:{innerDoor:door}};
    source.structurePlan.controls=devices.plan(s,c,source);
    const ctx={sheet:source,records:[],manual:[],plan:{spec:s,mounts:[]},pins:[]};
    const old=structuredClone(c);
    const [move]=layoutAdvice.controlAdvice(ctx);
    assert.ok(move?.trial);
    const next=move.fixing.structure.controls,leaf=next.leaves[0];
    assert.ok(leaf.lift&&leaf.sensor&&leaf.stop&&leaf.low&&leaf.compact&&next.light.enabled);
    assert.equal(leaf.angle,110);
    const test=devices.plan(s,next,source);
    assert.deepEqual(test.issues,[]);
    assert.equal(test.sequence.inner,90);
    assert.equal(test.seats.find(k=>k.name.includes("提升座")).bounds[5],27);
    assert.deepEqual(layoutAdvice.controlAdvice({...ctx,pins:["control/lift/0"]}),[]);
    assert.deepEqual(c,old);
  }
});
test("AE replacement keeps quantity and manual features, refuses pinned or duplicate tiers",()=>{
  const part={id:"a",origin:"engineering",perUnit:2};
  const old={parts:[part],holes:[{id:"H71"}]};
  const records=[{id:"b",kind:"accessory",code:"FJ.AE.KZG.187",version:1}];
  const move={swap:{from:"a",to:"b"},fixing:{}};
  const patch=layoutAdvice.advicePatch(old,records,move);
  assert.equal(patch.parts[0].perUnit,2);
  assert.equal(patch.parts[0].id,"b");
  assert.equal(patch.holes,undefined);
  assert.equal(old.parts[0].id,"a");
  assert.equal(layoutAdvice.advicePatch({...old,positionPins:["spec/a"]},records,move),undefined);
  assert.equal(layoutAdvice.advicePatch({...old,parts:[part,records[0]]},records,move),undefined);
});
test("Box retrieval clearance is independent of overlap and door hand",()=>{
  const b={hand:"left",w:100,h:60,x:90,y:50};
  const top={...b,y:110.5};
  assert.equal(layoutAdvice.topSpace(b,[b,top],400),.5);
  assert.equal(layoutAdvice.topSpace(b,[b,{...top,hand:"right"}],400),320);
  assert.equal(layoutAdvice.topSpace(b,[b,{...top,x:220}],400),320);
});
test("AE-101 keeps the original door set, guides both hinges and rejects insufficient opening",()=>{
  for(const hinge of ["left","right"]){
    const s={...spec,width:800,height:1200,depth:400,hinge,gauge:2};
    const c=devices.defaultSettings(s,true);
    c.leaves[0].lift=false;
    const door=doorPlan(s,{hand:hinge});
    const source={...sheet([],s),structurePlan:{wrap:1.5,panel:{top:1.5,bottom:1.5}},fixingPlan:{innerDoor:door}};
    const before=structuredClone(c);
    const move=smart.avoidDoors(s,c,source,[],[]);
    assert.ok(move);
    assert.deepEqual(c,before);
    assert.equal(move.plan.sequence.minimum,93);
    assert.equal(move.plan.pilots.length,3);
    assert.equal(move.plan.marks.length,2);
    const leaf=move.next.leaves[0];
    assert.ok(leaf.low&&leaf.sensor&&leaf.stop&&leaf.fit==="bridge");
    assert.equal(leaf.angle,110);
    assert.equal(leaf.press,2);
    const shifted=devices.moved(move.next,s,{item:"stop",index:0},0,.1).leaves[0];
    assert.equal(shifted.guideDrop,25);
    assert.equal(shifted.down,leaf.down);
    assert.equal(shifted.pinStop,true);
    const down=devices.moved(move.next,s,{item:"stop",index:0},0,-5);
    assert.equal(down.leaves[0].guideDrop,28);
    assert.ok(devices.plan(s,down,source).issues.some(m=>m.includes("净空")));
    assert.equal(devices.contact(s,leaf,0).pressed,true);
    assert.equal(devices.contact(s,leaf,1).pressed,false);
    const low=devices.plan(s,{...move.next,leaves:[{...leaf,angle:90}]},source);
    assert.match(low.sequence.issue,/内门/);
    const locked={...c,leaves:[{...c.leaves[0],pinSwitch:true,pinStop:true}]};
    assert.equal(smart.avoidDoors(s,locked,source,[],[]),undefined);
    const pilot=move.plan.pilots[1],u=(hinge==="left"?pilot.x:s.width-pilot.x)-1.5;
    const hit=devices.plan(s,move.next,source,[{id:"H1",face:"top",u,v:398.4-pilot.y,type:"circle",diameter:8}]);
    assert.ok(hit.issues.some(t=>t.includes("H1")));
  }
});

test("Registered Z returns and M6×16 travel for either pivot on both single-door hands",async()=>{
  const {validatePosts,postDrawing}=await import("../arc-segmented-control/src/inner-post-rule.ts");
  const {clampFit,clampId}=await import("../arc-segmented-control/src/inner-post-fit.ts");
  for(const [hinge,cases] of [["left",[[600,800,250],[550,700,180],[800,1100,350]]],
      ["right",[[600,800,250],[520,720,200],[750,1000,350]]]]){
    for(const [width,height,depth] of cases)for(const hand of ["left","right"])for(const recess of [80,90]){
      const s={...spec,width,height,depth,hinge,gauge:2,frameGauge:1.5};
      const plan=doors.previewInner(s,{...doors.innerDefault,hand,recess},innerRecords,undefined,undefined,doors.innerStandard),source={spec:{...s,model:"AE-101"},innerPostRule:plan.postRule};
      assert.equal(validatePosts(source,plan),"");
      assert.match(validatePosts({...source,innerPostRule:undefined},plan),/未登记/);
      assert.deepEqual(innerTravel(s,plan),{limit:90,warning:""});
      const travel=innerTravel(s,{...plan,pivot:[plan.pivot[0],recess]});
      assert.equal(travel.limit,67);
      assert.match(travel.warning,hinge==="left"?/左立柱 03/:/右立柱 03/);
      assert.equal(innerTravel(s,doorPlan(s,{hand,recess})).limit,90); // frozen pre-Z plan
      assert.equal(plan.postRule.pending,true);
      for(const m of doorAssembly(s,plan).mounts.filter(m=>m.inner.kind!=="leaf")){
        const p=m.inner,left=p.hand==="left",sgn=p.kind==="post03"?1:-1;
        const id=sgn===1?"post-03":"post-0301";
        const mesh={parts:[{id:id+"-3",vertices:[[sgn*43,10,0],[sgn*45,10,16],[sgn*43,730,0]],triangles:[[0,1,2]]}]};
        const obj=accessory(mesh,m,s),lip=obj.children[0].children[0];
        assert.deepEqual(clampFit(p),{root:.25,flange:2.9,socket:2.75,projection:8,issue:""});
        const x=left?58:width-60;
        assert.match(clampFit(p,[{name:"支座",bounds:[x,recess+36,height/2-1,x+2,recess+38,height/2+1]}]).issue,/第2处锁紧套筒/);
        assert.match(clampFit({...p,clamp:{...p.clamp,slot:[15,8],sideDatum:14}}).issue,/焊钉根部/);
        assert.match(clampFit({...p,clamp:{...p.clamp,studLength:7}}).issue,/螺纹/);
        const ids=obj.children.filter(o=>o.userData.assembly).map(o=>o.userData.assembly);
        assert.deepEqual(ids,[0,1,2].flatMap(i=>["stud","nut"].map(role=>clampId(p,role)+"#"+i)));
        placeInner(obj,p,{mode:"studs",angle:0,pivot:plan.pivot});
        const points=[0,1,2].map(i=>lip.localToWorld(obj.position.clone().fromBufferAttribute(lip.geometry.attributes.position,i)).toArray().map(v=>Math.round(v*100)/100));
        assert.deepEqual(points.map(pt=>pt[1]),[recess+7.9,recess+23.9,recess+7.9]);
        assert.deepEqual(points.map(pt=>pt[2]),[40,40,height-40]);
        assert.deepEqual(p.studs,[80,height/2,height-80].map(z=>[left?1.5:width-1.5,recess+33.9,z]));
        assert.equal(postDrawing(mesh),mesh);
        disposeTree(obj);
      }
    }
  }
});

test("The two catalog returns turn once, retain end reliefs and leave the drawing source unchanged",async()=>{
  const {postDrawing}=await import("../arc-segmented-control/src/inner-post-rule.ts");
  for(const [id,key,sign] of [
    ["post-03","c2591086b3fa83392aa6918e977527ef37da6ecc0818f35c396664a2c3597375",1],
    ["post-0301","d2488d7a9f4a4e7a20c324b21ae73ee613fd4ca7b481639399fe8e45d87e0830",-1]
  ]){
    const source={key,dimensions:{width:45,depth:740,height:30},parts:[1,2,3].map(n=>({id:id+"-"+n,
      vertices:[[43*sign,10,0],[45*sign,730,16]]}))};
    const before=structuredClone(source),next=postDrawing(source);
    assert.deepEqual(next.parts[2].vertices,[[43*sign,10,-14],[45*sign,730,2]]);
    assert.equal(next.dimensions.height,44);
    assert.deepEqual(next.parts.slice(0,2),before.parts.slice(0,2));
    assert.deepEqual(source,before);
    assert.deepEqual(postDrawing(next),next);
  }
});

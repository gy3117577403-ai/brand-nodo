// Run with Playwright CLI on an isolated CAD instance at 127.0.0.1:61243.
// Open project-workbench.html?view=models&holeReviewCase=L1 (L1..L5, R1..R5, D1..D5).
// The only writable target is the unique sample created by this run.
async page=>{
  async function initialCabinet(){
  const launch=new URL(page.url()), key=launch.searchParams.get("holeReviewCase");
  const check=(ok,msg)=>{if(!ok)throw Error(key+" "+msg)};
  check(launch.hostname==="127.0.0.1"&&launch.port==="61243"&&/^[LRD][1-5]$/.test(key),"仅在独立 CAD 验收库运行");
  const [side,index]=key,dual=side==="D", n=+index-1;
  const [w,h,d]=[[500,550,200],[600,600,250],[600,800,300],[800,1000,350],[800,1200,400]][n];
  const width=dual?(n>2?1200:1000):w;
  const name="孔位复核-"+key+"-"+Date.now();
  const exact=name=>({name,exact:true});
  const button=(name,where=page)=>where.getByRole("button",exact(name));
  const dialog=page.getByRole("dialog"),board=page.locator(".asm-list");
  const view=name=>button(name,page.getByRole("group",exact("工程视图")));
  const errors=[];
  const onerror=e=>errors.push(e.message);
  page.on("pageerror",onerror);
  page.setDefaultTimeout(10000);
  try{
    await page.setViewportSize({width:1655,height:900});
    await button("新建本地").click();
    await dialog.getByRole("textbox",exact("工程名称")).fill(name);
    await dialog.getByRole("radio",exact(dual?"AE-202":side==="L"?"左开门":"右开门")).click();
    for(const [label,v] of [["宽",width],["高",h],["深",d]])
      await dialog.getByRole("spinbutton",exact(label)).fill(String(v));
    const response=page.waitForResponse(r=>r.url().endsWith("/assembly"));
    await button("创建工程",dialog).click();
    await page.getByRole("heading",exact(name)).waitFor();
    const id=new URL(page.url()).searchParams.get("cabinetProject");
    check(id&&id!==launch.searchParams.get("cabinetProject"),"未切到新建工程");
    const base=launch.origin+"/api/engineering/model-projects/"+id;
    const initial=await response;
    check(initial.ok()&&initial.url()===base+"/assembly","未生成工程预览");
    let sheet=await initial.json();
    const standard=h<=800?"MS813":"MS821";
    let hinges=(h<600?2:h>1000?4:3)*(dual?2:1),locks=1;
    check(sheet.hingePlan.count===hinges&&sheet.lockPlan[0].kind===standard&&sheet.spec.height===h&&
      sheet.spec.width===width&&sheet.spec.depth===d&&(dual?sheet.spec.model==="AE-202":sheet.spec.hinge===(side==="L"?"left":"right")),"规格与标配不符");
    const generated=page.waitForResponse(r=>r.url()===base+"/generate",{timeout:20000});
    await view("板面开孔").click();await button("一键生成三维",dialog).click();
    const job=await generated;
    check(job.ok(),(await job.text()).slice(0,160));
    await page.getByRole("region",exact("二维板面画布")).waitFor({timeout:240000});
    await view("工程出图").click();await button("图纸与版本").waitFor();
    await view("三维装配").click();
    await button("编辑本柜装配",board).waitFor();
    const saved=await (await page.request.get(base)).json();
    const rev=saved.previews[0];
    check(saved.activeRevision===1&&saved.previews.length===1&&rev.state==="ready"&&rev.meshUrl,"未生成三维归档");
    check(rev.lockPlan.length===locks&&rev.hingePlan.count===hinges,"修订与试装不一致");
    const mesh=await (await page.request.get(new URL(rev.meshUrl,launch).href)).json();
    const wrap=mesh.parts.find(p=>p.id==="wrap"),levels=rev.hingePlan.levels;
    check(wrap&&rev.hingePlan.sides==="installed"&&levels.length===hinges/(dual?2:1),"铰链加工侧错误");
    const sides=[10.5,width-10.5].map(x=>levels.flatMap(z=>[z-8.75,z+8.75]).filter(z=>
      [20,20+wrap.thickness].every(y=>wrap.vertices.filter(([u,v,w])=>Math.abs(v-y)<.01&&Math.abs(Math.hypot(u-x,w-z)-2.5)<.01).length>=4)).length);
    check(sides[0]===(side==="R"?0:levels.length*2)&&sides[1]===(side==="L"?0:levels.length*2),"铰链围板实孔错误 "+sides);
    check(mesh.parts.filter(p=>p.id==="door"||p.id==="door_right").every(p=>!p.holes?.length),"装配后存在额外门孔");
    check(!errors.length,errors.join("\n"));
    return {key,id};
  }finally{page.off("pageerror",onerror);}
}

 const {key,id}=await initialCabinet();
 const origin=new URL(page.url()).origin,exact=name=>({name,exact:true});
 const b=(name,scope=page)=>scope.getByRole("button",exact(name)),dlg=page.getByRole("dialog");
 const check=(ok,msg)=>{if(!ok)throw Error(msg)};
 const view=name=>b(name,page.getByRole("group",exact("工程视图")));
 const base=()=>origin+"/api/engineering/model-projects/"+id;
 const saved=async()=>await (await page.request.get(base())).json();
const canvas=page.getByRole("region",exact("二维板面画布")),inspect=page.locator(".eng-plate-inspector"), search=page.getByRole("searchbox",exact("查找孔号"));
 const until=async(f,msg='condition',t=6000)=>{const end=Date.now()+t;while(Date.now()<end){if(await f())return;await page.waitForTimeout(130);}throw Error(msg)};
 const idle=async()=>until(()=>page.getByText("草稿已暂存",{exact:false}).first().isVisible(),"没有暂存");
 const post=async(path,data)=>{const r=await page.request.post(base()+path,{headers:{Origin:origin,"X-NODO-Request":"engineering"},data});if(!r.ok())throw Error(path+' HTTP '+r.status()+' '+(await r.text()).slice(0,240));return await r.json()};
 const hole=(id,face,u,v,diameter=8)=>({id,face,u,v,type:"circle",anchor:"left",anchorV:"bottom",diameter});
 const seed=async(data,holes,mode="smart",disabled=[])=>{
 const {model,dimensions,doorHinge,sheetStock,parts,hingeSettings,lockRules,fixingSettings}=data.previews[0];
 const draft={model,dimensions:Object.fromEntries(Object.entries(dimensions).map(([k,v])=>[k,String(v)])),doorHinge,sheetStock,parts,hingeSettings,lockRules,fixingSettings,holes,reason:"",holeReview:{mode,disabled,accepted:[]}};
 const checkSheet=await post("/assembly",draft);
 const result=await post("/draft",{base:data.workingDraft.base,version:data.workingDraft.version,value:draft});
 await page.reload({waitUntil:'commit'});await view("板面开孔").waitFor({timeout:12000});
 return checkSheet;
 };
 const sample=(data)=>{const rev=data.previews[0],[[u,v],,[x,y]]=rev.structurePlan.studs;
 return [hole("H71","back",u+9,v),hole("H72","door",180,170),hole("H73","door",189,170),hole("H74","back",x-9,y),hole("H75","top",88,72)]};
 const selected=async id=>{await page.locator('.hr-marks [data-mark=selected][data-point="'+id+'"]').waitFor({timeout:8500});check((await inspect.textContent()).includes(id),"属性未跟随 "+id)};
 const find=async id=>{await search.fill(id);await search.press("Enter");await selected(/^\d+$/.test(id)?"H"+id:id.toUpperCase())};
const results=async(c,key)=>{
 const r=c.previews[0];check(r?.revision===2&&r.state==='ready',"未归档 "+r?.message);
 const mesh=await (await page.request.get(new URL(r.meshUrl,origin).href)).json();
 const cuts=mesh.parts.flatMap(p=>(p.holes??[]).map(h=>[p.id,h.id,h.cutStatus,h.cutArea]));
 check(cuts.length===4&&["H71","H72","H73","H74"].every(id=>cuts.some(q=>q[1]===id&&q[2]==="through"&&Math.abs(q[3]-Math.PI*16)<.01)),"实际孔未贯穿 "+JSON.stringify(cuts));
 check(r.holeReview?.disabled.join()==="H75"&&r.suspendedHoles[0]?.id==="H75"&&r.holeReview?.accepted.length===2&&r.holeFindings?.every(h=>h.ignored),"忽略和停用记录不匹配");
 const u=r.holes.find(h=>h.id==="H74").u;
 check(Math.abs(u-(+r.dimensions.width-60.1))<.01,"H74 避让错误 "+u);
 return {key,id:c.project.id,model:r.model,side:r.doorHinge,dim:r.dimensions,mode:r.holeReview.mode,version:r.revision,cuts,offset:u,paused:r.holeReview.disabled,accepted:r.holeFindings.map(f=>f.point),ok:true};
};
page.setDefaultTimeout(11500);
const errors=[];const onerror=e=>errors.push(e.message);page.on("pageerror",onerror);
try{
 const data=await saved();
 check(data.project.name.startsWith("孔位复核-"+key+"-"),"柜体序号不符");
 const mode=key[0]==="L"?"smart":key[0]==="R"?"free":"release";
 const list=sample(data);
 let sheet=await seed(data,list,mode,["H75"]);
 check(sheet.holeFindings?.length===3,"应有 3 个问题");
 if(mode==="free"){
   await page.locator(".ae-issue-button").waitFor();
   await page.waitForTimeout(900);
   check(!await dlg.isVisible(),"自由设计弹窗");
   await view("板面开孔").click();await canvas.waitFor();
   await page.keyboard.press("Control+f");await until(()=>search.evaluate(e=>e===document.activeElement),"Ctrl+F 未生效");
   await find("71");
 }else{
   await dlg.waitFor();
   check((await dlg.innerText()).includes((mode==="release"?3:2)+" 项需处理"),"检查级别错误");
   await b("定位 H71").click();await selected("H71");
 }
 const sel=page.locator('[data-mark=selected][data-point=H71]');
 await until(async()=>{const r=await sel.boundingBox(),p=await canvas.boundingBox();return !!p&&!!r&&Math.abs(r.x+r.width/2-p.x-p.width/2)<p.width*.08&&Math.abs(r.y+r.height/2-p.y-p.height/2)<p.height*.08},"H71 没有居中");
 check(await page.locator('[data-mark=related]').count()===1&& (await inspect.innerText()).includes("5 mm"),"定位关系错误");
 await b("忽略此问题").click();await selected("H74");
 await b("智能避让").click();await until(()=>b("应用位置").isEnabled(),"智能避让失败");
 await b("应用位置").click();await selected("H73");
 await b("查看 H72").click();await selected("H72");
 await find("h73");await b("忽略此问题").click();await until(async()=>!await b("忽略此问题").isVisible());await idle();
 await until(async()=>{const v=(await saved()).workingDraft.value;return v?.holeReview.accepted.length===2},"忽略结果未暂存");
 await b("保存修订").click();await b("确认变更并生成").waitFor();check((await dlg.innerText()).includes("停用 H75"),"变更预览缺停用孔");
 const gen=page.waitForResponse(r=>r.url()===base()+"/generate");
 await b("确认变更并生成").click();const queued=await gen;
 check(queued.ok(),"生成失败 "+queued.status());
 let c;
 await until(async()=>{c=await saved();const current=c.previews.find(r=>r.revision===2);if(current?.state==="failed")throw Error(current.message);if(current?.state==="ready")return true;await page.waitForTimeout(1350);return false},"CAD 排队超时",215000);
 check(!errors.length,errors.join(";"));return await results(c,key);
}finally{page.off('pageerror',onerror)}

}

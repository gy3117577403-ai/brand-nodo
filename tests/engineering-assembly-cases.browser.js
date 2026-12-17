// Playwright CLI. Use an isolated loopback CAD clone with ?assemblyCase=L1 (or R1…D5).
// Never change an existing project. Each run saves a new sample and checks its revision.
async page=>{
  const launch=new URL(page.url()), key=launch.searchParams.get("assemblyCase");
  const check=(ok,msg)=>{if(!ok)throw Error(key+" "+msg)};
  check(launch.hostname==="127.0.0.1"&&launch.port==="61243"&&/^[LRD][1-5]$/.test(key),"仅在独立 CAD 验收库运行");
  const [side,index]=key,dual=side==="D", n=+index-1;
  const [w,h,d]=[[500,550,200],[600,600,250],[600,800,300],[800,1000,350],[800,1200,400]][n];
  const width=dual?(n>2?1200:1000):w;
  const name="装配联动-"+key+"-"+Date.now();
  const exact=name=>({name,exact:true});
  const button=(name,where=page)=>where.getByRole("button",exact(name));
  const dialog=page.getByRole("dialog"),board=page.locator(".asm-list");
  const catalog=board.getByRole("region",exact("装配清单")),properties=board.getByRole("region",exact("装配属性"));
  const row=name=>board.locator(".asm-row").filter({hasText:name}).locator(".asm-pick");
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
    let hinges=(h<600?2:h>1000?4:3)*(dual?2:1),expected=standard,locks=1,foam=true;
    check(sheet.hingePlan.count===hinges&&sheet.lockPlan[0].kind===standard&&sheet.spec.height===h&&
      sheet.spec.width===width&&sheet.spec.depth===d&&(dual?sheet.spec.model==="AE-202":sheet.spec.hinge===(side==="L"?"left":"right")),"规格与标配不符");
    await row(standard).click();
    const before=await row(standard).boundingBox();
    check(await catalog.locator("img,canvas,svg").count()===0&&await properties.getByRole("combobox",exact("更换锁型")).isVisible(),"清单和属性未分离");
    await row("铰链").click({button:"right"});
    await page.getByRole("menuitem",exact("定位")).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({state:"hidden"});
    check(await row("铰链").getAttribute("aria-pressed")==="true"&&Math.abs((await row(standard).boundingBox()).y-before.y)<1,"菜单关闭后选中丢失或清单跳动");
    const split=board.getByRole("separator",exact("调整清单和属性高度"));
    await split.press("ArrowUp");
    check(await split.getAttribute("aria-valuenow")==="53","调整属性栏高度失败");
    await split.press("Enter");
    check(await split.getAttribute("aria-valuenow")==="55","还原属性栏高度失败");
    await row(standard).click();
    async function apply(label="应用到本柜"){
      const ok=button(label,dialog);
      await dialog.locator(".asm-impact").getByText("正在核对装配与开孔…").waitFor({state:"hidden"});
      check(await ok.isEnabled(),await dialog.innerText());
      const saved=page.waitForResponse(r=>r.url()===base+"/assembly");
      await ok.click();
      const result=await saved;
      check(result.ok(),"装配更新失败");sheet=await result.json();
      await dialog.waitFor({state:"hidden"});
    }
    if(["D2","D3","L2","L3","R4"].includes(key)){
      const label=key==="L2"?/MS813 双锁/:key==="R4"?/小方锁/:/MS821/;
      expected=["L2","R4"].includes(key)?"MS813":"MS821";
      locks=key==="L2"?2:1;
      await board.getByRole("combobox",exact("更换锁型")).click();
      await page.getByRole("option",{name:label}).click();
      await apply();
    }else if(["L4","D1"].includes(key)){
      await button("移除",board).click();
      if(dual)await dialog.getByRole("button",{name:/本柜不装锁/}).click();
      await apply("确认移除");locks=0;expected="";
    }else if(["L5","R1","D5"].includes(key)){
      await row("铰链").click();await button("修改数量",board).click();
      hinges=3*(dual?2:1);
      await dialog.getByRole("spinbutton").fill("3");
      await apply();
    }else if(key==="R2"){
      await row("发泡条").click();await button("移除发泡条",board).click();
      await apply("确认移除");foam=false;
    }
    const holes=locks*(expected==="MS821"?3:1);
    const verify=(s,stage)=>{
      check(s.hingePlan.count===hinges,stage+" 铰链数量错");
      check(s.lockPlan.length===locks&&s.lockPlan.every(p=>p.kind===expected)&&
        s.lockPlan.flatMap(p=>p.holes).length===holes,stage+" 门锁或孔组错误");
      check(s.rows.filter(r=>["30199000155","30199000156"].includes(r.code)).length===(expected==="MS821"?2:0),stage+" 锁杆不匹配");
      check(s.linkage.settings.foam===foam,stage+" 发泡条不匹配");
      check(!s.warnings.length,stage+" "+s.warnings.join(" "));
    };
    verify(sheet,"试装");
    const generated=page.waitForResponse(r=>r.url()===base+"/generate",{timeout:20000});
    await view("板面开孔").click();await button("一键生成三维",dialog).click();
    const job=await generated;
    check(job.ok(),(await job.text()).slice(0,160));
    await page.getByRole("region",exact("二维板面画布")).waitFor({timeout:100000});
    await view("工程出图").click();await button("图纸与版本").waitFor();
    await view("三维装配").click();
    await button("编辑本柜装配",board).waitFor();
    const saved=await (await page.request.get(base)).json();
    const rev=saved.previews[0];
    check(saved.activeRevision===1&&saved.previews.length===1&&rev.state==="ready"&&rev.meshUrl,"未生成三维归档");
    check(rev.lockPlan.length===locks&&rev.hingePlan.count===hinges,"修订与试装不一致");
    const loaded=page.waitForResponse(r=>r.url()===base+"/bom");
    await page.reload();
    const archived=await loaded;
    check(archived.ok(),"读取修订 BOM 失败");
    const bom=await archived.json();
    verify(bom,"保存后");
    const rows=s=>s.rows.map(r=>[r.id,r.perUnit]).sort();
    check(JSON.stringify(rows(sheet))===JSON.stringify(rows(bom)),"归档 BOM 与试装不一致");
    await row("铰链").click();
    await board.getByRole("group",exact("选择装配位置")).waitFor();
    check(await properties.getByRole("spinbutton").count()===0&&await button("移除",properties).count()===0,"归档应只读");
    check(await board.locator(".asm-members button").count()===hinges+1,"分组错误");
    await button(dual?"左上":"上",board).click();
    await button("隔离",board).click();await button("还原",board).click();
    if(locks===2){
      await row("MS813").click();
      for(const side of ["上","下"]){
        await button(side,properties).click();
        check(await button(side,properties).getAttribute("aria-pressed")==="true","双锁位置切换失败");
      }
    }
    if(foam){await row("发泡条").click();await button("透视",board).click();await button("还原",board).click();}
    await page.keyboard.press("Escape");
    check(await board.locator(".asm-row[data-selected]").count()===0,"Esc 取消失败");
    check(!errors.length,errors.join("\n"));
    return {key,width,h,d,standard,expected,locks,holes,hinges,foam,rows:bom.rows.length,revision:rev.revision,ok:true};
  }finally{page.off("pageerror",onerror);}
}

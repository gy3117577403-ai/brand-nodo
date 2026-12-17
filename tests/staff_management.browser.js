// Run only on the temporary personnel fixture. No live workspace or real screenshots.
async page=>{
  const url=new URL(page.url()),o=url.origin;
  if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(o)||o.endsWith(":61101"))throw Error("只接受隔离预览");
  if((await (await page.request.get(o+"/staff-fixture")).json()).fixture!=="staff-directory")throw Error("未启动虚构人员库");
  const checks=[],errors=[];
  page.setDefaultTimeout(4000);
  page.on("pageerror",err=>errors.push(err.message));
  const step=url.hash.slice(1);
  const run=key=>!step||key===step;
  const root=page.locator("#staff-directory");
  const role=(type,name,scope=root)=>scope.getByRole(type,{name,exact:true});
  const btn=(label,scope)=>role("button",label,scope);
  const check=(ok,s)=>{if(!ok)throw Error(s);checks.push(s);};
  const has=async (s,scope=root)=>{await scope.getByText(s,{exact:false}).first().waitFor();checks.push(s);};
  const dialog=root.locator(".mg-dialog:not(.mg-person-picker)");
  const choose=(name,value,scope=dialog)=>scope.locator(`select[name=${name}]`).selectOption({label:value});
  const fill=(name,text,scope=dialog)=>scope.locator(`input[name=${name}]`).fill(text);
  const path=tab=>o+"/project-workbench.html?view=staff"+(tab?"&tab="+tab:"");
  const go=async(tab="")=>{await page.goto(path(tab));await root.locator(".sd-wrap").waitFor();};
  const shot=async name=>{
    await page.mouse.move(3,3);await page.addStyleTag({content:".mg-toast{display:none!important}"});
    await page.screenshot({path:"staff-"+name+".jpg",quality:91,animations:"disabled"});
  };
  async function save(label){
    const reply=page.waitForResponse(r=>r.url().endsWith("/staff-directory/manage")&&r.request().method()==="POST");
    await btn(label,dialog).click();
    const response=await reply;
    if(response.status()!==200)throw Error((await response.json()).error);
    await dialog.waitFor({state:"hidden"}); checks.push(label);
  }
  const tab=async name=>{
    if(["员工账号","权限管理"].includes(name))await role("link",name,page).click();
    else {
      if(!await btn(name).count())await btn("更多").click();
      await btn(name).click();
    }
    await root.getByRole("heading",{name,exact:true}).first().waitFor();
  };
  const ed=page.locator(".staff-editor");
  await page.setViewportSize({width:1440,height:910});
  await page.goto(o+"/start");
  if(run("people")){
    await go("plans");
    await btn("前往员工账号").click();
    await has("共 48 人");
    checks.push("无可选人员时可返回目录");
    const line=root.locator("tbody tr");
    await line.nth(0).getByRole("checkbox").check();
    await line.nth(1).getByRole("checkbox").check();
    await has("已选 2 人");
    await btn("批量复核").click();
    await save("确认复核");
    await has("批量复核已保存");
    await btn("更多").click();await btn("撤销上次修改").click();await save("确认撤销");
    await has("共 48 人");
    await line.nth(0).getByRole("checkbox").check();
    await line.nth(1).getByRole("checkbox").check();
    await btn("批量修改").click();
    for(const key of ["team","review"]){
      await dialog.locator(`input[name=change][value=${key}]`).check();
    }
    await choose("team","office");
    await choose("review","已复核");
    check(!await dialog.locator("[name=roles]").count(),"批量改资料无角色项");
    await save("保存 2 人");
    await tab("权限管理");
    await line.nth(0).getByRole("checkbox").check();
    await line.nth(1).getByRole("checkbox").check();
    await btn("分配角色",root.locator(".ac-foot")).click();
    for(const role of ["sales","supervisor","design","techLead","ship","factoryLead","factory","inspect"])
      await dialog.locator(`[name=roles][value=${role}]`).check();
    await save("替换 2 人的角色");
    await has("销售人员",line.first());
    await tab("员工账号");
    await line.first().locator("button[popovertarget]").click();await btn("变更记录",line.first()).click();
    await has("批量修改",dialog);await has("分配业务角色",dialog);await btn("关闭",dialog).click();
    await line.first().locator(".aa-id").click();
    await fill("number","EMP-01",ed);await shot("edit");
    // Chromium headless keeps background pages visible. Exercise the browser event explicitly.
    const visible=show=>page.evaluate(show=>{
      if(!show)Object.defineProperty(document,"hidden",{configurable:true,value:true});
      else delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    },show);
    await visible(false);
    check(await root.locator("tbody tr").count()===0&&await ed.count()===0,"切到后台清空显示");
    await visible(true);
    await ed.waitFor();
    check(await ed.locator("[name=number]").inputValue()==="EMP-01","同会话保留未保存工号");
    await btn("取消",ed).click();await has("未保存",ed);await btn("继续编辑",ed).click();
    await btn("保存",ed).click();await ed.waitFor({state:"hidden"});
    await page.reload();await root.locator(".sd-wrap").waitFor();
    await fillSearch("EMP-01");
    await has("共 1 人");
    await btn("重置").click();
    await tab("组织架构");await shot("tree");
    await tab("部门管理");await btn("新增部门").click();
    await fill("name","新项目组");await choose("kind","项目组");await choose("team","office");
    await save("保存");await has("新项目组");
    await tab("岗位管理");await btn("新增岗位").click();
    await fill("name","项目协调员");await save("保存");await has("项目协调员");
    await tab("权限管理");await tab("角色模板");await btn("复制角色").click();
    await fill("name","部门协作");await choose("scope","本部门");
    await save("保存角色");await has("部门协作");
    await root.locator(".mg-picker-list button").filter({hasText:"销售主管"}).click();await shot("roles");
    await tab("员工账号");await has("共 48 人");
    await tab("变更记录");await has("新增角色");
  }
  async function fillSearch(text){await role("searchbox","搜索员工").fill(text);}
  async function pick(name,who,countOne=false,photo=false){
    const modal=root.locator(".mg-person-picker");
    await btn("选择"+name,dialog).click();await modal.waitFor();
    if(photo){
      await choose("eligible","全部人员",modal);await shot("picker");
      await choose("eligible","可选人员",modal);
      await fill("lookup","EMP-01",modal);
      check((await modal.locator("input[name=candidate]").count())===1,"按工号定位员工");
      await fill("lookup","",modal);
    }
    if(countOne)check((await modal.locator("input[name=candidate]").count())===1,"排除本人审核");
    for(const item of who)await modal.locator("label.mg-candidate").filter({hasText:item}).locator("input").check();
    await btn("确认选择",modal).click();
    await modal.waitFor({state:"hidden"});
  }
  if(run("plans")){
    await go("plans");await btn("新建预排").click();
    await choose("flow","技术交接");await dialog.locator("select[name=ref]").selectOption({index:1});
    await pick("技术分配",["沈砚秋"],false,true);
    await pick("图纸设计",["沈砚秋"]);
    await pick("技术审核",["林栖远"],true);
    await save("保存预排");
    await btn("开始模拟").click();await has("模拟通过");
    await btn("模拟通过").click();await has("退回上一步");
    await shot("simulation");
    await btn("退回上一步").click();await fill("reason","请补充图版");await save("退回上一步");
    await has("请补充图版");await btn("调整分工").click();
    await pick("技术分配",["林栖远"]);await fill("reason","调整排班");await save("保存调整");
    await btn("模拟待办").click();await has("技术分配");await has("林栖远");
    await btn("人员负荷").click();await has("未结束预排");
    await btn("预排列表").click();await btn("撤销预排").click();await fill("reason","本轮已核对");await save("撤销预排");
    await has("已撤销",root.locator(".mg-info"));
  }
  if(run("links")){
    await page.goto(o+"/project-workbench.html?scope=all&project=PO-2612-048");
    await page.locator("#order-record [data-plan-flow]").click();
    await dialog.waitFor();
    check(await dialog.locator("select[name=ref]").inputValue()==="PO-2612-048","从订单带入来源");
    await btn("取消",dialog).click();
    await page.goto(o+"/project-workbench.html?role=sales&view=customers");
    await page.locator("#customer-directory [data-plan-flow]").click();await dialog.waitFor();
    check(await dialog.locator("select[name=flow]").inputValue()==="客户管理","客户预排");
    await btn("取消",dialog).click();
    await page.goto(o+"/project-workbench.html?role=sales&scope=all&queue=all");
    await page.locator("#sales-workbench [data-plan-flow]").click();await dialog.waitFor();
    check(await dialog.locator("select[name=flow]").inputValue()==="销售报价","报价预排");
    await btn("取消",dialog).click();
    await page.goto(o+"/project-workbench.html?view=order-sales&analysis=fulfillment");
    await page.locator(".quote-report-header .fo-toolbar [data-plan-flow]").click();
    await has("未结束预排");
  }
  if(run("entries")){
    await page.setViewportSize({width:1280,height:800});
    for(const [view,flow] of [["order-contracts","合同管理"],["order-finance","回款与开票"],
                              ["order-complaints","客诉处理"],["order-delivery","生产与交付"]]){
      await page.goto(o+"/project-workbench.html?view="+view);
      const entry=page.locator((view==="order-delivery"?"#order-hub":"#order-business")+" [data-plan-flow]");
      await entry.waitFor();
      check(await entry.evaluate(b=>b.getBoundingClientRect().right<=window.innerWidth),flow+"入口可见");
      await entry.click();await dialog.waitFor();
      check(await dialog.locator("[name=flow]").inputValue()===flow,"带入"+flow);
      await btn("取消",dialog).click();
    }
    await go("roles");await btn("编辑角色").click();
    await shot("matrix");await btn("取消",dialog).click();
    await go("plans");await btn("新建预排").click();
    await choose("flow","客户管理");
    await choose("team","office");await fill("label","外出走访");
    await pick("客户负责人",["沈砚秋"]);
    await save("保存预排");
    await has("补齐人员后再模拟");check(!await btn("开始模拟").count(),"空节点不能启动");
    await btn("调整分工").click();await pick("协作跟进",["沈砚秋","林栖远"]);await fill("reason","人员已确认");
    await save("保存调整");await btn("开始模拟").click();await btn("模拟通过").click();
    await btn("完成模拟").click();await has("已完成",root.locator(".mg-info"));
  }
  if(run("layout")){
    await go("plans");await page.evaluate(()=>workbenchAppearance.select("dark"));
    await page.setViewportSize({width:820,height:780});await btn("新建预排").click();
    await choose("flow","订单全流程");await choose("team","office");
    await pick("生产执行",["沈砚秋","林栖远"]);
    check((await dialog.locator(".mg-person-token").count())===2,"生产多人");
    await btn("取消",dialog).click();await btn("放弃修改",dialog).click();
    await page.setViewportSize({width:540,height:760});
    await go("roles");await shot("role-narrow");
    check(await root.evaluate(el=>el.clientWidth+1>=el.scrollWidth),"角色窄窗口");
    check(await root.locator(".mg-info").evaluate(el=>el.clientWidth+1>=el.scrollWidth),"权限表无横向截断");
    await page.evaluate(()=>workbenchAppearance.select("light"));
  }
  if(run("edges")){
    await go();
    await root.locator("tbody tr").first().getByRole("checkbox").check();
    await fillSearch("结构组");
    check(!await root.locator("[data-aa-id]:checked").count(),"筛选自动清除勾选");
    await btn("重置").click();
    await root.locator("[popovertarget=aa-panel]").first().click();
    await root.locator("[data-aa-filter=flag]").selectOption("approved");await btn("完成").click();
    check(await root.locator("[data-aa-filter=flag]").inputValue()==="approved","复核筛选");
    await page.goto(o+"/project-workbench.html?view=order-contracts&contract=HT-2612-048");
    await page.locator("#business-record [data-plan-flow]").click();await dialog.waitFor();
    check(await dialog.locator("[name=ref]").inputValue()==="PO-2612-048","合同唯一订单自动关联");
    await btn("取消",dialog).click();
  }
  if(run("stale")){
    await go("jobs");await btn("新增岗位").click();await fill("name","等候确认");
    const another=await page.context().newPage();
    try{
      await another.goto(path("jobs"));
      const action=await another.getByRole("button",{name:"新增岗位",exact:true});
      await action.click();
      await another.locator(".mg-dialog [name=name]").fill("并发修改岗位");
      await another.locator(".mg-dialog [type=submit]").click();
      await another.locator(".mg-dialog").waitFor({state:"hidden"});
    }finally{await another.close();}
    await btn("保存",dialog).click();
    await has("其他页面已保存新版本",dialog);
    check(await dialog.locator("[name=name]").inputValue()==="等候确认","冲突保留编辑");
    await btn("放弃当前修改并刷新").click();await has("并发修改岗位");
  }
  if(errors.length)throw Error(errors.join(" / "));
  return checks;
}

// playwright-cli run-code --filename=../../tests/fulfillment.browser.js
// Use only tests/order_work_fixture.py --fulfillment. Optional #part selects a single group.
async page => {
  const origin=page.url().split("/").slice(0,3).join("/");
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)||origin.endsWith(":61101")) throw Error("仅限隔离库");
  if ((await (await page.request.get(origin+"/order-fixture")).json()).fixture!=="order-work") throw Error("缺少标识");
  const part=page.url().split("#")[1]||"all";
  const errors=[],checks=[];
  page.on("pageerror",err=>errors.push(err.message));
  page.setDefaultTimeout(3700);
  await page.setViewportSize({width:1480,height:940});
  const home="/project-workbench.html", rec=home+"?project=PO-2612-048&orderTask=";
  const go=async v=>page.goto(origin+v);
  const fo=(k,area="#order-record .detail-content")=>page.locator(area+" [data-fo="+k+"]:visible");
  const form=page.locator(".ow-form:visible"), input=k=>form.locator('[name="'+k+'"]');
  const button=name=>page.getByRole("button",{name,exact:true});
  const shot=async name=>{
    await page.mouse.move(2,2);
    await page.screenshot({path:"fulfillment-"+name+".jpg",quality:92,animations:"disabled"});
  };
  const save=async fields=>{
    for(const [k,v] of Object.entries(fields||{})) {
      if(typeof v==="object")await input(k).selectOption(v);
      else await input(k).fill(v);
    }
    await form.locator("[type=submit]").click();
    await form.waitFor({state:"hidden"}).catch(async()=>{throw Error(await form.locator(".ow-error").innerText()||"未保存");});
  };
  const change=async (from,to)=>{
    await button("账号菜单，"+from).click();
    await page.getByRole("menuitem",{name:"切换账号",exact:true}).click();
    await page.locator(".preview-account-option").filter({hasText:to}).click();
    await button("账号菜单，"+to).waitFor();
  };
  const label=s=>({label:s});
  const has=async (locator,s)=>{
    if(!(await locator.innerText()).includes(s))throw Error("缺少 "+s);
    checks.push(s);
  };
  const body=page.locator("body");
  if (["all","assign"].includes(part)){
    await go(rec+"execution.production");
    await fo("delegate").click();
    await input("factory").selectOption(label("工程一"));
    await input("inspector").selectOption(label("销售主管"));
    await input("dispatcher").selectOption(label("销售二"));
    await shot("assign");
    await save();
    await fo("plan").click();
    await save({qty1:"2"});
    await fo("plan").filter({hasText:"安排发货"}).click();
    await save({address:"东区二号库"});
    await has(body,"PC-02");
    await change("销售主管","工程一");
  }
  if (["all","factory"].includes(part)){
    await page.locator(".ow-engineering [data-queue] summary").click();
    const tasks=".ow-engineering";
    await fo("receiveProduction",tasks).click();
    await save({note:"确认排产"});
    for (const name of ["下料","折弯","焊接","装配"]) {
      const summary=page.locator(tasks+" details:not([open]) summary");
      if(await summary.count())await summary.click();
      await has(fo("step",tasks),"完成"+name);
      if(name==="折弯") await shot("production");
      await fo("step",tasks).click();
      await save();
    }
    await change("工程一","销售主管");
  }
  if (["all","inspect"].includes(part)){
    await go(rec+"execution.production");
    await fo("inspect").click();
    await save({result:label("退回返工"),step:label("焊接"),note:"加固柜门铰链"});
    await change("销售主管","工程一");
    await page.locator(".ow-engineering [data-queue] summary").click();
    await has(page.locator(".ow-engineering [data-queue]"),"从焊接返工 · 加固柜门铰链");
    await shot("rework");
    for (const step of ["焊接","装配"]) {
      await has(fo("step",".ow-engineering"),"完成"+step);
      await fo("step",".ow-engineering").click();
      await save();
    }
    await change("工程一","销售主管");
    await go(rec+"execution.production");
    await fo("inspect").click();
    await save({result:label("通过"),note:"尺寸及外观合格"});
    await change("销售主管","销售二");
  }
  if (["all","ship"].includes(part)){
    await go(rec+"execution.PC-01");
    await fo("ship").first().click();
    await input("carrier").fill("厂内专车");
    await input("boxes").fill("2");
    await shot("dispatch");
    await save();
    await fo("print").click();
    await has(form,"西区一号库");
    await shot("print");
    await page.keyboard.press("Escape");
    if(await fo("receipt").count())throw Error("发货记录仍有签收操作");
  }
  if (["all","business"].includes(part)){
    await go(rec+"agreement.contract");
    await fo("signContract").click();
    await save({note:"已收盖章件"});
    await page.locator("#tab-finance").click();
    await fo("invoice").click();
    await save({number:"KP-012",money:"5160"});
    await has(body,"5,160.00");
    await shot("finance");
    await page.locator("#tab-updates").click();
    await fo("complaint").click();
    await save({title:"包装破损",severity:label("高"),note:"收货现场反馈柜体外包装破损"});
    await fo("caseStep").click();
    if(await input("move").inputValue()!=="受理")throw Error("待受理客诉操作不匹配");
    await save({note:"已核实，联系配送经办人"});
  }
  if (["all","ledgers"].includes(part)){
    for(const [name,view,expected] of [["合同管理","contracts","已收盖章件"],["开票管理","finance","5,160.00"],["客诉处理","complaints","已核实"]]){
      await go(home+"?view=order-"+view+(view==="finance"?"&order=PO-2612-048":""));
      if(view==="contracts"){
        await button("新建合同").click();
        await button("选择已有订单生成合同").waitFor();
        await button("直签并生成销售订单").click();
        const form=page.getByRole("dialog",{name:"直签并生成销售订单"});
        await form.getByLabel("合同项目").waitFor();
        await form.getByRole("button",{name:"添加产品"}).click();
        await form.getByLabel("产品名称").last().waitFor();
        await form.getByRole("button",{name:"取消"}).click();
      }
      if(view==="finance"){
        await page.locator("#finance-record-bar:visible").waitFor();
        if (await button("开票申请").isVisible()) throw Error("开票详情顶部仍显示开票申请");
      }else if(view==="complaints" && !await page.locator("#business-record").isVisible()){
        await page.locator("#order-business-table tbody tr[data-business-id]").first().click();
      }
      await page.locator("#business-record:visible").waitFor();
      await has(body,expected);
      await shot(view);
    }
  }
  if (["all","hub"].includes(part)){
    await go(home+"?view=order-delivery");
    await page.locator("#order-hub .fo-table a").first().waitFor();
    await button("看板").click();
    await has(body,"部分发货");
    await shot("board");
    await button("日历").click();
    await page.locator(".fo-day").first().waitFor();
    await shot("calendar");
    await page.locator(".fo-day").first().click();
    await page.locator("#order-record:visible").waitFor();
    await page.locator("#order-record-back").click();
    await page.locator(".fo-day").first().waitFor();
    await go(home+"?view=dashboard#home-quote-tools");
    const shortcuts=page.locator("#home-quote-tools");
    if (/经营分析|开票申请/.test(await shortcuts.innerText())) throw Error("工作台快捷入口重复");
    await shortcuts.getByRole("link",{name:"数据报表",exact:true}).click();
    await page.getByRole("tab",{name:"履约分析",exact:true}).click();
    await page.locator(".fo-report .fo-ranks button").first().click();
    await has(page.locator(".fo-report"),"5,160.00");
    await has(body,"高优先客诉");
    await has(body,"交付临期");
    await shot("insights");
    await page.locator(".fo-alert:visible").filter({hasText:"交付临期"}).first().click();
    await page.locator("#order-record .fo-slip").first().waitFor();
    await page.setViewportSize({width:910,height:750});
    await page.evaluate(()=>workbenchAppearance.select("dark"));
    await shot("narrow");
    await page.evaluate(()=>workbenchAppearance.select("light"));
    await page.setViewportSize({width:1480,height:940});
  }
  if (["all","paper"].includes(part)){
    await go(rec+"execution");
    await fo("print").first().click();
    // Capture the real print stylesheet with the browser dialog suppressed only in this disposable fixture.
    await page.evaluate(()=>{window.print=()=>{};});
    await form.locator("[data-print-slip]").click();
    await page.emulateMedia({media:"print"});
    const sheet=page.locator("#fo-print-sheet");
    await sheet.waitFor();
    await has(sheet,"发货单");
    await has(sheet,"西区一号库");
    if((await sheet.innerText()).includes("已回款"))throw Error("打印包含无关数据");
    await shot("paper");
    await page.emulateMedia({media:"screen"});
    await page.evaluate(()=>window.dispatchEvent(new Event("afterprint")));
    await page.keyboard.press("Escape");
  }
  if (["all","entry"].includes(part)){
    await go(home+"?view=order-complaints");
    await page.locator("#business-record #complaint-record-bar").waitFor();
    if (await page.locator("#order-business").isVisible()) throw Error("客诉入口应直接打开详情");
    const picker = page.locator("#complaint-record-picker");
    if (await picker.isEnabled()) {
      await picker.click();
      const entries = page.locator("#document-picker .document-picker-entry");
      const target = entries.last();
      await target.waitFor();
      const href = await target.getAttribute("href");
      await target.click();
      await page.waitForURL(href);
    }
    await page.locator("#fo-new-case").click();
    await input("complaintOrder").selectOption("PO-2612-048");
    await input("title").waitFor();
    await page.keyboard.press("Escape");
    await go(home+"?view=order-sales&analysis=fulfillment");
    await page.locator(".fo-ranks button").first().waitFor();
    await page.locator('[data-filter="from"]').fill("2030-01-01");
    await has(body,"没有匹配的订单");
    await button("重置").click();
    await page.locator('[data-filter="dimension"]').selectOption("订单阶段");
    await has(page.locator(".fo-ranks"),"交付");
  }
  if (["all","filters"].includes(part)){
    await go(home+"?scope=mine");
    await button("筛选").click();
    const filter=page.getByRole("dialog",{name:"筛选"});
    for (const status of ["待发货","分批交付中"]) {
      await filter.getByRole("button",{name:status+" 1",exact:true}).waitFor();
      checks.push(status);
    }
    await shot("filters");
    await filter.getByRole("button",{name:"分批交付中 1",exact:true}).click();
    await button("应用筛选").click();
    await has(page.getByRole("table",{name:"订单台账"}),"PO-2612-048");
  }
  if (["all","reverse"].includes(part)){
    await change("销售二","销售主管");
    await go(rec+"finance.journal");
    await fo("reverse").last().click();
    await save({note:"原开票凭证有误"});
    await has(body,"已冲正");
  }
  if (["all","close"].includes(part)){
    await change("销售主管","销售二");
    await go(rec+"execution.PC-02");
    await fo("ship").first().click();
    if(await input("qty1").inputValue()!=="2")throw Error("分批余量错误");
    await save({carrier:"厂内专车",boxes:"1"});
    if(await fo("ship").count() || await fo("receipt").count())throw Error("已完成仍可发货或签收");
    await page.locator("#tab-overview").click();
    await has(page.locator("#detail-body .order-facts"),"全部发货");
    await page.locator("#tab-updates").click();
    await fo("caseStep").click();
    await save({move:label("提交验证"),rootCause:"包装防护不足",responsibleDepartment:"发货",measures:"增加防护边角并复检",verifyDepartment:label("发货"),verifyPerson:{index:1},note:"补发后现场复核"});
    await page.locator('#order-record [data-complaint-verify]:visible').click();
    await save({result:label("验证通过并完成"),note:"现场包装标签复核通过"});
    await has(body,"已关闭");
    await go(home+"?view=order-delivery");
    await button("看板").click();
    await page.locator(".fo-board section:last-child .fo-tile").waitFor();
    await has(page.locator(".fo-board section:last-child"),"全部发货");
    await shot("complete");
  }
  if(errors.length)throw Error(errors.join(" / "));
  return checks;
}

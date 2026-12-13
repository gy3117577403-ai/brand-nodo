// Run only on the disposable tests/order_work_fixture.py service. Select a stage with ?part=...
async page => {
  const origin = page.url().split("/").slice(0,3).join("/");
  const part = await page.evaluate(() => new URLSearchParams(location.search).get("part"));
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || origin.endsWith(":61101")) throw Error("请使用隔离工作区。");
  const marker = await page.request.get(origin+"/order-fixture");
  if (!marker.ok() || (await marker.json()).fixture !== "order-work") throw Error("未检测到隔离库标识。");
  const checks = [], errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(3500);
  const expect = (ok, what) => { if (!ok) throw Error(what); checks.push(what); };
  const exact = name => ({name,exact:true});
  const button = name => page.getByRole("button",exact(name));
  const action = key => page.locator("#ow-actions [data-ow="+key+"]");
  const form = page.locator(".ow-form:visible");
  const input = key => form.locator("[name="+key+"]");
  const shot = async name => {
    await page.mouse.move(2,2);
    await page.screenshot({path:"order-work-"+name+".jpg", quality:90, animations:"disabled"});
  };
  const menu = async key => {
    await action("more").click();
    await page.locator(".ow-menu [data-ow="+key+"]").click();
  };
  async function switchAccount(from,to) {
    await button("账号菜单，"+from).click();
    await page.getByRole("menuitem",exact("切换账号")).click();
    await page.locator(".preview-account-option").filter({hasText:to}).click();
    await button("账号菜单，"+to).waitFor();
  }
  const save = async alternative => {
    await (alternative ? form.locator("[data-ow="+alternative+"]") : form.locator("[type=submit]")).click();
    await form.waitFor({state:"hidden",timeout:3000}).catch(async () => { throw Error(await form.locator(".ow-error").innerText() || "没有保存"); });
  };
  const details = async () => {
    await page.goto(origin+"/project-workbench.html?project=PO-2612-048");
    await action("more").waitFor();
    expect((await page.locator("#order-record").innerText()).includes("HT-2612-048"),"订单归属核对");
  };
  const field = (key, value) => input(key).fill(value);
  const day = (ahead) => new Date(Date.now()+ahead*86400000).toISOString().slice(0,10);
  const task = title => page.locator(".ow-eng-list .ow-row").filter({hasText:title});
  const handle = title => task(title).locator('[data-ow="engTask"]').click();
  await page.setViewportSize({width:1440,height:900});
  if (part==="change") {
    await details();
    await page.setViewportSize({width:896,height:768});
    await page.evaluate(()=>workbenchAppearance.select("dark"));
    await page.locator("#order-record .detail-header").click();
    await action("due").click();
    await field("due",day(10));
    await shot("narrow");
    await save();
    await page.evaluate(()=>workbenchAppearance.select("light"));
    await page.setViewportSize({width:1440,height:900});
    await menu("change");
    await field("value",day(14));
    await field("note","客户调整接货时间，顺延四天。");
    await save();
    await switchAccount("销售二","销售主管");
    await page.goto(origin+"/?view=dashboard&todo=approval");
    const row = page.locator("#ow-approvals a[href*='orderTask=review']").first();
    await row.waitFor();
    await shot("review-todos");
    await row.click();
    await action("decide").click();
    await shot("change");
    await save();
    await page.locator("#tab-overview").click();
    await page.locator(".order-facts").getByText(day(14)).first().waitFor();
    await page.locator("#order-record-back").click();
    await page.locator("#sales-title").getByText("待我审批").waitFor();
    await page.locator("#ow-approvals").waitFor({state:"hidden"});
    checks.push("改期审批及返回待我审批");
    await switchAccount("销售主管","销售二");
    await details();
    await page.locator("#order-record .detail-header").click();
    await shot("overview");
    await menu("upload");
    await input("file").setInputFiles({name:"底板标注.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=","base64")});
    await save();
    await page.locator("#tab-updates").click();
    const preview = page.locator(".ow-file a[target]").first();
    const [tab] = await Promise.all([page.waitForEvent("popup"),preview.click()]);
    await tab.locator("img").waitFor();
    await tab.close();
    checks.push("图片附件预览");
  }
  if (part==="edit") {
    await details();
    await menu("edit");
    await field("shipping","送货到厂");
    await field("contact","沈宁");
    await field("technicalNotes","核对柜门方向及底板开孔，以 B1 版图纸为准。");
    await field("deadline",day(3));
    const saveButton = await form.locator("[type=submit]").boundingBox();
    expect(saveButton && saveButton.y+saveButton.height<900,"固定保存栏");
    await form.locator(".ow-fields").evaluate(node=>node.scrollTop=0);
    await shot("edit");
    await page.keyboard.press("Control+s");
    await form.waitFor({state:"hidden"});
    await page.goto(origin+"/project-workbench.html?scope=mine");
    await page.locator(".ol-preview").first().click();
    await page.locator(".ow-preview").getByText("确认交期").click();
    await page.locator(".ow-preview [name=value]").fill(day(12));
    await shot("preview");
    await page.locator(".ow-preview [type=submit]").click();
    await page.locator(".ow-preview [role=status]").getByText("已确认交期").waitFor();
    await page.keyboard.press("Escape");
    await details();
    await action("submit").click();
    await field("note","已按客户订货单核对产品明细。");
    await save();
    await switchAccount("销售二","销售主管");
    checks.push("首次交期、编辑保存和提交");
  }
  if (part==="postChange") {
    await details();
    await action("submit").click();
    await field("note","已按新交期核对。");
    await save();
    await switchAccount("销售二","销售主管");
  }
  if (part==="review" || part==="approve") {
    await page.goto(origin+"/?view=dashboard&todo=approval");
    const row = page.locator("#ow-approvals a[href*='orderTask=review']").first();
    await row.waitFor();
    await page.locator("#sales-workbench").evaluate(el=>el.scrollTop=0);
    if (part==="approve") await shot("review-todos");
    await row.click();
    await action("review").click();
    if (part==="review") {
      await form.locator('[data-ow="reject"]').click();
      await form.getByText("请填写退回原因。").waitFor();
      await input("line").selectOption("0");
      await field("note","请补充包装和送货要求。");
      await save("reject");
      await switchAccount("销售主管","销售二");
      await details();
      await menu("edit");
      await field("packaging","防潮包装，送货前一天联系收货人。");
      await save();
      await action("submit").click();
      await field("note","已补充包装要求。");
      await save();
      await switchAccount("销售二","销售主管");
      checks.push("退回必填、关联明细、补充并重提");
    } else {
      await form.locator(".ow-diff").getByText("包装及运输").first().waitFor();
      await shot("review");
      await field("note","已核对合同、图版和交期，同意交接。");
      await save();
      await switchAccount("销售主管","销售二");
      checks.push("复审批注和差异");
    }
  }
  if (part==="handoff") {
    await details();
    await menu("upload");
    await input("file").setInputFiles({name:"底板孔位.txt",mimeType:"text/plain",buffer:Buffer.from("B1")});
    await save();
    await action("handoff").click();
    await field("note","请核对底板孔位及柜门方向。");
    await input("files").first().check();
    await shot("handoff");
    await save();
    await menu("issue");
    await field("issue","柜门标识位置");
    await input("source").selectOption("客户新要求");
    await input("person").selectOption({label:"工程一"});
    await field("note","请复核标识位置，并回复结果。");
    await save();
    await switchAccount("销售二","工程一");
    checks.push("上传、按行交接和指定整改人");
  }
  if (part==="tech") {
    await task("柜门标识位置").waitFor();
    expect(!(await page.locator(".ow-engineering").innerText()).includes("10,900"),"技术任务无金额");
    await shot("engineering");
    await handle("订单技术交接");
    await save();
    await handle("订单技术交接");
    await field("note","请确认下侧开孔。");
    await save("return");
    await handle("柜门标识位置");
    await save();
    await handle("柜门标识位置");
    await field("note","标识已调整至右上角。");
    await shot("rectification");
    await save();
    await switchAccount("工程一","销售二");
    checks.push("共享队列接收、退回补件和整改结果");
  }
  if (part==="finish") {
    await details();
    await action("supplement").click();
    await field("note","下侧开孔按 B1 标注执行。");
    await save();
    await action("verify").click();
    await field("note","已核对标识位置。");
    await save();
    await menu("comment");
    await input("mention").selectOption({label:"销售主管"});
    await field("note","柜门标识已核对，请查收。");
    await save();
    await switchAccount("销售二","工程一");
    await handle("订单技术交接");
    await field("note","已确认底板孔位与 B1 相符。");
    await save();
    await switchAccount("工程一","销售主管");
    checks.push("补件、发起人验收、评论和完成技术处理");
  }
  if (part==="notify") {
    await page.goto(origin+"/?view=dashboard");
    await page.locator("#home-workbench-todos a[href*='orderTask=comments']").first().click();
    await page.locator("[data-unread=true]").first().waitFor();
    await shot("comments");
    await page.locator(".ow-comments [data-ow=comment][data-ref]:not([data-ref=''])").first().click();
    await field("note","收到，感谢核对。");
    await save();
    await page.locator(".ow-comments [data-ow=mark]").click();
    await page.locator(".ow-comments [data-ow=mark]").waitFor({state:"hidden"});
    await page.locator("#order-record .detail-header").click();
    await shot("comments");
    await page.locator("#order-side-tab-log").click();
    await page.locator(".ow-events select[name=kind]").selectOption({label:"更新订单资料"});
    await shot("logs");
    await switchAccount("销售主管","销售协作");
    await page.goto(origin+"/project-workbench.html?scope=mine");
    await page.locator("#order-list-title").waitFor();
    expect(!(await page.locator("body").innerText()).includes("PO-2612-048"),"外组隔离");
    await switchAccount("销售协作","管理员");
    await details();
    expect(await action("review").count()===0 && await action("edit").count()===0,"管理员无默认业务审批");
    checks.push("评论提醒、回复、已读和日志");
  }
  expect(!errors.length,"页面异常 "+errors.join(","));
  return checks;
}

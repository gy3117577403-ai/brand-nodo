// Run from a Playwright CLI workbench tab with an isolated database.
async page => {
  const browser = page.context().browser();
  const contextOptions = { viewport: { width: 1536, height: 960 }, locale: "zh-CN", timezoneId: "Asia/Shanghai", reducedMotion: "reduce" };
  const context = await browser.newContext(contextOptions);
  const emptyContext = await browser.newContext(contextOptions);
  const checks = [];
  const errors = [];
  const dashboard = new URL("?view=dashboard", page.url()).href;
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const pipelineRegion = tab => tab.getByRole("region", { name: "订单流转与商机管线" });
  try {
    await context.addInitScript({ path: "tests/fixtures/workbench-data.js" });
    const tab = await context.newPage();
    tab.setDefaultTimeout(6000);
    tab.on("pageerror", error => errors.push(error.message));
    await tab.goto(dashboard);
    await tab.evaluate(() => {
      const [bending, assembly] = workbenchData.productionOrders;
      workbenchData.productionOrders.push(
        { ...bending, id: "MO-261203-005", customer: "青汀成套", subject: "光伏配电柜底座", due: "2026-12-06", amount: 48200 },
        { ...assembly, id: "MO-261202-006", customer: "雾汀机电", subject: "驱动器固定板", due: "2026-12-07", amount: 8450 }
      );
      refreshHomePipeline();
    });
    const region = pipelineRegion(tab);
    const pipeline = region.getByRole("tab", { name: "商机管线", exact: true });
    const production = region.getByRole("tab", { name: /订单流转/ });
    const table = region.getByRole("table", { name: "在制订单明细" });
    const board = region.getByRole("region", { name: "订单流转看板" });
    const switcher = region.getByRole("group", { name: "在制订单视图" });
    const tableToggle = switcher.getByRole("button", { name: "表格", exact: true });
    const boardToggle = switcher.getByRole("button", { name: "看板", exact: true });
    const scroller = tab.locator("#home-workbench-scroll");
    const readLinks = view => view.getByRole("link").evaluateAll(links => links.map(link => link.getAttribute("href")).sort());
    const readHeight = async () => (await region.boundingBox()).height;
    await production.waitFor();
    await board.waitFor();
    assert(await production.getAttribute("aria-selected") === "true" && await readHeight() === 484, "默认订单流转看板保持 484 px");
    await tableToggle.click();
    await table.waitFor();
    assert(await tableToggle.getAttribute("aria-pressed") === "true" && await readHeight() === 484,
      "在制订单表格保持 484 px");
    const tableLinks = await readLinks(table);
    const id = "MO-261203-001";
    const tableLink = table.getByRole("link", { name: id, exact: true });
    const tableRow = table.getByRole("row").filter({ has: tab.getByRole("link", { name: id, exact: true }) });
    const progress = await tableRow.getByRole("progressbar").getAttribute("aria-valuetext");
    await tableToggle.press("ArrowRight");
    await board.waitFor();
    assert(await boardToggle.getAttribute("aria-pressed") === "true" && !await table.isVisible() && await readHeight() === 484,
      "方向键可切换看板且切换时等高");
    assert(JSON.stringify(await readLinks(board)) === JSON.stringify(tableLinks) && tableLinks.length === 6,
      "表格和看板显示完全相同的在制订单");
    checks.push("默认看板、键盘切换、共用 6 张原单与 484 px 等高");

    const frames = board.locator(".pipeline-board-lane");
    assert((await frames.getByRole("heading").allTextContents()).join(" / ") === "冲孔 / 折弯 / 装配", "生产按当前工序分列");
    assert(await board.locator('[data-department="quality"]').getByRole("link", {name:"打开生产单 MO-261201-004"}).count() === 1,
      "当前工序为终检的订单进入质量栏");
    const bending = frames.filter({ has: tab.getByRole("heading", { name: "折弯", exact: true }) });
    assert((await bending.locator("header").innerText()).includes("2"), "折弯列头显示两张订单");
    const bendingCards = bending.getByRole("link");
    assert(await bendingCards.first().getAttribute("aria-label") === "打开生产单 MO-261203-005",
      "折弯列将交期较早的订单排在上方");
    const boardCard = bending.getByRole("link", { name: "打开生产单 " + id, exact: true });
    assert((await boardCard.innerText()).includes("泊汀成套 · 储能汇流箱体")
      && await boardCard.locator("time").getAttribute("datetime") === "2026-12-08"
      && (await boardCard.innerText()).includes("¥86,400.00")
      && await boardCard.getByRole("progressbar").getAttribute("aria-valuetext") === progress
      && progress === "40%", "客户项目、交期、金额和工序进度与表格一致");
    const dueFilter = region.getByRole("combobox", { name: "计划交期" });
    await dueFilter.selectOption("2026-12-08");
    assert(await readLinks(board).then(links => links.length) === 1, "按计划交期筛选看板");
    await tableToggle.click();
    assert(await readLinks(table).then(links => links.length) === 1, "表格沿用计划交期筛选");
    await dueFilter.selectOption("");
    await boardToggle.click();
    checks.push("部门、工序、交期筛选、金额和同一完成进度");

    const detail = tab.getByRole("dialog", { name: "生产单 " + id, exact: true });
    await boardCard.press("Enter");
    await detail.waitFor();
    const boardFacts = await detail.locator(".pipeline-order-facts").innerText();
    assert(boardFacts.includes("折弯") && new URL(tab.url()).searchParams.get("productionOrder") === id, "看板打开原单");
    await detail.getByRole("button", { name: "返回列表" }).click();
    await detail.waitFor({ state: "hidden" });
    await boardCard.and(tab.locator(":focus")).waitFor();
    assert(await board.isVisible() && new URL(tab.url()).searchParams.get("productionOrder") === null, "关闭回到看板原卡片");
    await tableToggle.click();
    await tableLink.click();
    await detail.waitFor();
    assert(await detail.locator(".pipeline-order-facts").innerText() === boardFacts, "表格进入同一原单");
    await tab.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });
    await tableLink.and(tab.locator(":focus")).waitFor();
    checks.push("键盘和鼠标打开同一原单，关闭时恢复所在视图与入口");

    await boardToggle.click();
    await pipeline.click();
    assert(!await boardToggle.isVisible() && await readHeight() === 484, "切回商机管线时保持高度");
    await production.click();
    await board.waitFor();
    await boardToggle.click();
    await region.screenshot({ path: "output/playwright/workbench-home-orders.png", animations: "disabled" });
    await tab.evaluate(() => {
      const original = workbenchData.productionOrders[0];
      for (let index = 1; index <= 6; index++) {
        workbenchData.productionOrders.push({ ...original, id: "MO-验收-" + index, due: "2026-12-20" });
      }
      refreshHomePipeline();
    });
    const last = bending.getByRole("link", { name: "打开生产单 MO-验收-6", exact: true });
    await last.waitFor();
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await tab.waitForFunction(() => !document.querySelector(".home-pipeline").hasAttribute("data-table-scroll-deferred"));
    assert(await bending.evaluate(lane => {
      const view = lane.closest(".pipeline-board");
      view.scrollTop = view.scrollHeight;
      const viewport = view.getBoundingClientRect();
      return view.scrollTop > 0
        && lane.querySelector("li:last-child").getBoundingClientRect().bottom <= viewport.bottom + 1
        && Math.abs(lane.querySelector("header").getBoundingClientRect().top - viewport.top - 36) < 1;
    }), "长列在卡内滚到最后一张且列头固定");
    checks.push("保留看板选择、长列内部滚动和固定列头");

    await tab.setViewportSize({ width: 320, height: 844 });
    await tab.evaluate(() => workbenchAppearance.select("dark"));
    assert(await board.evaluate(element => {
      element.scrollLeft = element.scrollWidth;
      const frame = element.getBoundingClientRect();
      return document.documentElement.dataset.theme === "dark" && frame.right <= innerWidth
        && element.scrollLeft > 0
        && element.querySelector('[data-department="quality"]').getBoundingClientRect().right <= frame.right + 1;
    }), "320 px 下深色看板可以在卡内横向滚动到最后一列");
    const narrowHeight = await readHeight();
    await tableToggle.click();
    await table.waitFor();
    assert(await readHeight() === narrowHeight, "窄屏切回表格仍等高");
    checks.push("窄屏内部横向滚动、等高与深色主题");

    const empty = await emptyContext.newPage();
    empty.setDefaultTimeout(6000);
    empty.on("pageerror", error => errors.push(error.message));
    await empty.goto(dashboard);
    const emptyRegion = pipelineRegion(empty);
    await emptyRegion.getByText("生产记录待接入", { exact: true }).waitFor();
    await emptyRegion.getByRole("button", { name: "表格", exact: true }).click();
    await emptyRegion.getByText("生产记录待接入", { exact: true }).waitFor();
    assert(await emptyRegion.getByRole("link").count() === 0 && (await emptyRegion.boundingBox()).height === 484,
      "没有生产单时，看板显示空状态且保持 484 px");
    assert(errors.length === 0, errors.join("\n"));
    checks.push("空数据的表格和看板、等高、无运行错误");
    return checks;
  } finally {
    await Promise.all([context.close(), emptyContext.close()]);
  }
}

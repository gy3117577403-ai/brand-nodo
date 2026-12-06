// Run from a Playwright CLI workbench tab.
async page => {
  const context = await page.context().browser().newContext({
    viewport: { width: 1536, height: 960 }, locale: "zh-CN", timezoneId: "Asia/Shanghai"
  });
  await context.addInitScript({ path: "tests/fixtures/workbench-data.js" });
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const checks = [];
  const errors = [];
  try {
    const tab = await context.newPage();
    tab.setDefaultTimeout(5500);
    tab.on("pageerror", error => errors.push(error.message));
    await tab.clock.setFixedTime(new Date("2026-12-03T14:00:00+08:00"));
    const dashboard = new URL("?view=dashboard", page.url()).href;
    await tab.goto(dashboard);
    const card = tab.getByRole("region", { name: "订单流转与商机管线" });
    const pipeline = card.getByRole("tab", { name: "商机管线", exact: true });
    const production = card.getByRole("tab", { name: /订单流转/ });
    const table = card.getByRole("table", { name: "商机明细" });
    const orderTable = card.getByRole("table", { name: "在制订单明细" });
    const stages = card.getByRole("radiogroup", { name: "筛选商机阶段" });
    const results = card.locator(".pipeline-results").getByRole("status");
    const total = card.locator(".pipeline-summary strong");
    const ship = stages.getByRole("radio", { name: /已报价跟进/ });
    const clear = card.getByRole("button", { name: "清除筛选" });
    const frame = tab.locator("#home-workbench-scroll");
    const hasKeyTypography = locator => locator.first().evaluate(element => {
      const style = getComputedStyle(element);
      return style.fontSize === "16px" && style.fontWeight === "700";
    });

    async function checkCardSize(expected, state) {
      const bounds = await card.boundingBox();
      assert(Math.abs(bounds.height - expected.height) < 1 && Math.abs(bounds.width - expected.width) < 1,
        state + "后卡片尺寸变化");
    }

    await pipeline.click();
    await table.waitFor();
    const quoteBounds = await tab.getByRole("region", { name: "报价与订单动态", exact: true }).boundingBox();
    const railBounds = await tab.getByRole("region", { name: "工作台预警", exact: true }).boundingBox();
    const cardBounds = await card.boundingBox();
    assert(cardBounds.x === quoteBounds.x && Math.abs(cardBounds.x + cardBounds.width - railBounds.x - railBounds.width) < 1
      && cardBounds.y > quoteBounds.y + quoteBounds.height, "卡片位于报价下方并跨越两栏");
    assert(await pipeline.getAttribute("aria-selected") === "true", "切换到商机管线");
    assert(await stages.getByRole("radio").count() === 5, "五张阶段卡");
    assert(await table.locator("tbody tr").count() === 20, "默认可查看全部单据");
    assert(await hasKeyTypography(table.locator(".pipeline-source")) &&
      await hasKeyTypography(table.locator(".pipeline-money:not([data-missing])")), "商机单号和真实金额采用主文字样式");
    const firstStage = await stages.getByRole("radio").first().boundingBox();
    const lastStage = await stages.getByRole("radio").last().boundingBox();
    assert(firstStage.y === lastStage.y, "宽屏五张阶段卡同排");
    checks.push("跨两栏位置、默认视图与阶段卡数量");
    assert(cardBounds.height === 484, "桌面使用满数据时的卡片高度");
    const rowLayout = await table.evaluate(element => {
      const bottom = element.parentElement.getBoundingClientRect().bottom;
      const rows = [...element.tBodies[0].rows].map(row => row.getBoundingClientRect());
      return { heights: rows.map(row => row.height), fullyVisible: rows.filter(row => row.bottom <= bottom + 1).length };
    });
    assert(rowLayout.heights.every(height => Math.abs(height - 56) < 1) && rowLayout.fullyVisible >= 5,
      "56 px 双层商机行，宽屏内可整行看到至少五条");
    const manufacturing = table.getByRole("row").filter({
      has: tab.getByRole("link", { name: "MO-261203-001", exact: true })
    });
    const identity = manufacturing.locator(".pipeline-order-identity");
    assert(await identity.evaluate(element => {
      const link = element.querySelector(".pipeline-source").getBoundingClientRect();
      const context = element.querySelector(".pipeline-project");
      return context.textContent.includes("泊汀成套 · 储能汇流箱体") &&
        context.getBoundingClientRect().top >= link.bottom;
    }), "客户和项目排在同一单号下方");
    assert((await manufacturing.locator(".pipeline-step").innerText()).includes("折弯") &&
      await manufacturing.locator(".pipeline-stage-context").innerText() === "打样 / 量产" &&
      await manufacturing.locator(".pipeline-money").innerText() === "¥86,400.00", "当前状态、所属阶段和金额匹配原单");
    const process = manufacturing.locator(".pipeline-process");
    assert(await process.getAttribute("title") === "SUS304 · 2.0 mm · 激光切割 / 折弯 / 焊接" &&
      await process.evaluate(element => getComputedStyle(element).textOverflow === "ellipsis"),
      "核心工艺一行收尾并提供完整提示");
    checks.push("56 px 商机双层行、单号下的项目、当前阶段与金额");

    const partial = await table.evaluate(element => {
      const viewport = element.closest(".home-workbench-scroll");
      const tableFrame = element.parentElement;
      const bottom = viewport.getBoundingClientRect().bottom;
      viewport.scrollTop += tableFrame.getBoundingClientRect().top - bottom + 108;
      return {
        top: viewport.scrollTop,
        x: tableFrame.getBoundingClientRect().left + 150, y: bottom - 30
      };
    });
    await tab.waitForFunction(() => document.querySelector(".home-pipeline").hasAttribute("data-table-scroll-deferred"));
    await tab.mouse.move(partial.x, partial.y);
    await tab.mouse.wheel(0, 120);
    await tab.waitForFunction(top => document.querySelector("#home-workbench-scroll").scrollTop > top, partial.top);
    assert(await table.evaluate(element => element.parentElement.scrollTop) === 0, "管线只露出一部分时先滚动页面");

    await frame.evaluate(scroll => { scroll.scrollTop = scroll.scrollHeight; });
    await tab.waitForFunction(() => !document.querySelector(".home-pipeline").hasAttribute("data-table-scroll-deferred"));
    const visibleTable = await table.evaluate(element => {
      const box = element.parentElement.getBoundingClientRect();
      return { x: box.left + 140, y: box.top + 44 };
    });
    const pageBottom = await frame.evaluate(scroll => scroll.scrollTop);
    await tab.mouse.move(visibleTable.x, visibleTable.y);
    await tab.mouse.wheel(0, 120);
    await tab.waitForFunction(() => document.querySelector(".pipeline-table table").parentElement.scrollTop > 0);
    assert(await frame.evaluate(scroll => scroll.scrollTop) === pageBottom, "到底后在固定卡片内滚动表格");

    await table.evaluate(element => { element.parentElement.scrollTop = 0; });
    await tab.mouse.move(visibleTable.x, visibleTable.y + 10);
    await tab.mouse.wheel(0, -120);
    await tab.waitForFunction(top => document.querySelector("#home-workbench-scroll").scrollTop < top, pageBottom);
    checks.push("滚轮先滚页面，管线出现后翻行，反向滚动可回到页面");

    await frame.evaluate(scroll => { scroll.scrollTop = scroll.scrollHeight; });
    const scrolledTop = await frame.evaluate(scroll => scroll.scrollTop);
    const scrollsInside = await table.evaluate(element => {
      const scroll = element.parentElement;
      const headerTop = element.tHead.getBoundingClientRect().top;
      scroll.scrollTop = scroll.scrollHeight;
      const last = element.tBodies[0].lastElementChild.getBoundingClientRect();
      const good = scroll.scrollTop > 0 && last.bottom <= scroll.getBoundingClientRect().bottom + 1 &&
        Math.abs(element.tHead.getBoundingClientRect().top - headerTop) < 1;
      scroll.scrollTop = 0;
      return good;
    });
    assert(scrollsInside, "长表能在卡片内滚到末行，表头保持可见");

    const wholeAmount = await total.innerText();
    for (const [stage, count] of [
      ["新询价", 8], ["工程评审", 6], ["已报价跟进", 2], ["打样 / 量产", 4], ["待回款", 0]
    ]) {
      const option = stages.getByRole("radio", { name: new RegExp(stage) });
      await option.click();
      await results.getByText(String(count), { exact: true }).waitFor();
      assert(await option.getAttribute("aria-checked") === "true", stage + "有选中状态");
      assert(await total.innerText() === wholeAmount, "筛选不改变全口径金额");
      if (count === 0) await table.getByText("此阶段暂无单据").waitFor();
      else assert(await table.locator("tbody tr").count() === count, stage + "只显示对应单据");
      assert(await table.locator(".pipeline-stage-context").count() === 0, "筛选后聚焦每单的具体状态");
      await checkCardSize(cardBounds, stage);
    }
    await clear.click();
    await clear.waitFor({ state: "hidden" });
    assert(await table.locator("tbody tr").count() === 20 && await table.locator(".pipeline-stage-context").count() > 0,
      "取消筛选恢复全部单据和阶段上下文");
    await checkCardSize(cardBounds, "清除筛选");
    assert(await frame.evaluate(scroll => scroll.scrollTop) === scrolledTop, "筛选和清除时外层滚动位置稳定");
    const amountSort = table.getByRole("button", { name: /预估金额/ });
    await amountSort.click();
    await amountSort.click();
    assert(await table.locator("tbody tr").first().getByRole("link", { name: "PRJ-0016" }).count() === 1,
      "金额按数值降序排序");
    checks.push("五阶段筛选、空状态、清除和金额排序");

    const engineering = stages.getByRole("radio", { name: /工程评审/ });
    await engineering.click();
    await table.getByRole("link", { name: "PRJ-0025", exact: true }).click();
    await tab.locator("#project-detail").getByRole("heading", { name: "空压站控制箱迁移" }).waitFor();
    assert(new URL(tab.url()).searchParams.get("project") === "PRJ-0025", "打开原项目单");
    await tab.goBack();
    await table.waitFor();
    assert(await engineering.getAttribute("aria-checked") === "true", "后退保留工程筛选");
    await engineering.press("ArrowRight");
    assert(await ship.getAttribute("aria-checked") === "true", "方向键切换阶段");
    await table.getByRole("link", { name: "S00040", exact: true }).press("Enter");
    const quoteRow = tab.locator('#sales-rows [data-quote="S00040"] .queue-row-trigger');
    await quoteRow.waitFor();
    assert(await quoteRow.getAttribute("aria-pressed") === "true" && new URL(tab.url()).searchParams.get("quote") === "S00040",
      "键盘打开原始报价单");
    await tab.goBack();
    await table.waitFor();
    assert(await ship.getAttribute("aria-checked") === "true", "后退保留报价筛选");
    checks.push("原项目、原报价、键盘链接和返回筛选");

    await pipeline.press("ArrowRight");
    await card.getByRole("button", { name: "表格", exact: true }).click();
    await orderTable.waitFor();
    assert(await production.getAttribute("aria-selected") === "true" && await orderTable.locator("tbody tr").count() === 4,
      "方向键打开在制订单页签");
    await checkCardSize(cardBounds, "切换到在制订单");
    const layout = await orderTable.evaluate(element => {
      const rows = [...element.tBodies[0].rows].map(row => row.getBoundingClientRect());
      return { heights: rows.map(row => row.height), remaining: element.parentElement.getBoundingClientRect().bottom - rows.at(-1).bottom };
    });
    assert(layout.heights.every(height => Math.abs(height - 84) < 1) && layout.remaining >= 0 && layout.remaining < 60,
      "四条 84 px 订单行完整放进固定高度");
    const dueDates = card.getByRole("combobox", { name: "计划交期" });
    assert(await dueDates.locator("option").nth(1).getAttribute("value") === "2026-12-05",
      "计划交期选项从最近日期开始");
    const entry = orderTable.getByRole("link", { name: "MO-261203-001", exact: true });
    const firstOrder = orderTable.getByRole("row").filter({
      has: tab.getByRole("link", { name: "MO-261203-001", exact: true })
    });
    const orderProgress = firstOrder.getByRole("progressbar", { name: "已完成 2/5 道" });
    assert(await orderProgress.getAttribute("aria-valuetext") === "40%", "工序进度为原单 2/5");
    const flow = firstOrder.getByRole("list", { name: "相邻工序" });
    const steps = await flow.getByRole("listitem").allTextContents();
    assert(steps.length === 3 && steps[0].includes("激光切割") && steps[1].includes("折弯") && steps[2].includes("焊接") &&
      await flow.locator('[aria-current="step"]').count() === 1, "工序按上一步、当前、下一步展示");
    const finalOrder = orderTable.getByRole("row").filter({
      has: tab.getByRole("link", { name: "MO-261201-004", exact: true })
    });
    assert(await finalOrder.getByRole("list", { name: "相邻工序" }).getByRole("listitem").count() === 2 &&
      (await finalOrder.locator('[aria-current="step"]').innerText()).includes("终检"), "末道工序只显示已有节点");
    assert((await firstOrder.locator(".pipeline-order-identity").innerText()).includes("储能汇流箱体") &&
      await firstOrder.locator("time[datetime]").getAttribute("datetime") === "2026-12-08" &&
      await firstOrder.locator(".pipeline-money").innerText() === "¥86,400.00", "同一行核对客户项目、交期和金额");
    const productionMoney = orderTable.getByRole("button", { name: /订单金额/ });
    await productionMoney.click();
    assert(await orderTable.locator("tbody tr").first().locator(".pipeline-money").innerText() === "¥12,400.00",
      "在制订单支持按金额排序");
    checks.push("84 px 双层行、相邻工序、最近交期、订单金额与进度");
    assert(await hasKeyTypography(entry) && await hasKeyTypography(firstOrder.locator(".pipeline-step")),
      "生产单号与当前工序采用同一主文字样式");
    await entry.click();
    const detail = tab.getByRole("dialog", { name: "生产单 MO-261203-001", exact: true });
    await detail.waitFor();
    await detail.getByText("18 件", { exact: true }).waitFor();
    assert((await detail.locator('[aria-current="step"]').innerText()).includes("折弯"), "原单显示对应的当前工序");
    assert(await hasKeyTypography(detail.locator(".pipeline-money")) &&
      await hasKeyTypography(detail.locator('[aria-current="step"]')), "生产原单沿用金额和当前工序的层级");
    checks.push("两个页签及生产原单的单号、金额与当前工序字号");
    assert(new URL(tab.url()).searchParams.get("productionOrder") === "MO-261203-001", "生产单有可复制地址");
    await detail.getByRole("button", { name: "返回列表" }).click();
    await detail.waitFor({ state: "hidden" });
    await entry.and(tab.locator(":focus")).waitFor();
    assert(new URL(tab.url()).searchParams.get("productionOrder") === null &&
      await production.getAttribute("aria-selected") === "true", "返回在制订单，焦点恢复到原单号");
    await tab.goto(new URL("?view=dashboard&productionOrder=MO-261203-001", dashboard).href);
    await detail.waitFor();
    await tab.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });
    await card.getByRole("region", { name: "订单流转看板" }).waitFor();
    assert(new URL(tab.url()).searchParams.get("productionOrder") === null, "直接打开生产单也能退回看板");
    checks.push("在制订单、工序百分比、生产原单、链接直达和关闭焦点");

    await pipeline.click();
    await table.waitFor();
    await ship.click();
    const published = await tab.evaluate(() => window.workbenchPublishedQuote);
    await tab.route("**/api/quote-flow/versions", route => route.fulfill({ json: [published] }));
    await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
    await table.getByRole("link", { name: "S00043", exact: true }).waitFor();
    assert(await table.locator("tbody tr").count() === 3, "发出登记后立即进入已报价跟进");
    checks.push("报价状态更新同步到阶段计数和表格");

    await tab.evaluate(() => workbenchAppearance.select("dark"));
    await tab.setViewportSize({ width: 320, height: 844 });
    const narrowBounds = await card.boundingBox();
    await stages.getByRole("radio", { name: /待回款/ }).click();
    await table.getByText("此阶段暂无单据").waitFor();
    await checkCardSize(narrowBounds, "窄屏空结果");
    await clear.click();
    await table.getByRole("link").last().waitFor();
    await checkCardSize(narrowBounds, "窄屏恢复全部");
    assert(await table.evaluate(element => [...element.tBodies[0].rows].every(row => {
      const link = row.querySelector(".pipeline-source")?.getBoundingClientRect();
      const amount = row.querySelector(".pipeline-money:not([data-missing])")?.getBoundingClientRect();
      const frame = row.getBoundingClientRect();
      if (!link || !amount) return true;
      const sameLine = link.top < amount.bottom && amount.top < link.bottom;
      return link.right <= frame.right && amount.right <= frame.right && (!sameLine || link.right <= amount.left);
    })), "窄屏上加大的单号和金额完整且不重叠");
    assert(await table.evaluate(element => {
      const scroll = element.parentElement;
      scroll.scrollTop = 0;
      const headTop = element.tHead.getBoundingClientRect().top;
      scroll.scrollTop = scroll.scrollHeight;
      return scroll.scrollTop > 0 && element.tBodies[0].lastElementChild.getBoundingClientRect().bottom <=
        scroll.getBoundingClientRect().bottom + 1 && Math.abs(element.tHead.getBoundingClientRect().top - headTop) < 1;
    }), "窄屏长表滚到末行时表头仍固定");
    assert(await card.evaluate(element => element.getBoundingClientRect().right <= innerWidth &&
      document.documentElement.dataset.theme === "dark" && getComputedStyle(element).backgroundColor === "rgb(27, 38, 33)"),
      "卡片在 320px 下完整落在屏内并跟随深色");
    await production.click();
    await card.getByRole("button", { name: "表格", exact: true }).click();
    await orderTable.waitFor();
    assert(await orderTable.evaluate(element => {
      const scroller = element.parentElement;
      scroller.scrollTop = scroller.scrollHeight;
      const last = element.tBodies[0].lastElementChild.getBoundingClientRect();
      const cellsFit = [...element.tBodies[0].rows].every(row => {
        const frame = row.getBoundingClientRect();
        return [...row.querySelectorAll(".pipeline-source, .pipeline-money, .pipeline-neighbor-steps, .pipeline-progress")]
          .every(field => field.getBoundingClientRect().right <= frame.right + 1);
      });
      return element.getBoundingClientRect().right <= innerWidth && cellsFit && scroller.scrollTop > 0 &&
        last.bottom <= scroller.getBoundingClientRect().bottom + 1;
    }), "窄屏两层信息完整，固定卡片内可以滚到最后一单");
    await checkCardSize(narrowBounds, "窄屏切换在制订单");
    assert(errors.length === 0, errors.join("\n"));
    checks.push("深色、320px 两个页签和运行时检查");
    checks.push("桌面和窄屏的长列表、少量、空状态及切换页签等高，长表内部滚动");
    return checks;
  } finally {
    await context.close();
  }
}

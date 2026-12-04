// Run from a Playwright CLI workbench tab.
async page => {
  const context = await page.context().browser().newContext({
    viewport: { width: 1536, height: 960 }, locale: "zh-CN", timezoneId: "Asia/Shanghai"
  });
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const errors = [];
  try {
    const tab = await context.newPage();
    tab.setDefaultTimeout(5500);
    tab.on("pageerror", error => errors.push(error.message));
    const dashboard = new URL("?view=dashboard", page.url()).href;
    await tab.goto(dashboard);
    const card = tab.getByRole("region", { name: "订单流转", exact: true });
    const board = card.getByRole("group", { name: "订单流转看板" });
    const department = name => board.getByRole("region", { name, exact: true });
    await board.waitFor();
    assert((await board.getByRole("heading", { level: 3 }).allTextContents()).join("/") === "销售/技术/生产/质量",
      "部门按销售、技术、生产、质量排列");
    assert((await department("生产").getByRole("heading", { level: 4 }).allTextContents()).join("/") === "下料/折弯/焊接/装配",
      "生产部门内按四道工序顺序排列");
    for (const [lane, id] of [
      ["sales", "SO-261204-001"], ["technical", "SO-261203-002"], ["cutting", "MO-261202-003"],
      ["bending", "MO-261203-001"], ["assembly", "MO-261202-002"], ["quality", "MO-261201-004"]
    ]) {
      await board.locator('[data-lane="' + lane + '"]').getByRole("link", { name: new RegExp(id) }).waitFor();
    }
    assert(await board.getByRole("link").count() === 6 && await board.locator('[data-lane="welding"]').getByText("暂无订单").isVisible(),
      "活动订单按当前环节唯一落列并呈现空列");
    for (const name of ["销售", "技术"]) await department(name).getByText("本地示例", { exact: true }).waitFor();
    assert(await board.locator(".order-flow-card").evaluateAll(links => {
      const first = links[0].getBoundingClientRect().top;
      return links.every(link => Math.abs(link.getBoundingClientRect().top - first) < 1 && link.scrollWidth <= link.clientWidth + 1);
    }), "桌面各列卡片上沿对齐，内容未溢出");
    const dueFilter = card.getByRole("combobox", { name: "计划交期", exact: true });
    assert(await dueFilter.inputValue() === "" && await dueFilter.getByRole("option", { name: "12月5日（最近）", exact: true }).count() === 1,
      "默认显示全部交期，并标出最近可选日期");
    await dueFilter.selectOption("2026-12-05");
    assert(await board.getByRole("link").count() === 1 &&
      await board.locator('[data-lane="assembly"]').getByRole("link", { name: /MO-261202-002/ }).isVisible(), "选定交期只显示对应日期的订单");
    assert(/^1\s*条流转中订单$/.test(await card.locator(".pipeline-heading-title [aria-live]").textContent()), "筛选同步更新看板计数");
    await department("生产").locator("header").getByText("1", { exact: true }).waitFor();
    await dueFilter.selectOption("");
    assert(await board.getByRole("link").count() === 6, "选回全部交期恢复订单");

    const sale = department("销售").getByRole("link", { name: /SO-261204-001/ });
    await sale.press("Enter");
    const saleDetail = tab.getByRole("dialog", { name: "订单 SO-261204-001", exact: true });
    await saleDetail.getByText(/确认合同规格、数量与交付条件/).waitFor();
    assert(await saleDetail.getByText("清禾电气 · 低压配电箱配套 · 本地示例").isVisible(), "本地销售示例有对应订单详情");
    await saleDetail.getByRole("button", { name: "返回订单流转" }).click();
    await saleDetail.waitFor({ state: "hidden" });
    await sale.and(tab.locator(":focus")).waitFor();

    const order = board.locator('[data-lane="bending"]').getByRole("link", { name: /MO-261203-001/ });
    await dueFilter.selectOption("2026-12-08");
    const progress = order.getByRole("progressbar", { name: "已完成 2/5 道" });
    assert(await progress.getAttribute("aria-valuetext") === "40%" && await order.getByText("¥86,400.00", { exact: true }).isVisible(),
      "生产卡复用原单金额和工序进度");
    await order.click();
    const detail = tab.getByRole("dialog", { name: "生产单 MO-261203-001", exact: true });
    await detail.getByText("18 件", { exact: true }).waitFor();
    assert((await detail.locator('[aria-current="step"]').innerText()).includes("折弯"), "原单保持实际当前工序");
    const direct = tab.url();
    assert(new URL(direct).searchParams.get("productionOrder") === "MO-261203-001", "原生产单地址可直接访问");
    await tab.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });
    await order.and(tab.locator(":focus")).waitFor();
    assert(await dueFilter.inputValue() === "2026-12-08" && await board.getByRole("link").count() === 1,
      "关闭原单后保留交期筛选和原卡焦点");
    await tab.goto(direct);
    await detail.waitFor();
    await tab.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });
    assert(new URL(tab.url()).searchParams.get("productionOrder") === null, "直达链接关闭后回到订单流转");

    await tab.evaluate(() => workbenchAppearance.select("dark"));
    await tab.setViewportSize({ width: 320, height: 844 });
    await card.scrollIntoViewIfNeeded();
    assert(await board.evaluate(element => document.documentElement.dataset.theme === "dark" &&
      element.scrollWidth > element.clientWidth &&
      element.getBoundingClientRect().right <= innerWidth && document.documentElement.scrollWidth <= innerWidth),
      "窄屏只在看板内横向滚动，沿用深色主题");
    const quality = department("质量").getByRole("link", { name: /MO-261201-004/ });
    await dueFilter.selectOption("2026-12-09");
    await quality.waitFor();
    assert(await quality.evaluate(link => link.getBoundingClientRect().right <=
      link.closest(".order-flow-viewport").getBoundingClientRect().right + 1), "窄屏筛选后自动滚到匹配订单");
    await dueFilter.selectOption("");
    const next = card.getByRole("button", { name: "向右查看订单环节" });
    for (let attempt = 0; attempt < 8; attempt++) {
      const target = await board.evaluate(element => {
        const end = element.scrollWidth - element.clientWidth;
        return end - element.scrollLeft <= 1 ? null : Math.min(end, element.scrollLeft + Math.round(element.clientWidth * .8));
      });
      if (target === null) break;
      await next.click();
      await tab.waitForFunction(left => Math.abs(document.querySelector(".order-flow-viewport").scrollLeft - left) <= 1, target);
    }
    assert(await quality.evaluate(link => link.getBoundingClientRect().right <=
      link.closest(".order-flow-viewport").getBoundingClientRect().right + 1), "可通过横向滚动到质量卡片");
    assert(errors.length === 0, errors.join("\n"));
    return ["计划交期筛选、部门计数及清空恢复", "卡片字段、原单直达和焦点返回", "320px 筛选定位、横向滚动及深色主题"];
  } finally {
    await context.close();
  }
}

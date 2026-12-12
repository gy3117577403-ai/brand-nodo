// Run with playwright-cli run-code --filename on the URL printed by tests/order_ledger_fixture.py.
async page => {
  const ctx = await page.context().browser().newContext({
    viewport: { width: 1366, height: 820 }, locale: "zh-CN", reducedMotion: "reduce"
  });
  try {
    const tab = await ctx.newPage();
    const checks = [], errors = [], writes = [];
    tab.setDefaultTimeout(4000);
    tab.on("pageerror", error => errors.push(error.message));
    tab.on("request", req => { if (req.method() !== "GET") writes.push(req.method()); });
    const base = page.url().split("?")[0];
    const quote = {
      key: "quote-approval", code: "S83056", ownerId: "lin", owner: "林予安",
      subject: "装配线控制柜", customer: "榕影机柜", createdAt: "2026-12-11T01:00:00Z"
    };
    const review = {
      id: quote.key, status: "approval", version: "V1", amountCents: 1560000,
      submittedAt: "2026-12-12T02:00:00Z", lines: []
    };
    await tab.route("**/api/workspace/supervisor*", route =>
      route.fulfill({ json: { quotes: [quote], reviews: [review], versions: [] } }));
    await tab.route("**/api/workspace/quote-ledger/quote-approval*", route =>
      route.fulfill({ json: { ...quote, ...review, stage: "approval", state: "active" } }));
    await tab.route("**/api/workspace/reviews/quote-approval*", route => route.fulfill({ json: review }));

    const assert = (ok, label) => { if (!ok) throw new Error(label + " / " + tab.url()); };
    const nav = tab.getByRole("navigation", { name: "工作台模块" });
    const group = name => nav.getByRole("button", { name, exact: true });
    const link = name => nav.getByRole("link", { name, exact: true });
    async function open(parent, child) {
      if (await group(parent).getAttribute("aria-expanded") !== "true") await group(parent).click();
      await link(child).click();
    }
    async function selected(parent, child, label) {
      await link(child).waitFor();
      assert(await group(parent).getAttribute("aria-expanded") === "true", label + " / 展开父菜单");
      assert(await link(child).getAttribute("aria-current") === "page", label + " / 子项选中");
      assert(await nav.locator('[aria-current="page"]').count() === 1, label + " / 唯一选中");
      if (child === "待我审批") {
        await tab.locator("#sales-title").getByText(child, { exact: true }).waitFor();
        assert(await tab.title() === "待我审批 · NODO", label + " / 标签页标题");
        assert(tab.url().includes("queue=approval"), label + " / 保留审批队列");
      }
      checks.push(label);
    }
    const approval = label => selected("工作台", "待我审批", label);
    await tab.goto(base + "?view=dashboard");
    await open("工作台", "待我审批");
    await approval("从工作台打开审批");
    const row = tab.locator("#sales-rows .queue-row-trigger").first();
    await row.waitFor();
    await tab.screenshot({ path: "sales-approval-navigation.jpg", quality: 90 });
    await row.click();
    await tab.locator("[data-ledger-drawer] [data-ledger-approve]").waitFor();
    await tab.getByRole("button", { name: "关闭报价详情" }).click();
    await approval("关闭审批详情");
    await tab.reload();
    await approval("刷新审批列表");
    await open("销售报价", "全部报价");
    await selected("销售报价", "全部报价", "切到全部报价");
    assert(await tab.title() === "销售报价 · NODO", "离开审批后恢复标题");
    await tab.goBack();
    await approval("浏览器后退");
    await tab.goForward();
    await selected("销售报价", "全部报价", "浏览器前进");
    await open("销售报价", "我的报价");
    await selected("销售报价", "我的报价", "切到我的报价");
    await open("工作台", "待我审批");
    await approval("从报价返回审批");
    await tab.goto(base + "?view=dashboard&todo=approval#home-workbench-todos");
    await approval("兼容旧审批链接");
    await tab.goto(base + "?clerk=1&role=sales&scope=all&queue=approval");
    await selected("销售报价", "我的报价", "普通销售不选中审批");
    assert(await nav.locator('a[href*="queue=approval"]').count() === 0, "普通销售不显示审批入口");
    assert(!errors.length && !writes.length, JSON.stringify({ errors, writes }));
    return { checks, errors, writes };
  } finally {
    await ctx.close();
  }
}

// Run with playwright-cli run-code --filename on the URL printed by tests/order_ledger_fixture.py.
async page => {
  const ctx = await page.context().browser().newContext({
    viewport: { width: 1366, height: 820 }, locale: "zh-CN", colorScheme: "light", reducedMotion: "reduce"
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
      id: quote.key, code: quote.code, owner: quote.owner, ownerId: quote.ownerId, subject: quote.subject, customer: quote.customer,
      status: "approval", version: "V1", round: 1, amountCents: 1560000,
      submittedAt: "2026-12-12T02:00:00Z",
      lines: [{key: "item-one", name: "控制柜", unitPriceCents: 1560000, fields: {quantity: "1", unit: "台"}, files: []}]
    };
    await tab.route("**/api/workspace/supervisor*", route =>
      route.fulfill({ json: { quotes: [quote], reviews: [review], versions: [] } }));
    await tab.route("**/api/workspace/quote-ledger/quote-approval*", route =>
      route.fulfill({ json: { ...quote, ...review, stage: "approval", state: "active" } }));
    await tab.route("**/api/workspace/reviews/quote-approval*", route => route.fulfill({ json: review }));

    const assert = (ok, label) => { if (!ok) throw new Error(label + " / " + tab.url()); };
    const nav = tab.getByRole("navigation", { name: "工作台模块" });
    const link = name => nav.getByRole("link", { name, exact: true });
    const workbench = link("工作台");
    const approval = tab.locator('.sales-home-metrics [data-metric="approval"]');
    await tab.goto(base + "?view=dashboard");
    await workbench.waitFor();
    assert(!/业务模块|我的待办|销售报价|待我审批/.test(await nav.textContent()), "工作台无二级分类");
    for (let i = 0; i < 2; i++) {
      if (await approval.getAttribute("aria-pressed") !== "true") await approval.click();
      const task = tab.locator('#home-workbench-todos a[data-task-id="S83056"]');
      await task.waitFor();
      assert(await task.getAttribute("data-actionable") === "true", "主管可直接审批");
      await task.click();
      await tab.locator("#sales-review-approve").waitFor();
      await tab.locator("#sales-review-return").waitFor();
      await tab.locator("#sales-output-lines").getByText("控制柜", { exact: true }).waitFor();
      assert(tab.url().includes("rid=quote-approval") && tab.url().includes("review=1"), "打开对应报价详情");
      await tab.getByRole("button", { name: "我的待办", exact: true }).click();
      await workbench.click();
      await approval.waitFor();
    }
    checks.push("工作台重复进入团队审批");
    const tools = tab.locator("#home-quote-tools");
    async function checkShortcutPaths(supervisor) {
      const names = ["客户档案", ...(supervisor ? ["全部订单"] : []),
        "合同管理", "交付管理", "开票管理", "客诉处理", "数据报表"];
      assert(await tools.locator(".home-shortcuts a").count() === names.length, "快捷入口与角色一致");
      for (const name of names) {
        await tools.getByRole("link", { name, exact: true }).click();
        const path = tab.locator("nav.sales-record-path:visible").filter({ hasText: name === "开票管理" ? /开票管理|开票详情/ : name });
        const parent = path.getByRole("link", { name: "工作台", exact: true });
        await parent.waitFor();
        const style = await parent.evaluate(link => {
          const home = getComputedStyle(link);
          const title = link.parentElement.querySelector("h1, [aria-current=page]");
          const heading = getComputedStyle(title);
          return {
            sameType: home.fontSize === heading.fontSize && home.fontWeight === heading.fontWeight,
            linkColor: home.color,
            titleColor: heading.color
          };
        });
        assert(style.sameType, name + "面包屑字号、字重一致");
        assert(style.linkColor === "rgb(36, 106, 114)" && style.linkColor !== style.titleColor, name + "工作台使用岩绿色");
        await parent.click();
        await tools.waitFor();
        assert(tab.url().endsWith("#home-quote-tools"), name + "返回快捷入口");
      }
    }
    await checkShortcutPaths(true);
    async function checkReportEntry() {
      const report = tab.locator("#order-sales-report .quote-report-header");
      const title = report.getByRole("heading", { name: "数据报表", exact: true });
      const parent = report.getByRole("link", { name: "工作台", exact: true });
      const direct = link("数据报表");
      await direct.click();
      await title.waitFor();
      assert(!await report.locator(".sales-record-path").count(), "导航直接进入只显示数据报表");
      assert(await direct.getAttribute("aria-current") === "page", "数据报表选中");
      await tab.goBack();
      await tools.getByRole("link", { name: "数据报表", exact: true }).click();
      await parent.waitFor();
      assert((await parent.getAttribute("href")).endsWith("#home-quote-tools"), "工作台返回快捷入口");
      await direct.click();
      await parent.waitFor({ state: "detached" });
      await title.waitFor();
      await tab.goBack();
      await parent.waitFor();
      await tab.goForward();
      await parent.waitFor({ state: "detached" });
      await tab.goBack();
      await parent.click();
      await tools.waitFor();
      assert(tab.url().endsWith("#home-quote-tools"), "从报表回到快捷入口");
    }
    await checkReportEntry();
    checks.push("主管快捷入口路径、报表同址切换和前进后退");
    await tab.goto(base + "?clerk=1&view=dashboard");
    await tools.waitFor();
    assert(await approval.count() === 0, "普通销售不显示审批入口");
    assert(!await tab.locator('#home-workbench-todos [data-task-id="S83056"]').count(), "普通销售无团队待审批");
    assert(!await tab.locator("#sales-workbench").count(), "独立报价列表已删除");
    assert(!await tools.getByRole("link", { name: "商机管线", exact: true }).count(), "快捷入口中没有迁移后的报价列表入口");
    await checkShortcutPaths(false);
    await checkReportEntry();
    checks.push("普通销售权限、快捷入口路径和报表入口");
    assert(!errors.length && !writes.length, JSON.stringify({ errors, writes }));
    return { checks, errors, writes };
  } finally {
    await ctx.close();
  }
}

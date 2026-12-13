// Run with playwright-cli from output/playwright on tests/workspace_motion_fixture.py's URL.
async page => {
  const context = await page.context().browser().newContext({
    viewport: { width: 1366, height: 820 }, locale: "zh-CN", reducedMotion: "reduce"
  });
  const tab = await context.newPage();
  const base = page.url().split("?")[0];
  const checks = [], errors = [], writes = [];
  tab.setDefaultTimeout(5000);
  tab.on("pageerror", error => errors.push(error.message));
  tab.on("request", req => { if (req.method() !== "GET") writes.push(req.method()); });
  const exact = name => ({ name, exact: true });
  const nav = tab.getByRole("navigation", exact("工作台模块"));
  const switches = nav.getByRole("list", exact("切换工作台"));
  const link = name => switches.getByRole("link", exact(name));
  const button = name => tab.getByRole("button", exact(name));
  const assert = (ok, label) => { if (!ok) throw new Error(label + " / " + tab.url()); };
  const names = ["销售工作台", "技术工作台"];
  async function checkLinks(current, collapsed = false) {
    await link(current).waitFor();
    assert(JSON.stringify(await switches.getByRole("link").allTextContents()) === JSON.stringify(names), "仅两个入口");
    assert(await link(current).getAttribute("aria-current") === "true" &&
      await switches.locator("[aria-current]").count() === 1, "当前工作台");
    assert(!await nav.locator('[aria-label="管理员工作台"], a[href="/costing"]').count() &&
      !await nav.getByText("管理员工作台").count(), "无旧标题或核算快捷方式");
    for (const name of names) {
      assert(await link(name).locator("svg").first().isVisible(), name + " 图标");
      assert(await link(name).locator(".workspace-nav-label").isVisible() !== collapsed, name + " 标签");
      if (collapsed) assert(await link(name).getAttribute("title") === name, name + " 悬停提示");
    }
    assert(await nav.evaluate(node => node.scrollWidth <= node.clientWidth), "侧栏宽度");
  }
  try {
    await tab.goto(base + "?scope=all");
    await tab.locator("#project-rows .project-trigger").first().waitFor();
    await checkLinks(names[0]);
    assert(!await nav.getByText("3D 模型配置", { exact: true }).count(), "销售侧栏无模型快捷方式");
    await tab.screenshot({ path: "workspace-switch-sales.jpg", quality: 90 });
    checks.push("订单管理内仅保留两项，标出销售工作台");

    await link(names[1]).click();
    await tab.getByRole("main", exact("技术工作台")).waitFor();
    await checkLinks(names[1]);
    await nav.getByRole("group", exact("业务模块")).getByRole("link", exact("3D 模型配置")).waitFor();
    await tab.screenshot({ path: "workspace-switch-engineering.jpg", quality: 90 });
    checks.push("从同路径订单页进入技术工作台，保留技术业务菜单");

    await button("收起侧栏").click();
    await checkLinks(names[1], true);
    await link(names[1]).press("ArrowUp");
    assert(await link(names[0]).evaluate(node => node === document.activeElement), "键盘上移");
    await tab.keyboard.press("Enter");
    await tab.locator("#home-workbench").waitFor();
    await checkLinks(names[0], true);
    checks.push("收起后键盘切回销售首页，保留折叠状态");

    await tab.setViewportSize({ width: 740, height: 820 });
    await checkLinks(names[0], true);
    await button("展开侧栏").click();
    await checkLinks(names[0]);
    await link(names[1]).click();
    await tab.getByRole("main", exact("技术工作台")).waitFor();
    await checkLinks(names[1], true);
    assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "窄屏宽度");
    checks.push("740 像素两端展开与折叠，切换后无文字残留或横向溢出");

    await tab.setViewportSize({ width: 1366, height: 820 });
    await button("展开侧栏").click();
    for (const [query, selector] of [["view=dashboard", "#home-workbench"], ["workspace=engineering", "#engineering-workspace"]]) {
      await tab.goto(base + "?" + query + "&clerk=1");
      await tab.locator(selector).waitFor();
      await button("收起侧栏").waitFor();
      assert(!await switches.count() && !await nav.getByRole("link", { name: /^(销售|技术)工作台$/ }).count(),
        "普通岗位无跨岗入口");
      checks.push(query + " 普通岗位仅显示原有菜单");
    }
    assert(!errors.length && !writes.length, JSON.stringify({ errors, writes }));
    return { checks, errors, writes };
  } finally {
    await context.close();
  }
}

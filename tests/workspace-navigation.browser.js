// Run in Playwright CLI on the engineering preview with sidebarAdminPort and sidebarSalesPort.
async page => {
  const start = new URL(page.url());
  const preview = (key) => "http://127.0.0.1:" + start.searchParams.get(key) + start.pathname;
  const adminUrl = preview("sidebarAdminPort");
  const salesUrl = preview("sidebarSalesPort");
  const exact = name => ({ name, exact: true });
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const paths = {
    工作台: [["我的待办", "?view=dashboard#home-workbench-todos"]],
    项目列表: [["全部项目", "?scope=all"], ["我的项目", "?scope=mine"], ["需要关注", "?scope=attention"]],
    销售报价: [
      ["全部报价", "?role=sales&queue=all"], ["需我处理", "?role=sales&queue=mine"],
      ["待内部处理", "?role=sales&queue=internal"], ["客户跟进", "?role=sales&queue=followup"],
      ["客户管理", "?role=sales&view=customers"]
    ],
    价格库: [
      ["附件库", "?view=prices&library=accessory"], ["辅料库", "?view=prices&library=auxiliary"],
      ["板料价格", "?view=prices&library=sheet"], ["喷涂价格", "?view=prices&library=coating"],
      ["包装价格", "?view=prices&library=packaging"]
    ]
  };
  const context = await page.context().browser().newContext({
    viewport: { width: 1440, height: 900 }, locale: "zh-CN", timezoneId: "Asia/Shanghai", colorScheme: "light"
  });
  const errors = [];
  const apiWrites = [];
  const results = [];
  async function open(url) {
    const tab = await context.newPage();
    tab.setDefaultTimeout(8000);
    tab.on("pageerror", error => errors.push(error.message));
    tab.on("request", request => {
      if (new URL(request.url()).pathname.startsWith("/api/") && !["GET", "HEAD"].includes(request.method())) {
        apiWrites.push(request.method());
      }
    });
    await tab.goto(url);
    await tab.locator(".workspace-rail-toggle").waitFor();
    return tab;
  }

  const nav = tab => tab.getByRole("navigation", exact("工作台模块"));
  const primary = tab => nav(tab).locator(".workspace-nav-item");
  const groupToggle = (tab, label) => nav(tab).getByRole("button", { name: new RegExp("^(展开|收起)" + label + "导航$") });
  const groupLinks = (tab, label) => nav(tab).getByRole("list", exact(label + "入口")).getByRole("link");
  async function reveal(tab, label) {
    const button = groupToggle(tab, label);
    if (await button.getAttribute("aria-expanded") === "false") await button.click();
    const id = await button.getAttribute("aria-controls");
    check(await nav(tab).locator('[id="' + id + '"]').count() === 1, label + " 在侧栏原位展开");
    await groupLinks(tab, label).first().waitFor();
  }

  async function layout(tab, width, pageStart = width) {
    await tab.waitForFunction(([wantWidth, wantStart]) => {
      const rail = document.querySelector("#workspace-sidebar");
      const box = rail.getBoundingClientRect();
      const content = document.querySelector(".workspace > main:not([hidden])").getBoundingClientRect();
      const tools = rail.querySelector(".workspace-rail-tools").getBoundingClientRect();
      return Math.abs(box.width - wantWidth) < .75 && box.left === 0 && box.top === 0 &&
        Math.abs(content.left - wantStart) < .75 && content.top === 0 &&
        Math.abs(tools.bottom - box.bottom) < .75 && !document.querySelector("#workspace-topbar");
    }, [width, pageStart]);
  }

  async function verifyDestination(tab, route, label) {
    const href = new URL(route, tab.url());
    await tab.waitForURL(href.href);
    const query = href.searchParams;
    if (href.hash === "#home-workbench-todos") {
      await tab.locator("#home-workbench-todos").waitFor();
    } else if (href.hash === "#engineering-tasks") {
      await tab.locator("#engineering-tasks-title:focus").waitFor();
    } else if (query.get("view") === "customers") {
      await tab.getByRole("main", exact("客户管理")).getByRole("heading", exact("客户管理")).waitFor();
    } else if (query.get("view") === "prices") {
      await tab.getByRole("main", exact("价格库")).getByRole("tab", { ...exact(label), selected: true }).waitFor();
    } else if (query.has("queue")) {
      await tab.locator('#sales-workbench:not([hidden]) [data-sales-filter="' + query.get("queue") + '"][aria-pressed="true"]').waitFor();
    } else {
      await tab.locator('#project-scope [data-value="' + query.get("scope") + '"][aria-pressed="true"]').waitFor();
    }
  }

  try {
    const admin = await open(adminUrl + "?view=dashboard");
    await layout(admin, 224);
    check(JSON.stringify(await primary(admin).allTextContents()) === JSON.stringify(Object.keys(paths)), "管理员仍可进入四个原有模块");
    for (const [module, expected] of Object.entries(paths)) {
      await reveal(admin, module);
      const links = groupLinks(admin, module);
      check(JSON.stringify(await links.allTextContents()) === JSON.stringify(expected.map(([label]) => label)), module + " 二级入口完整");
      for (const [label, route] of expected) {
        const link = links.and(nav(admin).getByRole("link", exact(label)));
        check(await link.getAttribute("href") === new URL(route, adminUrl).href, label + " 原始链接");
        await link.click();
        await verifyDestination(admin, route, label);
        check(await link.getAttribute("aria-current") === "page", label + " 当前页高亮");
      }
    }
    await admin.goBack();
    await verifyDestination(admin, "?view=prices&library=coating", "喷涂价格");
    results.push("管理员四模块、十四个二级入口、实际页面与浏览历史");

    await groupToggle(admin, "价格库").click();
    await groupLinks(admin, "价格库").first().waitFor({ state: "hidden" });
    await primary(admin).and(nav(admin).getByRole("link", exact("价格库"))).press("ArrowRight");
    await nav(admin).getByRole("link", exact("附件库")).and(admin.locator(":focus")).waitFor();
    await admin.keyboard.press("ArrowDown");
    await nav(admin).getByRole("link", exact("辅料库")).and(admin.locator(":focus")).waitFor();
    await admin.keyboard.press("ArrowLeft");
    await primary(admin).and(admin.locator(":focus")).waitFor();
    check(await groupToggle(admin, "价格库").getAttribute("aria-expanded") === "false", "键盘退回上级");
    results.push("箭头展开收起、键盘进入二级和焦点回位");

    const sales = await open(salesUrl + "?view=dashboard");
    check(JSON.stringify(await primary(sales).allTextContents()) === JSON.stringify(["工作台", "项目列表", "销售报价"]), "销售岗位保持原入口范围");
    await reveal(sales, "销售报价");
    await groupLinks(sales, "销售报价").and(nav(sales).getByRole("link", exact("客户管理"))).click();
    await verifyDestination(sales, "?role=sales&view=customers", "客户管理");
    results.push("销售岗仍可进入原客户管理且岗位导航范围一致");

    const modelRoute = new URL(start.pathname, start.origin);
    modelRoute.searchParams.set("view", "models");
    const cabinetTask = start.searchParams.get("cabinetTask");
    if (cabinetTask) modelRoute.searchParams.set("cabinetTask", cabinetTask);
    const eng = await open(modelRoute.href);
    await layout(eng, 224);
    check(JSON.stringify(await primary(eng).allTextContents()) === JSON.stringify(["工作台", "3D 模型配置", "价格库"]), "技术岗位菜单");
    const model = eng.getByRole("main", exact("3D 模型配置"));
    await model.waitFor();
    if (cabinetTask) {
      await model.getByRole("heading", { name: /AE-202/ }).waitFor();
      await model.locator("canvas").first().waitFor();
      await model.getByRole("link", { name: /B1 历史/ }).waitFor();
    }
    await eng.getByRole("button", exact("收起侧栏")).click();
    await layout(eng, 56);
    check(eng.url() === modelRoute.href, "收起保持模型单据和图版");
    await eng.reload();
    await layout(eng, 56);
    check(eng.url() === modelRoute.href, "刷新恢复图标栏和工程路由");
    await nav(eng).getByRole("button", exact("工作台")).click();
    await layout(eng, 224);
    check(eng.url() === modelRoute.href, "点分组图标先原位展开");
    await groupLinks(eng, "工作台").and(nav(eng).getByRole("link", exact("技术待办"))).click();
    await verifyDestination(eng, "?view=dashboard#engineering-tasks", "技术待办");
    await nav(eng).getByRole("link", exact("3D 模型配置")).click();
    await model.waitFor();
    await eng.keyboard.press("[");
    await layout(eng, 56);
    results.push("技术岗位三入口、AE-202 模型回查、图标栏、刷新与快捷键");

    const search = eng.getByRole("button", exact("导航搜索"));
    await search.click();
    const query = eng.getByRole("combobox", exact("搜索视图"));
    await query.and(eng.locator(":focus")).waitFor();
    await query.fill("AE-202");
    await eng.getByText("未找到匹配的视图", { exact: true }).waitFor();
    await query.fill("喷涂");
    await eng.getByRole("option", { name: /喷涂价格.*价格库/ }).waitFor();
    await query.press("Enter");
    await verifyDestination(eng, "?view=prices&library=coating", "喷涂价格");
    await query.waitFor({ state: "hidden" });
    await search.click();
    await query.press("Escape");
    await search.and(eng.locator(":focus")).waitFor();
    results.push("在图标栏搜索导航、回车跳转原页和 Esc 焦点恢复");

    const notice = eng.getByRole("button", { name: /^通知(?:，|$)/ });
    const calendar = eng.getByRole("button", exact("会议日历"));
    const account = eng.getByRole("button", { name: /账号菜单.*技术岗/ });
    for (const tool of [notice, calendar, account]) {
      const box = await tool.boundingBox();
      check(box.x < 56 && box.y > 720, "图标栏工具固定在左下");
    }
    await notice.click();
    const notices = eng.getByRole("dialog", exact("通知"));
    await notices.waitFor();
    await notices.getByRole("button", exact("未读")).click();
    await notices.getByRole("button", exact("关闭通知")).click();
    await notices.waitFor({ state: "hidden" });
    await calendar.click();
    const meetings = eng.getByRole("dialog", exact("会议"));
    await meetings.waitFor();
    await eng.keyboard.press("Escape");
    await meetings.waitFor({ state: "hidden" });
    await account.click();
    const theme = eng.getByRole("group", exact("主题"));
    for (const [label, expected] of [["深色", "dark"], ["跟随系统", "light"], ["浅色", "light"]]) {
      const option = theme.getByRole("menuitemradio", exact(label));
      await option.click();
      await eng.waitForFunction(value => document.documentElement.dataset.theme === value, expected);
      check(await option.getAttribute("aria-checked") === "true", label + " 已选");
    }
    await eng.getByRole("menuitem", exact("个人资料")).click();
    await eng.getByRole("dialog", exact("个人资料")).getByText("技术岗", { exact: true }).waitFor();
    await eng.keyboard.press("Escape");
    results.push("左下日历、通知、岗位资料和三种主题切换");

    await eng.setViewportSize({ width: 390, height: 760 });
    await layout(eng, 56);
    await eng.getByRole("button", exact("展开侧栏")).click();
    await layout(eng, 224, 56);
    await reveal(eng, "价格库");
    await groupLinks(eng, "价格库").and(nav(eng).getByRole("link", exact("包装价格"))).click();
    await verifyDestination(eng, "?view=prices&library=packaging", "包装价格");
    await layout(eng, 56);
    await eng.getByRole("button", exact("展开侧栏")).click();
    await search.click();
    await query.fill("技术待办");
    await query.press("Escape");
    await search.and(eng.locator(":focus")).waitFor();
    await eng.keyboard.press("Escape");
    await layout(eng, 56);
    await eng.getByRole("button", exact("展开侧栏")).click();
    await calendar.press("Escape");
    await layout(eng, 56);
    check(await eng.evaluate(() => document.documentElement.scrollWidth === innerWidth), "窄屏无横向溢出");
    results.push("390 px 浮层展开、选择后自动收回及两层 Esc");
    check(errors.length === 0, errors.join("\n"));
    check(apiWrites.length === 0, "导航验证应为只读");
    return results;
  } finally {
    await context.close();
  }
}

// Run in Playwright CLI on the engineering preview with sidebarAdminPort and sidebarSalesPort.
async page => {
  const start = new URL(page.url());
  const preview = (key) => "http://127.0.0.1:" + start.searchParams.get(key) + start.pathname;
  const adminUrl = preview("sidebarAdminPort");
  const salesUrl = preview("sidebarSalesPort");
  const expandedRailWidth = 216;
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
      ["自制件库", "?view=prices&library=accessory"], ["采购件库", "?view=prices&library=auxiliary"],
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
  const groupToggle = (tab, label) => nav(tab).getByRole("button", exact(label));
  const groupLinks = (tab, label) => nav(tab).getByRole("list", exact(label + "入口")).getByRole("link");
  async function selected(tab, label) {
    await tab.waitForFunction(expected => {
      const current = document.querySelectorAll('#workspace-navigation [aria-current="page"]');
      const filled = document.querySelectorAll('#workspace-navigation [data-current], #workspace-navigation .workspace-rail-child[aria-current="page"]');
      return current.length === 1 && filled.length === 1 && current[0].textContent.trim() === expected;
    }, label);
  }

  async function reveal(tab, label) {
    const button = groupToggle(tab, label);
    if (await button.getAttribute("aria-expanded") === "false") await button.click();
    await verifyGroup(tab, label, true);
  }

  async function verifyGroup(tab, label, expanded) {
    const button = nav(tab).getByRole("button", { ...exact(label), expanded });
    await button.waitFor();
    const id = await button.getAttribute("aria-controls");
    check(await nav(tab).locator('[id="' + id + '"]').count() === 1, label + " 控制同组二级入口");
    await groupLinks(tab, label).first().waitFor({ state: expanded ? "visible" : "hidden" });
  }

  const viewState = tab => tab.evaluate(() => {
    const page = document.querySelector(".workspace > main:not([hidden])");
    return { url: location.href, historyLength: history.length, page: page.id, scrollTop: page.scrollTop };
  });
  async function sameView(tab, before, label) {
    check(JSON.stringify(await viewState(tab)) === JSON.stringify(before), label + " 开合时页面、地址、滚动和历史保持原样");
  }

  async function layout(tab, width, pageStart = width) {
    await tab.waitForFunction(([wantWidth, wantStart]) => {
      const rail = document.querySelector("#workspace-sidebar");
      const box = rail.getBoundingClientRect();
      const content = document.querySelector(".workspace > main:not([hidden])").getBoundingClientRect();
      const tools = rail.querySelector(".workspace-rail-tools").getBoundingClientRect();
      return box.width === wantWidth && box.left === 0 && box.top === 0 &&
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
    await layout(admin, expandedRailWidth);
    await selected(admin, "工作台");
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
        await selected(admin, label);
      }
    }
    await admin.goBack();
    await verifyDestination(admin, "?view=prices&library=coating", "喷涂价格");
    results.push("管理员四模块、十四个二级入口、实际页面与浏览历史");

    await groupToggle(admin, "价格库").click();
    await groupLinks(admin, "价格库").first().waitFor({ state: "hidden" });
    await groupToggle(admin, "价格库").press("ArrowRight");
    await nav(admin).getByRole("link", exact("自制件库")).and(admin.locator(":focus")).waitFor();
    await admin.keyboard.press("ArrowDown");
    await nav(admin).getByRole("link", exact("采购件库")).and(admin.locator(":focus")).waitFor();
    await admin.keyboard.press("ArrowLeft");
    await primary(admin).and(admin.locator(":focus")).waitFor();
    check(await groupToggle(admin, "价格库").getAttribute("aria-expanded") === "false", "键盘退回上级");
    results.push("箭头展开收起、键盘进入二级和焦点回位");

    const sales = await open(salesUrl + "?view=dashboard");
    check(JSON.stringify(await primary(sales).allTextContents()) === JSON.stringify(["工作台", "项目列表", "销售报价"]), "销售岗位保持原入口范围");
    await selected(sales, "工作台");
    for (const [label, child, route, active] of [
      ["项目列表", "我的项目", "?scope=mine", "工作台"],
      ["销售报价", "客户管理", "?role=sales&view=customers", "我的项目"]
    ]) {
      const row = groupToggle(sales, label);
      const before = await viewState(sales);
      await row.click();
      await verifyGroup(sales, label, true);
      await selected(sales, active);
      await sameView(sales, before, label);
      await row.press("Space");
      await verifyGroup(sales, label, false);
      await sameView(sales, before, label);
      await row.press("Enter");
      await verifyGroup(sales, label, true);
      await groupLinks(sales, label).and(nav(sales).getByRole("link", exact(child))).click();
      await verifyDestination(sales, route, child);
      await selected(sales, child);
    }
    results.push("销售岗项目列表与报价跨页原位开合、回车空格、原项目筛选与客户管理");

    const modelRoute = new URL(start.pathname, start.origin);
    modelRoute.searchParams.set("view", "models");
    const cabinetTask = start.searchParams.get("cabinetTask");
    if (cabinetTask) modelRoute.searchParams.set("cabinetTask", cabinetTask);
    const eng = await open(modelRoute.href);
    await layout(eng, expandedRailWidth);
    check(JSON.stringify(await primary(eng).allTextContents()) === JSON.stringify(["工作台", "3D 模型配置", "价格库"]), "技术岗位菜单");
    const business = nav(eng).getByRole("group", exact("业务模块"));
    await business.getByRole("link", exact("3D 模型配置")).waitFor();
    await business.getByRole("button", exact("价格库")).waitFor();
    check(await business.getByRole("button", exact("工作台")).count() === 0, "工作台在业务分组上方单独排列");
    const model = eng.getByRole("main", exact("3D 模型配置"));
    await model.waitFor();
    if (cabinetTask) {
      await model.getByRole("heading", { name: /AE-202/ }).waitFor();
      await model.locator("canvas").first().waitFor();
      await model.getByRole("combobox", exact("客户图版")).waitFor();
    }
    await selected(eng, "3D 模型配置");
    for (const label of ["工作台", "价格库"]) {
      check(await groupToggle(eng, label).getAttribute("aria-expanded") === "false", label + " 在独立模型页面默认收起");
    }
    await reveal(eng, "价格库");
    await selected(eng, "3D 模型配置");
    check(eng.url() === modelRoute.href, "展开价格库不会离开工程");
    await eng.waitForFunction(() => {
      const item = document.querySelector('[data-rail-module="prices"] .workspace-nav-label');
      const primary = getComputedStyle(item.closest("button"));
      const search = getComputedStyle(document.querySelector(".workspace-rail-search-trigger"));
      const group = getComputedStyle(document.querySelector(".workspace-rail-section-label"));
      const child = document.querySelector('[data-rail-module="prices"] .workspace-rail-child');
      const childStyle = getComputedStyle(child);
      const current = document.querySelector(".workspace-rail-module[data-current]");
      return primary.fontSize === "13px" && primary.height === "30px" && primary.fontWeight === "400" &&
        search.fontSize === "13px" && search.height === "32px" && group.fontSize === "11px" &&
        childStyle.fontSize === "12.5px" && childStyle.height === "28px" &&
        getComputedStyle(child.parentElement).borderInlineStartWidth === "0px" &&
        child.getBoundingClientRect().left + parseFloat(getComputedStyle(child).paddingInlineStart) -
          item.getBoundingClientRect().left === 9 &&
        getComputedStyle(current).backgroundColor === "rgb(235, 235, 238)" &&
        getComputedStyle(current.querySelector(".workspace-nav-item")).fontWeight === "500";
    });
    results.push("模型页默认收起、浅灰单一高亮、紧凑字号和间距");

    await eng.getByRole("button", exact("收起侧栏")).click();
    await layout(eng, 64);
    check(eng.url() === modelRoute.href, "收起保持模型单据和图版");
    await eng.reload();
    await layout(eng, 64);
    check(eng.url() === modelRoute.href, "刷新恢复图标栏和工程路由");
    const workbench = groupToggle(eng, "工作台");
    const workbenchUrl = new URL("?view=dashboard", modelRoute).href;
    await workbench.click();
    await layout(eng, expandedRailWidth);
    await verifyGroup(eng, "工作台", true);
    await selected(eng, "3D 模型配置");
    check(eng.url() === modelRoute.href && await model.isVisible(), "点击图标展开工作台入口，保持原工程");
    await workbench.click();
    await verifyGroup(eng, "工作台", false);
    await workbench.press("ArrowRight");
    const todo = groupLinks(eng, "工作台").and(nav(eng).getByRole("link", exact("技术待办")));
    await todo.and(eng.locator(":focus")).waitFor();
    await todo.press("Enter");
    await verifyDestination(eng, "?view=dashboard#engineering-tasks", "技术待办");
    await selected(eng, "技术待办");
    await eng.goBack();
    await eng.waitForURL(modelRoute.href);
    await selected(eng, "3D 模型配置");
    await eng.goForward();
    await selected(eng, "技术待办");
    const beforeTodoToggle = await viewState(eng);
    await workbench.click();
    await verifyGroup(eng, "工作台", false);
    await selected(eng, "工作台");
    await workbench.press("Space");
    await verifyGroup(eng, "工作台", true);
    await selected(eng, "技术待办");
    await sameView(eng, beforeTodoToggle, "工作台待办定位");
    await eng.getByRole("link", exact("NODO，返回工作台")).click();
    await eng.waitForURL(workbenchUrl);
    await selected(eng, "工作台");
    results.push("图标栏展开工作台并保留工程、子项跳转、浏览历史、待办选中态和品牌返回");

    const filteredHome = workbenchUrl + "&reviewStatus=working";
    await eng.goto(filteredHome);
    const working = eng.getByRole("main", exact("技术工作台")).getByRole("button", exact("处理中"));
    await working.waitFor();
    const beforeHomeToggle = await viewState(eng);
    await workbench.click();
    await verifyGroup(eng, "工作台", true);
    await selected(eng, "工作台");
    await workbench.press("Enter");
    await verifyGroup(eng, "工作台", false);
    await sameView(eng, beforeHomeToggle, "已筛选的工作台");
    check(await working.getAttribute("aria-pressed") === "true", "整行开合保留技术待办当前筛选");
    results.push("工作台整行与回车开合、保留本页筛选");

    const prices = groupToggle(eng, "价格库");
    await prices.click();
    await verifyGroup(eng, "价格库", true);
    await selected(eng, "工作台");
    await sameView(eng, beforeHomeToggle, "从工作台展开价格库");
    await prices.locator(".workspace-rail-chevron").click();
    await verifyGroup(eng, "价格库", false);
    await sameView(eng, beforeHomeToggle, "从工作台收起价格库");
    await prices.press("Enter");
    await verifyGroup(eng, "价格库", true);
    await groupLinks(eng, "价格库").and(nav(eng).getByRole("link", exact("喷涂价格"))).click();
    await verifyDestination(eng, "?view=prices&library=coating", "喷涂价格");
    await selected(eng, "喷涂价格");
    const beforeToggle = await viewState(eng);
    await prices.click();
    await verifyGroup(eng, "价格库", false);
    await prices.click();
    await verifyGroup(eng, "价格库", true);
    await selected(eng, "喷涂价格");
    await verifyDestination(eng, "?view=prices&library=coating", "喷涂价格");
    await sameView(eng, beforeToggle, "喷涂价格");
    results.push("价格库跨页整行和箭头原位开合，点喷涂才切换，开合保留子库和历史");

    await nav(eng).getByRole("link", exact("3D 模型配置")).click();
    await model.waitFor();
    await eng.keyboard.press("[");
    await layout(eng, 64);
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

    const toolbar = eng.getByRole("toolbar", exact("工作区快捷工具"));
    const notice = toolbar.getByRole("button", { name: /^通知(?:，|$)/ });
    const calendar = toolbar.getByRole("button", exact("会议日历"));
    const account = eng.getByRole("button", { name: /账号菜单.*技术岗/ });
    for (const tool of [notice, calendar, account]) {
      const box = await tool.boundingBox();
      check(box.width === 40 && box.height === 40 && box.x < 64 && box.y > 720, "图标栏左下三个点击区为 40 × 40");
    }
    check(await toolbar.getAttribute("aria-orientation") === "vertical", "Arc 工具组在图标栏为竖排");
    await calendar.press("ArrowDown");
    await notice.and(eng.locator(":focus")).waitFor();
    await notice.press("ArrowUp");
    await calendar.and(eng.locator(":focus")).waitFor();
    await eng.getByRole("button", exact("展开侧栏")).click();
    await layout(eng, expandedRailWidth);
    check(await toolbar.getAttribute("aria-orientation") === "vertical" &&
      await toolbar.locator("[data-fbg-item]").count() === 2, "展开态日历与通知是两个竖排按钮");
    const [entryBox, calendarBox, noticeBox, accountBox] = await Promise.all([
      primary(eng).first().boundingBox(), calendar.boundingBox(), notice.boundingBox(), account.boundingBox()
    ]);
    check([calendarBox, noticeBox].every(box => box.x === entryBox.x && box.width === entryBox.width && box.height === entryBox.height) &&
      calendarBox.y + calendarBox.height <= noticeBox.y && noticeBox.y + noticeBox.height <= accountBox.y &&
      accountBox.height === 40, "工具行与导航等宽等高，日历、通知、账号依次排列");
    const plainToolRows = await toolbar.evaluate(tray => {
      const row = document.querySelector(".workspace-nav-item");
      const rowStyle = getComputedStyle(row);
      const rowIcon = row.querySelector("svg").getBoundingClientRect();
      const rowText = row.querySelector(".workspace-nav-label").getBoundingClientRect();
      const trayStyle = getComputedStyle(tray);
      return trayStyle.backgroundColor === "rgba(0, 0, 0, 0)" && trayStyle.borderTopWidth === "0px" &&
        [...tray.querySelectorAll("[data-fbg-item]")].every((item, position) => {
          const expected = ["日历", "通知"][position];
          const icon = item.querySelector(".workspace-rail-tool-icon svg").getBoundingClientRect();
          const label = [...item.querySelectorAll("span")].find(span =>
            span.childElementCount === 0 && span.textContent === expected && getComputedStyle(span).visibility === "visible");
          const style = getComputedStyle(item);
          return style.fontSize === rowStyle.fontSize && style.fontWeight === rowStyle.fontWeight &&
            style.fontFamily === rowStyle.fontFamily && style.lineHeight === rowStyle.lineHeight &&
            style.backgroundColor === "rgba(0, 0, 0, 0)" && icon.width === rowIcon.width &&
            Math.abs(icon.left - rowIcon.left) < .5 && Math.abs(label.getBoundingClientRect().left - rowText.left) < .5;
        });
    });
    check(plainToolRows, "工具行透明底，字重、字号、图标大小和左对齐线与导航一致");
    check(await account.locator('[data-size="sm"]').evaluate(node => node.getBoundingClientRect().width === 24) &&
      await account.evaluate(node => getComputedStyle(node).fontSize === "13px"), "账号文字及 24 px 头像");

    async function hoverHighlight(button) {
      await button.hover();
      await eng.waitForFunction(label => {
        const tray = document.querySelector(".workspace-rail-shortcuts");
        const highlight = tray.firstElementChild;
        const active = tray.querySelector("button[data-active]");
        return active?.getAttribute("aria-label") === label && Number(getComputedStyle(highlight).opacity) > .8 &&
          Math.abs(highlight.getBoundingClientRect().left - active.getBoundingClientRect().left) < 2 &&
          Math.abs(highlight.getBoundingClientRect().top - active.getBoundingClientRect().top) < 2;
      }, await button.getAttribute("aria-label"));
    }
    await hoverHighlight(calendar);
    await hoverHighlight(notice);
    await calendar.press("ArrowDown");
    await notice.and(eng.locator(":focus")).waitFor();
    await notice.press("Home");
    await calendar.and(eng.locator(":focus")).waitFor();
    results.push("日历与通知两行对齐、无整块底色、单行滑动高亮和方向键");

    async function besideRail(panel) {
      await panel.waitFor();
      await panel.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => {}))));
      const box = await panel.boundingBox();
      check(box.x >= expandedRailWidth && box.x <= expandedRailWidth + 32 &&
        box.y >= 0 && box.x + box.width <= 1440 && box.y + box.height <= 900,
        "工具浮层在侧栏右边且完全可见 " + JSON.stringify(box));
    }
    await notice.click();
    const notices = eng.getByRole("dialog", exact("通知"));
    await besideRail(notices);
    await notice.click();
    await notices.waitFor({ state: "hidden" });
    await notice.and(eng.locator(":focus")).waitFor();
    await notice.press("Enter");
    await besideRail(notices);
    await notices.getByRole("button", exact("未读")).click();
    await notices.getByRole("button", exact("关闭通知")).click();
    await notices.waitFor({ state: "hidden" });
    await calendar.click();
    const meetings = eng.getByRole("dialog", exact("会议"));
    await meetings.waitFor();
    await eng.keyboard.press("Escape");
    await meetings.waitFor({ state: "hidden" });
    await calendar.and(eng.locator(":focus")).waitFor();
    await notice.click();
    await notices.waitFor();
    await account.click();
    const accountMenu = eng.getByRole("menu", { name: /账号菜单.*技术岗/ });
    await besideRail(accountMenu);
    await notices.waitFor({ state: "hidden" });
    await eng.keyboard.press("Escape");
    await accountMenu.waitFor({ state: "hidden" });
    await account.and(eng.locator(":focus")).waitFor();
    await account.click();
    const theme = eng.getByRole("group", exact("主题"));
    for (const [label, expected] of [["深色", "dark"], ["跟随系统", "light"], ["浅色", "light"]]) {
      const option = theme.getByRole("menuitemradio", exact(label));
      await option.click();
      await eng.waitForFunction(value => document.documentElement.dataset.theme === value, expected);
      check(await option.getAttribute("aria-checked") === "true", label + " 已选");
      if (expected === "dark") {
        const darkRail = await eng.evaluate(() => {
          const rail = document.querySelector("#workspace-sidebar");
          const caption = rail.querySelector(".workspace-rail-section-label");
          const active = rail.querySelector(".workspace-rail-module[data-current], .workspace-rail-child[aria-current=page]");
          const tools = rail.querySelector(".workspace-rail-shortcuts");
          return getComputedStyle(rail).backgroundColor === "rgb(32, 32, 36)" &&
            getComputedStyle(caption).color === "rgb(162, 163, 174)" &&
            getComputedStyle(active).backgroundColor === "rgb(56, 56, 64)" &&
            getComputedStyle(tools).backgroundColor === "rgba(0, 0, 0, 0)";
        });
        check(darkRail, "深色侧栏保留分组标签和选中态的层级");
      }
    }
    await eng.getByRole("menuitem", exact("个人资料")).click();
    await eng.getByRole("dialog", exact("个人资料")).getByText("技术岗", { exact: true }).waitFor();
    await eng.keyboard.press("Escape");
    results.push("右侧弹层互斥和返回焦点、日历及三种主题切换");

    await eng.setViewportSize({ width: 390, height: 760 });
    await eng.goto(workbenchUrl);
    await layout(eng, 64);
    const beforeNarrow = await viewState(eng);
    await prices.click();
    await layout(eng, expandedRailWidth, 64);
    await verifyGroup(eng, "价格库", true);
    await sameView(eng, beforeNarrow, "窄窗口从图标展开价格库");
    await prices.click();
    await verifyGroup(eng, "价格库", false);
    await prices.click();
    await verifyGroup(eng, "价格库", true);
    await groupLinks(eng, "价格库").and(nav(eng).getByRole("link", exact("包装价格"))).click();
    await verifyDestination(eng, "?view=prices&library=packaging", "包装价格");
    await layout(eng, 64);
    await eng.getByRole("button", exact("展开侧栏")).click();
    await search.click();
    await query.fill("技术待办");
    await query.press("Escape");
    await search.and(eng.locator(":focus")).waitFor();
    await eng.keyboard.press("Escape");
    await layout(eng, 64);
    await eng.getByRole("button", exact("展开侧栏")).click();
    await layout(eng, expandedRailWidth, 64);
    await notice.click();
    await notices.waitFor();
    check(await notices.evaluate(node => node.dataset.side === "top" && node.clientWidth > 300 &&
      node.scrollWidth <= node.clientWidth + 1), "窄屏通知向上展开，内容不被挤压");
    await eng.keyboard.press("Escape");
    await notices.waitFor({ state: "hidden" });
    await notice.and(eng.locator(":focus")).waitFor();
    await eng.keyboard.press("Escape");
    await layout(eng, 64);
    check(await eng.evaluate(() => document.documentElement.scrollWidth === innerWidth), "窄屏无横向溢出");
    results.push("390 px 浮层展开、选择后自动收回及两层 Esc");

    const badgeTab = await context.newPage();
    badgeTab.on("pageerror", error => errors.push(error.message));
    await badgeTab.route(url => url.origin === start.origin && url.pathname === start.pathname, async route => {
      const response = await route.fetch();
      const html = await response.text();
      const original = "notifications: getWorkspaceNotifications(homeTasks),";
      check(html.includes(original), "定位到通知测试入口");
      const item = { id: "sidebar-qa-unread", title: "待核对图纸", time: "刚刚", read: false };
      await route.fulfill({ response, body: html.replace(original, "notifications: " + JSON.stringify([item]) + ",") });
    });
    await badgeTab.goto(workbenchUrl);
    const badgeToolbar = badgeTab.getByRole("toolbar", exact("工作区快捷工具"));
    check(await badgeToolbar.locator(".workspace-rail-unread").textContent() === "1", "未读角标附于官方按钮");
    await badgeToolbar.getByRole("button", exact("通知，1 条未读")).click();
    await badgeTab.getByRole("button", exact("全部标为已读")).click();
    await badgeToolbar.getByRole("button", exact("通知")).waitFor();
    check(await badgeToolbar.locator(".workspace-rail-unread").count() === 0, "已读自动清除角标");
    await badgeTab.reload();
    await badgeToolbar.getByRole("button", exact("通知")).waitFor();
    check(await badgeToolbar.locator(".workspace-rail-unread").count() === 0, "刷新保留已读状态");
    results.push("通知角标、已读更新和刷新持久化");

    check(errors.length === 0, errors.join("\n"));
    check(apiWrites.length === 0, "导航验证应为只读");
    return results;
  } finally {
    await context.close();
  }
}

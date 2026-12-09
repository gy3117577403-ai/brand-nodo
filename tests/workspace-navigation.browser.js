// Run from a Playwright CLI tab on the local workbench.
async page => {
  const context = await page.context().browser().newContext({
    viewport: { width: 1440, height: 900 }, locale: "zh-CN", timezoneId: "Asia/Shanghai", colorScheme: "light"
  });
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const checks = [];
  const errors = [];
  try {
    const tab = await context.newPage();
    tab.setDefaultTimeout(5500);
    tab.on("pageerror", error => errors.push(error.message));
    const dashboard = new URL("?view=dashboard", page.url()).href;
    await tab.goto(dashboard);

    const nav = tab.getByRole("navigation", { name: "工作台模块" });
    const desktop = nav.locator(".workspace-nav-top");
    const home = desktop.getByRole("link", { name: "工作台", exact: true });
    const sales = desktop.getByRole("link", { name: "销售报价", exact: true });
    const search = nav.getByRole("button", { name: "导航搜索", exact: true });
    const shell = nav.locator(".workspace-nav-shell");
    const geometry = () => tab.evaluate(() => {
      const read = selector => {
        const { x, y, width, height, right } = document.querySelector(selector).getBoundingClientRect();
        return { x, y, width, height, right };
      };
      return {
        viewport: innerWidth, header: read(".workspace-topbar"),
        brand: read(".workspace-brand"), actions: read(".workspace-header-actions"),
        nav: read(".workspace-nav-frame"), shell: read(".workspace-nav-shell")
      };
    });
    function sameAnchors(before, after) {
      return ["brand", "actions"].every(name =>
        ["x", "y", "width", "height"].every(key => Math.abs(before[name][key] - after[name][key]) < .2)) &&
        before.header.height === after.header.height;
    }
    function openBetweenAnchors(layout) {
      return layout.shell.x >= layout.brand.right + 7 &&
        layout.shell.right <= layout.actions.x - 7 &&
        Math.abs(layout.shell.x + layout.shell.width / 2 - layout.viewport / 2) < 1;
    }

    await search.waitFor();
    const closed = await geometry();
    assert(closed.header.height === 52 && closed.nav.width === 582 && closed.nav.height === 42 &&
      closed.shell.width === 582 && closed.shell.height === 42, "桌面规格");
    assert(await desktop.getByRole("link").evaluateAll(links => links.length === 6 && links.every(link => {
      const label = link.querySelector(".workspace-nav-label").getBoundingClientRect();
      const frame = link.getBoundingClientRect();
      return getComputedStyle(link).fontSize === "15px" && label.left >= frame.left && label.right <= frame.right;
    })), "六项的 15 px 文字完整显示");
    assert(await search.evaluate(button => {
      const box = button.getBoundingClientRect();
      return box.width === 36 && box.height === 36 && button.querySelector("svg").getBoundingClientRect().width === 18 &&
        getComputedStyle(button, "::before").width === "1px";
    }), "独立的搜索点击区、图标与隔线");
    assert(await home.evaluate(link => getComputedStyle(link).fontWeight === "700" &&
      getComputedStyle(link.parentElement).backgroundColor === "rgb(220, 238, 229)"), "当前页使用浅绿和粗体");
    checks.push("582×42 导航、52 顶栏、15 px 字体与独立搜索");

    const modules = [
      ["工作台", "dashboard", [
        ["我的待办", "?view=dashboard#home-workbench-todos"]
      ]],
      ["销售报价", "sales", [
        ["全部报价", "?role=sales&queue=all"], ["需我处理", "?role=sales&queue=mine"],
        ["待内部处理", "?role=sales&queue=internal"], ["客户跟进", "?role=sales&queue=followup"],
        ["客户管理", "?role=sales&view=customers"]
      ]],
      ["订单管理", "all", [
        ["全部项目", "?scope=all"], ["我的项目", "?scope=mine"], ["需要关注", "?scope=attention"]
      ]],
      ["价格库", "prices", [
        ["附件库", "?view=prices&library=accessory"], ["辅料库", "?view=prices&library=auxiliary"],
        ["板料价格", "?view=prices&library=sheet"], ["喷涂价格", "?view=prices&library=coating"],
        ["包装价格", "?view=prices&library=packaging"]
      ]],
      ["技术任务", "eng", [
        ["全部任务", "?role=eng&scope=all"], ["可领取", "?role=eng&status=claim"],
        ["处理中", "?role=eng&status=technical"], ["已完成", "?role=eng&status=closed"]
      ]],
      ["采购跟进", "buy", [
        ["采购总览", "?role=buy&scope=all"], ["待下单", "?role=buy&status=order"], ["跟进交期", "?role=buy&status=follow"]
      ]]
    ];
    const viewNames = [...new Set(modules.flatMap(([, , entries]) => entries.map(([label]) => label)))];
    const exact = name => ({ name, exact: true });
    const searchInput = nav.getByRole("combobox", exact("搜索视图"));
    function panelFor(label) { return nav.getByRole("region", exact(label)); }
    async function checkEntries(panel, entries) {
      const links = panel.getByRole("link");
      await links.first().waitFor();
      assert(JSON.stringify(await links.allTextContents()) === JSON.stringify(entries.map(([label]) => label)), "视图名称与顺序");
      for (const [label, route] of entries) {
        const href = await panel.getByRole("link", exact(label)).getAttribute("href");
        assert(href === new URL(route, dashboard).href, "固定视图目标 " + label);
      }
    }
    async function verifyDestination(route) {
      const target = new URL(route, dashboard);
      await tab.waitForURL(target.href);
      const query = target.searchParams;
      if (target.hash) {
        await tab.locator("#home-todo-title:focus").waitFor();
        assert(await tab.locator("#home-workbench-todos").evaluate(node => {
          const scroller = node.closest(".home-workbench-scroll");
          const offset = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
          return scroller.scrollTop > 0 && offset >= 0 && offset < 24;
        }), "我的待办锚点与实际滚动位置");
      } else if (query.get("view") === "customers") {
        await tab.getByRole("main", exact("客户管理")).getByRole("heading", exact("客户管理")).waitFor();
      } else if (query.get("view") === "prices") {
        const entry = modules.find(([, key]) => key === "prices")[2].find(([, href]) => href === route);
        await tab.locator("#price-library").getByRole("tab", exact(entry[0])).and(tab.locator('[aria-selected="true"]')).waitFor();
      } else if (query.has("queue")) {
        await tab.locator('#sales-workbench:not([hidden]) .sales-filters [data-value="' + query.get("queue") + '"][aria-pressed="true"]').waitFor();
      } else {
        await tab.locator("#project-workbench:not([hidden])").waitFor();
        assert(await tab.locator("#filter-role").inputValue() === (query.get("role") || "all"), "岗位视图 " + route);
        const status = query.get("status") || "all";
        assert(await tab.locator("#filter-status").inputValue() === status, "工序筛选 " + route);
        await tab.locator('#project-scope [data-value="' + (query.get("scope") || "all") + '"][aria-pressed="true"]').waitFor();
      }
    }

    for (const [label, key, entries] of modules) {
      await desktop.getByRole("link", exact(label)).hover();
      const panel = panelFor(label).locator('[data-module-preview="' + key + '"]');
      await checkEntries(panel, entries);
      await tab.waitForFunction(goal => Math.abs(document.querySelector(".workspace-nav-shell").getBoundingClientRect().height - goal) < 1,
        56 + 44 * Math.ceil(entries.length / 2));
      assert((await geometry()).shell.width === 582 && sameAnchors(closed, await geometry()), "只向下展开，品牌与右侧入口固定");
      assert(await panel.getByRole("link").evaluateAll(links => {
        const boxes = links.map(link => link.getBoundingClientRect());
        const aligned = boxes.length === 1
          ? Math.abs(boxes[0].width - links[0].closest("ul").getBoundingClientRect().width) < .25
          : Math.abs(boxes[0].top - boxes[1].top) < .25 && boxes[0].right < boxes[1].left;
        return aligned &&
          links.every((link, i) => Math.abs(boxes[i].height - 40) < .25 && getComputedStyle(link).fontSize === "15px" &&
            Math.abs(link.querySelector("svg").getBoundingClientRect().width - 16) < .25) &&
          (boxes.length < 3 || Math.abs(boxes[2].top - boxes[0].top - 44) < .25);
      }), "视图入口宽度与行高 " + label);
    }
    await tab.mouse.move(10, 73);
    await shell.locator("xpath=self::*[not(@data-expanded)]").waitFor();
    assert(sameAnchors(closed, await geometry()), "收起时两侧位置固定");
    checks.push("六组单行入口、展开高度和悬停切换");

    for (const [module, , entries] of modules) {
      for (const [name, route] of entries) {
        await desktop.getByRole("link", exact(module)).press("ArrowDown");
        await panelFor(module).getByRole("link", exact(name)).click();
        await verifyDestination(route);
        await desktop.getByRole("link", exact(module)).press("ArrowDown");
        await panelFor(module).getByRole("link", exact(name)).and(tab.locator('[aria-current="page"]')).waitFor();
        await tab.keyboard.press("Escape");
      }
    }
    await tab.goBack();
    await verifyDestination("?role=buy&status=order");
    checks.push("全部视图的真实页面、实际筛选、选中态和历史后退");

    await sales.press("ArrowDown");
    const focused = name => panelFor("销售报价").getByRole("link", exact(name)).and(tab.locator(":focus")).waitFor();
    await focused("全部报价");
    await tab.keyboard.press("ArrowRight");
    await focused("需我处理");
    await tab.keyboard.press("ArrowDown");
    await focused("客户跟进");
    await tab.keyboard.press("ArrowLeft");
    await tab.keyboard.press("ArrowDown");
    await focused("客户管理");
    await tab.keyboard.press("Home");
    await focused("全部报价");
    await tab.keyboard.press("ArrowUp");
    await sales.and(tab.locator(":focus")).waitFor();
    await tab.keyboard.press("Escape");
    await search.click();
    await searchInput.waitFor();
    let results = nav.getByRole("option");
    assert(await results.count() === viewNames.length, "搜索合并同一目标");
    assert(sameAnchors(closed, await geometry()), "搜索不移动顶栏");
    for (const text of ["AE-202", "PRJ-0012", "林予安"]) {
      await searchInput.fill(text);
      await nav.getByText("未找到匹配的视图", { exact: true }).waitFor();
      assert(await results.count() === 0, "业务数据不进入导航搜索");
    }
    await searchInput.fill("我的项目");
    assert(await results.count() === 1 && await results.locator(".workspace-nav-search-group").textContent() === "订单管理", "我的项目归属订单管理");
    await searchInput.fill("项目");
    assert(await results.count() === 2, "按视图名称匹配");
    await searchInput.fill("待内部");
    await searchInput.press("Enter");
    await verifyDestination("?role=sales&queue=internal");
    await search.and(tab.locator(":focus")).waitFor();
    await sales.press("ArrowDown");
    await panelFor("销售报价").getByRole("link", exact("需我处理")).click();
    await sales.press("ArrowDown");
    await panelFor("销售报价").getByRole("link", exact("需我处理")).and(tab.locator('[aria-current="page"]')).waitFor();
    await tab.keyboard.press("Escape");
    await search.click();
    await searchInput.press("Escape");
    await search.and(tab.locator(":focus")).waitFor();
    checks.push("方向键、焦点返回、搜索去重和按名称跳转");

    await tab.goto(new URL("?role=sales&quote=S00043", dashboard).href);
    await tab.locator("#sales-rows").getByRole("link", { name: "S00043", exact: true }).click();
    const sheet = tab.locator("#sales-record");
    await sheet.locator("[data-sales-dispatch]").click();
    await sheet.getByText(/已登记发出/).first().waitFor();
    await tab.keyboard.press("Escape");
    await tab.locator("#sales-create-quote").click();
    const form = tab.locator("#sales-create-dialog");
    await form.getByRole("button", exact("新建客户")).click();
    await form.getByLabel("客户全称").fill("青屿器件" + Date.now().toString().slice(-6));
    await form.getByRole("button", exact("建档并选用")).click();
    await form.getByRole("button", exact("建档并选用")).waitFor({state:"detached"});
    await form.getByLabel("产品或零件名称").fill("装配支架询价");
    await form.getByRole("button", exact("创建草稿")).click();
    await tab.locator('#sales-rows [data-quote="S00044"]').waitFor();
    await sales.press("ArrowDown");
    await checkEntries(panelFor("销售报价"), modules[2][2]);
    await tab.keyboard.press("Escape");
    await search.click();
    await searchInput.fill("装配支架询价");
    await nav.getByText("未找到匹配的视图").waitFor();
    await searchInput.press("Escape");
    checks.push("隔离会话中登记发出、新建草稿后菜单与搜索仍只列视图");

    await tab.goto(dashboard);
    await search.waitFor();
    for (const width of [320,540,767,768,900,990,991,1024,1280,1655]) {
      await tab.setViewportSize({ width, height: 900 });
      const expected = width > 990 ? 582 : 188;
      await tab.waitForFunction(value => Math.abs(document.querySelector(".workspace-nav-shell").getBoundingClientRect().width - value) < 1, expected);
      const layout = await geometry();
      assert(Math.abs(layout.nav.x + layout.nav.width / 2 - width / 2) < 1 &&
        (width < 768 || (layout.header.height === 52 && layout.nav.right <= layout.actions.x)), width + " px 顶栏布局");
    }
    await tab.setViewportSize({ width: 991, height: 460 });
    await sales.press("ArrowDown");
    await panelFor("销售报价").getByRole("link", exact("客户跟进")).waitFor();
    assert(openBetweenAnchors(await geometry()), "窄桌面面板避开两侧入口");
    await tab.keyboard.press("Escape");
    await tab.setViewportSize({ width: 390, height: 754 });
    await nav.getByRole("button", { name: /切换模块/ }).click();
    const mobile = nav.locator(".workspace-nav-menu");
    await mobile.getByRole("button", exact("查看工作台视图")).click();
    await checkEntries(mobile.locator(".workspace-nav-mobile-groups"), modules[0][2]);
    await mobile.getByRole("link", exact("我的待办")).click();
    await verifyDestination("?view=dashboard#home-workbench-todos");
    await nav.getByRole("button", { name: /切换模块/ }).click();
    await mobile.getByRole("button", exact("查看采购跟进视图")).click();
    await checkEntries(mobile.locator(".workspace-nav-mobile-groups"), modules.find(([, key]) => key === "buy")[2]);
    await mobile.getByRole("link", exact("待下单")).click();
    await verifyDestination("?role=buy&status=order");
    await search.click();
    await searchInput.fill("我的待办");
    await nav.getByRole("option").click();
    await verifyDestination("?view=dashboard#home-workbench-todos");
    checks.push("10 种窗口尺寸、窄屏视图菜单与搜索");

    // Replace only the isolated browser's two input collections before startup.
    const vacant = await context.newPage();
    vacant.on("pageerror", error => errors.push(error.message));
    async function emptyCollection(route, source, replacement) {
      const response = await route.fetch();
      const original = await response.text();
      assert(source.test(original), "空数据样本命中真实输入");
      await route.fulfill({ response, body: original.replace(source, replacement) });
    }
    await vacant.route(/\/project-workbench\.html(?:\?|$)/, route => emptyCollection(route,
      /const sampleProjects = \[[\s\S]*?\n    \];/, "const sampleProjects = [];"));
    await vacant.route(/\/workbench-sales\.js(?:\?|$)/, route => emptyCollection(route,
      /const quotes = \[[\s\S]*?\n  \];/, "const quotes = [];"));
    await vacant.goto(dashboard);
    await vacant.locator("#home-todo-table").waitFor();
    assert(await vacant.locator("#home-todo-table [data-task-id]").count() === 0, "空项目与空报价确实没有待办");
    for (const [name, key, entries] of modules) {
      await vacant.locator(".workspace-nav-top").getByRole("link", exact(name)).press("ArrowDown");
      await checkEntries(vacant.locator('[data-module-preview="' + key + '"]'), entries);
      await vacant.keyboard.press("Escape");
    }
    await vacant.getByRole("button", exact("导航搜索")).click();
    assert(await vacant.getByRole("option").count() === viewNames.length, "空项目与空报价仍能搜索完整视图");
    await vacant.close();
    assert(errors.length === 0, errors.join("\n"));
    checks.push("项目、报价和待办清空的隔离页面仍显示全部视图");
    return checks;
  } finally {
    await context.close();
  }
}

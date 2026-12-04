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
    const projects = desktop.getByRole("link", { name: "订单管理", exact: true });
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
        actionsRow: read(".workspace-actions-row"), main: read("#home-workbench"),
        nav: read(".workspace-nav-frame"), shell: read(".workspace-nav-shell")
      };
    });
    function sameAnchors(before, after) {
      return ["brand", "actions"].every(name =>
        ["x", "y", "width", "height"].every(key => Math.abs(before[name][key] - after[name][key]) < .2)) &&
        before.header.height === after.header.height;
    }
    function openWithinHeader(layout) {
      return layout.shell.x >= layout.brand.right + 7 &&
        layout.shell.right <= layout.viewport - 15 &&
        Math.abs(layout.shell.x + layout.shell.width / 2 - layout.viewport / 2) < 1;
    }

    function actionsBelowDivider(layout) {
      const bottom = bounds => bounds.y + bounds.height;
      return Math.abs(layout.actionsRow.y - bottom(layout.header)) < 1 &&
        layout.actions.y > layout.actionsRow.y && layout.actions.right === layout.actionsRow.right &&
        Math.abs(layout.main.y - bottom(layout.actionsRow)) < 1;
    }

    await search.waitFor();
    const moduleOrder = ["工作台", "销售报价", "订单管理", "技术任务", "采购跟进"].join("/");
    assert((await desktop.getByRole("link").allTextContents()).join("/") === moduleOrder, "桌面导航中销售报价位于订单管理前");
    const closed = await geometry();
    assert(closed.header.height === 52 && closed.nav.width === 500 && closed.nav.height === 42 &&
      closed.shell.width === 500 && closed.shell.height === 42, "桌面规格");
    assert(actionsBelowDivider(closed), "日历、通知和账号位于导航分隔线下方，主内容接在操作行之后");
    assert(await desktop.getByRole("link").evaluateAll(links => links.length === 5 && links.every(link => {
      const label = link.querySelector(".workspace-nav-label").getBoundingClientRect();
      const frame = link.getBoundingClientRect();
      return getComputedStyle(link).fontSize === "15px" && label.left >= frame.left && label.right <= frame.right;
    })), "五项的 15 px 文字完整显示");
    assert(await search.evaluate(button => {
      const box = button.getBoundingClientRect();
      return box.width === 36 && box.height === 36 && button.querySelector("svg").getBoundingClientRect().width === 18 &&
        getComputedStyle(button, "::before").width === "1px";
    }), "独立的搜索点击区、图标与隔线");
    assert(await home.evaluate(link => getComputedStyle(link).fontWeight === "700" &&
      getComputedStyle(link.parentElement).backgroundColor === "rgb(240, 236, 247)"), "当前页使用浅紫和粗体");
    checks.push("500×42 导航、52 顶栏、15 px 字体与独立搜索");

    await sales.hover();
    const salesPanel = nav.getByRole("region", { name: "销售报价", exact: true });
    await salesPanel.waitFor();
    const salesContent = salesPanel.locator('[data-module-preview="sales"]');
    const salesEntries = salesContent.locator(".workspace-nav-group .workspace-nav-destination");
    const feature = salesContent.locator(".workspace-nav-feature");
    assert(await salesContent.locator(".workspace-nav-group").count() === 2 &&
      await salesEntries.evaluateAll(links => links.length > 0 && links.every(link => {
        const description = link.querySelector("small");
        return getComputedStyle(link).fontSize === "15px" && Math.abs(link.getBoundingClientRect().height - 48) < 1 &&
          (!description || getComputedStyle(description).fontSize === "13px") &&
          link.querySelector("svg").getBoundingClientRect().width === 18;
      })), "销售展开入口的 15 / 13 px 字体和 48 px 行高");
    assert(await salesContent.locator(".workspace-nav-module-layout").evaluate(element => {
      const left = element.querySelector(".workspace-nav-groups").getBoundingClientRect();
      const right = element.querySelector(".workspace-nav-feature").getBoundingClientRect();
      return Math.abs(right.left - left.right - 16) < 1 && Math.abs(right.top - left.top) < 1;
    }), "展开的分组与重点卡片顶部对齐并间隔 16 px");
    assert(await feature.evaluate(element => {
      const heading = element.querySelector("h2");
      const amount = element.querySelector(".workspace-nav-feature-facts > [data-primary]");
      const value = amount.querySelector("dd");
      const style = getComputedStyle(amount);
      return heading.textContent.includes("AE-202") && getComputedStyle(heading).fontSize === "20px" &&
        getComputedStyle(heading).fontWeight === "700" && value.textContent === "¥42,880.00" &&
        getComputedStyle(value).fontSize === "20px" && getComputedStyle(value).fontWeight === "700" &&
        style.gridColumnStart === "1" && style.gridColumnEnd === "-1";
    }), "AE-202 标题和单独一行的金额均为 20 px 加粗");
    assert(new URL(await feature.getAttribute("href"), dashboard).searchParams.get("quote") === "S00043", "重点卡片指向对应报价原单");
    checks.push("展开两栏、左侧分组字号与 AE-202 独立金额");

    assert(await sales.evaluate(link => getComputedStyle(link.parentElement.querySelector(".workspace-nav-indicator")).backgroundColor === "rgb(241, 243, 245)") &&
      await home.evaluate(link => link.getAttribute("aria-current") === "page" &&
        getComputedStyle(link).color === "rgb(101, 83, 137)" &&
        getComputedStyle(link.parentElement).backgroundColor === "rgb(240, 236, 247)"), "灰色悬停与灰紫当前页分别显示");
    assert(sameAnchors(closed, await geometry()), "展开时两侧位置稳定");
    await projects.hover();
    await nav.getByRole("region", { name: "订单管理", exact: true }).waitFor();
    assert(sameAnchors(closed, await geometry()), "换组时两侧位置稳定");
    await tab.mouse.move(10, 73);
    await shell.locator("xpath=self::*[not(@data-expanded)]").waitFor();
    assert(sameAnchors(closed, await geometry()), "收起时两侧位置稳定");
    checks.push("浅灰悬停与当前页浅紫、展开换组和收起位置");

    await projects.press("ArrowDown");
    await nav.getByRole("region", { name: "订单管理", exact: true }).waitFor();
    await tab.waitForFunction(() => !!document.activeElement?.closest(".workspace-nav-panel"));
    await tab.keyboard.press("Escape");
    await projects.and(tab.locator(":focus")).waitFor();
    await search.click();
    const searchInput = nav.getByRole("combobox", { name: "搜索模块、项目和报价" });
    await searchInput.fill("AE-202");
    await nav.getByRole("option").first().waitFor();
    assert(sameAnchors(closed, await geometry()), "打开搜索时两侧位置稳定");
    await tab.keyboard.press("Escape");
    await search.and(tab.locator(":focus")).waitFor();
    assert(sameAnchors(closed, await geometry()), "关闭搜索时两侧位置稳定");
    await sales.click();
    await tab.waitForURL(/role=sales/);
    await sales.and(desktop.locator('[aria-current="page"]')).waitFor();
    await sales.press("ArrowDown");
    await feature.waitFor();
    await feature.click();
    await tab.waitForURL(url => url.searchParams.get("quote") === "S00043");
    await projects.click();
    await tab.getByRole("heading", { name: "订单管理", exact: true }).waitFor();
    assert(await tab.title() === "订单管理 · NODO" && !new URL(tab.url()).searchParams.has("quote"), "订单管理保留原列表地址");
    checks.push("键盘展开与焦点返回、搜索结果、模块页面及报价原单跳转");

    await tab.goto(dashboard);
    await search.waitFor();
    await tab.setViewportSize({ width: 1440, height: 460 });
    await sales.press("ArrowDown");
    await salesEntries.first().and(tab.locator(":focus")).waitFor();
    const entryCount = await salesEntries.count();
    for (let index = 1; index < entryCount; index++) await tab.keyboard.press("ArrowDown");
    const lastEntry = salesEntries.last();
    await lastEntry.and(tab.locator(":focus")).waitFor();
    assert(await lastEntry.evaluate(element => {
      const scroller = element.closest(".workspace-nav-preview-scroll");
      const entry = element.getBoundingClientRect();
      const frame = scroller.getBoundingClientRect();
      return scroller.scrollTop > 0 && entry.top >= frame.top - 1 && entry.bottom <= frame.bottom + 1 &&
        frame.bottom <= innerHeight;
    }), "短窗口下方向键能在展开面板内滚到最后一个入口");
    await tab.keyboard.press("Escape");
    await sales.and(tab.locator(":focus")).waitFor();
    checks.push("短窗口内滚动与键盘最后一条可见");

    for (const width of [320,540,767,768,900,920,921,1024,1280,1655]) {
      await tab.setViewportSize({ width, height: 900 });
      const expectedWidth = width > 920 ? 500 : 188;
      await tab.waitForFunction(value => document.querySelector(".workspace-nav-frame").offsetWidth === value, expectedWidth);
      const layout = await geometry();
      assert(layout.shell.width + 1 >= layout.nav.width &&
        Math.abs(layout.nav.x + layout.nav.width / 2 - width / 2) < 1 &&
        (width < 768 || layout.header.height === 52) && actionsBelowDivider(layout), width + " px 顶栏布局");
    }

    await tab.setViewportSize({ width: 921, height: 900 });
    const narrowDesktop = await geometry();
    await sales.hover();
    await nav.getByRole("region", { name: "销售报价", exact: true }).waitFor();
    await tab.waitForFunction(() => document.querySelector(".workspace-nav-shell").getBoundingClientRect().width > 501);
    assert(openWithinHeader(await geometry()) && sameAnchors(narrowDesktop, await geometry()), "窄桌面展开保持居中并留出标志空间");
    await tab.mouse.move(10, 73);
    await shell.locator("xpath=self::*[not(@data-expanded)]").waitFor();

    await tab.setViewportSize({ width: 900, height: 900 });
    const compactMenu = nav.getByRole("button", { name: /切换模块，当前为工作台/ });
    await compactMenu.click();
    assert((await nav.locator(".workspace-nav-menu").getByRole("link").allTextContents()).join("/") === moduleOrder,
      "窄窗折叠菜单沿用新的模块顺序");
    await tab.keyboard.press("Escape");
    const compact = await geometry();
    await search.click();
    await searchInput.waitFor();
    assert(openWithinHeader(await geometry()) && sameAnchors(compact, await geometry()), "折叠模式搜索保持居中并留出标志空间");
    await tab.keyboard.press("Escape");
    assert(errors.length === 0, errors.join("\n"));
    checks.push("10 种窗口、窄桌面展开边界和折叠菜单");
    return checks;
  } finally {
    await context.close();
  }
}

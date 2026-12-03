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
    const projects = desktop.getByRole("link", { name: "项目列表", exact: true });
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
    assert(closed.header.height === 52 && closed.nav.width === 500 && closed.nav.height === 42 &&
      closed.shell.width === 500 && closed.shell.height === 42, "桌面规格");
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
      getComputedStyle(link.parentElement).backgroundColor === "rgb(220, 238, 229)"), "当前页使用浅绿和粗体");
    checks.push("500×42 导航、52 顶栏、15 px 字体与独立搜索");

    await sales.hover();
    await nav.getByRole("region", { name: "销售报价", exact: true }).waitFor();
    assert(await sales.evaluate(link => getComputedStyle(link.parentElement.querySelector(".workspace-nav-indicator")).backgroundColor === "rgb(241, 243, 242)") &&
      await home.evaluate(link => link.getAttribute("aria-current") === "page" &&
        getComputedStyle(link).color === "rgb(24, 83, 62)" &&
        getComputedStyle(link.parentElement).backgroundColor === "rgb(220, 238, 229)"), "灰色悬停与深绿当前页分别显示");
    assert(sameAnchors(closed, await geometry()), "展开时两侧位置稳定");
    await projects.hover();
    await nav.getByRole("region", { name: "项目列表", exact: true }).waitFor();
    assert(sameAnchors(closed, await geometry()), "换组时两侧位置稳定");
    await tab.mouse.move(10, 73);
    await shell.locator("xpath=self::*[not(@data-expanded)]").waitFor();
    assert(sameAnchors(closed, await geometry()), "收起时两侧位置稳定");
    checks.push("浅灰悬停与当前页浅绿、展开换组和收起位置");

    await projects.press("ArrowDown");
    await nav.getByRole("region", { name: "项目列表", exact: true }).waitFor();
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
    checks.push("键盘展开与焦点返回、搜索结果、模块页面跳转");

    await tab.goto(dashboard);
    await search.waitFor();
    for (const width of [320,540,767,768,900,920,921,1024,1280,1655]) {
      await tab.setViewportSize({ width, height: 900 });
      const expectedWidth = width > 920 ? 500 : 188;
      await tab.waitForFunction(value => document.querySelector(".workspace-nav-frame").offsetWidth === value, expectedWidth);
      const layout = await geometry();
      assert(layout.shell.width + 1 >= layout.nav.width &&
        Math.abs(layout.nav.x + layout.nav.width / 2 - width / 2) < 1 &&
        (width < 768 || (layout.header.height === 52 && layout.nav.right <= layout.actions.x)), width + " px 顶栏布局");
    }

    await tab.setViewportSize({ width: 921, height: 900 });
    const narrowDesktop = await geometry();
    await sales.hover();
    await nav.getByRole("region", { name: "销售报价", exact: true }).waitFor();
    await tab.waitForFunction(() => document.querySelector(".workspace-nav-shell").getBoundingClientRect().width > 501);
    assert(openBetweenAnchors(await geometry()) && sameAnchors(narrowDesktop, await geometry()), "窄桌面展开留出两侧空间");
    await tab.mouse.move(10, 73);
    await shell.locator("xpath=self::*[not(@data-expanded)]").waitFor();

    await tab.setViewportSize({ width: 900, height: 900 });
    const compactMenu = nav.getByRole("button", { name: /切换模块，当前为工作台/ });
    await compactMenu.click();
    assert(await nav.locator(".workspace-nav-menu").getByRole("link").count() === 5, "窄窗折叠菜单可选择五项");
    await tab.keyboard.press("Escape");
    const compact = await geometry();
    await search.click();
    await searchInput.waitFor();
    assert(openBetweenAnchors(await geometry()) && sameAnchors(compact, await geometry()), "折叠模式搜索仍与两侧分开");
    await tab.keyboard.press("Escape");
    assert(errors.length === 0, errors.join("\n"));
    checks.push("10 种窗口、窄桌面展开边界和折叠菜单");
    return checks;
  } finally {
    await context.close();
  }
}

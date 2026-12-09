// Use an engineering preview with the catalog and mesh assets configured.
async page => {
  const origin = new URL(page.url());
  const salesPort = origin.searchParams.get("salesPort") ?? "53257";
  const salesOrigin = "http://127.0.0.1:" + salesPort;
  const browser = page.context().browser();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, locale: "zh-CN", reducedMotion: "reduce"
  });
  const exact = name => ({ name, exact: true });
  const checks = [];
  const errors = [];
  const writes = [];
  const assert = (actual, message) => { if (!actual) throw new Error(message); };
  const observe = async () => {
    const tab = await context.newPage();
    tab.setDefaultTimeout(6500);
    tab.on("pageerror", error => errors.push(error.message));
    tab.on("request", request => {
      if (new URL(request.url()).pathname.startsWith("/api/") && !["GET", "HEAD"].includes(request.method())) {
        writes.push(request.method());
      }
    });
    return tab;
  };
  const primaryLinks = tab => tab.getByRole("navigation", exact("工作台模块"))
    .locator(".workspace-nav-top").getByRole("link");
  const waitForLinks = (tab, links) => tab.waitForFunction(expected => JSON.stringify(
    [...document.querySelectorAll("#workspace-navigation .workspace-nav-top a")].map(link => link.textContent.trim())
  ) === JSON.stringify(expected), links);

  try {
    const engineering = await observe();
    await engineering.goto(origin.origin + "/");
    await engineering.getByRole("main", exact("技术工作台")).waitFor();
    const menu = ["工作台", "3D 模型配置", "价格库"];
    await waitForLinks(engineering, menu);
    const nav = engineering.getByRole("navigation", exact("工作台模块"));
    const home = engineering.getByRole("main", exact("技术工作台"));
    await home.getByText("暂无待接收任务", { exact: true }).waitFor();
    assert(await engineering.title() === "技术工作台 · NODO"
      && await engineering.getByRole("button", { name: /账号菜单.*技术岗/ }).count() === 1,
      "服务端技术岗预览打开自己的首页和岗位菜单");
    await engineering.screenshot({ path: "output/playwright/engineering-workspace-home.png", animations: "disabled" });

    for (const label of ["处理中", "待补资料", "待接收"]) {
      const filter = home.getByRole("button", exact(label));
      await filter.click();
      await home.getByText("暂无" + label + "任务", { exact: true }).waitFor();
      assert(await filter.getAttribute("aria-pressed") === "true", "技术待办状态 " + label);
    }
    await home.getByRole("button", exact("办理记录")).click();
    await home.getByText("暂无办理记录", { exact: true }).waitFor();
    await home.getByRole("button", exact("返回待办")).click();
    await home.getByRole("heading", exact("技术待办")).waitFor();
    checks.push("技术默认首页、三项导航、三种待办状态及办理记录空列表");

    await primaryLinks(engineering).filter({ hasText: "3D 模型配置" }).click();
    const models = engineering.getByRole("main", exact("3D 模型配置"));
    await models.getByRole("heading", exact("工程配置")).waitFor();
    await models.getByText(/^暂无可打开的工程。/).waitFor();
    await models.getByRole("link", exact("返回技术待办")).waitFor();
    await engineering.screenshot({ path: "output/playwright/engineering-model-configuration.png", animations: "disabled" });
    await models.getByRole("link", { name: /^查看价格库模型/ }).click();
    const priceLibrary = engineering.getByRole("main", exact("价格库"));
    await priceLibrary.getByRole("tab", exact("附件库")).waitFor();
    const mesh = engineering.waitForResponse(response => response.ok() &&
      /\/api\/price-library\/asset\/.+\/mesh$/.test(new URL(response.url()).pathname));
    await priceLibrary.getByRole("button", { name: /^查看 A3 资料盒/ }).first().click();
    const canvas = engineering.locator(".price-viewport-host:not([data-covered]) canvas");
    await Promise.all([mesh, canvas.waitFor()]);
    const before = await canvas.screenshot();
    const box = await canvas.boundingBox();
    await engineering.mouse.move(box.x + box.width * .46, box.y + box.height * .49);
    await engineering.mouse.down();
    await engineering.mouse.move(box.x + box.width * .69, box.y + box.height * .61, { steps: 10 });
    await engineering.mouse.up();
    const after = await canvas.screenshot();
    assert(!before.equals(after), "拖动改变真实 3D 网格视角");
    await engineering.getByRole("button", exact("复位视角")).click();
    assert(await engineering.getByRole("button", exact("编辑")).count() === 0, "技术岗的价格记录为只读");
    await engineering.getByRole("button", exact("关闭弹窗")).click();

    for (const name of ["板料价格", "喷涂价格"]) {
      await priceLibrary.getByRole("tab", exact(name)).click();
      const panel = priceLibrary.getByRole("tabpanel", exact(name));
      await panel.locator("tbody tr").first().waitFor();
      assert(await panel.getByRole("columnheader", exact("单价")).count() === 1, name + "可读");
    }
    await priceLibrary.getByRole("tab", exact("包装价格")).click();
    await priceLibrary.getByRole("tabpanel", exact("包装价格")).waitFor();
    checks.push("模型入口、板料和喷涂表、包装页签、真实三维旋转和复位");

    await engineering.goto(origin.origin + "/project-workbench.html?role=sales&view=customers");
    await home.waitFor();
    assert(new URL(engineering.url()).searchParams.get("view") === "dashboard",
      "技术预览打开销售深链接时回技术首页");
    await nav.getByRole("button", exact("导航搜索")).click();
    const term = nav.getByRole("combobox", exact("搜索视图"));
    await term.fill("销售报价");
    await nav.getByText("未找到匹配的视图", { exact: true }).waitFor();
    await term.fill("3D 模型配置");
    await term.press("Enter");
    await models.waitFor();
    checks.push("技术岗路由与导航搜索只呈现授权工作区");

    const sales = await observe();
    await sales.goto(salesOrigin + "/project-workbench.html?view=dashboard");
    await waitForLinks(sales, ["工作台", "项目列表", "销售报价", "价格库"]);
    const salesNav = sales.getByRole("navigation", exact("工作台模块"));
    await salesNav.screenshot({ path: "output/playwright/sales-workspace-navigation.png", animations: "disabled" });
    const saleMenu = primaryLinks(sales).filter({ hasText: "销售报价" });
    await saleMenu.press("ArrowDown");
    await salesNav.getByRole("link", exact("客户管理")).waitFor();
    await sales.keyboard.press("Escape");
    await salesNav.getByRole("button", exact("导航搜索")).click();
    const salesQuery = salesNav.getByRole("combobox", exact("搜索视图"));
    for (const removed of ["技术待办", "技术任务", "采购跟进", "3D 模型配置"]) {
      await salesQuery.fill(removed);
      await salesNav.getByText("未找到匹配的视图", { exact: true }).waitFor();
    }
    await sales.keyboard.press("Escape");
    await saleMenu.click();
    await sales.locator("#sales-workbench:not([hidden])").waitFor();
    await primaryLinks(sales).filter({ hasText: "价格库" }).click();
    await sales.getByRole("main", exact("价格库")).getByRole("tab", exact("板料价格")).click();
    await sales.locator("#price-library .price-table tbody tr").first().waitFor();
    checks.push("销售导航收起两项，报价、客户管理入口和价格库可用");
    assert(writes.length === 0, "本次界面验证只读");
    assert(errors.length === 0, errors.join("\n"));
    return checks;
  } finally {
    await context.close();
  }
}

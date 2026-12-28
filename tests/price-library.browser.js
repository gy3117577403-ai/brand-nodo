// Run against the isolated admin price catalog with the legacy meshes configured.
// ?salesPort=...&costingPort=... point to the same isolated selection fixture.
async (page) => {
  const endpoint = new URL(page.url());
  const sales = "http://127.0.0.1:" + endpoint.searchParams.get("salesPort");
  const costing = "http://127.0.0.1:" + endpoint.searchParams.get("costingPort");
  const uri = "/project-workbench.html";
  const browser = page.context().browser();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 },
    locale: "zh-CN", deviceScaleFactor: 1.5, reducedMotion: "reduce" });
  const app = await context.newPage();
  app.setDefaultTimeout(10000);
  const errors = [], results = [], meshRequests = [];
  app.on("pageerror", (e) => errors.push(e.message));
  app.on("request", (req) => { if (req.url().includes("/api/price-library/asset/") &&
    new URL(req.url()).pathname.endsWith("/mesh")) meshRequests.push(req.url()); });
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const exact = (name) => ({ name, exact: true });
  const library = app.locator("#price-library");
  const activeTab = () => library.locator("[role='tabpanel'][data-state='active']");
  const modalSelector = ":is(.price-modal, .price-drawer)";
  const modal = () => app.locator(modalSelector + "[data-state='open']");
  const canvas = () => modal().locator(".price-viewport canvas");
  const close = () => modal().getByRole("button", { name: /^(关闭弹窗|关闭详情)$/ }).click();
  const closed = () => app.locator(modalSelector).waitFor({ state: "detached" });
  const card = (within, name) => within.getByRole("button", { name });
  const search = (within) => within.getByRole("searchbox", exact(within === library ? "搜索物料" : "搜索名称、型号或规格"));
  const from = async (url) => (await (await context.request.get(url)).json());

  async function menuSurface(browserPage, dark = false) {
    const menu = browserPage.getByRole("listbox");
    await menu.waitFor();
    const style = await menu.evaluate((element) => {
      const computed = getComputedStyle(element);
      return { background: computed.backgroundColor, shadow: computed.boxShadow, border: computed.borderTopWidth,
        timing: computed.animationDuration, animation: computed.animationName };
    });
    assert(style.background !== "rgba(0, 0, 0, 0)" && style.shadow !== "none" && style.border === "1px" &&
      Number.parseFloat(style.timing) > 0 && style.animation !== "none", "下拉浮层有实底、边线、阴影和 Arc 动效");
    if (dark) assert(style.background === "rgb(37, 50, 43)", "下拉浮层跟随深色主题");
    return menu;
  }

  async function coverMotion() {
    const animated = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
    let release;
    const heldMesh = new Promise((resolve) => { release = resolve; });
    const visual = await animated.newPage();
    try {
      await visual.route("**/api/price-library/asset/*/mesh", async (route) => {
        await heldMesh;
        await route.continue();
      });
      await visual.goto(endpoint.origin + uri + "?view=prices");
      await visual.getByRole("button", exact("网格")).click();
      const tile = card(visual, /^查看 A3 资料盒/);
      await tile.waitFor();
      await tile.evaluate((element) => element.closest(".price-card").querySelector("img").decode());
      // Observe the first and last transforms when the flight enters the DOM.
      await visual.evaluate(() => {
        window.priceFlights = [];
        new MutationObserver((records) => {
          for (const node of records.flatMap((record) => [...record.addedNodes])) {
            if (!(node instanceof HTMLElement) || !node.matches("[data-price-flight]")) continue;
            const frames = node.getAnimations()[0]?.effect.getKeyframes();
            window.priceFlights.push([node.dataset.priceFlight, frames?.[0].transform, frames?.at(-1).transform]);
          }
        }).observe(document.body, { childList: true });
      });
      await tile.click();
      await visual.waitForFunction(() => window.priceFlights.length === 1);
      const travel = await visual.evaluate(() => window.priceFlights[0]);
      assert(travel[0] === "open" && travel[1] && travel[2] && travel[1] !== travel[2], "封面从点击卡片移动到三维窗口");
      await visual.locator(".price-cover-flight").waitFor({ state: "detached" });
      const view = visual.locator(".price-modal-model");
      await view.locator(".price-model-poster[data-visible]:not([data-flying])").waitFor();
      assert(await view.getByText("正在加载三维模型", exact("正在加载三维模型")).isVisible(), "网格延迟时保持落位后的封面");
      release();
      await view.locator(".price-viewport-host:not([data-covered]) canvas").waitFor();
      await view.locator(".price-model-poster[data-visible]").waitFor({ state: "detached" });
      await view.getByRole("button", exact("关闭弹窗")).click();
      await visual.waitForFunction(() => window.priceFlights.length === 2);
      const returning = await visual.evaluate(() => window.priceFlights[1]);
      assert(returning[0] === "return" && returning[1] !== returning[2], "关闭时回到原卡片位置");
      await visual.locator(".price-cover-flight").waitFor({ state: "detached" });
      await view.waitFor({ state: "detached" });
      assert(await tile.evaluate((element) => element === document.activeElement), "封面返回后焦点还给原卡片");
    } finally {
      release();
      await animated.close();
    }
  }

  async function difference(first, second) {
    return app.evaluate(async ([a, b]) => {
      async function image(base64) {
        return createImageBitmap(new Blob([Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0))], { type: "image/png" }));
      }
      const [one, two] = await Promise.all([image(a), image(b)]);
      const context = new OffscreenCanvas(one.width, one.height).getContext("2d");
      context.drawImage(one, 0, 0);
      const before = context.getImageData(0, 0, one.width, one.height).data;
      context.clearRect(0, 0, one.width, one.height);
      context.drawImage(two, 0, 0);
      const after = context.getImageData(0, 0, one.width, one.height).data;
      let changed = 0;
      for (let index = 0; index < before.length; index += 4)
        if (Math.abs(before[index] - after[index]) + Math.abs(before[index + 1] - after[index + 1]) + Math.abs(before[index + 2] - after[index + 2]) > 36) changed++;
      return changed / (one.width * one.height);
    }, [first.toString("base64"), second.toString("base64")]);
  }

  async function exerciseViewer() {
    const model = canvas();
    await model.waitFor();
    await modal().locator(".price-viewport-overlay").waitFor({ state: "detached" });
    await model.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const rect = await model.boundingBox();
    const x = rect.x + rect.width * .53, y = rect.y + rect.height * .48;
    const before = await model.screenshot();
    await app.mouse.move(x, y);
    await app.mouse.down();
    await app.mouse.move(x + 126, y + 36, { steps: 10 });
    await app.mouse.up();
    let turned, turnedDiff = 0;
    for (let i = 0; i < 5 && turnedDiff < .008; i++) {
      turned = await model.screenshot();
      turnedDiff = await difference(before, turned);
    }
    assert(turnedDiff > .008, "拖动改变真实模型视角");
    await app.mouse.wheel(0, -200);
    let zoomed = 0;
    for (let i = 0; i < 5 && zoomed < .006; i++)
      zoomed = await difference(turned, await model.screenshot());
    assert(zoomed > .006, "滚轮改变画布中的模型比例");
    await modal().getByRole("button", exact("复位视角")).click();
    let restored = 1;
    for (let i = 0; i < 8 && restored >= .003; i++) {
      await app.waitForTimeout(55);
      restored = await difference(before, await model.screenshot());
    }
    assert(restored < .003, "复位恢复原取景，像素差 " + restored);
  }

  async function checkCentered(width) {
    const panel = await modal().boundingBox();
    const viewport = app.viewportSize();
    assert(Math.abs(panel.width - width) < 2 &&
      Math.abs(panel.x + panel.width / 2 - viewport.width / 2) < 2 &&
      Math.abs(panel.y + panel.height / 2 - viewport.height / 2) < 2, "弹窗按指定宽度居中");
  }

  try {
    await coverMotion();
    results.push("正常动效下封面进入、慢网格接续、退出回原卡片");
    await app.goto(endpoint.origin + uri + "?view=dashboard");
    const modules = app.locator("#workspace-navigation");
    await modules.getByRole("button", exact("价格库")).click();
    await modules.getByRole("link", exact("自制件库")).click();
    const a4 = card(library, /^查看 A4 资料盒/);
    await a4.waitFor();
    assert(!(await library.getByRole("heading", exact("价格库")).count()), "价格库正文无重复标题");
    assert(await library.locator(".price-library-bar").evaluate((element) => {
      const top = element.querySelector("[role=tablist]").getBoundingClientRect().top;
      const toolbarTop = element.querySelector(".price-toolbar").getBoundingClientRect().top;
      return Math.abs(top - toolbarTop) < 10;
    }), "宽屏页签与工具同排");
    assert(meshRequests.length === 0, "目录初始只加载展示图");
    await activeTab().getByRole("table", exact("自制件库物料清单")).waitFor();
    await library.getByRole("button", exact("网格")).click();
    const reference = library.locator(".price-card").filter({ has: app.getByRole("button", { name: /^查看 A4 资料盒/ }) }).locator("img");
    assert((await reference.getAttribute("srcset"))?.includes("scale=2"), "真实网格生成的双倍分辨率封面");
    await search(library).fill("资料盒");
    await a4.click();
    assert(!(await app.locator(".price-cover-flight").count()), "减少动态效果时直接进入模型详情");
    await exerciseViewer();
    await checkCentered(1040);
    await modal().getByRole("button", exact("上一款")).click();
    await modal().getByRole("heading", exact("A3 资料盒")).waitFor();
    await modal().getByRole("button", exact("下一款")).click();
    await canvas().waitFor();
    assert(await canvas().count() === 1, "切换后只有当前型号的画布");
    await close();
    await closed();
    assert(await a4.evaluate((node) => document.activeElement === node) &&
      await search(library).inputValue() === "资料盒", "关闭恢复当前搜索和原卡片焦点");
    await library.getByRole("button", exact("列表")).click();
    await library.getByRole("table").waitFor();
    await library.getByRole("button", exact("价格状态")).click();
    await app.getByRole("button", exact("已定价")).click();
    await library.getByRole("button", exact("清空筛选")).click();
    results.push("自制件宫格、高清封面、官方筛选和列表，A4 旋转/缩放/复位和切换返回");

    await library.getByRole("tab", exact("采购件库")).click();
    await activeTab().getByRole("table", exact("采购件库物料清单")).waitFor();
    await search(library).fill("JN-MS821-STAINLESS");
    await card(activeTab(), /^查看 MS821 大锁/).click();
    await exerciseViewer();
    await close();
    await closed();
    const tabMetrics = () => library.getByRole("tab", exact("板料价格")).evaluate(node => {
      const { x, y, width, height } = node.closest('[role="tablist"]').getBoundingClientRect();
      return [x, y, width, height, getComputedStyle(node).fontSize].join(",");
    });
    const originalMetrics = await tabMetrics();
    for (const tab of ["板料价格", "喷涂价格"]) {
      await library.getByRole("tab", exact(tab)).click();
      assert(await tabMetrics() === originalMetrics, tab + "切换后保持价格库字号和位置");
      await activeTab().getByRole("table").waitFor();
      assert((await activeTab().getByRole("row").count()) > 1, tab + "使用来源档案");
    }
    await library.getByRole("tab", exact("包装价格")).click();
    await library.getByText("暂无价格档案。", exact("暂无价格档案。")).waitFor();
    assert(await tabMetrics() === originalMetrics, "包装价格切换后保持价格库字号和位置");
    results.push("采购件 MS821 旋转/缩放/复位，板料和喷涂表格，包装真实空态");

    await library.getByRole("button", exact("新建包装价格")).click();
    await modal().getByRole("heading", exact("新建包装价格")).waitFor();
    await checkCentered(460);
    await modal().getByLabel("包装名称", { exact: true }).fill("防撞护角");
    await modal().getByLabel("规格或材质", { exact: true }).fill("纸质");
    await modal().getByLabel("计价单位", { exact: true }).fill("套");
    await modal().getByLabel("单价（元/套）", { exact: true }).fill("0");
    const dateField = modal().getByRole("button", exact("生效日期"));
    await dateField.click();
    let calendar = modal().getByRole("dialog", exact("生效日期日历"));
    await calendar.getByRole("button", exact("下个月")).click();
    await app.keyboard.press("Escape");
    await calendar.waitFor({ state: "detached" });
    assert(await modal().count() === 1, "日期面板的 Esc 保留外层弹窗");
    await dateField.click();
    const day = calendar.locator("[data-present] [data-date]:not([aria-disabled=true])").nth(10);
    const pickedDate = await day.getAttribute("data-date");
    await day.click();
    await calendar.waitFor({ state: "detached" });
    await modal().getByLabel("取价依据", { exact: true }).fill("近期供应价");
    await modal().getByRole("button", exact("保存")).click();
    await modal().getByRole("alert").filter({ hasText: "大于零的单价" }).waitFor();
    assert(await modal().getByLabel("单价（元/套）", { exact: true }).getAttribute("aria-invalid") === "true",
      "错误标在单价字段");
    assert(await modal().getByLabel("包装名称", { exact: true }).inputValue() === "防撞护角", "保存失败保留输入");
    await close();
    await modal().getByRole("button", exact("继续编辑")).click();
    await modal().getByLabel("单价（元/套）", { exact: true }).fill("0.0137");
    await modal().getByRole("button", exact("保存")).click();
    await closed();
    const packing = library.getByRole("row", { name: /防撞护角/ });
    await packing.getByText("¥0.0137").waitFor();
    assert((await packing.innerText()).includes(pickedDate), "包装档案保存所选生效日与四位小数");
    await packing.getByText("纸质", exact("纸质")).click();
    await modal().getByLabel("单价（元/套）", { exact: true }).fill("0.0249");
    await modal().getByRole("button", exact("保存")).click();
    await closed();
    await packing.getByText("¥0.0249").waitFor();
    await packing.getByText("纸质", exact("纸质")).click();
    await modal().getByRole("button", exact("删除")).click();
    await modal().getByRole("button", exact("返回")).click();
    assert(await modal().count() === 1, "取消删除保留档案");
    await modal().getByRole("button", exact("删除")).click();
    // Arc arms the confirmation after 280 ms to block click-through.
    await app.waitForTimeout(320);
    await modal().getByRole("button", exact("确认删除")).click();
    await closed();
    await library.getByText("暂无价格档案。", exact("暂无价格档案。")).waitFor();
    results.push("包装新建、日期键鼠交互、拒绝零价、放弃确认、四位小数、编辑和二次确认归档");

    await library.getByRole("tab", exact("喷涂价格")).click();
    const coating = activeTab().getByRole("row").nth(1);
    await coating.getByRole("cell").nth(1).click();
    const coatingType = modal().getByRole("combobox", exact("纹理"));
    const currentFinish = await coatingType.innerText();
    await app.evaluate(() => workbenchAppearance.select("dark"));
    await coatingType.click();
    await menuSurface(app, true);
    await app.keyboard.press("Escape");
    assert(await coatingType.getAttribute("aria-expanded") === "false", "Esc 收起下拉并保留维护窗");
    await app.evaluate(() => workbenchAppearance.select("light"));
    await coatingType.click();
    await menuSurface(app);
    await app.getByRole("option", exact(currentFinish.includes("橘纹") ? "平光" : "橘纹")).click();
    await modal().getByLabel("原料单价（元/㎡）", { exact: true }).fill("1.5432");
    await modal().getByRole("button", exact("保存")).click();
    await closed();
    await activeTab().getByText("¥1.5432", exact("¥1.5432")).waitFor();
    results.push("喷涂整行打开维护、Arc 纹理选择和原料价保存");

    const qid = "ebba9d04-7156-44cf-9cf7-4f57222b63af";
    const selectionUrl = sales + "/api/selection/quotes/" + qid;
    const quote = await from(selectionUrl);
    const line = quote.lines[0].key;
    const libraryUrl = sales + "/api/price-library";
    const denied = await context.request.get(libraryUrl + "?kind=accessory");
    assert(denied.status() === 403, "销售的模型访问必须绑定报价明细");
    const deniedAsset = await context.request.get(costing + "/api/price-library/asset/accessory-rate-2/mesh");
    assert(deniedAsset.status() === 403, "核算员从原单外只读价档，不访问网格");
    const deniedWrite = await context.request.post(libraryUrl, {
      headers: { Origin: sales, "X-NODO-Request": "prices" }, data: { kind: "packaging" },
    });
    assert(deniedWrite.status() === 403, "销售无法从服务端维护价格");
    const query = new URLSearchParams({ role: "sales", quote: quote.code, rid: qid, line });
    await app.goto(sales + uri + "?" + query);
    const quoteUI = app.locator(".sel-page");
    await quoteUI.getByRole("button", exact("添加自制件")).click();
    await search(modal()).fill("资料盒");
    await card(modal(), /^查看 A3 资料盒/).click();
    await modal().getByRole("button", exact("选用此型号")).click();
    await modal().getByRole("textbox", { name: /用量/ }).fill("2");
    await modal().getByRole("button", exact("下一款")).click();
    await modal().getByRole("heading", exact("A4 资料盒")).waitFor();
    assert((await modal().locator(".price-choice").innerText()).includes("A3 资料盒") &&
      await modal().getByRole("textbox", { name: /用量/ }).inputValue() === "2", "看 A4 保留 A3 两件");
    await app.keyboard.press("Escape");
    await search(modal()).waitFor();
    await modal().getByRole("button", exact("加入清单")).click();
    await app.locator(".price-drawer").waitFor({ state: "detached" });
    await quoteUI.getByRole("button", exact("添加采购件")).click();
    await search(modal()).fill("JN-MS821-STAINLESS");
    await card(modal(), /^查看 MS821 大锁/).click();
    await canvas().waitFor();
    await modal().getByRole("button", exact("选用此型号")).click();
    await modal().getByRole("button", exact("加入清单")).click();
    await app.locator(".price-drawer").waitFor({ state: "detached" });
    await quoteUI.getByRole("button", exact("保存草稿")).click();
    await quoteUI.getByText("已保存草稿", exact("已保存草稿")).waitFor();
    const saved = (await from(selectionUrl)).lines[0].fields.catalogParts;
    assert(saved.accessory[0].code === "JN-ATT-010" && saved.accessory[0].perUnit === 2 &&
      saved.auxiliary[0].code === "30104000002", "自制件和采购件各自落到报价明细");
    results.push("销售按原单访问模型，A3/A4 预览状态与选用分离，自制件和采购件分别保存");

    await app.goto(endpoint.origin + uri + "?view=prices");
    await search(library).fill("A3");
    await card(library, /^查看 A3 资料盒/).click();
    const history = modal().getByRole("region", exact("最近报价明细"));
    const originalLink = history.getByRole("link", exact(quote.code));
    await originalLink.waitFor();
    assert((await originalLink.getAttribute("href")).includes("line=" + line) &&
      (await history.innerText()).includes("用量 2 件"), "真实报价明细列出原单与使用量");
    const viewer = await canvas().elementHandle();
    const historyElement = await history.elementHandle();
    const viewAmountBox = await modal().locator(".price-amount-slot").boundingBox();
    await modal().getByRole("button", exact("编辑")).click();
    const editAmountBox = await modal().locator(".price-amount-slot").boundingBox();
    assert(Math.abs(viewAmountBox.x - editAmountBox.x) < 2 && Math.abs(viewAmountBox.y - editAmountBox.y) < 6 &&
      await historyElement.evaluate((element) => element.isConnected), "金额在原位置进入编辑，历史明细保持已挂载");
    const basis = modal().getByRole("combobox", exact("价格性质"));
    await basis.press("ArrowDown");
    const basisMenu = await menuSurface(app);
    await basisMenu.getByRole("option", exact("业务价")).click();
    assert((await basis.innerText()).includes("业务价"), "在大窗打开并选用价格性质");
    await modal().getByLabel("规格", { exact: true }).fill("A3 · 碳钢 · 资料盒");
    await modal().getByLabel(/单价（元/).fill("19.875");
    const source = modal().getByLabel("取价依据", { exact: true });
    await source.fill("");
    await modal().getByRole("button", exact("保存")).click();
    await modal().getByRole("alert").filter({ hasText: "请填写取价依据" }).waitFor();
    assert(await source.getAttribute("aria-invalid") === "true" &&
      await source.evaluate((element) => element === document.activeElement), "来源缺失只在对应字段提示并定位焦点");
    await source.fill("隔离验收价格");
    await modal().getByRole("button", exact("保存")).click();
    await modal().getByText("¥19.875", { exact: true }).waitFor();
    assert(await viewer.evaluate((element) => element.isConnected), "编辑保存复用原三维画布");
    assert(await historyElement.evaluate((element) => element.isConnected), "保存后保持同一报价明细");
    await history.getByRole("link", exact(quote.code)).waitFor();
    assert((await history.innerText()).includes(Number(saved.accessory[0].price).toFixed(2)), "近期明细继续显示旧采用价");
    const currentUse = (await from(selectionUrl)).lines[0].fields.catalogParts.accessory[0];
    assert(currentUse.price === saved.accessory[0].price && currentUse.revision === saved.accessory[0].revision,
      "新单价只在价格库生效，保存过的报价保留原版本");
    await originalLink.click();
    await app.locator(".sel-page").getByRole("heading", exact(quote.code)).waitFor();
    assert(new URL(app.url()).searchParams.get("line") === line, "报价历史单号打开相同原单明细");
    await app.goBack();
    await library.getByRole("tab", exact("自制件库")).waitFor();
    await app.setViewportSize({ width: 390, height: 800 });
    assert(await library.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), "390px 目录适配");
    await app.setViewportSize({ width: 1440, height: 900 });
    for (const [name, child] of [
      ["工作台", "我的待办"], ["项目列表", "全部项目"], ["销售报价", "全部报价"], ["价格库", "自制件库"]
    ]) {
      const group = modules.getByRole("button", exact(name));
      if (await group.getAttribute("aria-expanded") === "false") await group.click();
      await modules.getByRole("link", exact(child)).click();
      assert(await app.locator(".workspace").evaluate((element) =>
        getComputedStyle(element).backgroundColor === "rgb(255, 255, 255)" &&
          getComputedStyle(element).backgroundImage === "none"), name + " 浅色纯白");
    }
    await app.evaluate(() => workbenchAppearance.select("dark"));
    assert(await app.locator(".workspace").evaluate((element) =>
      getComputedStyle(element).backgroundColor !== "rgb(255, 255, 255)"), "深色主题仍可用");
    assert(!errors.length, errors.join("\n"));
    results.push("模型改价和规格，原三维视角与历史报价快照，窄屏、四模块纯白及深色切换");
    return results;
  } finally {
    await context.close();
  }
};

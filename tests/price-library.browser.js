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
  const modal = () => app.locator(".price-drawer[data-state='open']");
  const canvas = () => modal().locator(".price-viewport canvas");
  const close = () => modal().getByRole("button", exact("关闭详情")).click();
  const card = (within, name) => within.getByRole("button", { name });
  const search = (within) => within.getByRole("searchbox", exact("搜索名称、型号或规格"));
  const from = async (url) => (await (await context.request.get(url)).json());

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
    for (let i = 0; i < 8 && restored >= .003; i++)
      restored = await difference(before, await model.screenshot());
    assert(restored < .003, "复位恢复原取景");
  }

  try {
    await app.goto(endpoint.origin + uri + "?view=dashboard");
    await app.locator(".workspace-nav-top").getByRole("link", exact("价格库")).click();
    const a4 = card(library, /^查看 A4 资料盒/);
    await a4.waitFor();
    assert(meshRequests.length === 0, "目录初始只加载展示图");
    const reference = library.locator(".price-card").filter({ has: app.getByRole("button", { name: /^查看 A4 资料盒/ }) }).locator("img");
    assert((await reference.getAttribute("srcset"))?.includes("scale=2"), "真实网格生成的双倍分辨率封面");
    await search(library).fill("资料盒");
    await a4.click();
    await exerciseViewer();
    await modal().getByRole("button", exact("上一款")).click();
    await modal().getByRole("heading", exact("A3 资料盒")).waitFor();
    await modal().getByRole("button", exact("下一款")).click();
    await canvas().waitFor();
    assert(await canvas().count() === 1, "切换后只有当前型号的画布");
    await close();
    await app.locator(".price-drawer").waitFor({ state: "detached" });
    assert(await a4.evaluate((node) => document.activeElement === node) &&
      await search(library).inputValue() === "资料盒", "关闭恢复当前搜索和原卡片焦点");
    await library.getByRole("button", exact("列表")).click();
    await library.getByRole("table").waitFor();
    await library.getByRole("button", exact("宫格")).click();
    await library.getByRole("button", exact("筛选")).click();
    await library.getByRole("menuitem", exact("价格状态")).click();
    await library.getByRole("menuitemradio", exact("已定价")).click();
    await library.getByRole("button", exact("清空筛选")).click();
    results.push("附件宫格、高清封面、官方筛选和列表，A4 旋转/缩放/复位和切换返回");

    await library.getByRole("tab", exact("辅料库")).click();
    await search(activeTab()).fill("JN-MS821-STAINLESS");
    await card(activeTab(), /^查看 MS821 大锁/).click();
    await exerciseViewer();
    await close();
    await app.locator(".price-drawer").waitFor({ state: "detached" });
    for (const tab of ["板料价格", "喷涂价格"]) {
      await library.getByRole("tab", exact(tab)).click();
      await activeTab().getByRole("table").waitFor();
      assert((await activeTab().getByRole("row").count()) > 1, tab + "使用来源档案");
    }
    await library.getByRole("tab", exact("包装价格")).click();
    await library.getByText("暂无价格档案。", exact("暂无价格档案。")).waitFor();
    results.push("辅料 MS821 旋转/缩放/复位，板料和喷涂表格，包装真实空态");

    const qid = "ebba9d04-7156-44cf-9cf7-4f57222b63af";
    const selectionUrl = sales + "/api/selection/quotes/" + qid;
    const quote = await from(selectionUrl);
    const line = quote.lines[0].key;
    const libraryUrl = sales + "/api/price-library";
    const denied = await context.request.get(libraryUrl + "?kind=accessory");
    assert(denied.status() === 403, "销售的模型访问必须绑定报价明细");
    const deniedAsset = await context.request.get(costing + "/api/price-library/asset/accessory-rate-2/mesh");
    assert(deniedAsset.status() === 403, "核算员从原单外只读价档，不访问网格");
    const query = new URLSearchParams({ role: "sales", quote: quote.code, rid: qid, line });
    await app.goto(sales + uri + "?" + query);
    const quoteUI = app.locator(".sel-page");
    await quoteUI.getByRole("button", exact("添加附件")).click();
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
    await quoteUI.getByRole("button", exact("添加辅料")).click();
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
      saved.auxiliary[0].code === "30104000002", "附件和辅料各自落到报价明细");
    results.push("销售按原单访问模型，A3/A4 预览状态与选用分离，附件和辅料分别保存");

    await app.goto(endpoint.origin + uri + "?view=prices");
    await search(library).fill("A3");
    await card(library, /^查看 A3 资料盒/).click();
    await modal().getByRole("button", exact("维护单价")).click();
    await modal().getByLabel(/单价（元/).fill("19.875");
    await modal().getByLabel("取价依据", { exact: true }).fill("隔离验收价格");
    await modal().getByRole("button", exact("保存单价")).click();
    await modal().getByText("¥19.875", { exact: true }).waitFor();
    const currentUse = (await from(selectionUrl)).lines[0].fields.catalogParts.accessory[0];
    assert(currentUse.price === saved.accessory[0].price && currentUse.revision === saved.accessory[0].revision,
      "新单价只在价格库生效，保存过的报价保留原版本");
    await close();
    await app.locator(".price-drawer").waitFor({ state: "detached" });
    await app.setViewportSize({ width: 390, height: 800 });
    assert(await library.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), "390px 目录适配");
    assert(!errors.length, errors.join("\n"));
    results.push("授权维护单价，旧报价快照保持，手机宽度无横向溢出");
    return results;
  } finally {
    await context.close();
  }
};

// Open the isolated technical preview with peerPort set to the other user's port.
async page => {
  const entry = new URL(page.url());
  const origin = entry.origin;
  const other = "http://127.0.0.1:" + entry.searchParams.get("peerPort");
  const route = "/project-workbench.html";
  const homeUrl = origin + route + "?view=dashboard";
  const exact = name => ({ name, exact: true });
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const context = await page.context().browser().newContext({
    viewport: { width: 1440, height: 900 }, locale: "zh-CN", reducedMotion: "reduce",
  });
  const live = await context.newPage();
  live.setDefaultTimeout(9000);
  const errors = [];
  live.on("pageerror", error => errors.push(error.message));
  const card = tab => tab.getByRole("region", exact("最近使用"));
  const queue = async site => (await context.request.get(site + "/api/engineering")).json();
  const modal = live.locator(".price-modal-model[data-state='open']");
  const canvas = modal.locator(".price-viewport-host:not([data-covered]) canvas");
  const workbench = live.locator("#engineering-workspace");
  const versionButton = version => card(live).getByRole("button", exact("A3 资料盒 附件 · " + version));
  const byCode = code => live.getByRole("button", { name: new RegExp(code + "$") });
  function waitingForView(id) {
    return live.waitForResponse(response => response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/" + id + "/view"));
  }
  async function close(useEscape = false) {
    if (useEscape) await live.keyboard.press("Escape");
    else await modal.getByRole("button", exact("关闭弹窗")).click();
    await live.locator(".price-modal-model").waitFor({ state: "detached" });
  }
  async function open(code, id) {
    const result = waitingForView(id);
    await byCode(code).click();
    await modal.waitFor();
    assert((await result).ok(), "实际打开档案才记录使用时间");
    await close();
  }
  async function openPreview(version, id, key, keyboard = false) {
    const source = versionButton(version);
    const previousUrl = live.url();
    const recorded = waitingForView(id);
    const mesh = live.waitForResponse(response => response.ok() &&
      new URL(response.url()).pathname.endsWith("/" + id + "/mesh"));
    if (keyboard) await source.press("Enter");
    else await source.click();
    await modal.getByRole("heading", exact("A3 资料盒")).waitFor();
    await modal.getByText(version, exact(version)).waitFor();
    const meshData = await (await mesh).json();
    await canvas.waitFor();
    assert((await recorded).ok() && meshData.key === key, "打开同一条档案的 " + version + " 网格并记录");
    assert(live.url() === previousUrl && new URL(previousUrl).searchParams.get("view") === "dashboard" &&
      !(await live.locator("#price-library").isVisible()) &&
      (await live.locator('#workspace-navigation [aria-current="page"]').textContent()).trim() === "工作台",
      "打开模型时仍在工作台");
  }
  async function verifyFocus(version) {
    const name = "A3 资料盒 附件 · " + version;
    await live.waitForFunction(label => {
      const focused = document.activeElement;
      const text = focused?.querySelector(".eng-recent-use-label");
      return text && text.firstElementChild.textContent + " " + text.lastElementChild.textContent === label;
    }, name);
  }
  async function exerciseViewer() {
    const screenshot = async () => {
      await canvas.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      return canvas.screenshot();
    };
    const change = (before, after) => live.evaluate(async ([first, second]) => {
      const toImage = data => createImageBitmap(new Blob([Uint8Array.from(atob(data), char => char.charCodeAt(0))],
        { type: "image/png" }));
      const [one, two] = await Promise.all([toImage(first), toImage(second)]);
      const raster = new OffscreenCanvas(one.width, one.height).getContext("2d");
      raster.drawImage(one, 0, 0);
      const a = raster.getImageData(0, 0, one.width, one.height).data;
      raster.clearRect(0, 0, one.width, one.height);
      raster.drawImage(two, 0, 0);
      const b = raster.getImageData(0, 0, one.width, one.height).data;
      let changed = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 36) changed++;
      }
      return changed / (one.width * one.height);
    }, [before.toString("base64"), after.toString("base64")]);
    const before = await screenshot();
    const rect = await canvas.boundingBox();
    await live.mouse.move(rect.x + rect.width * .48, rect.y + rect.height * .48);
    await live.mouse.down();
    await live.mouse.move(rect.x + rect.width * .66, rect.y + rect.height * .61, { steps: 10 });
    await live.mouse.up();
    let rotated;
    let turned = 0;
    for (let retry = 0; retry < 6 && turned < .008; retry++) {
      rotated = await screenshot();
      turned = await change(before, rotated);
    }
    assert(turned >= .008, "拖动会改变三维网格的视角 " + turned);
    await live.mouse.wheel(0, -220);
    let zoomed = 0;
    for (let retry = 0; retry < 6 && zoomed < .006; retry++) zoomed = await change(rotated, await screenshot());
    assert(zoomed >= .006, "滚轮会改变三维网格的缩放 " + zoomed);
    await modal.getByRole("button", exact("复位视角")).click();
    let reset = 1;
    for (let retry = 0; retry < 8 && reset >= .003; retry++) reset = await change(before, await screenshot());
    assert(reset < .003, "复位后画布回到原视角 " + reset);
  }

  try {
    const before = await queue(origin);
    const previewPeer = await queue(other);
    assert(before.member !== previewPeer.member && previewPeer.recentResources.length === 0, "两技术员共用一份隔离库");
    await live.goto(homeUrl);
    const review = live.getByRole("region", exact("最近核对"));
    await review.getByRole("heading", exact("最近核对")).waitFor();
    if (!before.recentResources.length) assert(await card(live).count() === 0, "无访问记录时不显示空卡");
    await live.goto(origin + route + "?view=prices&library=accessory");
    await byCode("NODO-A3-01").waitFor();
    const afterListing = await queue(origin);
    assert(JSON.stringify(afterListing.recentResources) === JSON.stringify(before.recentResources),
      "浏览附件库不产生使用记录");

    await open("NODO-A3-01", "accessory-model-1");
    await open("NODO-A3-02", "accessory-model-2");
    await live.getByRole("link", exact("NODO，返回工作台")).click();

    await openPreview("V01", "accessory-model-1", "a3-holder-v1", true);
    await modal.getByText("A3 · 碳钢", exact("A3 · 碳钢")).waitFor();
    assert((await modal.locator(".price-facts").textContent()).includes("15.21") &&
      await modal.getByRole("button", exact("编辑")).count() === 0, "工作台显示规格、版次和单价，预览可直接查阅");
    await exerciseViewer();
    await live.screenshot({ path: "output/playwright/engineering-recent-resource-open.png", animations: "disabled" });
    await close(true);
    await verifyFocus("V01");
    const results = ["从工作台键盘打开 V01，网格可旋转、缩放和复位，Esc 恢复焦点"];

    await live.setViewportSize({ width: 680, height: 420 });
    const filter = live.getByRole("group", exact("技术任务状态")).getByRole("button", exact("处理中"));
    await filter.click();
    await versionButton("V02").scrollIntoViewIfNeeded();
    const scrollTop = await workbench.evaluate(element => element.scrollTop);
    assert(scrollTop > 0, "在真实的滚动位置检查回位");
    await openPreview("V02", "accessory-model-2", "a3-holder-v2");
    await modal.getByText("A3 · 不锈钢", exact("A3 · 不锈钢")).waitFor();
    await close();
    await verifyFocus("V02");
    assert(await filter.getAttribute("aria-pressed") === "true" &&
      await workbench.evaluate(element => element.scrollTop) === scrollTop, "关窗后保留待办筛选和页面滚动");
    results.push("同名 V02 独立打开，点击关闭后筛选、焦点和非零滚动位置保持正确");

    await live.setViewportSize({ width: 1440, height: 900 });
    const beforeStale = (await queue(origin)).recentResources;
    const beforeStaleUrl = live.url();
    await live.route(/\/api\/price-library\?kind=accessory$/, async request => {
      const response = await request.fetch();
      const data = await response.json();
      data.items.find(item => item.id === "accessory-model-1").version = 99;
      await request.fulfill({ response, json: data });
    }, { times: 1 });
    await versionButton("V01").click();
    await modal.getByRole("status").getByText("此资料的版次已不可用。", exact("此资料的版次已不可用。")).waitFor();
    assert(await canvas.count() === 0 && live.url() === beforeStaleUrl &&
      JSON.stringify((await queue(origin)).recentResources) === JSON.stringify(beforeStale),
      "旧版失效在工作台提示且不替换版次、不写入浏览记录");
    await close();
    await verifyFocus("V01");
    results.push("旧版失效留在弹窗，其他模型和访问记录不会被替换");

    await live.goto(origin + route + "?view=prices&library=accessory");
    await byCode("NODO-A3-01").click();
    await modal.getByText("V01", exact("V01")).waitFor();
    await modal.getByRole("button", exact("下一款")).click();
    await modal.getByText("V02", exact("V02")).waitFor();
    await close();
    assert(new URL(live.url()).searchParams.get("view") === "prices" &&
      await byCode("NODO-A3-01").evaluate(element => document.activeElement === element),
      "从价格库打开、切换及关窗恢复原卡片");
    await live.getByRole("tab", exact("辅料库")).click();
    await open("NODO-GASKET", "auxiliary-rate-1");
    await open("NODO-RAIL", "auxiliary-model-2");
    await live.getByRole("tab", exact("附件库")).click();
    await open("NODO-A3-01", "accessory-model-1");
    await live.getByRole("link", exact("NODO，返回工作台")).click();
    const recent = card(live);
    await recent.getByRole("heading", exact("最近使用")).waitFor();
    const names = await recent.locator(".eng-recent-use-label strong").allTextContents();
    assert(names.join(",") === "A3 资料盒,端子导轨,柜门密封条",
      "最近使用最多三条，重复打开同一档案移至首行");
    const left = await review.boundingBox();
    const right = await recent.boundingBox();
    assert(Math.abs(left.y - right.y) <= 1 && right.x > left.x + left.width &&
      Math.abs(right.height - left.height) <= 2, "桌面两张三行卡片齐顶等高");
    await live.mouse.move(10, 51);
    await live.screenshot({ path: "output/playwright/engineering-recent-resources.png", animations: "disabled" });
    results.push("从价格库打开、切换型号和返回原卡片正常，最近记录仍去重且最多三条");

    const auxiliary = recent.getByRole("button", exact("柜门密封条 辅料"));
    const recordedAuxiliary = waitingForView("auxiliary-rate-1");
    await auxiliary.click();
    await modal.getByText("EPDM · 12 mm", exact("EPDM · 12 mm")).waitFor();
    assert((await recordedAuxiliary).ok() && await canvas.count() === 0 && live.url() === homeUrl,
      "无网格的辅料在工作台弹窗显示档案信息");
    await close();
    results.push("未配置网格的辅料仍在工作台显示资料");

    const legacy = origin + route + "?view=prices&library=accessory&priceItem=accessory-model-1&modelVersion=";
    await live.goto(legacy + "1");
    await modal.getByText("V01", exact("V01")).waitFor();
    await close();
    assert(!new URL(live.url()).searchParams.has("priceItem"), "原价格库版次链接可继续独立使用");
    await live.goto(legacy + "99");
    await live.getByText("此链接的资料版次已不可用，请在目录中重新选择。", exact("此链接的资料版次已不可用，请在目录中重新选择。")).waitFor();
    assert(await modal.count() === 0, "旧价格库链接的失效提示仍可用");
    const invalid = await context.request.post(origin + "/api/price-library/accessory-model-1/view", {
      headers: { Origin: origin, "X-NODO-Request": "prices" }, data: { version: 99 },
    });
    assert(invalid.status() === 409 && (await queue(origin)).recentResources[0].version === 1,
      "服务端拒绝不匹配的版次");
    results.push("已有价格库版次链接仍有效，服务端拒绝不符版次的记录");

    const peer = await context.newPage();
    await peer.goto(other + route + "?view=dashboard");
    await peer.getByRole("button", { name: /端子安装板/ }).waitFor();
    assert(await card(peer).count() === 0 && (await queue(other)).recentResources.length === 0 &&
      (await queue(origin)).recentResources.length === 3, "另一技术员看不到该人的浏览记录");
    await live.setViewportSize({ width: 390, height: 780 });
    await live.goto(homeUrl);
    await card(live).getByRole("heading", exact("最近使用")).waitFor();
    const narrowReview = await review.boundingBox();
    const narrowUse = await card(live).boundingBox();
    assert(narrowUse.y > narrowReview.y + narrowReview.height &&
      await card(live).evaluate(el => el.scrollWidth <= el.clientWidth + 1), "窄屏顺序堆叠且无横向溢出");
    assert(errors.length === 0, errors.join("\n"));
    results.push("两技术员隔离、重载持续可见、窄屏布局");
    return results;
  } finally {
    await context.close();
  }
}

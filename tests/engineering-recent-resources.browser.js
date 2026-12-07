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
  const byCode = code => live.getByRole("button", { name: new RegExp(code + "$") });
  function waitingForView(id) {
    return live.waitForResponse(response => response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/" + id + "/view"));
  }
  async function close() {
    await modal.getByRole("button", exact("关闭弹窗")).click();
    await modal.waitFor({ state: "hidden" });
  }
  async function open(code, id) {
    const result = waitingForView(id);
    await byCode(code).click();
    await modal.waitFor();
    assert((await result).ok(), "实际打开档案才记录使用时间");
    await close();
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
    await card(live).getByRole("link", { name: /A3 资料盒.*V02/ }).click();
    await modal.getByText("V02", { exact: true }).waitFor();
    await close();
    await live.getByRole("tab", exact("辅料库")).click();
    await open("NODO-GASKET", "auxiliary-rate-1");
    await open("NODO-RAIL", "auxiliary-model-2");
    await live.getByRole("tab", exact("附件库")).click();
    await open("NODO-A3-01", "accessory-model-1");
    await live.getByRole("link", exact("NODO，返回工作台")).click();
    const recent = card(live);
    await recent.getByRole("heading", exact("最近使用")).waitFor();
    const links = recent.getByRole("link");
    const ids = await links.evaluateAll(anchors => anchors.map(anchor => new URL(anchor.href).searchParams.get("priceItem")));
    assert(ids.join(",") === "accessory-model-1,auxiliary-model-2,auxiliary-rate-1",
      "最近使用最多三条，重复打开同一档案移至首行");
    const left = await review.boundingBox();
    const right = await recent.boundingBox();
    assert(Math.abs(left.y - right.y) <= 1 && right.x > left.x + left.width &&
      Math.abs(right.height - left.height) <= 2, "桌面两张三行卡片齐顶等高");
    await live.mouse.move(10, 51);
    await live.screenshot({ path: "output/playwright/engineering-recent-resources.png", animations: "disabled" });
    const results = ["浏览目录不记录，四个打开对象去重、最多三条，双卡对齐"];

    const pin = recent.getByRole("link", { name: /A3 资料盒.*V01/ });
    const href = await pin.getAttribute("href");
    const mesh = live.waitForResponse(response => response.ok() &&
      new URL(response.url()).pathname.endsWith("/accessory-model-1/mesh"));
    await pin.press("Enter");
    await modal.getByRole("heading", exact("A3 资料盒")).waitFor();
    await modal.getByText("V01", { exact: true }).waitFor();
    const meshData = await (await mesh).json();
    await modal.locator(".price-viewport-host:not([data-covered]) canvas").waitFor();
    assert(meshData.key === "a3-holder-v1" &&
      await live.locator("#price-library [role='tab'][data-state='active']").textContent() === "附件库",
      "从首页按条目 ID 和版次进入同一价格弹窗，加载正确的 V01 网格");
    await live.screenshot({ path: "output/playwright/engineering-recent-resource-open.png", animations: "disabled" });
    await close();
    assert(!new URL(live.url()).searchParams.has("priceItem"), "关闭详情回到原价格目录");
    results.push("从卡片打开同名条目的 V01 与 V02，原 3D 视口加载，关闭返回目录");

    const stale = new URL(href);
    stale.searchParams.set("modelVersion", "99");
    await live.goto(stale.href);
    await live.getByText("此链接的资料版次已不可用，请在目录中重新选择。", { exact: true }).waitFor();
    assert(await modal.count() === 0, "失效版次明确提示，不自动打开另一版本");
    const invalid = await context.request.post(origin + "/api/price-library/accessory-model-1/view", {
      headers: { Origin: origin, "X-NODO-Request": "prices" }, data: { version: 99 },
    });
    assert(invalid.status() === 409 && (await queue(origin)).recentResources[0].version === 1,
      "服务端拒绝不匹配的版次");
    results.push("失效链接与请求回到可用目录，记录保持准确");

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

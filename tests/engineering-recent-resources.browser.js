// Run against the isolated technical preview with peerPort set to the other technician.
async page => {
  const entry = new URL(page.url());
  const origin = entry.origin;
  const peer = "http://127.0.0.1:" + entry.searchParams.get("peerPort");
  const home = origin + "/project-workbench.html?view=dashboard";
  const models = "/api/engineering/models";
  const exact = name => ({ name, exact: true });
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const context = await page.context().browser().newContext({
    viewport: { width: 1440, height: 900 }, locale: "zh-CN", reducedMotion: "reduce",
  });
  const live = await context.newPage();
  live.setDefaultTimeout(8000);
  const errors = [];
  live.on("pageerror", error => errors.push(error.message));
  const card = live.getByRole("region", exact("模型资料"));
  const search = card.getByRole("combobox", exact("搜索型号、名称或单号"));
  const links = card.getByRole("button", exact("有单据关联"));
  const viewed = card.getByRole("button", exact("近期我查看过"));
  const row = version => card.getByRole("button", { name: new RegExp("NODO-A3-0" + version) });
  const option = version => card.getByRole("option", { name: new RegExp("NODO-A3-0" + version) });
  const popup = live.locator(".price-modal-preview[data-state='open']");
  const drawer = live.locator("#engineering-task-detail[data-state='open']");
  const workspace = live.locator("#engineering-workspace");
  const records = async (endpoint = origin) => (await (await context.request.get(endpoint + models)).json()).items;
  const scroll = () => workspace.evaluate(element => element.scrollTop);
  const close = async () => {
    await live.keyboard.press("Escape");
    await live.locator(".price-modal-preview").waitFor({ state: "detached" });
  };

  async function verifyModel(version, open) {
    const stable = live.url();
    const id = "accessory-model-" + version;
    const mesh = live.waitForResponse(response => response.ok() &&
      new URL(response.url()).pathname.endsWith("/" + id + "/mesh"));
    const recorded = live.waitForResponse(response => response.ok() && response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/" + id + "/view"));
    await open();
    await popup.getByRole("heading", exact("A3 资料盒 · V0" + version)).waitFor();
    const canvas = popup.locator(".price-viewport-host:not([data-covered]) canvas");
    await canvas.waitFor();
    assert((await (await mesh).json()).key === "a3-holder-v" + version, "模型加载对应版次的网格");
    await recorded;
    const bounds = await popup.boundingBox();
    assert(bounds.width <= 841 && bounds.height <= 521 && live.url() === stable &&
      !(await live.locator("#price-library").isVisible()), "紧凑弹窗在技术工作台原位打开");
    return canvas;
  }

  try {
    const initial = await records();
    const beforePeer = await records(peer);
    const v1 = initial.find(item => item.id === "accessory-model-1");
    const v2 = initial.find(item => item.id === "accessory-model-2");
    assert(v1.relatedQuotes.join() === "S00050,S00051" && v2.relatedQuotes.join() === "S00050" &&
      beforePeer.every(item => item.openedAt === null), "目录与报价关联按资料 ID 和版次查找");

    await live.goto(home);
    await row(1).waitFor();
    assert(await card.locator(".eng-model-row").count() === 3, "工作台有三个快捷入口");
    await links.click();
    await search.fill("S00050");
    await option(1).waitFor();
    await option(2).waitFor();
    assert(await card.getByRole("option").count() === 2, "按单号能找到匹配的所有版次");
    await viewed.click();
    const previouslyViewed = [v1, v2].filter(item => item.openedAt && Date.now() - new Date(item.openedAt).getTime() < 30 * 86_400_000);
    await live.waitForFunction(count => document.querySelectorAll(".eng-model-row").length === count, previouslyViewed.length);
    assert(await links.getAttribute("aria-pressed") === "true" && await viewed.getAttribute("aria-pressed") === "true",
      "搜索与两个筛选条件同时生效");
    await viewed.click();
    await search.fill("S00051");
    await option(1).waitFor();
    assert(await option(2).count() === 0, "按关联单号排除另一版次");

    const canvas = await verifyModel(1, async () => {
      await search.press("ArrowDown");
      await search.press("Enter");
    });
    const bounds = await canvas.boundingBox();
    const beforeRotate = await canvas.screenshot();
    await live.mouse.move(bounds.x + bounds.width * .42, bounds.y + bounds.height * .4);
    await live.mouse.down();
    await live.mouse.move(bounds.x + bounds.width * .65, bounds.y + bounds.height * .56, { steps: 9 });
    await live.mouse.up();
    assert(!beforeRotate.equals(await canvas.screenshot()), "工作台 3D 可拖动");
    await popup.getByRole("button", exact("复位视角")).click();
    const linkedPanel = popup.getByRole("tabpanel", { name: /^关联单据/ });
    await linkedPanel.getByRole("button", { name: /S00050.*明细 01.*B2/ }).waitFor();
    await linkedPanel.getByRole("button", { name: /S00051.*明细 01.*B2/ }).waitFor();
    assert(await linkedPanel.getByRole("button").count() === 2, "同名 V01 显示实际关联的两张报价");
    await live.mouse.move(20, 60);
    await live.screenshot({ path: "output/playwright/engineering-recent-resource-open.png", animations: "disabled" });

    await popup.getByRole("tab", exact("最近使用")).click();
    const used = popup.getByRole("tabpanel", exact("最近使用"));
    await used.getByText("2 件/台", exact("2 件/台")).waitFor();
    await used.getByText("1 件/台", exact("1 件/台")).waitFor();
    assert(await used.locator(".eng-model-usage time").count() === 2 &&
      await used.locator(".eng-model-personal time").count() === Number(Boolean(v1.openedAt)),
      "业务使用来自交接事件，个人查看时间来自打开前的记录");
    await live.screenshot({ path: "output/playwright/engineering-model-usage.png", animations: "disabled" });

    await close();
    await live.waitForFunction(() => document.activeElement?.id === "engineering-model-search");
    assert(await search.getAttribute("placeholder") === "S00051" && await links.getAttribute("aria-pressed") === "true",
      "关闭后保留搜索词、筛选和键盘焦点");
    await viewed.click();
    await row(1).waitFor();
    assert(await row(2).count() === 0, "本次查看写入本人近期记录，原单查询仍生效");
    await viewed.click();

    await search.fill("S00050");
    await option(2).waitFor();
    await search.press("Escape");
    await live.setViewportSize({ width: 690, height: 460 });
    const working = live.getByRole("group", exact("技术任务状态")).getByRole("button", exact("处理中"));
    await working.click();
    await row(2).scrollIntoViewIfNeeded();
    const beforeScroll = await scroll();
    const beforeTaskUrl = live.url();
    assert(beforeScroll > 0, "在真实的滚动位置检查返回");
    await verifyModel(2, () => row(2).click());
    await popup.getByText("A3 · 不锈钢", exact("A3 · 不锈钢")).waitFor();
    const v2Links = popup.getByRole("tabpanel", { name: /^关联单据/ });
    const target = v2Links.getByRole("button", { name: /S00050.*明细 02.*A1/ });
    await target.waitFor();
    assert(await v2Links.getByRole("button").count() === 1, "同单号的 V02 只显示第 02 项");
    await target.click();
    await drawer.getByRole("heading", exact("端子安装板")).waitFor();
    await drawer.getByText("S00050 · A1 · 明细 02", exact("S00050 · A1 · 明细 02")).waitFor();
    assert(await popup.count() === 0 && live.url() === beforeTaskUrl, "关联项打开已有技术明细并保持工作台地址");
    await drawer.getByRole("button", exact("关闭任务详情")).click();
    await drawer.waitFor({ state: "hidden" });
    await live.waitForFunction(() => document.activeElement?.textContent.includes("NODO-A3-02"));
    assert(await working.getAttribute("aria-pressed") === "true" && await scroll() === beforeScroll &&
      await search.getAttribute("placeholder") === "S00050", "原明细关闭后搜索、筛选和滚动均保留");

    const stale = await context.request.get(origin + models + "/accessory-model-1?version=99");
    assert(stale.status() === 409, "服务端拒绝串版读取");
    const afterPeer = await records(peer);
    assert(afterPeer.every(item => item.openedAt === null) && (await records()).filter(item => item.openedAt).length >= 2,
      "两个技术员共用单据关联，查看时间按人记录");

    await live.setViewportSize({ width: 1440, height: 900 });
    await live.goto(home);
    await row(1).waitFor();
    const review = live.getByRole("region", exact("最近核对"));
    const left = await review.boundingBox();
    const right = await card.boundingBox();
    assert(Math.abs(left.y - right.y) <= 1 && right.x > left.x + left.width, "桌面两张卡并排且顶部对齐");
    await live.mouse.move(20, 60);
    await live.screenshot({ path: "output/playwright/engineering-recent-resources.png", animations: "disabled" });

    await live.route(/\/api\/engineering\/models\/accessory-model-1\?version=1$/, async route => {
      const response = await route.fetch();
      const data = await response.json();
      data.documents = Array.from({ length: 12 }, (_, index) => ({
        ...data.documents[index % data.documents.length], taskId: String(index),
      }));
      await route.fulfill({ response, json: data });
    }, { times: 1 });
    await row(1).click();
    const longPanel = popup.getByRole("tabpanel", { name: /^关联单据/ });
    await longPanel.getByRole("button").last().waitFor();
    const scrolling = await longPanel.evaluate(element => {
      const frame = element.closest(".price-modal-preview");
      element.scrollTop = element.scrollHeight;
      return element.scrollTop > 0 && frame.scrollTop === 0 && frame.getBoundingClientRect().height <= 521;
    });
    assert(scrolling, "关联记录多时仅右侧列表滚动");
    await close();
    await live.setViewportSize({ width: 390, height: 780 });
    await search.fill("S00050");
    await option(1).waitFor();
    await links.click();
    assert(await links.getAttribute("aria-pressed") === "true" &&
      await card.evaluate(element => element.scrollWidth <= element.clientWidth + 1),
      "窄屏候选展开时仍可点筛选，卡片无横向溢出");

    await live.setViewportSize({ width: 1440, height: 900 });
    await live.goto(origin + "/project-workbench.html?view=prices&library=accessory");
    await live.getByRole("button", { name: /NODO-A3-01$/ }).click();
    const original = live.locator(".price-modal-model[data-state='open']");
    await original.getByText("V01", exact("V01")).waitFor();
    await original.getByRole("button", exact("下一款")).click();
    await original.getByText("V02", exact("V02")).waitFor();
    await original.getByRole("button", exact("关闭弹窗")).click();
    assert(new URL(live.url()).searchParams.get("view") === "prices" && errors.length === 0,
      "价格库入口可切换型号，且验收过程中没有页面异常");
    return [
      "全量资料可按型号或单号查找，两个筛选可以叠加",
      "V01 在 840 × 520 范围内原位预览，模型转动及复位可用",
      "关联单据、交接时间和用量来自实际选用的报价明细",
      "同单 V02 打开第 02 项原明细，关闭恢复焦点、筛选和滚动",
      "错版读取被拒绝，技术员查看记录隔离",
      "关联记录过多时右栏内部滚动，窄屏筛选可用",
      "桌面卡片齐顶，价格库原入口和型号切换可用",
    ];
  } finally {
    await context.close();
  }
}

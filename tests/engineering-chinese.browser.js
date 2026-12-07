// Read an engineering acceptance fixture with a saved AE-202 A4 return point.
async page => {
  const url = new URL(page.url());
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  assert(url.hostname === "127.0.0.1", "只在本机技术验收预览运行");
  const context = await page.context().browser().newContext({ viewport: { width: 1440, height: 920 }, locale: "zh-CN" });
  const tab = await context.newPage();
  tab.setDefaultTimeout(7500);
  const queue = tab.getByRole("region", { name: "技术待办", exact: true });
  const tracking = tab.getByRole("region", { name: "补件追踪", exact: true });
  const history = tab.getByRole("region", { name: "任务交接时间线", exact: true });
  const locate = tracking.getByRole("button", { name: "定位图纸标注", exact: true });
  const english = /\b(?:Today|Yesterday|Now|updates?|[0-9]+[mh]|Sort by|Clear search|Close dialog|minutes? ago|hours? ago)\b/i;
  try {
    const queueData = await (await tab.request.get(url.origin + "/api/engineering")).json();
    const cabinet = queueData.tasks.find(task => task.quoteCode === "S00048" && task.lineNumber === 1 && task.returnPoint);
    assert(cabinet && cabinet.events.some(event => event.action === "技术退回"), "缺少带标注的 B1 验收明细");

    const now = new Date("2026-12-07T10:00:00+08:00");
    const makeReturn = (id, name, minutes) => ({
      ...cabinet, id, name, state: "supplement", resubmitted: false,
      events: [{ action: "技术退回", actor: "周临", note: "核对图纸", at: new Date(+now - minutes * 60_000).toISOString() }],
    });
    const waiting = [
      makeReturn("chinese-first", "等补柜体", 7),
      makeReturn("chinese-second", "等补安装板", 120),
    ];
    let newRecord = false;
    const queueRoute = "**/api/engineering";
    await tab.clock.setFixedTime(now);
    await tab.route(queueRoute, route => route.fulfill({ json: { ...queueData, tasks: newRecord
      ? [...waiting, makeReturn("chinese-added", "新到补件", 0)] : waiting } }));
    await tab.goto(url.href);
    const total = tracking.getByRole("status");
    await total.getByText("2 待补", { exact: true }).waitFor();
    const firstTask = tracking.getByRole("button", { name: /^等补柜体/ });
    const secondTask = tracking.getByRole("button", { name: /^等补安装板/ });
    await firstTask.press("ArrowDown");
    assert(await secondTask.evaluate(button => button === document.activeElement), "方向键在补件任务间移动");
    await secondTask.press("Enter");
    assert(await secondTask.getAttribute("aria-expanded") === "true" && await firstTask.getAttribute("aria-expanded") === "false",
      "展开第二条时第一条原位收起");
    newRecord = true;
    await queue.getByRole("button", { name: "刷新技术待办", exact: true }).click();
    await total.getByText("3 待补", { exact: true }).waitFor();
    await tracking.getByRole("button", { name: /^新到补件/ }).waitFor();
    const activeQuest = tracking.getByRole("region", { name: /^等补安装板/ });
    assert(await secondTask.getAttribute("aria-expanded") === "true" &&
      await activeQuest.getByRole("list", { name: "补件进度", exact: true }).getByText("销售补件", { exact: true }).isVisible() &&
      !english.test(await tracking.ariaSnapshot()), "新任务重排时按任务编号保持展开，进度和计数采用中文");

    await tab.unroute(queueRoute);
    await tab.clock.setFixedTime(new Date());
    await tab.reload();
    await locate.waitFor();
    await queue.getByRole("button", { name: "按截止日排序", exact: true }).click();
    await queue.getByRole("button", { name: /^按截止日排序，当前(升|降)序$/ }).waitFor();
    const search = queue.getByRole("searchbox");
    await search.fill("AE-202");
    await queue.getByRole("button", { name: "清除搜索", exact: true }).click();
    assert(await search.inputValue() === "", "中文清除按钮能清空筛选");
    const record = tracking.getByRole("button", { name: /^AE-202 双门控制柜/ });
    await record.press("Enter");
    assert(await record.getAttribute("aria-expanded") === "false", "任务支持键盘收起");
    await record.press("Space");
    await locate.waitFor();
    await tracking.getByRole("button", { name: "打开明细", exact: true }).click();
    const drawer = tab.getByRole("dialog", { name: "任务详情", exact: true });
    await drawer.locator("summary").filter({ hasText: "交接记录" }).click();
    await history.waitFor();
    assert(!english.test(await history.ariaSnapshot()) && (await history.innerText()).includes("条更新"),
      "任务抽屉中的交接记录使用同一份中文文案");
    await drawer.getByRole("button", { name: "关闭任务详情", exact: true }).click();
    await drawer.waitFor({ state: "hidden" });
    await tracking.getByRole("heading", { name: "补件追踪", exact: true }).click();
    await locate.hover();

    await locate.click();
    const drawing = tab.getByRole("dialog", { name: "AE-202 双门控制柜 · B1", exact: true });
    const pin = drawing.locator(".sel-paper:not([hidden]) .sel-pin");
    await pin.waitFor();
    const coordinates = await pin.evaluate(marker => [parseFloat(marker.style.left), parseFloat(marker.style.top)]);
    const point = cabinet.returnPoint;
    const a4 = cabinet.supplements.find(file => file.id === point.file);
    const canvas = drawing.locator(".sel-paper:not([hidden]) canvas");
    assert(await canvas.getAttribute("aria-label") === a4.name + " 第 " + point.page + " 页" &&
      Math.abs(coordinates[0] - point.x * 100) < .01 && Math.abs(coordinates[1] - point.y * 100) < .01, "原 A4 图页及标注坐标能够定位");
    const close = drawing.getByRole("button", { name: "关闭图纸预览", exact: true });
    await close.waitFor();
    await close.click();
    await drawing.waitFor({ state: "hidden" });
    await tab.waitForFunction(() => document.activeElement?.textContent?.trim() === "定位图纸标注");
    return { checks: ["多任务重排、方向键和中文计数", "排序、清除搜索及键盘展开", "交接记录中文化", "A4 定位、中文关闭和焦点返回"] };
  } finally {
    await context.close();
  }
}

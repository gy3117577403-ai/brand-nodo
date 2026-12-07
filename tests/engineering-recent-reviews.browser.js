// Open the technical preview seeded by engineering_recent_reviews_fixture.py.
async page => {
  const origin = new URL(page.url()).origin;
  const homeUrl = origin + "/project-workbench.html?view=dashboard";
  const exact = name => ({ name, exact: true });
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const context = await page.context().browser().newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
  const live = await context.newPage();
  live.setDefaultTimeout(8000);
  const errors = [];
  live.on("pageerror", error => errors.push(error.message));
  const recentCard = tab => tab.getByRole("region", exact("最近核对"));
  const originalDetail = tab => tab.getByRole("dialog", exact("任务详情"));

  try {
    const response = await live.request.get(origin + "/api/engineering");
    const payload = await response.json();
    const { tasks } = payload;
    const cabinet = tasks.find(task => task.quoteCode === "S00048" && task.drawingRevision === "B1");
    const panel = tasks.find(task => task.quoteCode === "S00048" && task.drawingRevision === "A1");
    const pending = tasks.find(task => task.quoteCode === "S00048" && task.drawingRevision === "B2");
    const bracket = tasks.find(task => task.name === "线槽固定支架");
    const colleague = tasks.find(task => task.name === "接地支架");
    assert(response.ok() && cabinet?.state === "done" && panel?.state === "superseded" &&
      pending?.state === "pending" && bracket?.assignedToMe && !colleague?.assignedToMe &&
      Date.parse(panel.updated) > Date.parse(cabinet.updated), "验收库含同单的已核对、已换版和待接收明细");

    await live.goto(homeUrl);
    const main = live.getByRole("main", exact("技术工作台"));
    const recent = recentCard(live);
    const queue = main.getByRole("region", exact("技术待办"));
    const rows = recent.getByRole("listitem");
    await recent.getByRole("heading", exact("最近核对")).waitFor();
    assert(await rows.count() === 3 && await main.getByRole("button", exact("办理记录")).count() === 1 &&
      await recent.getByRole("button", exact("办理记录")).isVisible(), "首页三条记录共用一个办理记录入口");
    const expected = [cabinet, panel, bracket];
    for (const [index, task] of expected.entries()) {
      const row = rows.nth(index).getByRole("button");
      const completed = task.events.find(event => event.action === "完成核对");
      assert(await row.getAttribute("data-task-key") === task.id &&
        Date.parse(await row.locator("time").getAttribute("datetime")) === Date.parse(completed.at),
        "按完成核对事件排，不把换版更新时间算为完成时间");
      await row.getByText(task.conclusion, { exact: true }).waitFor();
    }
    const first = rows.nth(0).getByRole("button");
    const second = rows.nth(1).getByRole("button");
    await second.getByText("已换版", { exact: true }).waitFor();
    const cardBox = await recent.boundingBox();
    const queueBox = await queue.boundingBox();
    assert(cardBox.y > queueBox.y + queueBox.height &&
      Math.abs(cardBox.x - queueBox.x) < 1 && cardBox.width / queueBox.width > .55 && cardBox.width / queueBox.width < .60,
      "新卡放在待办下方并左对齐，占桌面下方约七列");
    await live.screenshot({ path: "output/playwright/engineering-recent-reviews.png", animations: "disabled" });
    const results = ["本人最近三条、完成事件时间、有换版标记、单一入口和左栏布局"];

    const waiting = main.getByRole("button", exact("待补资料"));
    await waiting.click();
    const waitingUrl = live.url();
    await first.press("Enter");
    const detail = originalDetail(live);
    await detail.getByText("S00048 · B1 · 明细 01", { exact: true }).waitFor();
    await detail.getByText(cabinet.conclusion, { exact: true }).waitFor();
    assert(await first.getAttribute("aria-expanded") === "true" &&
      await detail.getByRole("button", exact("上一条")).isDisabled() &&
      await detail.getByRole("button", exact("接单")).count() === 0, "点最近核对直接打开已办理原单");
    const drawerNode = await detail.elementHandle();
    await detail.getByRole("button", { name: /^B1 主原图/ }).click();
    const drawing = live.getByRole("dialog", { name: /AE-202 双门控制柜.*B1/ });
    await drawing.locator(".sel-paper:not([hidden]) canvas").waitFor();
    const download = await drawing.getByRole("link", exact("下载原图")).getAttribute("href");
    assert(new URL(download, origin).pathname.endsWith("/" + cabinet.id + "/files/" + cabinet.originalFileId),
      "B1 调用同一任务记录的原图");
    await live.keyboard.press("Escape");
    await drawing.waitFor({ state: "hidden" });
    await detail.getByRole("button", exact("下一条")).click();
    await detail.getByText("S00048 · A1 · 明细 02", { exact: true }).waitFor();
    await detail.getByText(panel.conclusion, { exact: true }).waitFor();
    assert(await drawerNode.evaluate(el => el === document.getElementById("engineering-task-detail")) &&
      await second.getAttribute("aria-expanded") === "true" && await waiting.getAttribute("aria-pressed") === "true" &&
      live.url() === waitingUrl, "同单明细在同一抽屉切换，待办筛选和地址都保留");
    await live.screenshot({ path: "output/playwright/engineering-recent-review-open.png", animations: "disabled" });
    await live.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });
    await live.waitForFunction(id => document.activeElement?.getAttribute("data-task-key") === id, panel.id);
    results.push("键盘打开、准确定位 B1/A1、实际 PDF、保留待办筛选、关闭恢复焦点");

    await recent.getByRole("button", exact("办理记录")).click();
    await main.getByRole("heading", exact("办理记录")).waitFor();
    await live.waitForFunction(() => document.activeElement?.id === "engineering-tasks-title");
    await main.getByRole("button", { name: /柜门限位片/ }).waitFor();
    assert(await recent.count() === 0 && new URL(live.url()).searchParams.get("reviewStatus") === "done",
      "卡头打开原有全部办理记录");
    await main.getByRole("button", exact("返回待办")).click();
    await recent.getByRole("heading", exact("最近核对")).waitFor();
    await live.waitForFunction(() => document.activeElement?.matches(".eng-recent-reviews .eng-history-button"));
    assert(await waiting.getAttribute("aria-pressed") === "true", "返回待办恢复原筛选");
    results.push("原办理记录入口与返回筛选");

    const listPage = await context.newPage();
    const morePending = Array.from({ length: 18 }, (_, index) => ({
      ...pending, id: "pending-" + index, name: "安装件 " + (index + 1), lineNumber: index + 1,
    }));
    await listPage.route("**/api/engineering", route => route.fulfill({ json: { ...payload, tasks: [...tasks, ...morePending] } }));
    await listPage.setViewportSize({ width: 1040, height: 620 });
    await listPage.goto(homeUrl);
    await recentCard(listPage).getByRole("heading", exact("最近核对")).waitFor();
    const viewport = listPage.locator(".eng-table");
    const offset = await viewport.evaluate(el => { el.scrollTop = 145; return el.scrollTop; });
    assert(offset > 0, "长待办仍可内部滚动");
    await recentCard(listPage).getByRole("button", { name: /^AE-202/ }).click();
    await originalDetail(listPage).getByText(cabinet.conclusion, { exact: true }).waitFor();
    assert(await viewport.evaluate(el => el.scrollTop) === offset, "打开最近核对不会重置长待办滚动");
    await listPage.keyboard.press("Escape");
    await originalDetail(listPage).waitFor({ state: "hidden" });
    await listPage.setViewportSize({ width: 390, height: 790 });
    assert(await recentCard(listPage).evaluate(el => el.scrollWidth <= el.clientWidth + 1),
      "窄屏卡片及文字没有横向溢出");

    const empty = await context.newPage();
    await empty.route("**/api/engineering", route => route.fulfill({ json: { ...payload, tasks: [pending, colleague] } }));
    await empty.goto(homeUrl);
    await empty.getByRole("button", { name: /端子安装板/ }).waitFor();
    assert(await recentCard(empty).count() === 0 &&
      await empty.getByRole("button", exact("办理记录")).count() === 1, "无本人完成记录时只提供办理记录入口");
    assert(errors.length === 0, errors.join("\n"));
    results.push("长待办滚动、窄屏及无本人完成记录的页面");
    return results;
  } finally {
    await context.close();
  }
}

// Sales and engineering must use a fresh database from engineering_homepage_fixture.py.
async page => {
  const start = new URL(page.url());
  const engineeringOrigin = start.origin;
  const salesOrigin = "http://127.0.0.1:" + (start.searchParams.get("salesPort") ?? "53261");
  const supplement = start.searchParams.get("supplement");
  const exact = name => ({ name, exact: true });
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const browser = page.context().browser();
  const engineeringContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
  const salesContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
  const engineering = await engineeringContext.newPage();
  const sales = await salesContext.newPage();
  const results = [];
  const errors = [];
  for (const tab of [engineering, sales]) {
    tab.setDefaultTimeout(8000);
    tab.on("pageerror", error => errors.push(error.message));
  }

  try {
    const initial = await (await engineering.request.get(engineeringOrigin + "/api/engineering")).json();
    assert(supplement && initial.member === "周临" && initial.tasks.length === 2 &&
      initial.tasks.every(task => task.state === "pending" && task.events.length === 1 && task.quoteCode === "S00048") &&
      initial.tasks.some(task => task.drawingRevision === "B1") && initial.tasks.some(task => task.drawingRevision === "A1"),
    "必须使用全新的双待办验收库");

    await engineering.goto(engineeringOrigin + "/");
    const main = engineering.getByRole("main", exact("技术工作台"));
    const queue = main.getByRole("region", exact("技术待办"));
    const detail = main.getByRole("complementary", exact("任务详情"));
    const table = main.getByRole("table", exact("技术任务列表"));
    const cabinetRow = table.getByRole("button", { name: /AE-202 双门控制柜/ });
    const panelRow = table.getByRole("button", { name: /端子安装板/ });
    const cabinetHeading = detail.getByRole("heading", exact("AE-202 双门控制柜"));
    const firstRow = table.locator("tbody tr").first();
    await cabinetHeading.waitFor();
    const separator = main.getByRole("separator", exact("技术待办"));
    const left = await queue.boundingBox();
    const right = await detail.boundingBox();
    assert(Math.abs(left.y - right.y) < 1 && Math.abs(left.width / (left.width + right.width) - .55) < .02,
      "桌面两栏顶部对齐且接近 55/45");
    assert(Math.abs((await firstRow.boundingBox()).height - 54) <= 1, "桌面待办行高 54 px");
    assert(await cabinetRow.getAttribute("aria-pressed") === "true", "当前行处于选中态");
    assert(await cabinetHeading.evaluate(element => getComputedStyle(element).fontSize) === "20px", "右侧标题 20 px");
    await engineering.screenshot({ path: "output/playwright/engineering-homepage-pending.png", animations: "disabled" });

    const handle = await separator.boundingBox();
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await engineering.mouse.move(x, y);
    await engineering.mouse.down();
    await engineering.mouse.move(x - 92, y, { steps: 8 });
    await engineering.mouse.up();
    await engineering.waitForFunction(width => document.querySelector("#engineering-tasks").getBoundingClientRect().width < width - 55,
      left.width);
    const resized = await queue.boundingBox();
    await separator.focus();
    await engineering.keyboard.press("ArrowRight");
    await engineering.waitForFunction(width => document.querySelector("#engineering-tasks").getBoundingClientRect().width > width + 4,
      resized.width);
    await main.locator("#engineering-queue-pane:not([data-free])").waitFor();
    const adjusted = await queue.boundingBox();
    const dateHeader = table.getByRole("button", { name: /截止日/ });
    await dateHeader.click();
    await firstRow.getByRole("button", { name: /AE-202 双门控制柜/ }).waitFor();
    await dateHeader.click();
    await firstRow.getByRole("button", { name: /端子安装板/ }).waitFor();
    await cabinetRow.press("ArrowUp");
    await detail.getByRole("heading", exact("端子安装板")).waitFor();
    assert(await panelRow.getAttribute("aria-pressed") === "true", "方向键选中相邻实际显示行");
    assert(Math.abs((await queue.boundingBox()).width - adjusted.width) < 2, "列表排序和切行不改变分栏宽度");
    await main.getByRole("button", exact("刷新技术待办")).click();
    await detail.getByRole("heading", exact("端子安装板")).waitFor();
    await cabinetRow.locator("xpath=ancestor::tr").getByRole("cell", { name: /^\d{4}-\d{2}-\d{2}$/ }).click();
    await cabinetHeading.waitFor();
    results.push("55／45 分栏、54 px 行高、鼠标与键盘缩放、交期排序、整行与方向键切换、刷新保留选中");

    const claim = detail.getByRole("button", exact("接单"));
    const claimApi = /\/api\/engineering\/[^/]+\/claim$/;
    await engineering.route(claimApi, route => route.fulfill({
      status: 409, json: { error: "任务状态已更新，请刷新后再接单。" },
    }), { times: 1 });
    await claim.click();
    await queue.getByRole("alert").filter({ hasText: "任务状态已更新，请刷新后再接单。" }).waitFor();
    assert(await claim.getAttribute("data-state") === "idle", "失败反馈后回到可操作状态");

    let releaseClaim;
    const networkGate = new Promise(resolve => { releaseClaim = resolve; });
    await engineering.route(claimApi, async route => { await networkGate; await route.continue(); }, { times: 1 });
    await claim.click();
    try {
      await detail.locator('button[data-state="pending"]').waitFor();
    } finally {
      releaseClaim();
    }
    await detail.locator('button[data-state="success"]').waitFor();
    await detail.getByRole("button", exact("完成核对")).waitFor();
    assert(await main.getByRole("button", exact("处理中")).getAttribute("aria-pressed") === "true",
      "服务器确认后自动进处理中");
    results.push("Arc Action Button 等待服务端、失败恢复和成功反馈，自动切换处理阶段");

    await detail.getByRole("button", exact("退回补资料")).click();
    const returnDialog = engineering.getByRole("dialog", exact("退回补资料"));
    await returnDialog.getByLabel("需要补充的资料").fill("请补 A4 安装孔距和右门定位基准。");
    await returnDialog.getByRole("button", exact("确认退回")).click();
    await detail.getByRole("heading", exact("等待销售补资料")).waitFor();
    await sales.goto(salesOrigin + "/project-workbench.html?view=dashboard");
    const todo = sales.getByRole("region", { name: /我的待办/ });
    await todo.getByRole("link", { name: /S00048.*AE-202.*去补资料/ }).click();
    const quote = sales.getByRole("region", exact("报价选型"));
    await quote.getByRole("button", exact("补资料并重提")).click();
    const add = sales.getByRole("dialog", exact("补资料并重提"));
    const supplementNote = "已补 A4 孔距 160 × 120 mm 与右门定位基准，主图仍为 B1。";
    await add.getByLabel("补件说明").fill(supplementNote);
    await add.locator('input[type="file"]').setInputFiles(supplement);
    await add.getByRole("button", exact("提交补件")).click();
    await quote.getByText("补件待复核", { exact: true }).waitFor();

    await engineering.goto(engineeringOrigin + "/");
    await cabinetHeading.waitFor();
    await detail.getByRole("region", exact("本次补件")).getByText(supplementNote, { exact: true }).waitFor();
    const drawings = detail.getByRole("region", exact("原图与补件"));
    const original = drawings.getByRole("button", { name: /AE-202-B1\.pdf/ });
    const added = drawings.getByRole("button", { name: /AE-202-B1-A4安装孔位\.pdf/ });
    assert(Math.abs((await original.boundingBox()).y - (await added.boundingBox()).y) < 1, "主图和补图并排");
    await added.click();
    const viewer = engineering.getByRole("dialog", { name: /AE-202 双门控制柜.*B1/ });
    await viewer.locator(".sel-paper:not([hidden]) canvas").waitFor();
    await engineering.keyboard.press("Escape");
    await detail.locator("summary").filter({ hasText: "交接记录" }).click();
    const timeline = detail.getByRole("region", exact("任务交接时间线"));
    const latest = timeline.getByRole("button", { name: /销售补件重提/ });
    assert((await timeline.getByRole("listitem").first().textContent()).includes("销售补件重提"),
      "最新一次补件在交接记录最前");
    await latest.click();
    await timeline.getByText(supplementNote, { exact: true }).waitFor();
    await latest.press("ArrowDown");
    const returned = timeline.getByRole("button", { name: /技术退回/ });
    assert(await returned.evaluate(el => el === document.activeElement),
      "Timeline 键盘切换真实事件");
    const detailId = await latest.getAttribute("aria-controls");
    await engineering.waitForFunction(id => {
      const block = document.getElementById(id);
      return block && block.getBoundingClientRect().height >= block.scrollHeight - 1 &&
        getComputedStyle(block.firstElementChild).opacity === "1";
    }, detailId);
    await returned.blur();
    await engineering.mouse.move(4, 4);
    await engineering.screenshot({ path: "output/playwright/engineering-homepage-resubmitted.png", animations: "disabled" });
    results.push("退回、销售在原明细补件、右栏突出最新补件，并排阅图及 Timeline 展开与键盘导航");

    await detail.getByRole("button", exact("接单")).click();
    await detail.getByRole("button", exact("完成核对")).click();
    const finish = engineering.getByRole("dialog", exact("完成核对"));
    const conclusion = "已核对 B1 原图及 A4 孔位补图，孔距 160 × 120 mm，可提交核算。";
    await finish.getByLabel("核对结论").fill(conclusion);
    await finish.getByRole("button", exact("保存结论")).click();
    await detail.getByRole("region", exact("核对结论")).getByText(conclusion, { exact: true }).waitFor();
    await detail.getByText("销售可提交核算", { exact: true }).waitFor();
    await engineering.screenshot({ path: "output/playwright/engineering-homepage-completed.png", animations: "disabled" });
    await sales.reload();
    await quote.getByRole("button", exact("提交核算（1）")).waitFor();
    assert(await quote.getByRole("button", exact("提交核算（1）")).isEnabled(), "技术完成后原单可交核算");

    await engineering.setViewportSize({ width: 780, height: 900 });
    await separator.waitFor({ state: "detached" });
    assert((await detail.boundingBox()).y > (await queue.boundingBox()).y, "较窄窗口使用纵向队列及详情");
    assert(errors.length === 0, errors.join("\n"));
    results.push("完成后结论置顶、原报价恢复可提交核算，窄窗口两栏变为上下");
    return results;
  } finally {
    await engineeringContext.close();
    await salesContext.close();
  }
}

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
    const detail = engineering.getByRole("dialog", exact("任务详情"));
    const table = main.getByRole("table", exact("技术任务列表"));
    const cabinetRow = table.getByRole("button", { name: /AE-202 双门控制柜/ });
    const panelRow = table.getByRole("button", { name: /端子安装板/ });
    const cabinetHeading = detail.getByRole("heading", exact("AE-202 双门控制柜"));
    const firstRow = table.locator("tbody tr").first();
    await cabinetRow.waitFor();
    const listBox = await queue.boundingBox();
    assert(Math.abs(listBox.width - 1160) <= 1 && Math.abs(listBox.x * 2 + listBox.width - 1440) < 2,
      "桌面居中的待办最大宽度为 1160 px");
    assert(Math.abs((await firstRow.boundingBox()).height - 56) <= 1 &&
      await cabinetRow.locator("strong").evaluate(element => getComputedStyle(element).fontSize) === "16px",
      "待办行高 56 px，型号 16 px");
    assert(await detail.count() === 0 && await cabinetRow.getAttribute("aria-expanded") === "false",
      "首屏只打开待办");

    const dateHeader = table.getByRole("button", { name: /截止日/ });
    await dateHeader.click();
    await firstRow.getByRole("button", { name: /AE-202 双门控制柜/ }).waitFor();
    await dateHeader.click();
    await firstRow.getByRole("button", { name: /端子安装板/ }).waitFor();
    await cabinetRow.press("ArrowUp");
    assert(await panelRow.evaluate(element => element === document.activeElement) && await detail.count() === 0,
      "方向键可先浏览，详情应在明确打开后出现");
    await panelRow.press("Enter");
    await detail.getByRole("heading", exact("端子安装板")).waitFor();
    assert(await panelRow.getAttribute("aria-expanded") === "true", "方向键和 Enter 打开正确的 A1 明细");
    const opened = await detail.elementHandle();
    assert(Math.abs((await detail.boundingBox()).width - 480) < 1 &&
      await detail.getAttribute("aria-modal") === null &&
      await detail.getByRole("heading", exact("端子安装板")).evaluate(element => getComputedStyle(element).fontSize) === "20px",
      "桌面详情抽屉 480 px，标题 20 px");
    await main.getByRole("button", exact("刷新技术待办")).click();
    await detail.getByRole("heading", exact("端子安装板")).waitFor();
    await cabinetRow.locator("xpath=ancestor::tr").getByRole("cell", { name: /S00048.*B1.*明细 01/ }).click();
    await cabinetHeading.waitFor();
    assert(await opened.evaluate(element => element === document.querySelector("#engineering-task-detail")) &&
      Math.abs((await queue.boundingBox()).width - listBox.width) < 1,
      "点下一项只切换内容，详情与列表原位保留");
    await engineering.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });
    await engineering.waitForFunction(() => document.activeElement?.textContent?.includes("AE-202 双门控制柜"));
    assert(await cabinetRow.getAttribute("aria-expanded") === "false" &&
      await main.getByRole("button", exact("待接收")).getAttribute("aria-pressed") === "true",
      "关闭详情返回 B1 行并保留待接收筛选");
    await cabinetRow.click();
    await cabinetHeading.waitFor();
    results.push("1160 px 单列、56 px 行高、型号字号、交期排序、整行与方向键、更换明细保留原抽屉、关闭返回");

    const claim = detail.getByRole("button", exact("接单"));
    const claimApi = /\/api\/engineering\/[^/]+\/claim$/;
    await engineering.route(claimApi, route => route.fulfill({
      status: 409, json: { error: "任务状态已更新，请刷新后再接单。" },
    }), { times: 1 });
    await claim.click();
    await detail.getByRole("alert").filter({ hasText: "任务状态已更新，请刷新后再接单。" }).waitFor();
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
    assert(await detail.getByRole("button", exact("上一条")).isDisabled() &&
      await detail.getByRole("button", exact("下一条")).isDisabled(), "切换任务只遍历当前筛选，待接收的 A1 仍独立");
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
    await cabinetRow.click();
    await cabinetHeading.waitFor();
    await detail.getByRole("region", exact("本次补件")).getByText(supplementNote, { exact: true }).waitFor();
    const drawings = detail.getByRole("region", exact("原图与补件"));
    const original = drawings.getByRole("button", { name: /AE-202-B1\.pdf/ });
    const added = drawings.getByRole("button", { name: /AE-202-B1-A4安装孔位\.pdf/ });
    const mainBox = await original.boundingBox();
    const addedBox = await added.boundingBox();
    assert(addedBox.y >= mainBox.y + mainBox.height && Math.abs(addedBox.width - mainBox.width) < 1,
      "主图和补图各占一整行");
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
    results.push("退回、销售在原明细补件、抽屉突出最新补件和原要求、图纸分行及交接记录键盘导航");

    await detail.getByRole("button", exact("接单")).click();
    await detail.getByRole("button", exact("完成核对")).click();
    const finish = engineering.getByRole("dialog", exact("完成核对"));
    const conclusion = "已核对 B1 原图及 A4 孔位补图，孔距 160 × 120 mm，可提交核算。";
    await finish.getByLabel("核对结论").fill(conclusion);
    await finish.getByRole("button", exact("保存结论")).click();
    await detail.getByRole("region", exact("核对结论")).getByText(conclusion, { exact: true }).waitFor();
    await detail.getByText("销售可提交核算", { exact: true }).waitFor();
    await sales.reload();
    await quote.getByRole("button", exact("提交核算（1）")).waitFor();
    assert(await quote.getByRole("button", exact("提交核算（1）")).isEnabled(), "技术完成后原单可交核算");

    await detail.getByRole("button", exact("关闭任务详情")).click();
    await detail.waitFor({ state: "hidden" });
    await main.getByRole("heading", exact("办理记录")).waitFor();
    await cabinetRow.click();
    await detail.getByRole("region", exact("核对结论")).waitFor();
    await detail.getByRole("button", exact("关闭任务详情")).click();
    await detail.waitFor({ state: "hidden" });
    await main.getByRole("button", exact("返回待办")).click();
    assert(await main.getByRole("button", exact("处理中")).getAttribute("aria-pressed") === "true", "从办理记录回到原来的筛选");
    assert(errors.length === 0, errors.join("\n"));
    results.push("完成进入办理记录，可重开原结论并返回之前的筛选，原报价恢复可提交核算");
    return results;
  } finally {
    await engineeringContext.close();
    await salesContext.close();
  }
}

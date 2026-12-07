// Start the engineering preview with a fresh --ready database from engineering_homepage_fixture.py.
async page => {
  const origin = new URL(page.url()).origin;
  const exact = name => ({ name, exact: true });
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const browser = page.context().browser();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
  const live = await context.newPage();
  const projected = await context.newPage();
  const results = [];
  const errors = [];
  for (const testPage of [live, projected]) {
    testPage.setDefaultTimeout(8000);
    testPage.on("pageerror", error => errors.push(error.message));
  }
  const reminderCard = testPage => testPage.getByRole("region", exact("工程提醒"));
  const activePanel = (card, name) => card.getByRole("tabpanel", exact(name));
  const taskDetail = testPage => testPage.getByRole("complementary", exact("任务详情"));
  const taskTable = testPage => testPage.getByRole("table", exact("技术任务列表"));

  try {
    const initial = await (await live.request.get(origin + "/api/engineering")).json();
    const cabinet = initial.tasks?.find(task => task.quoteCode === "S00048" && task.drawingRevision === "B1");
    const panel = initial.tasks?.find(task => task.quoteCode === "S00048" && task.drawingRevision === "A1");
    assert(cabinet?.resubmitted && panel?.state === "pending" && initial.tasks.length === 2 &&
      cabinet.lineNumber === 1 && panel.lineNumber === 2 && cabinet.id !== panel.id,
      "使用包含 B1 重提和 A1 初次交接的真实双明细验收库");

    await live.goto(origin + "/project-workbench.html?view=dashboard");
    const reminders = reminderCard(live);
    const deadline = activePanel(reminders, "临期");
    const cabinetDue = deadline.getByRole("button", { name: /AE-202 双门控制柜/ });
    await cabinetDue.waitFor();
    const queue = live.getByRole("region", exact("技术待办"));
    const queueBox = await queue.boundingBox();
    const reminderBox = await reminders.boundingBox();
    const deadlineRow = await cabinetDue.boundingBox();
    assert(reminderBox.y - queueBox.y - queueBox.height >= 10 && Math.abs(reminderBox.width - queueBox.width) < 1,
      "工程提醒与技术待办等宽，并排在其下方");
    assert(Math.abs(deadlineRow.height - 46) <= 1, "桌面提醒行约 46 px");
    assert(await deadline.getByRole("button").count() === 1 &&
      await cabinetDue.locator("time").getAttribute("datetime") === cabinet.due,
      "真实临期只显示 AE-202 和原截止日");
    await live.screenshot({ path: "output/playwright/engineering-reminders-deadlines.png", animations: "disabled" });
    results.push("桌面布局、46 px 行高、默认临期、真实截止日期");

    const tabs = reminders.getByRole("tablist", exact("工程提醒分类"));
    await tabs.getByRole("tab", exact("临期")).press("ArrowRight");
    const latest = activePanel(reminders, "最新交接");
    const cabinetHandoff = latest.getByRole("button", { name: /AE-202 双门控制柜.*销售补件重提/ });
    const panelHandoff = latest.getByRole("button", { name: /端子安装板.*销售交接/ });
    await cabinetHandoff.waitFor();
    assert(await latest.getByRole("button").count() === 2 &&
      await latest.getByRole("button").first().getAttribute("aria-current") === "true",
      "重提排在最上，同单号留下两条可区分的明细");
    assert(await cabinetHandoff.locator("time").getAttribute("datetime") === cabinet.events.at(-1).at,
      "提醒时间取自真实重提事件");

    await queue.getByRole("button", exact("处理中")).click();
    const panelBox = await panelHandoff.boundingBox();
    await panelHandoff.click({ position: { x: panelBox.width - 9, y: panelBox.height / 2 } });
    const detail = taskDetail(live);
    await detail.getByRole("heading", exact(panel.name)).waitFor();
    assert(await queue.getByRole("button", exact("待接收")).getAttribute("aria-pressed") === "true",
      "从另一状态点击提醒自动切回目标所属筛选");
    assert(await panelHandoff.getAttribute("aria-current") === "true" &&
      await taskTable(live).locator('button[aria-pressed="true"]').getAttribute("data-task-key") === panel.id,
      "点击提醒最右侧也选中同单号的 A1 第 02 项");
    await detail.getByRole("button", { name: /端子安装板.*A1/ }).waitFor();

    await cabinetHandoff.press("Enter");
    await detail.getByRole("heading", exact(cabinet.name)).waitFor();
    assert(await cabinetHandoff.evaluate(element => element === document.activeElement) &&
      await taskTable(live).locator('button[aria-pressed="true"]').getAttribute("data-task-key") === cabinet.id,
      "键盘回到 B1 第 01 项，焦点停留在可继续操作的提醒");
    await cabinetHandoff.blur();
    await live.mouse.move(4, 4);
    await live.screenshot({ path: "output/playwright/engineering-reminders-handoffs.png", animations: "disabled" });

    await detail.getByRole("button", { name: /AE-202-B1\.pdf/ }).click();
    const drawing = live.getByRole("dialog", { name: /AE-202 双门控制柜.*B1/ });
    await drawing.locator(".sel-paper:not([hidden]) canvas").waitFor();
    await live.keyboard.press("Escape");
    await drawing.waitFor({ state: "hidden" });
    results.push("最新交接键盘切换、整行命中、跨状态定位、S00048 两条明细和 AE-202 B1 原图");

    await live.setViewportSize({ width: 780, height: 830 });
    await live.getByRole("separator", exact("技术待办")).waitFor({ state: "detached" });
    assert((await reminders.boundingBox()).y > (await queue.boundingBox()).y &&
      (await detail.boundingBox()).y > (await reminders.boundingBox()).y,
      "窄窗口按技术待办、工程提醒、任务详情从上到下排列");
    results.push("窄窗口上下排布");

    // Keep the fixture unchanged. Only this browser page sees the deadline and history edge cases.
    await projected.clock.setFixedTime(new Date("2030-01-01T16:15:00Z"));
    const sample = (code, state, due, events = []) => ({
      ...cabinet, id: code, quoteCode: code, name: code, state, due, events, resubmitted: false,
    });
    const event = (action, at) => ({ action, at, actor: "林予安", note: "" });
    const extra = sample("REVIEW-OLDEST", "pending", "2029-12-30");
    const overdue = sample("REVIEW-OVERDUE", "supplement", "2029-12-31", [
      event("销售交接", "2030-01-01T15:45:00Z"),
    ]);
    const today = sample("REVIEW-TODAY", "pending", "2030-01-02", [
      event("销售交接", "2030-01-01T16:05:00Z"),
    ]);
    const soon = sample("REVIEW-SOON", "working", "2030-01-04", [
      event("销售交接", "2030-01-01T15:55:00Z"),
      event("销售补件重提", "2030-01-01T16:02:00Z"),
      event("技术接单", "2030-01-01T16:10:00Z"),
    ]);
    const future = sample("REVIEW-FUTURE", "pending", "2030-01-05", [
      event("销售交接", "2030-01-01T15:30:00Z"),
    ]);
    const undated = sample("REVIEW-UNDATED", "pending", "", [event("技术接单", "2030-01-01T16:12:00Z")]);
    const finished = ["done", "superseded"].map(state => sample("REVIEW-" + state, state, "2029-12-29", [
      event("销售交接", "2030-01-01T16:11:00Z"),
    ]));
    const padding = Array.from({ length: 12 }, (_, index) => sample("REVIEW-LATER-" + index, "pending", "2030-01-06"));
    let tasks = [future, ...padding, soon, ...finished, overdue, extra, undated, today];
    await projected.route("**/api/engineering", route => route.fulfill({ json: { member: initial.member, tasks } }));
    await projected.setViewportSize({ width: 1040, height: 620 });
    await projected.goto(origin + "/");
    const projectedCard = reminderCard(projected);
    const projectedDue = activePanel(projectedCard, "临期");
    await projectedDue.getByRole("button", { name: /REVIEW-OLDEST/ }).waitFor();
    const dueRows = projectedDue.getByRole("button");
    assert(await dueRows.count() === 3 && (await dueRows.nth(0).textContent()).includes("REVIEW-OLDEST") &&
      (await dueRows.nth(1).textContent()).includes("REVIEW-OVERDUE") &&
      (await dueRows.nth(2).textContent()).includes("今天到期"),
      "按上海日期排序，逾期优先，最多显示三行");
    await projectedDue.getByRole("button", { name: /REVIEW-TODAY/ }).click();
    const tableViewport = taskTable(projected).locator("xpath=ancestor::div[contains(@class,'eng-table')]");
    assert(await tableViewport.evaluate(element => {
      const row = element.querySelector('[aria-pressed="true"]').closest("tr").getBoundingClientRect();
      const view = element.getBoundingClientRect();
      return element.scrollTop > 0 && row.top >= view.top - 1 && row.bottom <= view.bottom + 1;
    }), "点击提醒把深处的任务带入可见待办区域");

    tasks = tasks.filter(task => task.id !== extra.id);
    await projected.getByRole("button", exact("刷新技术待办")).click();
    await projectedDue.getByRole("button", { name: /REVIEW-SOON/ }).waitFor();
    assert(await dueRows.count() === 3 && !(await projectedDue.textContent()).includes("REVIEW-FUTURE"),
      "今天和第二天边界均被纳入，第三天、无期、完成及换版被排除");
    await projectedDue.getByRole("button", { name: /REVIEW-SOON/ }).click();
    await taskDetail(projected).getByRole("heading", exact("REVIEW-SOON")).waitFor();
    assert(await projected.getByRole("button", exact("处理中")).getAttribute("aria-pressed") === "true",
      "临期点击可进入处理中任务");
    await projectedCard.getByRole("tab", exact("最新交接")).click();
    const projectedLatest = activePanel(projectedCard, "最新交接");
    const handoffRows = projectedLatest.getByRole("button");
    await handoffRows.first().waitFor();
    assert(await handoffRows.count() === 3 &&
      (await handoffRows.nth(0).textContent()).includes("REVIEW-TODAY") &&
      (await handoffRows.nth(1).textContent()).includes("销售补件重提") &&
      await handoffRows.nth(1).locator("time").textContent() === "00:02" &&
      await handoffRows.nth(2).locator("time").textContent() === "01-01 23:45",
      "最新交接按真实交接或重提时间排，不用技术接单时间，时间跨日正确");
    results.push("逾期优先、三条上限、到期范围、上海跨日、交接排序、滚动定位");

    tasks = [];
    await projected.reload();
    await activePanel(projectedCard, "临期").getByRole("status").filter({ hasText: "暂无逾期" }).waitFor();
    await projectedCard.getByRole("tab", exact("最新交接")).click();
    await activePanel(projectedCard, "最新交接").getByRole("status").filter({ hasText: "暂无销售交接或补件重提" }).waitFor();
    assert(errors.length === 0, errors.join("\n"));
    results.push("两页签空状态，无浏览器脚本异常");
    return results;
  } finally {
    await context.close();
  }
}

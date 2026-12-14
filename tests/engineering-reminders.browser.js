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
  const reminderCard = testPage => testPage.getByRole("dialog", exact("工程提醒"));
  const reminderTrigger = testPage => testPage.getByRole("button", exact("工程提醒"));
  const openReminders = async testPage => {
    await reminderTrigger(testPage).click();
    const card = reminderCard(testPage);
    await card.waitFor();
    return card;
  };
  const activePanel = (card, name) => card.getByRole("tabpanel", exact(name));
  const taskDetail = testPage => testPage.getByRole("dialog", exact("任务详情"));
  const taskTable = testPage => testPage.getByRole("table", exact("技术任务列表"));

  try {
    const initial = await (await live.request.get(origin + "/api/engineering")).json();
    const cabinet = initial.tasks?.find(task => task.quoteCode === "S00048" && task.drawingRevision === "B1");
    const panel = initial.tasks?.find(task => task.quoteCode === "S00048" && task.drawingRevision === "A1");
    assert(cabinet?.resubmitted && panel?.state === "pending" && initial.tasks.length === 2 &&
      cabinet.lineNumber === 1 && panel.lineNumber === 2 && cabinet.id !== panel.id,
      "使用包含 B1 重提和 A1 初次交接的真实双明细验收库");

    await live.goto(origin + "/project-workbench.html?view=dashboard");
    const queue = live.getByRole("region", exact("技术待办"));
    const detail = taskDetail(live);
    const table = taskTable(live);
    const cabinetRow = table.getByRole("button", { name: /AE-202 双门控制柜/ });
    const panelRow = table.getByRole("button", { name: /端子安装板/ });
    await cabinetRow.waitFor();
    assert(await detail.count() === 0 && await reminderCard(live).count() === 0 &&
      await table.locator('.eng-task-row[aria-expanded="true"]').count() === 0,
      "首次打开只显示待办");
    const initialFill = await queue.evaluate(element => ({
      surface: getComputedStyle(element).backgroundColor, edge: getComputedStyle(element).borderTopColor,
      canvas: getComputedStyle(document.querySelector(".workspace")).backgroundColor,
    }));
    assert(initialFill.surface === "rgb(255, 255, 255)" && initialFill.canvas === initialFill.surface &&
      initialFill.edge === "rgb(216, 206, 229)", "雪白表面、灰紫轮廓");
    await live.screenshot({ path: "output/playwright/engineering-task-drawer-list.png", animations: "disabled" });

    const reminders = await openReminders(live);
    const deadline = activePanel(reminders, "临期");
    const cabinetDue = deadline.getByRole("button", { name: /AE-202 双门控制柜/ });
    await cabinetDue.waitFor();
    const reminderBox = await reminders.boundingBox();
    const triggerBox = await reminderTrigger(live).boundingBox();
    const deadlineRow = await cabinetDue.boundingBox();
    assert(reminderBox.y >= triggerBox.y + triggerBox.height && reminderBox.width < 400,
      "工程提醒在列表工具栏下方展开为浮层");
    assert(Math.abs(deadlineRow.height - 46) <= 1, "桌面提醒行约 46 px");
    assert(await deadline.getByRole("button").count() === 1 &&
      await cabinetDue.locator("time").getAttribute("datetime") === cabinet.due,
      "真实临期只显示 AE-202 和原截止日");
    results.push("技术待办首屏、雪白和灰紫轮廓、提醒浮层、46 px 行高、默认临期和真实截止日期");

    const tabs = reminders.getByRole("tablist", exact("工程提醒分类"));
    await tabs.getByRole("tab", exact("临期")).press("ArrowRight");
    const latest = activePanel(reminders, "最新交接");
    const cabinetHandoff = latest.getByRole("button", { name: /AE-202 双门控制柜.*销售补件重提/ });
    const panelHandoff = latest.getByRole("button", { name: /端子安装板.*销售交接/ });
    await cabinetHandoff.waitFor();
    assert(await latest.getByRole("button").count() === 2 &&
      (await latest.getByRole("button").first().textContent()).includes(cabinet.name),
      "重提排在最上，同单号留下两条可区分的明细");
    assert(await cabinetHandoff.locator("time").getAttribute("datetime") === cabinet.events.at(-1).at,
      "提醒时间取自真实重提事件");

    await live.waitForFunction(() => getComputedStyle(document.querySelector('[role="tabpanel"][data-state="active"]')).opacity === "1");
    await live.mouse.move(4, 4);
    await live.screenshot({ path: "output/playwright/engineering-task-drawer-reminders.png", animations: "disabled" });
    await live.keyboard.press("Escape");
    await reminders.waitFor({ state: "hidden" });
    await queue.getByRole("button", exact("处理中")).click();
    await openReminders(live);
    await reminders.getByRole("tab", exact("最新交接")).click();
    await panelHandoff.waitFor();
    const panelBox = await panelHandoff.boundingBox();
    await panelHandoff.click({ position: { x: panelBox.width - 9, y: panelBox.height / 2 } });
    await detail.getByRole("heading", exact(panel.name)).waitFor();
    await reminders.waitFor({ state: "hidden" });
    assert(await queue.getByRole("button", exact("待接收")).getAttribute("aria-pressed") === "true",
      "从另一状态点击提醒自动切回目标所属筛选");
    assert(await panelRow.getAttribute("aria-expanded") === "true" && await panelRow.getAttribute("data-task-key") === panel.id,
      "点击提醒最右侧也选中同单号的 A1 第 02 项");
    await detail.getByRole("button", { name: /端子安装板.*A1/ }).waitFor();

    const drawerNode = await detail.elementHandle();
    await openReminders(live);
    await reminders.getByRole("tab", exact("最新交接")).click();
    await cabinetHandoff.press("Enter");
    await detail.getByRole("heading", exact(cabinet.name)).waitFor();
    await reminders.waitFor({ state: "hidden" });
    assert(await drawerNode.evaluate(element => element === document.querySelector("#engineering-task-detail")) &&
      await cabinetRow.getAttribute("aria-expanded") === "true" && await cabinetRow.getAttribute("data-task-key") === cabinet.id,
      "Enter 切到 B1 第 01 项，同一抽屉连续换内容");
    await live.waitForFunction(() => document.getElementById("engineering-task-detail").getBoundingClientRect().right <= innerWidth - 15);
    await detail.getByRole("button", exact("关闭任务详情")).blur();
    await live.mouse.move(4, 4);
    await live.waitForFunction(() =>
      getComputedStyle(document.querySelector('.eng-task-row[aria-expanded="true"]').closest("td")).backgroundColor === "rgb(240, 236, 247)");
    const claim = detail.getByRole("button", exact("接单"));
    assert(await claim.evaluate(element => getComputedStyle(element).backgroundColor) === "rgb(36, 106, 114)",
      "浅紫整行选中，青岩接单按钮");
    await live.screenshot({ path: "output/playwright/engineering-task-drawer-open.png", animations: "disabled" });
    await live.setViewportSize({ width: 1361, height: 881 });
    const selectedStage = await table.getByText("补件待复核", exact("补件待复核")).boundingBox();
    const drawerAt1361 = await detail.boundingBox();
    assert(selectedStage.x + selectedStage.width < drawerAt1361.x, "1361 px 桌面下当前环节完整露出");
    await live.setViewportSize({ width: 1440, height: 900 });

    const pdf = detail.getByRole("button", { name: /^B1 主原图/ });
    await pdf.click();
    const drawing = live.getByRole("dialog", { name: /AE-202 双门控制柜.*B1/ });
    await drawing.locator(".sel-paper:not([hidden]) canvas").waitFor();
    await live.keyboard.press("Escape");
    await drawing.waitFor({ state: "hidden" });
    await live.waitForFunction(() => document.activeElement?.getAttribute("title") === "AE-202-B1.pdf");
    await live.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });
    await live.waitForFunction(() => document.activeElement?.textContent?.includes("AE-202 双门控制柜"));
    results.push("跨状态定位、同单 A1 和 B1、连续切换、1361 px 环节可见、青岩动作、原图和两层 Escape 焦点");

    await live.setViewportSize({ width: 780, height: 830 });
    await cabinetRow.click();
    await detail.waitFor();
    assert(await detail.getAttribute("aria-modal") === "true", "窄窗口详情是模态抽屉");
    await detail.getByRole("button", exact("关闭任务详情")).click();
    await detail.waitFor({ state: "hidden" });
    await live.waitForFunction(() => document.activeElement?.textContent?.includes("AE-202 双门控制柜"));

    await live.setViewportSize({ width: 1440, height: 900 });
    await cabinetRow.click();
    const navigation = live.getByRole("navigation", exact("工作台模块"));
    await navigation.getByRole("button", exact("价格库")).click();
    await detail.waitFor();
    await navigation.getByRole("link", exact("自制件库")).click();
    await live.getByRole("main", exact("价格库")).waitFor();
    assert(await detail.count() === 0 &&
      await live.evaluate(() => !document.documentElement.hasAttribute("data-engineering-home")),
      "切往价格库时卸载详情并退出技术首页配色");

    await live.evaluate(() => localStorage.setItem("brand-nodo.theme", "dark"));
    await live.goto(origin + "/project-workbench.html?view=dashboard");
    await cabinetRow.click();
    await live.waitForFunction(() => document.getElementById("engineering-task-detail")
      ?.getBoundingClientRect().right <= innerWidth - 15);
    await detail.getByRole("button", exact("关闭任务详情")).blur();
    await live.mouse.move(4, 4);
    assert(await detail.evaluate(el => getComputedStyle(el).backgroundColor) === "rgb(35, 31, 43)" &&
      await claim.evaluate(el => getComputedStyle(el).backgroundColor) === "rgb(36, 106, 114)",
      "深色抽屉使用原版暗紫，主要操作仍是青岩");
    await live.screenshot({ path: "output/playwright/engineering-task-drawer-dark.png", animations: "disabled" });
    results.push("窄窗口聚焦和返回、页面切换卸载详情、深色灰紫和青岩操作");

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
    const projectedCard = await openReminders(projected);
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
      const row = element.querySelector('.eng-task-row[aria-expanded="true"]').closest("tr").getBoundingClientRect();
      const view = element.getBoundingClientRect();
      return element.scrollTop > 0 && row.top >= view.top - 1 && row.bottom <= view.bottom + 1;
    }), "点击提醒把深处的任务带入可见待办区域");
    const scrollPosition = await tableViewport.evaluate(element => element.scrollTop);
    await projected.keyboard.press("Escape");
    await taskDetail(projected).waitFor({ state: "hidden" });
    await projected.waitForFunction(() => document.activeElement?.textContent?.includes("REVIEW-TODAY"));
    assert(await tableViewport.evaluate(element => element.scrollTop) === scrollPosition,
      "收起抽屉保留列表的滚动位置");

    tasks = tasks.filter(task => task.id !== extra.id);
    await projected.getByRole("button", exact("刷新技术待办")).click();
    await openReminders(projected);
    await projectedDue.getByRole("button", { name: /REVIEW-SOON/ }).waitFor();
    assert(await dueRows.count() === 3 && !(await projectedDue.textContent()).includes("REVIEW-FUTURE"),
      "今天和第二天边界均被纳入，第三天、无期、完成及换版被排除");
    await projectedDue.getByRole("button", { name: /REVIEW-SOON/ }).click();
    await taskDetail(projected).getByRole("heading", exact("REVIEW-SOON")).waitFor();
    assert(await projected.getByRole("button", exact("处理中")).getAttribute("aria-pressed") === "true",
      "临期点击可进入处理中任务");
    await openReminders(projected);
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
    await openReminders(projected);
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

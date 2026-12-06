// playwright-cli run-code --filename tests/todo-workbench.browser.js, from an open workbench tab.
async page => {
  const context = await page.context().browser().newContext({
    viewport: { width: 1655, height: 881 }, locale: "zh-CN", reducedMotion: "no-preference"
  });
  await context.addInitScript({ path: "tests/fixtures/workbench-data.js" });
  const dashboard = new URL("?view=dashboard", page.url()).href;
  const checked = [];
  const errors = [];
  const assert = (value, message) => { if (!value) throw new Error(message); };
  try {
    const tab = await context.newPage();
    tab.on("pageerror", error => errors.push(error.message));
    await tab.addInitScript(() => {
      const animate = Element.prototype.animate;
      window.taskTransitions = [];
      Element.prototype.animate = function (frames, settings) {
        if (this.matches(".home-task-panel, .home-task-view, .home-task-body")) {
          window.taskTransitions.push([this.className, settings.duration]);
        }
        return animate.call(this, frames, settings);
      };
    });
    const board = tab.getByRole("region", { name: "我的待办" });
    const panel = tab.locator("#home-task-panel");
    const salesRecord = tab.getByRole("main", { name: "销售报价原单" });
    const salesBack = salesRecord.getByRole("button", { name: "返回我的待办", exact: true });
    const stageCode = panel.locator("#home-task-code");
    const hiddenPanel = () => panel.waitFor({ state: "hidden" });
    const highlighted = () => board.locator('a[aria-current="true"]').getAttribute("data-task-id");
    const row = id => board.getByRole("row").filter({ has: tab.locator('[data-task-id="' + id + '"]') });
    const filter = name => board.getByRole("button", { name: new RegExp("^" + name) });
    const stages = id => row(id).locator(".home-todo-stages li").allTextContents();
    const refreshBoard = () => tab.goto(dashboard);
    await refreshBoard();
    await row("S00043").waitFor();
    assert(await board.locator("tbody tr").count() === 3, "初始待办条数");
    assert((await stages("S00043")).join("/") === "批准/待发出", "末步相邻节点");
    assert(await row("S00043").getByText("75%").isVisible(), "待发出进度");
    assert(await row("S00043").getByRole("link", { name: /去办理/ }).isVisible() &&
      await row("PRJ-0025").getByRole("link", { name: /看进度/ }).isVisible(), "我的任务和协作任务显示各自的入口");
    assert(await row("PRJ-0025").getByText("客户待补录").isVisible(), "待补录的客户");
    assert(await row("PRJ-0025").getByText("周临", { exact: true }).isVisible(), "桌面待办展示实际处理人");
    assert(await row("PRJ-0012").getByText("雾汀机电").isVisible(), "补件原客户");
    assert(await row("PRJ-0012").locator(".home-todo-stages").count() === 0, "项目不生成虚构进度");
    checked.push("三条原单、客户、末步及无流程项目");

    await filter("待我处理").click();
    assert(await board.locator("tbody tr").count() === 2, "待我处理范围");
    await filter("等待协作").click();
    assert(await board.locator("tbody tr").count() === 1, "等待协作范围");
    const boardBefore = await board.boundingBox();
    const boardNode = await board.elementHandle();
    await row("PRJ-0025").locator("time").click();
    await panel.getByRole("heading", { name: "接收要求" }).waitFor();
    await panel.evaluate(node => Promise.all(node.getAnimations({subtree:true}).map(animation => animation.finished)));
    assert(await highlighted() === "PRJ-0025", "打开时高亮同一待办");
    assert(await boardNode.evaluate(element => element.isConnected && element === document.querySelector(".home-todo-panel")), "工作台保留原列表");
    const boardAfter = await board.boundingBox();
    const detailBounds = await panel.boundingBox();
    assert(JSON.stringify(boardAfter) === JSON.stringify(boardBefore), "打开环节时列表位置及尺寸固定");
    assert(detailBounds.y === boardAfter.y && Math.abs(detailBounds.x - boardAfter.x - boardAfter.width - 20) < 1
      && Math.abs(detailBounds.width - 360) < 1, "右栏顶部对齐、20 px 间距与 360 px 宽度");
    assert(await tab.getByRole("region", { name: "业务指标" }).isVisible(), "展开时业务指标留在工作台");
    await tab.keyboard.press("Escape");
    await hiddenPanel();
    assert(await filter("等待协作").getAttribute("aria-pressed") === "true", "返回保留筛选");
    await tab.waitForFunction(() => document.activeElement?.dataset.taskId === "PRJ-0025");
    await filter("全部").click();
    await board.getByRole("columnheader", { name: /单号/ }).getByRole("button").click();
    assert(await board.locator("thead [data-key=id]").getAttribute("aria-sort") === "ascending", "单号升序");
    await row("PRJ-0012").getByRole("link").press("ArrowDown");
    await tab.waitForFunction(() => document.activeElement?.dataset.taskId === "PRJ-0025");
    await tab.keyboard.press("Enter");
    await panel.getByRole("heading", { name: "空压站控制箱迁移", exact: true }).waitFor();
    await panel.getByRole("button", { name: "关闭当前环节" }).press("Enter");
    await hiddenPanel();
    await tab.waitForFunction(() => document.activeElement?.dataset.taskId === "PRJ-0025");
    await row("PRJ-0012").getByRole("button", { name: /备注/ }).click();
    assert(tab.url() === dashboard, "备注不能触发行导航");
    const separator = board.getByRole("separator");
    await separator.focus();
    const initial = Number(await separator.getAttribute("aria-valuenow"));
    await tab.keyboard.press("ArrowRight");
    assert(Number(await separator.getAttribute("aria-valuenow")) > initial, "键盘调宽备注");
    const handle = await separator.boundingBox();
    await tab.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await tab.mouse.down();
    await tab.mouse.move(handle.x + handle.width / 2 + 25, handle.y + handle.height / 2);
    await tab.mouse.up();
    assert(Number(await separator.getAttribute("aria-valuenow")) > initial + 12, "拖宽备注");
    await board.getByRole("button", { name: "收起备注" }).click();
    for (const [id, role, project, instruction, handoff] of [
      ["PRJ-0025", "eng", "空压站控制箱迁移", "接收要求", "上次交接"],
      ["PRJ-0012", null, "东区配电柜扩容", "需补资料", "退回原因"]
    ]) {
      // The middle cell has plenty of empty space to the right of its stage name.
      const cell = row(id).locator('td[data-label="当前环节"]');
      const size = await cell.boundingBox();
      await cell.click({ position: { x: size.width - 12, y: size.height / 2 } });
      const query = new URL(tab.url()).searchParams;
      assert(query.get("project") === id && query.get("role") === role && query.get("task") === "current", "项目环节地址 " + id);
      await panel.getByRole("heading", { name: project, exact: true }).waitFor();
      const requirement = panel.getByRole("heading", { name: instruction, exact: true });
      await requirement.waitFor();
      assert(await highlighted() === id, "选中项目当前环节");
      const summary = panel.locator("summary").filter({ hasText: handoff });
      assert((await requirement.boundingBox()).y < (await summary.boundingBox()).y, "办理要求排在历史交接前面");
      assert(await panel.locator(".home-task-disclosure[open]").count() === 0, "交接和项目资料默认收起");
      await summary.press("Enter");
      await panel.locator(".home-task-disclosure[open] .home-task-handoff-author").waitFor();
      await summary.press("Space");
      assert(await panel.locator(".home-task-disclosure[open]").count() === 0, "键盘可收起交接");

      const materials = panel.locator("summary").filter({ hasText: "项目资料" });
      assert((await materials.innerText()).includes("2"), "项目资料数量来自实际附件");
      await materials.click();
      const document = panel.getByText("项目需求摘要.txt", { exact: true });
      await document.press("Enter");
      await panel.locator(".attachment[open] p").waitFor();
      assert(await panel.locator(".attachment[open]").count() === 1, "可查看对应项目的资料正文");
      await tab.goBack();
      await hiddenPanel();
    }
    await tab.goForward();
    await tab.reload();
    await panel.getByRole("heading", { name: "需补资料" }).waitFor();
    assert(await highlighted() === "PRJ-0012", "刷新恢复当前面板和选中行");
    await panel.getByRole("link", { name: "打开原项目" }).click();
    await tab.locator("#project-detail").getByRole("tabpanel", { name: "概览" }).waitFor();
    assert(await tab.locator("#detail-code").innerText() === "PRJ-0012", "底部主按钮进入对应原项目");
    await tab.goBack();
    await panel.getByRole("heading", { name: "需补资料" }).waitFor();
    await panel.getByRole("button", { name: "关闭当前环节" }).click();
    await hiddenPanel();
    checked.push("项目要求优先、交接和资料按需展开、入口直达原单，筛选、键盘开关及刷新");

    await row("S00043").locator("time").click();
    await salesRecord.getByRole("heading", { name: "报价发出登记" }).waitFor();
    assert(await board.isHidden() && await salesBack.isVisible(), "销售在原单中独立办理");
    await salesBack.click();
    await row("PRJ-0025").getByRole("link").click();
    await panel.getByRole("heading", { name: "接收要求" }).waitFor();
    const historyLength = await tab.evaluate(() => history.length);
    const stageShell = await panel.elementHandle();
    await tab.evaluate(() => {
      for (const id of ["PRJ-0012", "PRJ-0025", "PRJ-0012"]) document.querySelector('[data-task-id="' + id + '"]').click();
    });
    await panel.getByRole("heading", { name: "东区配电柜扩容", exact: true }).waitFor();
    assert((await stageCode.innerText()) === "PRJ-0012" && await highlighted() === "PRJ-0012", "连点时只显示最后选中的环节");
    assert(await stageShell.evaluate(element => element.isConnected), "换单时保留右侧面板");
    assert(await panel.getByRole("button", { name: "登记已发出" }).count() === 0, "换单后不会留下旧单操作");
    assert(await tab.evaluate(() => history.length) === historyLength, "换单合并为同一次办理记录");
    await tab.goBack();
    await hiddenPanel();
    await tab.waitForFunction(() => document.activeElement?.dataset.taskId === "PRJ-0012");
    const transitions = await tab.evaluate(() => window.taskTransitions);
    assert(transitions.some(([name, duration]) => name === "home-task-panel" && duration === 230)
      && transitions.some(([name, duration]) => name === "home-task-view" && duration === 120)
      && transitions.some(([name, duration]) => name === "home-task-panel" && duration === 170), "打开、换单和返回各自触发动效");
    checked.push("230 ms 打开、120 ms 换单、170 ms 收起，连点保留最后一单和返回焦点");

    await tab.setViewportSize({ width: 320, height: 760 });
    await board.getByRole("button", { name: "展开备注" }).click();
    assert(await row("S00043").locator(".home-todo-note-inline").isVisible(), "窄屏行内备注");
    const compact = await row("S00043").evaluate(tr => {
      const panel = tr.closest("section");
      const id = tr.querySelector("[data-primary]").getBoundingClientRect();
      const flow = tr.querySelector('[data-label="当前环节"]').getBoundingClientRect();
      return panel.scrollWidth <= panel.clientWidth + 1 && flow.top >= id.bottom - 1;
    });
    assert(compact, "窄屏布局溢出或流程没有换行");
    await board.getByRole("button", { name: "收起备注" }).click();
    await row("PRJ-0012").getByText("雾汀机电").click();
    await panel.getByRole("heading", { name: "东区配电柜扩容", exact: true }).waitFor();
    await panel.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
    assert(await panel.evaluate(element => {
      const width = document.documentElement.clientWidth;
      const bounds = element.getBoundingClientRect();
      const scroller = document.getElementById("home-workbench-scroll");
      return bounds.width === width && bounds.left === 0 && scroller.inert
        && document.documentElement.scrollWidth === width;
    }), "窄屏使用全宽环节且底下的列表不可误触");
    const phoneScroll = await tab.locator("#home-workbench-scroll").evaluate(element => element.scrollTop);
    await tab.goBack();
    await hiddenPanel();
    assert(await tab.locator("#home-workbench-scroll").evaluate(element => element.scrollTop) === phoneScroll, "窄屏返回保留列表滚动位置");
    await tab.setViewportSize({ width: 1655, height: 881 });
    const touch = await page.context().browser().newContext({ viewport: { width: 390, height: 820 }, isMobile: true, hasTouch: true });
    try {
      await touch.addInitScript({ path: "tests/fixtures/workbench-data.js" });
      const phone = await touch.newPage();
      await phone.goto(dashboard);
      const phoneBoard = phone.getByRole("region", { name: "我的待办" });
      await phoneBoard.getByText("雾汀机电", { exact: true }).tap();
      const phonePanel = phone.getByRole("region", { name: "东区配电柜扩容", exact: true });
      await phonePanel.getByRole("heading", { name: "需补资料", exact: true }).waitFor();
      await phonePanel.locator("summary").filter({ hasText: "项目资料" }).tap();
      await phonePanel.getByText("项目需求摘要.txt", { exact: true }).waitFor();
      await phonePanel.getByRole("button", { name: "关闭当前环节" }).tap();
      await phone.locator("#home-task-panel").waitFor({ state: "hidden" });
      await phoneBoard.getByRole("button", { name: /交接退回补件的备注/ }).tap();
      assert(phone.url() === dashboard && await phoneBoard.getByText("收起备注").isVisible(), "触屏区分客户链接和备注按钮");
    } finally {
      await touch.close();
    }
    checked.push("320 px 完整环节及行内备注，390 px 触摸客户、返回和独立便签");

    // The sales account receives the approved snapshot. It never approves from the inbox.
    const receive = stage => tab.evaluate(value => salesWorkbench.receiveQuoteResult({
      id: "S00042", version: "V1", stage: value, updated: new Date().toISOString()
    }), stage);
    assert(await receive("approval"), "接收待审批版本");
    await row("S00042").waitFor();
    assert((await stages("S00042")).join("/") === "核算/待批准/发出", "中间三个节点");
    assert(await row("S00042").getByText("50%").isVisible(), "待审批完成率");
    const existing = await row("S00042").elementHandle();
    const progress = tab.getByRole("dialog", { name: "报价进度" });
    const preview = row("S00042").getByRole("button", { name: /看进度/ });
    await preview.press("Enter");
    await progress.locator('[aria-current="step"] summary').getByText("批准", { exact: true }).waitFor();
    assert((await progress.locator("li").count()) === 4 && await salesRecord.isHidden() && tab.url() === dashboard,
      "完整流程在工作台内只读查看");
    await tab.keyboard.press("Escape");
    await progress.waitFor({ state: "hidden" });
    await preview.and(tab.locator(":focus")).waitFor();
    await row("S00042").getByText("待批准", { exact: true }).click();
    await progress.waitFor();
    assert(await receive("approved"), "接收批准结果");
    await progress.locator('[aria-current="step"] summary').getByText("发出", { exact: true }).waitFor();
    await progress.getByRole("button", { name: "关闭进度" }).click();
    const action = row("S00042").getByRole("link", { name: /去办理/ });
    await action.and(tab.locator(":focus")).waitFor();
    await action.press("Enter");
    await salesRecord.getByRole("heading", { name: "报价发出登记" }).waitFor();
    assert((await salesRecord.locator("#sales-record-code").innerText()) === "S00042", "批准后办理仍进入同一原单");
    await tab.keyboard.press("Escape");
    await salesRecord.waitFor({ state: "hidden" });
    await row("S00042").getByText("75%").waitFor();
    assert(await existing.evaluate(element => element.isConnected), "批准时行被替换");
    assert((await stages("S00042")).join("/") === "批准/待发出", "批准后节点");
    assert(await row("S00043").isVisible(), "其他报价不能被挤出");
    checked.push("报价进度只读、整行和键盘打开、关闭回焦、接收批准结果和去原单办理");

    const other = await context.newPage();
    await other.goto(dashboard);
    await other.locator('[data-task-id="S00043"]').waitFor();
    await tab.bringToFront();
    await row("S00043").getByText("待发出", { exact: true }).click();
    await salesRecord.getByRole("heading", { name: "报价发出登记" }).waitFor();
    assert((await salesRecord.locator("#sales-record-code").innerText()) === "S00043", "发出登记的原单编号");
    await salesBack.click();
    await salesRecord.waitFor({ state: "hidden" });
    await row("S00043").getByRole("link").press("Enter");
    await tab.evaluate(() => {
      window.originalStorageWrite = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("brand-nodo.quote-flow.")) throw new Error("Storage full");
        return window.originalStorageWrite.call(this, key, value);
      };
    });
    await salesRecord.getByRole("button", { name: "登记已发出" }).click();
    await salesRecord.getByText(/未能保存发出记录/).waitFor();
    assert(await salesRecord.getByRole("button", { name: "登记已发出" }).isVisible(), "保存失败应允许重试");
    await tab.evaluate(() => { Storage.prototype.setItem = window.originalStorageWrite; });
    await salesRecord.getByRole("button", { name: "登记已发出" }).click();
    await salesRecord.getByText(/已登记发出/).waitFor();
    await tab.waitForTimeout(1050);
    assert(await salesRecord.isVisible() && await board.isHidden(), "查看已发回执时停留在销售原单");
    await salesBack.press("Enter");
    await row("S00043").getByText("100%").waitFor({ timeout: 2000 });
    const nextId = await row("S00043").evaluate(element =>
      (element.nextElementSibling ?? element.previousElementSibling).querySelector("[data-task-id]").dataset.taskId);
    assert(await row("S00043").getByText("已发出", { exact: true }).isVisible(), "可读的完成反馈");
    await row("S00043").waitFor({ state: "detached" });
    await tab.waitForFunction(id => document.activeElement?.dataset.taskId === id, nextId);
    assert(await board.locator("tbody tr").count() === 3, "额外审批样例仍在列表");
    await other.bringToFront();
    await other.locator('[data-task-id="S00043"]').waitFor({ state: "detached" });
    await tab.reload();
    await row("PRJ-0012").waitFor();
    assert(await row("S00043").count() === 0, "刷新不重复播放或复活待办");
    checked.push("原单取消、存储失败重试、100% 反馈、收起、跨页签与刷新");

    await tab.bringToFront();
    await tab.emulateMedia({ reducedMotion: "reduce" });
    await tab.reload();
    await row("S00042").getByRole("link").click();
    await salesRecord.getByRole("button", { name: "登记已发出" }).click();
    await salesBack.click();
    await salesRecord.waitFor({ state: "hidden" });
    assert(await tab.evaluate(() => window.taskTransitions.length) === 0, "减少动态效果时三个转场均直接切换");
    await row("S00042").getByText("100%").waitFor();
    assert(await row("S00042").locator('[data-state="finished"] svg').evaluate(svg => getComputedStyle(svg).animationName) === "none", "减少动态效果");
    await row("S00042").waitFor({ state: "detached" });
    assert(await board.locator("tbody tr").count() === 2, "最终剩余两项");
    checked.push("减少动态效果保留完成文字、正确计数");
    assert(errors.length === 0, errors.join("\n"));
    return checked;
  } finally {
    await context.close();
  }
}

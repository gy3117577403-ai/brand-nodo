// playwright-cli run-code --filename tests/todo-workbench.browser.js, from an open workbench tab.
async page => {
  const context = await page.context().browser().newContext({
    viewport: { width: 1655, height: 881 }, locale: "zh-CN", reducedMotion: "no-preference"
  });
  const dashboard = new URL("?view=dashboard", page.url()).href;
  const checked = [];
  const errors = [];
  const assert = (value, message) => { if (!value) throw new Error(message); };
  try {
    const tab = await context.newPage();
    tab.on("pageerror", error => errors.push(error.message));
    const board = tab.getByRole("region", { name: "我的待办" });
    const row = id => board.getByRole("row").filter({ has: tab.locator('[data-task-id="' + id + '"]') });
    const filter = name => board.getByRole("button", { name: new RegExp("^" + name) });
    const stages = id => row(id).locator(".home-todo-stages li").allTextContents();
    const refreshBoard = () => tab.goto(dashboard);
    await refreshBoard();
    await row("S00043").waitFor();
    assert(await board.locator("tbody tr").count() === 3, "初始待办条数");
    assert((await stages("S00043")).join("/") === "批准/待发出", "末步相邻节点");
    assert(await row("S00043").getByText("75%").isVisible(), "待发出进度");
    assert(await row("PRJ-0025").getByText("客户待补录").isVisible(), "待补录的客户");
    assert(await row("PRJ-0012").getByText("雾汀机电").isVisible(), "补件原客户");
    assert(await row("PRJ-0012").locator(".home-todo-stages").count() === 0, "项目不生成虚构进度");
    checked.push("三条原单、客户、末步及无流程项目");

    await filter("待我处理").click();
    assert(await board.locator("tbody tr").count() === 2, "待我处理范围");
    await filter("等待协作").click();
    assert(await board.locator("tbody tr").count() === 1, "等待协作范围");
    await row("PRJ-0025").locator("time").click();
    await tab.getByRole("tabpanel", { name: "技术接收" }).getByRole("heading", { name: "接收要求" }).waitFor();
    await tab.keyboard.press("Escape");
    await row("PRJ-0025").waitFor();
    assert(await filter("等待协作").getAttribute("aria-pressed") === "true", "返回保留筛选");
    await tab.waitForFunction(() => document.activeElement?.dataset.taskId === "PRJ-0025");
    await filter("全部").click();
    await board.getByRole("columnheader", { name: /单号/ }).getByRole("button").click();
    assert(await board.locator("thead [data-key=id]").getAttribute("aria-sort") === "ascending", "单号升序");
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
    for (const [id, role, stage, section] of [["PRJ-0025", "eng", "技术接收", "上次交接"], ["PRJ-0012", null, "退回补件", "退回原因"]]) {
      // The middle cell has plenty of empty space to the right of its stage name.
      const cell = row(id).locator('td[data-label="当前环节"]');
      const size = await cell.boundingBox();
      await cell.click({ position: { x: size.width - 12, y: size.height / 2 } });
      const query = new URL(tab.url()).searchParams;
      assert(query.get("project") === id && query.get("role") === role && query.get("task") === "current", "项目环节地址 " + id);
      const panel = tab.getByRole("tabpanel", { name: stage });
      await panel.getByRole("heading", { name: section }).waitFor();
      assert(await tab.getByRole("tab", { name: stage }).getAttribute("aria-selected") === "true", "选中项目当前环节");
      await panel.getByText("项目需求摘要.txt").click();
      assert(await panel.locator("details[open]").count() === 1, "可展开当前项目资料");
      await tab.goBack();
      await row(id).waitFor();
    }
    await tab.goForward();
    await tab.reload();
    await tab.getByRole("tabpanel", { name: "退回补件" }).getByRole("heading", { name: "需补资料" }).waitFor();
    await tab.getByRole("button", { name: "返回工作台" }).click();
    await row("PRJ-0012").waitFor();
    checked.push("整行空白与时间进入原项目环节，筛选、备注、键盘焦点、前进后退及刷新");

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
    await tab.getByRole("tabpanel", { name: "退回补件" }).waitFor();
    const mobileDetail = tab.locator("#project-detail");
    await mobileDetail.evaluate(panel => Promise.all(panel.getAnimations().map(animation => animation.finished)));
    assert(await mobileDetail.evaluate(panel => {
      const width = document.documentElement.clientWidth;
      const bounds = panel.getBoundingClientRect();
      const tabs = panel.querySelector("[role=tablist]");
      return bounds.width >= width - 32 && bounds.left >= 0 && bounds.right <= width
        && tabs.scrollWidth <= tabs.clientWidth + 1 && document.documentElement.scrollWidth === width;
    }), "窄屏直接展示完整环节和全部页签");
    await tab.goBack();
    await row("PRJ-0012").waitFor();
    await tab.setViewportSize({ width: 1655, height: 881 });
    const touch = await page.context().browser().newContext({ viewport: { width: 390, height: 820 }, isMobile: true, hasTouch: true });
    try {
      const phone = await touch.newPage();
      await phone.goto(dashboard);
      const phoneBoard = phone.getByRole("region", { name: "我的待办" });
      await phoneBoard.getByText("雾汀机电", { exact: true }).tap();
      await phone.getByRole("tabpanel", { name: "退回补件" }).waitFor();
      await phone.getByRole("button", { name: "返回工作台" }).tap();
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
    await row("S00042").getByRole("link").press("Enter");
    const approval = tab.getByRole("dialog", { name: "报价审批进度" });
    await approval.getByText("S00042", { exact: true }).waitFor();
    assert(!await approval.getByRole("button", { name: "登记已发出" }).isVisible(), "审批阶段不可登记发出");
    await tab.keyboard.press("Escape");
    await row("S00042").waitFor();
    const existing = await row("S00042").elementHandle();
    assert(await receive("approved"), "接收批准结果");
    await row("S00042").getByText("75%").waitFor();
    assert(await existing.evaluate(element => element.isConnected), "批准时行被替换");
    assert((await stages("S00042")).join("/") === "批准/待发出", "批准后节点");
    assert(await row("S00043").isVisible(), "其他报价不能被挤出");
    checked.push("批准结果原位推进及总流程百分比");

    const other = await context.newPage();
    await other.goto(dashboard);
    await other.locator('[data-task-id="S00043"]').waitFor();
    await tab.bringToFront();
    await row("S00043").getByText("待发出", { exact: true }).click();
    const dialog = tab.getByRole("dialog");
    await dialog.getByRole("heading", { name: "报价发出登记" }).waitFor();
    assert(await dialog.getByText("S00043", { exact: true }).isVisible(), "发出登记的原单编号");
    await dialog.getByRole("button", { name: "返回工作台" }).click();
    await row("S00043").waitFor();
    await row("S00043").getByRole("link").press("Enter");
    await tab.evaluate(() => {
      window.originalStorageWrite = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("brand-nodo.quote-flow.")) throw new Error("Storage full");
        return window.originalStorageWrite.call(this, key, value);
      };
    });
    await dialog.getByRole("button", { name: "登记已发出" }).click();
    await dialog.getByText(/未能保存发出记录/).waitFor();
    assert(await dialog.getByRole("button", { name: "登记已发出" }).isVisible(), "保存失败应允许重试");
    await tab.evaluate(() => { Storage.prototype.setItem = window.originalStorageWrite; });
    await dialog.getByRole("button", { name: "登记已发出" }).click();
    await dialog.getByText(/已登记发出/).waitFor();
    await dialog.getByRole("button", { name: "返回工作台" }).press("Enter");
    await row("S00043").getByText("100%").waitFor({ timeout: 2000 });
    assert(await row("S00043").getByText("已发出", { exact: true }).isVisible(), "可读的完成反馈");
    await row("S00043").waitFor({ state: "detached" });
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
    await dialog.getByRole("button", { name: "登记已发出" }).click();
    await dialog.getByRole("button", { name: "返回工作台" }).click();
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

// Run from a Playwright CLI tab on the local workbench.
async page => {
  const context = await page.context().browser().newContext({ viewport: { width: 1655, height: 881 }, locale: "zh-CN" });
  const dashboard = new URL("?view=dashboard", page.url()).href;
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const passed = [];
  const errors = [];
  try {
    const tab = await context.newPage();
    tab.setDefaultTimeout(5500);
    tab.on("pageerror", error => errors.push(error.message));
    await tab.clock.setFixedTime(new Date("2026-12-03T14:00:00+08:00"));
    const rail = tab.getByRole("region", { name: "报价转化漏斗", exact: true });
    const alerts = tab.getByRole("region", { name: "工作台预警", exact: true });
    const quickEntries = tab.getByRole("region", { name: "快捷入口", exact: true });
    const todo = tab.getByRole("region", { name: "我的待办" });
    const taskPanel = tab.locator("#home-task-panel");
    const progress = tab.locator(".home-todo-progress-dialog");
    const task = id => todo.locator('[data-task-id="' + id + '"]');
    await tab.goto(dashboard);
    await rail.waitFor();
    const railBounds = await rail.boundingBox();
    const alertBounds = await alerts.boundingBox();
    const todoBounds = await todo.boundingBox();
    const entryBounds = await quickEntries.boundingBox();
    assert(Math.abs(alertBounds.y - todoBounds.y) < 1 && Math.abs(alertBounds.width - 360) < 1 &&
      Math.abs(alertBounds.x - todoBounds.x - todoBounds.width - 20) < 1, "预警与待办顶部对齐，右栏维持 360 px");
    assert(railBounds.x === alertBounds.x && railBounds.width === alertBounds.width && railBounds.y > alertBounds.y + alertBounds.height &&
      entryBounds.x === railBounds.x && entryBounds.width === railBounds.width && entryBounds.y > railBounds.y + railBounds.height,
      "预警、漏斗和快捷入口依次排列且对齐");
    assert(await tab.getByRole("heading", { name: "报价到期提醒" }).count() === 0, "到期提醒已替换");
    const track = rail.locator("#home-funnel-track");
    const current = () => track.locator("[data-current]");
    const next = rail.getByRole("button", { name: "查看下一个转化漏斗" });
    const showOwner = async owner => {
      await track.locator(`[data-current][aria-label^="${owner}转化漏斗"]`).waitFor();
      await rail.locator(".home-funnel-owner").and(rail.getByText(owner, { exact: true })).waitFor();
    };
    await showOwner("团队");
    assert(await track.getByRole("heading").count() === 0 && await track.getByText("份正式发送", { exact: true }).count() === 0,
      "漏斗卡片内无重复标题或发送总数字样");
    await current().getByRole("button", { name: /报价转订单率.*37.5%/ }).waitFor();
    await current().getByRole("button", { name: /报价中标率.*75.0%/ }).waitFor();
    await track.press("Tab");
    const firstBand = current().locator(".home-funnel-chart [data-stage=sent]");
    await firstBand.and(tab.locator(":focus-visible")).waitFor();
    assert(await firstBand.evaluate(band => getComputedStyle(band).outlineStyle === "none" &&
      getComputedStyle(band.querySelector(".home-funnel-band-edge")).opacity === "1"), "键盘焦点只强调图层轮廓");
    await current().locator(".home-funnel-stages").getByRole("button", { name: /已签合同/ }).click();
    await rail.getByText("10 / 24 份 · 41.7%", { exact: true }).waitFor();
    await rail.getByRole("button", { name: "查看明细" }).click();
    const stageDetail = tab.getByRole("dialog", { name: "团队 · 已签合同" });
    await stageDetail.getByText("10 / 24 已发送 · 41.7%", { exact: true }).waitFor();
    assert(await stageDetail.locator(".home-funnel-detail-period").count() === 0, "阶段明细仅保留统计结果和记录");
    await tab.keyboard.press("Escape");
    await rail.getByRole("button", { name: "收起阶段摘要" }).waitFor();
    await next.click();
    await showOwner("李明");
    await current().getByRole("button", { name: /报价转订单率.*50.0%/ }).click();
    const conversion = tab.getByRole("dialog", { name: "李明 · 报价转订单率" });
    await conversion.getByText("3 / 6 已发送 · 50.0%", { exact: true }).waitFor();
    assert(await conversion.locator(".home-funnel-detail-period").count() === 0, "转订单率明细同步去掉两行说明");
    await conversion.getByLabel("报价状态").selectOption("converted");
    assert(await conversion.getByRole("row").count() === 4, "个人明细按当前销售与状态过滤");
    await conversion.getByRole("button", { name: "关闭漏斗明细" }).click();
    await current().getByRole("button", { name: /报价中标率.*80.0%/ }).click();
    const win = tab.getByRole("dialog", { name: "李明 · 报价中标率" });
    await win.getByText("4 / 5 已反馈 · 80.0%", { exact: true }).waitFor();
    assert(await win.locator(".home-funnel-detail-period").count() === 0, "中标率明细同步去掉两行说明");
    await win.getByRole("button", { name: "关闭漏斗明细" }).click();
    await track.press("End");
    await showOwner("梅时敏");
    assert(await next.getAttribute("aria-disabled") === "true", "末页不能继续向右");
    await track.press("Home");
    await showOwner("团队");
    await tab.waitForFunction(() => document.getElementById("home-funnel-track").scrollLeft <= 1);
    await track.scrollIntoViewIfNeeded();
    const trackBounds = await track.boundingBox();
    await tab.mouse.move(trackBounds.x + trackBounds.width * .85, trackBounds.y + 6);
    await tab.mouse.down();
    await tab.mouse.move(trackBounds.x + trackBounds.width * .19, trackBounds.y + 6, { steps: 8 });
    await showOwner("李明");
    assert(await track.getAttribute("data-dragging") === "", "拖动尚未释放时，标题已显示滑到的销售姓名");
    await tab.mouse.up();
    await showOwner("李明");
    await track.evaluate(element => element.scrollTo({ left: element.scrollWidth, behavior: "instant" }));
    await showOwner("梅时敏");
    await track.press("Home");
    await showOwner("团队");
    passed.push("精简卡片、拖动实时同步姓名、滚动吸附、方向键及阶段明细");

    await task("PRJ-0012").locator("xpath=ancestor::tr").locator("time").click();
    await taskPanel.getByRole("heading", { name: "东区配电柜扩容" }).waitFor();
    await rail.waitFor({ state: "hidden" });
    await alerts.waitFor({ state: "hidden" });
    await quickEntries.waitFor({ state: "hidden" });
    await task("S00043").locator("xpath=ancestor::tr").locator("time").click();
    await taskPanel.getByRole("heading", { name: "报价发出登记" }).waitFor();
    await tab.keyboard.press("Escape");
    await rail.waitFor();
    await showOwner("团队");
    passed.push("右栏替换、换单、Esc 返回漏斗");

    await tab.evaluate(() => workbenchAppearance.select("dark"));
    const darkStyle = await rail.evaluate(element => ({
      theme: document.documentElement.dataset.theme, background: getComputedStyle(element).backgroundColor
    }));
    assert(darkStyle.theme === "dark" && darkStyle.background === "rgb(35, 31, 43)", "右栏跟随深色主题");
    const narrowWidth = 320;
    await tab.setViewportSize({ width: narrowWidth, height: 844 });
    const stackedRail = await rail.boundingBox();
    const stackedAlerts = await alerts.boundingBox();
    const stackedTodo = await todo.boundingBox();
    const stackedEntries = await quickEntries.boundingBox();
    assert(stackedAlerts.y >= stackedTodo.y + stackedTodo.height && stackedAlerts.x + stackedAlerts.width <= narrowWidth &&
      stackedRail.y > stackedAlerts.y + stackedAlerts.height && stackedRail.x + stackedRail.width <= narrowWidth &&
      stackedEntries.y > stackedRail.y + stackedRail.height && stackedEntries.x + stackedEntries.width <= narrowWidth, "窄屏各卡片依次排列且无横向溢出");
    assert(await track.evaluate(element => element.scrollWidth > element.clientWidth), "窄屏漏斗在卡片内横向滚动");
    await tab.setViewportSize({ width: narrowWidth, height: 460 });
    await task("PRJ-0025").click();
    await progress.getByRole("heading", { name: "订单流转" }).waitFor();
    assert(await progress.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      return element.matches(":modal") && bounds.left >= 0 && bounds.right <= innerWidth &&
        element.querySelector(".home-todo-progress-scroll").scrollHeight >
        element.querySelector(".home-todo-progress-scroll").clientHeight;
    }), "窄屏时间线弹窗适配视口，内容可内部滚动");
    await tab.keyboard.press("Escape");
    await progress.waitFor({ state: "hidden" });
    await quickEntries.waitFor();
    passed.push("深色主题、窄屏堆叠和窄屏办理返回");

    assert(errors.length === 0, errors.join("\n"));
    return passed;
  } finally {
    await context.close();
  }
}

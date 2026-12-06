// Run from a Playwright CLI tab on the local workbench.
async page => {
  const context = await page.context().browser().newContext({ viewport: { width: 1655, height: 881 }, locale: "zh-CN" });
  await context.addInitScript({ path: "tests/fixtures/workbench-data.js" });
  const dashboard = new URL("?view=dashboard", page.url()).href;
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const passed = [];
  const errors = [];
  try {
    const tab = await context.newPage();
    tab.setDefaultTimeout(5500);
    tab.on("pageerror", error => errors.push(error.message));
    await tab.clock.setFixedTime(new Date("2026-12-03T14:00:00+08:00"));
    await tab.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText(text) {
            window.quoteCopyText = text;
            if (window.quoteCopyBlocked) return Promise.reject(new DOMException("Clipboard blocked", "NotAllowedError"));
            return new Promise(resolve => { window.finishQuoteCopy = resolve; });
          }
        }
      });
    });
    const rail = tab.getByRole("region", { name: "报价到期提醒", exact: true });
    const reminders = tab.getByRole("region", { name: "工作台预警", exact: true });
    const expiry = reminders.getByRole("tab", { name: "业务预警" });
    const toolCard = tab.getByRole("region", { name: "快捷入口", exact: true });
    const todo = tab.getByRole("region", { name: "我的待办" });
    const firstQuote = "明天到期 · 临湾成套 · 机架钣金件";
    const secondQuote = "剩 2 天 · 森浦工控 · 变频器散热罩";
    const first = rail.getByRole("button", { name: firstQuote });
    const second = rail.getByRole("button", { name: secondQuote });
    const firstDetails = rail.getByRole("region", { name: firstQuote });
    const secondDetails = rail.getByRole("region", { name: secondQuote });
    const taskPanel = tab.locator("#home-task-panel");
    const task = id => todo.locator('[data-task-id="' + id + '"]');
    async function checkReminderFigures(details) {
      const [deadline, amount] = await details.locator(".quote-reminder-facts dd").evaluateAll(fields =>
        fields.map(field => {
          const box = field.getBoundingClientRect();
          return { size: getComputedStyle(field).fontSize, x: box.left, y: box.top, end: box.right };
        }));
      assert(deadline.size === "16px" && amount.size === "16px" &&
        (deadline.y < amount.y || deadline.end <= amount.x), "截止时间和金额都有清晰字号且互不遮挡");
    }

    await tab.goto(dashboard);
    await first.waitFor();
    const railBounds = await reminders.boundingBox();
    const todoBounds = await todo.boundingBox();
    const toolsBounds = await toolCard.boundingBox();
    assert(Math.abs(railBounds.y - todoBounds.y) < 1 && Math.abs(railBounds.width - 360) < 1 &&
      Math.abs(railBounds.x - todoBounds.x - todoBounds.width - 20) < 1, "到期提醒与待办顶部对齐，右栏收至 360 px");
    assert(toolsBounds.x === railBounds.x && toolsBounds.width === railBounds.width &&
      toolsBounds.y > railBounds.y + railBounds.height, "销售工具是独立且对齐的卡片");
    assert(await reminders.getByText("2 项", { exact: true }).isVisible() &&
      await rail.getByText("未来 72 小时内到期", { exact: true }).isVisible(), "临期数量保留时间范围提示");
    await toolCard.getByRole("button", { name: "估重算料", exact: true }).waitFor();
    await toolCard.getByRole("button", { name: "同款查价", exact: true }).waitFor();
    assert(await first.getAttribute("aria-expanded") === "true" && await second.getAttribute("aria-expanded") === "false", "最近到期的报价默认置顶展开");
    await rail.getByText("¥86,400.00", { exact: true }).waitFor();
    await rail.getByText("12月4日 18:00", { exact: true }).waitFor();
    assert(railBounds.height <= 256, "合并页签后保持提醒卡片紧凑");
    const desktopFacts = await firstDetails.locator(".quote-reminder-facts").boundingBox();
    await checkReminderFigures(firstDetails);
    const desktopActions = await firstDetails.locator(".quote-reminder-actions").boundingBox();
    assert(desktopFacts.x + desktopFacts.width <= desktopActions.x &&
      desktopFacts.y + desktopFacts.height > desktopActions.y &&
      desktopActions.y + desktopActions.height > desktopFacts.y, "桌面截止、金额和操作在同一条信息带并排");
    await first.press("ArrowDown");
    await tab.waitForFunction(() => document.activeElement?.textContent?.includes("变频器散热罩"));
    await tab.keyboard.press("Enter");
    await rail.getByText("¥112,000.00", { exact: true }).waitFor();
    await checkReminderFigures(secondDetails);
    assert(await first.getAttribute("aria-expanded") === "false", "展开下一份报价时关闭上一份");
    await second.press("Space");
    assert(await second.getAttribute("aria-expanded") === "false", "已展开报价支持原位收起");
    await first.click();
    passed.push("桌面紧凑信息带、两张功能卡、按到期排序和键盘切换");

    const copy = firstDetails.getByRole("button", { name: "复制话术", exact: true });
    await copy.click();
    assert(await copy.getAttribute("aria-busy") === "true", "复制等待期间保持 pending");
    const copied = await tab.evaluate(() => {
      window.finishQuoteCopy();
      return window.quoteCopyText;
    });
    assert(copied.includes("S00039") && copied.includes("12月4日 18:00"), "复制内容对应当前报价");
    const successful = copy.and(rail.locator('[data-state="success"]'));
    await successful.waitFor();
    assert(await successful.getByRole("status").textContent() === "已复制", "成功后通过状态区读出已复制");
    await copy.and(rail.locator('[data-state="idle"]')).waitFor();
    await tab.evaluate(() => { window.quoteCopyBlocked = true; });
    await copy.click();
    await rail.getByRole("alert").filter({ hasText: "复制失败，可选中下方话术手动复制。" }).waitFor();
    assert(await rail.getByRole("textbox", { name: "催单话术" }).inputValue() === copied, "系统拒绝时可手动复制同一话术");
    passed.push("复制等待、确认、恢复和权限失败");

    await second.click();
    await task("PRJ-0025").click();
    await taskPanel.getByRole("heading", { name: "空压站控制箱迁移" }).waitFor();
    await rail.waitFor({ state: "hidden" });
    await toolCard.waitFor({ state: "hidden" });
    await task("PRJ-0012").click();
    await taskPanel.getByRole("heading", { name: "东区配电柜扩容" }).waitFor();
    await tab.keyboard.press("Escape");
    await rail.waitFor();
    assert(await second.getAttribute("aria-expanded") === "true", "返回工作台保留原来展开的报价");
    passed.push("右栏替换、换单、Esc 恢复报价展开状态");

    const toolbar = toolCard.getByRole("toolbar", { name: "销售快捷工具" });
    const estimate = toolbar.getByRole("button", { name: "估重算料" });
    const history = toolbar.getByRole("button", { name: "同款查价" });
    await estimate.press("Enter");
    const estimator = tab.getByRole("dialog", { name: "估重算料" });
    await estimator.waitFor();
    await estimator.getByLabel("长度（mm）").fill("1000");
    await estimator.getByLabel("宽度（mm）").fill("500");
    await estimator.getByLabel("厚度（mm）").fill("2");
    await estimator.getByLabel("材料单价（元/kg）").fill("7.2");
    await estimator.getByRole("button", { name: "计算" }).click();
    await estimator.getByText("7.85 kg", { exact: true }).waitFor();
    await estimator.getByText("¥56.52", { exact: true }).waitFor();
    await estimator.getByLabel("材料单价（元/kg）").fill("");
    await estimator.getByRole("button", { name: "计算" }).click();
    await estimator.getByText("7.85 kg", { exact: true }).waitFor();
    await estimator.getByText("—", { exact: true }).waitFor();
    await tab.keyboard.press("Escape");
    await estimator.waitFor({ state: "hidden" });
    await tab.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "估重算料");
    await tab.keyboard.press("ArrowRight");
    await tab.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "同款查价");
    assert(await history.evaluate(element => element.dataset.active === ""), "工具栏键盘焦点高亮");
    passed.push("估重和可选材料费，关闭后焦点回到 Arc 工具栏");

    await tab.keyboard.press("Enter");
    const lookup = tab.getByRole("dialog", { name: "同款查价" });
    await lookup.waitFor();
    const search = lookup.getByRole("searchbox", { name: "搜索已发出报价" });
    await search.fill("q235b 折弯");
    assert(await lookup.getByRole("link").count() === 1, "多条件过滤历史报价");
    await lookup.getByRole("link", { name: /机架钣金件.*S00039.*¥2,700/ }).waitFor();
    await search.fill("无匹配");
    await lookup.getByRole("status").filter({ hasText: "没有匹配的报价" }).waitFor();
    await search.fill("5052");
    await lookup.getByRole("link", { name: /变频器散热罩.*S00040/ }).click();
    await lookup.waitFor({ state: "hidden" });
    assert(new URL(tab.url()).searchParams.get("quote") === "S00040", "查价结果打开原报价");
    await tab.goBack();
    await rail.waitFor();
    await rail.getByRole("link", { name: /^查看原报价/ }).click();
    assert(new URL(tab.url()).searchParams.get("quote") === "S00040", "临期提醒打开当前展开的原报价");
    await tab.goBack();
    await rail.waitFor();
    passed.push("按材质与工艺查价、空状态、原报价和返回");

    await tab.evaluate(() => workbenchAppearance.select("dark"));
    const darkStyle = await reminders.evaluate(element => ({
      theme: document.documentElement.dataset.theme, background: getComputedStyle(element).backgroundColor
    }));
    assert(darkStyle.theme === "dark" && darkStyle.background === "rgb(27, 37, 32)", "右栏跟随深色主题");
    const narrowWidth = 320;
    await tab.setViewportSize({ width: narrowWidth, height: 844 });
    const stackedRail = await reminders.boundingBox();
    const stackedTodo = await todo.boundingBox();
    const stackedTools = await toolCard.boundingBox();
    assert(stackedRail.y >= stackedTodo.y + stackedTodo.height && stackedRail.x + stackedRail.width <= narrowWidth &&
      stackedTools.y > stackedRail.y + stackedRail.height && stackedTools.x + stackedTools.width <= narrowWidth, "窄屏两张卡片依次排列且无横向溢出");
    const narrowFacts = await secondDetails.locator(".quote-reminder-facts").boundingBox();
    const narrowActions = await secondDetails.locator(".quote-reminder-actions").boundingBox();
    assert(narrowActions.y >= narrowFacts.y + narrowFacts.height &&
      narrowActions.x + narrowActions.width <= narrowWidth, "窄屏操作在报价信息下方换行");
    await task("PRJ-0025").click();
    await taskPanel.getByRole("heading", { name: "空压站控制箱迁移" }).waitFor();
    assert(await tab.locator("#home-workbench-scroll").evaluate(element => element.inert), "窄屏办理时后台不可交互");
    await tab.keyboard.press("Escape");
    await taskPanel.waitFor({ state: "hidden" });
    await toolbar.waitFor();
    passed.push("深色主题、窄屏堆叠和窄屏办理返回");

    await tab.clock.setFixedTime(new Date("2026-12-05T18:00:01+08:00"));
    await tab.reload();
    const followup = reminders.getByRole("tab", { name: "客户预警" });
    await expiry.and(reminders.locator('[aria-selected="true"]')).waitFor();
    await expiry.press("ArrowRight");
    await followup.and(reminders.locator('[aria-selected="true"]')).waitFor();
    await followup.press("ArrowLeft");
    await rail.getByText("暂无即将到期的报价").waitFor();
    await toolbar.waitFor();
    assert(errors.length === 0, errors.join("\n"));
    passed.push("过期报价移出提醒、键盘切换预警、快捷工具仍可用");
    return passed;
  } finally {
    await context.close();
  }
}

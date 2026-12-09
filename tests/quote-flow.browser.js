// Use an isolated server seeded by tests/quote_flow_fixture.py.
async page => {
  const browser = page.context().browser();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 950 }, locale: "zh-CN", timezoneId: "Asia/Shanghai", reducedMotion: "reduce"
  });
  const checks = [];
  const errors = [];
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const url = new URL(page.url());
  const dashboard = new URL("?view=dashboard", url).href;
  const realTime = Date.now();
  const beijing = timestamp => new Date(timestamp + 8 * 3_600_000).toISOString();
  const date = beijing(realTime).slice(0, 10);
  const yesterday = beijing(realTime - 86_400_000).slice(0, 10);
  const sentAt = beijing(realTime - 120_000).slice(0, 19);
  const note1 = "客户要求将铭牌移至右门上沿，按 A0 图版登记。";
  const note2 = "客户已收到 B1 图版与新版报价，确认已转交采购核对。";
  try {
    const tab = await context.newPage();
    tab.setDefaultTimeout(6500);
    tab.on("pageerror", error => errors.push(error.message));
    await tab.clock.setFixedTime(new Date(date + "T13:00:00+08:00"));
    await tab.goto(new URL("?role=sales", url).href);
    const record = tab.getByRole("main", { name: "销售报价原单" });
    const versions = record.getByRole("navigation", { name: "报价版本" });
    const pick = async (label, option) => {
      await record.getByRole("combobox", { name: label, exact: true }).click();
      await tab.getByRole("option", { name: option, exact: true }).click();
    };
    const v1 = versions.getByRole("link", { name: "V1", exact: true });
    const v2 = versions.getByRole("link", { name: "V2", exact: true });
    const versionOnPage = value => record.locator(".quote-flow-reference").getByText("S00048 / " + value, { exact: true });
    const receipt = record.locator(".quote-flow-dispatch-receipt");
    const history = record.getByRole("list", { name: "本版沟通记录" });
    const saveDispatch = record.getByRole("button", { name: "登记已发出", exact: true });
    async function fillDispatch(channel, recipient) {
      await record.getByLabel("实际发出时间（北京时间）").fill(sentAt);
      await pick("发出渠道", channel);
      await record.getByLabel("收件人", { exact: true }).fill(recipient);
    }
    async function addFeedback(outcome, note, next, line) {
      await pick("客户反馈", outcome);
      if (line) await pick("关联明细", line);
      await record.getByLabel("沟通记录", { exact: true }).fill(note);
      await record.getByLabel("下次跟进时间（北京时间）").fill(next);
      await record.getByRole("button", { name: "保存跟进", exact: true }).click();
      await history.getByText(note, { exact: true }).waitFor();
    }

    await tab.locator("#sales-rows").getByRole("link", { name: "S00048", exact: true }).click();
    await versionOnPage("V2").waitFor();
    await v1.click();
    await versionOnPage("V1").waitFor();
    await record.getByRole("link", { name: "AE-202-A0.pdf", exact: true }).waitFor();
    assert((await record.locator(".quote-flow-total").innerText()).includes("¥10,400.00"), "V1 使用 A0 的批准快照");
    await fillDispatch("邮件", "客户项目联系人");
    await tab.route("**/api/quote-flow/versions/*/dispatch", route => route.abort(), { times: 1 });
    await saveDispatch.click();
    await record.getByRole("alert").filter({ hasText: /无法连接报价服务/ }).waitFor();
    assert(await record.getByLabel("收件人", { exact: true }).inputValue() === "客户项目联系人"
      && !await receipt.isVisible(), "送达失败保留表单，当前版本仍待发出");
    await saveDispatch.click();
    await receipt.getByText("客户项目联系人", { exact: true }).waitFor();
    await addFeedback("要求改图", note1, yesterday + "T16:00", "AE-202 双门控制柜");
    assert((await history.innerText()).includes("要求改图") && (await history.innerText()).includes("AE-202 双门控制柜"),
      "V1 关联本版明细和跟进时间");
    checks.push("V1 原单发出、断网保留表单、重试成功和关联明细");

    await v2.click();
    await versionOnPage("V2").waitFor();
    await record.getByRole("link", { name: "AE-202-B1.pdf", exact: true }).waitFor();
    assert((await record.locator(".quote-flow-total").innerText()).includes("¥10,900.00")
      && !await record.getByText(note1, { exact: true }).isVisible(), "V2 金额、图版和记录单独保存");
    await tab.goto(dashboard);
    const todo = tab.getByRole("region", { name: "我的待办", exact: true });
    const pending = todo.locator('[data-task-id="S00048"]');
    const category = todo.getByRole("button", { name: /^待发出/ });
    const range = todo.getByRole("combobox", { name: "待办范围" });
    await range.selectOption("mine");
    await category.click();
    const scroller = tab.locator("#home-workbench-scroll");
    const todoTop = await scroller.evaluate(element => { element.scrollTop = 125; return element.scrollTop; });
    await pending.and(tab.getByRole("link", { name: /去办理/ })).click();
    await versionOnPage("V2").waitFor();
    await record.getByRole("button", { name: "我的待办", exact: true }).click();
    await pending.and(tab.locator(":focus")).waitFor();
    assert(await category.getAttribute("aria-pressed") === "true" && await range.inputValue() === "mine"
      && await scroller.evaluate(element => element.scrollTop) === todoTop, "返回时恢复待办分类、范围、滚动和原行焦点");
    await pending.press("Enter");
    await versionOnPage("V2").waitFor();
    checks.push("待办定位 V2，同页返回保留两个筛选、滚动与焦点");
    await fillDispatch("客户平台", "客户采购联系人");
    await saveDispatch.click();
    await receipt.getByText("客户采购联系人", { exact: true }).waitFor();
    await addFeedback("客户已收到", note2, date + "T23:59");
    await v1.click();
    await history.getByText(note1, { exact: true }).waitFor();
    assert(!await history.getByText(note2, { exact: true }).isVisible(), "回查 V1 时只出现本版沟通");
    checks.push("V2 重新登记发出与反馈，V1 留存原图、金额和记录");

    await tab.goto(dashboard);
    await tab.getByRole("tab", { name: "客户预警" }).click();
    const reminders = tab.getByRole("region", { name: "下次跟进", exact: true });
    const first = reminders.getByRole("link", { name: /查看原报价 S00048 V1/ });
    const second = reminders.getByRole("link", { name: /查看原报价 S00048 V2/ });
    await first.waitFor();
    await second.waitFor();
    assert(await reminders.getByText("逾期", { exact: true }).isVisible()
      && await reminders.getByText(/今天 23:59/).isVisible(), "逾期和今日待跟进均可区分");
    assert(await reminders.getByRole("link").first().getAttribute("href") === await first.getAttribute("href"),
      "已经逾期的跟进排在今天之前");
    await tab.getByRole("region", { name: "工作台预警", exact: true })
      .screenshot({ path: "output/playwright/workbench-home-alerts.png", animations: "disabled" });
    await first.click();
    await history.getByText(note1, { exact: true }).waitFor();
    assert(new URL(tab.url()).searchParams.get("version") === "V1" && new URL(tab.url()).hash === "#customer-followup",
      "工作台准确打开 V1 原单的跟进区");
    await record.getByRole("button", { name: "工作台", exact: true }).click();
    await second.click();
    await history.getByText(note2, { exact: true }).waitFor();
    checks.push("工作台提醒按时点排序、V1/V2 跳同版原单、返回保留提醒页签");

    const invalid = new URL(tab.url());
    invalid.searchParams.set("version", "V9");
    await tab.goto(invalid.href);
    await record.getByText("找不到指定的报价版本。", { exact: true }).waitFor();
    await tab.goto(dashboard);
    const chart = tab.getByRole("region", { name: "报价与订单动态", exact: true });
    const period = chart.getByRole("combobox", { name: "业务动态统计时间" });
    await chart.getByText("¥21,300.00", { exact: true }).first().waitFor();
    await period.selectOption("six-months");
    await chart.getByRole("link", { name: "查看当月明细" }).waitFor();
    assert(await chart.locator(".quote-activity-date").count() === 6, "按月份展示近六个月");
    await period.selectOption("month");
    assert(await chart.locator(".quote-activity-date").count() === Number(date.slice(8)), "本月日期从月初到今天");
    await period.selectOption("week");
    const issueDay = chart.locator('.quote-activity-date[aria-label$="，2 份报价"]');
    await issueDay.click();
    await chart.getByRole("link", { name: "查看当天明细" }).click();
    await tab.locator("#sales-sent-range").waitFor();
    assert(await tab.locator("#sales-rows").getByRole("link", { name: "S00048", exact: true }).count() === 2,
      "日期明细使用两版服务端发出记录");
    await tab.goBack();
    await issueDay.and(tab.locator('[aria-pressed="true"]')).waitFor();
    await chart.getByRole("button", { name: "报价图表", exact: true }).click();
    const chartPicker = chart.getByRole("combobox", { name: "切换图表" });
    assert((await chartPicker.innerText()).includes("条形图"), "报价图表默认条形图");
    await chartPicker.click();
    assert(await chart.getByRole("option").count() === 7, "保留七种图表");
    await tab.keyboard.press("Escape");
    assert(errors.length === 0, errors.join("\n"));
    checks.push("不存在的版本提示、两版发出金额小计与日明细");
    return checks;
  } finally {
    await context.close();
  }
}

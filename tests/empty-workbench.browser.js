// Run with playwright-cli from an open workbench tab. All mutations use an isolated context.
async page => {
  const context = await page.context().browser().newContext({
    viewport: { width: 1440, height: 900 }, timezoneId: "Asia/Shanghai", locale: "zh-CN", reducedMotion: "reduce"
  });
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const checks = [];
  const errors = [];
  try {
    const tab = await context.newPage();
    tab.setDefaultTimeout(4500);
    tab.on("pageerror", error => errors.push(error.message));
    const dashboard = new URL("?view=dashboard", page.url()).href;
    await tab.clock.setFixedTime(new Date("2026-12-04T08:00:00+08:00"));
    await tab.goto(dashboard);
    const home = tab.locator("#home-workbench");
    const metrics = home.getByRole("region", { name: "业务指标" });
    const todo = tab.getByRole("region", { name: "我的待办", exact: true });
    const chart = tab.getByRole("region", { name: "报价与订单动态", exact: true });
    const pipeline = tab.getByRole("region", { name: "订单流转与商机管线" });

    async function emptyHome() {
      await todo.getByText("暂无待办", { exact: true }).waitFor();
      await tab.waitForFunction(() => document.querySelector('[data-metric="monthly-quotes"] .home-kpi-value')?.textContent === "0份");
      const values = await metrics.locator(".home-kpi-value").allTextContents();
      assert(values.join("|") === "—|0份|—|—|0笔|—|—|—", "可用空数据归零，无来源显示横线，实际 " + values.join("|"));
      assert(await metrics.locator(".home-kpi-gauge").count() === 0, "没有签单目标时不显示达成率");
      await home.getByRole("tab", { name: "业务预警" }).click();
      await home.getByText("暂无即将到期的报价").waitFor();
      await home.getByRole("tab", { name: "客户预警" }).click();
      await home.getByRole("region", { name: "下次跟进" }).getByText("暂无已发出报价", { exact: true }).waitFor();
      await chart.getByRole("button", { name: "报价图表", exact: true }).click();
      await chart.getByText("近 7 天暂无已发出报价").waitFor();
      await pipeline.getByRole("tab", { name: "商机管线", exact: true }).click();
      await pipeline.getByText("暂无商机记录").waitFor();
      assert(!/S0004[0-3]|PRJ-0025|MO-2612|AE-202|SLA 预警/.test(await home.innerText()), "首页无预置单号和预警");
    }
    await emptyHome();
    for (const button of await metrics.locator(".home-kpi-card h3 button").all()) {
      await button.click();
      const dialog = tab.getByRole("dialog");
      await dialog.locator(".home-kpi-empty").waitFor();
      await tab.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
    }
    checks.push("空首页、已接入与未接入指标、待办及预警");

    const kind = chart.getByRole("combobox", { name: "切换图表" });
    for (const name of ["折线图", "环形图", "流图", "画笔图表", "华夫饼图", "斜率图", "条形图"]) {
      await kind.click();
      await chart.getByRole("option", { name, exact: true }).click();
      await chart.getByText("近 7 天暂无已发出报价").waitFor();
      assert(await chart.locator(".recent-quotes-plot figure").count() === 0, name + "不生成数据点");
    }
    await chart.getByRole("link", { name: "查看报价明细" }).click();
    await tab.locator("#sales-empty").getByText("这段时间暂无已发出报价", { exact: true }).waitFor();
    assert(await tab.locator("#sales-rows tr").count() === 0, "日期明细与图表均为空");
    await tab.goBack();
    await pipeline.getByRole("tab", { name: /订单流转/ }).click();
    await pipeline.getByText("生产记录待接入", { exact: true }).waitFor();
    await pipeline.getByRole("tab", { name: "商机管线", exact: true }).click();
    await pipeline.getByRole("radio", { name: /工程评审/ }).click();
    await pipeline.getByText("此阶段暂无单据", { exact: true }).waitFor();
    checks.push("七种图表、报价明细、商机筛选和在制订单使用同一空数据范围");

    await tab.getByRole("button", { name: "通知", exact: true }).click();
    await tab.getByText("暂无通知", { exact: true }).waitFor();
    await tab.keyboard.press("Escape");
    const openUpcoming = async () => {
      await tab.getByRole("button", { name: "会议日历" }).click();
      const calendar = tab.getByRole("dialog", { name: "会议", exact: true });
      await calendar.getByRole("button", { name: "近期", exact: true }).click();
      return calendar;
    };
    let calendar = await openUpcoming();
    await calendar.getByText("0 场会议", { exact: true }).waitFor();
    await tab.keyboard.press("Escape");
    await tab.evaluate(() => {
      const userMeeting = {
        id: "manual-meeting", title: "同名会议保留核对", allDay: false, team: "sales", room: "",
        attendees: "林予安", notes: "手工填写", start: "2026-12-04T09:30", end: "2026-12-04T10:00"
      };
      localStorage.setItem("brand-nodo.meetings.lin", JSON.stringify([
        { ...userMeeting, id: "ae202-review" }, userMeeting, { format: "reserved" }
      ]));
      localStorage.setItem("brand-nodo.quote-flow.S00043.V2.sent", "2026-12-03T10:42:00+08:00");
    });
    await tab.reload();
    await emptyHome();
    const savedMeetings = await tab.evaluate(() => JSON.parse(localStorage.getItem("brand-nodo.meetings.lin")));
    assert(savedMeetings.length === 2 && savedMeetings[0].id === "manual-meeting"
      && savedMeetings[1].format === "reserved", "仅移除明确识别的预置会议，保留手工记录和未知格式");
    calendar = await openUpcoming();
    await calendar.getByText("1 场会议", { exact: true }).waitFor();
    await calendar.locator('.meeting-browse-item [data-meeting-id="manual-meeting"]').click();
    await calendar.getByText("手工填写", { exact: true }).waitFor();
    assert(await calendar.locator('[data-meeting-id="ae202-review"]').count() === 0, "旧示例会议已排除");
    await tab.goto(dashboard);
    checks.push("刷新后旧报价状态和旧示例会议均不回填，手工会议和备注仍可打开");

    await home.getByRole("button", { name: "新建询价" }).click();
    const form = tab.locator("#sales-create-dialog");
    assert(await form.locator('input[value="AE-202"]').count() === 0, "新建表单无示例型号");
    await form.getByRole("button", { name: "新建客户", exact: true }).click();
    await form.getByLabel("客户名称",{exact:true}).fill("澄岫样件核对组");
    await form.getByRole("button", { name: "建档并选用" }).click();
    await form.getByRole("button", { name: "建档并选用" }).waitFor({state:"detached"});
    await form.getByLabel("产品或零件名称").fill("业务录入核对");
    await form.getByRole("button", { name: "创建草稿" }).click();
    const created = tab.locator('#sales-rows tr').filter({ hasText: "业务录入核对" });
    await created.waitFor();
    const id = await created.getAttribute("data-quote");
    await tab.getByRole("link", { name: "NODO，返回工作台" }).click();
    await metrics.locator('[data-metric="inquiries"] .home-kpi-value').getByText("1", { exact: true }).waitFor();
    await todo.locator('[data-task-id="' + id + '"]').waitFor();
    await pipeline.getByRole("tab", { name: "商机管线", exact: true }).click();
    await pipeline.getByRole("link", { name: new RegExp(id) }).waitFor();
    await todo.locator('[data-task-id="' + id + '"]').click();
    await tab.locator("#sales-record").getByText("业务录入核对", { exact: true }).waitFor();
    assert(!(await tab.locator("#sales-record").innerText()).includes("AE-202"), "新单详情无样例型号");
    checks.push("手工新建询价进入待办、管线和待响应指标，点待办打开同一张原单");
    await tab.keyboard.press("Escape");
    const navigation = tab.getByRole("navigation", { name: "工作台模块", exact: true });
    await navigation.getByRole("button", { name: "项目列表", exact: true }).click();
    await navigation.getByRole("link", { name: "全部项目", exact: true }).click();
    assert(await tab.locator("#create-project,#project-dialog").count() === 0, "查阅页应移除旧版项目表单");
    await tab.getByRole("link", { name: "NODO，返回工作台" }).click();
    assert(await pipeline.getByRole("table", { name: "商机明细" }).getByRole("link").count() === 1, "管线只计新建的询价");
    checks.push("项目列表只供查阅，查看后管线仍仅有同一张询价");
    assert(errors.length === 0, errors.join("\n"));
    return checks;
  } finally {
    await context.close();
  }
}

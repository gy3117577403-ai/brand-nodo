// Run from a Playwright CLI tab on the local workbench.
async page => {
  const context = await page.context().browser().newContext({
    viewport: { width: 1361, height: 881 }, locale: "zh-CN", timezoneId: "America/Los_Angeles"
  });
  await context.addInitScript({ path: "tests/fixtures/workbench-data.js" });
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const passed = [];
  const errors = [];
  try {
    const tab = await context.newPage();
    tab.setDefaultTimeout(5000);
    tab.on("pageerror", error => errors.push(error.message));
    await tab.clock.setFixedTime(new Date("2026-12-03T14:00:00+08:00"));
    await tab.goto(new URL("?view=dashboard", page.url()).href);
    const card = tab.getByRole("region", { name: "报价与订单动态", exact: true });
    const todo = tab.getByRole("region", { name: "我的待办", exact: true });
    const select = card.getByRole("combobox", { name: "切换图表", exact: true });
    const menu = card.getByRole("listbox", { name: "切换图表", exact: true });
    const surface = select.locator("xpath=../..");
    const plot = card.locator(".recent-quotes-plot");
    const details = card.getByRole("link", { name: /^查看(?:当天|报价)明细/ });
    const periods = card.getByRole("group", { name: "报价统计周期" });
    const period = name => periods.getByRole("button", { name, exact: true });
    const date = name => card.getByRole("group", { name: "选择报价日期" }).getByRole("button", { name, exact: true });
    const subtotal = card.getByRole("status", { name: "报价小计" });
    const sentFrom = async () => new URL(await details.getAttribute("href"), tab.url()).searchParams.get("sentFrom");
    const sentTo = async () => new URL(await details.getAttribute("href"), tab.url()).searchParams.get("sentTo");
    const choose = async (name, kind) => {
      await tab.waitForFunction(() => {
        const trigger = document.querySelector('.recent-quotes-picker [role="combobox"]');
        const shape = trigger.parentElement.parentElement.getBoundingClientRect();
        return trigger.getAttribute("aria-expanded") === "false" && shape.height <= trigger.offsetHeight + 1;
      });
      await select.click();
      await menu.waitFor();
      await menu.getByRole("option", { name, exact: true }).click();
      await menu.waitFor({ state: "hidden" });
      await card.locator('[data-chart="' + kind + '"] figure').waitFor();
    };

    await card.waitFor();
    await card.getByRole("button", { name: "报价图表", exact: true }).click();
    await card.getByText("¥198,400.00", { exact: true }).waitFor();
    assert((await select.innerText()).includes("条形图"), "首次打开默认条形图");
    assert(await plot.locator("svg path[data-key]").count() === 7, "条形图由七个日期数据点组成");
    const bounds = await card.boundingBox();
    const todoBounds = await todo.boundingBox();
    const overview = await tab.locator(".home-overview").boundingBox();
    const metrics = await tab.getByRole("region", { name: "业务指标" }).boundingBox();
    const pipeline = await tab.getByRole("region", { name: "订单流转与商机管线" }).boundingBox();
    assert(Math.abs(Math.round(metrics.height) - 96) <= 2 && Math.abs(overview.x - pipeline.x) < 1 &&
      Math.abs(overview.width - pipeline.width) < 1 && pipeline.y >= bounds.y + bounds.height, "指标带、主栏与管线共用栅格边缘");
    assert(bounds.x === todoBounds.x && bounds.width === todoBounds.width &&
      Math.abs(bounds.y - todoBounds.y - todoBounds.height - 16) <= 1 && bounds.height <= 320,
      "待办下方同宽，间隔 16 px，首屏高度紧凑");
    assert(await sentFrom() === "2026-11-27" && await sentTo() === "2026-12-03", "非北京时间的浏览器仍按北京时间统计");
    const barSlider = plot.getByRole("slider");
    await barSlider.press("Home");
    assert((await barSlider.getAttribute("aria-valuetext")).includes("11月27日: 1 份"), "条形图键盘读出首日真实份数");
    passed.push("默认条形图、七个日期、对齐、北京时间及键盘读数");

    await barSlider.press("Enter");
    await subtotal.getByText("¥86,400.00", { exact: true }).waitFor();
    assert(await date("11/27").getAttribute("aria-pressed") === "true" && await sentFrom() === await sentTo(), "键盘选中柱对应当天");
    await date("12/01").click();
    await subtotal.getByText("¥0.00", { exact: true }).waitFor();
    assert(await sentFrom() === "2026-12-01" && await sentTo() === "2026-12-01", "空白日期仍能查看零份小计");
    const bars = await plot.locator('svg[role="img"]').boundingBox();
    await tab.mouse.click(bars.x + bars.width * (1.5 / 7), bars.y + bars.height / 2);
    await subtotal.getByText("¥112,000.00", { exact: true }).waitFor();
    assert(await sentFrom() === "2026-11-28" && await sentTo() === "2026-11-28", "点柱固定具体日期和小计");
    await details.click();
    const sales = tab.locator("#sales-workbench");
    await sales.locator("#sales-sent-range-text").getByText("发出时间 · 2026-11-28", { exact: true }).waitFor();
    assert(await sales.locator("#sales-rows [data-quote]").count() === 1
      && await sales.locator('#sales-rows [data-quote="S00040"]').isVisible(), "销售报价只显示当天的实际发出记录");
    await tab.goBack();
    await subtotal.getByText("¥112,000.00", { exact: true }).waitFor();
    await period("本月").click();
    await card.getByText("本月暂无已发出报价", { exact: true }).waitFor();
    assert(await sentFrom() === "2026-12-01" && await sentTo() === "2026-12-03"
      && await date("11/28").count() === 0, "切到本月排除上月且不保留过期选中日期");
    await period("近 7 天").press("ArrowLeft");
    await plot.locator("svg path[data-key]").first().waitFor();
    assert(await period("近 7 天").getAttribute("aria-pressed") === "true" && await sentFrom() === "2026-11-27", "周期可用键盘切回");
    passed.push("直接点柱、按键选日、空日小计、销售报价按日过滤、返回保留选择和切换周期");

    const closed = await select.boundingBox();
    assert(closed.height === 32 && await select.locator("xpath=..").locator("svg").count() === 2, "单行按钮为 32px，包含当前图标和箭头");
    const header = card.locator(".recent-quotes-heading");
    const headerBounds = await header.boundingBox();
    const barOption = menu.getByRole("option", { name: "条形图", exact: true });
    const lineOption = menu.getByRole("option", { name: "折线图", exact: true });
    const slopeOption = menu.getByRole("option", { name: "斜率图", exact: true });
    const activeOption = () => select.getAttribute("aria-activedescendant");

    await select.press("Enter");
    assert(await menu.getByRole("option").count() === 7 && await menu.locator('[data-part="value"] svg').count() === 7,
      "七种图表各有图标和名称");
    assert(await barOption.getAttribute("aria-selected") === "true" && await activeOption() === await barOption.getAttribute("id"),
      "打开时从当前图表开始，按键焦点留在选择器");
    await tab.waitForFunction(() => {
      const picker = document.querySelector(".recent-quotes-picker");
      const trigger = picker.querySelector('[role="combobox"]');
      const shape = trigger.parentElement.parentElement.getBoundingClientRect();
      const last = picker.querySelector('[role="option"]:last-child').getBoundingClientRect();
      return shape.width >= 219 && shape.bottom > last.bottom;
    });
    const expanded = await surface.boundingBox();
    assert(Math.abs(expanded.x + expanded.width - closed.x - closed.width) <= 1 &&
      expanded.x < closed.x && expanded.height > closed.height && (await header.boundingBox()).height === headerBounds.height,
      "从右边缘向左下展开，卡片标题和数字不被挤动");
    await slopeOption.hover();
    assert(await activeOption() === await slopeOption.getAttribute("id") && await plot.getAttribute("data-chart") === "bar",
      "悬停跟随高亮，确认前图表不变");
    await tab.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    await select.and(tab.locator(":focus")).waitFor();
    assert(await plot.getAttribute("data-chart") === "bar", "Esc 收回并保留原图");

    await select.click();
    await menu.waitFor();
    await card.getByRole("heading", { name: "报价与订单动态", exact: true }).click();
    await menu.waitFor({ state: "hidden" });
    await select.press("Space");
    await menu.waitFor();
    await tab.keyboard.press("Tab");
    await menu.waitFor({ state: "hidden" });
    assert(await plot.getAttribute("data-chart") === "bar", "点外部和 Tab 均可关闭，不触发换图");

    await select.press("Space");
    await menu.waitFor();
    await tab.keyboard.press("End");
    assert(await activeOption() === await slopeOption.getAttribute("id"), "End 定位到最后一项");
    await tab.keyboard.press("Home");
    assert(await activeOption() === await lineOption.getAttribute("id"), "Home 定位到第一项");
    await tab.keyboard.press("ArrowDown");
    assert(await activeOption() === await barOption.getAttribute("id"), "方向键浏览图表");
    await tab.keyboard.press("ArrowUp");
    await tab.keyboard.press("Enter");
    await menu.waitFor({ state: "hidden" });
    await plot.getByRole("figure", { name: "每日发出趋势" }).waitFor();
    const lineSlider = plot.getByRole("slider");
    await lineSlider.press("Home");
    assert((await lineSlider.getAttribute("aria-valuetext")).includes("11月27日"), "折线图支持逐日读数");

    await choose("环形图", "donut");
    const donutSegment = plot.getByRole("button", { name: /临湾成套/ });
    await donutSegment.click();
    assert(await donutSegment.getAttribute("aria-pressed") === "true", "环形图图例可以选中分段");
    await donutSegment.click();
    assert(await donutSegment.getAttribute("aria-pressed") === "false", "环形图图例可再次取消");
    await choose("流图", "stream");
    const streamLegend = plot.getByRole("button", { name: /临湾成套/ });
    await streamLegend.hover();
    assert(await plot.getByRole("group", { name: /layers/ }).getByRole("button").count() === 2, "流图显示两个真实客户图层");
    await plot.locator('[aria-roledescription="stream graph"]').press("ArrowLeft");
    await choose("华夫饼图", "waffle");
    const waffle = plot.locator('[aria-roledescription="waffle chart"]');
    await waffle.press("ArrowRight");
    const waffleSegment = plot.getByRole("button", { name: /临湾成套/ });
    await waffleSegment.click();
    assert(await waffleSegment.getAttribute("aria-pressed") === "true", "华夫饼图可以固定所选客户");
    await choose("斜率图", "slope");
    await plot.getByText("11/27–11/29", { exact: true }).first().waitFor();
    await plot.getByText("11/30–12/02", { exact: true }).first().waitFor();
    await plot.locator('[aria-roledescription="slope chart"]').press("ArrowDown");
    passed.push("七项带图标的形变选单，右侧锚定、悬停、键盘、外部关闭和原生图表交互");

    await choose("画笔图表", "brush");
    const start = plot.getByRole("slider", { name: "Window start" });
    const end = plot.getByRole("slider", { name: "Window end" });
    await start.press("ArrowRight");
    assert(await sentFrom() === "2026-11-28", "按键改变画笔左端日期");
    await end.press("ArrowLeft");
    assert(await sentTo() === "2026-12-02", "按键改变画笔右端日期");
    await start.press("Escape");
    assert(await sentFrom() === "2026-11-27" && await sentTo() === "2026-12-03", "Esc 重置画笔范围");
    const left = await start.boundingBox();
    const right = await end.boundingBox();
    const x = left.x + left.width / 2;
    const y = left.y + left.height / 2;
    await tab.mouse.move(x, y);
    await tab.mouse.down();
    await tab.mouse.move(x + (right.x - left.x) / 12, y, { steps: 4 });
    await tab.mouse.up();
    assert(await sentFrom() === "2026-11-28", "拖动到两日之间后，明细从图中第一个完整日期开始");
    await details.click();
    await sales.getByRole("heading", { name: "已发出报价" }).waitFor();
    await sales.getByRole("columnheader", { name: "发出时间" }).waitFor();
    await sales.locator("#sales-sent-range-text").getByText(/2026-11-28 至 2026-12-03/).waitFor();
    assert(await sales.locator("#sales-rows [data-quote]").count() === 1, "明细仅显示选区内已发出的报价");
    const quoteLink = sales.getByRole("link", { name: "S00040", exact: true });
    await quoteLink.click();
    await tab.locator("#sales-record-code").getByText("S00040", { exact: true }).waitFor();
    assert(new URL(tab.url()).searchParams.get("task") === "current", "可直接打开同一份原报价");
    const listCrumb = tab.getByRole("main", { name: "销售报价原单" }).getByRole("link", { name: "销售报价", exact: true });
    assert(new URL(await listCrumb.getAttribute("href")).searchParams.get("sentFrom") === "2026-11-28", "面包屑保留原列表日期地址");
    await listCrumb.click();
    await quoteLink.and(tab.locator(":focus")).waitFor();
    await sales.getByRole("link", { name: "清除日期" }).click();
    assert(await sales.locator("#sales-rows [data-quote]").count() === 2, "清除日期后显示全部发出跟进");
    await tab.goBack();
    await sales.getByRole("heading", { name: "已发出报价" }).waitFor();
    await tab.goBack();
    await card.waitFor();
    passed.push("画笔键盘、重置、拖动、带日期报价明细、清除和浏览器返回");

    const published = await tab.evaluate(() => window.workbenchPublishedQuote);
    await tab.route("**/api/quote-flow/versions", route => route.fulfill({ json: [published] }));
    await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
    await card.getByText("¥241,280.00", { exact: true }).waitFor();
    await card.getByText("3 份", { exact: true }).first().waitFor();
    await period("本月").click();
    await card.locator(".recent-quotes-summary").getByText("¥42,880.00", { exact: true }).waitFor();
    await date("3日").click();
    await subtotal.getByText("¥42,880.00", { exact: true }).waitFor();
    for (const [name, kind] of [
      ["条形图", "bar"], ["折线图", "line"], ["环形图", "donut"], ["流图", "stream"],
      ["画笔图表", "brush"], ["华夫饼图", "waffle"], ["斜率图", "slope"]
    ]) {
      await choose(name, kind);
      assert(await date("3日").getAttribute("aria-pressed") === "true" &&
        await subtotal.getByText("¥42,880.00", { exact: true }).isVisible(), "本月切图保留同一天和金额");
    }
    await period("近 7 天").click();
    passed.push("登记后同步更新周、月份数和金额，本月七种图表保持选中日期及小计");

    await tab.evaluate(() => workbenchAppearance.select("dark"));
    await tab.setViewportSize({ width: 320, height: 844 });
    for (const [name, kind] of [
      ["条形图", "bar"], ["折线图", "line"], ["环形图", "donut"], ["流图", "stream"],
      ["画笔图表", "brush"], ["华夫饼图", "waffle"], ["斜率图", "slope"]
    ]) {
      await choose(name, kind);
      assert(await card.evaluate(element => element.scrollWidth <= element.clientWidth + 1), name + "在窄屏不应撑出卡片");
    }
    await select.click();
    await menu.waitFor();
    await tab.waitForFunction(() => {
      const trigger = document.querySelector('.recent-quotes-picker [role="combobox"]');
      const shape = trigger.parentElement.parentElement;
      return document.documentElement.dataset.theme === "dark" && getComputedStyle(shape).backgroundColor === "rgb(45, 39, 56)";
    });
    const narrowMenu = await menu.boundingBox();
    assert(narrowMenu.x >= 0 && narrowMenu.x + narrowMenu.width <= 320, "深色窄屏菜单完整落在视口内");
    await tab.keyboard.press("Escape");
    await tab.clock.setFixedTime(new Date("2026-12-31T14:00:00+08:00"));
    await tab.reload();
    await card.getByRole("button", { name: "报价图表", exact: true }).click();
    await period("本月").click();
    await card.getByRole("group", { name: "选择报价日期" }).getByRole("button", { name: "31日", exact: true }).waitFor();
    await date("全期").press("End");
    assert(await date("31日").getAttribute("aria-pressed") === "true"
      && await card.evaluate(element => element.scrollWidth <= element.clientWidth + 1), "31 个日期在窄屏可选且不撑开卡片");
    await tab.clock.setFixedTime(new Date("2026-12-11T14:00:00+08:00"));
    await tab.reload();
    await card.getByRole("button", { name: "报价图表", exact: true }).click();
    await card.getByText("近 7 天暂无已发出报价").waitFor();
    await select.waitFor();
    assert(errors.length === 0, errors.join("\n"));
    passed.push("320px 窄屏七图、深色选择菜单、空状态和运行时检查");
    return passed;
  } finally {
    await context.close();
  }
}

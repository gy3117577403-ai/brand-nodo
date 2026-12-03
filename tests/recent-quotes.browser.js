// Run from a Playwright CLI tab on the local workbench.
async page => {
  const context = await page.context().browser().newContext({
    viewport: { width: 1361, height: 881 }, locale: "zh-CN", timezoneId: "America/Los_Angeles"
  });
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const passed = [];
  const errors = [];
  try {
    const tab = await context.newPage();
    tab.setDefaultTimeout(5000);
    tab.on("pageerror", error => errors.push(error.message));
    await tab.clock.setFixedTime(new Date("2026-12-03T14:00:00+08:00"));
    await tab.goto(new URL("?view=dashboard", page.url()).href);
    const card = tab.getByRole("region", { name: "近 7 天已发出报价" });
    const todo = tab.getByRole("region", { name: "我的待办", exact: true });
    const select = card.getByRole("combobox", { name: "图表" });
    const menu = tab.getByRole("listbox");
    const plot = card.locator(".recent-quotes-plot");
    const details = card.getByRole("link", { name: "查看报价明细" });
    const sentFrom = async () => new URL(await details.getAttribute("href"), tab.url()).searchParams.get("sentFrom");
    const sentTo = async () => new URL(await details.getAttribute("href"), tab.url()).searchParams.get("sentTo");
    const choose = async (name, kind) => {
      await select.click();
      await menu.getByRole("option", { name, exact: true }).click();
      await card.locator('[data-chart="' + kind + '"] figure').waitFor();
    };

    await card.waitFor();
    await card.getByText("¥198,400.00", { exact: true }).waitFor();
    assert((await select.innerText()).includes("条形图"), "首次打开默认条形图");
    assert(await plot.locator("svg path[data-key]").count() === 7, "条形图由七个日期数据点组成");
    const bounds = await card.boundingBox();
    const todoBounds = await todo.boundingBox();
    assert(bounds.x === todoBounds.x && bounds.width === todoBounds.width &&
      Math.abs(bounds.y - todoBounds.y - todoBounds.height - 12) <= 1 && bounds.height <= 340,
      "待办下方同宽，间隔 12px，首屏高度紧凑");
    assert(await sentFrom() === "2026-11-27" && await sentTo() === "2026-12-03", "非北京时间的浏览器仍按北京时间统计");
    const barSlider = plot.getByRole("slider");
    await barSlider.press("Home");
    assert((await barSlider.getAttribute("aria-valuetext")).includes("11月27日: 1 份"), "条形图键盘读出首日真实份数");
    passed.push("默认条形图、七个日期、对齐、北京时间及键盘读数");

    await select.press("Enter");
    assert(await menu.getByRole("option").count() === 7, "七种图表均在官方切换菜单内");
    assert(await menu.getByRole("option", { name: "条形图" }).getAttribute("aria-selected") === "true", "菜单标明当前图");
    assert(await menu.evaluate(element => getComputedStyle(element).backgroundColor !== "rgba(0, 0, 0, 0)"), "弹层有可辨认的背景");
    await tab.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    await tab.waitForFunction(() => document.activeElement?.id === "recent-quotes-chart");
    await select.press("Space");
    await menu.getByRole("option", { name: "条形图" }).and(tab.locator(":focus")).waitFor();
    await tab.keyboard.press("ArrowUp");
    await menu.getByRole("option", { name: "折线图" }).and(tab.locator(":focus")).waitFor();
    await tab.keyboard.press("Enter");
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
    passed.push("菜单键鼠切换与关闭焦点，折线、环形、流图、华夫饼、斜率的原生操作");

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
    const sales = tab.locator("#sales-workbench");
    await sales.getByRole("heading", { name: "已发出报价" }).waitFor();
    await sales.getByRole("columnheader", { name: "发出时间" }).waitFor();
    await sales.locator("#sales-sent-range-text").getByText(/2026-11-28 至 2026-12-03/).waitFor();
    assert(await sales.locator("#sales-rows [data-quote]").count() === 1, "明细仅显示选区内已发出的报价");
    await sales.locator('[data-quote="S00040"] button.queue-row-trigger').click();
    assert(await sales.locator('[data-quote="S00040"] button.queue-row-trigger').getAttribute("aria-pressed") === "true", "可打开同一份原报价");
    await sales.getByRole("link", { name: "清除日期" }).click();
    assert(await sales.locator("#sales-rows [data-quote]").count() === 2, "清除日期后显示全部发出跟进");
    await tab.goBack();
    await sales.getByRole("heading", { name: "已发出报价" }).waitFor();
    await tab.goBack();
    await card.waitFor();
    passed.push("画笔键盘、重置、拖动、带日期报价明细、清除和浏览器返回");

    await todo.locator('[data-task-id="S00043"]').click();
    const task = tab.locator("#home-task-panel");
    await task.getByRole("button", { name: "登记已发出" }).click();
    await task.getByText(/已登记发出/).waitFor();
    await task.getByRole("button", { name: "返回工作台" }).click();
    await card.getByText("¥241,280.00", { exact: true }).waitFor();
    await card.getByText("3 份", { exact: true }).first().waitFor();
    passed.push("登记已发出后同页更新份数和金额");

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
    assert(await menu.evaluate(element => document.documentElement.dataset.theme === "dark" &&
      getComputedStyle(element).backgroundColor === "rgb(37, 50, 43)"), "深色下选择弹层跟随抬升背景");
    await tab.keyboard.press("Escape");
    await tab.clock.setFixedTime(new Date("2026-12-11T14:00:00+08:00"));
    await tab.reload();
    await card.getByText("近 7 天暂无已发出报价").waitFor();
    await select.waitFor();
    assert(errors.length === 0, errors.join("\n"));
    passed.push("320px 窄屏七图、深色选择菜单、空状态和运行时检查");
    return passed;
  } finally {
    await context.close();
  }
}

// Run from a Playwright CLI tab on the local workbench.
async page => {
  const context = await page.context().browser().newContext({
    viewport: { width: 1361, height: 881 }, locale: "zh-CN", timezoneId: "America/Los_Angeles", reducedMotion: "no-preference"
  });
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  try {
    const tab = await context.newPage();
    const errors = [];
    tab.on("pageerror", error => errors.push(error.message));
    await tab.clock.setFixedTime(new Date("2026-12-04T09:00:00+08:00"));
    await tab.goto(new URL("?view=dashboard", page.url()).href);
    const card = tab.getByRole("region", { name: "报价与订单动态" });
    const period = card.getByRole("combobox", { name: "业务动态统计时间" });
    const dates = card.locator(".quote-activity-date");
    const quoteLink = card.getByRole("link", { name: "查看报价" });
    const orderLink = card.getByRole("link", { name: "查看订单" });
    const orders = tab.getByRole("region", { name: "订单管理", exact: true });
    await card.waitFor();
    assert(await dates.count() === 7 && await period.inputValue() === "week", "首屏显示近七天");
    assert(await card.locator(".quote-activity-profile .quote-activity-line").count() === 2, "报价和订单各有一条趋势线");

    const startWidths = await dates.evaluateAll(buttons => [buttons[0].offsetWidth, buttons.at(-1).offsetWidth]);
    await dates.last().press("Home");
    const selected = dates.and(card.locator('[aria-pressed="true"]'));
    assert((await selected.getAttribute("aria-label")).startsWith("11月28日，1 份报价"), "按 Home 展开北京日期首日");
    await tab.waitForFunction(() => {
      const buttons = [...document.querySelectorAll(".quote-activity-date")];
      const animations = [buttons[0], buttons.at(-1)].flatMap(button => button.getAnimations())
        .filter(animation => ["flex-basis", "flex-grow"].includes(animation.transitionProperty));
      if (animations.length !== 4) return false;
      for (const animation of animations) {
        animation.pause();
        animation.currentTime = 75;
      }
      return true;
    });
    await tab.waitForFunction(([narrow, wide]) => {
      const dates = [...document.querySelectorAll(".quote-activity-date")];
      const open = dates[0].getBoundingClientRect(), closing = dates.at(-1).getBoundingClientRect();
      const points = [...document.querySelectorAll(".quote-activity-profile circle[data-active]")];
      return open.width > narrow + 5 && open.width < wide - 5 && closing.width > narrow + 5 && closing.width < wide - 5 &&
        points.length === 2 && points.every(point => {
          const box = point.getBoundingClientRect();
          return Math.abs(box.left + box.width / 2 - open.left - open.width / 2) < 1;
        });
    }, startWidths);
    await dates.evaluateAll(buttons => buttons.flatMap(button => button.getAnimations())
      .filter(animation => animation.playState === "paused").forEach(animation => animation.play()));
    const ownerRows = () => selected.locator(".quote-activity-owner").evaluateAll(rows =>
      rows.map(row => Array.from(row.querySelectorAll(".quote-activity-owner-name, strong[data-series]"), cell => cell.textContent)));
    assert(JSON.stringify(await ownerRows()) === JSON.stringify([
      ["林予安", "1", "0"], ["李明", "0", "0"], ["章丹", "0", "0"], ["钱玉楠", "0", "0"], ["梅时敏", "0", "0"]
    ]), "展开日期按销售显示正式发出的报价及零活动人");
    const href = new URL(await quoteLink.getAttribute("href"), tab.url());
    assert(href.searchParams.get("sentFrom") === "2026-11-28" && href.searchParams.get("sentTo") === "2026-11-28", "查看报价使用选中的日期范围");
    await dates.nth(2).evaluate(button => button.click());
    await dates.nth(3).evaluate(button => button.click());
    await tab.waitForFunction(() => {
      const selected = document.querySelector('.quote-activity-date[aria-pressed="true"]');
      const expanded = document.querySelectorAll(".quote-activity-expanded");
      return selected?.getAttribute("aria-label").startsWith("12月1日，") && expanded.length === 1 && selected.contains(expanded[0]);
    });
    assert((await ownerRows()).reduce((count, row) => count + Number(row[2]), 0) === 7, "快速切换后明细对应最后选中的日期");

    await period.selectOption("month");
    assert(await dates.count() === 4, "本月按日显示到当天");
    await dates.last().press("Home");
    assert(JSON.stringify(await ownerRows()) === JSON.stringify([
      ["林予安", "0", "0"], ["李明", "0", "3"], ["章丹", "0", "2"], ["钱玉楠", "0", "1"], ["梅时敏", "0", "1"]
    ]), "换日期后逐人订单合计与当天的七单一致");
    await orderLink.click();
    assert(await tab.title() === "订单管理 · NODO" && !await card.isVisible(), "查看订单进入订单管理");
    await orders.getByText("S00325", { exact: true }).waitFor();
    assert(await orders.locator("tbody tr").count() === 7 && await orders.locator("tbody time").allTextContents().then(dates =>
      dates.every(day => day === "2026-12-01")), "按确认日展示订单，包含以前月份报价形成的订单");
    await tab.goBack();
    await card.waitFor();
    assert(await period.inputValue() === "month" && (await selected.getAttribute("aria-label")).startsWith("12月1日，"), "返回保留统计范围与选中日期");

    await period.selectOption("six-months");
    assert(await dates.count() === 6, "近六个月按月分组");
    assert((await ownerRows()).reduce((count, row) => count + Number(row[2]), 0) === 12, "展开月份仍显示该月逐人订单");
    await orderLink.click();
    await orders.getByText("2026-12-01 至 2026-12-04", { exact: true }).waitFor();
    assert(await orders.locator("tbody tr").count() === 12, "月份入口保留完整选中的确认区间");
    await orders.getByRole("link", { name: "清除日期" }).click();
    await tab.getByRole("table", { name: "项目列表" }).waitFor();
    await tab.goBack();
    await orders.waitFor();
    await tab.goBack();
    await card.waitFor();
    const entries = tab.getByRole("region", { name: "快捷入口", exact: true });
    assert(await entries.locator(".home-quick-entry").count() === 6 && await entries.locator("button:disabled").count() === 4,
      "六个快捷入口清楚区分当前可用与待接入的模块");
    await entries.getByRole("button", { name: "新建报价" }).click();
    const create = tab.getByRole("dialog", { name: "新建报价" });
    await create.waitFor();
    assert(await create.getByLabel("商机名称").count() === 0, "新建报价移除商机名称");
    await tab.keyboard.press("Escape");
    await entries.getByRole("link", { name: "经营报表" }).click();
    await card.getByRole("heading", { name: "报价与订单动态" }).and(tab.locator(":focus")).waitFor();

    await tab.setViewportSize({ width: 320, height: 844 });
    await period.selectOption("week");
    const viewport = card.locator(".quote-activity-viewport");
    assert(await viewport.evaluate(element => element.scrollWidth > element.clientWidth), "窄屏日期栏在卡片内横向滚动");
    assert((await card.boundingBox()).width <= 320, "趋势卡没有撑宽页面");
    await card.locator(".quote-activity-profile").waitFor({ state: "attached" });
    assert(await selected.locator(".quote-activity-owners").evaluate(owners => {
      const profile = owners.closest(".quote-activity-stage").querySelector(".quote-activity-profile");
      return owners.getBoundingClientRect().bottom <= profile.getBoundingClientRect().top;
    }), "窄屏逐人明细不与趋势线重叠");
    await dates.last().press("Home");
    await tab.waitForFunction(() => {
      const button = document.querySelector('.quote-activity-date[aria-pressed="true"]');
      const viewport = button.closest(".quote-activity-viewport");
      const bounds = button.getBoundingClientRect(), frame = viewport.getBoundingClientRect();
      return bounds.left >= frame.left - 1 && bounds.right <= frame.right + 1 &&
        !button.getAnimations().some(animation => animation.transitionProperty === "flex-basis");
    });
    await tab.emulateMedia({ reducedMotion: "reduce" });
    await dates.first().press("End");
    assert(await selected.evaluate(button => getComputedStyle(button).transitionProperty === "none" &&
      Math.abs(button.clientWidth - button.querySelector(".quote-activity-expanded").clientWidth) <= 1), "减少动态效果时直接展开完整日期");
    await orderLink.click();
    await orders.getByText("所选日期暂无已确认订单。").waitFor();
    await tab.goBack();
    await entries.getByRole("button", { name: "新建报价" }).click();
    await create.getByLabel("客户名称").fill("  ");
    await create.getByRole("button", { name: "创建草稿" }).click();
    assert(await create.getByLabel("客户名称").evaluate(input => !input.validity.valid), "客户名称仍必填，空格无效");
    await create.getByLabel("客户名称").fill("测试客户");
    await create.getByLabel("数量（台）").fill("4");
    await create.getByRole("button", { name: "创建草稿" }).click();
    const draft = tab.locator("#sales-quote-detail");
    await draft.getByText("AE-202 报价", { exact: true }).waitFor();
    await draft.getByText(/测试客户/).waitFor();
    await draft.getByText("4 台", { exact: true }).waitFor();
    assert(errors.length === 0, errors.join("\n"));
    return ["展开收起与两条走势同步、快速切换更新明细、窄屏滚动及系统减少动态效果", "订单管理按选中日期进入，支持月份、空结果和返回", "新建报价移除商机名称后仍可校验并生成草稿"];
  } finally {
    await context.close();
  }
}

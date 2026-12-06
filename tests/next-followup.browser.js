// Run with Playwright CLI from a tab on the local workbench.
async page => {
  const context = await page.context().browser().newContext({
    viewport: { width: 1536, height: 960 }, locale: "zh-CN", timezoneId: "Asia/Shanghai"
  });
  await context.addInitScript({ path: "tests/fixtures/workbench-data.js" });
  const dashboard = new URL("?view=dashboard", page.url()).href;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", dateStyle: "short" }).format(new Date());
  const dayOffset = days => new Date(Date.parse(today + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
  const tomorrow = dayOffset(1);
  const later = dayOffset(2);
  const dayMonth = date => date.slice(0, 7);
  const monthLabel = date => new Intl.DateTimeFormat("zh-CN", {
    month: "long", year: "numeric", timeZone: "UTC"
  }).format(new Date(date + "T00:00:00Z"));
  const [year, month] = dayMonth(today).split("-").map(Number);
  const nextMonth = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const passed = [];
  const errors = [];
  let tab;
  try {
    tab = await context.newPage();
    tab.setDefaultTimeout(6000);
    tab.on("pageerror", error => errors.push(error.message));
    const card = tab.getByRole("region", { name: "下次跟进", exact: true });
    const tools = tab.getByRole("region", { name: "销售快捷工具", exact: true });
    const reminders = tab.getByRole("region", { name: "报价提醒", exact: true });
    const expiry = reminders.getByRole("tab", { name: /^报价到期/ });
    const followupTab = page => page.getByRole("tab", { name: /^下次跟进/ });
    const field = id => card.getByRole("button", { name: new RegExp("^(?:安排|修改) " + id + " 跟进") });
    const original = id => card.getByRole("link", { name: new RegExp("^查看原报价 " + id) });
    const calendar = id => card.getByRole("dialog", { name: id + " 跟进日期日历" });
    const rowCount = () => card.getByRole("listitem").count();
    const date = (id, day) => calendar(id).locator('[data-present] [data-date="' + day + '"]');
    const workbenchScroll = tab.locator("#home-workbench-scroll");
    async function checkPipelineBoundary(surface, label) {
      const gaps = await workbenchScroll.evaluate((scroll, selector) => {
        const rail = document.querySelector(selector);
        const pipeline = document.getElementById("home-pipeline");
        const initial = scroll.scrollTop;
        const range = scroll.scrollHeight - scroll.clientHeight;
        const gaps = [0, .33, .66, 1].map(progress => {
          scroll.scrollTop = range * progress;
          return pipeline.getBoundingClientRect().top - rail.getBoundingClientRect().bottom;
        });
        scroll.scrollTop = initial;
        return gaps;
      }, surface);
      assert(gaps.every(gap => gap >= 0), label + "跨过了商机管线边界，间距 " + gaps.join(", "));
    }
    async function choose(id, day) {
      const openedDay = await field(id).getAttribute("title") ?? today;
      await field(id).click();
      if (dayMonth(openedDay) !== dayMonth(day)) {
        const direction = openedDay < day ? "下个月" : "上个月";
        await calendar(id).getByRole("button", { name: direction }).click();
        await calendar(id).getByRole("grid", { name: monthLabel(day) }).waitFor();
      }
      await date(id, day).click();
      await calendar(id).waitFor({ state: "hidden" });
    }

    await tab.goto(dashboard);
    await followupTab(tab).click();
    await card.waitFor();
    const cardRect = await reminders.boundingBox();
    const toolRect = await tools.boundingBox();
    assert(cardRect.x === toolRect.x && cardRect.width === toolRect.width &&
      toolRect.y > cardRect.y + cardRect.height && await expiry.isVisible() && await followupTab(tab).isVisible(),
      "到期和跟进共用右栏卡片，快捷工具排在下方");
    assert(cardRect.height <= 175 && await rowCount() === 2,
      "桌面默认卡片紧凑并展示两条");
    assert(await card.getByText(/今日 \d+/).count() === 0 && await card.getByRole("button", { name: /^安排 S\d+ 跟进$/ }).count() === 2,
      "未安排的报价不显示跟进日期或今日计数");
    await original("S00040").waitFor();
    await original("S00039").waitFor();
    passed.push("右栏位置、紧凑双行、未安排状态");
    await tab.setViewportSize({ width: 1361, height: 881 });
    await checkPipelineBoundary("#home-quote-followup", "默认右栏");
    await tab.setViewportSize({ width: 1279, height: 881 });
    await tab.waitForFunction(() => {
      const todo = document.getElementById("home-workbench-todos").getBoundingClientRect();
      const rail = document.getElementById("home-quote-followup").getBoundingClientRect();
      return Math.abs(todo.width - rail.width) < 1 && rail.top > todo.bottom;
    });
    await tab.setViewportSize({ width: 1361, height: 881 });
    await tab.waitForFunction(() => {
      const todo = document.getElementById("home-workbench-todos").getBoundingClientRect();
      const chart = document.getElementById("home-recent-quotes").getBoundingClientRect();
      const rail = document.getElementById("home-quote-followup").getBoundingClientRect();
      return Math.abs(todo.top - rail.top) < 1 && rail.left > Math.max(todo.right, chart.right);
    });
    await tab.setViewportSize({ width: 1536, height: 960 });

    await field("S00039").press("ArrowDown");
    const picker = calendar("S00039");
    await picker.waitFor();
    const focusedDate = day => tab.waitForFunction(expected => document.activeElement?.getAttribute("data-date") === expected, day);
    await focusedDate(today);
    await tab.keyboard.press("ArrowRight");
    await focusedDate(tomorrow);
    await tab.keyboard.press("ArrowLeft");
    await focusedDate(today);
    await picker.getByRole("button", { name: "下个月" }).click();
    await picker.getByRole("grid", { name: monthLabel(nextMonth) }).waitFor();
    await picker.getByRole("button", { name: "上个月" }).click();
    await picker.getByRole("grid", { name: monthLabel(today) }).waitFor();
    await date("S00039", today).click();
    await picker.waitFor({ state: "hidden" });
    await card.getByText("今日 1", { exact: true }).waitFor();
    assert(await field("S00039").getAttribute("title") === today, "跟进日期按所点当天保存");
    assert((await card.getByRole("link").first().getAttribute("aria-label")).startsWith("查看原报价 S00039"),
      "已安排的报价排在未安排的报价上方");
    passed.push("Arc 键盘选日、月份切换、选择与今日计数");

    await expiry.click();
    await card.waitFor({ state: "hidden" });
    await expiry.press("ArrowRight");
    await card.getByText("今日 1", { exact: true }).waitFor();
    assert(await field("S00039").getAttribute("title") === today, "切换页签保留已设日期");
    passed.push("两页签支持键盘切换和保留跟进日期");

    await tab.reload();
    await followupTab(tab).click();
    await card.getByText("今日 1", { exact: true }).waitFor();
    await field("S00039").click();
    await picker.waitFor();
    await date("S00039", today).and(picker.locator('[aria-selected="true"]')).waitFor();
    await tab.keyboard.press("Escape");
    await picker.waitFor({ state: "hidden" });
    assert(await field("S00039").evaluate(element => document.activeElement === element), "Esc 后焦点返回日期入口");
    await field("S00039").click();
    await tab.getByRole("heading", { name: "我的待办", exact: true }).click();
    await picker.waitFor({ state: "hidden" });
    await choose("S00039", later);
    assert(await field("S00039").getAttribute("title") === later, "同一单可以改期");
    assert(await card.getByText("今日 1", { exact: true }).count() === 0, "改到其他日期后今日数同步更新");
    passed.push("刷新还原选中日期、Esc 和外部点击、改期");

    const peer = await context.newPage();
    await peer.goto(dashboard);
    await followupTab(peer).click();
    const peerCard = peer.getByRole("region", { name: "下次跟进", exact: true });
    await peerCard.getByRole("button", { name: "修改 S00039 跟进日期，" + later }).waitFor();
    await field("S00039").click();
    await picker.getByRole("button", { name: "清除", exact: true }).click();
    await picker.waitFor({ state: "hidden" });
    await peerCard.getByRole("button", { name: /安排 S00039 跟进/ }).waitFor();
    await peer.close();
    await tab.bringToFront();
    await tab.reload();
    await followupTab(tab).click();
    await field("S00039").waitFor();
    assert(await field("S00039").getAttribute("title") === null, "清除后刷新仍未安排");
    passed.push("官方清除按钮、跨标签同步、清除后刷新");

    await choose("S00040", later);
    await tab.evaluate(() => {
      const save = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("brand-nodo.next-followup.")) throw new DOMException("Storage blocked", "QuotaExceededError");
        return save.call(this, key, value);
      };
    });
    await choose("S00040", today);
    await card.getByRole("alert").filter({ hasText: "跟进日期保存失败" }).waitFor();
    assert(await field("S00040").getAttribute("title") === later, "写入失败保留已保存日期");
    await tab.reload();
    await followupTab(tab).click();
    await field("S00040").waitFor();
    assert(await field("S00040").getAttribute("title") === later, "失败写入未覆盖记录");
    await original("S00040").click();
    const quoteRow = tab.locator('#sales-rows [data-quote="S00040"] .queue-row-trigger');
    await quoteRow.waitFor();
    assert(new URL(tab.url()).searchParams.get("quote") === "S00040" &&
      await quoteRow.getAttribute("aria-pressed") === "true", "原报价入口选中对应单据");
    await tab.goBack();
    await card.waitFor();
    assert(await field("S00040").getAttribute("title") === later, "从原报价返回仍保留跟进");
    passed.push("存储失败反馈与回滚、查看原单与返回");

    const task = tab.getByRole("main", { name: "销售报价原单" });
    await tab.locator('[data-task-id="S00043"]').click();
    await task.getByRole("button", { name: "登记已发出" }).click();
    await task.getByText(/已登记发出/).waitFor();
    await task.getByRole("button", { name: "返回我的待办" }).click();
    const expand = card.getByRole("button", { name: "查看全部" });
    await expand.waitFor();
    assert(await rowCount() === 2, "发出新报价后卡片仍默认两行");
    await expand.click();
    assert(await rowCount() === 3, "完整列表包含全部已发出报价");
    await checkPipelineBoundary("#home-quote-followup", "展开后的右栏");
    passed.push("单双栏切换、默认右栏及展开跟进的滚动边界");
    await original("S00043").waitFor();
    await choose("S00039", today);
    await card.getByRole("button", { name: "收起", exact: true }).click();
    assert(await rowCount() === 2, "收起恢复紧凑行数");
    await card.getByText("今日 1", { exact: true }).waitFor();
    const saved = await tab.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith("brand-nodo.next-followup.")));
    assert(saved.some(([key, day]) => decodeURIComponent(key).endsWith('["S00039","V1"]') && day === today),
      "选定日期按报价编号和版本存储");
    passed.push("原流程发出新报价、全部列表、收起和按版本存储");

    await tab.evaluate(() => workbenchAppearance.select("dark"));
    const dark = await reminders.evaluate(element => getComputedStyle(element).backgroundColor);
    assert(dark === "rgb(27, 37, 32)", "卡片跟随深色主题");
    await tab.setViewportSize({ width: 320, height: 844 });
    await field("S00039").click();
    await picker.waitFor();
    const popupRect = await picker.boundingBox();
    assert(popupRect.x >= 0 && popupRect.x + popupRect.width <= 320 && popupRect.y >= 0 &&
      popupRect.y + popupRect.height <= 844, "320 像素视口日历未被裁切");
    await date("S00039", tomorrow).click();
    await picker.waitFor({ state: "hidden" });
    assert(await field("S00039").getAttribute("title") === tomorrow, "窄屏也能选日");
    assert(errors.length === 0, errors.join("\n"));
    passed.push("深色、320 像素日历与运行时检查");
    return passed;
  } catch (error) {
    if (tab) error.message += "\nLocation: " + tab.url() + "\n" + (await tab.locator("#home-quote-followup").ariaSnapshot()).slice(-3600);
    throw error;
  } finally {
    await context.close();
  }
}

// Run against a technical workspace with the model and review fixture.
async page => {
  const origin = new URL(page.url()).origin;
  const context = await page.context().browser().newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    reducedMotion: "no-preference",
  });
  const live = await context.newPage();
  live.setDefaultTimeout(7000);
  const exact = name => ({ name, exact: true });
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const task = live.getByRole("region", exact("技术待办"));
  const review = live.getByRole("region", exact("最近核对"));
  const model = live.getByRole("region", exact("模型资料"));
  const drawer = live.locator("#engineering-task-detail[data-state='open']");
  const search = model.getByRole("combobox", exact("搜索型号、名称或单号"));
  const errors = [];
  live.on("pageerror", error => errors.push(error.message));

  try {
    await live.goto(origin + "/project-workbench.html?view=dashboard");
    const queueRow = task.getByRole("button", { name: /^AE-202/ });
    const reviewRow = review.getByRole("button", { name: /^AE-202/ });
    const modelRow = model.getByRole("button", { name: /A3 资料盒 V01 NODO-A3-01/ });
    await queueRow.waitFor();
    await reviewRow.waitFor();
    await modelRow.waitFor();
    const header = await task.locator("header").first().boundingBox();
    const title = await task.getByRole("heading", exact("技术待办")).boundingBox();
    const filters = await task.getByRole("group", exact("技术任务状态")).boundingBox();
    const actions = await task.getByRole("button", exact("工程提醒")).boundingBox();
    const center = box => box.y + box.height / 2;
    assert(Math.abs(header.height - 56) <= 1 && Math.abs(center(title) - center(filters)) <= 1 &&
      Math.abs(center(actions) - center(filters)) <= 1, "桌面标题、状态筛选和操作在 56px 工具栏同排");
    const left = await review.boundingBox();
    const right = await model.boundingBox();
    assert(Math.abs(left.y - right.y) <= 1 && Math.abs(left.height - right.height) <= 1 &&
      Math.abs(right.x - left.x - left.width - 16) <= 1, "下方卡片上下对齐，间距为 16px");
    assert(await modelRow.locator(".eng-model-row-title").getByText("V01", exact("V01")).isVisible(),
      "版次紧挨资料名称");

    for (const [card, kind] of [[task, "tasks"], [review, "reviews"], [model, "models"]]) {
      await live.mouse.move(12, 10);
      const art = card.locator(".eng-card-art");
      const size = await art.boundingBox();
      const read = () => card.evaluate(element => {
        const style = getComputedStyle(element);
        return { radius: style.borderRadius, y: element.getBoundingClientRect().y, shadow: style.boxShadow,
          border: style.borderTopColor, transform: style.transform };
      });
      const initial = await read();
      assert(size.width === 104 && size.height === 40 && initial.radius === "14px" &&
        await art.getAttribute("data-kind") === kind && await art.getAttribute("aria-hidden") === "true" &&
        await art.evaluate(element => getComputedStyle(element).pointerEvents === "none"), "线稿尺寸和点击层正确");
      await card.hover({ position: { x: 22, y: 16 } });
      await live.waitForFunction(type =>
        Number(getComputedStyle(document.querySelector('.eng-card-art[data-kind="' + type + '"]')).opacity) > .99, kind);
      const active = await read();
      assert(Math.abs(active.y - initial.y) < .2 && active.transform === "none" &&
        active.shadow !== initial.shadow && active.border !== initial.border, "悬停加深边线和图案，整卡原位");
    }
    await live.mouse.move(12, 10);
    await live.waitForFunction(() => Number(getComputedStyle(document.querySelector('.eng-card-art[data-kind="models"]')).opacity) < .86);
    await live.screenshot({ path: "output/playwright/engineering-recent-resources.png", animations: "disabled" });

    await task.getByRole("button", exact("工程提醒")).click();
    await live.getByRole("tab", exact("临期")).waitFor();
    await live.keyboard.press("Escape");
    await queueRow.press("Enter");
    await drawer.getByRole("heading", exact("AE-202 双门控制柜")).waitFor();
    await drawer.getByText("S00050 · B2 · 明细 01", exact("S00050 · B2 · 明细 01")).waitFor();
    await drawer.getByRole("button", exact("关闭任务详情")).click();
    await drawer.waitFor({ state: "hidden" });
    await reviewRow.click();
    await drawer.getByText("S00048 · B1 · 明细 01", exact("S00048 · B1 · 明细 01")).waitFor();
    await live.keyboard.press("Escape");
    await drawer.waitFor({ state: "hidden" });

    await search.fill("S00050");
    await model.getByRole("option", { name: /V01.*NODO-A3-01/ }).waitFor();
    await model.getByRole("button", exact("有单据关联")).click();
    assert(await model.getByRole("button", exact("有单据关联")).getAttribute("aria-pressed") === "true",
      "装饰与展开的搜索结果保留筛选按钮点击");
    await modelRow.click();
    const preview = live.getByRole("dialog", exact("A3 资料盒 · V01"));
    await preview.getByRole("button", { name: /S00050.*明细 01/ }).waitFor();
    await live.keyboard.press("Escape");
    await preview.waitFor({ state: "hidden" });

    await live.setViewportSize({ width: 390, height: 780 });
    const narrowTitle = await task.getByRole("heading", exact("技术待办")).boundingBox();
    const narrowFilters = await task.getByRole("group", exact("技术任务状态")).boundingBox();
    const narrowReview = await review.boundingBox();
    const narrowModel = await model.boundingBox();
    assert(narrowFilters.y >= narrowTitle.y + narrowTitle.height && narrowModel.y > narrowReview.y + narrowReview.height &&
      await live.locator("#engineering-workspace").evaluate(element => element.scrollWidth <= element.clientWidth + 1),
      "窄窗工具栏换行、下方卡片堆叠且无横向溢出");

    const lightInk = await model.locator(".eng-card-art").evaluate(element => getComputedStyle(element).color);
    await live.evaluate(() => workbenchAppearance.select("dark"));
    assert(await model.locator(".eng-card-art").evaluate((element, light) => getComputedStyle(element).color !== light, lightInk),
      "线稿跟随深色主题");
    await live.emulateMedia({ reducedMotion: "reduce" });
    assert(await model.locator(".eng-card-art").evaluate(element => getComputedStyle(element).transitionDuration === "0s"),
      "减少动效时停用悬停过渡");
    const tomorrow = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(Date.now() + 86_400_000);
    await live.route("**/api/engineering", async route => {
      const response = await route.fetch();
      const payload = await response.json();
      payload.tasks.find(item => item.quoteCode === "S00050" && item.state === "pending").due = tomorrow;
      await route.fulfill({ response, json: payload });
    }, { times: 1 });
    await live.reload();
    const approaching = task.locator("tbody tr").filter({ hasText: "S00050" })
      .locator('.eng-table-deadline[data-urgency="soon"]');
    await approaching.getByText(tomorrow, exact(tomorrow)).waitFor();
    assert(await approaching.evaluate(element =>
      getComputedStyle(element).color !== getComputedStyle(element.closest("td")).color),
    "次日到期的日期有独立颜色");
    assert(errors.length === 0, errors.join("\n"));
    return [
      "56px 工具栏、三张工程线稿、下方齐高和版次位置",
      "三张卡悬停固定位置，边线、阴影和线稿反馈一致",
      "工程提醒、待办、最近核对和模型搜索预览正常",
      "390px 布局、深色主题、减少动效和临期着色通过",
    ];
  } finally {
    await context.close();
  }
}

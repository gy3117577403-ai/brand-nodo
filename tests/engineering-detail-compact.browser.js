// Open a technical preview backed by engineering_homepage_fixture.py --ready.
async page => {
  const origin = new URL(page.url()).origin;
  const exact = name => ({ name, exact: true });
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const context = await page.context().browser().newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
  const live = await context.newPage();
  live.setDefaultTimeout(9000);
  const errors = [];
  live.on("pageerror", error => errors.push(error.message));
  const closeDetail = async detail => {
    await live.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });
  };

  try {
    const response = await live.request.get(origin + "/api/engineering");
    const { tasks } = await response.json();
    const cabinet = tasks.find(task => task.quoteCode === "S00048" && task.drawingRevision === "B1");
    const panel = tasks.find(task => task.quoteCode === "S00048" && task.drawingRevision === "A1");
    assert(response.ok() && cabinet?.resubmitted && cabinet.supplements.length === 1 &&
      panel?.state === "pending" && cabinet.id !== panel.id, "使用已有两条 AE-202 相关验收明细");
    const supplement = cabinet.supplements[0];
    const note = cabinet.events.find(event => event.action === "销售补件重提").note;
    await live.goto(origin + "/project-workbench.html?view=dashboard");
    const table = live.getByRole("table", exact("技术任务列表"));
    const sort = table.getByRole("button", { name: /截止日/ });
    const cabinetRow = table.getByRole("button", { name: /AE-202 双门控制柜/ });
    const panelRow = table.getByRole("button", { name: /端子安装板/ });
    const firstRow = table.locator("tbody tr").first();
    const detail = live.getByRole("dialog", exact("任务详情"));
    const cabinetTitle = detail.getByRole("heading", exact(cabinet.name));
    const panelTitle = detail.getByRole("heading", exact(panel.name));
    const previous = detail.getByRole("button", exact("上一条"));
    const next = detail.getByRole("button", exact("下一条"));
    const mainFile = detail.getByRole("button", { name: /^B1 主原图/ });
    const addedFile = detail.getByRole("button", { name: /^A4 安装孔位/ });
    await cabinetRow.waitFor();
    assert(await detail.count() === 0, "技术待办首屏仍等待用户打开明细");
    await sort.click();
    await firstRow.getByRole("button", { name: /AE-202 双门控制柜/ }).waitFor();
    await cabinetRow.click();
    await cabinetTitle.waitFor();
    await live.waitForFunction(() => document.getElementById("engineering-task-detail")
      ?.getBoundingClientRect().right <= innerWidth - 15);
    const initialDrawer = await detail.boundingBox();
    assert(Math.abs(initialDrawer.width - 480) <= 1 && Math.abs(initialDrawer.height - 620) <= 1,
      "桌面抽屉 480 × 620 px");
    const header = detail.locator(":scope > div").first();
    await header.getByText("补件待复核", exact("补件待复核")).waitFor();
    const identity = header.getByText("S00048 · B1 · 明细 01", { exact: true });
    assert((await identity.boundingBox()).y < (await cabinetTitle.boundingBox()).y &&
      await header.getByRole("group", exact("切换任务")).getByRole("button", exact("下一条")).isVisible() &&
      await cabinetTitle.evaluate(el => getComputedStyle(el).fontSize) === "18px",
      "单号和切换键在标题上方，型号使用 18 px");
    assert(await header.locator("time").getAttribute("datetime") === cabinet.due, "截止日与型号、图版和环节同在头部");
    const overview = detail.getByRole("region", exact("核对要求"));
    const request = await overview.getByText(cabinet.request, { exact: true }).boundingBox();
    const resubmission = await overview.getByText(note, { exact: true }).boundingBox();
    assert(request.y < resubmission.y, "先读实际核对要求，再看补件说明");
    const mainBox = await mainFile.boundingBox();
    const addedBox = await addedFile.boundingBox();
    const action = await detail.getByRole("button", exact("接单")).boundingBox();
    assert(Math.abs(mainBox.height - 46) <= 1 && mainBox.width > 410 && addedBox.width === mainBox.width &&
      resubmission.y + resubmission.height <= mainBox.y &&
      mainBox.y + mainBox.height <= addedBox.y && addedBox.y + addedBox.height < action.y &&
      await mainFile.getAttribute("title") === cabinet.original.name &&
      await addedFile.getAttribute("title") === supplement.name &&
      await mainFile.locator("strong").evaluate(el => getComputedStyle(el).fontSize) === "14px",
      "两张图纸用 14 px 短名称分行，保留完整文件名和底部接单");
    const facts = detail.locator(".eng-facts");
    const partsToggle = detail.locator("summary").filter({ hasText: "工艺与选配" });
    const historyToggle = detail.locator("summary").filter({ hasText: "交接记录" });
    const parts = detail.getByRole("table", exact("标配与手工选配"));
    assert(await detail.getByText("1.5 mm", { exact: true }).isVisible() &&
      await facts.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length === 2) &&
      !(await detail.locator(".eng-history").evaluate(el => el.open)) &&
      !(await partsToggle.evaluate(el => el.parentElement.open)), "关键规格两列直读，其余默认折叠");
    await detail.getByRole("button", exact("关闭任务详情")).blur();
    await live.mouse.move(4, 4);
    await detail.screenshot({ path: "output/playwright/engineering-detail-compact.png", animations: "disabled" });
    await partsToggle.press("Enter");
    await parts.getByRole("columnheader", exact("数量（件/台）")).waitFor();
    const items = parts.locator("tbody tr");
    assert(await items.count() === cabinet.parts.standard.length &&
      await items.first().getByRole("cell").textContent() === String(cabinet.parts.standard[0].perUnit) &&
      await detail.locator(".eng-detail-body").evaluate(el => el.scrollWidth === el.clientWidth),
      "展开选配后数量与服务器一致，同组单位只显示一次且两列完整可见");
    await items.last().scrollIntoViewIfNeeded();
    await partsToggle.blur();
    await live.mouse.move(4, 4);
    await detail.screenshot({ path: "output/playwright/engineering-detail-parts.png", animations: "disabled" });
    await partsToggle.click();
    await historyToggle.press("Enter");
    await detail.getByRole("region", exact("任务交接时间线")).waitFor();
    await historyToggle.click();
    const results = ["固定抽屉、任务优先的文字层级、图纸短名、两列规格、工艺与交接展开"];

    const drawerNode = await detail.elementHandle();
    assert(await previous.isDisabled() && await next.isEnabled(), "升序第一条禁用上一条");
    await next.click();
    await panelTitle.waitFor();
    await detail.getByRole("button", { name: /^A1 主原图/ }).waitFor();
    const switchedDrawer = await detail.boundingBox();
    assert(await drawerNode.evaluate(el => el === document.getElementById("engineering-task-detail")) &&
      Object.keys(initialDrawer).every(key => Math.abs(initialDrawer[key] - switchedDrawer[key]) <= 1) &&
      await next.isDisabled() && await previous.isEnabled() && await panelRow.getAttribute("aria-expanded") === "true",
      "切换 A1 时复用同一抽屉、位置与尺寸稳定，当前行和边界同步");
    await previous.press("Enter");
    await cabinetTitle.waitFor();
    await closeDetail(detail);
    await live.waitForFunction(() => document.activeElement?.textContent?.includes("AE-202 双门控制柜"));
    await sort.click();
    await firstRow.getByRole("button", { name: /端子安装板/ }).waitFor();
    await cabinetRow.click();
    await cabinetTitle.waitFor();
    assert(await previous.isEnabled() && await next.isDisabled(), "日期倒序时上一条和下一条跟着反转");
    await previous.click();
    await panelTitle.waitFor();
    await next.click();
    await cabinetTitle.waitFor();
    results.push("升序、倒序、两端停止、同单 B1/A1 精确定位和抽屉不移位");

    await mainFile.click();
    const viewer = live.getByRole("dialog", { name: /AE-202 双门控制柜.*B1/ });
    const canvasFor = name => viewer.locator(".sel-paper:not([hidden]) canvas").and(live.getByLabel(name + " 第 1 页", { exact: true }));
    const mainToggle = viewer.getByRole("button", exact("B1 主图"));
    const addedToggle = viewer.getByRole("button", exact("A4 补件"));
    await canvasFor(cabinet.original.name).waitFor();
    const viewerNode = await viewer.elementHandle();
    const readyDrawing = viewer.getByRole("link", exact("下载原图"));
    await viewer.getByText(cabinet.original.name, { exact: true }).waitFor();
    assert((await readyDrawing.getAttribute("href")).endsWith("/files/" + cabinet.originalFileId) &&
      (await viewer.locator(".sel-canvas-frame").boundingBox()).height > 400, "打开正本且图纸拥有足够的预览区");
    await Promise.all([
      live.waitForResponse(result => result.ok() && new URL(result.url()).pathname.endsWith("/files/" + supplement.id)),
      addedToggle.click(),
    ]);
    await canvasFor(supplement.name).waitFor();
    await viewer.getByText(supplement.name, { exact: true }).waitFor();
    assert(await viewerNode.evaluate(el => el.isConnected && el.contains(document.querySelector(".sel-paper:not([hidden]) canvas"))) &&
      await addedToggle.getAttribute("aria-pressed") === "true" &&
      (await readyDrawing.getAttribute("href")).endsWith("/files/" + supplement.id),
      "在同一核图窗口加载并下载对应的补件");
    await addedToggle.blur();
    await live.mouse.move(4, 4);
    await live.screenshot({ path: "output/playwright/engineering-drawing-switch.png", animations: "disabled" });
    await addedToggle.press("ArrowLeft");
    await canvasFor(cabinet.original.name).waitFor();
    assert(await mainToggle.getAttribute("aria-pressed") === "true", "图纸切换支持键盘");
    await addedToggle.click();
    await canvasFor(supplement.name).waitFor();
    await live.keyboard.press("Escape");
    await viewer.waitFor({ state: "hidden" });
    await live.waitForFunction(name => document.activeElement?.getAttribute("title") === name, cabinet.original.name);
    assert(await mainFile.evaluate(el => el === document.activeElement), "从补件退出回到最初打开预览的文件");
    results.push("同一大窗切换 B1 和 A4、实际 PDF 来源、键盘和退出返回原文件");

    await live.setViewportSize({ width: 1440, height: 530 });
    const body = detail.locator(".eng-detail-body");
    await body.evaluate(el => { el.scrollTop = 28; });
    await addedFile.scrollIntoViewIfNeeded();
    const scroll = await body.evaluate(el => el.scrollTop);
    assert(scroll > 0 && (await detail.boundingBox()).height <= 530 - 133 - 14 + 1,
      "低窗口收缩抽屉，长内容在内部滚动");
    await addedFile.click();
    await canvasFor(supplement.name).waitFor();
    await live.keyboard.press("Escape");
    await viewer.waitFor({ state: "hidden" });
    await live.waitForFunction(name => document.activeElement?.getAttribute("title") === name, supplement.name);
    assert(Math.abs(await body.evaluate(el => el.scrollTop) - scroll) <= 1, "退出预览保留正文的滚动位置");
    await closeDetail(detail);

    await live.setViewportSize({ width: 390, height: 780 });
    await cabinetRow.click();
    await cabinetTitle.waitFor();
    const phoneDrawer = await detail.boundingBox();
    assert(await detail.getAttribute("aria-modal") === "true" && phoneDrawer.width <= 390 &&
      await previous.isEnabled() && await detail.getByRole("button", exact("接单")).isVisible(),
      "手机模态抽屉仍可连续切换和接单");
    await partsToggle.click();
    assert(await detail.locator(".eng-detail-body").evaluate(el => el.scrollWidth === el.clientWidth),
      "窄屏展开选配也无需横向滚动");
    await previous.click();
    await panelTitle.waitFor();
    assert(errors.length === 0, errors.join("\n"));
    results.push("低窗内部滚动复位及窄屏连续切换");
    return results;
  } finally {
    await context.close();
  }
}

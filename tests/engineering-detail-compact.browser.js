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
    const mainFile = detail.getByRole("button", { name: /AE-202-B1\.pdf/ });
    const addedFile = detail.getByRole("button", { name: /AE-202-B1-A4安装孔位\.pdf/ });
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
    await header.getByText("S00048 · B1 · 明细 01", exact("S00048 · B1 · 明细 01")).waitFor();
    assert(await header.locator("time").getAttribute("datetime") === cabinet.due, "截止日与型号、图版和环节同在头部");
    const overview = detail.getByRole("region", exact("本次补件"));
    await overview.getByText(note, { exact: true }).waitFor();
    await overview.getByText(cabinet.request, { exact: true }).waitFor();
    const mainBox = await mainFile.boundingBox();
    const addedBox = await addedFile.boundingBox();
    const action = await detail.getByRole("button", exact("接单")).boundingBox();
    assert(Math.abs(mainBox.height - 46) <= 1 && mainBox.width > 410 && addedBox.width === mainBox.width &&
      mainBox.y + mainBox.height <= addedBox.y && addedBox.y + addedBox.height < action.y &&
      await mainFile.locator("strong").evaluate(el => getComputedStyle(el).fontSize) === "14px",
      "两张图纸全宽分行，文件名 14 px，等待接单动作在同一屏可见");
    assert(await detail.getByText("1.5 mm", { exact: true }).isVisible() &&
      !(await detail.locator(".eng-history").evaluate(el => el.open)) &&
      !(await detail.locator("details").filter({ hasText: "工艺与选配" }).evaluate(el => el.open)), "关键规格直读，其余可展开");
    await detail.getByRole("button", exact("关闭任务详情")).blur();
    await live.mouse.move(4, 4);
    await live.screenshot({ path: "output/playwright/engineering-detail-compact.png", animations: "disabled" });
    const results = ["620 px 固定高度、顶部状态与截止日、核对说明合并、整行图纸与可见的接单动作"];

    const drawerNode = await detail.elementHandle();
    assert(await previous.isDisabled() && await next.isEnabled(), "升序第一条禁用上一条");
    await next.click();
    await panelTitle.waitFor();
    await detail.getByRole("button", { name: /端子安装板.*主原图.*A1/ }).waitFor();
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
    assert((await readyDrawing.getAttribute("href")).endsWith("/files/" + cabinet.originalFileId) &&
      (await viewer.locator(".sel-canvas-frame").boundingBox()).height > 400, "打开正本且图纸拥有足够的预览区");
    await Promise.all([
      live.waitForResponse(result => result.ok() && new URL(result.url()).pathname.endsWith("/files/" + supplement.id)),
      addedToggle.click(),
    ]);
    await canvasFor(supplement.name).waitFor();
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
    await live.waitForFunction(() => document.activeElement?.textContent?.includes("AE-202-B1.pdf"));
    assert(await mainFile.evaluate(el => el === document.activeElement), "从补件退出回到最初打开预览的文件");
    results.push("同一大窗切换 B1 和 A4、实际 PDF 来源、键盘和退出返回原文件");

    await live.setViewportSize({ width: 1440, height: 530 });
    const body = detail.locator(".eng-detail-body");
    await addedFile.scrollIntoViewIfNeeded();
    const scroll = await body.evaluate(el => el.scrollTop);
    assert(scroll > 0 && (await detail.boundingBox()).height <= 530 - 133 - 14 + 1,
      "低窗口收缩抽屉，长内容在内部滚动");
    await addedFile.click();
    await canvasFor(supplement.name).waitFor();
    await live.keyboard.press("Escape");
    await viewer.waitFor({ state: "hidden" });
    await live.waitForFunction(() => document.activeElement?.textContent?.includes("AE-202-B1-A4安装孔位.pdf"));
    assert(Math.abs(await body.evaluate(el => el.scrollTop) - scroll) <= 1, "退出预览保留正文的滚动位置");
    await closeDetail(detail);

    await live.setViewportSize({ width: 390, height: 780 });
    await cabinetRow.click();
    await cabinetTitle.waitFor();
    const phoneDrawer = await detail.boundingBox();
    assert(await detail.getAttribute("aria-modal") === "true" && phoneDrawer.width <= 390 &&
      await previous.isEnabled() && await detail.getByRole("button", exact("接单")).isVisible(),
      "手机模态抽屉仍可连续切换和接单");
    await previous.click();
    await panelTitle.waitFor();
    assert(errors.length === 0, errors.join("\n"));
    results.push("低窗内部滚动复位及窄屏连续切换");
    return results;
  } finally {
    await context.close();
  }
}

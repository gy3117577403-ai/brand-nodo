// Use engineering_homepage_fixture.py --ready in a fresh database on engineering and sales ports.
async page => {
  const start = new URL(page.url());
  const salesPort = Number(start.searchParams.get("salesPort"));
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  assert(start.hostname === "127.0.0.1" && start.searchParams.get("reviewStudioFixture") === "1" &&
    salesPort > 1024 && salesPort !== Number(start.port), "必须使用独立的工程核图验收库");
  const salesOrigin = "http://127.0.0.1:" + salesPort;
  const browser = page.context().browser();
  const engineeringContext = await browser.newContext({ viewport: { width: 1440, height: 950 }, locale: "zh-CN" });
  const salesContext = await browser.newContext({ viewport: { width: 1440, height: 950 }, locale: "zh-CN" });
  const live = await engineeringContext.newPage();
  const sales = await salesContext.newPage();
  const exact = name => ({ name, exact: true });
  const errors = [];
  for (const tab of [live, sales]) {
    tab.setDefaultTimeout(9000);
    tab.on("pageerror", error => errors.push(error.message));
  }
  const studio = live.locator(".eng-review-studio");
  const resume = studio.getByRole("button", { name: /^继续核图/ });
  const drawer = live.getByRole("dialog", exact("任务详情"));
  const original = studio.getByRole("region", exact("主原图"));
  const comparison = studio.getByRole("region", exact("补件对照"));
  const paper = pane => pane.locator(".sel-paper:not([hidden])");
  const description = "请补充底侧安装孔到左折边的定位尺寸。";
  let stage = "准备 AE-202 B1 和 A4";
  try {
    const initial = await (await live.request.get(start.origin + "/api/engineering")).json();
    const cabinet = initial.tasks.find(task => task.quoteCode === "S00048" && task.lineNumber === 1);
    const supplement = cabinet?.supplements.find(file => /A4.*\.pdf$/i.test(file.name));
    assert(initial.member === "周临" && cabinet?.state === "pending" && cabinet.resubmitted &&
      cabinet.drawingRevision === "B1" && supplement, "验收必须使用有 A4 补件的全新 B1 明细");

    await live.goto(start.origin + "/project-workbench.html?view=dashboard");
    const queue = live.getByRole("region", exact("技术待办"));
    await queue.getByRole("button", { name: /AE-202 双门控制柜/ }).click();
    await drawer.getByRole("button", exact("接单")).click();
    await drawer.getByRole("button", exact("完成核对")).waitFor();

    stage = "原位展开、渲染双图和拖动分栏";
    await resume.click();
    await drawer.waitFor({ state: "hidden" });
    assert(await resume.evaluate(button => button === document.activeElement), "展开后焦点停留在核图入口");
    const mainCanvas = paper(original).locator("canvas");
    const otherCanvas = paper(comparison).locator("canvas");
    await mainCanvas.waitFor();
    await otherCanvas.waitFor();
    assert((await mainCanvas.getAttribute("aria-label")).includes(cabinet.original.name) &&
      (await otherCanvas.getAttribute("aria-label")).includes(supplement.name), "同一工作区实际打开两个 PDF 原件");
    const separator = studio.getByRole("separator");
    const firstWidth = (await original.boundingBox()).width;
    await separator.press("ArrowRight");
    await live.waitForFunction(width => document.querySelector('.eng-review-drawings [aria-label="主原图"]')
      .getBoundingClientRect().width > width + 5, firstWidth);

    stage = "续办页码和卡片收起回位";
    await original.getByRole("button", exact("下一页")).click();
    await paper(original).locator('canvas[aria-label$="第 2 页"]').waitFor();
    await original.getByRole("button", exact("上一页")).press("Escape");
    await live.waitForFunction(() => document.querySelector('.eng-review-studio > button')?.getAttribute('aria-expanded') === 'false');
    assert(await resume.evaluate(button => button === document.activeElement) &&
      await queue.getByRole("button", exact("处理中")).getAttribute("aria-pressed") === "true", "收起回到原入口并保留技术状态");
    await live.reload();
    await resume.click();
    await paper(original).locator('canvas[aria-label$="第 2 页"]').waitFor();
    await otherCanvas.waitFor();

    stage = "在 A4 补件落点并保存退回";
    const sendBack = studio.getByRole("button", exact("退回补资料"));
    assert(await sendBack.isDisabled(), "先标注并填写说明，再允许退回");
    await comparison.getByRole("button", exact("标注补件对照")).click();
    const target = comparison.getByRole("button", exact("在原图标记补件问题"));
    const sheet = await target.boundingBox();
    await target.click({ position: { x: sheet.width * .3525, y: sheet.height * .6455 } });
    const technicalPin = comparison.locator(".sel-pin");
    await technicalPin.waitFor();
    await studio.getByLabel("补件说明", exact("补件说明")).fill(description);
    await studio.screenshot({ path: "output/playwright/engineering-review-studio.png", animations: "disabled" });
    const returned = live.waitForResponse(response => response.url().endsWith("/api/engineering/" + cabinet.id + "/return") && response.ok());
    await sendBack.click();
    const updated = await (await returned).json();
    await drawer.getByRole("heading", exact("等待销售补资料")).waitFor();
    const point = updated.returnPoint;
    assert(updated.state === "supplement" && updated.returnNote === description && point?.file === supplement.id && point.page === 1 &&
      Math.abs(point.x - .3525) < .025 && Math.abs(point.y - .6455) < .025, "标注和补件说明写入当前明细的真实退回记录");

    stage = "销售从原报价明细定位相同文件坐标";
    await sales.goto(salesOrigin + "/project-workbench.html?view=dashboard");
    const todo = sales.getByRole("region", { name: /我的待办/ });
    await todo.getByRole("link", { name: /S00048.*AE-202.*去补资料/ }).click();
    const quote = sales.getByRole("region", exact("报价选型"));
    await quote.locator(".sel-eng-return").filter({ hasText: description }).waitFor();
    await quote.getByRole("button", { name: /^定位图纸标注/ }).click();
    const salesView = quote.getByRole("region", exact("原图核对"));
    const salesPin = paper(salesView).locator(".sel-pin");
    await salesPin.waitFor();
    const coordinate = await salesPin.evaluate(pin => [parseFloat(pin.style.left), parseFloat(pin.style.top)]);
    assert((await paper(salesView).locator("canvas").getAttribute("aria-label")) === supplement.name + " 第 1 页" &&
      Math.abs(coordinate[0] - point.x * 100) < .01 && Math.abs(coordinate[1] - point.y * 100) < .01,
      "销售在 S00048 第 01 明细打开同一份 A4、页码和坐标");
    assert(await quote.getByRole("button", exact("补资料并重提")).isVisible(), "原有补件操作可继续使用");
    await sales.screenshot({ path: "output/playwright/sales-review-point.png", animations: "disabled" });

    stage = "同单相邻明细保持独立";
    const salesUrl = sales.url();
    await quote.getByRole("button", exact("下一项明细")).click();
    await quote.getByRole("heading", exact("端子安装板")).waitFor();
    assert(await quote.getByRole("button", { name: /^定位图纸标注/ }).count() === 0 &&
      await sales.locator(".sel-pin").count() === 0, "A4 标注不出现在同单第 02 明细");
    assert(errors.length === 0, errors.join("\n"));
    return { salesUrl, checks: [
      "继续核图原位展开，B1 和 A4 PDF 并排，键盘分栏",
      "翻页后收起与刷新恢复，原待办状态和焦点回位",
      "图纸坐标与补件说明随真实退回保存",
      "销售原明细定位同一份 A4 的相同图页和坐标，相邻明细独立",
    ] };
  } catch (error) {
    throw new Error(stage + " · " + error.message, { cause: error });
  } finally {
    await engineeringContext.close();
    await salesContext.close();
  }
}

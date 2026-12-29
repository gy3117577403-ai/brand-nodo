// Run in Playwright CLI on the engineering preview at the AE-202 B2 task URL.
async page => {
  const start = new URL(page.url());
  const taskId = start.searchParams.get("cabinetTask");
  const evidenceDir = start.searchParams.get("evidenceDir");
  const exact = name => ({ name, exact: true });
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  assert(start.hostname === "127.0.0.1" && taskId, "需要本机 AE-202 B2 工程预览");
  const desktop = { width: 1655, height: 881 };
  const context = await page.context().browser().newContext({
    viewport: desktop, locale: "zh-CN", reducedMotion: "reduce",
  });
  const tab = await context.newPage();
  tab.setDefaultTimeout(10000);
  const errors = [];
  const writes = [];
  tab.on("pageerror", error => errors.push(error.message));
  tab.on("request", request => {
    const { pathname } = new URL(request.url());
    if (!pathname.startsWith("/api/") || ["GET", "HEAD"].includes(request.method())) return;
    // The workbench polls these two read services via POST, including the release read marker.
    if (request.method() === "POST" && pathname === "/api/workspace/messages" && request.postDataJSON().op === "sync") return;
    if (request.method() === "POST" && pathname === "/api/workspace/releases" &&
      Object.keys(request.postDataJSON()).every(field => ["actor", "seen"].includes(field))) return;
    writes.push(request.method() + " " + pathname);
  });
  const main = tab.getByRole("main", exact("3D 模型配置"));
  const toolbar = main.locator(".eng-cabinet-header");
  const original = toolbar.getByRole("button", exact("核对原图"));
  const backToModel = toolbar.getByRole("button", exact("返回三维"));
  const assembly = main.getByRole("region", exact("装配清单"));
  const control = name => toolbar.getByRole(name === "工程选择" ? "button" : "combobox", exact(name));
  const model = main.locator(".eng-cabinet-model");
  const mode = name => model.getByRole("button", exact(name));
  const mesh = model.locator(".price-viewport-host canvas:visible, .auto-canvas .fit-stage > canvas:first-child:visible");
  // A previously loaded archived mesh can be reused without issuing a second GET.
  const loadedMeshes = new Map();
  tab.on("response", response => {
    const path = new URL(response.url()).pathname;
    if (response.ok() && path.endsWith("/mesh")) loadedMeshes.set(path, response);
  });
  const meshResponse = (id, revision) => {
    const path = "/api/engineering/" + id + "/cabinet/" + revision + "/mesh";
    return loadedMeshes.get(path) ?? tab.waitForResponse(response =>
      response.ok() && new URL(response.url()).pathname === path);
  };
  const label = { project: "工程选择", drawing: "客户图版", revision: "工程修订" };
  const choose = async (name, option) => {
    await control(name).click();
    await tab.getByRole("option", exact(option)).click();
  };
  const capture = async filename => {
    if (evidenceDir) await tab.screenshot({ path: evidenceDir + "/" + filename, quality: 88, animations: "disabled" });
  };
  async function checkWorkspaceEdges() {
    const layout = await main.evaluate(node => {
      const rail = document.querySelector("#workspace-sidebar").getBoundingClientRect();
      const page = node.getBoundingClientRect();
      const bar = node.querySelector(".eng-cabinet-header");
      const specs = node.querySelector(".eng-cabinet-spec");
      const assembly = node.querySelector(".cabinet-material-list");
      const barBounds = bar.getBoundingClientRect();
      return {
        railEnd: rail.right,
        pageEnd: page.left + node.clientWidth,
        barStart: barBounds.left,
        barTop: barBounds.top,
        barEnd: barBounds.right,
        specsStart: specs.getBoundingClientRect().left,
        assemblyStart: assembly.getBoundingClientRect().left,
        distinctBackground: getComputedStyle(bar).backgroundColor !== getComputedStyle(specs).backgroundColor,
      };
    });
    assert(Math.abs(layout.barTop) < 1 && Math.abs(layout.barStart - layout.railEnd) < 1 &&
      Math.abs(layout.barEnd - layout.pageEnd) < 1 && layout.distinctBackground, "工具栏贴顶铺满右侧工作区并用独立底色");
    assert(Math.abs(layout.specsStart - layout.railEnd) < 1 && Math.abs(layout.assemblyStart - layout.railEnd) < 1,
      "工程配置和装配清单左边缘贴齐侧栏");
  }

  async function checkCanvasHeight() {
    const layout = await model.evaluate(node => {
      const card = node.getBoundingClientRect();
      const workspace = node.closest("main").getBoundingClientRect();
      const visible = selector => [...node.querySelectorAll(selector)].find(item => item.clientHeight > 0);
      const scene = visible(".auto-canvas .fit-stage");
      const canvas = (scene || visible(".price-viewport")).getBoundingClientRect();
      const actions = (scene ? scene.querySelector(".fit-view-tools")
        : visible(".price-viewport-actions")).getBoundingClientRect();
      return {
        cardBottom: card.bottom,
        workspaceBottom: workspace.bottom,
        canvasRatio: canvas.height / card.height,
        toolbarStart: scene ? canvas.top : canvas.bottom,
        actionsTop: actions.top,
        actionsBottom: actions.bottom,
      };
    });
    assert(Math.abs(layout.cardBottom - layout.workspaceBottom) < 1 && layout.canvasRatio > .75 &&
      layout.actionsTop >= layout.toolbarStart && layout.actionsBottom <= layout.cardBottom,
      "三维画布充分利用高度，操作按钮完整留在视口内");
  }

  async function checkPlate(height, minimum) {
    await tab.setViewportSize({ ...desktop, height });
    await mode("手动开孔").waitFor();
    await mode("专注模式").waitFor();
    await mode("适应板面").waitFor();
    const drawing = model.locator(".eng-plate-drawing .eng-import-canvas:visible");
    await drawing.waitFor();
    await drawing.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const layout = await drawing.evaluate(node => {
      const model = node.closest(".eng-cabinet-model");
      const card = model.getBoundingClientRect();
      const board = node.closest(".eng-plate-surface");
      const canvas = node.getBoundingClientRect();
      const inside = (rect, bounds) => rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1
        && rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
      const controls = [...board.querySelectorAll("button")].filter(button => button.getClientRects().length);
      const outside = controls.filter(button => {
        const box = button.getBoundingClientRect();
        return !inside(box, canvas) || !inside(box, card);
      });
      return {
        ratio: canvas.height / card.height, controls: controls.length,
        clipped: outside.map(button => button.getAttribute("aria-label") || button.textContent),
        inBounds: inside(canvas, board.getBoundingClientRect()) && inside(canvas, card)
          && inside(card, { top: 0, left: 0, right: innerWidth, bottom: innerHeight })
          && Math.abs(card.bottom - model.closest("main").getBoundingClientRect().bottom) < 1,
      };
    });
    assert(layout.inBounds && layout.ratio >= minimum && layout.controls >= 6 && !layout.clipped.length,
      "板面开孔 " + desktop.width + "×" + height + " 画布与工具完整，画布占比至少 " + minimum * 100 + "% " + JSON.stringify(layout));
    await capture("engineering-plate-" + height + ".jpg");
    return desktop.width + "×" + height + " 实际画布占比 " + (layout.ratio * 100).toFixed(2) + "%，" + layout.controls + " 个操作按钮完整可见";
  }

  try {
    const configuration = await tab.request.get(start.origin + "/api/engineering/" + taskId + "/cabinet");
    assert(configuration.ok(), "AE-202 工程可读取");
    const { task, previews, drawingVersions, activeRevision } = await configuration.json();
    const b1 = drawingVersions.find(version => version.label === "B1" && version.historical);
    assert(task.drawingRevision === "B2" && /^S\d+$/.test(task.quoteCode) && task.id === taskId && task.lineNumber === 1 &&
      activeRevision && previews.some(item => item.revision === 3) && b1,
      "预览库包含当前工程明细 01 B2/V03 及 B1 历史");

    const route = new URL(start.pathname, start.origin);
    route.searchParams.set("view", "models");
    route.searchParams.set("cabinetTask", taskId);
    await Promise.all([meshResponse(taskId, activeRevision), tab.goto(route.href)]);
    if (activeRevision !== 3) await Promise.all([meshResponse(taskId, 3), choose(label.revision, "V03")]);
    await mesh.waitFor();
    await assembly.waitFor();
    const initialUrl = tab.url();
    await checkWorkspaceEdges();
    assert(await toolbar.getByRole("link", exact("返回技术待办")).count() === 0, "工具栏移除返回技术待办入口");
    const [bar, specs, view] = await Promise.all([
      toolbar.boundingBox(), main.locator(".eng-cabinet-spec").boundingBox(),
      model.boundingBox(),
    ]);
    assert(Math.abs(bar.x - specs.x) < 1 && Math.abs(bar.x + bar.width - view.x - view.width) < 1 &&
      bar.y + bar.height <= Math.min(specs.y, view.y) && specs.x + specs.width < view.x,
      "工程工具栏横跨参数栏和三维卡片");
    assert(bar.height <= 60 && await toolbar.locator("label").evaluateAll(labels =>
      labels.length === 2 && labels.every(element => {
        const style = getComputedStyle(element);
        return style.position === "absolute" && style.clipPath !== "none";
      })), "图版和修订标签只供读屏，工程入口保留读屏名称");
    await checkCanvasHeight();
    await original.waitFor();
    assert((await control(label.drawing).innerText()).includes("B2"), "原图入口对应 B2");
    await control(label.project).waitFor();
    await capture("engineering-model-entry-v03.jpg");
    await control(label.project).press("Enter");
    const projects = tab.getByRole("grid", exact("可切换的工程"));
    const current = projects.getByRole("row", { selected: true });
    await current.getByRole("button", { name: new RegExp("^AE-202 双门控制柜.*" + task.quoteCode + ".*明细 01") }).waitFor();
    await tab.keyboard.press("Escape");
    await projects.waitFor({ state: "hidden" });
    assert(tab.url() === initialUrl, "工程下拉保留当前原单");

    await tab.setViewportSize({ ...desktop, height: 680 });
    await main.getByRole("button", exact("用料")).click();
    const standard = assembly.getByRole("button", exact("标配"));
    assert(await standard.getAttribute("aria-expanded") === "true", "标配默认展开");
    await standard.click();
    assert(await standard.getAttribute("aria-expanded") === "false", "可收起标配");
    await standard.click();
    assert(await standard.getAttribute("aria-expanded") === "true", "可重新展开标配");
    const side = await assembly.locator(".cabinet-material-scroll").boundingBox();
    await tab.mouse.move(side.x + 20, side.y + side.height / 2);
    await tab.mouse.wheel(0, 540);
    await tab.waitForFunction(() => {
      const list = document.querySelector(".cabinet-material-scroll");
      return list && (list.scrollHeight <= list.clientHeight || list.scrollTop > 0);
    });
    assert(await main.evaluate(node => node.scrollTop === 0), "滚动左侧时三维画布留在原位");
    await checkCanvasHeight();
    await mode("板面开孔").click();
    await main.locator(".eng-holes").waitFor();
    const compactPlate = await checkPlate(680, .80);
    const desktopPlate = await checkPlate(881, .85);
    const plate = model.locator(".eng-plate-surface .eng-import-canvas > svg");
    const fitted = await plate.getAttribute("viewBox");
    await mode("二维板面画布放大").click();
    const zoomed = await plate.getAttribute("viewBox");
    assert(fitted !== zoomed, "板面可以放大");
    await plate.dblclick();
    await mode("退出专注模式").waitFor();
    const focused = await plate.boundingBox();
    assert(focused.width > desktop.width * .95 && focused.height > desktop.height * .95 &&
      await plate.getAttribute("viewBox") === zoomed, "双击空白处展开画布，保留当前缩放");
    await tab.keyboard.press("Escape");
    await mode("专注模式").waitFor();
    assert(await plate.getAttribute("viewBox") === zoomed, "退出专注后保留视图");
    await mode("适应板面").click();
    assert(await plate.getAttribute("viewBox") === fitted, "一键复位回到原板面");
    await mode("工程出图").click();
    await mode("取量").click();
    await model.getByRole("table", exact("板料展开明细")).waitFor();
    await mode("三维装配").click();
    await mesh.waitFor();
    await tab.setViewportSize(desktop);

    await Promise.all([meshResponse(taskId, 2), choose(label.revision, "V02")]);
    await main.getByText("历史只读", { exact: true }).waitFor();
    assert(tab.url() === initialUrl, "回查 V02 时客户图版和工程不变");
    await Promise.all([meshResponse(taskId, 3), choose(label.revision, "V03")]);
    await control(label.revision).filter({ hasText: "V03" }).waitFor();
    await mesh.waitFor();

    const b1Mesh = meshResponse(b1.id, 1);
    await choose(label.drawing, "B1 · 历史");
    const archivedMesh = await (await b1Mesh).json();
    assert(archivedMesh.parts.length > 0, "B1 实际加载其历史三维网格");
    await main.getByText("历史只读", { exact: true }).waitFor();
    await model.getByText("1000 × 801 × 300 mm", { exact: true }).waitFor();
    await mesh.waitFor();
    await capture("engineering-cabinet-b1-history.jpg");
    const before = await mesh.screenshot();
    const canvas = await mesh.boundingBox();
    await tab.mouse.move(canvas.x + canvas.width * .47, canvas.y + canvas.height * .53);
    await tab.mouse.down();
    await tab.mouse.move(canvas.x + canvas.width * .62, canvas.y + canvas.height * .66, { steps: 9 });
    await tab.mouse.up();
    assert(!before.equals(await mesh.screenshot()), "B1 网格可以拖动旋转");
    await main.getByRole("button", exact("复位视角")).click();

    assert(await original.getAttribute("title") === "AE-202-B1.pdf", "历史原图入口指向 B1");
    await original.click();
    const drawing = model.getByRole("region", exact("客户原图 B1"));
    await drawing.getByLabel("AE-202-B1.pdf 第 1 页", { exact: true }).waitFor();
    assert(await assembly.isVisible() && !await tab.getByRole("dialog").count(), "原图与装配清单同时可见");
    await standard.click();
    const expanded = await standard.getAttribute("aria-expanded");
    await drawing.getByRole("button", exact("放大")).click();
    await drawing.getByText("125%", { exact: true }).waitFor();
    await capture("engineering-cabinet-b1-original.jpg");
    await backToModel.click();
    await mesh.waitFor();
    assert(!await drawing.isVisible() && await standard.getAttribute("aria-expanded") === expanded,
      "返回三维后保留清单展开状态");
    await original.click();
    await drawing.getByText("125%", { exact: true }).waitFor();
    await backToModel.click();

    await Promise.all([meshResponse(taskId, activeRevision), choose(label.drawing, "B2")]);
    await control(label.drawing).filter({ hasText: "B2" }).waitFor();
    await mesh.waitFor();
    assert(tab.url() === initialUrl && (await control(label.revision).innerText()).includes(
      "V" + String(activeRevision).padStart(2, "0")), "切回 B2 恢复生效修订");
    await tab.getByRole("button", exact("收起侧栏")).click();
    await checkWorkspaceEdges();
    await tab.setViewportSize({ width: 390, height: 844 });
    await checkWorkspaceEdges();
    const narrow = await toolbar.boundingBox();
    for (const input of [
      control(label.project), toolbar.getByRole("button", exact("新建本地")),
      control(label.drawing), control(label.revision), original,
    ]) {
      const box = await input.boundingBox();
      assert(box.x >= narrow.x && box.x + box.width <= Math.min(390, narrow.x + narrow.width) + 1, "窄屏工具不横向溢出");
    }
    const [mobileView, mobileAssembly] = await Promise.all([
      model.boundingBox(), assembly.boundingBox(),
    ]);
    assert(mobileAssembly.y >= mobileView.y + mobileView.height, "窄屏先三维再装配清单");
    await mode("复位视角").click();
    await tab.setViewportSize(desktop);
    await tab.getByRole("button", exact("展开侧栏")).click();
    await tab.getByRole("link", exact("工作台")).click();
    const tasks = tab.getByRole("main", exact("技术工作台"));
    await tasks.getByRole("heading", exact("我的待办")).waitFor();
    await tasks.getByText("AE-202 双门控制柜 · B2", { exact: true }).first().waitFor();
    assert(await tasks.evaluate(node => parseFloat(getComputedStyle(node).paddingBlockStart) > 0), "技术待办保留原页边距");
    assert(!writes.length && !errors.length, [...writes, ...errors].join("；"));
    return [
      "B2/V03 紧凑工具栏保留读屏名称及工程选择",
      "桌面画布铺底，窗口缩短时参数独立滚动",
      compactPlate, desktopPlate,
      "板面开孔、出图内取量和整柜视图切换",
      "B2/V02 与 V03 原位切换",
      "B1/V01 只读归档网格与旋转",
      "B1 原图与装配清单并列，切换三维保留清单展开和原图缩放",
      "切回 B2 生效修订，收起侧栏和窄屏排版",
      "从侧栏打开技术待办，保留原页边距",
    ];
  } finally {
    await context.close();
  }
}

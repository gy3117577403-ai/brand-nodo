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
    if (new URL(request.url()).pathname.startsWith("/api/") && !["GET", "HEAD"].includes(request.method())) {
      writes.push(request.method() + " " + new URL(request.url()).pathname);
    }
  });
  const main = tab.getByRole("main", exact("3D 模型配置"));
  const toolbar = main.locator(".eng-cabinet-header");
  const control = name => toolbar.getByRole("combobox", exact(name));
  const mesh = main.locator(".price-viewport-host canvas");
  const meshResponse = (id, revision) => tab.waitForResponse(response => response.ok() &&
    new URL(response.url()).pathname === "/api/engineering/" + id + "/cabinet/" + revision + "/mesh");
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
      const assembly = node.querySelector(".eng-assembly");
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
      "工程配置和选配装配左边缘贴齐侧栏");
  }

  try {
    const configuration = await tab.request.get(start.origin + "/api/engineering/" + taskId + "/cabinet");
    assert(configuration.ok(), "AE-202 工程可读取");
    const { task, previews, drawingVersions } = await configuration.json();
    const b1 = drawingVersions.find(version => version.label === "B1" && version.historical);
    assert(task.drawingRevision === "B2" && task.quoteCode === "S00048" && task.lineNumber === 1 &&
      previews[0]?.revision === 3 && b1,
      "预览库包含 S00048 明细 01 B2/V03 及 B1 历史");

    const route = new URL(start.pathname, start.origin);
    route.searchParams.set("view", "models");
    route.searchParams.set("cabinetTask", taskId);
    await Promise.all([meshResponse(taskId, 3), tab.goto(route.href)]);
    await mesh.waitFor();
    const initialUrl = tab.url();
    await checkWorkspaceEdges();
    assert(await toolbar.getByRole("link", exact("返回技术待办")).count() === 0, "工具栏移除返回技术待办入口");
    const [bar, specs, view] = await Promise.all([
      toolbar.boundingBox(), main.locator(".eng-cabinet-spec").boundingBox(),
      main.locator(".eng-cabinet-model").boundingBox(),
    ]);
    assert(Math.abs(bar.x - specs.x) < 1 && Math.abs(bar.x + bar.width - view.x - view.width) < 1 &&
      bar.y + bar.height <= Math.min(specs.y, view.y) && specs.x + specs.width < view.x,
      "工程工具栏横跨参数栏和三维卡片");
    await toolbar.getByRole("button", exact("查看 B2 原图")).waitFor();
    await control(label.project).waitFor();
    await capture("engineering-model-entry-v03.jpg");
    await control(label.project).press("Enter");
    await tab.getByRole("option", { name: /^AE-202 双门控制柜 · S00048 · 明细 01/ }).waitFor();
    await tab.keyboard.press("Escape");
    assert(tab.url() === initialUrl, "工程下拉保留当前原单");

    await Promise.all([meshResponse(taskId, 2), choose(label.revision, "V02")]);
    await main.getByText("历史只读", { exact: true }).waitFor();
    assert(tab.url() === initialUrl, "回查 V02 时客户图版和工程不变");
    await Promise.all([meshResponse(taskId, 3), choose(label.revision, "V03")]);
    await mesh.waitFor();

    const b1Mesh = meshResponse(b1.id, 1);
    await choose(label.drawing, "B1 · 历史");
    const archivedMesh = await (await b1Mesh).json();
    assert(archivedMesh.parts.length > 0, "B1 实际加载其历史三维网格");
    await main.getByText("历史只读", { exact: true }).waitFor();
    await main.locator(".eng-cabinet-model").getByText("1000 × 300 × 801 mm", { exact: true }).waitFor();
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

    const original = toolbar.getByRole("button", exact("查看 B1 原图"));
    assert(await original.getAttribute("title") === "AE-202-B1.pdf", "历史原图入口指向 B1");
    await original.click();
    const drawing = tab.getByRole("dialog", exact(task.name + " · B1"));
    await drawing.getByLabel("AE-202-B1.pdf 第 1 页", { exact: true }).waitFor();
    await capture("engineering-cabinet-b1-original.jpg");
    await drawing.getByRole("button", exact("关闭图纸预览")).click();
    await tab.waitForFunction(() => document.activeElement?.getAttribute("title") === "AE-202-B1.pdf");

    await Promise.all([meshResponse(taskId, 3), choose(label.drawing, "B2")]);
    await mesh.waitFor();
    assert(tab.url() === initialUrl && (await control(label.revision).innerText()).includes("V03"), "切回 B2 恢复 V03");
    await tab.getByRole("button", exact("收起侧栏")).click();
    await checkWorkspaceEdges();
    await tab.setViewportSize({ width: 390, height: 844 });
    await checkWorkspaceEdges();
    const narrow = await toolbar.boundingBox();
    for (const input of [control(label.project), control(label.drawing), control(label.revision), toolbar.getByRole("button", exact("查看 B2 原图"))]) {
      const box = await input.boundingBox();
      assert(box.x >= narrow.x && box.x + box.width <= Math.min(390, narrow.x + narrow.width) + 1, "窄屏工具不横向溢出");
    }
    await tab.setViewportSize(desktop);
    await tab.getByRole("button", exact("展开侧栏")).click();
    await tab.getByRole("button", exact("工作台")).click();
    await tab.getByRole("link", exact("技术待办")).click();
    const tasks = tab.getByRole("main", exact("技术工作台"));
    await tasks.getByRole("heading", exact("技术待办")).waitFor();
    assert(await tasks.evaluate(node => parseFloat(getComputedStyle(node).paddingBlockStart) > 0), "技术待办保留原页边距");
    assert(!writes.length && !errors.length, [...writes, ...errors].join("；"));
    return [
      "B2/V03 贴顶通栏、参数区贴齐侧栏及工程选择",
      "B2/V02 与 V03 原位切换",
      "B1/V01 只读归档网格与旋转",
      "B1 原图渲染及关闭焦点回位",
      "切回 B2/V03，收起侧栏和窄屏排版",
      "从侧栏打开技术待办，保留原页边距",
    ];
  } finally {
    await context.close();
  }
}

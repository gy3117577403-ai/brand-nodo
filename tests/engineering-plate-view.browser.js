// Run in a newly isolated AE-101 right-hinge project with V02 and three door holes.
async page => {
  const launch = new URL(page.url());
  const project = launch.searchParams.get("cabinetProject");
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  assert(launch.hostname === "127.0.0.1" && project && launch.searchParams.get("plate2dFixture") === "1",
    "必须使用标记为 plate2dFixture=1 的隔离本地工程");
  const output = launch.searchParams.get("evidenceDir") || "output/playwright";
  const context = await page.context().browser().newContext({
    viewport: { width: 1500, height: 900 }, locale: "zh-CN", reducedMotion: "reduce",
  });
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", error => errors.push(error.message));
  const main = tab.getByRole("main", { name: "3D 模型配置", exact: true });
  const button = text => main.getByRole("button", { name: text, exact: true });
  const canvas = main.getByRole("region", { name: "二维板面画布", exact: true });
  const svg = canvas.locator("svg").first();
  const outline = id => svg.locator('[data-hole-id="' + id + '"]');
  const inspector = main.getByRole("complementary", { name: "选中孔位", exact: true });
  const count = (board, number) => button(board).getByText(number + " 孔", { exact: true });
  const endpoint = launch.origin + "/api/engineering/model-projects/" + project;

  async function json(path = "") {
    const response = await tab.request.get(endpoint + path);
    assert(response.ok(), path + " 返回 " + response.status());
    return response.json();
  }

  async function capture(file) {
    await tab.screenshot({ path: output + "/" + file, type: "jpeg", quality: 92, animations: "disabled" });
  }

  async function openBoard(board) {
    await button("板面开孔").click();
    await button(board).click();
    await svg.locator(".eng-plate-edge").waitFor();
    assert(await main.locator(".price-viewport-host").count() === 0, "开孔使用独立二维板面");
  }

  async function traceCount(revision) {
    const response = await tab.request.get(endpoint + "/previews/" + revision + "/takeoff/door.svg");
    assert(response.ok(), "同版门板展开可读取");
    return tab.evaluate(svgText => {
      const drawing = new DOMParser().parseFromString(svgText, "image/svg+xml");
      return [...drawing.querySelectorAll("path")].reduce((sum, path) => sum + (path.getAttribute("d").match(/[Mm]/g)?.length ?? 0), 0);
    }, await response.text());
  }

  async function selectBatch() {
    await button("批量操作").click();
    const [rectangle, slot] = await Promise.all([outline("H2").boundingBox(), outline("H3").boundingBox()]);
    await tab.mouse.move(Math.min(rectangle.x, slot.x) - 5, Math.min(rectangle.y, slot.y) - 5);
    await tab.mouse.down();
    await tab.mouse.move(Math.max(rectangle.x + rectangle.width, slot.x + slot.width) + 5,
      Math.max(rectangle.y + rectangle.height, slot.y + slot.height) + 5, { steps: 8 });
    await tab.mouse.up();
    await main.getByRole("status").filter({ hasText: "已选 2 孔" }).waitFor();
    await button("删除所选 2 孔").click();
    return tab.getByRole("dialog", { name: "删除门板的 2 个孔位", exact: true });
  }

  try {
    await tab.goto(launch.href);
    const baseline = await json();
    assert(baseline.project.source === "local" && baseline.source.doorHinge === "right" && baseline.activeRevision === 2
      && !baseline.workingDraft.value && baseline.previews[0].holes.length === 3, "隔离 AE-101 V02 初始状态");
    const before = await json("/previews/2/mesh");
    const oldDoor = before.parts.find(part => part.id === "door");
    const oldLoops = await traceCount(2);

    await openBoard("安装板");
    await count("安装板", 0).waitFor();
    await svg.getByText("545 mm", { exact: true }).waitFor();
    await svg.getByText("765 mm", { exact: true }).waitFor();
    const installShape = await svg.locator(".eng-plate-edge").getAttribute("d");
    assert((installShape.match(/M /g)?.length ?? 0) > 12, "显示 CAD 安装板倒角和缺口");
    await capture("engineering-plate-2d-mount.jpg");
    await button("门板").click();
    await count("门板", 3).waitFor();
    await svg.getByText("595 mm", { exact: true }).waitFor();
    await svg.getByText("794 mm", { exact: true }).waitFor();
    await main.getByText(/U 从门板右边向左/).waitFor();
    await svg.press("ArrowLeft");
    await inspector.getByText("结构开口", { exact: true }).waitFor();
    await inspector.getByText("无关联原图", { exact: true }).waitFor();
    assert(await inspector.getByRole("button", { name: "删除此孔" }).count() === 0, "结构开口是只读的");
    await outline("H1").click();
    await inspector.getByText("H1 · 圆孔", { exact: true }).waitFor();
    if (baseline.previews[0].holes.find(hole => hole.id === "H1")?.sourceId) {
      const details = inspector.getByText("基准详情", { exact: true });
      await details.click();
      await inspector.getByText("U 200.00 / V 160.00 mm", { exact: true }).waitFor();
      await details.click();
    } else {
      await inspector.getByText("200.00 mm", { exact: true }).waitFor();
      await inspector.getByText("160.00 mm", { exact: true }).waitFor();
    }
    await svg.getByText("U 200", { exact: true }).waitFor();
    await svg.getByText("V 160", { exact: true }).waitFor();
    await capture("engineering-plate-2d-center.jpg");
    await button("删除此孔").click();
    await count("门板", 2).waitFor();
    assert(await outline("H1").count() === 0, "草稿已封回单孔");
    await main.getByText("草稿已暂存", { exact: true }).waitFor();
    await tab.reload();
    await openBoard("门板");
    await count("门板", 2).waitFor();
    await button("撤销删除").click();
    await count("门板", 3).waitFor();

    const firstConfirmation = await selectBatch();
    await firstConfirmation.getByRole("button", { name: "取消", exact: true }).click();
    await count("门板", 3).waitFor();
    await button("取消").click();
    const confirmation = await selectBatch();
    await confirmation.getByRole("button", { name: "确认删除", exact: true }).click();
    await count("门板", 1).waitFor();
    assert(await svg.locator('.eng-plate-restored, [data-state="plate-restored"]').count() === 2, "批量预览恢复两处板材");
    await button("撤销删除").click();
    await count("门板", 3).waitFor();
    await button("批量操作").click();
    await button("全选本板").click();
    await button("删除所选 3 孔").waitFor();
    await button("取消").click();

    const finalConfirmation = await selectBatch();
    await finalConfirmation.getByRole("button", { name: "确认删除", exact: true }).click();
    await button("保存修订").click();
    const review = tab.getByRole("dialog", { name: "确认配置变更", exact: true });
    await review.getByText("孔位 H2", { exact: true }).waitFor();
    await review.getByText("孔位 H3", { exact: true }).waitFor();
    assert(await review.getByText("孔位 H1", { exact: true }).count() === 0, "确认清单只列两项删除");
    await review.getByRole("button", { name: "确认变更并生成", exact: true }).click();
    const revisions = main.getByRole("combobox", { name: "工程修订", exact: true });
    await revisions.filter({ hasText: "V03" }).waitFor({ timeout: 180000 });
    await main.getByRole("status").filter({ hasText: "已归档" }).waitFor();
    const after = await json("/previews/3/mesh");
    const newDoor = after.parts.find(part => part.id === "door");
    const restoredVolume = oldDoor.holes.filter(hole => hole.id !== "H1").reduce((total, hole) => total + hole.removedVolume, 0);
    assert(newDoor.holes.length === 1 && newDoor.holes[0].id === "H1", "CAD 实体仅保留圆孔 H1");
    assert(Math.abs(newDoor.volume - oldDoor.volume - restoredVolume) < .05 && newDoor.valid && newDoor.solids === 1,
      "真实门板补回两孔材料体积且保持单一有效实体");
    assert((await json("/previews/2/mesh")).parts.find(part => part.id === "door").holes.length === 3, "V02 保持原三孔");

    await button("工程出图").click();
    await button("取量").click();
    await button("生成本版取量").click();
    await main.getByRole("table", { name: "板料展开明细", exact: true }).waitFor({ timeout: 180000 });
    await main.getByRole("row").filter({ hasText: "门板" }).click();
    assert(await traceCount(3) === oldLoops - 2, "新修订展开图少两个切割闭环");
    await capture("engineering-plate-2d-v03-takeoff.jpg");

    await revisions.click();
    await tab.getByRole("option", { name: "V02", exact: true }).click();
    await openBoard("门板");
    await count("门板", 3).waitFor();
    await outline("H2").click();
    await inspector.getByText("H2 · 矩形孔", { exact: true }).waitFor();
    assert(await button("批量操作").count() === 0 && await button("删除此孔").count() === 0, "历史可查中心且只读");
    assert(errors.length === 0, errors.join("\n"));
    return { revision: 3, remaining: newDoor.holes.map(hole => hole.id), restoredVolume,
      flatCutLoopsBefore: oldLoops, flatCutLoopsAfter: await traceCount(3), errors: errors.length };
  } finally {
    await context.close();
  }
}

// Run on an isolated, CAD-connected AE-101 right-opening V08 without a working draft.
async page => {
  const launch = new URL(page.url());
  const project = launch.searchParams.get("cabinetProject");
  const evidence = launch.searchParams.get("evidenceDir");
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  assert(launch.hostname === "127.0.0.1" && launch.searchParams.get("manualDatumFixture") === "1" && project,
    "基点验收只在隔离工程上运行");
  const root = launch.origin + "/api/engineering/model-projects/" + project;
  const main = page.getByRole("main", { name: "3D 模型配置", exact: true });
  const button = name => main.getByRole("button", { name, exact: true });
  const canvas = main.getByRole("img", { name: "二维板面画布", exact: true });
  const panel = main.getByRole("complementary", { name: "手动开孔参数" });
  const action = name => panel.getByRole("button", { name, exact: true });
  const field = name => panel.getByRole("textbox", { name, exact: true });
  const ghost = canvas.locator('[data-state="plate-manual-hover"]');
  const positioned = canvas.locator('[data-state="plate-manual-preview"]');
  const previewDatum = canvas.locator('[data-datum-preview="true"]');
  const review = page.getByRole("dialog", { name: "确认配置变更" });
  const closeEnough = (a, b) => Math.abs(a - b) < 1e-6;
  const passed = [];
  const mark = name => { passed.push(name); console.log(name); };
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));

  async function read(path = "") {
    const response = await page.request.get(root + path);
    assert(response.ok(), "读取工程状态失败 " + response.status());
    return response.json();
  }

  async function waitFor(matches, message, timeout = 12000) {
    const deadline = Date.now() + timeout;
    do {
      const view = await read();
      if (matches(view)) return view;
      if (view.workingPreview?.state === "failed") throw new Error(message + "｜" + view.workingPreview.message);
      await new Promise(resolve => setTimeout(resolve, 650));
    } while (Date.now() < deadline);
    throw new Error(message);
  }

  async function screen(x, y) {
    return canvas.evaluate((svg, point) => {
      const mapped = new DOMPoint(point.x, -point.y).matrixTransform(svg.getScreenCTM());
      return [mapped.x, mapped.y];
    }, { x, y });
  }

  async function capture(file) {
    if (evidence) await page.screenshot({ path: evidence + "/" + file, type: "jpeg", quality: 92, animations: "disabled" });
  }

  const start = await read();
  const archive = start.previews.find(item => item.revision === 8);
  assert(start.activeRevision === 8 && !start.workingDraft.value && archive?.doorHinge === "right", "需要 AE-101 右开门 V08");
  const archived = new Set(archive.holes.map(item => item.id));
  const additions = view => (view.workingDraft.value?.holes ?? []).filter(item => !archived.has(item.id));
  await button("板面开孔").click();
  await button("门板").click();
  await button("手动开孔").click();
  await ghost.waitFor();
  assert(Number(await ghost.getAttribute("r")) === 11 && !(await action("添加孔位").isEnabled()),
    "打开即有半径 11 mm 的预览，此时还没有孔心");
  await page.mouse.move(...await screen(140, 695));
  await page.waitForFunction(x => {
    const outline = document.querySelector('[data-state="plate-manual-hover"]');
    return outline && Math.abs(Number(outline.getAttribute("cx")) - x) < 2;
  }, 140);
  assert(!(await read()).workingDraft.value, "轮廓预览不会产生草稿");
  mark("入场即预览，移动预览不会产生孔位");

  for (const [label, x, y] of [["左下", 0, 0], ["右下", 595, 0], ["右上", 595, 824], ["左上", 0, 824]]) {
    await page.mouse.move(...await screen(x, y));
    await previewDatum.filter({ hasText: label + "角基点" }).waitFor();
  }
  await capture("engineering-manual-datum-hover.jpg");
  await page.mouse.click(...await screen(0, 824));
  await canvas.locator('[data-manual-datum="左上角基点"]:not([data-datum-preview])').waitFor();
  assert(!(await action("添加孔位").isEnabled()), "选基点不会放孔");
  await field("横向距离（向右）").fill("95");
  await field("纵向距离（向下）").fill("88");
  await field("半径").fill("8.5");
  await panel.getByText("孔心 U 500.00 ／ V 736.00", { exact: true }).waitFor();
  await panel.getByText("直径 17.00 毫米", { exact: true }).waitFor();
  assert(Number(await positioned.getAttribute("cx")) === 95 && Number(await positioned.getAttribute("cy")) === -736
    && Number(await positioned.getAttribute("r")) === 8.5, "角点距离和半径应实时更新二维预览");
  await capture("engineering-manual-datum-corner.jpg");
  await action("添加孔位").click();
  const afterCircle = await waitFor(view => additions(view).length === 1, "圆孔未写进草稿");
  const circle = additions(afterCircle)[0];
  assert(circle.u === 500 && circle.v === 736 && circle.diameter === 17
    && circle.manualPlacement.datum.reference.corner === "左上", "圆孔应保存换算后的板面坐标、直径及基点");
  mark("四角悬停、右开门左上量距以及圆孔半径换算");

  await action("选择基点").click();
  await panel.getByRole("group", { name: "板框角点" }).getByRole("button", { name: "右上角", exact: true }).press("Enter");
  await canvas.locator('[data-manual-datum="右上角基点"]:not([data-datum-preview])').waitFor();
  await action("选择基点").click();
  await page.mouse.move(...await screen(220, 620));
  await previewDatum.filter({ hasText: "自选基点" }).waitFor();
  await page.mouse.click(...await screen(220, 620));
  await canvas.locator('[data-manual-datum="自选基点"]:not([data-datum-preview])').waitFor();
  await action("矩形孔").click();
  await field("横向距离（向左）").fill("18");
  await field("纵向距离（向上）").fill("40");
  await field("孔长 U").fill("36");
  await field("孔宽 V").fill("18");
  assert(Number(await positioned.getAttribute("width")) === 36 && Number(await positioned.getAttribute("height")) === 18,
    "矩形预览应直接使用输入的长和宽");
  await action("添加孔位").click();
  const afterRectangle = await waitFor(view => additions(view).length === 2, "矩形孔未写进草稿");
  const rect = additions(afterRectangle).find(item => item.type === "rectangle");
  const datum = rect?.manualPlacement?.datum;
  assert(datum?.reference.kind === "point" && Math.abs(datum.reference.u - 375) < 2 && Math.abs(datum.reference.v - 620) < 2
    && closeEnough(rect.u, datum.reference.u + 18) && closeEnough(rect.v, datum.reference.v + 40),
    "自选点应按板面 U/V 方向计算相对距离");
  mark("键盘选择角点、自选基点、矩形实时尺寸及草稿坐标");

  await action("退出手动开孔").click();
  await button("保存修订").click();
  await review.getByText(new RegExp("Ø17.00 mm · U 500.00 / V 736.00")).waitFor();
  await review.getByRole("button", { name: "确认变更并生成", exact: true }).click();
  const ready = await waitFor(view => view.activeRevision === 9 && !view.workingDraft.value, "CAD 未归档 V09", 210000);
  const v09 = ready.previews.find(item => item.revision === 9);
  const mesh = await read("/previews/9/mesh");
  const cuts = mesh.parts.flatMap(part => part.holes ?? []);
  // The rectangle overlaps one edge of the existing rectangular opening H62.
  for (const [hole, cutStatus] of [[circle, "through"], [rect, "merged"]]) {
    const stored = v09.holes.find(item => item.id === hole.id);
    assert(JSON.stringify(stored?.manualPlacement) === JSON.stringify(hole.manualPlacement), "归档后应能回查选用的基点");
    assert(cuts.some(cut => cut.id === hole.id && cut.cutStatus === cutStatus && cut.cutArea > 0),
      hole.id + " 应由 CAD 切除并记录 " + cutStatus);
  }
  assert(JSON.stringify(ready.previews.find(item => item.revision === 8).holes) === JSON.stringify(archive.holes),
    "V08 的孔位应与原归档一致");
  await main.getByRole("combobox", { name: "工程修订" }).filter({ hasText: "V09" }).waitFor();
  if (await button("板面开孔").getAttribute("aria-pressed") !== "true") await button("板面开孔").click();
  await button("门板").click();
  await page.mouse.click(...await screen(95, 736));
  const inspector = main.getByRole("complementary", { name: "选中孔位" });
  await inspector.getByText("基点 · 左上角 · 向右 95.00 · 向下 88.00 毫米", { exact: true }).waitFor();
  await inspector.getByText(/完整贯穿/).waitFor();
  await capture("engineering-manual-datum-archived.jpg");
  mark("V09 CAD 验证圆孔贯穿及矩形并入原开口，回读基点并保留 V08");
  assert(errors.length === 0, errors.join(" · "));
  return passed;
};

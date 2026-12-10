// Run on a disposable copy of the AE-101 V07 project with H109 and an uncut mounting plate.
async page => {
  const launch = new URL(page.url());
  const project = launch.searchParams.get("cabinetProject");
  const evidence = launch.searchParams.get("evidenceDir");
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  assert(launch.hostname === "127.0.0.1" && launch.searchParams.get("commonDatumFixture") === "1" && project,
    "请使用标记的隔离工程副本");

  const main = page.getByRole("main", { name: "3D 模型配置", exact: true });
  const button = name => main.getByRole("button", { name, exact: true });
  const canvas = main.getByRole("region", { name: "二维板面画布" });
  const inspector = main.getByRole("complementary", { name: "选中孔位" });
  const comparison = inspector.getByRole("table", { name: "同基准坐标对照" });
  const revision = main.getByRole("combobox", { name: "工程修订" });
  const byHole = id => canvas.locator('[data-hole-id="' + id + '"]');
  const imported = page.getByRole("dialog", { name: "导入孔组 · 安装板", exact: true });
  const original = imported.getByRole("region", { name: "原图画布", exact: true }).locator("svg");
  const action = name => imported.getByRole("button", { name, exact: typeof name === "string" });
  const circles = [[100, 200, 6], [140, 230, 9]];
  const dxf = [0, "SECTION", 2, "HEADER", 9, "$ACADVER", 1, "AC1015", 9, "$INSUNITS", 70, 4, 0, "ENDSEC",
    0, "SECTION", 2, "ENTITIES", ...circles.flatMap(([x, y, radius]) => [0, "CIRCLE", 100, "AcDbEntity", 8, "CUT",
      100, "AcDbCircle", 10, x, 20, y, 30, 0, 40, radius]), 0, "ENDSEC", 0, "EOF", ""].join("\n");
  await page.setViewportSize({ width: 1655, height: 881 });

  async function read() {
    const response = await page.request.get(launch.origin + "/api/engineering/model-projects/" + project);
    assert(response.ok(), "无法读取验收工程");
    return response.json();
  }

  async function readRow(label, u, v) {
    const row = comparison.getByRole("row").filter({ has: page.getByRole("rowheader", { name: label, exact: true }) });
    await row.waitFor();
    assert((await row.getByRole("cell").allTextContents()).join("/") === u + "/" + v, "坐标对照与预期不一致 " + label);
  }

  async function checkCoordinates(u, v) {
    await readRow("原图换算", u, v);
    await readRow("实际落孔", u, v);
    await readRow("偏差", "0.00", "0.00");
    const fits = await comparison.evaluate(table => {
      const area = table.parentElement.getBoundingClientRect();
      return [...table.querySelectorAll("th, td")].every(cell => cell.getBoundingClientRect().right <= area.right + 1);
    });
    assert(fits, "U/V 两列应完整显示在孔位卡片内");
  }

  async function capture(file) {
    if (evidence) await page.screenshot({ path: evidence + "/" + file, type: "jpeg", quality: 90, animations: "disabled" });
  }

  async function pickSource(x) {
    const point = await original.locator('circle[cx="' + x + '"]').boundingBox();
    assert(point, "找不到原图孔 " + x);
    await page.mouse.click(point.x + point.width / 2, point.y + point.height / 2);
  }

  async function setTarget(u, v) {
    await imported.getByLabel("横向 U").fill(String(u));
    await imported.getByLabel("纵向 V").fill(String(v));
  }

  const before = await read();
  assert(before.activeRevision === 7 && before.worker === "online" &&
    (!before.workingDraft.value || JSON.stringify(before.workingDraft.value.holes) === JSON.stringify(before.workingPreview.holes)) &&
    before.workingPreview.holes.some(hole => hole.id === "H109") &&
    before.workingPreview.holes.every(hole => hole.face !== "mount"), "验收副本的 V07 初始状态不符");
  await button("板面开孔").click();
  await button("围板左侧").click();
  await byHole("H109").click();
  await checkCoordinates("49.99", "199.97");
  await inspector.getByText("按孔组换算 · 板面原点", { exact: true }).waitFor();
  await capture("engineering-hole-common-datum.jpg");
  await button("顶板").click();
  await byHole("H64").click();
  await inspector.getByText("基准待核对", { exact: true }).waitFor();
  assert(await comparison.count() === 0, "对称旧孔缺少可确认的基准");

  await button("安装板").click();
  await button("导入孔组").click();
  await imported.locator('input[type="file"]').setInputFiles({
    name: "基准翻转核对.dxf", mimeType: "application/dxf", buffer: Buffer.from(dxf),
  });
  await original.locator('circle[cx="100"]').waitFor({ timeout: 30000 });
  await pickSource(100);
  await pickSource(140);
  await action("调整基准").click();
  await pickSource(100);
  await setTarget(250, 300);
  await imported.getByRole("combobox", { name: "旋转", exact: true }).click();
  await page.getByRole("option", { name: "90°", exact: true }).click();
  await action("左右翻转").click();
  await action("核对尺寸").click();
  await action("保存本板 2 孔").click();

  await pickSource(140);
  await action("调整基准").click();
  await setTarget(400, 520);
  await action("左右翻转").click();
  await action("核对尺寸").click();
  await action("保存本板 1 孔").click();
  await action("应用全部孔组").click();
  const alert = imported.getByRole("alert").first();
  await Promise.race([imported.waitFor({ state: "hidden" }), alert.waitFor().then(async () => {
    throw new Error(await alert.innerText());
  })]);
  const draftHoles = (await read()).workingDraft.value.holes.filter(hole => hole.face === "mount");
  const one = draftHoles.find(hole => hole.u === 280 && hole.v === 260);
  const two = draftHoles.find(hole => hole.u === 430 && hole.v === 560);
  assert(draftHoles.length === 3 && one?.sourceDatum.flip === true && two?.sourceDatum.flip === false,
    "同一原图分批应用应分别保留基准和翻转状态");
  assert(one.sourceDatum.from.x === 100 && one.sourceDatum.from.y === 200 && one.sourceDatum.turn === 90 &&
    one.sourceDatum.to.x === 250 && one.sourceDatum.to.y === 300 && one.sourceDatum.reverseU, "手选基点或板面方向丢失");
  await byHole(one.id).click();
  await checkCoordinates("30.00", "-40.00");
  await button("删除此孔").click();
  await button("撤销删除").click();
  await byHole(one.id).click();
  await checkCoordinates("30.00", "-40.00");

  await button("保存修订").click();
  const review = page.getByRole("dialog", { name: "确认配置变更" });
  await review.getByRole("button", { name: "确认变更并生成", exact: true }).click();
  await revision.filter({ hasText: "V08" }).waitFor({ timeout: 150000 });
  await main.getByRole("status").filter({ hasText: "已归档" }).waitFor({ timeout: 30000 });
  await page.reload();
  await button("板面开孔").click();
  await button("安装板").click();
  await byHole(one.id).click();
  await checkCoordinates("30.00", "-40.00");
  await inspector.getByText("基准详情", { exact: true }).click();
  await inspector.getByText("X 100.00 / Y 200.00 mm", { exact: true }).waitFor();
  await inspector.getByText("U 250.00 / V 300.00 mm", { exact: true }).waitFor();
  await capture("engineering-hole-manual-datum-comparison.jpg");
  await byHole(two.id).click();
  await checkCoordinates("30.00", "40.00");
  const after = await read();
  assert(after.activeRevision === 8 && !after.workingDraft.value && after.previews[1].revision === 7,
    "已有 V07 应随 V08 保留");
  return ["V07 H109 两组坐标一致", "历史对称孔提示核对", "同板两次导入分别保留基准", "删孔撤销后基准仍在", "V08 回读手动基点和左右翻转"];
}

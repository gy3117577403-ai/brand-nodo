// Run against a copy of the archived AE-101 V04 model with the original DWG result.
async page => {
  const url = new URL(page.url());
  const id = url.searchParams.get("cabinetProject");
  const drawing = url.searchParams.get("originalFixture");
  const evidence = url.searchParams.get("evidenceDir");
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  assert(url.hostname === "127.0.0.1" && id && drawing && url.searchParams.get("topDatumFixture") === "1", "使用隔离预览");
  const endpoint = "/api/engineering/model-projects/" + id;
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1600, height: 900 });

  const main = page.getByRole("main", { name: "3D 模型配置", exact: true });
  const dialog = page.getByRole("dialog", { name: /^导入孔组/ });
  const original = dialog.getByRole("region", { name: "原图画布", exact: true });
  const source = original.locator(":scope > svg");
  const preview = dialog.getByRole("region", { name: "目标板面画布", exact: true }).locator(":scope > svg");
  const button = name => dialog.getByRole("button", { name, exact: true });
  const issues = dialog.getByRole("region", { name: "需处理的孔位", exact: true });
  const datum = (canvas, point) => canvas.evaluate((svg, [x, y]) => {
    const client = new DOMPoint(x, -y).matrixTransform(svg.getScreenCTM());
    return { x: client.x, y: client.y };
  }, point);
  const capture = async name => {
    if (evidence) await page.screenshot({ type: "jpeg", quality: 92, animations: "disabled", path: evidence + "/" + name });
  };
  async function config() {
    const res = await page.request.get(url.origin + endpoint);
    assert(res.ok(), "可读取工程草稿");
    return res.json();
  }
  async function selectBoard(name) {
    await dialog.getByRole("combobox", { name: "目标板面", exact: true }).click();
    await page.getByRole("option", { name: new RegExp("^" + name + " · ") }).click();
    await dialog.getByRole("heading", { name, exact: true }).waitFor();
  }
  const initial = await config();
  assert(initial.activeRevision === 4 && initial.source.doorHinge === "right" && !initial.workingDraft.value?.holes.length,
    "从无加工孔的 AE-101 右开门 V04 开始");
  await main.getByRole("button", { name: "板面开孔", exact: true }).click();
  await main.getByRole("button", { name: "导入孔组", exact: true }).click();
  await dialog.locator('input[type="file"]').setInputFiles(drawing);
  await source.locator("image").waitFor({ timeout: 20000 });
  await selectBoard("顶板");
  const repaired = source.locator('[data-state="cross-layer"]');
  await repaired.waitFor();
  assert(await repaired.getAttribute("width") === "20" && await repaired.getAttribute("height") === "10",
    "旧识别结果补出 20 × 10 mm 跨层长圆孔");
  const repairedId = await repaired.getAttribute("data-hole-id");
  const first = await datum(source, [-2490, 2177]);
  const last = await datum(source, [-1904, 1972]);
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  await page.mouse.move(last.x, last.y, { steps: 8 });
  await page.mouse.up();
  await dialog.getByText("已选 8 孔", { exact: true }).waitFor();
  await dialog.getByText("4 段线弧 · 2 个图层", { exact: true }).waitFor();
  assert(await repaired.isVisible(), "框选跨层轮廓时先等待确认");
  await capture("engineering-hole-top-cross-layer.jpg");
  await button("确认选入孔组").click();
  await dialog.getByText("已选 9 孔", { exact: true }).waitFor();
  await button("调整基准").click();
  const before = await source.getAttribute("viewBox");
  await button("定位原图板框").click();
  await source.locator("xpath=self::*[@viewBox!='" + before + "']").waitFor();
  await dialog.getByText("板框 600 × 230 mm · 边线交点", { exact: true }).waitFor();
  assert(await source.locator("[data-datum-corner]").count() === 4 && await preview.locator("[data-datum-corner]").count() === 4,
    "两侧各显示四个角点");
  const near = await datum(source, [-1895.324, 1959.984]);
  await page.mouse.move(near.x - 4, near.y - 4);
  await source.locator('[data-datum-corner="右下"] [data-state="hover"]').waitFor();
  await button("原图基准右下").click();
  await button("板面基准左下").click();
  assert(await dialog.getByLabel("横向 U").inputValue() === "597", "顶板画面左下对应 U597");
  await button("板面基准右下").click();
  assert(await dialog.getByLabel("横向 U").inputValue() === "0" && await dialog.getByLabel("纵向 V").inputValue() === "0",
    "顶板画面右下对应加工原点");
  await button("需处理 5 孔").click();
  assert(await issues.getByText("小于最小孔尺寸 2 mm。", { exact: true }).count() === 4,
    "四个 Ø1.5 mm 都能直接核对下限");
  const opening = issues.getByRole("button", { name: /300 × 40 mm.*超过最大孔尺寸 250 mm/ });
  await opening.click();
  assert(await source.locator('rect[data-state="focus"]').getAttribute("width") === "300"
    && await preview.locator('rect[data-state="focus"]').getAttribute("width") === "300", "点问题联动高亮原图和板面");
  assert(await preview.locator('[data-state="new"]').count() === 4
    && await preview.locator('[data-state="new"][data-hole-id="' + repairedId + '"]').count() === 1, "四个长圆孔都能预览");
  const footer = await dialog.locator(".eng-import-footer").boundingBox();
  for (const name of ["原图基准右下", "板面基准右下"]) {
    const corner = await button(name).boundingBox();
    assert(corner.y + corner.height <= footer.y, "展开问题时仍可看到" + name);
  }
  await capture("engineering-hole-top-corners.jpg");

  await selectBoard("底板");
  await dialog.getByText("已选 0 孔", { exact: true }).waitFor();
  await selectBoard("顶板");
  await dialog.getByText("已选 9 孔", { exact: true }).waitFor();
  await button("核对尺寸").waitFor();
  assert(await dialog.getByLabel("横向 U").inputValue() === "0" && await preview.locator('[data-state="new"]').count() === 4,
    "切板后回到原选孔和板面基准");
  await button("左右翻转").click();
  await dialog.getByText("已左右翻转", { exact: true }).waitFor();
  await button("左右翻转").click();
  assert(await preview.locator('[data-state="new"]').count() === 4, "显式翻转后可以恢复原预览");

  for (let remaining = 5; remaining > 0; remaining--) {
    await issues.getByRole("button", { name: /^排除/ }).first().click();
  }
  await button("核对尺寸").click();
  await button("保存本板开孔").click();
  await button("应用全部孔组").click();
  await dialog.waitFor({ state: "hidden" });
  const saved = (await config()).workingDraft.value.holes;
  assert(saved.length === 4 && saved.every(hole => hole.face === "top" && hole.type === "slot"
    && hole.width === 20 && hole.height === 10), "只将核对通过的四个顶板长圆孔写入草稿");
  const positions = saved.map(hole => [Math.round(hole.u), Math.round(hole.v)]).sort();
  assert(JSON.stringify(positions) === JSON.stringify([[20,20],[20,210],[580,20],[580,210]].sort()), "孔心由对齐后的真实毫米距离得出");
  await main.getByRole("button", { name: "撤销上次导入（4 孔）", exact: true }).click();
  await main.getByText("草稿已暂存", { exact: true }).waitFor();
  assert(!(await config()).workingDraft.value.holes.length, "验收草稿可整批撤销");
  assert(!errors.length, errors.join("\n"));
  return { sourceFrame: "600 × 230 mm", validatedIssues: 5, recoveredContours: 1, savedSlots: saved.length, positions, errors };
}

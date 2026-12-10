// Run with an isolated AE-101 V04 and its saved top-plate datum.
async page => {
  const url = new URL(page.url());
  const project = url.searchParams.get("cabinetProject");
  const evidence = url.searchParams.get("evidenceDir");
  let checks = 0;
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
    checks++;
  };
  check(url.hostname === "127.0.0.1" && project && url.searchParams.get("contourReviewFixture") === "1",
    "使用独立验收工程");
  const endpoint = url.origin + "/api/engineering/model-projects/" + project;
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });

  const main = page.getByRole("main", { name: "3D 模型配置", exact: true });
  const dialog = page.getByRole("dialog", { name: /^导入孔组/ });
  const source = dialog.getByRole("region", { name: "原图画布", exact: true }).locator(":scope > svg");
  const target = dialog.getByRole("region", { name: "目标板面画布", exact: true }).locator(":scope > svg");
  const review = dialog.getByRole("region", { name: "待核对轮廓", exact: true });
  const button = name => dialog.getByRole("button", { name, exact: true });
  const screenshot = async name => {
    if (evidence) await page.screenshot({ path: evidence + "/" + name, type: "jpeg", quality: 92, animations: "disabled" });
  };
  async function read(tail = "") {
    const response = await page.request.get(endpoint + tail);
    check(response.ok(), "工程接口可读");
    return response.json();
  }
  async function selectBox(first, last) {
    const [start, end] = await source.evaluate((svg, points) => points.map(([x, y]) => {
      const position = new DOMPoint(x, -y).matrixTransform(svg.getScreenCTM());
      return [position.x, position.y];
    }), [first, last]);
    await page.mouse.move(...start);
    await page.mouse.down();
    await page.mouse.move(...end, { steps: 12 });
    await page.mouse.up();
  }
  async function apply() {
    await button("保存本板开孔").click();
    await dialog.getByRole("button", { name: /^应用全部孔组/ }).click();
    await dialog.waitFor({ state: "hidden" });
    return (await read()).workingDraft.value.holes;
  }
  async function undo() {
    await Promise.all([
      page.waitForResponse(response => response.url() === endpoint + "/draft" && response.ok()),
      main.getByRole("button", { name: /^撤销上次导入/ }).click(),
    ]);
    check(!(await read()).workingDraft.value.holes.length, "清除本次验收写入副本的孔组");
  }

  const initial = await read();
  check(initial.activeRevision === 4 && initial.source.doorHinge === "right" && !initial.workingDraft.value.holes.length,
    "从 AE-101 右开门 V04 的空孔位草稿开始");
  await main.getByRole("button", { name: "板面开孔", exact: true }).click();
  await main.getByRole("button", { name: "顶板", exact: true }).click();
  const open = main.getByRole("button", { name: "导入孔组", exact: true });
  await open.click();
  await dialog.getByRole("button", { name: /^继续使用固定基准/ }).click();
  await dialog.getByText("已固定 · 右下 → 右下", { exact: true }).waitFor();
  const original = dialog.getByRole("link", { name: "AE00.600.800.250.dwg", exact: true });
  const id = (await original.getAttribute("href")).split("/").at(-2);
  const { geometry } = await read("/hole-imports/" + id);
  const slot = geometry.holes.find(hole => hole.type === "slot" && hole.crossLayerEdges === 4 &&
    Math.abs(hole.x + 2475.324385) < .001 && Math.abs(hole.y - 1979.983596) < .001);
  check(slot?.id === 247 && slot.width === 20 && slot.height === 10, "旧导入结果沿用原长圆孔的编号和尺寸");
  await selectBox([-2496.324385, 2190.98354], [-1894.324385, 1958.98354]);
  await dialog.getByText("已选 9 孔", { exact: true }).waitFor();
  check(await target.locator('[data-state="new"]').count() === 9 && await review.count() === 0,
    "整板框选直接预览九孔，板框不进入加工或待核对");
  await target.locator('[data-state="new"][data-hole-id="' + slot.id + '"]').click();
  await dialog.locator('[aria-label="选中孔位"]').getByText(/U 580 \/ V 20/).waitFor();
  await screenshot("engineering-hole-top-ready.jpg");
  const top = await apply();
  check(top.length === 9 && top.every(hole => hole.face === "top" && hole.sourceId === id)
    && top.some(hole => hole.type === "slot" && hole.u === 580 && Math.abs(hole.v - 20) < .001),
    "四角长圆孔和固定基准一起写入顶板草稿");
  await undo();

  // A 597 mm plate with one complete slot, a slot with a dangling line,
  // a contour with a near gap, and two loops sharing a vertex.
  const dxf = [0, "SECTION", 2, "HEADER", 9, "$INSUNITS", 70, 4, 0, "ENDSEC", 0, "SECTION", 2, "ENTITIES"];
  const line = ([x, y], [u, v], layer = "CUT") => dxf.push(0, "LINE", 8, layer, 10, x, 20, y, 11, u, 21, v);
  const loop = (points, layer) => points.forEach((point, i) => line(point, points[(i + 1) % points.length], layer));
  loop([[0, 0], [597, 0], [597, 225.9], [0, 225.9]], "PANEL");
  loop([[-1.5, -2.05], [598.5, -2.05], [598.5, 227.95], [-1.5, 227.95]], "PANEL");
  for (const [x, y] of [[510, 55], [440, 70]]) {
    line([x - 5, y + 5], [x + 5, y + 5]);
    line([x - 5, y - 5], [x + 5, y - 5]);
    dxf.push(0, "ARC", 8, "AUX", 10, x + 5, 20, y, 40, 5, 50, 270, 51, 90,
      0, "ARC", 8, "AUX", 10, x - 5, 20, y, 40, 5, 50, 90, 51, 270);
  }
  line([435, 75], [435, 91]);
  const openChain = [[380, 70], [380, 58], [340, 58], [340, 82], [380, 82], [380, 71]];
  openChain.slice(1).forEach((point, index) => line(openChain[index], point));
  loop([[240, 58], [280, 58], [280, 78], [240, 78]], "CUT");
  loop([[280, 58], [320, 58], [320, 38], [280, 38]], "CUT");
  dxf.push(0, "ENDSEC", 0, "EOF");
  await open.click();
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "轮廓核对.dxf", mimeType: "application/dxf", buffer: Buffer.from(dxf.join("\n") + "\n"),
  });
  await dialog.getByRole("link", { name: "轮廓核对.dxf", exact: true }).waitFor({ timeout: 25000 });
  await dialog.getByText("基准待确认", { exact: true }).waitFor();
  await selectBox([235, 94], [526, 34]);
  await dialog.getByText("已选 1 孔", { exact: true }).waitFor();
  await dialog.getByText("待核对 3 处", { exact: true }).waitFor();
  check(await target.locator('[data-state="review-outline"]').count() === 1
    && await target.locator('[data-state="review-area"]').count() === 2, "闭环及两类不完整区域用虚线定位");
  check(await review.getByText(/分叉线.*U 157 \/ V 70/).isVisible()
    && await review.getByText("轮廓端点未闭合", { exact: true }).isVisible()
    && await review.getByText("同一组线弧连成多个闭环", { exact: true }).isVisible(), "显示分叉坐标、断口和多个闭环的具体原因");
  check(await button("保存本板开孔").isDisabled(), "待核对轮廓阻止本板直接暂存");
  await screenshot("engineering-hole-outline-review.jpg");
  await button("确认选入孔组").click();
  await dialog.getByText("已选 2 孔", { exact: true }).waitFor();
  await dialog.getByText("待核对 2 处", { exact: true }).waitFor();
  check(await button("确认选入孔组").count() === 0, "缺线和多回路仅提供位置及排除操作");
  const exclude = review.getByRole("button", { name: "排除轮廓", exact: true });
  await exclude.first().click();
  await exclude.first().click();
  const saved = await apply();
  check(saved.length === 2 && saved.every(hole => hole.type === "slot" && hole.width === 20 && hole.height === 10),
    "明确闭合的两个长圆孔可保存");
  await undo();
  check(!errors.length, errors.join("\n"));
  return { checks, topOpenings: top.length, leftSlot: [580, 20], reviewedContours: 3, savedSlots: saved.length };
}

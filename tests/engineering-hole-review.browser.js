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
  const review = page.getByRole("dialog", { name: "核对本板孔组", exact: true });
  const button = name => dialog.getByRole("button", { name, exact: true });
  const save = dialog.getByRole("button", { name: /^保存本板/ });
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
  async function apply(onlyStaged = false) {
    await dialog.getByRole("button", { name: /^应用全部孔组/ }).click();
    if (onlyStaged) {
      await page.getByRole("dialog", { name: "还有板面未保存" }).getByRole("button", { name: "只应用已暂存" }).click();
    }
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
  async function board(name) {
    await dialog.getByRole("combobox", { name: "目标板面", exact: true }).click();
    await page.getByRole("option", { name: new RegExp("^" + name + " · ") }).click();
    await dialog.getByRole("heading", { name, exact: true }).waitFor();
    await dialog.getByText("正在读取固定基准…", { exact: true }).waitFor({ state: "hidden" });
  }
  const rearHole = id => target.locator('[data-state="new"][data-hole-id="' + id + '"]');
  async function selectTargetHoles(holes) {
    const boxes = await Promise.all(holes.map(hole => hole.boundingBox()));
    await page.mouse.move(Math.min(...boxes.map(box => box.x)) - 2, Math.min(...boxes.map(box => box.y)) - 2);
    await page.mouse.down();
    await page.mouse.move(Math.max(...boxes.map(box => box.x + box.width)) + 2,
      Math.max(...boxes.map(box => box.y + box.height)) + 2, { steps: 9 });
    await page.mouse.up();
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
  await save.click();
  await dialog.getByText("已暂存 1 块板 · 9 孔", { exact: true }).waitFor();
  check(await review.count() === 0, "标准顶板孔直接暂存");
  await board("围板背面");
  await selectBox([-986.062233, 1663.124515], [-384.062233, 861.124515]);
  await button("保存本板 12 孔").waitFor();
  check(await target.locator('[data-state="new"]').count() === 12, "原图围板背面直接预览十二个圆孔");

  await button("目标板面画布平移").click();
  await rearHole(66).click();
  const [{ x, y }, upper] = await Promise.all([66, 73].map(async hole =>
    ({ x: await rearHole(hole).getAttribute("cx"), y: await rearHole(hole).getAttribute("cy") })));
  await button("删除此孔").click();
  await button("保存本板 11 孔").waitFor();
  await button("撤销删除").click();
  await button("保存本板 12 孔").waitFor();
  check(await rearHole(66).count() === 1, "单击待保存孔可删除并恢复");

  await button("框选删除").click();
  check(await button("目标板面画布平移").isDisabled(), "右侧拖框接管平移模式");
  await selectTargetHoles([rearHole(66), rearHole(73)]);
  await button("删除所选 2 孔").waitFor();
  await rearHole(74).click();
  await button("删除所选 3 孔").waitFor();
  await rearHole(74).click();
  await button("删除所选 2 孔").waitFor();
  check(await target.locator('[data-state="remove-selected"]').count() === 2, "拖框后单击可补选和取消");
  await screenshot("engineering-hole-delete-selection.jpg");
  await button("删除所选 2 孔").click();
  await button("保存本板 10 孔").waitFor();
  await button("撤销删除").click();
  await button("保存本板 12 孔").waitFor();
  check(await button("目标板面画布平移").getAttribute("aria-pressed") === "true", "退出框选恢复先前的平移状态");

  await save.click();
  await dialog.getByText("已暂存 2 块板 · 21 孔", { exact: true }).waitFor();
  const stagedAt = (point) => target.locator('circle[data-state="staged"][cx="' + point.x + '"][cy="' + point.y + '"]');
  const stagedSpot = stagedAt({ x, y });
  await stagedSpot.click();
  await button("删除此孔").click();
  await dialog.getByText("已暂存 2 块板 · 20 孔", { exact: true }).waitFor();
  await button("撤销删除").click();
  await dialog.getByText("已暂存 2 块板 · 21 孔", { exact: true }).waitFor();
  check(await stagedSpot.count() === 1, "单删暂存孔同步扣除总数且可撤销");
  await button("框选删除").click();
  await selectTargetHoles([stagedSpot, stagedAt(upper)]);
  await button("删除所选 2 孔").click();
  await dialog.getByText("已暂存 2 块板 · 19 孔", { exact: true }).waitFor();
  await button("撤销删除").click();
  await dialog.getByText("已暂存 2 块板 · 21 孔", { exact: true }).waitFor();
  check(await target.locator('[data-state="staged"]').count() === 12, "框删暂存孔后可完整恢复本板");
  const imported = await apply();
  const top = imported.filter(hole => hole.face === "top");
  check(top.length === 9 && top.every(hole => hole.face === "top" && hole.sourceId === id)
    && top.some(hole => hole.type === "slot" && hole.u === 580 && Math.abs(hole.v - 20) < .001),
    "四角长圆孔和固定基准一起写入顶板草稿");
  check(imported.length === 21 && imported.filter(hole => hole.face === "back").length === 12, "两板孔组合计二十一孔写入草稿");
  await undo();

  // A 597 mm plate with one complete slot, two slots with a dangling line,
  // a contour with a near gap, and two loops sharing a vertex.
  const dxf = [0, "SECTION", 2, "HEADER", 9, "$INSUNITS", 70, 4, 0, "ENDSEC", 0, "SECTION", 2, "ENTITIES"];
  const line = ([x, y], [u, v], layer = "CUT") => dxf.push(0, "LINE", 8, layer, 10, x, 20, y, 11, u, 21, v);
  const loop = (points, layer) => points.forEach((point, i) => line(point, points[(i + 1) % points.length], layer));
  loop([[0, 0], [597, 0], [597, 225.9], [0, 225.9]], "PANEL");
  loop([[-1.5, -2.05], [598.5, -2.05], [598.5, 227.95], [-1.5, 227.95]], "PANEL");
  for (const [x, y] of [[510, 55], [440, 70], [400, 60]]) {
    line([x - 5, y + 5], [x + 5, y + 5]);
    line([x - 5, y - 5], [x + 5, y - 5]);
    dxf.push(0, "ARC", 8, "AUX", 10, x + 5, 20, y, 40, 5, 50, 270, 51, 90,
      0, "ARC", 8, "AUX", 10, x - 5, 20, y, 40, 5, 50, 90, 51, 270);
  }
  line([435, 75], [435, 91]);
  line([395, 65], [395, 82]);
  const openChain = [[380, 70], [380, 58], [340, 58], [340, 82], [380, 82], [380, 71]];
  openChain.slice(1).forEach((point, index) => line(openChain[index], point));
  loop([[240, 58], [280, 58], [280, 78], [240, 78]], "CUT");
  loop([[280, 58], [320, 58], [320, 38], [280, 38]], "CUT");
  dxf.push(0, "ENDSEC", 0, "EOF");
  await main.getByRole("button", { name: "顶板", exact: true }).click();
  await open.click();
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "轮廓核对.dxf", mimeType: "application/dxf", buffer: Buffer.from(dxf.join("\n") + "\n"),
  });
  await dialog.getByRole("link", { name: "轮廓核对.dxf", exact: true }).waitFor({ timeout: 25000 });
  await dialog.getByText("基准待确认", { exact: true }).waitFor();
  await selectBox([235, 94], [526, 34]);
  await dialog.getByText("已选 1 孔", { exact: true }).waitFor();
  await dialog.getByText("待核对 4 处", { exact: true }).waitFor();
  check(await target.locator('[data-state="review-outline"]').count() === 2
    && await target.locator('[data-state="review-area"]').count() === 2, "闭环及两类不完整区域用虚线定位");
  await save.click();
  await review.getByRole("button", { name: "确认所选并保存 3 孔", exact: true }).waitFor();
  check(await review.getByText("U 157 / V 70 mm", { exact: true }).isVisible()
    && await review.getByText("轮廓端点未闭合", { exact: true }).isVisible()
    && await review.getByText("同一组线弧连成多个闭环", { exact: true }).isVisible(), "同一弹窗显示分叉坐标和未闭合原因");
  const all = review.getByRole("checkbox", { name: "全选可确认轮廓", exact: true });
  await review.getByRole("checkbox", { name: /^纳入长圆孔/ }).first().click();
  check(await all.getAttribute("aria-checked") === "mixed", "取消一个闭环后显示半选");
  await review.getByRole("button", { name: "确认所选并保存 2 孔", exact: true }).waitFor();
  await all.click();
  await review.getByRole("button", { name: "确认所选并保存 3 孔", exact: true }).waitFor();
  await screenshot("engineering-hole-save-review.jpg");
  await review.getByRole("button", { name: "定位轮廓端点未闭合", exact: true }).click();
  await review.waitFor({ state: "hidden" });
  await dialog.getByText("待核对 4 处", { exact: true }).waitFor();
  await button("保存并换板").click();
  await review.getByRole("button", { name: "先保存 1 孔", exact: true }).click();
  await dialog.getByRole("heading", { name: "底板", exact: true }).waitFor();
  await board("顶板");
  await dialog.getByText("已暂存 1 块板 · 1 孔", { exact: true }).waitFor();
  await dialog.getByText("待核对 4 处", { exact: true }).waitFor();
  check(await target.locator('[data-state="staged"]').count() === 1, "暂存正常孔并换板后保留待核对项");
  await save.click();
  await review.getByRole("button", { name: "确认所选并保存 2 孔", exact: true }).click();
  await review.waitFor({ state: "hidden" });
  await dialog.getByText("已暂存 1 块板 · 3 孔", { exact: true }).waitFor();
  await dialog.getByText("待核对 2 处", { exact: true }).waitFor();
  await target.locator('[data-state="staged"]').nth(2).waitFor();
  check(await target.locator('[data-state="staged"]').count() === 3, "确认动作直接暂存两个闭环");
  const saved = await apply(true);
  check(saved.length === 3 && saved.every(hole => hole.type === "slot" && hole.width === 20 && hole.height === 10),
    "批量应用写入就绪孔和确认过的闭环");
  await undo();
  check(!errors.length, errors.join("\n"));
  return { checks, topOpenings: top.length, rearOpenings: 12, reviewedContours: 4, savedSlots: saved.length };
}

// Run against an isolated AE-101 V04 with its right-door DWG and datum already saved.
async page => {
  const url = new URL(page.url());
  const project = url.searchParams.get("cabinetProject");
  const evidence = url.searchParams.get("evidenceDir");
  let checks = 0;
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
    checks++;
  };
  check(url.hostname === "127.0.0.1" && project && url.searchParams.get("frameFixture") === "1",
    "使用隔离验收工程");
  const endpoint = url.origin + "/api/engineering/model-projects/" + project;
  const read = async (suffix = "") => {
    const response = await page.request.get(endpoint + suffix);
    check(response.ok(), "工程接口可读");
    return response.json();
  };
  const before = await read();
  check(before.activeRevision === 4 && before.source.doorHinge === "right" && !before.workingDraft.value.holes.length,
    "从无加工孔的 AE-101 右开门 V04 开始");
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const main = page.getByRole("main", { name: "3D 模型配置", exact: true });
  await main.getByRole("button", { name: "板面开孔", exact: true }).click();
  await main.getByRole("button", { name: "门板", exact: true }).click();
  await main.getByRole("button", { name: "导入孔组", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^导入孔组/ });
  const review = page.getByRole("dialog", { name: "核对本板孔组", exact: true });
  const button = name => dialog.getByRole("button", { name, exact: true });
  await dialog.getByRole("button", { name: /^继续使用固定基准/ }).click();
  const original = dialog.getByRole("link", { name: "AE00.600.800.250.dwg", exact: true });
  const sourceId = (await original.getAttribute("href")).split("/").at(-2);
  const { geometry } = await read("/hole-imports/" + sourceId);
  const source = dialog.getByRole("region", { name: "原图画布", exact: true }).locator(":scope > svg");
  const target = dialog.getByRole("region", { name: "目标板面画布", exact: true }).locator(":scope > svg");
  const outline = id => source.locator('[data-hole-id="' + id + '"]');
  const preview = target.locator('[data-state="new"]');
  const fixed = dialog.getByText("已固定 · 左下 → 左下", { exact: true });
  await fixed.waitFor();
  await button("异形轮廓").click();
  const outer = geometry.holes.find(shape => shape.id === 200);
  const inner = geometry.holes.find(shape => shape.id === 199);
  check(outer.width === 600 && outer.height === 800 && inner.height === 794, "原图有同心内外门框");
  check(await outline(outer.id).getAttribute("data-state") === "frame"
    && await outline(inner.id).getAttribute("data-state") === "frame", "内外门框显示为板框");

  const list = dialog.locator("details.eng-import-candidates");
  await list.locator("summary").click();
  check(await list.getByRole("checkbox", { name: /异形轮廓 (200|201)(\D|$)/ }).count() === 0, "列表排除两条门框");
  await list.locator("summary").click();
  const left = outer.x - outer.width / 2, right = outer.x + outer.width / 2;
  const bottom = outer.y - outer.height / 2, top = outer.y + outer.height / 2;
  const pointsInSource = pairs => source.evaluate((svg, pairs) => pairs.map(([x, y]) => {
    const screen = new DOMPoint(x, -y).matrixTransform(svg.getScreenCTM());
    return [screen.x, screen.y];
  }), pairs);
  async function box(first, last) {
    const [start, end] = await pointsInSource([first, last]);
    await page.mouse.move(...start);
    await page.mouse.down();
    await page.mouse.move(...end, { steps: 12 });
    await page.mouse.up();
  }
  const [edge] = await pointsInSource([[left, outer.y + 120]]);
  await page.mouse.click(...edge);
  check(await dialog.getByText("已选 0 孔", { exact: true }).isVisible() && await preview.count() === 0,
    "单击门框不会选孔");
  await box([left - 4, top + 4], [right + 4, bottom - 4]);
  await dialog.getByText("已选 63 孔", { exact: true }).waitFor();
  check(await preview.count() === 63, "把外框一起框在选区内，仍只得到 63 个开口");
  check(await target.locator('[data-hole-id="200"]').count() === 0, "外框没有进入目标面开孔预览");
  check(await target.locator('rect[data-state="new"][data-hole-id="239"][width="192"][height="138"]').count() === 1,
    "保留 192 × 138 毫米的真实矩形开口");
  check(await target.locator('path[data-state="new"][data-hole-id="238"]').count() === 1, "保留原始异形轮廓");
  const position = await target.locator('[data-state="new"][data-hole-id="238"]').getAttribute("d");
  if (evidence) await page.screenshot({ path: evidence + "/engineering-hole-frame-role.jpg",
    type: "jpeg", quality: 92, animations: "disabled" });

  async function board(name) {
    await dialog.getByRole("combobox", { name: "目标板面", exact: true }).click();
    await page.getByRole("option", { name: new RegExp("^" + name + " · ") }).click();
    await dialog.getByRole("heading", { name, exact: true }).waitFor();
    await dialog.getByText("正在读取固定基准…", { exact: true }).waitFor({ state: "hidden" });
  }
  await board("顶板");
  await list.locator("summary").click();
  const uncertain = list.getByRole("checkbox", { name: "异形轮廓 204 · 用途待确认", exact: true });
  await uncertain.click();
  await button("保存本板开孔").click();
  check(await review.getByText("轮廓接近板框，确认用途。").isVisible()
    && await review.getByRole("button", { name: "作为开口", exact: true }).isVisible(), "单独近板框轮廓可以确认用途");
  await review.getByRole("button", { name: "用作板框", exact: true }).click();
  await review.getByRole("button", { name: "返回图纸", exact: true }).click();
  await review.waitFor({ state: "hidden" });
  check(await uncertain.count() === 0 && await outline(203).getAttribute("data-state") === "frame",
    "手动确认的板框仅保留定位用途");
  await list.locator("summary").click();

  await board("围板左侧");
  const vents = geometry.holes.filter(shape => shape.type === "profile" && shape.contour && !shape.reference
    && shape.width === 50 && shape.height === 10 && shape.x > -1572 && shape.x < -1336);
  check(vents.length === 18, "原图左侧围板含 18 个闭合百叶轮廓");
  await box([Math.min(...vents.map(shape => shape.x - 25)) - 2, Math.max(...vents.map(shape => shape.y + 5)) + 2],
    [Math.max(...vents.map(shape => shape.x + 25)) + 2, Math.min(...vents.map(shape => shape.y - 5)) - 2]);
  await dialog.getByText("已选 18 孔", { exact: true }).waitFor();
  const ventsShown = target.locator('path[data-state="new"][data-hole-id]');
  await ventsShown.last().waitFor();
  check(await ventsShown.count() === 18, "围板左侧的 18 个开口正常预览");
  await button("清空选孔").click();
  await board("门板");
  await fixed.waitFor();
  check(await target.locator('[data-state="new"][data-hole-id="238"]').getAttribute("d") === position,
    "换板回来后固定基准和异形孔坐标一致");

  await button("保存本板开孔").click();
  await review.getByRole("button", { name: "确认所选并保存 63 孔", exact: true }).click();
  await review.waitFor({ state: "hidden" });
  await dialog.getByText("已暂存 1 块板 · 63 孔", { exact: true }).waitFor();
  await dialog.getByRole("button", { name: /^应用全部孔组/ }).click();
  await dialog.waitFor({ state: "hidden" });
  const after = (await read()).workingDraft.value.holes;
  check(after.length === 63 && after.every(hole => hole.face === "door" && hole.sourceId === sourceId),
    "一次应用后只写入 63 个门板开口及原图关联");
  check(after.some(hole => hole.type === "profile" && hole.contour.length === 13), "服务端保留原异形孔的 13 个节点");
  await Promise.all([
    page.waitForResponse(response => response.url() === endpoint + "/draft" && response.ok()),
    main.getByRole("button", { name: /^撤销上次导入/ }).click(),
  ]);
  check(!(await read()).workingDraft.value.holes.length, "验收副本恢复为无加工孔，便于重新框选");
  check(!errors.length, errors.join("\n"));
  return { checks, projected: 63, saved: after.length, fixedDatum: true };
}

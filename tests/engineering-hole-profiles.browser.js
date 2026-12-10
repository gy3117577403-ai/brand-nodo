// Run in an isolated AE-101 right-hinge V04 with the legacy whole-cabinet drawing.
async page => {
  const launch = new URL(page.url());
  const project = launch.searchParams.get("cabinetProject");
  const file = launch.searchParams.get("originalFixture");
  const evidence = launch.searchParams.get("evidenceDir");
  const rightDoorOnly = launch.searchParams.get("rightDoorOnly") === "1";
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  assert(launch.hostname === "127.0.0.1" && project && file && launch.searchParams.get("holeProfileFixture") === "1",
    "使用独立隔离预览");
  const endpoint = launch.origin + "/api/engineering/model-projects/" + project;
  const main = page.getByRole("main", { name: "3D 模型配置", exact: true });
  const dialog = page.getByRole("dialog", { name: /^导入孔组/ });
  const source = dialog.getByRole("region", { name: "原图画布", exact: true }).locator(":scope > svg");
  const target = dialog.getByRole("region", { name: "目标板面画布", exact: true }).locator(":scope > svg");
  const action = name => dialog.getByRole("button", { name, exact: true });
  const button = name => main.getByRole("button", { name, exact: true });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 1655, height: 881 });
  await page.emulateMedia({ reducedMotion: "reduce" });

  async function read(path = "") {
    const response = await page.request.get(endpoint + path);
    assert(response.ok(), "读取隔离工程 " + path);
    return response.json();
  }
  const capture = async name => {
    if (evidence) await page.screenshot({ path: evidence + "/" + name, type: "jpeg", quality: 92, animations: "disabled" });
  };
  const screen = (svg, x, y) => svg.evaluate((node, [u, v]) => {
    const p = new DOMPoint(u, -v).matrixTransform(node.getScreenCTM());
    return { x: p.x, y: p.y };
  }, [x, y]);
  const clickDrawing = async (svg, x, y) => {
    const point = await screen(svg, x, y);
    await page.mouse.click(point.x, point.y);
  };
  async function zoomSource(x, y) {
    await action("原图画布适应画布").click();
    const point = await screen(source, x, y);
    const fitted = await source.getAttribute("viewBox");
    await page.mouse.move(point.x, point.y);
    await page.mouse.wheel(0, -510);
    await source.locator("xpath=self::*[@viewBox!='" + fitted + "']").waitFor();
  }
  async function frame(ids) {
    const box = await source.evaluate((node, ids) => {
      const selected = ids.map(id => node.querySelector('[data-state="candidate"][data-hole-id="' + id + '"]')
        ?.getBoundingClientRect());
      if (selected.some(rect => !rect)) throw new Error("选孔轮廓未显示");
      return { left: Math.min(...selected.map(rect => rect.left)) - 3, right: Math.max(...selected.map(rect => rect.right)) + 3,
        top: Math.min(...selected.map(rect => rect.top)) - 3, bottom: Math.max(...selected.map(rect => rect.bottom)) + 3 };
    }, ids);
    await page.mouse.move(box.left, box.top);
    await page.mouse.down();
    await page.mouse.move(box.right, box.bottom, { steps: 8 });
    await page.mouse.up();
    await dialog.getByText("已选 " + ids.length + " 孔", { exact: true }).waitFor();
  }

  const baseline = await read();
  assert(baseline.activeRevision === 4 && baseline.source.doorHinge === "right"
    && !baseline.workingDraft.value?.holes.length, "从零工艺孔的右开门 V04 开始");
  await button("板面开孔").click();
  await button("门板").click();
  await button("导入孔组").click();
  await dialog.locator('input[type="file"]').setInputFiles(file);
  const original = dialog.getByRole("link", { name: "AE00.600.800.250.dwg", exact: true });
  await original.waitFor({ timeout: 60000 });
  assert((await dialog.boundingBox()).width >= 1240 && (await source.boundingBox()).height >= 460, "大弹窗和原图画布");
  const sourceId = (await original.getAttribute("href")).split("/").at(-2);
  const { geometry } = await read("/hole-imports/" + sourceId);
  assert(geometry.layers.length > 1 && await source.locator("[data-hole-id]").count() === geometry.holes.length
    && await dialog.getByRole("combobox", { name: "图层", exact: true }).count() === 0,
    "多图层原图直接显示全图，弹窗没有图层下拉");
  const circle = geometry.holes.find(shape => shape.type === "circle" && !shape.reference
    && Math.abs(shape.x + 2273.030441) < .02 && Math.abs(shape.y - 1203.963304) < .02);
  assert(circle, "原图上选一个偏心圆孔");
  const origin = { x: -2490.154941, y: 876.963304 };
  const width = 595, leftDistance = circle.x - origin.x, u = width - leftDistance, v = circle.y - origin.y;
  await zoomSource(circle.x, circle.y);
  await frame([circle.id]);
  await dialog.getByText("自动对齐", { exact: true }).waitFor();
  const placedDoor = target.locator('[data-state="new"][data-hole-id="' + circle.id + '"]');
  async function checkDoorPreview(x, referenceX) {
    await placedDoor.waitFor();
    const datum = await target.locator('[data-state="datum"]').evaluate(marker => {
      const box = marker.getBBox();
      return [box.x + box.width / 2, box.y + box.height / 2];
    });
    assert(Math.abs(Number(await placedDoor.getAttribute("cx")) - x) < .001
      && Math.abs(Number(await placedDoor.getAttribute("cy")) + v) < .001
      && Math.abs(datum[0] - referenceX) < .001 && Math.abs(datum[1]) < .001,
      "右开门的目标基点和孔位与选择的方向一致");
  }
  await checkDoorPreview(leftDistance, 0);
  await clickDrawing(target, leftDistance, v);
  const review = dialog.locator(".eng-import-review");
  await review.waitFor();
  const coords = (await review.innerText()).match(/U ([\d.]+) \/ V ([\d.]+)/);
  assert(coords && Math.abs(Number(coords[1]) - u) < .001 && Math.abs(Number(coords[2]) - v) < .001,
    "点孔核对坐标与原图相对板框的实距一致");
  const dialogBounds = await dialog.boundingBox(), applyBounds = await action("应用全部孔组").boundingBox();
  assert(applyBounds.y + applyBounds.height <= dialogBounds.y + dialogBounds.height, "确认按钮在弹窗范围内");
  assert(!(await read()).workingDraft.value?.holes.length, "框选和核对尚未写入草稿");
  const candidates = source.locator('[data-state="candidate"]');
  const ordinaryCount = await candidates.count();
  await action("异形轮廓").click();
  assert(await candidates.count() > ordinaryCount, "异形轮廓开关仍可扩展选孔范围");
  await checkDoorPreview(leftDistance, 0);
  await action("异形轮廓").click();
  await capture("engineering-hole-right-door-left-datum.jpg");

  await action("调整基准").click();
  const flip = action("左右翻转");
  assert(await flip.getAttribute("aria-pressed") === "false", "默认保留原图左右方向");
  await flip.click();
  await dialog.getByText("已左右翻转", { exact: true }).waitFor();
  await checkDoorPreview(width - leftDistance, width);
  await flip.click();
  await dialog.getByText("已左右翻转", { exact: true }).waitFor({ state: "hidden" });
  await checkDoorPreview(leftDistance, 0);
  await action("原图画布适应画布").click();
  await clickDrawing(source, origin.x, origin.y);
  await clickDrawing(target, 550, 40);
  assert(Math.abs(Number(await dialog.getByLabel("横向 U").inputValue()) - 45) < 1.5
    && Math.abs(Number(await dialog.getByLabel("纵向 V").inputValue()) - 40) < 1.5, "可重新点取两边基准");
  await action("恢复自动对齐").click();
  await checkDoorPreview(leftDistance, 0);

  async function archiveDoor() {
    await main.getByText("草稿已暂存", { exact: true }).waitFor();
    await button("保存修订").click();
    const confirm = page.getByRole("dialog", { name: "确认配置变更", exact: true });
    await confirm.getByText("孔位 H1", { exact: true }).waitFor();
    await confirm.getByRole("button", { name: "确认变更并生成", exact: true }).click();
    await main.getByRole("combobox", { name: "工程修订", exact: true }).filter({ hasText: "V05" }).waitFor({ timeout: 180000 });
    const mesh = await read("/previews/5/mesh");
    const door = mesh.faces.find(face => face.id === "door");
    const cut = mesh.parts.find(part => part.id === door.part).holes.find(hole => hole.id === "H1");
    const leftEdge = door.origin[0] + door.width * door.uAxis[0];
    assert(door.uAxis[0] === -1 && cut?.removedVolume > 0 && Math.abs(cut.u - u) < .001
      && Math.abs(cut.v - v) < .001 && Math.abs(cut.worldCenter[0] - leftEdge - leftDistance) < .001,
      "右开门实体切孔的左边距与原图一致");
    return mesh;
  }

  if (rightDoorOnly) {
    await action("保存本板开孔").click();
    await action("应用全部孔组").click();
    await dialog.waitFor({ state: "hidden" });
    await button("门板").getByText("1 孔", { exact: true }).waitFor();
    await archiveDoor();
    assert(!errors.length, errors.join("\n"));
    return { revision: 5, leftDistance, u, v, manualFlipChecked: true };
  }
  await action("保存并换板").click();
  await dialog.getByRole("heading", { name: "顶板", exact: true }).waitFor();
  const view = await source.getAttribute("viewBox");
  await dialog.getByRole("combobox", { name: "目标板面", exact: true }).click();
  await page.getByRole("option", { name: /^围板左侧 ·/ }).click();
  await dialog.getByRole("heading", { name: "围板左侧", exact: true }).waitFor();
  assert(await source.getAttribute("viewBox") === view, "连续换板保留同一份原图与视角");

  const profiles = geometry.holes.filter(shape => shape.type === "profile" && shape.contour && !shape.reference
    && shape.width === 50 && shape.height === 10 && shape.x > -1572 && shape.x < -1336);
  assert(profiles.length === 18, "原图包含 18 个实际闭合轮廓");
  await action("异形轮廓").click();
  await zoomSource(-1457, 1530);
  await frame(profiles.map(profile => profile.id));
  await dialog.getByText("自动对齐", { exact: true }).waitFor();
  const outlined = target.locator('path[data-state="new"][data-hole-id]');
  assert(await outlined.count() === 18, "板面显示 18 个可应用的异形孔");
  const paths = await outlined.evaluateAll(items => items.map(item => item.getAttribute("d")));
  assert(paths.every(path => path.includes(" A ") && path.endsWith(" Z")), "预览保留圆弧与闭合轮廓");
  await clickDrawing(target, profiles[0].x + 1571.442663, profiles[0].y - 873.963304);
  await review.getByText(/定位点.*U 157.45.*V 656/).waitFor();
  assert(await action("保存本板开孔").isDisabled(), "确认贯穿开口前禁止暂存");
  await capture("engineering-hole-profile-left-side.jpg");
  await dialog.getByRole("checkbox", { name: "确认将 18 个异形轮廓作为贯穿开口", exact: true }).check();
  await action("保存本板开孔").click();
  await action("应用全部孔组").click();
  await dialog.waitFor({ state: "hidden" });
  await button("围板左侧").getByText("18 孔", { exact: true }).waitFor();
  await main.getByText("草稿已暂存", { exact: true }).waitFor();
  const after = await read();
  const draft = after.workingDraft.value.holes;
  const side = draft.filter(hole => hole.face === "right" && hole.type === "profile");
  assert(draft.length === 19 && side.length === 18 && side.every((hole, index) =>
    hole.sourceId === sourceId && JSON.stringify(hole.contour) === JSON.stringify(profiles[index].contour)),
    "原始线弧参数在草稿中逐孔保存");
  const mesh = await archiveDoor();
  const part = mesh.parts.find(part => part.id === "wrap");
  const cut = part.holes.filter(hole => hole.face === "right" && hole.type === "profile");
  assert(part.valid && part.solids === 1 && cut.length === 18 && cut.every(hole => hole.removedVolume > 0),
    "围板上有 18 处实际 CAD 贯穿切除");
  await button("出图").click();
  await button("生成本版图纸").click();
  await main.getByText("工程核对版", { exact: true }).waitFor({ timeout: 240000 });
  const archive = await read("/previews/5/drawings");
  const wrapSheet = archive.sheets.find(sheet => sheet.name === "围板展开图");
  assert(archive.state === "ready" && archive.sheets.length === 16 && wrapSheet?.cut, "V05 展开与出图归档");
  await button("围板展开图").click();
  await main.getByRole("region", { name: "图纸画布", exact: true }).locator("img").waitFor();
  assert(!errors.length, errors.join("\n"));
  return { door: [u, v], leftProfiles: side.length, revision: 5, sheets: archive.sheets.length };
}

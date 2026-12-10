// Run against an isolated AE-101 V04 project and its archived DWG recognition.
async page => {
  const url = new URL(page.url());
  const project = url.searchParams.get("cabinetProject");
  const original = url.searchParams.get("originalFixture");
  const replacement = url.searchParams.get("replacementFixture");
  const evidence = url.searchParams.get("evidenceDir");
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  check(url.hostname === "127.0.0.1" && project && original && replacement
    && url.searchParams.get("datumLockFixture") === "1", "使用隔离验收工程");
  const endpoint = "/api/engineering/model-projects/" + project;
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });

  const main = page.getByRole("main", { name: "3D 模型配置", exact: true });
  const dialog = page.getByRole("dialog", { name: /^导入孔组/ });
  const source = dialog.getByRole("region", { name: "原图画布", exact: true }).locator(":scope > svg");
  const target = dialog.getByRole("region", { name: "目标板面画布", exact: true }).locator(":scope > svg");
  const button = name => dialog.getByRole("button", { name, exact: true });
  const fixed = expected => dialog.getByText(expected, { exact: true }).waitFor();
  const preview = id => target.locator('[data-state="new"][data-hole-id="' + id + '"]');
  const axisPoint = canvas => canvas.locator('[data-state="datum"]').evaluate(marker => {
    const box = marker.getBBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  });
  const closeTo = (position, expected) => Math.abs(position - expected) < .001;
  const capture = async name => {
    if (evidence) await page.screenshot({ path: evidence + "/" + name, type: "jpeg", quality: 92, animations: "disabled" });
  };
  const read = async (suffix = "") => {
    const response = await page.request.get(url.origin + endpoint + suffix);
    check(response.ok(), "工程接口可读");
    return response.json();
  };
  const first = await read();
  check(first.activeRevision === 4 && first.source.doorHinge === "right" && !first.workingDraft.value?.holes.length,
    "从无加工孔的 AE-101 右开门 V04 开始");

  async function openTop() {
    await main.getByRole("button", { name: "板面开孔", exact: true }).click();
    await main.getByRole("button", { name: "顶板", exact: true }).click();
    await main.getByRole("button", { name: "导入孔组", exact: true }).click();
  }
  async function switchBoard(name) {
    await dialog.getByRole("combobox", { name: "目标板面", exact: true }).click();
    await page.getByRole("option", { name: new RegExp("^" + name + " · ") }).click();
    await dialog.getByRole("heading", { name, exact: true }).waitFor();
    await dialog.getByText("正在读取固定基准…", { exact: true }).waitFor({ state: "hidden" });
  }
  async function chooseContour(id) {
    const list = dialog.locator("details.eng-import-candidates");
    if (await list.getAttribute("open") === null) await list.locator("summary").click();
    await list.getByRole("checkbox", { name: "圆孔 " + (id + 1), exact: true }).click();
  }
  async function frameTop() {
    const points = await source.evaluate(svg => [[-2490, 2177], [-1904, 1972]].map(([x, y]) => {
      const point = new DOMPoint(x, -y).matrixTransform(svg.getScreenCTM());
      return [point.x, point.y];
    }));
    await page.mouse.move(...points[0]);
    await page.mouse.down();
    await page.mouse.move(...points[1], { steps: 8 });
    await page.mouse.up();
    await button("确认选入孔组").click();
    await dialog.getByText("已选 9 孔", { exact: true }).waitFor();
    await target.locator('[data-state="new"]').last().waitFor();
    check(await target.locator('[data-state="new"]').count() === 9, "框选后直接显示九个顶板开口");
  }
  async function resumeTop() {
    await dialog.getByRole("button", { name: /^继续使用固定基准/ }).click();
    await fixed("已固定 · 右下 → 右下");
  }

  await openTop();
  await dialog.locator('input[type="file"]').setInputFiles(original);
  const drawingLink = dialog.getByRole("link", { name: "AE00.600.800.250.dwg", exact: true });
  await drawingLink.waitFor({ timeout: 20000 });
  await dialog.getByText("正在读取固定基准…", { exact: true }).waitFor({ state: "hidden" });
  const originalId = (await drawingLink.getAttribute("href")).split("/").at(-2);
  const { geometry } = await read("/hole-imports/" + originalId);
  const doorCircle = geometry.holes.find(hole => hole.type === "circle" && !hole.reference
    && Math.abs(hole.x + 2273.030441) < .02 && Math.abs(hole.y - 1203.963304) < .02);
  check(doorCircle, "有原图偏心圆孔供左右方向核对");

  await frameTop();
  await fixed("自动对齐");
  const topSource = await axisPoint(source);
  const topTarget = await axisPoint(target);
  check(closeTo(topSource[0], -1895.324385) && closeTo(topSource[1], -1959.98354)
    && closeTo(topTarget[0], 597) && closeTo(topTarget[1], 0), "原图右下对顶板右下");
  await button("调整基准").click();
  await fixed("自动对齐");
  await button("返回选孔").click();
  await button("固定基准").click();
  await fixed("已固定 · 右下 → 右下");
  check(!await button("调整基准").isEnabled(), "固定后通过解除固定进入基准调整");
  const firstSmall = target.locator('circle[data-state="new"][r="0.75"]').first();
  const before = [await firstSmall.getAttribute("cx"), await firstSmall.getAttribute("cy")];
  await capture("engineering-hole-datum-fixed-top.jpg");

  await chooseContour(doorCircle.id);
  await preview(doorCircle.id).waitFor();
  check(Number(await preview(doorCircle.id).getAttribute("cy")) > 0, "补选至顶板外也沿用固定基准");
  check(JSON.stringify(await axisPoint(target)) === JSON.stringify(topTarget), "固定基点不因补选而偏移");
  await chooseContour(doorCircle.id);
  await preview(doorCircle.id).waitFor({ state: "detached" });

  await switchBoard("门板");
  check(await button("解除固定").count() === 0, "顶板记录不会用于门板");
  await chooseContour(doorCircle.id);
  await fixed("自动对齐");
  const doorDistance = doorCircle.x + 2490.154941;
  check(closeTo(Number(await preview(doorCircle.id).getAttribute("cx")), doorDistance)
    && closeTo((await axisPoint(target))[0], 0), "右开门左下对左下，保留原图方向");
  await button("固定基准").click();
  await fixed("已固定 · 左下 → 左下");
  await button("解除固定").click();
  await button("调整基准").click();
  await button("恢复自动对齐").click();
  await button("调整基准").click();
  await button("左右翻转").click();
  await fixed("已左右翻转");
  check(closeTo(Number(await preview(doorCircle.id).getAttribute("cx")), 595 - doorDistance), "显式翻转才镜像");
  await button("左右翻转").click();
  await button("核对尺寸").click();
  await button("固定基准").click();
  await fixed("已固定 · 左下 → 左下");

  await switchBoard("底板");
  check(await button("解除固定").count() === 0, "底板独立保存");
  await switchBoard("顶板");
  await fixed("已固定 · 右下 → 右下");
  check(JSON.stringify([await firstSmall.getAttribute("cx"), await firstSmall.getAttribute("cy")]) === JSON.stringify(before),
    "换板回来保留原孔位和固定基点");

  await button("关闭孔组导入").click();
  await dialog.waitFor({ state: "hidden" });
  await main.getByRole("button", { name: "导入孔组", exact: true }).click();
  await resumeTop();
  await page.reload();
  await openTop();
  await resumeTop();
  await frameTop();
  check(JSON.stringify([await firstSmall.getAttribute("cx"), await firstSmall.getAttribute("cy")]) === JSON.stringify(before),
    "刷新后恢复原图和固定基准，孔位坐标一致");

  await dialog.locator('input[type="file"]').setInputFiles(replacement);
  await fixed("基准待确认");
  await dialog.getByText("图纸已更换，请核对基准。", { exact: true }).waitFor();
  check(await target.locator('[data-state="datum"]').count() === 0, "新图不套用旧基准");
  await capture("engineering-hole-datum-new-drawing.jpg");
  await button("恢复自动对齐").click();
  await dialog.getByText("基准待确认", { exact: true }).waitFor({ state: "hidden" });
  await button("关闭孔组导入").click();
  await main.getByRole("button", { name: "导入孔组", exact: true }).click();
  await resumeTop();
  await frameTop();
  check(!(await read()).workingDraft.value?.holes.length, "固定基准和选择孔组不写入工程孔位");
  check(!errors.length, errors.join("\n"));
  return { topOpenings: 9, topSource, topTarget, positionsBeforeAndAfter: before, errors };
}

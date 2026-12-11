// Run on a disposable copy of AE-101 right-opening V09. Opening the import dialog initializes its draft.
async page => {
  const launch = new URL(page.url());
  const project = launch.searchParams.get("cabinetProject");
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  assert(launch.hostname === "127.0.0.1" && project && launch.searchParams.get("platePointerFixture") === "1",
    "使用隔离的本机 AE-101 工程验收");
  const endpoint = launch.origin + "/api/engineering/model-projects/" + project;
  const main = page.getByRole("main", { name: "3D 模型配置", exact: true });
  const button = name => main.getByRole("button", { name, exact: true });
  const svg = main.getByRole("img", { name: "二维板面画布", exact: true });
  const panel = main.getByRole("complementary", { name: "手动开孔参数", exact: true });
  const field = name => panel.getByRole("textbox", { name, exact: true });
  const previewDatum = svg.locator('[data-datum-preview="true"]');
  const center = box => [box.x + box.width / 2, box.y + box.height / 2];
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));

  async function readProject() {
    const response = await page.request.get(endpoint);
    assert(response.ok(), "读取 AE-101 工程");
    return response.json();
  }

  function screen(x, y) {
    return svg.evaluate((element, point) => {
      const mapped = new DOMPoint(point.x, -point.y).matrixTransform(element.getScreenCTM());
      return [mapped.x, mapped.y];
    }, { x, y });
  }

  async function drag(from, to, back = false) {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 8 });
    if (back) await page.mouse.move(...from, { steps: 8 });
    await page.mouse.up();
  }

  const before = await readProject();
  assert(before.activeRevision === 9 && before.project.source === "local" && before.source.doorHinge === "right",
    "需要带有补孔的 AE-101 右开门 V09");
  await page.setViewportSize({ width: 1655, height: 881 });
  await button("板面开孔").click();
  await button("手动开孔").click();

  const widthLabel = await svg.getByText("595 mm", { exact: true }).boundingBox();
  const heightLabel = await svg.getByText("824 mm", { exact: true }).boundingBox();
  await drag(center(widthLabel), center(heightLabel));
  assert(await page.evaluate(() => window.getSelection().toString()) === "", "拖过尺寸标注时不得出现浏览器选区");
  const [x, y] = await screen(155, 700);
  await drag([x, y], [x + 30, y + 22], true);
  assert(await field("中心 U").inputValue() === "" && await field("中心 V").inputValue() === "",
    "拖动回到起点不能误设孔心");

  const reads = await svg.evaluate(async element => {
    const getMatrix = element.getScreenCTM;
    const matrix = getMatrix.call(element);
    let reads = 0;
    element.getScreenCTM = () => { reads += 1; return getMatrix.call(element); };
    try {
      for (let i = 0; i < 24; i += 1) {
        const mapped = new DOMPoint(127 + i, -695).matrixTransform(matrix);
        element.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse",
          clientX: mapped.x, clientY: mapped.y }));
      }
      await new Promise(resolve => requestAnimationFrame(resolve));
      return reads;
    } finally {
      delete element.getScreenCTM;
    }
  });
  assert(reads === 1, "同一帧连续 24 次移动只需一次画布坐标转换");
  await page.waitForFunction(() => {
    const ghost = document.querySelector('[data-state="plate-manual-hover"]');
    return ghost && Math.abs(Number(ghost.getAttribute("cx")) - 150) < 2;
  });

  for (const [name, u, v] of [["右上", 595, 824], ["右下", 595, 0], ["左下", 0, 0], ["左上", 0, 824]]) {
    await page.mouse.move(...await screen(u, v));
    await previewDatum.filter({ hasText: name + "角基点" }).waitFor();
  }
  const [left, top] = await screen(0, 824);
  // The short movement crosses the preview's snap radius but stays below the drag threshold.
  await drag([left + 10, top], [left + 14, top]);
  await svg.locator('[data-manual-datum="左上角基点"]:not([data-datum-preview])').waitFor();
  assert(!(await panel.getByRole("button", { name: "添加孔位", exact: true }).isEnabled()), "选基点后等候孔心");

  await field("横向距离（向右）").fill("125");
  await field("纵向距离（向下）").fill("96");
  const radius = field("半径");
  await radius.press("Control+a");
  assert(await radius.evaluate(input => input.selectionStart === 0 && input.selectionEnd === input.value.length),
    "参数输入框支持正常选字");
  await radius.fill("8.75");
  const preview = svg.locator('[data-state="plate-manual-preview"]');
  await panel.getByText("孔心 U 470.00 ／ V 728.00", { exact: true }).waitFor();
  assert(Number(await preview.getAttribute("cx")) === 125 && Number(await preview.getAttribute("r")) === 8.75,
    "锁定的孔心与半径应对应二维预览");
  const evidence = launch.searchParams.get("evidenceDir");
  if (evidence) await page.screenshot({ path: evidence + "/engineering-plate-pointer.jpg", type: "jpeg",
    quality: 92, animations: "disabled" });

  const fitted = await svg.getAttribute("viewBox");
  await button("二维板面画布平移").click();
  const [panX, panY] = await screen(260, 640);
  await drag([panX, panY], [panX + 72, panY + 45]);
  assert(await svg.getAttribute("viewBox") !== fitted, "画布可按手形工具平移");
  await button("适应板面").click();
  assert(await svg.getAttribute("viewBox") === fitted, "复位后回到适应板面");
  const anchor = await screen(300, 640);
  await page.mouse.move(...anchor);
  await page.mouse.wheel(0, -240);
  await page.waitForFunction(original => document.querySelector('svg[aria-label="二维板面画布"]')
    ?.getAttribute("viewBox") !== original, fitted);
  const mapped = await screen(300, 640);
  assert(Math.hypot(mapped[0] - anchor[0], mapped[1] - anchor[1]) < 2, "滚轮应围绕鼠标所在位置缩放");
  assert(await field("横向距离（向右）").inputValue() === "125" && Number(await preview.getAttribute("cx")) === 125,
    "平移和缩放不应改动已定位的孔心");

  await button("适应板面").click();
  await panel.getByRole("button", { name: "选择基点", exact: true }).click();
  const custom = await screen(245, 765);
  await page.mouse.move(...custom);
  await previewDatum.filter({ hasText: "自选基点" }).waitFor();
  await page.mouse.click(...custom);
  await svg.locator('[data-manual-datum="自选基点"]:not([data-datum-preview])').waitFor();
  await panel.getByText("孔心 U 470.00 ／ V 728.00", { exact: true }).waitFor();
  await panel.getByRole("button", { name: "退出手动开孔", exact: true }).click();
  const savedCircle = svg.locator('[data-hole-id="H136"]');
  await savedCircle.click();
  await main.getByRole("complementary", { name: "选中孔位", exact: true }).getByText("H136 · 圆孔", { exact: true }).waitFor();
  await button("批量删除").click();
  const circle = await savedCircle.boundingBox();
  await drag([circle.x - 5, circle.y - 5], [circle.x + circle.width + 5, circle.y + circle.height + 5]);
  await button("删除所选 1 孔").waitFor();
  await button("取消").click();

  assert(JSON.stringify((await readProject()).workingDraft) === JSON.stringify(before.workingDraft),
    "手动定位和取消框选不会写入工程草稿");
  await button("导入孔组").click();
  const dialog = page.getByRole("dialog", { name: "导入孔组 · 门板", exact: true });
  await dialog.getByRole("button", { name: /^(重新核对原图|继续使用固定基准) ·/ }).click();
  const original = dialog.getByRole("region", { name: "原图画布", exact: true });
  const item = original.locator('circle[data-state="candidate"]').first();
  await item.waitFor();
  await dialog.locator('.eng-import-filebar[aria-busy="false"]').waitFor();
  await dialog.getByText("正在读取固定基准…", { exact: true }).waitFor({ state: "hidden" });
  const importDraft = (await readProject()).workingDraft;
  const candidate = await item.boundingBox();
  await drag([candidate.x - 4, candidate.y - 4], [candidate.x + candidate.width + 4, candidate.y + candidate.height + 4]);
  await dialog.getByText(/^已选 [1-9]\d* 孔$/).waitFor();
  await dialog.getByRole("button", { name: "关闭孔组导入", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  const after = await readProject();
  assert(before.activeRevision === after.activeRevision && JSON.stringify(importDraft) === JSON.stringify(after.workingDraft),
    "取消孔组选取不会写入孔位或工程修订");
  assert(errors.length === 0, errors.join(" · "));
  return { passed: 6, pointerSamples: 24, matrixReads: reads };
}

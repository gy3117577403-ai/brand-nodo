// Run with Playwright CLI on a fresh, isolated local AE-101 right-hinge V01.
async page => {
  const launch = new URL(page.url());
  const project = launch.searchParams.get("cabinetProject");
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  assert(launch.hostname === "127.0.0.1" && project, "只在独立本地工程中核对导入");
  const context = await page.context().browser().newContext({
    viewport: { width: 1500, height: 900 }, locale: "zh-CN", reducedMotion: "reduce",
    permissions: ["clipboard-read", "clipboard-write"], acceptDownloads: true,
  });
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", error => errors.push(error.message));
  const path = "/api/engineering/model-projects/" + project;
  const name = value => ({ name: value, exact: true });
  const main = tab.getByRole("main", name("3D 模型配置"));
  const button = title => main.getByRole("button", name(title));
  const plateCount = (plate, count) => button(plate).getByText(count + " 孔", { exact: true });
  const dialog = tab.getByRole("dialog", name("导入孔组 · 门板"));
  const action = title => dialog.getByRole("button", title === "保存本板开孔" ? { name: /^保存本板/ } : name(title));
  const source = dialog.getByRole("region", name("原图画布")).locator("svg").first();
  const target = dialog.getByRole("region", name("目标板面画布")).locator("svg").first();
  const output = launch.searchParams.get("evidenceDir") || "output/playwright";
  const shape = (type, pairs) => [0, type, 100, "AcDbEntity", 8, "CUT", ...pairs];
  const line = (a, b) => shape("LINE", [100, "AcDbLine", 10, a[0], 20, a[1], 30, 0, 11, b[0], 21, b[1], 31, 0]);
  const arc = (x, y, first, last) => shape("ARC", [100, "AcDbCircle", 10, x, 20, y, 30, 0, 40, 5,
    100, "AcDbArc", 50, first, 51, last]);
  const dxf = [
    0, "SECTION", 2, "HEADER", 9, "$ACADVER", 1, "AC1015", 9, "$INSUNITS", 70, 4, 0, "ENDSEC",
    0, "SECTION", 2, "ENTITIES",
    ...shape("CIRCLE", [100, "AcDbCircle", 10, 60, 20, 100, 30, 0, 40, 6]),
    ...line([107, 140], [143, 140]), ...line([143, 140], [143, 160]),
    ...line([143, 160], [107, 160]), ...line([107, 160], [107, 140]),
    ...line([174, 215], [186, 215]), ...arc(186, 220, 270, 90), ...line([186, 225], [174, 225]), ...arc(174, 220, 90, 270),
    0, "ENDSEC", 0, "EOF", "",
  ].join("\n");

  async function read(endpoint = "") {
    const response = await tab.request.get(launch.origin + path + endpoint);
    assert(response.ok(), endpoint + " " + response.status());
    return response.json();
  }

  async function capture(file) {
    await tab.screenshot({ path: output + "/" + file, type: "jpeg", quality: 91, animations: "disabled" });
  }

  async function openPanel() {
    await button("板面开孔").click();
    await button("门板").click();
    await button("导入孔组").waitFor();
    assert(await button("新增孔位").count() === 0, "只提供从孔组导入新增");
    assert(await main.getByRole("heading", name("孔位明细")).count() === 0, "板面孔数代替孔位明细列表");
  }

  async function uploadDrawing() {
    await button("导入孔组").click();
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "门板开孔.dxf", mimeType: "application/dxf", buffer: Buffer.from(dxf),
    });
    await source.waitFor({ timeout: 90000 });
    await source.locator('[data-state="candidate"]').first().waitFor();
    const view = await source.locator("image").first().getAttribute("href");
    const response = await tab.request.get(new URL(view, launch.origin).href);
    assert(response.ok() && response.headers()["content-type"].includes("image/svg+xml"), "矢量原图可读取");
  }

  async function boxSelect(count) {
    const frame = await source.evaluate(svg => {
      const visible = [...svg.querySelectorAll('[data-state="candidate"]')].map(element => element.getBoundingClientRect());
      return { left: Math.min(...visible.map(rect => rect.left)) - 5, right: Math.max(...visible.map(rect => rect.right)) + 5,
        top: Math.min(...visible.map(rect => rect.top)) - 5, bottom: Math.max(...visible.map(rect => rect.bottom)) + 5 };
    });
    await tab.mouse.move(frame.left, frame.top);
    await tab.mouse.down();
    await tab.mouse.move(frame.right, frame.bottom, { steps: 8 });
    await tab.mouse.up();
    await dialog.getByText("已选 " + count + " 孔", { exact: true }).waitFor();
    await action("调整基准").click();
  }

  async function targetAt(u, v) {
    await dialog.getByLabel("横向 U").fill(String(u));
    await dialog.getByLabel("纵向 V").fill(String(v));
  }

  async function goodPosition() {
    await targetAt(300, 100);
    await dialog.getByRole("combobox", name("旋转")).click();
    await tab.getByRole("option", name("90°")).click();
    await action("核对尺寸").click();
  }

  try {
    await tab.goto(launch.href);
    const base = await read();
    assert(base.project.source === "local" && base.source.doorHinge === "right" && base.activeRevision === 1,
      "验收使用右开门 V01");
    await openPanel();
    await uploadDrawing();
    await boxSelect(3);
    await action("使用图纸原点").click();
    await targetAt(1200, 700);
    await action("核对尺寸").click();
    const outside = dialog.getByRole("button", { name: /跨边或板外 3 孔/ });
    await outside.waitFor();
    assert(await action("保存本板开孔").isEnabled(), "提示板外轮廓并保留原图定位选择");
    await outside.click();
    await goodPosition();
    await outside.waitFor({ state: "hidden" });
    await dialog.getByText("本板可保存 3 孔", { exact: false }).waitFor();
    assert(await target.locator('[data-state="new"]').count() === 3, "右开门图上显示三个放置孔");
    await capture("engineering-hole-group-review.jpg");
    await action("保存本板开孔").click();
    await action("应用全部孔组").click();
    await plateCount("门板", 3).waitFor();
    await plateCount("安装板", 0).waitFor();
    await button("撤销上次导入（3 孔）").waitFor();
    await tab.getByText("草稿已暂存", { exact: true }).waitFor();
    await tab.reload();
    await openPanel();
    await button("撤销上次导入（3 孔）").click();
    await plateCount("门板", 0).waitFor();
    await button("保存修订").click();
    await main.getByText("配置未变更，沿用 V01。", { exact: true }).waitFor();
    assert((await read()).previews.length === 1, "整组撤销后无新修订");

    await button("导入孔组").click();
    await tab.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 500;
      canvas.height = 350;
      const context = canvas.getContext("2d");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, 500, 350);
      context.fillStyle = "#000";
      for (const x of [135, 340]) {
        context.beginPath();
        context.arc(x, 175, 28, 0, 2 * Math.PI);
        context.fill();
      }
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    });
    await tab.keyboard.press("Control+v");
    await dialog.getByRole("link", name("剪贴板截图.png")).waitFor({ timeout: 90000 });
    await boxSelect(2);
    assert(await dialog.getByLabel("两点实距（毫米）").isDisabled(), "须先点两个标定点");
    const centers = await source.evaluate(svg => [...svg.querySelectorAll('[data-state="selected"]')].map(element => {
      const rectangle = element.getBoundingClientRect();
      return { x: rectangle.left + rectangle.width / 2, y: rectangle.top + rectangle.height / 2 };
    }));
    await tab.mouse.click(centers[0].x, centers[0].y);
    await tab.mouse.click(centers[1].x, centers[1].y);
    await dialog.getByLabel("两点实距（毫米）").fill("41");
    await tab.mouse.click(centers[0].x, centers[0].y);
    await targetAt(150, 180);
    await action("核对尺寸").click();
    assert(await target.locator('[data-state="new"]').count() === 2, "粘贴图按 41 mm 校准后放置两个孔");
    await capture("engineering-hole-group-calibration.jpg");
    await action("关闭孔组导入").click();

    await uploadDrawing();
    await boxSelect(3);
    await action("使用图纸原点").click();
    await goodPosition();
    await action("保存本板开孔").click();
    await action("应用全部孔组").click();
    await button("保存修订").click();
    const review = tab.getByRole("dialog", name("确认配置变更"));
    await review.getByText("孔位 H1", { exact: true }).waitFor();
    await review.getByText("孔位 H2", { exact: true }).waitFor();
    await review.getByText("孔位 H3", { exact: true }).waitFor();
    await review.getByRole("button", name("确认变更并生成")).click();
    await main.getByRole("combobox", name("工程修订")).filter({ hasText: "V02" }).waitFor({ timeout: 180000 });
    await main.getByRole("status").filter({ hasText: "已归档" }).waitFor({ timeout: 180000 });
    const saved = await read();
    assert(saved.activeRevision === 2 && saved.previews.length === 2, "生成了独立 V02");
    const preview = saved.previews[0];
    assert(preview.holes.length === 3 && preview.holes.every(hole => hole.sourceId), "归档修订保留导入原图关联");
    const mesh = await read("/previews/2/mesh");
    const door = mesh.faces.find(face => face.id === "door");
    const part = mesh.parts.find(item => item.id === door.part);
    const volume = part.holes.reduce((sum, hole) => sum + hole.removedVolume, 0);
    assert(door.uAxis[0] === -1 && part.holes.length === 3 && part.holes.every(hole => hole.removedVolume > 0),
      "实体右门板按右开门坐标切去三个贯穿孔");
    const expected = [[400, 160], [450, 225], [520, 280]];
    assert(expected.every(([u, v]) => part.holes.some(hole => hole.u === u && hole.v === v)),
      "旋转后孔心与实体取点一致");
    const baseline = await read("/previews/1/mesh");
    assert(!baseline.parts.find(item => item.id === door.part).holes?.length, "V01 原门板保留");

    await openPanel();
    await plateCount("门板", 3).waitFor();
    const downloaded = tab.waitForEvent("download");
    await main.getByRole("link", name("导入原图")).click();
    assert((await downloaded).suggestedFilename() === "门板开孔.dxf", "原图可从归档板面回查");
    await uploadDrawing();
    await boxSelect(3);
    await action("使用图纸原点").click();
    await goodPosition();
    assert(await target.locator('[data-state="existing"]').count() === 3 && await action("保存本板开孔").isDisabled(),
      "重复导入全部识别为已存在");
    await action("关闭孔组导入").click();
    await button("保存修订").click();
    await main.getByText("配置未变更，沿用 V02。", { exact: true }).waitFor();
    await button("工程出图").click();
    await button("取量").click();
    await button("生成本版取量").click();
    await main.getByRole("table", name("板料展开明细")).waitFor({ timeout: 180000 });
    const takeoff = await read("/previews/2/takeoff");
    assert(takeoff.state === "ready" && takeoff.result.sheet.mirrored, "V02 同源板料和喷涂取量已归档");
    await main.getByRole("row").filter({ hasText: "门板" }).click();
    await capture("engineering-hole-group-takeoff.jpg");
    assert(errors.length === 0, errors.join("\n"));
    return { revision: saved.activeRevision, cutHoles: part.holes.length, removedMm3: volume,
      sheetRows: takeoff.result.sheet.rows.length, errors: errors.length };
  } finally {
    await context.close();
  }
}

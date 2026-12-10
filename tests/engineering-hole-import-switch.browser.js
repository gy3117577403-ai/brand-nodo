// Run in a copy of the right-hinge AE-101 V04 preview before adding any holes.
async page => {
  const launch = new URL(page.url());
  const project = launch.searchParams.get("cabinetProject");
  const originalFile = launch.searchParams.get("originalFixture");
  const output = launch.searchParams.get("evidenceDir");
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  assert(launch.hostname === "127.0.0.1" && project && originalFile
    && launch.searchParams.get("holeSwitchFixture") === "1", "使用独立隔离预览");

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const requestPath = "/api/engineering/model-projects/" + project;
  const main = page.getByRole("main", { name: "3D 模型配置", exact: true });
  const dialog = page.getByRole("dialog", { name: /^导入孔组/ });
  const original = dialog.getByRole("region", { name: "原图画布", exact: true });
  const target = dialog.getByRole("region", { name: "目标板面画布", exact: true });
  const svg = original.locator(":scope > svg");
  const action = name => dialog.getByRole("button", { name, exact: true });
  const board = dialog.getByRole("combobox", { name: "目标板面", exact: true });
  const errors = [];
  const posted = [];
  const batches = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (request.method() !== "POST") return;
    const path = new URL(request.url()).pathname;
    if (path === requestPath + "/hole-imports") posted.push(request.postDataJSON());
    if (path === requestPath + "/hole-imports/apply") batches.push(request.postDataJSON());
  });

  async function configuration() {
    const response = await page.request.get(launch.origin + requestPath);
    assert(response.ok(), "读取隔离工程");
    return response.json();
  }

  async function selectBoard(name) {
    await board.click();
    await page.getByRole("option", { name: new RegExp("^" + name + " · ") }).click();
    await dialog.getByRole("heading", { name, exact: true }).waitFor();
  }

  async function capture(file) {
    if (output) await page.screenshot({ path: output + "/" + file, type: "jpeg", quality: 92, animations: "disabled" });
  }

  async function viewBox() {
    return (await svg.getAttribute("viewBox")).split(" ").map(Number);
  }

  async function align(u, v) {
    await action("使用图纸原点").click();
    await dialog.getByLabel("横向 U").fill(String(u));
    await dialog.getByLabel("纵向 V").fill(String(v));
  }

  const baseline = await configuration();
  assert(baseline.activeRevision === 4 && baseline.source.doorHinge === "right"
    && !baseline.workingDraft.value?.holes.length, "从零工艺孔的右开门 V04 验证");
  await main.getByRole("button", { name: "板面开孔", exact: true }).click();
  await main.getByRole("button", { name: "门板", exact: true }).click();
  await main.getByRole("button", { name: "导入孔组", exact: true }).click();
  await dialog.locator('input[type="file"]').setInputFiles(originalFile);
  await original.locator("image").waitFor({ timeout: 60000 });
  await original.getByText("100%", { exact: true }).waitFor();
  const fitted = await viewBox();
  await action("原图画布放大").click();
  await original.getByText("150%", { exact: true }).waitFor();
  assert((await viewBox())[2] < fitted[2], "放大按钮改变图纸比例");
  await action("原图画布缩小").click();
  await original.getByText("100%", { exact: true }).waitFor();
  assert((await viewBox())[2] === fitted[2], "缩小按钮恢复图纸比例");

  const frame = await svg.boundingBox();
  const pointer = { x: Math.round(frame.x + frame.width * .68), y: Math.round(frame.y + frame.height * .38) };
  const cadPoint = point => svg.evaluate((element, p) => {
    const result = new DOMPoint(p.x, p.y).matrixTransform(element.getScreenCTM().inverse());
    return { x: result.x, y: result.y };
  }, point);
  const beforeZoom = await cadPoint(pointer);
  const fittedBox = await svg.getAttribute("viewBox");
  await page.mouse.move(pointer.x, pointer.y);
  await page.mouse.wheel(0, -230);
  await svg.locator("xpath=self::*[@viewBox!='" + fittedBox + "']").waitFor();
  const afterZoom = await cadPoint(pointer);
  const drift = Math.hypot(beforeZoom.x - afterZoom.x, beforeZoom.y - afterZoom.y);
  assert(drift < .02, "滚轮缩放固定指针处的 CAD 点，偏差 " + drift);

  await action("原图画布平移").click();
  const beforePan = await viewBox();
  await page.mouse.move(pointer.x, pointer.y);
  await page.mouse.down();
  await page.mouse.move(pointer.x - 58, pointer.y + 34, { steps: 5 });
  await page.mouse.up();
  const afterPan = await viewBox();
  assert(beforePan[0] !== afterPan[0] && beforePan[1] !== afterPan[1] && beforePan[2] === afterPan[2],
    "平移只移动画布位置");
  await dialog.getByText("已选 0 孔", { exact: true }).waitFor();
  await selectBoard("安装板");
  assert((await viewBox()).join() === afterPan.join(), "换板保留原图视角");
  await selectBoard("门板");
  await action("原图画布适应画布").click();
  await original.getByText("100%", { exact: true }).waitFor();
  assert((await viewBox()).join() === fitted.join(), "适应画布同时复位平移");

  const circle = (x, y, radius) =>
    [0, "CIRCLE", 100, "AcDbEntity", 8, "CUT", 100, "AcDbCircle", 10, x, 20, y, 30, 0, 40, radius];
  const dxf = [
    0, "SECTION", 2, "HEADER", 9, "$ACADVER", 1, "AC1015", 9, "$INSUNITS", 70, 4, 0, "ENDSEC",
    0, "SECTION", 2, "ENTITIES", ...circle(60, 100, 6), ...circle(180, 180, 8), 0, "ENDSEC", 0, "EOF", "",
  ].join("\n");
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "门板与顶板孔组.dxf", mimeType: "application/dxf", buffer: Buffer.from(dxf),
  });
  const sourceLink = dialog.getByRole("link", { name: "门板与顶板孔组.dxf", exact: true });
  await sourceLink.waitFor({ timeout: 60000 });
  const attachment = await sourceLink.getAttribute("href");
  const beforeBatch = (await configuration()).workingDraft.version;
  const candidate = svg.locator('[data-state="candidate"]').first();
  const first = await candidate.boundingBox();
  await page.mouse.move(first.x - 7, first.y - 7);
  await page.mouse.down();
  await page.mouse.move(first.x + first.width + 7, first.y + first.height + 7, { steps: 8 });
  await page.mouse.up();
  await dialog.getByText("已选 1 孔", { exact: true }).waitFor();
  await action("调整基准").click();
  await align(120, 120);

  await selectBoard("安装板");
  await dialog.getByText("已选 0 孔", { exact: true }).waitFor();
  await selectBoard("门板");
  assert(await dialog.getByLabel("横向 U").getAttribute("value") === "120", "返回门板时保留本面未应用的对齐参数");
  await action("核对尺寸").click();
  await target.locator('[data-state="new"]').waitFor();
  await action("保存并换板").click();
  await dialog.getByRole("heading", { name: "顶板", exact: true }).waitFor();
  await dialog.getByText("门板已暂存 1 孔。", { exact: true }).waitFor();
  await dialog.getByText("已选 0 孔", { exact: true }).waitFor();
  assert(await sourceLink.getAttribute("href") === attachment, "自动切换到顶板时保留同一份原图");
  assert(!(await configuration()).workingDraft.value.holes.length && !batches.length, "保存并换板只暂存本板");

  const second = await svg.locator('[data-state="candidate"]').last().boundingBox();
  await page.mouse.click(second.x + second.width / 2, second.y + second.height / 2);
  await dialog.getByText("已选 1 孔", { exact: true }).waitFor();
  await action("调整基准").click();
  await align(155, 15);
  await action("核对尺寸").click();
  await target.locator('[data-state="new"]').waitFor();
  assert(await action("应用全部孔组").isDisabled(), "保留清晰的未暂存状态");
  await action("保存本板开孔").click();
  await dialog.getByText("已暂存 2 块板 · 2 孔", { exact: true }).waitFor();
  await selectBoard("门板");
  await target.locator('[data-state="staged"]').waitFor();
  assert((await configuration()).workingDraft.version === beforeBatch && batches.length === 0, "切回门板可核对暂存，草稿仍未写孔");
  await capture("engineering-hole-batch-ready.jpg");
  await page.keyboard.press("Control+Enter");
  await dialog.waitFor({ state: "hidden" });
  await main.getByText("草稿已暂存", { exact: true }).waitFor();

  const saved = await configuration();
  const [firstHole, secondHole] = saved.workingDraft.value.holes;
  assert(firstHole.face === "door" && secondHole.face === "top" && saved.workingDraft.value.holes.length === 2,
    "两块板分别保存一孔");
  assert(firstHole.sourceId === secondHole.sourceId && attachment.includes(firstHole.sourceId)
    && firstHole.u !== secondHole.u, "同原图关联各自的板面孔");
  assert(posted.length === 2 && posted.every(item => item.content)
    && batches.length === 1 && batches[0].holes.length === 2 && batches[0].draftVersion === beforeBatch
    && saved.workingDraft.version === beforeBatch + 1,
    "两板共用一次 DXF 解析，快捷键只提交一次批量请求");
  await page.reload();
  await main.getByRole("button", { name: "板面开孔", exact: true }).click();
  for (const name of ["门板", "顶板"]) {
    await main.getByRole("button", { name, exact: true }).getByText("1 孔", { exact: true }).waitFor();
  }
  await main.getByRole("button", { name: "撤销上次导入（2 孔）", exact: true }).click();
  await main.getByText("草稿已暂存", { exact: true }).waitFor();
  assert(!(await configuration()).workingDraft.value.holes.length, "撤销一次移除两个板面的本批孔位");
  assert(!errors.length, errors.join("\n"));
  return { boards: [firstHole.face, secondHole.face], savedHoles: 2, submissions: batches.length, undoPassed: true, errors };
}

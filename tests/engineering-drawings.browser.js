// Run against an isolated cabinet preview with AE-101 V02/V03 and the standard AE-202 prepared.
async page => {
  const launch = new URL(page.url());
  const standard = launch.searchParams.get("standardCabinet");
  const project = launch.searchParams.get("cabinetProject");
  const runChange = launch.searchParams.get("drawingVersionsFixture") === "1";
  const root = page.locator("#engineering-workspace");
  const button = name => root.getByRole("button", { name, exact: true });
  const assert = (value, reason) => { if (!value) throw new Error(reason); };
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));

  async function capture(filename) {
    const output = launch.searchParams.get("evidenceDir");
    if (output) await page.screenshot({ path: output + "/" + filename, type: "jpeg", quality: 92, animations: "disabled" });
  }

  function versionRow(revision) {
    const name = new RegExp("^V" + String(revision).padStart(2, "0") + "\\b");
    return page.getByRole("dialog", { name: "图纸与版本", exact: true }).getByRole("button", { name });
  }

  async function selectRevision(revision) {
    await button("图纸与版本").click();
    await versionRow(revision).click();
    await button("图纸与版本").getByText("V" + String(revision).padStart(2, "0"), { exact: true }).waitFor();
  }

  async function archivedModel(revision) {
    const model = root.getByRole("region", { name: "本版三维", exact: true });
    const viewport = model.locator('[aria-label*=" V0' + revision + ' 三维视口"]');
    await viewport.locator("canvas").first().waitFor({ timeout: 15000 });
    assert(await model.getByRole("button", { name: "复位视角" }).isEnabled(), "读取对应修订的真实三维");
  }

  async function loaded(name) {
    const canvas = root.getByRole("region", { name: "图纸画布", exact: true });
    const image = canvas.getByRole("img", { name, exact: true });
    await image.waitFor({ timeout: 15000 });
    assert(await image.evaluate(node => {
      const image = node.getBoundingClientRect();
      const canvas = node.closest(".eng-draw-canvas").getBoundingClientRect();
      return node.naturalWidth > 0 && image.height > 100 && image.top >= canvas.top && image.bottom <= canvas.bottom;
    }), "适应窗口显示整张矢量图，下沿完整");
  }

  async function data(id, revision, kind = "drawings") {
    const result = await page.request.get(new URL("/api/engineering/model-projects/" + id
      + "/previews/" + revision + "/" + kind, launch).toString());
    assert(result.ok(), "当前账号可读取对应修订");
    return result.json();
  }

  async function asset(url) {
    const response = await page.request.get(new URL(url, launch).toString());
    assert(response.ok(), "可以读取本版归档文件");
    return { bytes: await response.body(), name: decodeURIComponent(response.headers()["content-disposition"] || "") };
  }

  const generate = button("生成本版图纸");
  await page.setViewportSize({ width: 1600, height: 900 });
  await root.getByRole("heading", { name: "工程出图", exact: true }).waitFor();
  const first = await data(project, 3);
  if (first.state === "idle") await generate.click();
  if (first.state === "failed") await button("重试出图").click();
  await button("图纸与版本").waitFor();
  if (runChange) {
    assert(launch.hostname === "127.0.0.1" && project && standard && first.state === "ready", "改孔验收需要隔离库和已有 V03");
    await selectRevision(3);
  }
  await Promise.race([
    root.getByText("工程核对版", { exact: true }).waitFor({ timeout: 240000 }),
    root.getByRole("heading", { name: "本版出图未完成", exact: true }).waitFor({ timeout: 240000 })
      .then(() => { throw new Error("CAD 出图状态失败"); }),
  ]);
  const current = await data(project, 3);
  assert(current.state === "ready" && current.sheets.length === 16, "V03 归档老版整套图纸");
  assert(current.downloads.map(item => item.name).join("/") === "图纸包/整柜三维/零件清单/孔位表", "整套图包、三维和明细可取件");
  await loaded(current.sheets[0].name);

  const assembly = current.sheets[0];
  const lines = root.getByRole("switch", { name: "显示隐藏线", exact: true });
  if (assembly.hiddenPreview) {
    assert(await lines.getAttribute("aria-checked") === "false", "总装默认隐藏对面孔投影");
    await button("放大图纸").click();
    await lines.click();
    await root.getByRole("img", { name: assembly.name + "（含隐藏线）", exact: true }).waitFor();
    await root.getByText("125%", { exact: true }).waitFor();
    await lines.click();
    await button("适应窗口").click();
    await loaded(assembly.name);
  } else assert(await lines.count() === 0, "无隐藏线预览的旧图包不提供空开关");
  for (const [name, url] of [["下载当前 DWG", assembly.dwg], ["下载整包 ZIP", current.downloads[0].url]]) {
    const [saved] = await Promise.all([page.waitForEvent("download"), button(name).click()]);
    const response = await page.request.get(new URL(url, launch).toString());
    const stream = await saved.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    assert(response.ok() && chunks.length && Buffer.concat(chunks).equals(await response.body()), name + " 与同版归档一致");
    assert(saved.suggestedFilename().includes("_V03_"), "下载文件名含当前版号");
    await button("关闭下载提示").click();
  }

  await button("门板展开图").click();
  assert(await lines.count() === 0, "展开图不显示总装图开关");
  await loaded("门板展开图");
  await button("放大图纸").click();
  await root.getByText("125%", { exact: true }).waitFor();
  await button("本版三维").click();
  await archivedModel(3);
  await button("本版图纸").click();
  await root.getByText("125%", { exact: true }).waitFor();
  await root.getByRole("img", { name: "门板展开图", exact: true }).waitFor();
  await button("适应窗口").click();
  await root.getByText("100%", { exact: true }).waitFor();
  await loaded("门板展开图");

  await button("更多下载").click();
  const cutting = page.getByRole("link", { name: "当前切割轮廓 DXF", exact: true });
  const [download] = await Promise.all([page.waitForEvent("download"), cutting.click()]);
  assert(/^AE-101.*_V03_.*门板展开图.*\.dxf$/u.test(download.suggestedFilename()), "下载文件名含工程、V03 和图名");
  const door = current.sheets.find(sheet => sheet.name === "门板展开图");
  const result = await page.request.get(new URL(door.cut, launch).toString());
  assert(result.ok() && (await result.text()).includes("$INSUNITS"), "切割文件为 CAD 矢量资料");

  const oldPackage = await asset(current.downloads[0].url);
  const oldDoorFile = await asset(door.cut);
  await button("本版三维").click();
  await selectRevision(2);
  await archivedModel(2);
  await button("本版图纸").click();
  await root.getByRole("heading", { name: "本版未归档图包", exact: true }).waitFor();
  assert(await generate.count() === 0, "V02 可回查历史，无新出图入口");
  assert(await button("下载当前 DWG").count() === 0 && await button("下载整包 ZIP").count() === 0,
    "未归档图包不会显示其他修订的下载");
  const prior = await data(project, 2, "mesh");
  assert(prior.parts.find(part => part.id === "door").holes.length === 3, "V02 实体保留三个原孔");
  await button("查看已归档展开").click();
  await root.getByRole("table", { name: "板料展开明细", exact: true }).waitFor();
  await root.getByRole("row").filter({ hasText: "门板" }).click();
  await root.getByRole("img", { name: "门板的同版展开图", exact: true }).waitFor();
  await button("图纸与版本").click();
  await versionRow(2).getByText("仅有展开与取量", { exact: true }).waitFor();
  await capture("engineering-drawing-versions-v02.jpg");
  await versionRow(3).click();
  const historicalMeasurements = root.getByRole("table", { name: "板料展开明细", exact: true });
  await historicalMeasurements.waitFor();
  await historicalMeasurements.getByRole("row").filter({ hasText: "门板" }).click();
  const flat = root.getByRole("img", { name: "门板的同版展开图", exact: true });
  await flat.waitFor();
  assert((await flat.first().getAttribute("src")).includes("/previews/3/takeoff/"), "切换修订时取量视图保持且更换为 V03");

  await button("本版图纸").click();
  await root.getByText("工程核对版", { exact: true }).waitFor();
  await loaded("门板展开图");

  await button("基础原图").click();
  assert(current.base.sheets.length === 14 && current.base.dimensions.width === 380, "AE-101 可单独对照标准规格原图");
  await loaded(current.base.sheets[0].name);

  let newSheets = 0;
  if (runChange) {
    const baseline = await data(project, 3, "mesh");
    assert(baseline.parts.find(part => part.id === "door").holes.map(hole => hole.id).join() === "H1", "隔离 V03 门板有一孔");
    const endpoint = new URL("/api/engineering/model-projects/" + project, launch).toString();
    const configuration = await (await page.request.get(endpoint)).json();
    assert(configuration.project.source === "local" && configuration.source.doorHinge === "right"
      && [3, 4].includes(configuration.activeRevision), "从 AE-101 右开门隔离工程验证新版本");
    if (configuration.activeRevision === 3) {
      await button("板面开孔").click();
      await button("门板").click();
      if (!configuration.workingDraft.value || configuration.workingDraft.value.holes.some(hole => hole.id === "H1")) {
        await root.getByRole("region", { name: "二维板面画布", exact: true }).locator('[data-hole-id="H1"]').click();
        await button("删除此孔").click();
      }
      await button("保存修订").click();
      const confirmation = page.getByRole("dialog", { name: "确认配置变更", exact: true });
      await confirmation.getByText("孔位 H1", { exact: true }).waitFor();
      await confirmation.getByRole("button", { name: "确认变更并生成", exact: true }).click();
      await root.getByRole("combobox", { name: "工程修订", exact: true }).filter({ hasText: "V04" })
        .waitFor({ timeout: 180000 });
      await button("工程出图").click();
    } else {
      await selectRevision(4);
    }
    await button("本版图纸").click();
    const next = await data(project, 4, "mesh");
    const newDoor = next.parts.find(part => part.id === "door");
    const previousDoor = baseline.parts.find(part => part.id === "door");
    assert(newDoor && newDoor.valid && newDoor.solids === 1 && !newDoor.holes?.length
      && Math.abs(newDoor.volume - previousDoor.volume - previousDoor.holes[0].removedVolume) < .05, "V04 门板实体已补回 H1");
    const second = await data(project, 4);
    if (second.state === "idle") await generate.click();
    if (second.state === "failed") await button("重试出图").click();
    await root.getByText("工程核对版", { exact: true }).waitFor({ timeout: 240000 });
    const generated = await data(project, 4);
    assert(generated.state === "ready" && generated.versions.find(item => item.revision === 4).archivedAt, "新图包和归档时间已保存");
    newSheets = generated.sheets.length;
    const newFlat = generated.sheets.find(sheet => sheet.name === door.name);
    const newCut = await asset(newFlat.cut);
    assert(newCut.name.includes("_V04_") && !newCut.bytes.equals(oldDoorFile.bytes), "V04 下载带版号且切割文件反映改孔");
    const oldHoles = await asset(current.downloads.find(item => item.name === "孔位表").url);
    const newHoles = await asset(generated.downloads.find(item => item.name === "孔位表").url);
    assert(oldHoles.bytes.toString().includes("H1") && !newHoles.bytes.toString().includes("H1"), "图包孔位表反映删孔");
    assert((await asset(current.downloads[0].url)).bytes.equals(oldPackage.bytes)
      && (await asset(door.cut)).bytes.equals(oldDoorFile.bytes), "V03 整包与切割件仍逐字节一致");
    await button("取量").click();
    const measurements = await data(project, 4, "takeoff");
    if (measurements.state === "idle") await button("生成本版取量").click();
    if (measurements.state === "failed") await button("重试取量").click();
    await root.getByRole("table", { name: "板料展开明细", exact: true }).waitFor({ timeout: 180000 });
    assert((await data(project, 4, "takeoff")).result.sheet.rows.find(item => item.key === "door").imageUrl
      .includes("/previews/4/takeoff/"), "改孔后的取量归档在 V04");
    await button("本版图纸").click();
    await button("门板展开图").click();
    await loaded("门板展开图");
    await button("图纸与版本").click();
    await versionRow(4).getByText(/图包已归档/).waitFor();
    await capture("engineering-drawing-versions-v04.jpg");
    await versionRow(4).click();
  }

  const standardUrl = new URL(launch);
  standardUrl.searchParams.set("cabinetProject", standard);
  await page.goto(standardUrl.toString());
  await root.getByText("复用基础原图", { exact: true }).waitFor();
  const reference = await data(standard, 1);
  assert(reference.state === "reference" && reference.sheets.length === 15, "AE-202 完全匹配时复用 15 张基础原图");
  assert(reference.sheets[0].key === "basis_01" && !reference.canGenerate, "标准工程没有运行新出图任务");
  await loaded(reference.sheets[0].name);
  const original = await asset(reference.sheets[0].dwg);
  assert(original.name.startsWith("attachment; filename*=UTF-8''AE-202") && original.name.includes("_V01_基础原图_")
    && /^AC10[0-9]{2}$/.test(original.bytes.toString("ascii", 0, 6)), "AE-202 下载原生原图且文件名显示当前修订");
  await button("图纸与版本").click();
  await versionRow(1).getByText("复用基础原图 · 15 张", { exact: true }).waitFor();
  await capture("engineering-drawing-versions-ae202.jpg");
  await versionRow(1).click();
  await button("基础原图").click();
  await loaded(reference.sheets[0].name);
  assert(errors.length === 0, "页面无应用异常 " + errors.join("、"));
  return { archivedSheets: current.sheets.length, earlierDoorHoles: 3, newSheets, referenceSheets: reference.sheets.length, errors };
}

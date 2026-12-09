// Run against the cabinet drawing preview with V02/V03 and the standard AE-202 prepared.
async page => {
  const launch = new URL(page.url());
  const standard = launch.searchParams.get("standardCabinet");
  const project = launch.searchParams.get("cabinetProject");
  const root = page.locator("#engineering-workspace");
  const button = name => root.getByRole("button", { name, exact: true });
  const assert = (value, reason) => { if (!value) throw new Error(reason); };
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));

  async function capture(filename) {
    if (launch.searchParams.get("drawingFixture") === "1" ||
        (launch.searchParams.get("paperFixture") === "1" && filename.startsWith("engineering-draw-a4"))) {
      await page.screenshot({ path: "output/playwright/" + filename, fullPage: false });
    }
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

  async function checkPaper(sheet) {
    const response = await page.request.get(new URL(sheet.preview, launch).toString());
    assert(response.ok(), "可读取横版设计预览");
    const text = await response.text();
    const paper = await page.evaluate(source => {
      const root = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
      return {
        width: root.getAttribute("width"),
        height: root.getAttribute("height"),
        frame: root.getAttribute("data-frame"),
        ratio: root.getAttribute("viewBox")?.split(" ").slice(2, 4).reduce((width, height) => Number(width) / Number(height)),
      };
    }, text);
    assert(paper.width === "297mm" && paper.height === "210mm" && Math.abs(paper.ratio - 297 / 210) < 1e-5,
      "预览画布为 297 × 210 mm 横版 A4");
    return paper;
  }

  async function data(id, revision, kind = "drawings") {
    const result = await page.request.get(new URL("/api/engineering/model-projects/" + id
      + "/previews/" + revision + "/" + kind, launch).toString());
    assert(result.ok(), "当前账号可读取对应修订");
    return result.json();
  }

  const generate = button("生成本版图纸");
  await page.setViewportSize({ width: 1600, height: 900 });
  await root.getByRole("heading", { name: "工程出图", exact: true }).waitFor();
  const first = await data(project, 3);
  if (first.state === "idle") await generate.click();
  if (first.state === "failed") await button("重试出图").click();
  await Promise.race([
    root.getByText("工程核对版", { exact: true }).waitFor({ timeout: 240000 }),
    root.getByRole("heading", { name: "本版出图未完成", exact: true }).waitFor({ timeout: 240000 })
      .then(() => { throw new Error("CAD 出图状态失败"); }),
  ]);
  const current = await data(project, 3);
  assert(current.state === "ready" && current.sheets.length === 16, "V03 归档老版整套图纸");
  assert(current.downloads.map(item => item.name).join("/") === "图纸包/整柜三维/零件清单/孔位表", "整套图包、三维和明细可取件");
  await loaded(current.sheets[0].name);
  const formed = current.sheets.find(sheet => sheet.name === "门板成形设计图");
  assert((await checkPaper(formed)).frame === "reflowed", "旧门板成形图重新排入横向图框");
  await button(formed.name).click();
  await loaded(formed.name);
  await capture("engineering-draw-a4-formed.jpg");

  await button("门板展开图").click();
  await checkPaper(current.sheets.find(sheet => sheet.name === "门板展开图"));
  await loaded("门板展开图");
  await button("放大图纸").click();
  await root.getByText("125%", { exact: true }).waitFor();
  await button("适应窗口").click();
  await root.getByText("100%", { exact: true }).waitFor();
  await loaded("门板展开图");
  await capture("engineering-draw-ae101-v03.jpg");

  await button("下载").click();
  const cutting = page.getByRole("link", { name: "当前切割轮廓 DXF", exact: true });
  const [download] = await Promise.all([page.waitForEvent("download"), cutting.click()]);
  assert(download.suggestedFilename().endsWith(".dxf"), "下载的是真实切割 DXF");
  const door = current.sheets.find(sheet => sheet.name === "门板展开图");
  const result = await page.request.get(new URL(door.cut, launch).toString());
  assert(result.ok() && (await result.text()).includes("$INSUNITS"), "切割文件为 CAD 矢量资料");

  const revisions = root.getByRole("combobox", { name: "工程修订", exact: true });
  await revisions.click();
  await page.getByRole("option", { name: "V02", exact: true }).click();
  await root.getByRole("heading", { name: "本版未归档图包", exact: true }).waitFor();
  assert(await generate.count() === 0, "V02 可回查历史，无新出图入口");
  const prior = await data(project, 2, "mesh");
  assert(prior.parts.find(part => part.id === "door").holes.length === 3, "V02 实体保留三个原孔");
  await button("查看已归档展开").click();
  await root.getByRole("table", { name: "板料展开明细", exact: true }).waitFor();
  await root.getByRole("row").filter({ hasText: "门板" }).click();
  await root.getByRole("img", { name: "门板的同版展开图", exact: true }).waitFor();
  await capture("engineering-draw-ae101-v02.jpg");

  await revisions.click();
  await page.getByRole("option", { name: "V03", exact: true }).click();
  await root.getByText("工程核对版", { exact: true }).waitFor();
  await loaded(current.sheets[0].name);

  await button("基础原图").click();
  assert(current.base.sheets.length === 14 && current.base.dimensions.width === 380, "AE-101 可单独对照标准规格原图");
  await loaded(current.base.sheets[0].name);

  const standardUrl = new URL(launch);
  standardUrl.searchParams.set("cabinetProject", standard);
  await page.goto(standardUrl.toString());
  await root.getByText("复用基础原图", { exact: true }).waitFor();
  const reference = await data(standard, 1);
  assert(reference.state === "reference" && reference.sheets.length === 15, "AE-202 完全匹配时复用 15 张基础原图");
  assert(reference.sheets[0].key === "basis_01" && !reference.canGenerate, "标准工程没有运行新出图任务");
  await loaded(reference.sheets[0].name);
  await checkPaper(reference.sheets[0]);
  await capture("engineering-draw-ae202-reference.jpg");
  await button("基础原图").click();
  await loaded(reference.sheets[0].name);
  assert(errors.length === 0, "页面无应用异常 " + errors.join("、"));
  return { generatedSheets: current.sheets.length, earlierDoorHoles: 3, referenceSheets: reference.sheets.length, errors };
}

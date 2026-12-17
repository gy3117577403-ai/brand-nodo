// Run with Playwright CLI against an isolated AE-101 fixture with archived V01 models.
async page => {
  const launch = new URL(page.url());
  const right = launch.searchParams.get("cabinetTask");
  const left = launch.searchParams.get("leftTask");
  const local = launch.searchParams.get("localProject");
  const output = launch.searchParams.get("evidenceDir");
  const assert = (check, message) => { if (!check) throw new Error(message); };
  assert(launch.hostname === "127.0.0.1" && launch.searchParams.get("rightTakeoffFixture") === "1" &&
    right && left && local, "只在独立取量验收库运行");
  const context = await page.context().browser().newContext({
    viewport: { width: 1655, height: 881 }, locale: "zh-CN", reducedMotion: "reduce",
  });
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", error => errors.push(error.message));
  const exact = name => ({ name, exact: true });
  const work = tab.getByRole("main", exact("3D 模型配置"));
  const button = name => work.getByRole("button", exact(name));
  const api = "/api/engineering";
  const localPath = api + "/model-projects/" + local;
  const salesPath = task => api + "/" + task + "/cabinet/1/takeoff";
  const localTakeoff = revision => localPath + "/previews/" + revision + "/takeoff";
  const near = (a, b) => Math.abs(a - b) < 1e-7;

  async function read(path) {
    const response = await tab.request.get(launch.origin + path);
    assert(response.ok(), path + " " + response.status());
    return response.json();
  }

  async function open(id, standalone = false) {
    const address = new URL(launch.pathname, launch.origin);
    address.searchParams.set("view", "models");
    address.searchParams.set(standalone ? "cabinetProject" : "cabinetTask", id);
    await tab.goto(address.href);
  }

  async function measure(path) {
    await button("工程出图").click();
    await button("取量").click();
    const { state } = await read(path);
    if (state === "idle" || state === "failed") {
      await button(state === "idle" ? "生成本版取量" : "重试取量").click();
    }
    await work.getByRole("table", exact("板料展开明细")).waitFor({ timeout: 180000 });
    const result = await read(path);
    assert(result.state === "ready" && result.result.sheet.mirrored, "同版右开门取量已归档");
    return result.result;
  }

  async function capture(name) {
    if (output) await tab.screenshot({ path: output + "/" + name, type: "jpeg", quality: 90, animations: "disabled" });
  }

  try {
    const counterpart = await read(salesPath(left));
    assert(counterpart.state === "ready" && !counterpart.result.sheet.mirrored, "需要已归档的同尺寸左门对照");
    await open(right);
    const sold = await measure(salesPath(right));
    const baseline = counterpart.result;
    assert(sold.sheet.pieces === 7 && sold.sheet.rows.length === 6 &&
      near(sold.sheet.area, baseline.sheet.area) && near(sold.sheet.weight, baseline.sheet.weight) &&
      near(sold.coating.area, baseline.coating.area), "无自定义孔的镜向件用量与同尺寸柜一致");
    for (const row of sold.coating.rows) {
      const peer = baseline.coating.rows.find(item => item.key === row.key);
      assert(peer && ["outer", "inner", "other"].every(side => near(row[side], peer[side])),
        row.key + " 的内外主面保持对应");
    }

    await open(local, true);
    const first = await measure(localTakeoff(1));
    const project = await read(localPath);
    if (project.activeRevision === 1) {
      await button("三维装配").click();
      await button("编辑配置").click();
      await button("板面开孔").click();
      await work.getByRole("combobox", exact("加工板面")).click();
      await tab.getByRole("option", exact("右门板")).click();
      await work.getByText("U 从门板右边向左；V 从门板下边向上", { exact: true }).waitFor();
      await button("新增孔位").click();
      await work.getByRole("spinbutton", exact("横向 U")).fill("110");
      await work.getByRole("spinbutton", exact("纵向 V")).fill("320");
      await work.getByRole("spinbutton", exact("直径")).fill("12");
      await button("确认孔位").click();
      await button("保存修订").click();
      const review = tab.getByRole("dialog", exact("确认配置变更"));
      await review.getByRole("rowheader", exact("孔位 H1")).waitFor();
      await review.getByRole("button", exact("确认变更并生成")).click();
    }
    const revisionPicker = work.getByRole("combobox", exact("工程修订"));
    await revisionPicker.filter({ hasText: "V02" }).waitFor({ timeout: 180000 });
    const second = await measure(localTakeoff(2));
    assert(await work.getByText(/展开图随该版右开门镜向生成/).isVisible(), "页内标明右开门展开方向");
    const archive = await read(localPath);
    const mesh = await read(archive.previews.find(item => item.revision === 2).meshUrl);
    const cut = mesh.parts.find(part => part.id === "door").holes.find(hole => hole.id === "H1");
    const door = mesh.faces.find(face => face.id === "door");
    assert(mesh.doorHinge === "right" && door.uAxis[0] === -1 &&
      near(cut.worldCenter[0], door.origin[0] - 110) && near(cut.worldCenter[2], door.origin[2] + 320) &&
      cut.diameter === 12 && cut.removedVolume > 0, "V02 门板实体孔沿右侧基准定位");
    assert(near(second.sheet.area, first.sheet.area) && near(second.sheet.weight, first.sheet.weight) &&
      second.coating.area < first.coating.area, "开内孔保留外轮廓用量，实体面的喷涂面积随之变化");

    await work.getByRole("button", { name: /^门板/ }).click();
    const drawing = work.getByRole("img", exact("门板的同版展开图"));
    await drawing.waitFor();
    await tab.waitForFunction(() => document.querySelector(".eng-flat-card img")?.naturalWidth > 0);
    await capture("engineering-ae101-right-sheet.jpg");
    await button("放大展开图").click();
    await tab.getByRole("dialog", exact("门板展开图")).getByRole("img").waitFor();
    await tab.keyboard.press("Escape");
    await button("喷涂取量").click();
    await work.getByRole("table", exact("喷涂几何面积明细")).waitFor();
    await capture("engineering-ae101-right-coating.jpg");

    await tab.reload();
    const restored = await measure(localTakeoff(2));
    assert(JSON.stringify(restored) === JSON.stringify(second), "刷新保留 V02 归档取量");
    await revisionPicker.click();
    await tab.getByRole("option", exact("V01")).click();
    await work.getByRole("table", exact("板料展开明细")).waitFor();
    const historical = await read(localTakeoff(1));
    assert(!historical.canGenerate && JSON.stringify(historical.result) === JSON.stringify(first),
      "切回 V01 读取原版结果");
    assert(!errors.length, errors.join("\n"));
    return {
      sales: { pieces: sold.sheet.pieces, sheet: sold.sheet.area, weight: sold.sheet.weight, coating: sold.coating.area },
      local: { cut: cut.worldCenter, removedVolume: cut.removedVolume,
        sheet: second.sheet.area, weight: second.sheet.weight, coatingBefore: first.coating.area, coating: second.coating.area },
    };
  } finally { await context.close(); }
}

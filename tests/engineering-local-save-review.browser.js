// Run against a disposable archived AE-101 copy with the local CAD worker connected.
async page => {
  const launch = new URL(page.url());
  const id = launch.searchParams.get("cabinetProject");
  const evidence = launch.searchParams.get("evidenceDir");
  const assert = (passed, message) => { if (!passed) throw new Error(message); };
  assert(launch.hostname === "127.0.0.1" && launch.searchParams.get("saveReviewFixture") === "1" && id,
    "使用独立的工程验收库");
  const context = await page.context().browser().newContext({
    viewport: { width: 1655, height: 881 }, locale: "zh-CN", reducedMotion: "reduce",
  });
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", error => errors.push(error.message));
  const exact = name => ({ name, exact: true });
  const workspace = tab.getByRole("main", exact("3D 模型配置"));
  const button = (scope, name) => scope.getByRole("button", exact(name));
  const review = tab.getByRole("dialog", exact("确认配置变更"));
  const revision = workspace.getByRole("combobox", exact("工程修订"));
  const projectPath = id => "/api/engineering/model-projects/" + id;
  const firstPath = projectPath(id);

  async function read(path) {
    const response = await tab.request.get(launch.origin + path);
    assert(response.ok(), path + " " + response.status());
    return response.json();
  }

  async function capture(filename) {
    if (evidence) await tab.screenshot({ path: evidence + "/" + filename, type: "jpeg", quality: 90, animations: "disabled" });
  }

  try {
    const baseline = await read(firstPath);
    const before = baseline.activeRevision;
    const label = value => "V" + String(value).padStart(2, "0");
    assert(before && before === baseline.workingPreview.revision && baseline.source.model === "AE-101" &&
      baseline.source.dimensions.width === 600 && baseline.source.dimensions.height === 800 &&
      baseline.worker === "online", "需要已归档的 AE-101 和可用 CAD");
    const staged = baseline.workingDraft.value;
    assert(!staged || (staged.dimensions.width === "615" && staged.dimensions.height === "820" &&
      staged.sheetStock.top?.thickness === 1.8), "续测须沿用已核对的准备草稿");
    await tab.goto(launch.href);
    if (!staged) {
      await button(workspace, "编辑配置").click();
      await button(workspace, "保存修订").click();
      await workspace.getByText("配置未变更，沿用 " + label(before) + "。", { exact: true }).waitFor();
      assert(await review.count() === 0, "无变化直接沿用归档");
      const unchanged = await read(firstPath);
      assert(!unchanged.workingDraft.value && unchanged.workingPreview.revision === before, "无变化结束编辑并跳过生成");

      await button(workspace, "编辑配置").click();
      await button(workspace, "基础规格").click();
      await workspace.getByRole("spinbutton", exact("宽")).fill("615");
      await workspace.getByRole("spinbutton", exact("高")).fill("820");
      await button(workspace, "用料").click();
      await workspace.getByRole("button", { name: /^顶板/ }).click();
      const stock = tab.getByRole("dialog", exact("顶板用料"));
      await stock.getByRole("spinbutton", exact("板厚（mm）")).fill("1.8");
      await button(stock, "应用到配置").click();
    }
    await button(workspace, "保存修订").click();

    const row = name => review.getByRole("row").filter({ has: tab.getByRole("rowheader", exact(name)) });
    const width = await row("柜宽").innerText();
    const height = await row("柜高").innerText();
    const panel = await row("顶板").innerText();
    assert(width.includes("600 mm") && width.includes("615 mm") &&
      height.includes("800 mm") && height.includes("820 mm") &&
      panel.includes("1.5 mm") && panel.includes("1.8 mm"), "弹窗列出尺寸和用料的原值及新值");
    assert((await read(firstPath)).workingPreview.revision === before, "确认前没有新任务");
    assert(await button(review, "返回编辑").evaluate(node => node === document.activeElement), "默认焦点在返回编辑");
    await capture("engineering-local-save-review.jpg");
    await tab.setViewportSize({ width: 390, height: 844 });
    assert(await review.evaluate(node => node.scrollWidth <= node.clientWidth), "窄屏确认框无横向溢出");
    await tab.setViewportSize({ width: 1655, height: 881 });

    await button(review, "返回编辑").click();
    await review.waitFor({ state: "hidden" });
    const canceled = await read(firstPath);
    assert(canceled.workingDraft.value.dimensions.height === "820" &&
      canceled.workingDraft.value.sheetStock.top.thickness === 1.8 && canceled.workingPreview.revision === before,
      "返回编辑保留草稿和原归档");
    await button(workspace, "保存修订").click();
    await button(review, "确认变更并生成").click();
    await revision.filter({ hasText: label(before + 1) }).waitFor({ timeout: 180000 });
    const updated = await read(firstPath);
    const mesh = await read(updated.previews[0].meshUrl);
    assert(updated.activeRevision === before + 1 && updated.previews.length === baseline.previews.length + 1 &&
      !updated.workingDraft.value &&
      mesh.dimensions.width === 615 && mesh.dimensions.height === 820 &&
      mesh.parts.find(part => part.id === "top").thickness === 1.8, "确认后按核对过的参数归档实际新修订");

    await button(workspace, "新建本地").click();
    const create = tab.getByRole("dialog", exact("新建本地工程"));
    await create.getByRole("textbox", exact("工程名称")).fill("柜门尺寸核对");
    await create.getByRole("radio", exact("左开门")).click();
    await button(create, "创建工程").click();
    await tab.waitForURL(url => Boolean(url.searchParams.get("cabinetProject")) && url.searchParams.get("cabinetProject") !== id);
    const newPath = projectPath(new URL(tab.url()).searchParams.get("cabinetProject"));
    await button(workspace, "保存修订").click();
    await revision.filter({ hasText: "V01" }).waitFor({ timeout: 180000 });
    assert((await read(newPath)).activeRevision === 1 && await review.count() === 0,
      "新工程首次保存直接归档 V01");
    assert(!errors.length, errors.join("\n"));
    return [staged ? "从已暂存草稿继续" : "无变更沿用 " + label(before), "弹窗列出尺寸和用料原值与新值", "返回编辑保留草稿",
      "确认后生成 " + label(updated.activeRevision), "首次保存归档 V01"];
  } finally { await context.close(); }
}

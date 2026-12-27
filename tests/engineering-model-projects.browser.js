// Run in Playwright CLI against the isolated AE-202 and AE-101 engineering fixture.
async page => {
  const launch = new URL(page.url());
  const task = launch.searchParams.get("cabinetTask");
  const output = launch.searchParams.get("evidenceDir");
  const resume = launch.searchParams.get("resume") === "takeoff";
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  assert(launch.hostname === "127.0.0.1" && launch.searchParams.get("modelProjectFixture") === "1" && task,
    "此流程只在独立验收库运行");
  const address = new URL(launch.pathname, launch.origin);
  address.searchParams.set("view", "models");
  address.searchParams.set("cabinetTask", task);
  const context = await page.context().browser().newContext({
    viewport: { width: 1655, height: 881 }, locale: "zh-CN", reducedMotion: "reduce",
  });
  const tab = await context.newPage();
  tab.setDefaultTimeout(12000);
  const errors = [];
  tab.on("pageerror", error => errors.push(error.message));
  const exact = name => ({ name, exact: true });
  const button = (root, name) => root.getByRole("button", exact(name));
  const workspace = tab.getByRole("main", exact("3D 模型配置"));
  const toolbar = workspace.locator(".eng-cabinet-header");
  const projectMenu = tab.getByRole("dialog", exact("切换工程"));
  const api = path => launch.origin + "/api/engineering" + path;
  const project = id => api("/model-projects/" + id);
  async function openSpecs() {
    const specs = button(workspace, "基础规格");
    await specs.waitFor();
    if (await specs.getAttribute("aria-pressed") === "false") await specs.click();
  }
  async function read(url) {
    const response = await tab.request.get(url);
    assert(response.ok(), "工程数据读取失败 " + response.status());
    return response.json();
  }
  const capture = async name => {
    if (output) await tab.screenshot({ path: output + "/" + name, type: "jpeg", quality: 90, animations: "disabled" });
  };
  async function opaque(locator) {
    assert(await locator.evaluate(node => {
      const style = getComputedStyle(node);
      return style.getPropertyValue("--surface-raised").trim() &&
        style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent";
    }), "工程菜单使用不透明的主题底色");
  }
  async function pick(label, destination, searchTerm) {
    await button(toolbar, "工程选择").click();
    await projectMenu.waitFor();
    if (searchTerm) await projectMenu.getByRole("combobox", exact("搜索工程")).fill(searchTerm);
    await projectMenu.getByRole("button", { name: label }).and(projectMenu.locator(".eng-project-option")).click();
    await tab.waitForURL(url => url.searchParams.get("cabinetTask") === destination ||
      url.searchParams.get("cabinetProject") === destination);
  }

  try {
    const starting = await read(project(task));
    const queueBefore = await read(api(""));
    assert(starting.task?.quoteCode === "S00048" && starting.task.drawingRevision === "B2"
      && starting.activeRevision === 1 && (resume || !starting.workingDraft.value), "需要符合本流程的 AE-202 B2");
    const directory = await read(api("/model-projects"));
    const other = directory.sales.find(entry => /AE-101 左/.test(entry.name));
    assert(other && !directory.local.length, "需要独立的 AE-101 交接和空的本地列表");
    await tab.goto(address.href);
    if (!resume) {
      await workspace.getByRole("heading", exact("整柜三维")).waitFor();
      for (const name of ["客户图版", "工程修订"]) {
        await toolbar.getByRole("combobox", exact(name)).click();
        const optionList = tab.getByRole("listbox");
        await optionList.waitFor();
        await opaque(optionList);
        await tab.keyboard.press("Escape");
      }
      await button(toolbar, "工程选择").click();
      await projectMenu.getByRole("button", { name: /S00048/ }).waitFor();
      await opaque(projectMenu);
      await tab.keyboard.press("Escape");

      await button(workspace, "申请变更").click();
      await openSpecs();
      await workspace.getByRole("spinbutton", exact("高")).fill("715");
      await pick(/AE-101 左/, other.id, "S00991");
      await workspace.locator(".eng-model-caption").getByText("AE-101 · 左开门", { exact: true }).waitFor();
      await pick(/AE-202.*S00048/, task, "S00048");
      await openSpecs();
      const height = workspace.getByRole("spinbutton", exact("高"));
      await height.waitFor();
      assert(await height.inputValue() === "715", "返回工程恢复改到一半的规格");
      await tab.reload();
      await openSpecs();
      await height.waitFor();
      assert(await height.inputValue() === "715", "刷新继续原明细的暂存草稿");

      await button(workspace, "生成草稿三维").click();
      await workspace.getByRole("heading", exact("草稿三维")).waitFor();
      await pick(/AE-101 左/, other.id);
      const deadline = Date.now() + 150000;
      let generated;
      while (Date.now() < deadline) {
        generated = await read(project(task));
        if (generated.workingPreview?.state === "ready" || generated.workingPreview?.state === "failed") break;
        await new Promise(resolve => setTimeout(resolve, 900));
      }
      assert(generated?.workingPreview?.state === "ready", generated?.workingPreview?.message || "后台草稿三维未完成");
      const mesh = await read(launch.origin + generated.workingPreview.meshUrl);
      assert(mesh.parts.length > 15 && mesh.dimensions.height === 715 && generated.activeRevision === 1,
        "真实草稿网格对应启动时的尺寸，销售工程修订仍为 V01");

      await pick(/AE-202.*S00048/, task);
      await workspace.locator(".price-viewport-host canvas").waitFor();
      await button(workspace, "工程出图").click();
      await button(workspace, "取量").click();
      await button(workspace, "生成本版取量").click();
      await workspace.getByRole("heading", exact("正在取量")).waitFor();
    } else {
      assert(starting.workingDraft.value?.dimensions.height === "715" && starting.workingPreview?.state === "ready",
        "续测需要前半段已生成实际草稿三维");
      await button(workspace, "工程出图").click();
      await button(workspace, "取量").click();
    }
    await button(toolbar, "新建本地").click();
    const creation = tab.getByRole("dialog", exact("新建本地工程"));
    await creation.getByLabel("工程名称").fill("配电柜结构验证");
    const create = button(creation, "创建工程");
    assert(await create.isDisabled(), "单开门须选择门向");
    await creation.getByRole("radio", { name: /^AE-202/ }).click();
    assert(await creation.getByRole("radiogroup", { name: /^单开门方向/ }).count() === 0, "双开门收起单门方向");
    await creation.getByRole("radio", { name: /^AE-101/ }).click();
    await creation.getByRole("radio", exact("右开门")).click();
    await creation.getByRole("spinbutton", exact("宽")).fill("625");
    await capture("engineering-local-project-form.jpg");
    await create.click();
    await tab.waitForURL(url => Boolean(url.searchParams.get("cabinetProject")));
    const local = new URL(tab.url()).searchParams.get("cabinetProject");
    await button(workspace, "保存修订").click();
    const localView = await read(project(local));
    assert(localView.task === null && localView.workingPreview?.revision === 1, "本地独立修订已在后台排队");

    await pick(/AE-202.*S00048/, task);
    await button(workspace, "工程出图").click();
    await button(workspace, "取量").click();
    await workspace.getByRole("table", exact("板料展开明细")).waitFor({ timeout: 150000 });
    await pick(/配电柜结构验证/, local);
    await workspace.getByText("AE-101 · 右开门（右铰链）", { exact: true }).waitFor({ timeout: 150000 });
    await workspace.locator(".price-viewport-host canvas").waitFor();
    const complete = await read(project(local));
    assert(complete.activeRevision === 1 && !complete.workingDraft.value && complete.source.dimensions.width === 625,
      "本地 V01 按所选尺寸真实归档");
    const right = await read(launch.origin + complete.previews[0].meshUrl);
    assert(right.doorHinge === "right" && right.parts.some(part => part.group === "door_right"), "本地右门采用真实镜向网格");
    assert(await toolbar.getByRole("combobox", exact("客户图版")).count() === 0, "本地工程使用自身修订");
    await capture("engineering-local-cabinet-v01.jpg");
    await button(toolbar, "工程选择").click();
    await projectMenu.getByRole("rowgroup", exact("销售交接")).waitFor();
    await projectMenu.getByRole("rowgroup", exact("本地工程")).waitFor();
    await capture("engineering-project-switcher.jpg");
    const queueAfter = await read(api(""));
    assert(queueBefore.tasks.length === queueAfter.tasks.length, "技术自建工程不产生销售交接任务");
    assert(!errors.length, errors.join("\n"));
    return ["三个工程下拉有独立底色", "跨工程和刷新保留销售草稿", "离开后 CAD 三维和同版取量继续",
      "带柜型、门向与尺寸的本地创建", "独立 AE-101 右门 V01 真实归档"];
  } finally { await context.close(); }
}

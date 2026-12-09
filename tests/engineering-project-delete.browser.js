// Run against a disposable copy of the AE-101 V02 archive fixture.
async page => {
  const launch = new URL(page.url());
  const current = launch.searchParams.get("cabinetProject");
  const evidence = launch.searchParams.get("evidenceDir");
  const assert = (passed, message) => { if (!passed) throw new Error(message); };
  assert(launch.hostname === "127.0.0.1" && launch.searchParams.get("localDeleteFixture") === "1" && current,
    "删除验收只在独立样例库内运行");
  const context = await page.context().browser().newContext({
    viewport: { width: 1655, height: 881 }, locale: "zh-CN", reducedMotion: "reduce",
  });
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", error => errors.push(error.message));
  const root = launch.origin + "/api/engineering/model-projects";
  const exact = name => ({ name, exact: true });
  const menu = tab.getByRole("dialog", exact("切换工程"));
  const confirmation = tab.getByRole("dialog", exact("删除本地工程"));
  const search = menu.getByRole("combobox", exact("搜索工程"));
  const deleteButton = name => menu.getByRole("button", exact("删除本地工程 " + name));
  const approve = confirmation.getByRole("button", exact("删除工程"));
  const cancel = confirmation.getByRole("button", exact("取消"));

  async function read(path) {
    const response = await tab.request.get(path);
    assert(response.ok(), "工程验收数据读取失败 " + response.status());
    return response.json();
  }

  async function openMenu() {
    await tab.getByRole("button", exact("工程选择")).click();
    await menu.getByRole("grid", exact("可切换的工程")).waitFor();
  }

  async function pickByKeyboard(name, id) {
    await search.fill(name);
    await search.press("ArrowDown");
    await search.press("Enter");
    await tab.waitForURL(url => url.searchParams.get("cabinetProject") === id);
  }

  async function capture(name) {
    if (evidence) await tab.screenshot({ path: evidence + "/" + name, type: "jpeg", quality: 90, animations: "disabled" });
  }

  try {
    const source = await read(root + "/" + current);
    assert(source.project.source === "local" && source.activeRevision === 2, "需要独立快照中的已归档工程");
    const initialSales = (await read(root)).sales;
    assert(initialSales.length > 0, "需要销售交接对照");
    const previousMesh = source.previews[0].meshUrl;
    const previousTakeoff = root + "/" + current + "/previews/2/takeoff";
    assert((await read(previousTakeoff)).state === "ready", "需要同一修订的取量归档");

    const other = { id: crypto.randomUUID(), name: "支架尺寸复核", model: "AE-202", doorHinge: "",
      dimensions: { width: "1000", height: "800", depth: "300" }, material: "SECC", thickness: "1.5" };
    const creation = await tab.request.post(root, { headers: { Origin: launch.origin, "X-NODO-Request": "engineering" }, data: other });
    assert(creation.ok(), "第二个本地工程创建成功");
    const address = new URL(launch.pathname, launch.origin);
    address.searchParams.set("view", "models");
    address.searchParams.set("cabinetProject", current);
    await tab.goto(address.href);
    await openMenu();
    const sales = menu.getByRole("rowgroup", exact("销售交接"));
    assert(await sales.getByRole("button", { name: /^删除/ }).count() === 0, "销售交接无删除按钮");
    await capture("engineering-local-delete-menu.jpg");

    await pickByKeyboard(other.name, other.id);
    await openMenu();
    await pickByKeyboard(source.project.name, current);
    await openMenu();
    await deleteButton(other.name).press("Enter");
    await confirmation.getByText(/支架尺寸复核.*无法撤销/).waitFor();
    assert(await cancel.evaluate(node => node === document.activeElement), "确认框初始焦点在取消");
    await cancel.click();
    await deleteButton(other.name).waitFor();
    assert((await read(root + "/" + other.id)).project.id === other.id, "取消删除保留工程");

    await deleteButton(other.name).click();
    await tab.route(root + "/" + other.id + "/delete",
      route => route.fulfill({ status: 503, json: { error: "服务暂不可用，请重试。" } }), { times: 1 });
    await approve.click();
    await confirmation.getByRole("alert").getByText("服务暂不可用，请重试。").waitFor();
    await approve.click();
    await menu.waitFor();
    assert(new URL(tab.url()).searchParams.get("cabinetProject") === current, "删除其他工程后留在原工程");
    assert((await tab.request.get(root + "/" + other.id)).status() === 404, "已删除工程的地址不可读");
    assert((await read(root + "/" + current)).activeRevision === 2, "原工程及修订仍可打开");

    await deleteButton(source.project.name).click();
    await confirmation.getByText(/配电柜结构验证.*无法撤销/).waitFor();
    await capture("engineering-local-delete-confirm.jpg");
    await approve.click();
    await tab.waitForURL(url => url.searchParams.get("view") === "models" && !url.searchParams.has("cabinetProject"));
    await tab.getByRole("heading", exact("工程配置")).waitFor();
    for (const path of [root + "/" + current, launch.origin + previousMesh, previousTakeoff]) {
      assert((await tab.request.get(path)).status() === 404, "已删除工程和归档不能再读取");
    }
    await tab.reload();
    await tab.getByRole("heading", exact("销售交接")).waitFor();
    assert(!(await read(root)).local.some(item => item.id === current || item.id === other.id), "刷新后删除仍生效");
    assert(!errors.length, errors.join("\n"));
    return ["仅本地行有删除入口", "方向键切换", "取消保留", "失败重试", "删除其他工程留在原页",
      "删除当前工程返回列表", "归档与刷新验证"];
  } finally { await context.close(); }
}

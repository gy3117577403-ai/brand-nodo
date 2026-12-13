// On the five-account loopback service, start an isolated browser session as 000.
// Run from output/playwright. The only writes allowed here are switches and logout.
async page => {
  const origin = page.url().split("/").slice(0, 3).join("/");
  if (origin !== "http://127.0.0.1:61101") throw new Error("请使用本机五账号预览。");
  const checks = [], errors = [], blocked = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const req = route.request();
    if (req.method() === "GET" || req.method() === "HEAD" ||
        [origin + "/api/workspace/preview-accounts", origin + "/logout"].includes(req.url())) return route.continue();
    blocked.push(req.method() + " " + req.url().split("?")[0]);
    return route.abort();
  });
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const exact = name => ({ name, exact: true });
  const button = name => page.getByRole("button", exact(name));
  const nav = page.getByRole("navigation", exact("工作台模块"));
  const account = name => button("账号菜单，" + name);
  const dialog = page.getByRole("dialog", exact("切换账号"));
  const group = name => nav.getByRole("button", exact(name));
  const link = name => nav.getByRole("link", exact(name));
  const shot = async path => {
    await page.mouse.move(4, 4);
    await page.screenshot({ path: path + ".jpg", animations: "disabled", quality: 90 });
  };
  async function menu(name) {
    await account(name).click();
    await page.getByRole("menuitem", exact("切换账号")).click();
    await dialog.locator(".preview-account-option").nth(4).waitFor();
    assert(await dialog.locator(".preview-account-option").count() === 5, "切换账号列表应有五人");
    assert(await dialog.locator('[aria-current="true"] strong').textContent() === name, "当前账号标记");
    await dialog.getByText("grid-supervisor · 销售主管", { exact: true }).waitFor();
  }
  async function switchTo(from, to) {
    await menu(from);
    await dialog.getByRole("button", { name: new RegExp("^" + to) }).click();
    await account(to).waitFor();
  }
  async function verify(name, technical, review, admin = false) {
    await account(name).waitFor();
    const labels = await nav.locator("[data-workspace-view]").allTextContents();
    const expected = technical ? ["工作台", "3D 模型配置", "价格库"] :
      ["工作台", "销售报价", "订单管理", "价格库", "采购跟进"];
    assert(JSON.stringify(labels) === JSON.stringify(expected), name + " 一级菜单 " + labels);
    const shortcuts = await nav.locator("[data-workspace-switch]").allTextContents();
    assert(JSON.stringify(shortcuts) === JSON.stringify(admin ? ["销售工作台", "技术工作台"] : []), name + " 跨岗入口");
    for (const label of ["待我审批", "全部报价", "全部订单"]) {
      assert(await nav.getByText(label, { exact: true }).count() === (!technical && review ? 1 : 0), name + " " + label);
    }
    checks.push(name + (technical ? "技术" : "销售") + "菜单");
  }
  async function open(parent, child) {
    if (await group(parent).getAttribute("aria-expanded") !== "true") await group(parent).click();
    await link(child).click();
  }
  await verify("管理员", false, true, true);
  await page.goto(origin + "/project-workbench.html?scope=all");
  await page.locator("#project-rows .project-trigger").first().waitFor();
  await shot("workspace-switch-sales");
  await link("技术工作台").click();
  await page.getByRole("main", exact("技术工作台")).waitFor();
  await verify("管理员", true, false, true);
  await link("3D 模型配置").waitFor();
  await page.getByText("正在读取模型资料…", { exact: true }).waitFor({ state: "hidden" });
  await shot("workspace-switch-engineering");
  await page.getByRole("link", exact("NODO，返回工作台")).click();
  await page.reload();
  await page.getByRole("main", exact("技术工作台")).waitFor();
  checks.push("刷新仍在管理员的技术工作台");

  await switchTo("管理员", "销售主管");
  await verify("销售主管", false, true);
  await page.goto(origin + "/project-workbench.html?workspace=engineering");
  await page.locator("#home-workbench").waitFor();
  await account("销售主管").waitFor();
  assert(!await nav.locator("[data-workspace-switch]").count(), "销售主管不能直接进入技术工作台");
  await open("工作台", "待我审批");
  await link("待我审批").and(nav.locator('[aria-current="page"]')).waitFor();
  await open("订单管理", "全部订单");
  await page.locator("#project-rows .project-trigger").first().waitFor();
  await group("工作台").click();
  await group("销售报价").click();
  await link("全部报价").waitFor();
  await shot("preview-supervisor-orders");
  await menu("销售主管");
  await shot("preview-account-direct");
  await button("关闭切换账号").click();
  checks.push("销售主管直接打开技术链接回到销售首页，可审批并查看同组订单");

  await switchTo("销售主管", "销售协作");
  await verify("销售协作", false, false);
  await open("订单管理", "我的订单");
  await page.locator("#project-rows").waitFor({ state: "attached" });
  assert(!await page.locator("#project-rows .project-trigger").count(), "协作账号看不到其他组订单");
  await switchTo("销售协作", "销售二");
  await verify("销售二", false, false);
  await open("销售报价", "我的报价");
  await page.locator("#sales-search").fill("S09101");
  await page.getByRole("link", { name: /查看 S09101/ }).click();
  await page.locator("dialog[data-ledger-drawer][open] [data-ledger-open]").click();
  const model = page.getByPlaceholder("填写型号", { exact: true });
  const draft = "AE-202-柜体核对";
  await model.fill(draft);
  const record = page.url();
  await menu("销售二");
  await dialog.getByRole("button", { name: /^工程一/ }).click();
  await dialog.getByRole("button", exact("取消")).click();
  await button("关闭切换账号").click();
  assert(await model.inputValue() === draft, "取消后保留报价内容");
  await menu("销售二");
  await dialog.getByRole("button", { name: /^工程一/ }).click();
  await button("保存草稿并切换").waitFor();
  await shot("preview-account-draft");
  await button("保存草稿并切换").click();
  await verify("工程一", true, false);
  await page.getByRole("main", exact("技术工作台")).waitFor();
  await switchTo("工程一", "销售二");
  await model.waitFor();
  assert(page.url() === record && await model.inputValue() === draft, "恢复原报价地址与型号");
  await model.fill(draft + "续编");
  assert(await model.inputValue() === draft + "续编", "暂存后可以继续编辑");
  checks.push("暂存提示、取消、切换、返回原报价和续编");
  assert(!errors.length && !blocked.length, JSON.stringify({ errors, blocked }));
  return { checks, errors, blocked };
}

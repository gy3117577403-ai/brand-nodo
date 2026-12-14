// Run against the generated, isolated development workspace. Never use office credentials.
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");

async function run() {
  const base = process.env.NODO_DEV_URL;
  const password = process.env.NODO_DEV_PASSWORD;
  assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(base) && password, "请使用独立的本机开发环境。");
  const out = process.env.NODO_SHOTS || "output/playwright";
  await fs.mkdir(out, {recursive: true});
  const browser = await chromium.launch({executablePath: process.env.NODO_BROWSER || undefined});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:860}, locale:"zh-CN", reducedMotion:"reduce"});
    page.setDefaultTimeout(6200);
    const errors = [];
    const resources = new Set();
    page.on("pageerror", e => errors.push(e.message));
    page.on("response", r => {
      const u = new URL(r.url());
      if (u.origin !== base) return;
      if (r.status() >= 400 && u.pathname !== "/favicon.ico") errors.push(r.status()+" "+u.pathname);
      if (r.ok() && /\.(css|js)$/.test(u.pathname)) resources.add(u.pathname);
    });
    const button = name => page.getByRole("button", {name, exact:true});
    const nav = page.getByRole("navigation", {name:"工作台模块"});
    const shot = async name => {
      await page.evaluate(() => document.fonts.ready);
      await page.mouse.move(3, 3);
      await page.screenshot({path:path.join(out, "dev-"+name+".png"), animations:"disabled"});
    };
    async function change(login, next, capture=false) {
      await button("账号菜单，"+login).click();
      await page.getByRole("menuitem", {name:"切换账号", exact:true}).click();
      const choices = page.locator(".preview-account-option");
      await choices.nth(5).waitFor();
      assert.equal(await choices.count(), 6);
      if (capture) await shot("roles");
      await choices.filter({hasText:next}).click();
      if (next === "顾清漪") return page.locator("#costing-account").filter({hasText:next}).waitFor();
      await button("账号菜单，"+next).waitFor();
    }
    await page.goto(base+"/login");
    await page.getByLabel("工号").fill("dev-admin");
    await page.getByLabel("密码").fill(password);
    await button("登录").click();
    await button("账号菜单，姜知衡").waitFor();
    const names = (await page.context().cookies()).map(cookie => cookie.name);
    assert(names.some(name => name.startsWith("nodo_dev_")) && !names.includes("brand_nodo_office"));
    await page.goto(base+"/project-workbench.html?scope=all");
    const rows = page.locator("#project-rows tr[data-project]");
    await rows.nth(3).waitFor();
    assert.equal(await rows.count(), 4);
    const listed = await page.locator('link[rel="stylesheet"][href],script[src]').evaluateAll(
      nodes => nodes.map(n => new URL(n.href || n.src).pathname));
    const loaded = await page.locator('link[rel="stylesheet"][href]').evaluateAll(nodes => nodes.every(n => n.sheet));
    assert(loaded && listed.length >= 22 && listed.every(file => resources.has(file)), "页面资源缺失");
    assert(await nav.evaluate(n => getComputedStyle(n).display !== "none" && n.clientWidth > 100));
    await shot("orders");
    console.log("orders", await rows.count(), "loaded styles and scripts", listed.length);
    if (process.env.NODO_DEV_CHECK_EDIT) {
      assert.equal(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue("--nodo-edit-check").trim()), "ready");
      assert(await page.locator('meta[name="nodo-edit-check"]').count());
      assert.equal(await page.locator("html").getAttribute("data-dev-edit"), "yes");
    }
    await page.goto(base+"/project-workbench.html?role=sales&view=customers");
    const table = page.locator(".customer-table");
    await table.locator("tbody tr").first().waitFor();
    assert.deepEqual(await table.locator("thead th").allInnerTexts(), ["名称","状态","联系人","负责人"]);
    await table.locator("tbody tr").filter({hasText:"北岫装配一组"}).locator("td").first().click();
    await page.getByRole("dialog").getByText("客户基本资料",{exact:true}).waitFor();
    await button("关闭客户弹窗").click();
    await button("组织管理").click();
    await nav.getByRole("link", {name:"员工账号", exact:true}).click();
    await page.getByText("共 48 人", {exact:false}).first().waitFor();
    console.log("customer dialog, four columns, fictional staff directory");
    await page.goto(base+"/project-workbench.html?scope=all");
    await rows.first().waitFor();
    await change("姜知衡", "林映川", true);
    assert.equal(await nav.locator("[data-workspace-switch]").count(), 0);
    assert.equal(await nav.getByText("待我审批", {exact:true}).count(), 1);
    await change("林映川", "沈砚秋");
    assert.equal(await nav.getByText("待我审批", {exact:true}).count(), 0);
    await change("沈砚秋", "卢南禾");
    await nav.getByRole("button", {name:"3D 模型配置", exact:true}).waitFor();
    assert.equal(await nav.getByText("销售报价",{exact:true}).count(), 0);
    await change("卢南禾", "乔嘉言");
    await change("乔嘉言", "姜知衡");
    await change("姜知衡", "顾清漪");
    await page.waitForURL(base+"/costing*");
    await button("退出登录").click();
    await page.waitForURL(base+"/login");
    console.log("all six accounts, costing logout OK");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });

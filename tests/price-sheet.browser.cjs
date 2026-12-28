// python -B tests/customer_stage2_fixture.py --sheet-rates
// The fixture creates a temporary database and a throwaway administrator.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");
const { NODO_FIXTURE_URL: origin, NODO_FIXTURE_PASSWORD: password, NODO_SHOTS: shots } = process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && password && process.argv.includes("--sheet-rates"),
  "Use the isolated --sheet-rates fixture");

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.NODO_BROWSER || undefined });
  try {
    const context = await browser.newContext({ viewport: { width: 1536, height: 970 }, locale: "zh-CN", reducedMotion: "reduce" });
    const login = await context.request.post(origin + "/login", {
      headers: { Origin: origin }, form: { username: "crm-admin", password }, maxRedirects: 0,
    });
    assert.equal(login.status(), 303);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const prices = page.locator("#price-library");
    const table = prices.getByRole("table");
    const row = name => table.getByRole("row").filter({ has: page.getByRole("button", { name, exact: true }) });
    const dialog = page.locator(".price-modal-rate[data-state='open']");
    const field = name => dialog.getByLabel(name, { exact: true });
    const choose = async (name, option) => {
      await dialog.getByRole("combobox", { name, exact: true }).click();
      await page.getByRole("option", { name: option, exact: true }).click();
    };
    const submit = async (method, status = 200) => {
      const response = page.waitForResponse(r => r.url().startsWith(origin + "/api/price-library") && r.request().method() === method);
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      const reply = await response;
      assert(status === 200 ? reply.ok() : reply.status() === status, "unexpected " + method + " response " + reply.status());
      const { details } = reply.request().postDataJSON();
      assert.equal(typeof details.density, "number");
      assert(!("thicknessMm" in details || "specification" in details));
      if (status === 200) await dialog.waitFor({ state: "detached" });
      return reply.json();
    };
    const directory = async kind => {
      const response = await context.request.get(origin + "/api/price-library?kind=" + kind);
      assert(response.ok());
      return response.json();
    };
    await page.goto(origin + "/project-workbench.html?view=prices&library=sheet");
    await row("SUS316").waitFor({ timeout: 15000 }).catch(async error => {
      console.error("Sales price library", await page.title(), (await page.locator("body").innerText()).slice(-480), errors);
      throw error;
    });
    assert.doesNotMatch(await table.innerText(), /板厚|厚度|规格|\d\s*mm/);
    assert.match(await table.innerText(), /密度/);
    assert.equal(await row("冷轧板").count(), 1);
    assert.match(await row("冷轧板").innerText(), /业务价/);
    assert.match(await row("SUS316").innerText(), /7\.98/);
    assert.match(await row("SUS304").innerText(), /7\.93/);
    if (shots) await prices.screenshot({ path: path.join(shots, "sheet-rates.png") });

    await row("SUS316").getByRole("button", { name: "SUS316" }).click();
    const density = field("密度（g/cm³）");
    assert.equal(await density.inputValue(), "7.98");
    assert.equal(await density.isEditable(), false);
    assert.doesNotMatch(await dialog.innerText(), /板厚|厚度/);
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    await dialog.waitFor({ state: "detached" });

    const formulaRate = async () => (await directory("accessory")).costLibrary.materials.find(m => m.code === "SUS304");
    const original = await formulaRate();
    await row("SUS304").getByRole("button", { name: "SUS304" }).click();
    await choose("价格性质", "业务价");
    await density.fill("7.935");
    await field("单价（元/kg）").fill("17.3456");
    await field("取价依据").fill("临时库校验材质同步");
    if (shots) await dialog.screenshot({ path: path.join(shots, "sheet-edit.png") });
    const updated = await submit("PUT");
    assert.equal(updated.basis, "业务价");
    assert.equal(updated.density, 7.935);
    assert.equal(Number(updated.price), 17.3456);
    const live = await formulaRate();
    assert.deepEqual([live.density, live.price, live.spray], [7.935, 17.3456, original.spray]);
    await row("SUS304").getByText("业务价", { exact: true }).waitFor();

    await prices.getByRole("button", { name: "新建价格", exact: true }).click();
    await choose("板材类别", "不锈钢板");
    await field("牌号").fill("AISI 316");
    assert.equal(await density.inputValue(), "7.98");
    await field("单价（元/kg）").fill("32.4");
    await field("取价依据").fill("试验档案");
    await submit("POST", 409);
    await dialog.getByRole("alert").filter({ hasText: /已登记|已有相同/ }).waitFor();
    assert.equal(await field("牌号").inputValue(), "AISI 316");
    await field("牌号").fill("SUS316L");
    assert.equal(await density.isEditable(), true);
    await density.fill("0");
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await dialog.getByRole("alert").filter({ hasText: /密度/ }).waitFor();
    await density.fill("7.995");
    const created = await submit("POST");
    assert.equal(created.density, 7.995);
    assert.equal(created.basis, "参考价");
    await page.reload();
    await row("SUS316L").waitFor();
    assert.match(await row("SUS316L").innerText(), /7\.995/);
    assert.match(await row("SUS304").innerText(), /17\.3456/);
    assert.equal((await directory("sheet")).items.filter(i => i.code === "SUS316").length, 1);
    const engineer = await browser.newContext({ viewport: { width: 1440, height: 910 }, locale: "zh-CN" });
    const signedIn = await engineer.request.post(origin + "/login", {
      headers: { Origin: origin }, form: { username: "sheet-tech", password }, maxRedirects: 0,
    });
    assert.equal(signedIn.status(), 303);
    const tech = await engineer.newPage();
    tech.on("pageerror", e => errors.push(e.message));
    await tech.goto(origin + "/project-workbench.html?view=prices&library=sheet");
    const engineering = tech.locator("#price-library");
    const readOnly = engineering.getByRole("table");
    await readOnly.getByText("SUS304", { exact: true }).waitFor({ timeout: 15000 }).catch(async error => {
      console.error("Engineering price library", await tech.title(), (await tech.locator("body").innerText()).slice(-480), errors);
      throw error;
    });
    const values = await readOnly.innerText();
    assert.match(values, /7\.935/);
    assert.match(values, /17\.3456/);
    assert.doesNotMatch(values, /板厚|厚度|规格|\d\s*mm/);
    assert.equal(await engineering.getByRole("button", { name: "新建价格" }).count(), 0);
    if (shots) await engineering.screenshot({ path: path.join(shots, "sheet-engineering.png") });
    await engineer.close();
    assert.deepEqual(errors, []);
    console.log("Sheet material rates passed: consolidated grades, preview, business price, formula sync, duplicate, validation and reload");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

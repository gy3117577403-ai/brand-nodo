// python -B tests/customer_stage2_fixture.py --assembly
// NODO_PLAYWRIGHT and NODO_BROWSER select local tools. Keep optional NODO_SHOTS outside the checkout.
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");
const { NODO_FIXTURE_URL: origin, NODO_FIXTURE_PASSWORD: password, NODO_SHOTS: shots } = process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && password && process.argv.includes("--assembly"),
  "Use the isolated --assembly fixture");

// Replay the old generated-sheet header over the synthetic document only. No review is submitted.
async function legacySheets(browser, context, address, quote, selection) {
  const sandbox = await browser.newContext({ storageState: await context.storageState() });
  const page = await sandbox.newPage();
  page.setDefaultTimeout(9000);
  const { key, revision, fields } = selection.lines[0];
  const { series, quantity, width, height, depth, material, extras, model } = fields;
  const accessories = fields.catalogParts.accessory.map(({ id, revision, perUnit }) => ({ id, revision, perUnit }));
  const old = { series, quantity, width, height, depth, material, extras, model, purchased: [], accessories };
  const signature = JSON.stringify([{ key, fields: old, factor: 1 }]);
  const submit = page.locator("#sales-output-review button");
  let sample;
  await page.route(quote, route => route.fulfill({ json: sample }));
  try {
    for (const mode of ["snapshot", "scope", "revision", "quantity", "unchanged"]) {
      sample = structuredClone(selection);
      const saved = sample.lines[0].fields;
      if (mode !== "snapshot") delete saved.salesAssembly;
      if (mode !== "scope") delete saved.catalogParts.accessory[0].assemblyScope;
      if (mode === "quantity") saved.catalogParts.accessory[0].perUnit = 1;
      sample.draftQuoteGenerated = {
        at: "2020-01-02T00:00:00Z", signature, lines: [{ key, revision: mode === "revision" ? revision - 1 : revision }],
        outputRevision: sample.draftQuoteOutput?.revision ?? 0,
      };
      const price = mode === "unchanged" ? page.waitForRequest(quote + "/calculate-sales") : undefined;
      await page.goto(address);
      await page.locator(".quote-assembly .assembly-standard").waitFor();
      if (mode !== "unchanged") {
        assert(await submit.isDisabled(), "An old signature cannot cover " + mode);
      } else {
        const request = (await price).postDataJSON().lines[0].fields;
        assert.equal(request.frontDoor, "DOUBLE");
        assert.equal(request.thickness, "1.5");
        await submit.and(page.locator(":enabled")).waitFor();
        await page.locator('.sel-specs [data-spec="thickness"] input:visible').fill("1.6");
        await submit.and(page.locator(":disabled")).waitFor();
      }
    }
  } finally {
    await sandbox.close();
  }
}

async function run() {
  if (shots) {
    assert(path.relative(path.resolve(__dirname, ".."), path.resolve(shots)).startsWith(".." + path.sep));
    await fs.mkdir(shots, { recursive: true });
  }
  const browser = await chromium.launch({ headless: true, executablePath: process.env.NODO_BROWSER || undefined });
  const context = await browser.newContext({ viewport: { width: 1536, height: 970 }, locale: "zh-CN", reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  const box = "试装资料盒";
  const assembly = page.locator(".quote-assembly");
  const button = (host, name) => host.getByRole("button", { name, exact: true });
  const dialog = name => page.getByRole("dialog", { name, exact: true });
  const input = name => page.locator('.sel-specs [data-spec="' + name + '"] input:visible');
  const selected = assembly.getByRole("list", { name: "选配清单" }).locator("li").filter({ hasText: box });
  const hinge = assembly.getByRole("list", { name: "标配清单" }).locator("li").filter({ hasText: "AE 箱铰链配件" });
  const add = button(assembly, "添加附件");
  const picker = dialog("添加附件");
  const candidate = picker.locator(".assembly-options button").filter({ hasText: box });
  async function shot(name, target = page) {
    if (shots) await target.screenshot({ path: path.join(shots, "assembly-" + name + ".png"), animations: "disabled" });
  }
  async function option(field, value, name) {
    await input(field).fill(value);
    await page.getByRole("option", { name }).click();
  }
  async function door(name) {
    await page.locator('[data-spec="frontDoor"] [role="combobox"]').click();
    await page.getByRole("option", { name, exact: true }).click();
  }
  async function amounts(row, perUnit, total) {
    await row.locator('[aria-label="每台用量"]').filter({ hasText: perUnit + " 件" }).waitFor();
    assert.equal(await row.locator('[aria-label="整单用量"]').textContent(), total + " 件");
  }
  try {
    const login = await context.request.post(origin + "/login", {
      headers: { Origin: origin }, form: { username: "crm-agent", password }, maxRedirects: 0,
    });
    assert.equal(login.status(), 303);
    page.setDefaultTimeout(9000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin + "/project-workbench.html?role=sales&view=dashboard&newQuote=1");
    const create = dialog("新建报价");
    await create.getByRole("option", { name: "云砚成套协作组", exact: true }).click();
    await button(create, "创建草稿").click();
    await page.locator("#sales-record [data-workspace-add-product]").click();
    const entry = page.getByRole("form", { name: "新增产品" });
    await entry.getByRole("textbox").fill("青峦测试箱体");
    await button(entry, "添加").click();
    await page.waitForURL(url => Boolean(url.searchParams.get("line")));
    const params = new URL(page.url()).searchParams;
    const quote = origin + "/api/selection/quotes/" + params.get("rid");
    const line = quote + "/lines/" + params.get("line");
    const read = async () => (await (await page.request.get(quote)).json()).lines;
    const parts = row => Object.values(row.fields.catalogParts || {}).flat();
    async function historical(hasSnapshot) {
      const url = new URL(page.url());
      url.searchParams.set("quoteHistory", "1");
      const history = await context.newPage();
      const requests = [];
      history.on("request", r => { if (r.url() === line + "/assembly-preview") requests.push(r.url()); });
      try {
        await history.goto(url.href);
        const section = history.locator(".quote-assembly");
        if (hasSnapshot) {
          await section.getByText("确认时的标配").waitFor();
          await amounts(section.getByRole("list", { name: "标配清单" }).locator("li").filter({ hasText: "AE 箱铰链配件" }), 6, 12);
          await shot("history", section);
        } else {
          await section.getByText(/历史选型未记录标配明细/).waitFor();
          assert.equal(await section.getByRole("list", { name: "标配清单" }).count(), 0);
        }
        assert.equal(await button(section, "添加附件").count(), 0);
        assert.equal(await button(section, "移除" + box).count(), 0);
        assert.deepEqual(requests, [], "Read-only history must not query current assembly rules");
      } finally {
        await history.close();
      }
    }
    const saved = async () => {
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url() === line && r.request().method() === "PUT"),
        button(page, "保存选型").click(),
      ]);
      assert(response.ok(), "Save returned " + response.status());
      await page.getByRole("tab", { name: "选型配置", exact: true, selected: false }).click();
      return (await read())[0];
    };
    await assembly.getByText(/选择产品系列/).waitFor();
    assert(await add.isDisabled());
    await option("kind", "AE", /^AE$/);
    await assembly.getByText(/门型/).waitFor();
    assert(await add.isDisabled());
    await input("quantity").fill("2");
    await input("quantity").press("Tab");
    await option("material", "SPCC", /SPCC/);
    await option("finish", "平光", /平光/);
    await door("双开门");
    for (const [field, value] of Object.entries({ width: "1000", height: "800", depth: "300", thickness: "1.5" })) {
      await input(field).fill(value);
    }
    await amounts(hinge, 6, 12);
    assert.match(await assembly.innerText(), /标配 3 项/);
    assert.match(await assembly.innerText(), /选配 0 项/);
    await assembly.scrollIntoViewIfNeeded();
    await shot("standard");
    await add.click();
    await candidate.waitFor();
    assert.equal(await picker.locator(".assembly-options button").count(), 1);
    assert.doesNotMatch(await picker.innerText(), /未匹配附件|铰链配件|手工录入|单独报价/);
    const search = picker.getByRole("searchbox", { name: "查找附件" });
    await search.fill("未匹配");
    await picker.getByText("没有匹配的附件。").waitFor();
    await search.fill("JN-ATT-011");
    await candidate.click();
    const amount = picker.getByRole("textbox", { name: /每台用量/ });
    await amount.fill("0");
    await button(picker, "加入选配").click();
    await picker.getByRole("alert").waitFor();
    await amount.fill("3");
    await button(picker, "加入选配").click();
    await picker.getByRole("alert").waitFor();
    assert.equal(await selected.count(), 0, "Incompatible quantities never enter the draft");
    await amount.fill("1");
    await shot("picker", picker);
    await button(picker, "加入选配").click();
    await picker.waitFor({ state: "hidden" });
    await amounts(selected, 1, 2);
    await add.click();
    await candidate.waitFor();
    assert(await candidate.isDisabled());
    assert.match(await candidate.innerText(), /已添加/);
    await button(picker, "取消").click();
    await button(assembly, "调整" + box).click();
    const adjust = dialog("调整附件");
    await adjust.getByRole("textbox", { name: /每台用量/ }).fill("2");
    await button(adjust, "保存调整").click();
    await amounts(selected, 2, 4);
    assert.equal(parts((await read())[0]).length, 0, "Preview does not save");
    const row = await saved();
    assert.deepEqual(parts(row).map(item => [item.id, item.perUnit]), [["accessory-rate-9101", 2]]);
    await historical(false);
    await page.reload();
    await amounts(hinge, 6, 12);
    await amounts(selected, 2, 4);
    await page.getByRole("tab", { name: "报价", exact: true }).click();
    const [pricing] = await Promise.all([
      page.waitForResponse(r => r.url() === quote + "/confirm-calculation" && r.request().method() === "POST"),
      button(page, "保存并核算").click(),
    ]);
    assert(pricing.ok(), "Confirm returned " + pricing.status());
    const { result, selection } = await pricing.json();
    assert.equal(result.total, 2050, "Two cabinets at 1000 and four boxes at 12.50, with no duplicated standards");
    assert.deepEqual(result.accessories.map(item => item.name), [box]);
    const snapshot = selection.lines[0].fields.salesAssembly;
    assert.equal(snapshot.scope, "AE-202");
    assert.equal(snapshot.standard.length, 3);
    assert.equal(snapshot.standard.find(item => item.name === "AE 箱铰链配件").total, 12);
    assert.deepEqual((await read())[0].fields.salesAssembly, snapshot);
    await historical(true);
    await legacySheets(browser, context, page.url(), quote, selection);
    await page.getByRole("tab", { name: "选型配置", exact: true }).click();
    await amounts(hinge, 6, 12);
    await option("kind", "JK", /^JK$/);
    await assembly.getByText(/暂未提供已适配/).waitFor();
    assert(await add.isDisabled());
    await amounts(selected, 2, 4);
    await option("kind", "AE", /^AE$/);
    await door("右单门");
    await amounts(hinge, 3, 6);
    await selected.getByRole("alert").filter({ hasText: /待处理/ }).waitFor();
    assert(await add.isDisabled());
    await assembly.scrollIntoViewIfNeeded();
    await shot("conflict", assembly);
    await page.route(line + "/assembly-preview", route =>
      route.fulfill({ status: 503, json: { error: "测试匹配暂不可用" } }), { times: 1 });
    await input("height").fill("590");
    await button(assembly, "重试匹配").click();
    await amounts(hinge, 2, 4);
    await amounts(selected, 2, 4);
    await input("height").fill("800");
    await door("双开门");
    await amounts(hinge, 6, 12);
    assert.equal(await selected.getByRole("alert").count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    await button(page, "逐项选型").click();
    await amounts(hinge, 6, 12);
    await amounts(selected, 2, 4);
    assert(await assembly.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await add.click();
    await candidate.waitFor();
    assert(await picker.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth));
    await shot("mobile");
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1536, height: 970 });
    await amounts(hinge, 6, 12);
    await button(assembly, "移除" + box).click();
    await selected.waitFor({ state: "detached" });
    assert.deepEqual(parts(await saved()), [], "Removal persists without adding standards");
    await amounts(hinge, 6, 12);
    await button(assembly, "添加独立附件").click();
    const standalone = dialog("添加独立附件");
    await button(standalone, "手工录入独立附件").click();
    await standalone.getByLabel("附件名称").fill("独立测试件");
    await standalone.getByLabel("规格型号").fill("DEMO-01");
    await standalone.getByLabel(/订购数量/).fill("3");
    await button(standalone, "加入报价").click();
    await standalone.waitFor({ state: "hidden" });
    const lines = await read();
    assert.equal(lines.length, 2);
    assert.equal(lines.find(item => item.fields.kind === "accessory").fields.quantity, "3");
    assert.deepEqual(parts(lines.find(item => item.fields.kind === "cabinet")), []);
    assert.deepEqual(errors, []);
    console.log("Assembly passed: AE standards, eligibility, deduplication, save/reload, pricing, history, legacy sheets, conflicts, retry, mobile, removal, standalone.");
  } catch (error) {
    await shot("failure").catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });

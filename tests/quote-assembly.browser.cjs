// python -B tests/customer_stage2_fixture.py --assembly
// Add --missing-rules to test an empty technical catalogue and recovery by saving a draft.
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
    for (const mode of ["snapshot", "scope", "mount", "revision", "quantity", "unchanged"]) {
      sample = structuredClone(selection);
      const saved = sample.lines[0].fields;
      if (mode !== "mount") {
        delete saved.mountMaterial;
        delete saved.sheetStock;
      }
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

async function recoverLegacyDraft(browser, context, address, line, row) {
  const sandbox = await browser.newContext({ storageState: await context.storageState() });
  const page = await sandbox.newPage();
  page.setDefaultTimeout(9000);
  const params = new URL(address).searchParams;
  const key = "nodo.selection.edit." + params.get("rid");
  const fields = { ...row.fields, kind: "cabinet", series: "AE", model: "AE_DOUBLE", frontDoor: "DOUBLE",
    unit: "台", quantity: "2", width: "1000", height: "800", depth: "300", thickness: "1.5", material: "镀锌板", finish: "平光" };
  delete fields.mountMaterial;
  const cache = { [row.key]: { revision: row.revision, fields } };
  await page.addInitScript(({ key, cache }) => {
    if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, JSON.stringify(cache));
  }, { key, cache });
  const writes = [];
  page.on("request", request => {
    if (request.url() === line && request.method() === "PUT") writes.push(request.url());
  });
  try {
    const pending = page.waitForRequest(line + "/assembly-preview");
    await page.goto(address);
    await page.locator('[data-spec="mountMaterial"] [role="combobox"]').filter({ hasText: "镀锌板" }).waitFor();
    const payload = (await pending).postDataJSON().fields;
    assert.equal(payload.material, "");
    assert.equal(payload.mountMaterial, "galvanized");
    await page.locator(".assembly-standard").waitFor();
    await page.reload();
    await page.locator(".assembly-standard").waitFor();
    assert.deepEqual(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)), key), cache);
    assert.deepEqual(writes, []);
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
  const mount = page.locator('.sel-specs [data-spec="mountMaterial"] [role="combobox"]');
  const plates = [
    { value: "cold_rolled", label: "冷轧板", code: 9200 },
    { value: "galvanized", label: "镀锌板", code: 9200 },
    { value: "stainless", label: "不锈钢板", code: 9300 },
  ];
  const headers = { Origin: origin, "X-NODO-Request": "selection" };
  const tab = name => page.getByRole("tab", { name, exact: true });
  async function plateChoice(plate) {
    await mount.click();
    for (const item of plates) await page.getByRole("option", { name: item.label, exact: true }).waitFor();
    await page.getByRole("option", { name: plate.label, exact: true }).click();
    await mount.filter({ hasText: plate.label }).waitFor();
    assert.equal(await input("material").count(), 0);
  }
  function checkStandard(rows, plate) {
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map(row => row.id).sort(), [plate.code, 9201, plate.code + 2].sort().map(i => "auxiliary-rate-" + i));
    assert.equal(rows.find(row => row.name === "AE 箱铰链配件").total, 12);
    assert(!rows.some(item => item.name === box));
  }
  async function addBox() {
    await add.click();
    await candidate.click();
    await picker.getByRole("textbox", { name: /每台用量/ }).fill("2");
    await button(picker, "加入选配").click();
    await picker.waitFor({ state: "hidden" });
    await amounts(selected, 2, 4);
  }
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
    let quote, line;
    async function createCabinet() {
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
      quote = origin + "/api/selection/quotes/" + params.get("rid");
      line = quote + "/lines/" + params.get("line");
    }
    await createCabinet();
    const read = async () => (await (await page.request.get(quote)).json()).lines;
    const parts = row => Object.values(row.fields.catalogParts || {}).flat();
    const blank = (await read())[0];
    const missingRules = process.argv.includes("--missing-rules");
    if (!missingRules) await recoverLegacyDraft(browser, context, page.url(), line, blank);
    assert.deepEqual((await read())[0], blank, "Restoring the old selection must not write to the quote");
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
    const saved = async (hasPrice = false) => {
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url() === line && r.request().method() === "PUT"),
        button(page, "保存选型").click(),
      ]);
      assert(response.ok(), "Save returned " + response.status());
      if (hasPrice) await page.getByRole("tab", { name: "选型配置", exact: true, selected: true }).waitFor();
      return (await read())[0];
    };
    await assembly.getByText(/选择产品系列/).waitFor();
    assert(await add.isDisabled());
    assert.equal(await input("material").count(), 0, "An empty, unclassified line has no material selector");
    await option("kind", "AE", /^AE$/);
    await assembly.getByText(/门型/).waitFor();
    assert(await add.isDisabled());
    await input("quantity").fill("2");
    await input("quantity").press("Tab");
    if (!missingRules) await plateChoice(plates[0]);
    await option("finish", "平光", /平光/);
    await door("双开门");
    for (const [field, value] of Object.entries({ width: "1000", height: "800", depth: "300", thickness: "1.5" })) {
      await input(field).fill(value);
    }
    if (missingRules) {
      const position = await page.evaluate(() => [scrollX, scrollY]);
      await button(page, "确认选型").click();
      await page.getByRole("alert").filter({ hasText: "请选择安装板材质。" }).first().waitFor();
      await page.locator('.sel-specs [data-spec="mountMaterial"] [role="combobox"]:focus').waitFor();
      assert.deepEqual(await page.evaluate(() => [scrollX, scrollY]), position);
      assert.deepEqual((await read())[0], blank);
      await plateChoice(plates[0]);
      const prompt = /保存选型.*保留草稿.*联系技术核对/;
      await assembly.getByText(prompt).waitFor();
      assert(await add.isDisabled());
      const current = new URL(page.url()).searchParams.get("line");
      const [blocked] = await Promise.all([
        page.waitForResponse(r => r.url() === line && r.request().method() === "PUT"),
        button(page, "确认选型").click(),
      ]);
      assert.equal(blocked.status(), 422);
      assert.match((await blocked.json()).error, prompt);
      await page.getByRole("alert").filter({ hasText: prompt }).first().waitFor();
      assert.equal(new URL(page.url()).searchParams.get("line"), current);
      assert.equal((await read())[0].revision, blank.revision);
      await shot("missing");
      const draft = await saved();
      assert.equal(draft.status, "draft");
      assert.equal(draft.fields.mountMaterial, "cold_rolled");
      assert.equal(draft.fields.material, "");
      assert.deepEqual(parts(draft), []);
      await page.reload();
      await assembly.getByText(prompt).waitFor();
      assert.deepEqual(errors, []);
      console.log("Missing rules block confirmation, explain how to save and keep the draft editable");
      return;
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
    async function calculate() {
      await tab("报价").click();
      await page.getByLabel("项目总运费（元）", { exact: true }).waitFor();
      assert.equal(await tab("系数").count(), 0);
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url() === quote + "/confirm-calculation" && r.request().method() === "POST"),
        page.locator(".quote-pricing-actions").getByRole("button", { name: /^(重新)?计算报价$/ }).click(),
      ]);
      return response;
    }
    for (const plate of plates) {
      let recorded = row;
      if (plate !== plates[0]) {
        await button(assembly, "移除" + box).click();
        await plateChoice(plate);
        await amounts(hinge, 6, 12);
        await addBox();
        recorded = await saved();
      }
      assert.equal(recorded.status, "draft");
      assert.equal(recorded.fields.material, "");
      assert.equal(recorded.fields.mountMaterial, plate.value);
      assert.equal(recorded.fields.sheetStock.mount.category, plate.value);
      assert(!recorded.fields.sheetStock.body && !recorded.fields.sheetStock.door);
      assert.deepEqual(parts(recorded).map(item => item.name), [box]);
      const refreshed = page.waitForResponse(line + "/assembly-preview");
      await page.reload();
      checkStandard((await (await refreshed).json()).standard, plate);
      await amounts(hinge, 6, 12);
      await amounts(selected, 2, 4);
      await mount.filter({ hasText: plate.label }).waitFor();
      assert.match(await mount.locator("..").innerText(), plate.value === "stainless" ? /不锈钢配件/ : /普钢配件/);
      await mount.scrollIntoViewIfNeeded();
      await shot("pending-" + plate.value);
      const pending = await calculate();
      assert(!pending.ok(), "An installation plate cannot set the cabinet price");
      await page.getByRole("alert").filter({ hasText: "箱体材质待定，暂不能计算柜体面价。安装板暂不单独计价。" }).first().waitFor();
      assert.deepEqual((await read())[0], recorded);
      await tab("选型配置").click();
    }

    assert.equal(await page.locator("#sales-output-technical-costing").count(), 0);
    const pricingUrl = new URL(page.url());
    pricingUrl.searchParams.set("technicalCosting", "1");
    await page.goto(pricingUrl.href);
    const costing = dialog("技术协同");
    await costing.locator(".quote-costing-request-items span[title]").first().waitFor();
    assert(await costing.locator("#quote-costing-fields").isEnabled());
    await button(costing, "取消").click();
    await costing.waitFor({ state: "hidden" });

    const drawing = { part: "f0", name: "安装板验证.png" };
    const upload = await page.request.post(line + "/files", { headers, multipart: {
      quote: JSON.stringify({ revision: (await read())[0].revision, revisionLabel: "A1", files: [drawing] }),
      f0: { name: drawing.name, mimeType: "image/png",
        buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") },
    } });
    assert(upload.ok(), "Synthetic drawing upload " + upload.status());
    await page.reload();
    await amounts(hinge, 6, 12);
    await button(page, "确认选型").click();
    await button(page, "交技术核对").click();
    const handoff = dialog("交技术核对");
    await handoff.getByLabel("要核对的问题").fill("核对安装板类型及五金配置");
    const [sent] = await Promise.all([
      page.waitForResponse(r => r.url() === origin + "/api/engineering" && r.request().method() === "POST"),
      button(handoff, "交技术核对").click(),
    ]);
    assert(sent.ok(), "Handoff returned " + sent.status());
    assert.equal((await read())[0].engineering.state, "pending");
    console.log("Three pending materials saved; legacy cache, per-unit and total counts, blocked pricing and engineering handoff passed");

    // A genuinely confirmed old enclosure has a server-side price source independent of the plate.
    await createCabinet();
    const legacy = (await read())[0];
    const oldFields = { ...legacy.fields, kind: "cabinet", series: "AE", model: "AE_DOUBLE", frontDoor: "DOUBLE",
      material: "SECC", quantity: "2", unit: "台", width: "1000", height: "800", depth: "300", thickness: "1.5", finish: "平光" };
    const seeded = await page.request.put(line, { headers, data: { revision: legacy.revision, fields: oldFields, status: "confirmed" } });
    assert(seeded.ok(), "Confirmed legacy fixture " + seeded.status());
    await page.reload();
    await amounts(hinge, 6, 12);
    let selection;
    for (const plate of plates) {
      if (plate !== plates[0]) await button(assembly, "移除" + box).click();
      await plateChoice(plate);
      await amounts(hinge, 6, 12);
      await addBox();
      const pricing = await calculate();
      assert(pricing.ok(), "Confirm returned " + pricing.status());
      const priced = await pricing.json();
      selection = priced.selection;
      assert.equal(priced.result.total, 2050, "2 enclosures at 1000 and 4 add-ons at 12.50, no plate or standard surcharges");
      assert.deepEqual(priced.result.accessories.map(item => item.name), [box]);
      const confirmed = selection.lines[0].fields;
      assert.equal(confirmed.material, "SECC");
      assert.equal(confirmed.mountMaterial, plate.value);
      assert.equal(confirmed.sheetStock.mount.category, plate.value);
      assert.equal(confirmed.salesAssembly.scope, "AE-202");
      checkStandard(confirmed.salesAssembly.standard, plate);
      assert.deepEqual((await read())[0].fields.salesAssembly, confirmed.salesAssembly);
      const pricedRow = page.locator(".quote-selection-detail-section tr").filter({ hasText: "箱体 SECC" });
      await pricedRow.filter({ hasText: "安装板 " + plate.label }).waitFor();
      assert.match(await pricedRow.innerText(), /柜体/);
      await shot("priced-" + plate.value);
      await tab("选型配置").click();
      await amounts(hinge, 6, 12);
    }
    await historical(true);
    await legacySheets(browser, context, page.url(), quote, selection);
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
    assert.deepEqual(parts(await saved(true)), [], "Removal persists without adding standards");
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

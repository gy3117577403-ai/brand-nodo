// python -B tests/customer_stage2_fixture.py --assembly
// Add --missing-rules to test an empty technical catalogue and recovery by saving a draft.
// Add --pending-review to exercise match, unmatch and rematch without a whole-part review.
// Add --door-lock for the approved MS813, MS821, linkage and price fixtures.
// Add --supplied-standards to compare the stainless AE panel against the installed BOM and supply ledger.
// Add --inner for the AE-101 inner door, its own lock dialog and saved positions.
// Optional A4 preview: NODO_TEST_MODEL_ROOT, NODO_TEST_MODEL_ASSET (stem) and NODO_TEST_VIEWER.
// NODO_PLAYWRIGHT and NODO_BROWSER select local tools. Keep optional NODO_SHOTS outside the checkout.
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");
const { NODO_FIXTURE_URL: origin, NODO_FIXTURE_PASSWORD: password, NODO_SHOTS: shots } = process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && password && process.argv.includes("--assembly"),
  "Use the isolated --assembly fixture");

async function checkCostEntries(page, costs) {
  const categories = ["材料成本", "辅材成本", "人工成本", "喷涂费用", "附件成本", "制造成本", "管理费用", "税费", "成本运费"];
  const cells = costs.locator("tbody > tr[data-cost-product]").first().locator("button[data-cost]");
  const totals = costs.locator("tfoot button.cost-entry");
  assert.deepEqual(await cells.evaluateAll(items => items.map(item => item.dataset.cost)), categories);
  assert.equal(await totals.count(), categories.length);
  for (const [index, category] of categories.entries()) {
    for (const [trigger, title] of [[cells.nth(index), category + "明细"], [totals.nth(index), category + "汇总"]]) {
      await trigger.click();
      const current = page.getByRole("dialog", { name: title, exact: true });
      await current.waitFor();
      assert.equal(await page.getByRole("dialog").count(), 1);
      await page.keyboard.press("Escape");
      await current.waitFor({ state: "detached" });
      await page.waitForFunction(button => document.activeElement === button, await trigger.elementHandle());
    }
  }
  await cells.nth(1).focus();
  await page.keyboard.press("f");
  const supplies = page.getByRole("dialog", { name: "辅材成本明细", exact: true });
  await supplies.waitFor();
  await supplies.getByRole("button", { name: "关闭辅材成本明细" }).click();
  await supplies.waitFor({ state: "detached" });
}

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
    for (const mode of ["snapshot", "scope", "mount", "cabinet", "revision", "quantity", "unchanged"]) {
      sample = structuredClone(selection);
      const saved = sample.lines[0].fields;
      if (mode !== "cabinet") delete saved.cabinetMaterial;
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
      if (mode === "unchanged") {
        await page.locator('#sales-output-progress [aria-current="step"]').filter({ hasText: "调价" }).waitFor();
        await page.locator("#sales-output-progress").getByRole("button", { name: "选型配置", exact: true }).click();
      }
      await page.locator(".quote-assembly .assembly-standard").waitFor();
      if (mode !== "unchanged") {
        assert(await submit.isDisabled(), "An old signature cannot cover " + mode);
      } else {
        const request = (await price).postDataJSON().lines[0].fields;
        assert.equal(request.frontDoor, "DOUBLE");
        assert.equal(request.thickness, "1.5");
        await submit.and(page.locator(":enabled")).waitFor({ state: "attached" });
        await page.locator('.sel-specs [data-spec="thickness"] input:visible').fill("1.6");
        await submit.and(page.locator(":disabled")).waitFor({ state: "attached" });
      }
    }
  } finally {
    await sandbox.close();
  }
}

async function recoverLegacyDraft(browser, context, address, line, row) {
  const key = "nodo.selection.edit." + new URL(address).searchParams.get("rid");
  const base = { ...row.fields, kind: "cabinet", series: "AE", model: "AE_DOUBLE", frontDoor: "DOUBLE",
    unit: "台", quantity: "2", width: "1000", height: "800", depth: "300", thickness: "1.5", finish: "平光" };
  delete base.cabinetMaterial;
  delete base.mountMaterial;
  for (const old of [{ material: "镀锌板" }, { material: "", mountMaterial: "stainless",
    sheetStock: { mount: { category: "stainless", thickness: 2.5 } } }]) {
    const sandbox = await browser.newContext({ storageState: await context.storageState() });
    const page = await sandbox.newPage();
    page.setDefaultTimeout(9000);
    const cache = { [row.key]: { revision: row.revision, fields: { ...base, ...old } } };
    await page.addInitScript(({ key, cache }) => {
      if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, JSON.stringify(cache));
    }, { key, cache });
    const writes = [];
    page.on("request", request => {
      if (request.url() === line && request.method() === "PUT") writes.push(request.url());
    });
    try {
      await page.goto(address);
      for (let i = 0; i < 2; i++) {
        if (i) await page.reload();
        await page.locator('[data-spec="cabinetMaterial"] [role="combobox"]').filter({ hasText: "选择柜体材质" }).waitFor();
        await page.locator(".quote-assembly").getByText(/补充柜体材质/).waitFor();
        assert.equal(await page.locator('[data-spec="mountMaterial"]').count(), 0);
        assert.equal(await page.locator(".assembly-standard").count(), 0);
        assert.deepEqual(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)), key), cache);
      }
      assert.deepEqual(writes, [], "Recovering plate-only drafts must not write a cabinet selection");
    } finally {
      await sandbox.close();
    }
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
  const rail = page.locator(".sel-product-rail");
  async function productCommand(name, checkEnabled) {
    await button(rail, "添加产品").click();
    const menu = page.getByRole("menu", { name: "添加产品", exact: true });
    const command = menu.getByRole("menuitem", { name, exact: true });
    if (checkEnabled === undefined) {
      await command.click();
    } else {
      await menu.getByRole("menuitem", { name, exact: true, disabled: !checkEnabled }).waitFor();
      assert.equal((await command.getAttribute("aria-disabled")) === "true", !checkEnabled);
      await page.keyboard.press("Escape");
    }
    await menu.waitFor({ state: "hidden" });
  }
  const checkStandalone = enabled => productCommand("新增独立附件", enabled);
  async function openPicker(name) {
    assert.equal(await button(assembly, "添加独立附件").count(), 0);
    if (name === "添加独立附件") await productCommand("新增独立附件");
    else await button(assembly, name).click();
  }
  const input = name => page.locator('.sel-specs [data-spec="' + name + '"] input:visible');
  const optional = assembly.locator(".assembly-selected");
  const selected = optional.getByRole("list", { name: "选配清单" }).locator(":scope > li").filter({ hasText: box });
  const hinge = assembly.getByRole("list", { name: "标配清单" }).locator(":scope > li").filter({ hasText: "AE 箱铰链配件" });
  const add = button(assembly, "添加附件");
  const picker = dialog("添加附件");
  const choice = popup => popup.locator(".assembly-options button[aria-pressed]").filter({ hasText: box });
  const candidate = choice(picker);
  const withModel = Boolean(process.env.NODO_TEST_MODEL_ASSET);
  const meshes = [];
  let inspecting = false;
  page.on("request", request => {
    const url = new URL(request.url());
    if (!/^\/api\/price-library\/asset\/[^/]+\/mesh$/.test(url.pathname)) return;
    if (!inspecting) errors.push("Mesh requested outside a model preview");
    meshes.push(url);
  });
  function checkParts(groups) {
    for (const part of Object.values(groups || {}).flat()) {
      for (const key of ["imageUrl", "image2x", "meshUrl", "previewKind", "modelCode", "customModel", "asset"]) {
        assert(!Object.hasOwn(part, key), "Unexpected preview metadata in quote: " + key);
      }
    }
  }
  const cabinet = page.locator('.sel-specs [data-spec="cabinetMaterial"] [role="combobox"]');
  const materials = [
    { value: "cold_rolled", label: "冷轧板", code: 9200, total: 2050 },
    { value: "stainless", label: "不锈钢板", code: 9300, total: 3050 },
    { value: "galvanized", label: "镀锌板", code: 9200 },
  ];
  const [cold, stainless, galvanized] = materials;
  const headers = { Origin: origin, "X-NODO-Request": "selection" };
  const tab = name => page.getByRole("tab", { name, exact: true });
  async function chooseCabinet(material) {
    await cabinet.click();
    for (const item of materials) await page.getByRole("option", { name: item.label, exact: true }).waitFor();
    await page.getByRole("option", { name: material.label, exact: true }).click();
    await cabinet.filter({ hasText: material.label }).waitFor();
    // A direct fill can move focus through the closing Radix menu before it releases the page.
    await cabinet.and(page.locator(":focus")).waitFor();
    assert.equal(await input("material").count(), 0);
    assert.equal(await page.locator('[data-spec="mountMaterial"]').count(), 0);
  }
  function checkStandard(rows, material) {
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map(row => row.id).sort(), [material.code, 9201, material.code + 2].sort().map(i => "auxiliary-rate-" + i));
    assert.equal(rows.find(row => row.name === "AE 箱铰链配件").total, 12);
    assert(!rows.some(item => item.name === box));
  }
  function checkCabinet(fields, material, grade = material.label) {
    assert.equal(fields.cabinetMaterial, material.value);
    assert.equal(fields.material, grade);
    assert.equal(fields.sheetStock.body.category, material.value);
    assert.equal(fields.sheetStock.door?.category ?? fields.sheetStock.body.category, material.value);
    assert.equal(fields.mountMaterial, "galvanized");
    assert.equal(fields.sheetStock.mount.category, "galvanized");
  }
  async function preview(popup, action) {
    const row = popup.locator(".assembly-options li").filter({ hasText: box });
    const thumb = row.locator(":scope > button.assembly-thumb");
    const inspect = row.locator(":scope > button.assembly-inspect");
    const trigger = action === "thumb" ? thumb : inspect;
    const narrow = page.viewportSize().width === 390;
    const params = new URL(page.url()).searchParams;
    const checkAsset = (url, kind) => {
      assert(url, "Missing " + kind + " request");
      assert.equal(url.origin, origin);
      assert.equal(url.pathname, "/api/price-library/asset/accessory-rate-9101/" + kind);
      assert.equal(url.searchParams.get("quote"), params.get("rid"));
      assert.equal(url.searchParams.get("line"), params.get("line"));
      assert(url.searchParams.get("assemblyPreview"));
    };
    await inspect.waitFor();
    assert.equal(await row.locator(":scope > button[aria-pressed]").count(), 1);
    assert.equal(await inspect.innerText(), "查看预览");
    const source = await thumb.locator("img").evaluate(async img => { await img.decode(); return img.currentSrc; });
    checkAsset(new URL(source), "thumbnail");
    const fits = target => target.evaluate(el => el.scrollWidth <= el.clientWidth + 1
      && el.getBoundingClientRect().left >= -1 && el.getBoundingClientRect().right <= innerWidth + 1);
    if (narrow) {
      assert(await fits(popup) && await fits(row));
      // Empty categories are hidden. A single compatible item can fit without a scrollbar.
      const { offset, overflow } = await popup.locator(".assembly-areas").evaluate(el => {
        el.scrollTop = 12;
        return { offset: el.scrollTop, overflow: el.scrollHeight > el.clientHeight };
      });
      assert.equal(offset > 0, overflow);
    }
    const state = () => popup.evaluate(el => ({
      search: el.querySelector('input[type="search"]').value,
      scroll: el.querySelector(".assembly-areas").scrollTop,
      selected: el.querySelector(".assembly-options button[aria-pressed]").getAttribute("aria-pressed"),
      quantity: el.querySelector(".assembly-pick-quantity input")?.value,
      disabled: el.querySelector('button[type="submit"]').disabled,
    }));
    await trigger.hover();
    const before = await state();
    const model = page.locator('.assembly-model-dialog[role="dialog"]');
    inspecting = true;
    if (action === "thumb") await trigger.click();
    else await trigger.press("Enter");
    await model.locator("canvas:visible").first().waitFor();
    checkAsset(meshes.at(-1), "mesh");
    assert(await fits(model));
    await button(model, "复位视角").click();
    if (narrow || action === "inspect") {
      await shot((popup === picker ? "attached" : "standalone") + (narrow ? "-mobile" : "") + "-model", model);
    }
    await button(model, "全屏查看").click();
    await button(model, "退出全屏").waitFor();
    if (action === "thumb") {
      await button(model, "退出全屏").click();
      await button(model, "关闭模型预览").click();
    } else {
      await page.keyboard.press("Escape");
      await button(model, "全屏查看").waitFor();
      await page.keyboard.press("Escape");
    }
    await model.waitFor({ state: "hidden" });
    inspecting = false;
    await trigger.and(page.locator(":focus")).waitFor();
    assert.deepEqual(await state(), before, "Preview must preserve the picker and its inputs");
  }
  async function checkAreas(popup) {
    const areas = popup.getByRole("group", { name: "已适配的附件" });
    await areas.locator(".assembly-area").first().waitFor();
    const titles = await areas.locator(".assembly-area").evaluateAll(nodes => nodes.map(n => n.textContent.replace(/\d+$/, "")));
    assert.equal(titles.length, new Set(titles).size);
    assert(!titles.includes("外门板"));
    await shot(popup === picker ? "attached-areas" : "separate-areas", popup);
    await popup.getByRole("searchbox", { name: "查找附件" }).fill("JN-ATT-011");
    await choice(areas).waitFor();
    assert.equal(await areas.locator(".assembly-options button[aria-pressed]").count(), 1);
    if (withModel) await preview(popup, "thumb");
    else {
      await areas.locator(".assembly-thumb").filter({ hasText: "暂无预览" }).waitFor();
      assert.equal(await areas.locator(".assembly-inspect").count(), 0);
    }
  }
  async function addBox() {
    await add.click();
    await picker.getByRole("searchbox", { name: "查找附件" }).fill("JN-ATT-011");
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
  const ownAmounts = row => row.locator(":scope > .assembly-amounts, :scope > .assembly-adjust > .assembly-amounts");
  async function amounts(row, perUnit, total, unit = "件") {
    await ownAmounts(row).locator('[aria-label="每台用量"]').filter({ hasText: perUnit + " " + unit }).waitFor();
    assert.equal(await ownAmounts(row).locator('[aria-label="整单用量"]').textContent(), total + " " + unit);
  }
  async function singleAmount(row, count) {
    await ownAmounts(row).locator('[aria-label="用量"]').waitFor();
    assert.equal(await ownAmounts(row).innerText(), count + " 件");
    assert.equal(await assembly.locator('.assembly-row-labels, [aria-label="整单用量"], [aria-label="每台用量"]').count(), 0);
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
      const entry = page.locator("#sales-workspace-config").getByRole("form", { name: "新增产品" });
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
    const doorLocks = process.argv.includes("--door-lock");
    const innerMode = process.argv.includes("--inner");
    const suppliedStandards = process.argv.includes("--supplied-standards") || innerMode;
    const pendingReview = process.argv.includes("--pending-review");
    if (!missingRules && !doorLocks && !pendingReview && !suppliedStandards) await recoverLegacyDraft(browser, context, page.url(), line, blank);
    assert.deepEqual((await read())[0], blank, "Restoring the old selection must not write to the quote");
    async function historical(hasSnapshot) {
      const url = new URL(page.url());
      url.searchParams.set("quoteHistory", "1");
      const history = await context.newPage();
      history.setDefaultTimeout(9000);
      const requests = [];
      history.on("request", r => { if (r.url() === line + "/assembly-preview") requests.push(r.url()); });
      try {
        await history.goto(url.href);
        const section = history.locator(".quote-assembly");
        if (hasSnapshot) {
          await section.getByText("确认时的标配").waitFor();
          const standard = section.getByRole("button", { name: /标配\s*\d+\s*项/ });
          if (await standard.getAttribute("aria-expanded") === "false") await standard.click();
          if (doorLocks) {
            await section.getByRole("list", { name: "标配清单" }).getByText("MS821 大锁", { exact: true }).waitFor();
            assert.equal((await section.innerText()).match(/MS821/g)?.length, 1);
            assert.equal(await button(section, "换锁").count(), 0);
            await history.keyboard.press("l");
            assert.equal(await history.getByRole("dialog", { name: "更换标配门锁" }).count(), 0);
          }
          await amounts(section.getByRole("list", { name: "标配清单" }).locator(":scope > li").filter({ hasText: "AE 箱铰链配件" }), 6, 12);
          await shot("history", section);
        } else {
          await section.getByText(/历史选型未记录标配明细/).waitFor();
          assert.equal(await section.getByRole("list", { name: "标配清单" }).count(), 0);
        }
        assert.equal(await button(section, "添加附件").count(), 0);
        assert.equal(await button(section, "换锁").and(history.locator(":enabled")).count(), 0);
        assert.equal(await button(section, "移除" + box).count(), 0);
        assert.deepEqual(requests, [], "Read-only history must not query current assembly rules");
      } finally {
        await history.close();
      }
    }
    const saved = async (hasPrice = false) => {
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url() === line && r.request().method() === "PUT"),
        button(page, "暂存").click(),
      ]);
      assert(response.ok(), "Save returned " + response.status());
      checkParts(response.request().postDataJSON().fields.catalogParts);
      if (hasPrice) await page.getByRole("tab", { name: "选型配置", exact: true, selected: true }).waitFor();
      return (await read())[0];
    };
    await assembly.getByText(/选择产品系列/).waitFor();
    assert(await add.isDisabled());
    assert.equal(await input("material").count(), 0, "An empty, unclassified line has no material selector");
    await option("kind", "AE", /^AE$/);
    if (suppliedStandards) {
      const title = page.locator(".sel-form-title");
      const edit = title.getByRole("button", { name: /编辑产品名称/ });
      await edit.waitFor();
      assert.doesNotMatch(await title.innerText(), /配置中|新增产品/);
      await button(rail, "添加产品").waitFor();
      await rail.getByText(/配置中/).waitFor();
      for (const name of ["重命名产品", "新增产品"]) {
        if (name === "重命名产品") await edit.click();
        else await productCommand("新增柜体产品");
        const form = page.getByRole("form", { name, exact: true });
        await button(form, "取消").click();
        await edit.waitFor();
      }
      const field = page.locator('[data-spec="cabinetMaterial"]');
      assert.doesNotMatch(await field.innerText(), /安装板|配件随柜体材质匹配/);
      await chooseCabinet(stainless);
      assert.doesNotMatch(await field.innerText(), /安装板|门板同材|不锈钢配件/);
      await option("finish", "平光", /平光/);
      await door("左单门");
      const preview = () => page.waitForResponse(r => r.url() === line + "/assembly-preview" && r.ok());
      const list = assembly.getByRole("list", { name: "标配清单" });
      const trigger = button(assembly, "换锁");
      async function verify(response, size, amount) {
        const fields = response.request().postDataJSON().fields;
        const { standard, processes, configuration } = await response.json();
        assert.deepEqual(configuration, {target:"AE-101",revision:0});
        assert.equal(processes.length, 1);
        assert.equal(processes[0].perUnit, 5.45441);
        assert(!Object.hasOwn(processes[0], "price"));
        assert.equal(standard.length, size);
        await list.waitFor();
        const rows = list.locator(":scope > li");
        const single = standard.filter(item => !["30199000155", "30199000156"].includes(item.code));
        const rods = standard.some(item => item.code === "30199000155");
        const foam = rows.filter({ hasText: /发泡/ });
        await foam.waitFor();
        assert.equal(await foam.locator(".assembly-amounts").innerText(), "5.45441 米");
        await assembly.getByRole("button", { name: "标配 " + (single.length + 1) + " 项", exact: true }).waitFor();
        assert.equal(await rows.count(), single.length + 1);
        for (const [index, item] of single.entries()) {
          const row = rows.nth(index);
          assert.equal(await row.locator("[title]").first().evaluate(node => node.firstChild.textContent), item.name);
          await singleAmount(row, item.perUnit);
        }
        if (rods) {
          const pair = rows.filter({ hasText: "MS821" }).locator(":scope > .assembly-children > li").filter({ hasText: "配套锁杆" });
          assert.equal(await pair.count(), 1);
          assert.equal(await pair.locator(".assembly-amounts").innerText(), "1 套");
          assert.doesNotMatch(await pair.innerText(), /155|156/);
        }
        assert.equal(await trigger.count(), 1);
        assert.equal(await button(list, "换锁").count(), size === 1 ? 0 : 1);
        assert.equal(await optional.count(), 0);
        assert.deepEqual(Object.values(fields.catalogParts || {}).flat(), []);
        const costs = await page.request.post(line + "/material-preview", {
          headers, data: { fields, revision: blank.revision, partsOnly: true },
        });
        assert(costs.ok(), "Read the same configuration from the supply ledger");
        const { supplies } = await costs.json();
        assert.equal(supplies.rows.filter(item => item.name.includes("发泡")).length, 1);
        assert.equal(supplies.subtotal, amount);
        for (const item of standard) {
          assert.equal(supplies.rows.filter(part => part.id === item.id).length, 1, item.name);
        }
      }
      for (const [key, value] of Object.entries({ width: "1000", height: "1800", thickness: "1.5" })) {
        await input(key).fill(value);
      }
      const initial = preview();
      await input("depth").fill("600");
      const installed = await initial;
      const catalogue = (await installed.json()).options;
      if (innerMode) {
        const leaf = catalogue.find(item => item.name === "内门板");
        assert(leaf, "The confirmed AE-101 leaf must be available for this cabinet");
        assert(!catalogue.some(item => item.id.startsWith("inner:")), "Inner positions are not additional products");
        await openPicker("添加附件");
        await picker.getByRole("searchbox", { name: "查找附件" }).fill(leaf.code);
        await picker.locator(".assembly-choose").filter({ hasText: leaf.code }).click();
        const [attached] = await Promise.all([preview(), button(picker, "加入选配").click()]);
        const response = await attached.json();
        assert.deepEqual(response.invalid, []);
        assert.equal(response.innerEquipment?.parentItemId, leaf.id);
        assert.deepEqual([...response.innerEquipment.options].sort(), ["brace", "hinges", "lift", "lock", "strip"]);
        assert.equal(response.processes.filter(p => p.inner && p.parentItemId === leaf.id).length, 1);
        await picker.waitFor({ state: "hidden" });

        const children = optional.getByRole("list", { name: "内门板配件", exact: true });
        const outer = list.locator(".assembly-door-lock");
        const open = button(optional, "为内门板添加附件");
        const panel = dialog("为内门板添加附件");
        const controls = panel.getByRole("group", { name: "内门配件", exact: true });
        const toggle = name => controls.getByRole("checkbox", { name, exact: true });
        const mode = name => button(controls, name);
        const pressed = name => mode(name).getAttribute("aria-pressed");
        await children.getByText("内门立柱", { exact: true }).waitFor();
        assert.equal(await children.getByText(/发泡/).count(), 1);
        assert.match(await outer.innerText(), /外门.*MS821/);
        assert.doesNotMatch(await children.innerText(), /MS821|锁杆/);

        await open.click();
        await controls.waitFor();
        assert.equal(await toggle("内门锁").isChecked(), false);
        assert.equal(await toggle("铰链").isChecked(), true);
        assert.equal(await pressed("不装"), "true");
        await toggle("铰链").click();
        await toggle("门安装条").click();
        assert(await toggle("弯角件").isChecked());
        assert(await toggle("弯角件").isDisabled());
        await mode("MS813").click();
        await button(panel, "取消").click();
        await panel.waitFor({ state: "hidden" });
        assert.doesNotMatch(await children.innerText(), /MS813|安装条|弯角件/);

        await open.click();
        await controls.waitFor();
        assert(await toggle("铰链").isChecked());
        assert.equal(await toggle("门安装条").isChecked(), false);
        assert.equal(await pressed("不装"), "true");
        await toggle("内门锁").click();
        assert.equal(await pressed("按门高"), "true");
        await mode("MS821").click();
        assert.equal(await pressed("MS821"), "true");
        const priceMode = process.argv.includes("--temporary-prices");
        if (priceMode) {
          await toggle("门安装条").click();
          await toggle("提升器").click();
        }
        await shot("inner-lock-dialog", panel);
        const [changed] = await Promise.all([preview(), button(panel, "确认配置").click()]);
        const fitted = await changed.json();
        assert.deepEqual(fitted.invalid, []);
        assert.equal(fitted.innerEquipment?.settings.lock, "MS821");
        await panel.waitFor({ state: "hidden" });
        await children.getByText(/MS821/).waitFor();
        assert.match(await children.innerText(), /锁杆/);
        assert.match(await outer.innerText(), /外门.*MS821/);
        await shot("inner-installed", assembly);
        if (priceMode) {
          const sheet = dialog("附件价格明细");
          const input = sheet.getByRole("textbox", { name: /弯角件 临时单价/ });
          const pendingOnly = button(sheet, "只看待补价");
          const commit = async action => {
            const [response] = await Promise.all([
              page.waitForResponse(r => r.url() === quote + "/confirm-calculation" && r.request().method() === "POST"),
              action(),
            ]);
            assert(response.ok(), await response.text());
            await sheet.getByText("已应用", { exact: true }).waitFor();
          };
          await button(assembly, "价格明细").click();
          await input.waitFor();
          assert.equal(await input.inputValue(), "");
          await pendingOnly.click();
          await input.fill("12.50");
          await commit(() => input.press("Enter"));
          assert.equal(Number(await input.inputValue()), 12.5);
          assert.match(await sheet.locator(".accessory-price-row").filter({ hasText: "内门弯角件" }).innerText(), /25\.00/);
          const [previewPrice] = await Promise.all([
            page.waitForResponse(r => r.url() === quote + "/calculate-sales" && r.request().method() === "POST"),
            button(sheet, "重新取价").click(),
          ]);
          assert.equal(previewPrice.request().postDataJSON().refreshSalesPrices, true);
          await sheet.getByText("已重新取价", { exact: true }).waitFor();
          assert.equal(Number(await input.inputValue()), 12.5);
          await shot("temporary-price", sheet);
          await pendingOnly.click();
          assert.equal(await input.count(), 0);
          await pendingOnly.click();
          await button(sheet, "修改记录").click();
          assert.match(await sheet.innerText(), /12\.50/);
          await button(sheet, "返回明细").click();
          await sheet.getByRole("button", { name: /弯角件 恢复库价/ }).click();
          await commit(() => button(sheet, "应用").click());
          assert.equal(await input.inputValue(), "");
          await button(sheet, "关闭").click();
          assert.deepEqual(errors, []);
          console.log("PASS AE-101 pending filter, Enter, per-position pricing, history and restore.");
          return;
        }
        const stored = await saved();
        assert.equal(stored.fields.innerEquipment.lock, "MS821");
        assert.deepEqual(parts(stored).map(p => p.id), [leaf.id], "Do not duplicate inner equipment in manual picks");
        await page.reload();
        await children.getByText(/MS821/).waitFor();
        await open.click();
        await controls.waitFor();
        assert.equal(await pressed("MS821"), "true");
        await mode("不装").click();
        assert.equal(await toggle("内门锁").isChecked(), false);
        await button(panel, "确认配置").click();
        await panel.waitFor({ state: "hidden" });
        assert.doesNotMatch(await children.innerText(), /MS821|锁杆/);
        assert.match(await outer.innerText(), /外门.*MS821/);
        await button(optional, "移除内门板").click();
        await optional.waitFor({ state: "hidden" });
        const removed = await saved();
        assert.deepEqual(parts(removed), []);
        assert(!removed.fields.innerEquipment, "Removing the panel must also clear its configuration");
        assert.deepEqual(errors, []);
        console.log("PASS AE-101 1000×1800×600 inner equipment: independent lock, posts, seal, cancel, reload and removal.");
        return;
      }
      assert.deepEqual(catalogue.map(part => part.name).sort(), ["A4 资料盒", "AE 箱铰链管", "吊环"]);
      const boxCode = "JN-ATT-011";
      const ringCode = "30315000020";
      const twoCodes = [boxCode, ringCode].sort();
      const options = popup => popup.locator(".assembly-options .assembly-choose");
      const search = popup => popup.getByRole("searchbox", { name: "查找附件" });
      async function pick(popup, code) {
        await search(popup).fill(code);
        await options(popup).filter({ hasText: code }).click();
      }
      const matching = [];
      const batches = [];
      page.on("request", request => {
        if (request.url() === line + "/assembly-preview") matching.push(request);
        if (request.url() === quote + "/lines" && request.method() === "POST") batches.push(request);
      });
      await verify(installed, 4, 54.60);
      await shot("supplied-standards", assembly);
      let remembered;
      for (const [index, name] of ["添加附件", "添加附件", "添加独立附件"].entries()) {
        const before = matching.length;
        await openPicker(name);
        const popup = dialog(name);
        const expanded = popup.locator('button[aria-expanded="true"] [data-category]');
        if (index === 0) {
          const collapsed = popup.locator('button[aria-expanded="false"]:has([data-category])').first();
          await collapsed.click();
          remembered = await expanded.getAttribute("data-category");
        } else if (index === 1) {
          assert.equal(await expanded.getAttribute("data-category"), remembered);
          assert.equal(await popup.locator(".assembly-pick-quantity").count(), 0);
        }
        await search(popup).fill(boxCode);
        await popup.locator(".assembly-options").getByText(/A4 资料盒/).first().waitFor();
        await search(popup).fill("吊环");
        await popup.locator(".assembly-options").getByText(/吊环/).first().waitFor();
        for (const value of ["MS821", "吊环加强板", "配套锁杆"]) {
          await search(popup).fill(value);
          await popup.getByText("没有匹配的附件。").waitFor();
        }
        if (index === 0) {
          await pick(popup, boxCode);
          await pick(popup, ringCode);
          await button(popup, "清空").click();
          assert.equal(await popup.locator(".assembly-pick-quantity").count(), 0);
          assert(await button(popup, "加入选配").isDisabled());
          await pick(popup, boxCode);
        }
        await button(popup, "取消").click();
        await popup.waitFor({ state: "hidden" });
        if (index === 1) assert.equal(matching.length, before, "Reopening unchanged options may check version only");
        assert.equal(await optional.count(), 0, "Cancelled selections never enter the cabinet");
      }
      for (const [label, size, amount] of [["MS813 小方锁", 2, 43], ["本柜不装锁", 1, 20], ["恢复随规格", 4, 54.60]]) {
        await trigger.click();
        const menu = dialog("更换标配门锁");
        const next = preview();
        await button(menu, label).click();
        await menu.waitFor({ state: "hidden" });
        await verify(await next, size, amount);
      }
      assert.deepEqual((await read())[0], blank);
      await openPicker("添加附件");
      await pick(picker, ringCode);
      await pick(picker, boxCode);
      const onlySelected = button(picker, "只看已选");
      await onlySelected.click();
      await picker.getByText("已选 2 项", { exact: true }).waitFor();
      await shot("multi-picked", picker);
      assert.equal(await options(picker).count(), 2);
      assert.equal(await picker.locator('.assembly-choose[aria-pressed="true"]').count(), 2);
      await options(picker).filter({ hasText: boxCode }).click();
      assert.equal(await options(picker).count(), 1);
      assert.match(await options(picker).innerText(), /吊环/);
      await onlySelected.click();
      await pick(picker, boxCode);
      const beforeBatch = matching.length;
      await button(picker, "加入选配").click();
      const plate = optional.getByRole("list", { name: "吊环配件" }).getByText("吊环加强板", { exact: true });
      await plate.waitFor();
      assert.equal(matching.length - beforeBatch, 1, "One fit check for the complete selection");
      const posted = matching[beforeBatch].postDataJSON().fields.catalogParts;
      assert.deepEqual(Object.values(posted).flat().map(p => p.code).sort(), twoCodes);
      const attached = await saved();
      assert.deepEqual(parts(attached).map(p => p.code).sort(), twoCodes);
      assert.equal(parts(attached).find(p => p.code === ringCode).perUnit, 4);
      await page.reload();
      await plate.waitFor();
      // Free these two actual, compatible items for a separate batch on the same cabinet.
      for (const code of twoCodes) {
        await button(optional, "移除" + catalogue.find(item => item.code === code).name).click();
      }
      await optional.waitFor({ state: "hidden" });
      await plate.waitFor({ state: "hidden" });
      assert.deepEqual(parts(await saved()), []);
      await openPicker("添加独立附件");
      const loose = dialog("添加独立附件");
      await pick(loose, boxCode);
      await loose.getByRole("textbox", { name: /独立数量/ }).fill("3");
      await pick(loose, ringCode);
      const basket = loose.locator(".assembly-pick-quantity");
      await basket.filter({ hasText: "吊环" }).getByRole("textbox").fill("7");
      await button(loose, "只看已选").click();
      assert.equal(await options(loose).count(), 2);
      assert.equal(await basket.filter({ hasText: "A4" }).getByRole("textbox").inputValue(), "3");
      assert.equal(await basket.filter({ hasText: "吊环" }).getByRole("textbox").inputValue(), "7");
      await button(loose, "添加独立附件").click();
      await loose.waitFor({ state: "hidden" });
      assert.equal(batches.length, 1, "One write for both standalone accessories");
      const submitted = batches[0].postDataJSON();
      assert.equal(submitted.cabinetSource.key, attached.key);
      assert.equal(submitted.products.length, 2);
      assert.equal(new Set(submitted.products.map(item => item.key)).size, 2);
      for (const product of submitted.products) checkParts(product.selectionFields.catalogParts);
      const inserted = await read();
      assert.equal(inserted.length, 3);
      assert.deepEqual(parts(inserted.find(item => item.key === attached.key)), []);
      const extras = inserted.filter(item => item.fields.accessorySource === attached.key);
      assert.equal(extras.length, 2);
      assert.deepEqual(extras.map(item => {
        const [part] = parts(item);
        assert.equal(parts(item).length, 1);
        return [part.code, item.fields.quantity, part.perUnit];
      }).sort(), [[boxCode, "3", 1], [ringCode, "7", 1]].sort());
      assert.deepEqual(errors, []);
      console.log("AE 1000×1800×600: panel matches all installed standards, each charged once as supplies, lock links restored.");
      return;
    }
    await assembly.getByText(/门型/).waitFor();
    assert(await add.isDisabled());
    await input("quantity").fill("2");
    await input("quantity").press("Tab");
    if (!missingRules) await chooseCabinet(cold);
    await input("finish").click();
    await option("finish", "平光", /平光/);
    await input("finish").and(page.locator('[aria-expanded="false"]')).waitFor();
    const finishes = page.locator(".sel-finishes");
    const changeMarkers = finishes.getByRole("img", { name: /已修改，原值为/ });
    assert.equal(await changeMarkers.count(), 0, "First entry is not a revision");
    assert.doesNotMatch(await finishes.innerText(), /已改/);
    assert.deepEqual(await finishes.locator("label").allTextContents(), ["柜体材质", "表面处理", "色号"]);
    await door("双开门");
    for (const [field, value] of Object.entries({ width: "1000", height: "800", depth: "300", thickness: "1.5" })) {
      await input(field).fill(value);
    }
    if (missingRules) {
      const position = await page.evaluate(() => [scrollX, scrollY]);
      await page.locator(".sel-save-actions").getByRole("button", { name: "保存并计算", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: "请选择柜体材质。" }).first().waitFor();
      await page.locator('.sel-specs [data-spec="cabinetMaterial"] [role="combobox"]:focus').waitFor();
      assert.deepEqual(await page.evaluate(() => [scrollX, scrollY]), position);
      assert.deepEqual((await read())[0], blank);
      await chooseCabinet(galvanized);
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
      checkCabinet(draft.fields, galvanized);
      assert.deepEqual(parts(draft), []);
      await page.reload();
      await assembly.getByText(prompt).waitFor();
      assert.deepEqual(errors, []);
      console.log("Missing rules block confirmation, explain how to save and keep the draft editable");
      return;
    }
    await amounts(hinge, 6, 12);
    assert.match(await assembly.innerText(), /标配 3 项/);
    assert.equal(await optional.count(), 0, "Hide the entire optional section until the first selection");
    const checkLabels = async () => {
      assert.doesNotMatch(await assembly.innerText(), /已含，不重复计价|只按选配用量另计|尚未添加选配|随规格|单独报价/);
      assert.equal(await assembly.locator(".assembly-heading small, .assembly-standard [aria-expanded] small").count(), 0);
    };
    await checkLabels();
    await shot("empty", assembly);
    if (pendingReview) {
      const prompt = "当前配置暂无已适配的选配件";
      const refresh = button(assembly, "重新匹配");
      const endpoint = origin + "/api/price-library/materials/mount-directory";
      const office = await browser.newContext();
      const key = "accessory-rate-9101";
      const scope = "AE-202";
      async function match(enabled) {
        const directory = await office.request.get(endpoint);
        assert(directory.ok(), "Read technical matches");
        const { revision, adaptations } = await directory.json();
        const response = await office.request.post(endpoint, {
          headers: { Origin: origin, "X-NODO-Request": "prices" },
          data: { id: key, scope, revision, kind: "material", task: enabled ? "match" : "unmatch",
            matchToken: adaptations[key].matchToken },
        });
        assert(response.ok(), "Technical match returned " + response.status());
        assert.equal((await response.json()).scopes.includes(scope), enabled);
      }
      try {
        const session = await office.request.post(origin + "/login", {
          headers: { Origin: origin }, form: { username: "crm-admin", password }, maxRedirects: 0,
        });
        assert.equal(session.status(), 303);
        await assembly.getByText(prompt, { exact: true }).waitFor();
        assert(await add.isDisabled());
        await checkStandalone(false);
        assert.equal(await add.getAttribute("title"), prompt);
        assert.doesNotMatch(await assembly.innerText(), /暂无可单独添加的适配件|试装资料盒/);
        await shot("pending-review", assembly);
        const draft = await saved();
        assert.deepEqual(parts(draft), []);
        await refresh.waitFor();
        await match(true);
        const response = page.waitForResponse(r => r.url() === line + "/assembly-preview"
          && r.request().postDataJSON().revision === draft.revision);
        await refresh.click();
        const active = await (await response).json();
        checkStandard(active.standard, cold);
        assert.deepEqual(active.options.map(p => p.id), [key]);
        for (const name of ["添加附件", "添加独立附件"]) {
          await openPicker(name);
          const popup = dialog(name);
          await popup.getByRole("searchbox", { name: "查找附件" }).fill("JN-ATT-011");
          await choice(popup).waitFor();
          assert.equal(await choice(popup).getAttribute("aria-pressed"), "false");
          // The match can be revoked while either picker is still open.
          await choice(popup).click();
          await match(false);
          const submit = button(popup, name === "添加附件" ? "加入选配" : name);
          await submit.click();
          await popup.getByRole("alert").filter({ hasText: "未适配当前柜型" }).waitFor();
          assert.equal(await choice(popup).count(), 0);
          assert(await submit.isDisabled());
          assert.deepEqual(await read(), [draft]);
          await shot(name === "添加附件" ? "revoked-attached" : "revoked-independent", popup);
          await match(true);
          await button(popup, "重新匹配").click();
          await choice(popup).waitFor();
          await button(popup, "取消").click();
          await popup.waitFor({ state: "hidden" });
        }
        await match(false);
        const rematched = page.waitForResponse(line + "/assembly-preview");
        await page.reload();
        const revoked = await (await rematched).json();
        checkStandard(revoked.standard, cold);
        assert.deepEqual(revoked.options, []);
        await amounts(hinge, 6, 12);
        assert(await add.isDisabled());
        await checkStandalone(false);
        await match(true);
        await refresh.click();
        await page.waitForFunction(() => [...document.querySelectorAll(".quote-assembly button")]
          .some(b => b.textContent.trim() === "添加附件" && !b.disabled));
        await checkStandalone(true);
        assert.deepEqual((await read())[0], draft, "Match changes do not rewrite a sales draft");
        assert.deepEqual(errors, []);
        console.log("PASS both pickers follow technical matching, stale additions rejected, draft preserved");
        return;
      } finally {
        await office.close();
      }
    }
    if (doorLocks) {
      assert.equal(await assembly.locator(".assembly-door-lock > small").count(), 0);
      await shot("standard-compact", assembly);
      await checkDoorLocks();
      assert.deepEqual(errors, []);
      console.log("PASS AE door lock selection, persisted standards, history, pricing, door and product changes");
      return;
    }
    const lockRow = assembly.getByRole("list", { name: "标配清单" }).locator(":scope > li").filter({ hasText: "MS813" });
    assert(await button(lockRow, "换锁").isDisabled(), "Without an approved lock model the standard lock is read-only");
    await assembly.getByText(/暂无可更换的已适配门锁/).waitFor();
    await assembly.scrollIntoViewIfNeeded();
    await shot("standard");
    await add.click();
    await checkAreas(picker);
    assert.doesNotMatch(await picker.innerText(), /未匹配附件|铰链配件|手工录入|单独报价/);
    const search = picker.getByRole("searchbox", { name: "查找附件" });
    await search.fill("未匹配");
    await picker.getByText("没有匹配的附件。").waitFor();
    await search.fill("JN-ATT-011");
    await candidate.click();
    const amount = picker.getByRole("textbox", { name: /每台用量/ });
    await candidate.click();
    assert.equal(await candidate.getAttribute("aria-pressed"), "false", "A second click clears the attached choice");
    await amount.waitFor({ state: "hidden" });
    assert(await button(picker, "加入选配").isDisabled());
    await candidate.click();
    assert(await amount.isVisible());
    assert(await button(picker, "加入选配").isEnabled());
    if (withModel) {
      await amount.fill("2");
      await page.route("**/asset/accessory-rate-9101/mesh?*", route => route.fulfill({ status: 409 }), { times: 1 });
      inspecting = true;
      await picker.locator(".assembly-inspect").click();
      const rematch = page.waitForResponse(line + "/assembly-preview");
      await button(page.locator(".assembly-model-dialog"), "重新匹配").click();
      assert((await rematch).ok());
      await candidate.waitFor();
      inspecting = false;
      assert.equal(await search.inputValue(), "JN-ATT-011");
      assert.equal(await amount.inputValue(), "2");
      assert.equal(await candidate.getAttribute("aria-pressed"), "true");
      await preview(picker, "inspect");
    }
    await amount.fill("0");
    await button(picker, "加入选配").click();
    await picker.getByRole("alert").waitFor();
    await amount.fill("3");
    await button(picker, "加入选配").click();
    await picker.getByRole("alert").waitFor();
    assert.equal(await optional.count(), 0, "Rejected quantities must not reveal the optional section");
    await amount.fill("1");
    assert.match(await picker.locator(".assembly-pick-quantity").innerText(), /整单\s*2 件/);
    await shot("picker", picker);
    await button(picker, "加入选配").click();
    await picker.waitFor({ state: "hidden" });
    await amounts(selected, 1, 2);
    assert.equal(await optional.locator("strong").innerText(), "选配 1 项");
    await checkLabels();
    await shot("selected-compact", assembly);
    await add.click();
    await picker.getByRole("searchbox", { name: "查找附件" }).fill("JN-ATT-011");
    await candidate.waitFor();
    assert(await candidate.isDisabled());
    assert.match(await candidate.innerText(), /已添加/);
    await button(picker, "取消").click();
    await input("quantity").fill("1");
    await input("quantity").press("Tab");
    await singleAmount(hinge, 6);
    await singleAmount(selected, 1);
    await shot("one-unit", assembly);
    await button(assembly, "调整" + box).click();
    const adjust = dialog("调整附件");
    await adjust.getByRole("textbox", { name: /^用量/ }).fill("2");
    assert.doesNotMatch(await adjust.locator(".assembly-pick-quantity").innerText(), /每台|整单/);
    await shot("one-unit-picker", adjust);
    await button(adjust, "保存调整").click();
    await adjust.waitFor({ state: "hidden" });
    await singleAmount(selected, 2);
    for (const text of ["-7", "0", "1.5", "3a4", ""]) {
      await input("quantity").fill(text);
      await input("quantity").press("Tab");
      assert.equal(await input("quantity").inputValue(), text);
      assert.equal(await input("quantity").getAttribute("aria-invalid"), "true");
      await button(page.locator(".sel-save-actions"), "保存并计算").click();
      await page.locator('[data-spec="quantity"] [role="alert"]').waitFor();
    }
    await input("quantity").fill("2");
    await input("quantity").press("Tab");
    await amounts(hinge, 6, 12);
    await amounts(selected, 2, 4);
    assert.equal(await assembly.locator(".assembly-row-labels").count(), 2);
    await shot("two-units", assembly);
    assert.equal(parts((await read())[0]).length, 0, "Preview does not save");
    const row = await saved();
    checkParts(row.fields.catalogParts);
    assert.deepEqual(parts(row).map(item => [item.id, item.perUnit]), [["accessory-rate-9101", 2]]);
    await historical(false);
    await page.reload();
    await amounts(hinge, 6, 12);
    await amounts(selected, 2, 4);
    async function calculate() {
      const details = page.getByRole("tablist", { name: "底部明细页签" });
      assert.equal(await details.count(), 0);
      const stepsBar = page.locator("#sales-output-progress");
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url() === quote + "/confirm-calculation" && r.request().method() === "POST"),
        button(page.locator(".sel-save-actions"), "保存并计算").click(),
      ]);
      if (!response.ok()) {
        assert.equal(await stepsBar.locator('[aria-current="step"]').innerText(), "选型配置");
        return response;
      }
      await details.waitFor();
      await page.getByRole("heading", { name: "折扣系数", exact: true }).waitFor();
      const rate = page.locator(".quote-line-rate").first();
      await rate.fill("0.45");
      await rate.press("Enter");
      assert.equal(await rate.inputValue(), "0.45");
      assert.equal(await stepsBar.locator('[aria-current="step"]').innerText(), "调价");
      assert.equal(await page.getByText("折扣已修改，待保存", { exact: true }).count(), 0);
      assert.equal(await page.locator(".quote-terms").count(), 0);
      assert.equal(await button(page, "返回选型").count(), 0);
      await button(page, "撤销明细修改").click();
      for (const name of ["成本明细", "报价明细"]) {
        await tab(name).click();
        const header = page.getByRole("tabpanel", { name, exact: true }).locator(".quote-detail-table thead");
        await header.getByText("规格型号", { exact: true }).waitFor();
        assert.equal(await header.locator("button, .table-column-filter-heading").count(), 0, name);
      }
      assert.deepEqual(await details.getByRole("tab").allTextContents(), ["报价明细", "成本明细"]);
      assert.equal(await page.getByRole("tablist", { name: "报价单明细" }).count(), 0);
      await tab("成本明细").click();
      const costs = page.getByRole("region", { name: "整单成本表格" });
      const stale = page.getByText("报价数据已变更，请更新报价后再核对整单成本。", { exact: true });
      await costs.or(stale).waitFor();
      await tab("报价明细").click();
      await page.locator("#sales-record-content").getByLabel("项目总运费（元）", { exact: true }).waitFor();
      assert.equal(await tab("系数").count(), 0);
      const generate = page.locator(".quote-generate-actions").getByRole("button", { name: "生成报价单", exact: true });
      await generate.waitFor();
      assert.equal(await page.locator('#sales-output-progress [aria-current="step"]').innerText(), "调价");
      assert.equal(await page.locator("#sales-output-document").isVisible(), false);
      await generate.click();
      await page.locator("#sales-output-document").waitFor();
      assert.equal(await page.locator("#sales-output-bar :is(a, input, button:not(#sales-output-progress button))").count(), 0);
      const steps = page.locator("#sales-output-progress");
      assert.deepEqual(await steps.locator("li").allTextContents(), ["选型配置", "调价", "报价单", "审核", "报价中", "合同单", "订单"]);
      assert.equal(await steps.locator('[aria-current="step"]').innerText(), "报价单");
      assert.equal(await page.locator("#quote-count").count(), 0);
      await button(page, "确认并提交审核").waitFor();
      await button(page, "返回修改").click();
      await tab("成本明细").click();
      await costs.waitFor();
      await checkCostEntries(page, costs);
      await tab("报价明细").click();
      return response;
    }
    async function checkDoorLocks() {
      const trigger = button(assembly, "换锁");
      const menu = dialog("更换标配门锁");
      const names = { stock: "恢复随规格", MS813: "MS813 小方锁", "MS813-pair": "MS813 双锁", MS821: "MS821 大锁", none: "本柜不装锁" };
      const originalKey = blank.key;
      const waitPreview = value => page.waitForResponse(response => response.url() === line + "/assembly-preview"
        && response.request().postDataJSON().fields.doorLock === value);
      const locks = rows => rows.filter(row => /auxiliary-rate-92(02|03|04|05)$/.test(row.id))
        .map(row => [row.id.slice(-4), row.perUnit, row.total]).sort();
      const pair = [["9202", 2, 4]];
      const large = [["9203", 1, 2], ["9204", 1, 2], ["9205", 1, 2]];
      const standard = assembly.getByRole("button", { name: /标配\s*\d+\s*项/ });
      const list = assembly.getByRole("list", { name: "标配清单" });
      async function checkLockRow(expected) {
        assert.equal(await trigger.count(), 1);
        assert.equal(await trigger.getAttribute("aria-keyshortcuts"), "L");
        assert.equal(await assembly.locator(":scope > .assembly-door-lock").count(), 0);
        const text = await assembly.innerText();
        if (!expected.length) {
          assert.match(text, /本柜不装锁/);
          assert.doesNotMatch(text, /MS8[12]\d|配套锁杆/);
          assert.equal(await button(list, "换锁").count(), 0);
          return;
        }
        const [id, perUnit, total] = expected[0];
        const row = list.locator(":scope > li").filter({ hasText: id === "9203" ? "MS821" : "MS813" });
        assert.equal((text.match(/MS813|MS821/g) ?? []).length, 1, "The only lock name belongs to its standard part");
        assert.equal(await button(row, "换锁").count(), 1);
        await amounts(row, perUnit, total);
        const rods = row.locator(":scope > .assembly-children > li").filter({ hasText: "配套锁杆" });
        assert.equal(await rods.count(), id === "9203" ? 1 : 0);
        if (id === "9203") await amounts(rods, 1, 2, "套");
      }
      async function changeLock(value, expected, shortcut = false) {
        if (shortcut) {
          await standard.click();
          assert.equal(await standard.getAttribute("aria-expanded"), "false");
          await standard.press("Tab");
          assert.equal(await assembly.locator(".assembly-door-lock button:focus").count(), 0, "Skip a collapsed lock");
          await standard.focus();
          await page.keyboard.press("l");
        } else await trigger.click();
        await menu.waitFor();
        if (shortcut) {
          assert.equal(await button(menu, names.MS813).count(), 0, "No single lock on a double door");
          await shot("door-lock-menu", menu);
        }
        const pending = waitPreview(value);
        await button(menu, names[value]).click();
        const response = await pending;
        assert(response.ok(), "Lock preflight returned " + response.status());
        const preview = await response.json();
        assert.equal(preview.doorLock.value, value);
        assert.deepEqual(locks(preview.standard), expected);
        await menu.waitFor({ state: "hidden" });
        await trigger.waitFor();
        await checkLockRow(expected);
        await checkLabels();
        const difference = assembly.locator(".assembly-door-lock > small");
        if (value === "stock") assert.equal(await difference.count(), 0);
        if (preview.doorLock.deltaCents) {
          assert.match(await difference.innerText(), /[+−]\d+\.\d{2} 元\/台/);
        }
        await shot("door-lock-" + value, assembly);
      }
      async function confirmLock(value, expected, total) {
        const response = await calculate();
        assert(response.ok(), value + " calculation returned " + response.status());
        assert.equal(response.request().postDataJSON().lines[0].configuration.doorLock, value);
        const { selection, result } = await response.json();
        const fields = selection.lines[0].fields;
        assert.equal(fields.doorLock, value === "stock" ? undefined : value);
        assert.deepEqual(locks(fields.salesAssembly.standard), expected);
        assert.equal(fields.salesAssembly.doorLock.value, value);
        assert(fields.salesAssembly.doorLock.current);
        assert.deepEqual(parts(selection.lines[0]), [], "A standard lock cannot become a billable add-on");
        assert.equal(result.total, total);
        assert.equal(result.priceAudit[originalKey].doorLockDeltaCents ?? 0, (total - 2000) * 100 / 2);
        await page.locator(".quote-generate-actions button:enabled").waitFor();
        await page.getByText("数据已修改，待重新核算", { exact: true }).waitFor({ state: "hidden" });
        await shot("door-price-" + value);
        await page.locator("#sales-output-progress").getByRole("button", { name: "选型配置", exact: true }).click();
        await trigger.waitFor();
      }
      await checkLockRow(pair);
      const baseline = await saved();
      assert.equal(baseline.fields.doorLock, undefined);
      await changeLock("MS821", large, true);
      assert.deepEqual((await read())[0], baseline, "Lock preview must not persist a selection");
      const stored = await saved();
      assert.equal(stored.fields.doorLock, "MS821");
      const refreshed = waitPreview("MS821");
      await page.reload();
      assert.deepEqual(locks((await (await refreshed).json()).standard), large);
      await confirmLock("MS821", large, 2028);
      await historical(true);
      const before = await (await page.request.get(quote)).json();
      const note = "保留试件备注";
      const overridden = await page.request.put(quote + "/quote-output", { headers, data: {
        versionId: null, revision: before.draftQuoteOutput?.revision ?? 0, orderNature: "EXTERNAL",
        edits: [{ key: originalKey, revision: before.lines[0].revision, unitPriceCents: 77700,
          componentPrices: { cabinet: 77700 }, note }],
      } });
      assert(overridden.ok(), "Fixture price override " + overridden.status());
      await page.reload();
      await page.getByRole("tab", { name: "报价明细", exact: true }).waitFor();
      const details = page.locator(".quote-selection-detail-section");
      await details.getByText(/1,554\.00/).first().waitFor();
      await page.locator("#sales-output-progress").getByRole("button", { name: "选型配置", exact: true }).click();
      await changeLock("none", []);
      assert.equal(await page.locator("#sales-output-progress").getByRole("button", { name: "调价" }).count(), 0);
      assert.equal(await details.count(), 0);
      await confirmLock("none", [], 1960);
      const after = await (await page.request.get(quote)).json();
      assert.deepEqual(after.draftQuoteOutput.edits[originalKey], { note }, "Changing a lock resets prices only");
      await changeLock("stock", pair);
      await confirmLock("stock", pair, 2000);
      await changeLock("MS813-pair", pair);
      await door("右单门");
      await amounts(hinge, 3, 6);
      assert(await add.isDisabled());
      assert.equal(await add.getAttribute("title"), "当前配置暂无已适配的选配件");
      assert.equal(await optional.count(), 0);
      await changeLock("MS813", [["9202", 1, 2]]);
      const restored = waitPreview("stock");
      await door("双开门");
      await page.getByText(/双开门不适用单把 MS813/).first().waitFor();
      assert.deepEqual(locks((await (await restored).json()).standard), pair);
      await changeLock("MS821", large);
      await productCommand("新增柜体产品");
      const form = page.locator(".sel-form-pane").getByRole("form", { name: "新增产品" });
      await form.getByRole("textbox").fill("第二件门锁试件");
      await button(form, "添加").click();
      await page.waitForURL(url => url.searchParams.get("line") !== originalKey);
      const back = waitPreview("MS821");
      await page.locator('button[data-product-key="' + originalKey + '"]').click();
      assert.deepEqual(locks((await (await back).json()).standard), large);
      await option("kind", "JK", /^JK$/);
      await trigger.waitFor({ state: "hidden" });
      assert.equal((await saved()).fields.doorLock, undefined, "No AE lock on another series");
    }
    for (const material of materials) {
      let recorded = row;
      if (material !== cold) {
        await chooseCabinet(material);
        await amounts(hinge, 6, 12);
        await amounts(selected, 2, 4);
        // A PUT response can precede clearing the local draft. Reload only once
        // the picker has rendered and matched the new saved revision.
        const prior = (await read())[0].revision;
        const matched = page.waitForResponse(r => r.url() === line + "/assembly-preview"
          && r.request().postDataJSON().revision > prior);
        recorded = await saved();
        const response = await matched;
        assert(response.ok());
        assert.equal(response.request().postDataJSON().revision, recorded.revision);
      }
      assert.equal(recorded.status, "draft");
      checkCabinet(recorded.fields, material);
      assert.deepEqual(parts(recorded).map(item => item.name), [box]);
      const refreshed = page.waitForResponse(line + "/assembly-preview");
      await page.reload();
      checkStandard((await (await refreshed).json()).standard, material);
      await amounts(hinge, 6, 12);
      await amounts(selected, 2, 4);
      await cabinet.filter({ hasText: material.label }).waitFor();
      const hint = await cabinet.locator("..").innerText();
      assert.doesNotMatch(hint, /安装板|门板同材|配件随柜体材质匹配|不锈钢配件|普钢配件/);
      assert.equal(await changeMarkers.count(), 0, "Saved material is now the baseline");
      if (material === galvanized) assert.match(hint, /暂无柜体面价/);
      await checkStandalone(false);
      await cabinet.scrollIntoViewIfNeeded();
      await shot("configured-" + material.value);
      assert.equal(await page.locator("#sales-output-progress").getByRole("button", { name: "调价" }).count(), 0);
      if (material === galvanized) {
        assert.equal(await button(page.locator(".sel-save-actions"), "保存并计算").count(), 0);
        await button(page, "确认选型").waitFor();
        assert.deepEqual((await read())[0], recorded);
        await shot("galvanized-no-rate");
      } else {
        if (material === cold) {
          await page.route(quote + "/confirm-calculation", route => route.fulfill({
            status: 409, json: { error: "测试核算失败" },
          }), { times: 1 });
          assert.equal((await calculate()).status(), 409);
          await page.getByRole("alert").filter({ hasText: "测试核算失败" }).first().waitFor();
          assert.equal(await page.locator(".quote-selection-detail-section").count(), 0);
          assert.equal(await page.locator("#sales-output-progress").getByRole("button", { name: "调价" }).count(), 0);
        }
        const response = await calculate();
        assert(response.ok(), "Confirm returned " + response.status());
        const priced = await response.json();
        assert.equal(priced.result.total, material.total, "2 cabinets + 4 add-ons; no plate or standard surcharge");
        assert.deepEqual(priced.result.accessories.map(item => item.name), [box]);
        const confirmed = priced.selection.lines[0].fields;
        checkCabinet(confirmed, material);
        assert.equal(confirmed.salesAssembly.scope, "AE-202");
        checkStandard(confirmed.salesAssembly.standard, material);
        assert.deepEqual((await read())[0].fields.salesAssembly, confirmed.salesAssembly);
        const pricingTable = page.locator(".quote-selection-detail-section .quote-detail-table:not(.quote-project-cost):visible");
        assert.deepEqual(await pricingTable.locator("thead th").allTextContents(),
          ["序号", "产品名称", "产品系列", "规格型号", "运费", "自制件", "采购件", "数量", "成本单价", "成本总价", "报价", "报价总价", "折扣系数"]);
        const cells = pricingTable.locator("tbody tr").first().locator("td");
        assert.equal(await pricingTable.locator("tbody tr").count(), 1);
        assert.equal(await cells.count(), 13);
        assert.match(await cells.nth(4).innerText(), /0\.00$/);
        assert.match(await cells.nth(7).innerText(), /^\d+(?:\.\d+)?$/);
        assert.equal(await cells.nth(1).innerText(), priced.selection.lines[0].name);
        assert.match(await cells.nth(2).innerText(), /AE/);
        assert.match(await cells.nth(3).innerText(), /1000\s*×\s*800\s*×\s*300/);
        assert((await cells.nth(11).innerText()).includes(material.total.toLocaleString("en-US", { minimumFractionDigits: 2 })));
        assert.doesNotMatch(await cells.nth(3).innerText(), /安装板|mm/i);
        assert.equal(await cells.nth(12).locator("small").count(), 0);
        await shot("priced-" + material.value);
        if (material === cold) {
          const generate = page.locator(".quote-generate-actions button");
          const freight = page.locator("#quote-project-freight");
          assert.equal(await freight.inputValue(), "");
          assert.equal(await page.locator("#quote-project-freight-description").count(), 0);
          const groups = page.locator(".quote-product-discount");
          assert.equal(await groups.locator("input").count(), 1);
          await groups.getByText("AE 系列", { exact: true }).waitFor();
          const factor = groups.locator("input").first();
          const confirm = button(page.locator(".quote-pricing-actions"), "保存并计算");
          let calculations = 0;
          const countCalculation = req => {
            if (req.url() === quote + "/confirm-calculation" && req.method() === "POST") calculations++;
          };
          page.on("request", countCalculation);
          await factor.fill("0");
          const prompt = page.waitForEvent("dialog");
          const click = confirm.click();
          const warning = await prompt;
          await warning.dismiss();
          await click;
          assert.match(warning.message(), /共 1 项.*0 元/);
          assert(await generate.isDisabled());
          assert.equal(calculations, 0);
          for (const [discount, delivery] of [["0.9", "100.01"], ["1", "0.00"]]) {
            await factor.fill(discount);
            await factor.press("Enter");
            await freight.fill(delivery);
            assert.equal(await page.locator("#quote-project-freight-description").count(), 0);
            await freight.press("Enter");
            assert(await generate.isDisabled());
            assert.equal(await page.locator(".quote-check-total, .quote-pricing-details").count(), 0);
            const preview = await page.locator(".quote-detail-table tfoot tr:last-child td[data-numeric]").innerText();
            assert((await cells.nth(4).innerText()).endsWith(delivery));
            const unload = () => page.evaluate(() =>
              !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
            assert(await unload());
            calculations = 0;
            const [saved] = await Promise.all([
              page.waitForResponse(r => r.url() === quote + "/confirm-calculation" && r.request().method() === "POST"),
              confirm.dblclick({ delay: 45 }),
            ]);
            assert(saved.ok(), await saved.text());
            await page.locator(".quote-generate-actions button:enabled").waitFor();
            assert.equal(await page.locator('#sales-output-progress [aria-current="step"]').innerText(), "调价");
            assert.equal(await cells.nth(12).locator("input").inputValue(), discount);
            assert((await cells.nth(4).innerText()).endsWith(delivery));
            const amount = Number((await cells.nth(11).innerText()).replace(/[^0-9.]/g, ""));
            assert(discount === "1" ? amount === cold.total : amount > 0 && amount - Number(delivery) < cold.total);
            const total = await page.locator(".quote-detail-table tfoot tr:last-child td[data-numeric]").innerText();
            assert.equal(preview, total);
            assert.equal(calculations, 1);
            assert.equal(await unload(), false);
            assert.equal(Number(total.replace(/[^0-9.]/g, "")), amount);
            await generate.click();
            await page.locator("#sales-output-document").waitFor();
            assert((await page.locator("#sales-output-document").innerText()).includes(total));
            await button(page, "返回修改").click();
          }
          page.off("request", countCalculation);
        }
      }
      if (material !== galvanized) await page.locator("#sales-output-progress").getByRole("button", { name: "选型配置", exact: true }).click();
      await amounts(hinge, 6, 12);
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

    const drawing = { part: "f0", name: "柜体验证.png" };
    const upload = await page.request.post(line + "/files", { headers, multipart: {
      quote: JSON.stringify({ revision: (await read())[0].revision, revisionLabel: "A1", files: [drawing] }),
      f0: { name: drawing.name, mimeType: "image/png",
        buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") },
    } });
    assert(upload.ok(), "Synthetic drawing upload " + upload.status());
    await page.reload();
    await amounts(hinge, 6, 12);
    await button(page, "确认选型").click();
    assert.equal(await tab("数据日志").count(), 0);
    assert.equal(await page.getByText("历史版本与图纸", {exact:true}).count(), 0);
    await button(page, "交技术核对").click();
    const handoff = dialog("交技术核对");
    await handoff.getByLabel("要核对的问题").fill("核对镀锌板柜体及五金配置");
    const [sent] = await Promise.all([
      page.waitForResponse(r => r.url() === origin + "/api/engineering" && r.request().method() === "POST"),
      button(handoff, "交技术核对").click(),
    ]);
    assert(sent.ok(), "Handoff returned " + sent.status());
    assert.equal((await read())[0].engineering.state, "pending");
    console.log("PASS three cabinet materials, cold 2050, stainless 3050, galvanized no substitution and engineering handoff");

    // A confirmed cabinet keeps its previous grade when changing back to the same category.
    await createCabinet();
    const legacy = (await read())[0];
    const oldFields = { ...legacy.fields, kind: "cabinet", series: "AE", model: "AE_DOUBLE", frontDoor: "DOUBLE",
      material: "SECC", quantity: "2", unit: "台", width: "1000", height: "800", depth: "300", thickness: "1.5", finish: "平光" };
    delete oldFields.cabinetMaterial;
    delete oldFields.mountMaterial;
    const seeded = await page.request.put(line, { headers, data: { revision: legacy.revision, fields: oldFields, status: "confirmed" } });
    assert(seeded.ok(), "Confirmed legacy fixture " + seeded.status());
    await page.reload();
    await amounts(hinge, 6, 12);
    assert.equal(await page.locator("#sales-output-progress").getByRole("button", { name: "调价" }).count(), 0);
    await cabinet.filter({ hasText: cold.label }).waitFor();
    const unchanged = (await read())[0];
    assert.equal(unchanged.fields.material, "SECC");
    assert.equal(unchanged.fields.cabinetMaterial, undefined);
    await chooseCabinet(stainless);
    assert.equal(await changeMarkers.getAttribute("title"), "柜体材质已修改，原值为冷轧板");
    await chooseCabinet(cold);
    assert.equal(await changeMarkers.count(), 0, "Returning to a saved grade clears the indicator");
    await amounts(hinge, 6, 12);
    await addBox();
    const pricing = await calculate();
    assert(pricing.ok(), "Preserved grade pricing returned " + pricing.status());
    const { selection, result } = await pricing.json();
    assert.equal(result.total, 2050);
    checkCabinet(selection.lines[0].fields, cold, "SECC");
    await page.locator("#sales-output-progress").getByRole("button", { name: "选型配置", exact: true }).click();
    await amounts(hinge, 6, 12);
    await historical(true);
    await legacySheets(browser, context, page.url(), quote, await (await page.request.get(quote)).json());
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
    await page.setViewportSize({ width: 390, height: withModel ? 720 : 844 });
    await button(page, "逐项选型").click();
    await amounts(hinge, 6, 12);
    await amounts(selected, 2, 4);
    assert(await assembly.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await checkLabels();
    await shot("mobile-compact", assembly);
    await add.click();
    await picker.getByRole("searchbox", { name: "查找附件" }).fill("JN-ATT-011");
    await candidate.waitFor();
    assert(await picker.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth));
    if (withModel) {
      assert(await candidate.isDisabled());
      await preview(picker, "thumb");
    }
    await shot("mobile");
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1536, height: 970 });
    await amounts(hinge, 6, 12);
    await button(assembly, "移除" + box).click();
    await selected.waitFor({ state: "detached" });
    assert.equal(await optional.count(), 0, "Removing the last part hides the heading and list");
    assert.deepEqual(parts(await saved(true)), [], "Removal persists without adding standards");
    await amounts(hinge, 6, 12);
    assert.equal(await optional.count(), 0);
    assert(await add.isEnabled());
    await shot("empty-after-remove", assembly);
    const standalone = dialog("添加独立附件");
    if (withModel) {
      await page.setViewportSize({ width: 390, height: 720 });
      await button(page, "逐项选型").click();
      await openPicker("添加独立附件");
      await preview(standalone, "inspect");
      await button(standalone, "取消").click();
      await standalone.waitFor({ state: "hidden" });
      await page.setViewportSize({ width: 1536, height: 970 });
      await amounts(hinge, 6, 12);
    }
    await input("quantity").fill("3");
    await input("quantity").press("Tab");
    await amounts(hinge, 6, 18);
    await openPicker("添加独立附件");
    await checkAreas(standalone);
    assert.doesNotMatch(await standalone.innerText(), /未匹配附件|铰链配件|手工录入/);
    const optionButton = choice(standalone);
    const count = standalone.getByRole("textbox", { name: /独立数量/ });
    const addSeparate = button(standalone, "添加独立附件");
    assert(await addSeparate.isDisabled());
    await optionButton.click();
    assert.equal(await optionButton.getAttribute("aria-pressed"), "true");
    assert(await addSeparate.isEnabled());
    await count.fill("7");
    if (withModel) await preview(standalone, "inspect");
    await optionButton.click();
    assert.equal(await optionButton.getAttribute("aria-pressed"), "false");
    await count.waitFor({ state: "hidden" });
    assert(await addSeparate.isDisabled());
    assert.equal((await read()).length, 1, "Deselecting a candidate must not create a line");
    await shot("standalone-cleared", standalone);
    await optionButton.click();
    assert.equal(await optionButton.getAttribute("aria-pressed"), "true");
    assert.equal(await count.inputValue(), "1", "Re-selecting starts a fresh quantity");
    assert(await addSeparate.isEnabled());
    await count.fill("4");
    await shot("standalone", standalone);
    const submitted = page.waitForRequest(r => r.url() === quote + "/lines" && r.method() === "POST");
    await addSeparate.click();
    const singleBatch = (await submitted).postDataJSON().products;
    assert.equal(singleBatch.length, 1);
    checkParts(singleBatch[0].selectionFields.catalogParts);
    await standalone.waitFor({ state: "hidden" });
    const lines = await read();
    assert.equal(lines.length, 2);
    const separate = lines.find(item => item.fields.kind === "accessory");
    checkParts(separate.fields.catalogParts);
    const enclosure = lines.find(item => item.fields.kind === "cabinet");
    assert.equal(separate.fields.quantity, "4");
    assert.equal(enclosure.fields.quantity, "3", "Pending cabinet edits persist when adding a separate accessory");
    assert.deepEqual(parts(enclosure), []);
    assert.equal(separate.fields.accessorySource, enclosure.key);
    assert.deepEqual(parts(separate).map(item => [item.id, item.perUnit]), [["accessory-rate-9101", 1]]);
    await page.getByText("已按原柜体匹配，按独立数量计价。", { exact: true }).waitFor();
    assert.equal(await page.getByText("切换目录规格", { exact: true }).count(), 0);
    assert.equal(await page.getByLabel("销售单价（元）", { exact: true }).count(), 0);
    await page.locator('button[data-product-key="' + enclosure.key + '"]').click();
    await amounts(hinge, 6, 18);
    assert(await add.isDisabled(), "Independent item unavailable as an attached part");
    await checkStandalone(false);
    const standalonePrice = await calculate();
    assert(standalonePrice.ok(), "Independent price returned " + standalonePrice.status());
    assert.equal((await standalonePrice.json()).result.total, 3050, "3 cabinets and 4 separate accessories once");
    await shot("standalone-priced");
    assert.deepEqual(errors, []);
    if (withModel) console.log("PASS attached and standalone A4 previews, scoped assets, on-demand mesh, modal state and mobile");
    console.log("Assembly passed: AE standards, eligibility, deduplication, save/reload, pricing, history, legacy sheets, conflicts, retry, mobile, removal, standalone.");
  } catch (error) {
    await shot("failure").catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });

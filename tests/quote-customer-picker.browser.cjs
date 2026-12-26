// Run via python tests/customer_stage2_fixture.py --picker. All data lives in its temporary office.
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");

const origin = process.env.NODO_FIXTURE_URL;
const password = process.env.NODO_FIXTURE_PASSWORD;
const shots = process.env.NODO_SHOTS;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && password, "Use the isolated customer fixture");
const customers = origin + "/api/customers";
const createUrl = origin + "/project-workbench.html?role=sales&view=dashboard&newQuote=1";

async function run() {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.NODO_BROWSER || undefined });
  const errors = [];
  try {
    if (shots) await fs.mkdir(shots, { recursive: true });
    async function login(member) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", reducedMotion: "reduce" });
      const result = await context.request.post(origin + "/login", { headers: { Origin: origin },
        form: { username: "crm-" + member, password }, maxRedirects: 0 });
      assert.equal(result.status(), 303);
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      page.on("pageerror", error => errors.push(error.message));
      return page;
    }
    const page = await login("admin");
    async function api(suffix = "", data) {
      const response = await page.request.fetch(customers + suffix, {
        method: data ? "POST" : "GET", data, headers: { Origin: origin, "X-NODO-Request": "customers" },
      });
      assert(response.ok(), "Fixture customer API " + suffix + " returned " + response.status());
      return response.json();
    }
    const me = (await api("/options")).me;
    const seed = await api();
    const other = seed.find(c => c.name === "北岫装配一组");
    const namesake = seed.find(c => c.name === "云砚成套协作组");
    assert(other && namesake && other.ownerId !== me && namesake.ownerId !== me);
    const mine = await api("", { id: randomUUID(), name: namesake.name, allowSameName: true });
    const recent = await api("", { id: randomUUID(), name: "溪桥设备组", contacts: [
      { id: randomUUID(), name: "季桐", mobile: "10000005101", isDefault: false },
      { id: randomUUID(), name: "吴沐", mobile: "10000005102", isDefault: true },
    ] });
    assert.equal(mine.ownerId, me);
    assert.equal(recent.ownerId, me);
    await api("/quote", { requestId: randomUUID(), code: "S00671", customerId: recent.id,
      contactId: recent.contacts[1].id, revision: recent.revision, create: false });
    const removed = await api("", { id: randomUUID(), name: "临溪回收示例组" });
    await api("/recycle", { action: "trash", items: [{ id: removed.id, revision: removed.revision }] });
    const before = await api();
    const writes = [];
    page.on("request", request => {
      if (request.url().startsWith(customers) && request.method() !== "GET") writes.push(request.url());
    });

    const dialog = page.getByRole("dialog", { name: "新建报价", exact: true });
    const input = dialog.locator("#quote-customer");
    const list = dialog.getByRole("listbox");
    const options = list.getByRole("option");
    const customerOptions = list.locator('[role="option"][id*="-option-customer-"]');
    const option = text => options.filter({ hasText: text });
    const add = option(/新建/);
    const submit = dialog.getByRole("button", { name: "创建草稿", exact: true });
    async function open() {
      await page.goto(createUrl);
      await input.waitFor();
      await list.getByText(/最近使用/).first().waitFor();
      await list.getByText(/我的客户/).first().waitFor();
      assert.equal(await input.getAttribute("aria-expanded"), "true");
    }
    async function shot(name) {
      await page.waitForFunction(() => {
        const host = document.querySelector(".quote-customer-search");
        const menu = host.querySelector(".nodo-option-panel");
        return !menu || menu.getBoundingClientRect().bottom <= host.getBoundingClientRect().bottom + 1;
      }, undefined, { timeout: 2000 });
      assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "No horizontal overflow");
      if (shots) await dialog.screenshot({ path: path.join(shots, "quote-picker-" + name + ".png"), animations: "disabled" });
    }
    async function save() {
      const result = page.waitForResponse(r => r.url() === customers + "/quote" && r.request().method() === "POST");
      await submit.click();
      const response = await result;
      assert(response.ok(), "Save quote customer returned " + response.status());
      const { party } = await response.json();
      const payload = response.request().postDataJSON();
      assert.equal(party.customerId, payload.customerId);
      await page.waitForURL(url => url.searchParams.get("rid") === payload.requestId);
      await page.locator("#sales-record:visible").waitFor();
      return party;
    }

    await open();
    assert.equal(await option(recent.name).count(), 1, "A recent private account must appear only once");
    assert.equal(await option(mine.name).count(), 1);
    assert.equal(await customerOptions.count(), 2, "Only the two active accounts belonging to this user are shown by default");
    assert((await customerOptions.first().innerText()).includes(recent.name));
    await shot("default");
    for (const term of [other.name.slice(0, 2), other.code, other.code.replace("-", ""), other.sourceCode, other.contacts[0].name,
      other.contacts[0].phone.replaceAll("-", ""), other.contacts[0].mobile]) {
      await input.fill(term);
      await option(other.name).first().waitFor();
    }
    await shot("phone");
    assert.equal(await add.count(), 0, "A matched phone number should not be offered as a new company");
    await input.fill(other.code.replace("-", ""));
    await input.press("Enter");
    assert.equal(await input.inputValue(), other.name);
    await input.fill(other.alias + " " + other.contacts[0].name);
    await option(other.code).waitFor();
    await input.fill(namesake.name);
    await option(namesake.name).nth(1).waitFor();
    assert.equal(await option(namesake.name).count(), 2);
    assert.equal(await add.count(), 0);
    assert(await submit.isDisabled(), "Same-name records require an explicit choice");
    await shot("namesakes");
    await option(mine.code).click();
    await dialog.getByText("客户 ID " + mine.code).waitFor();
    assert(await submit.isEnabled());
    await input.fill(removed.name);
    await dialog.getByRole("button", { name: "恢复并选用" }).waitFor();
    assert(await submit.isDisabled());
    await input.fill(removed.code);
    await dialog.getByRole("button", { name: "恢复并选用" }).waitFor();
    assert.equal(await add.count(), 0);
    const newName = "岚川盘柜协作组";
    await input.fill("云岫资料组0800");
    await option("云岫资料组0800").click();
    await dialog.getByText(/待分配.*提交前/).waitFor();
    assert(await submit.isEnabled(), "An unassigned archive can still be selected for a draft");
    await input.fill(newName);
    await add.waitFor();
    assert(await submit.isDisabled(), "Typing alone must not create a customer");
    await input.dispatchEvent("keydown", { key: "Enter", code: "Enter", keyCode: 229, isComposing: true });
    assert(await submit.isDisabled(), "Confirming an IME composition must not commit a new customer");
    await shot("no-result");
    await add.click();
    await dialog.getByText("创建草稿时同步新客户", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(writes, []);
    assert.deepEqual(await api(), before);
    console.log("PASS recent/private defaults, permitted search, duplicate and recycle checks, cancellation");

    for (const endpoint of [customers, customers + "/quote"]) {
      await page.route(endpoint, route => route.fulfill({ status: 503, json: { error: "模拟断线" } }));
      await page.goto(createUrl);
      await dialog.getByRole("button", { name: "重新读取" }).waitFor();
      await input.fill(newName);
      assert.equal(await add.count(), 0);
      assert(await submit.isDisabled());
      await page.unroute(endpoint);
      await dialog.getByRole("button", { name: "重新读取" }).click();
      await add.waitFor();
      assert.equal(await input.inputValue(), newName);
      await input.fill("");
      if (endpoint === customers) await dialog.getByRole("button", { name: "取消", exact: true }).click();
    }
    await option(recent.name).click();
    const contact = dialog.getByLabel("本单联系人");
    assert.equal(await contact.inputValue(), recent.contacts[1].id);
    await contact.selectOption(recent.contacts[0].id);
    if (shots) await dialog.locator('.nodo-recovery[data-state="saved"]').waitFor();
    await shot("contact");
    const existing = await save();
    assert.equal(existing.customerId, recent.id);
    assert.equal(existing.contactId, recent.contacts[0].id);
    assert.equal(existing.customerCreatedForQuote, false);
    assert.deepEqual(await api(), before, "Choosing another contact must not change the directory");
    await open();
    await input.fill(newName);
    await add.click();
    const created = await save();
    const after = await api();
    assert.equal(after.length, before.length + 1);
    assert.equal(created.customerCreatedForQuote, true);
    assert.equal(created.customer, newName);
    assert.equal(after.find(c => c.name === newName).id, created.customerId);
    assert.equal((await api("/quote")).recent[0], created.customerId);
    assert.equal(writes.length, 2);
    console.log("PASS retry, default and alternate contact, saved identity, new record and recent history");

    // Verify a login without assigned accounts, including a recently used pending customer.
    const empty = await login("other");
    await empty.goto(createUrl);
    const emptyField = empty.locator("#quote-customer");
    await empty.getByRole("option").filter({ hasText: "暂无分配" }).waitFor();
    await emptyField.fill("云岫资料组0800");
    await emptyField.press("ArrowDown");
    await emptyField.press("Enter");
    await empty.getByText(/待分配.*提交前/).waitFor();
    await empty.getByRole("button", { name: "创建草稿", exact: true }).click();
    await empty.locator("#sales-record:visible").waitFor();
    await empty.goto(createUrl);
    await empty.getByRole("option").filter({ hasText: "云岫资料组0800" }).waitFor();
    await empty.getByRole("option").filter({ hasText: "暂无分配" }).waitFor();
    if (shots) await empty.locator("#sales-create-dialog").screenshot({ path: path.join(shots, "quote-picker-pending.png") });
    console.log("PASS no assignments, pending customer selected by keyboard, saved draft and reopened recent");

    const sales = await login("agent");
    await sales.goto(createUrl);
    const field = sales.locator("#quote-customer");
    await field.fill(namesake.name);
    await sales.getByRole("option").filter({ hasText: namesake.name }).first().waitFor();
    await field.fill(other.name);
    await sales.getByRole("option").filter({ hasText: /新建/ }).waitFor();
    assert(!(await sales.getByRole("listbox").innerText()).includes(other.code), "Sales must not see another owner's record");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 1280, height: 720 });
    await open();
    await input.press("ArrowDown");
    assert((await input.getAttribute("aria-activedescendant")).includes("option-customer-"));
    await input.press("Escape");
    await list.waitFor({ state: "hidden" });
    assert(await dialog.isVisible());
    await input.press("ArrowDown");
    await list.waitFor();
    await input.press("Escape");
    await input.press("ArrowDown");
    await input.fill("云岫资料组");
    await option("云岫资料组0800").waitFor();
    assert.equal(await list.locator('[id*="-option-customer-"]').count(), 801);
    await input.fill("云岫资料组000");
    await option("云岫资料组0001").waitFor();
    await shot("medium");
    await page.setViewportSize({ width: 390, height: 768 });
    await input.fill("云砚多项目");
    await option("云砚多项目联合").waitFor();
    await shot("narrow");
    await dialog.getByRole("button", { name: "清除选择" }).click();
    await list.getByText(/最近使用/).first().waitFor();
    await shot("narrow-default");
    await input.fill("岚川装配工坊新客户");
    await add.waitFor();
    await input.press("Enter");
    await dialog.getByText("创建草稿时同步新客户", { exact: true }).waitFor();
    await dialog.getByLabel("报价类型").selectOption("投标");
    const dates = dialog.locator('input[type="datetime-local"]');
    await dates.nth(0).fill("2031-01-01T09:00");
    await dates.nth(1).fill("2031-01-01T10:00");
    await dialog.locator('.nodo-recovery[data-state="saved"]').waitFor();
    await page.goto(createUrl);
    await dialog.locator(".quote-link-summary").getByText("创建草稿时同步新客户", { exact: true }).waitFor();
    assert.equal(await dates.nth(0).inputValue(), "2031-01-01T09:00");
    assert.equal(await dates.nth(1).inputValue(), "2031-01-01T10:00");
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    assert.equal(writes.length, 2);
    console.log("PASS keyboard, filtering 801 pending records, clear, 390px, interrupted transitions and bid recovery");
    assert.deepEqual(errors, []);
    console.log("PASS ordinary sales visibility and no page exceptions");
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });

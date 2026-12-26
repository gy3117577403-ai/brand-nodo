const assert = require("node:assert/strict");

// 在独立测试库中打开可编辑的空白报价后调用。选择系列会创建首行。
module.exports = async function startQuoteFromSelection(page) {
  const tabs = page.getByRole("tablist", { name: "报价单明细", exact: true });
  await tabs.waitFor();
  const checkTabs = async () => assert.deepEqual(
    await tabs.getByRole("tab").allTextContents(),
    ["选型配置", "报价", "成本", "版本记录"]
  );
  await checkTabs();
  const configuration = page.locator("#sales-workspace-config");
  const series = configuration.locator('[data-spec="kind"] [role="combobox"]');
  await series.waitFor();
  assert.doesNotMatch(await configuration.innerText(), /添加产品/);
  const add = page.getByRole("button", { name: "添加产品", exact: true });
  await add.waitFor();
  const rows = page.locator(".quote-detail-table:visible [data-product-key]");
  assert.equal(await rows.count(), 0);
  await series.click();
  const options = page.getByRole("option");
  await options.first().waitFor();
  assert.deepEqual((await options.allTextContents()).filter(s => s.startsWith("AE")), ["AE"]);
  await page.getByRole("option", { name: "AE", exact: true }).click();
  await page.locator(".sel-workspace-tabs").waitFor();
  await rows.first().waitFor();
  assert.equal(await rows.count(), 1);
  assert.match(await rows.first().innerText(), /AE/);
  await checkTabs();
  await page.getByRole("button", { name: "添加附件", exact: true }).waitFor();
  await page.locator(".sel-save-actions").getByRole("button", { name: "计算报价", exact: true }).waitFor();
};

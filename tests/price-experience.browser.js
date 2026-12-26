// Run on a signed-in sales workbench with the published cabinet price catalog.
async page => {
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const table = page.getByRole("table", { name: "柜体面价明细" });
  const series = page.getByRole("combobox", { name: "产品系列", exact: true });
  const search = page.getByRole("searchbox", { name: "搜索系列、型号、材质或规格" });
  const labels = table.locator("tbody tr td:first-child");
  const checkAE = async () => {
    const values = await labels.allTextContents();
    assert(values.length === 48 && values.every(value => value === "AE"), "AE 应统一显示全部 48 条规格");
  };

  await page.goto(new URL("/project-workbench.html?view=prices&library=quotes", page.url()).href);
  await table.waitFor();
  await page.getByRole("heading", { name: "经验报价", exact: true }).waitFor();
  assert(await page.getByRole("tablist", { name: "面价来源" }).count() === 0, "面价库应直接展示经验报价");
  for (const name of ["经验报价", "目录面价", "历史报价"]) {
    assert(await page.getByRole("tab", { name, exact: true }).count() === 0, `不应显示${name}子标签`);
  }
  assert(await labels.count() === 204, "面价库应保留全部规格");
  assert((await page.locator(".price-experience-footer").innerText()).trim() === "204 条柜体面价", "表格底部应仅显示筛选后的条数");
  const options = await series.locator("option").allTextContents();
  assert(options.includes("AE") && !options.some(item => /JA|JE/.test(item)), "产品系列只应列出统一名称");
  await series.selectOption("AE");
  await checkAE();
  assert((await page.locator(".price-experience-footer").innerText()).trim() === "48 条柜体面价", "条数应随筛选更新");
  await series.selectOption("");
  await table.getByRole("button", { name: "筛选产品系列" }).click();
  const menu = page.getByRole("menu", { name: "筛选产品系列" });
  await menu.waitFor();
  assert(!/JA|JE/.test(await menu.innerText()), "表头筛选不应拆分 AE");
  await menu.getByRole("menuitemradio", { name: "AE", exact: true }).click();
  await checkAE();
  await table.getByRole("button", { name: "筛选产品系列" }).click();
  await menu.getByRole("menuitemradio", { name: "全部产品系列" }).click();
  assert(await labels.count() === 204, "清除表头筛选应恢复全部规格");
  for (const term of ["AE", "ja", "JE"]) {
    await search.fill(term);
    await checkAE();
  }
  await search.fill("AE 600×800×210 SECC");
  assert(await labels.count() === 1 && (await table.innerText()).includes("766.66"), "应保留原 JE 的规格及面价");
  await search.fill("AE 200x300x155 SECC");
  assert(await labels.count() === 1 && (await table.innerText()).includes("252.74"), "应保留原 JA 的规格及面价");
  await search.clear();
};

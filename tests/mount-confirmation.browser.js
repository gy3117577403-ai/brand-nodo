// Run in an isolated, signed-in local engineering tab on the mount-rules list.
// Fixture: AE-101 base V1 at 600 × 800 × 300 and an ordinary hinge in the directory.
async page => {
  const url = new URL(page.url());
  if (url.hostname !== "127.0.0.1" || url.searchParams.get("library") !== "mount-rules")
    throw Error("需要本机独立的装配规则库页面");
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  const button = (name, root=page) => root.getByRole("button", {name, exact:true});
  const dialog = page.getByRole("dialog", {name:"暂无法确认", exact:true});
  const endpoint = "**/api/price-library/materials/*";
  const writes = [];
  let interrupted = false;
  const guard = async route => {
    const request = route.request();
    if (request.method() === "GET") return route.fallback();
    if (!request.url().endsWith("/mount-trial")) {
      writes.push(request.url());
      return route.abort();
    }
    if (interrupted) return route.fulfill({status:409,json:{error:"试装版本已变化，请重新读取。"}});
    return route.fallback();
  };
  await page.route(endpoint, guard);
  try {
    await button("底座总成 自制件").click();
    await button("查看核对").click();
    await button("暂无法确认").press("Enter");
    await dialog.getByText("纵向孔距比总装图小 3.4 mm").waitFor();
    for (const value of ["600 × 800 × 300 mm","500 × 800 × 250 mm","160 mm","156.6 mm","−3.4 mm"])
      assert((await dialog.innerText()).includes(value),"缺少对照值 "+value);
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    await page.waitForFunction(()=>document.activeElement?.textContent.includes("暂无法确认"));
    await button("暂无法确认").click();
    await button("切换到原规格", dialog).click();
    await dialog.getByText("纵向孔距比总装图小 3.4 mm").waitFor();
    assert(!(await dialog.innerText()).includes("当前试装规格与原图不一致"),"残留旧规格原因");
    await button("定位到尺寸规则", dialog).click();
    await page.waitForFunction(()=>document.activeElement?.getAttribute("data-metric")==="pitchY");
    assert(await button("沿用通用规则").getAttribute("aria-pressed")==="true","定位不得变更孔距规则");
    await button("查看核对").click();
    await button("返回清单").click();
    interrupted = true;
    await button("铰链配件 采购件 · 普钢").click();
    await button("查看核对").click();
    await button("暂无法确认").waitFor();
    await page.keyboard.press("Control+Enter");
    await dialog.getByText("试装版本已变化，请重新读取。",{exact:true}).waitFor();
    interrupted = false;
    await button("重新试装",dialog).click();
    await button("确认无误").waitFor();
    assert(await button("确认无误").isEnabled(),"重算成功后应可确认");
    assert(!writes.length,"查看提示不得提交记录");
    return "原规格预核、切换、尺寸定位、焦点、试装失败与恢复通过";
  } finally {
    await page.unroute(endpoint,guard);
  }
};

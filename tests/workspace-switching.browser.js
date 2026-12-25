// Playwright CLI run-code. Start on a saved local AE cabinet in the technical
// preview, with multiple projects and unfiltered price lists. No writes or CAD jobs.
async page => {
  const start = new URL(page.url());
  const project = start.searchParams.get("cabinetProject");
  if (start.hostname !== "127.0.0.1" || !project || start.searchParams.get("view") !== "models")
    throw new Error("请先打开本机技术工作台的已有三维工程");
  const control = (role, name) => page.getByRole(role, { name, exact: true });
  const menu = control("button", "价格库");
  const cabinet = page.locator('#engineering-workspace a[href*="cabinetProject=' + encodeURIComponent(project) + '"]');
  const dock = page.locator("#engineering-workspace .asm-dock [role=status]");
  await dock.filter({ hasText: /\d+ 件/ }).waitFor({ timeout: 8000 });
  const initial = await dock.innerText();
  const failures = [], results = [];
  const onError = error => failures.push(error.message);
  const response = r => {
    if (r.status() >= 400 && new URL(r.url()).origin === start.origin) failures.push("HTTP " + r.status());
  };

  // The first sample is the frame after the expected route and its actual content
  // are present. The second also requires all assembly assets to have settled.
  async function measure(trigger, key, label) {
    await page.evaluate(({ key, label, project, initial }) => {
      window.__nodoSwitch = null;
      document.addEventListener("pointerdown", event => {
        const clicked = event.timeStamp;
        let shown;
        function sample() {
          const params = new URLSearchParams(location.search);
          const current = document.querySelector("a[aria-current=page]")?.textContent.trim();
          const part = document.querySelector("#engineering-workspace");
          let visible = false, ready = false;
          if (current === label && key === "cabinet" && params.get("cabinetProject") === project) {
            const canvas = part.querySelector(".fit-stage canvas:not([hidden])");
            visible = canvas?.clientHeight > 0 && canvas.width > 0;
            ready = visible && part.querySelector(".asm-dock [role=status]")?.innerText === initial
              && !part.innerText.includes("重新加载模型");
          } else if (current === label && key === "models" && params.get("view") === "models") {
            ready = visible = !params.has("cabinetProject") && Array.from(part.querySelectorAll("a"))
              .some(a => a.offsetWidth && new URL(a.href).searchParams.get("cabinetProject") === project);
          } else if (current === label && params.get("library") === key) {
            const modal = document.querySelector('[role=dialog][data-state=open]');
            const panel = document.querySelector('#price-library [role=tabpanel][data-state=active]');
            const tab = document.getElementById(panel?.getAttribute("aria-labelledby"));
            ready = visible = key === "mount-rules" ? !!modal?.querySelector('.am-desk[aria-busy="false"] .am-main :is(.am-identity, .am-empty)')?.offsetHeight :
              !modal && tab?.textContent.trim() === label && !!panel?.querySelector("tbody tr")?.offsetHeight;
          }
          if (!ready && performance.now() - clicked > 7000) {
            window.__nodoSwitch = { failed: key, current };
            return;
          }
          if (visible && shown === undefined)
            requestAnimationFrame(() => { shown = Math.round(performance.now() - clicked); });
          if (ready) requestAnimationFrame(() => {
            window.__nodoSwitch = { shown, ready: Math.round(performance.now() - clicked) };
          });
          else requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
      }, { capture: true, once: true });
    }, { key, label, project, initial });
    await trigger.click({ timeout: 5000 });
    await page.waitForFunction(() => window.__nodoSwitch, null, { timeout: 8500 });
    const timing = await page.evaluate(() => window.__nodoSwitch);
    if (timing.failed) throw new Error("切换未完成 " + JSON.stringify(timing));
    return timing;
  }

  page.on("pageerror", onError);
  page.on("response", response);
  try {
    for (let round = 0; round < 4; round++) {
      if (await menu.getAttribute("aria-expanded") !== "true") await menu.click({ timeout: 4000 });
      const sample = {};
      sample.price = (await measure(control("link", "自制件库"), "accessory", "自制件库")).shown;
      sample.sheet = (await measure(control("tab", "板料价格"), "sheet", "板料价格")).shown;
      sample.purchase = (await measure(control("tab", "采购件库"), "auxiliary", "采购件库")).shown;
      sample.return = (await measure(control("tab", "自制件库"), "accessory", "自制件库")).shown;
      sample.rules = (await measure(control("link", "装配规则库"), "mount-rules", "装配规则库")).shown;
      await control("table", "装配规则清单").waitFor({ timeout: 3000 });
      sample.close = (await measure(control("button", "关闭装配规则库"), "accessory", "自制件库")).shown;
      await control("dialog", "装配规则库").waitFor({ state: "detached", timeout: 3000 });
      sample.models = (await measure(control("link", "3D 模型配置"), "models", "3D 模型配置")).shown;
      sample.cabinet = await measure(cabinet, "cabinet", "3D 模型配置");
      if (!await control("button", "开门").isEnabled({ timeout: 3000 })) throw new Error("开门不可用");
      results.push(sample);
    }
    if (failures.length) throw new Error(failures.join(", "));
    return { viewport: page.viewportSize(), milliseconds: results };
  } finally {
    page.off("pageerror", onError);
    page.off("response", response);
    await page.evaluate(() => { delete window.__nodoSwitch; });
  }
}

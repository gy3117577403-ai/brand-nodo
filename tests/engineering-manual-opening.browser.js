// Run on a disposable AE-101 right-opening V07 and a second, offline preview of the same test database.
async page => {
  const launch = new URL(page.url());
  const project = launch.searchParams.get("cabinetProject");
  const evidence = launch.searchParams.get("evidenceDir");
  const offline = launch.searchParams.get("offlineOrigin");
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  assert(launch.hostname === "127.0.0.1" && launch.searchParams.get("manualOpeningFixture") === "1" && project
    && offline && new URL(offline).hostname === "127.0.0.1" && new URL(offline).origin !== launch.origin, "仅在隔离副本验收");
  const endpoint = "/api/engineering/model-projects/" + project;
  const main = page.getByRole("main", { name: "3D 模型配置", exact: true });
  const button = name => main.getByRole("button", { name, exact: true });
  const canvas = main.getByRole("region", { name: "二维板面画布", exact: true });
  const panel = main.getByRole("complementary", { name: "手动开孔参数" });
  const inspector = main.getByRole("complementary", { name: "选中孔位" });
  const review = page.getByRole("dialog", { name: "确认配置变更" });
  const act = name => panel.getByRole("button", { name, exact: true });
  const field = name => panel.getByRole("textbox", { name, exact: true });
  const hole = id => canvas.locator('[data-hole-id="' + id + '"]');
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const passes = [];
  const mark = name => { passes.push(name); console.log(name); };
  await page.setViewportSize({ width: 1655, height: 881 });

  async function json(path = "", origin = new URL(page.url()).origin) {
    const response = await page.request.get(origin + endpoint + path);
    assert(response.ok(), "读取工程状态失败 " + response.status());
    return response.json();
  }

  async function waitFor(read, matches, message, timeout = 12000) {
    const deadline = Date.now() + timeout;
    do {
      const value = await read();
      if (matches(value)) return value;
      if (value?.state === "failed") throw new Error(message + "｜" + value.message);
      await new Promise(resolve => setTimeout(resolve, 250));
    } while (Date.now() < deadline);
    throw new Error(message);
  }

  async function draftWith(predicate) {
    return (await waitFor(json, value => predicate(value.workingDraft.value?.holes ?? []), "孔位没有随草稿保存")).workingDraft.value;
  }

  async function capture(path) {
    if (evidence) await page.screenshot({ path: evidence + "/" + path, type: "jpeg", quality: 92, animations: "disabled" });
  }

  async function select(label, value) {
    await panel.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: value, exact: true }).click();
  }

  async function fillCenter(u, v) {
    await field("中心 U").fill(String(u));
    await field("中心 V").fill(String(v));
  }

  async function chooseBoard(name) {
    await button(name).click();
    await main.getByRole("heading", { name, exact: true }).waitFor();
  }

  async function clickPlatePoint(x, y) {
    const target = await canvas.getByRole("img", { name: "二维板面画布", exact: true }).evaluate((svg, point) => {
      const screen = new DOMPoint(point.x, -point.y).matrixTransform(svg.getScreenCTM());
      return [screen.x, screen.y];
    }, { x, y });
    await page.mouse.click(...target);
  }

  const base = await json();
  const archived = base.previews.find(item => item.revision === base.activeRevision);
  const baseIds = new Set(archived?.holes.map(item => item.id));
  assert(base.activeRevision === 7 && !base.workingDraft.value && archived?.doorHinge === "right",
    "需要右开门 V07 无草稿的起始副本");
  const irregular = archived.holes.find(item => item.id === "H121");
  assert(irregular?.type === "profile", "验收孔 H121 缺少异形轮廓");
  await button("板面开孔").click();
  await chooseBoard("门板");
  await button("手动开孔").click();
  await field("半径").fill("11");

  await clickPlatePoint(520, 610);
  assert(Math.abs(Number(await field("中心 U").inputValue()) - 75) < 0.8
    && Math.abs(Number(await field("中心 V").inputValue()) - 610) < 0.8,
    "右开门画布取点须换算为当前板面 U/V");
  await act("按板边定位").click();
  await select("横向基准", "右边");
  await select("纵向基准", "上边");
  await select("纵向量到", "孔边");
  await field("横向距离").fill("40");
  await field("纵向距离").fill("80");
  await panel.getByText("孔心 U 40.00 ／ V 703.00", { exact: true }).waitFor();
  assert(await canvas.locator('[data-manual-edge="top"]').count() === 1, "量边应在画布上标出实际选用的基准");
  await capture("engineering-manual-opening-edge.jpg");
  await page.setViewportSize({ width: 800, height: 900 });
  assert(await panel.evaluate(card => {
    const area = card.getBoundingClientRect();
    return area.right <= innerWidth && [...card.querySelectorAll("input,button")].every(control => control.getBoundingClientRect().right <= area.right + 1);
  }), "窄屏补孔参数不能越界");
  await page.setViewportSize({ width: 1655, height: 881 });
  await act("添加孔位").click();
  const round = (await draftWith(holes => holes.some(item => !baseIds.has(item.id) && item.u === 40 && item.v === 703)))
    .holes.find(item => !baseIds.has(item.id) && item.u === 40 && item.v === 703);
  assert(round.diameter === 22 && round.manualPlacement.board.reverseU && round.manualPlacement.edges.vertical.to === "edge",
    "手动孔位和实际板边基准应持久化");
  mark("右开门画布取点、按右边到孔心和上边到孔边定位");

  await field("横向距离").fill("40");
  await field("纵向距离").fill("80");
  await act("定位已有孔 " + round.id).waitFor();
  assert(!(await act("添加孔位").isEnabled()), "完全重复的轮廓应定位已存在的孔");
  await chooseBoard("安装板");
  await button("手动开孔").waitFor();
  await chooseBoard("门板");
  assert(await field("纵向距离").inputValue() === "80", "换板应让尚未确认的定位留在原板");
  await field("横向距离").fill("50");
  await panel.getByText("与 " + round.id + " 的轮廓相交。", { exact: true }).waitFor();
  await act("添加孔位").click();
  const overlap = (await draftWith(holes => holes.some(item => !baseIds.has(item.id) && item.u === 50 && item.v === 703)))
    .holes.find(item => !baseIds.has(item.id) && item.u === 50 && item.v === 703);
  await act("退出手动开孔").click();
  mark("原板保留候选、完全重复定位、局部相交仍可暂存");

  await chooseBoard("围板左侧");
  await hole(irregular.id).click();
  await inspector.getByRole("button", { name: "复制孔形", exact: true }).click();
  await fillCenter(115, 480);
  await act("添加孔位").click();
  const copied = (await draftWith(holes => holes.some(item => item.manualPlacement?.copiedFrom === irregular.id)))
    .holes.find(item => item.manualPlacement?.copiedFrom === irregular.id);
  assert(JSON.stringify(copied.contour) === JSON.stringify(irregular.contour) && copied.sourceId === undefined,
    "异形孔复制须保留全部线弧和实际孔型");
  await act("退出手动开孔").click();

  await chooseBoard("安装板");
  await button("手动开孔").click();
  await act("矩形孔").click();
  await field("孔长 U").fill("20");
  await field("孔宽 V").fill("30");
  await fillCenter(150.125, 210);
  await act("添加孔位").click();
  const rect = (await draftWith(holes => holes.some(item => item.manualPlacement && item.u === 150.125 && item.v === 210)))
    .holes.find(item => item.manualPlacement && item.u === 150.125 && item.v === 210);
  await act("长圆孔").click();
  await field("总长").fill("45");
  await field("槽宽").fill("12");
  await act("纵向").click();
  await fillCenter(320, 420);
  await act("添加孔位").click();
  await draftWith(holes => holes.some(item => item.manualPlacement && item.u === 320 && item.v === 420));
  await button("撤销手动开孔").click();
  await draftWith(holes => !holes.some(item => item.manualPlacement && item.u === 320 && item.v === 420));
  await fillCenter(320, 420);
  await act("添加孔位").click();
  const slot = (await draftWith(holes => holes.some(item => item.manualPlacement && item.u === 320 && item.v === 420)))
    .holes.find(item => item.manualPlacement && item.u === 320 && item.v === 420);
  assert(slot.width === 12 && slot.height === 45, "长圆孔的纵向须正确保存");
  await act("退出手动开孔").click();
  await hole(rect.id).click();
  await inspector.getByRole("button", { name: "编辑孔位", exact: true }).click();
  await field("中心 V").fill("215");
  await act("保存孔位").click();
  await draftWith(holes => holes.some(item => item.id === rect.id && item.u === 150.125 && item.v === 215));
  mark("复制异形原轮廓，输入矩形和纵向长圆孔，编辑及撤销");

  await button("三维装配").click();
  if (await button("基础规格").getAttribute("aria-pressed") === "false") await button("基础规格").click();
  await main.getByRole("spinbutton", { name: "高", exact: true }).fill("830");
  await button("板面开孔").click();
  await button("预览新规格板面").click();
  await main.getByText("新规格板面", { exact: true }).waitFor({ timeout: 120000 });
  const staged = await json();
  assert(staged.activeRevision === 7 && staged.plateReview?.dimensions.height === 830 && staged.previews.length === base.previews.length,
    "新规格板面预览不应归档新修订");
  await chooseBoard("门板");
  await button("核对本板 2 孔").click();
  await act("按原边距重算").click();
  await panel.getByText("孔心 U 40.00 ／ V 733.00", { exact: true }).waitFor();
  await capture("engineering-manual-opening-review.jpg");
  await act("确认本孔位置").click();
  await button("核对本板 1 孔").click();
  await act("按原边距重算").click();
  await act("确认本孔位置").click();
  for (const [boardName, count] of [["围板左侧", 1], ["安装板", 2]]) {
    await chooseBoard(boardName);
    for (let remaining = count; remaining > 0; remaining--) {
      await button("核对本板 " + remaining + " 孔").click();
      await act("保留原孔心").click();
      await act("确认本孔位置").click();
    }
  }
  const revised = await draftWith(holes => holes.find(item => item.id === copied.id)?.manualPlacement.board.height === 830
    && holes.find(item => item.id === round.id)?.v === 733);
  assert(revised.holes.find(item => item.id === copied.id).v === 480, "保留原孔心应保留原板面坐标");
  mark("改柜高后预览新板面，逐孔保留原孔心或按原边距重算");

  const offlinePage = new URL(launch.pathname + launch.search, offline);
  await page.goto(offlinePage.href);
  assert((await json()).worker === "offline", "隔离的离线验收条件未生效");
  await button("板面开孔").click();
  await chooseBoard("安装板");
  await button("手动开孔").click();
  await field("半径").fill("0.75");
  await fillCenter(115, 520);
  await act("添加孔位").click();
  const tiny = (await draftWith(holes => holes.some(item => item.manualPlacement && item.u === 115 && item.v === 520)))
    .holes.find(item => item.manualPlacement && item.u === 115 && item.v === 520);
  await act("退出手动开孔").click();
  await button("保存修订").click();
  await review.getByRole("button", { name: "确认变更并生成", exact: true }).click();
  await review.getByText("CAD 计算进程未连接，请在连接后重试。", { exact: true }).waitFor();
  assert((await json()).activeRevision === 7, "离线不能产生假归档");
  const offlineSaved = (await json()).workingDraft;
  await page.goto(launch.href);
  assert((await json()).workingDraft.version === offlineSaved.version, "重连后要继续同一份草稿");
  await button("保存修订").click();
  await review.getByRole("button", { name: "确认变更并生成", exact: true }).click();
  await Promise.race([
    main.getByRole("combobox", { name: "工程修订" }).filter({ hasText: "V08" }).waitFor({ timeout: 180000 }),
    review.getByRole("alert").waitFor({ timeout: 180000 }).then(async () => { throw new Error(await review.getByRole("alert").innerText()); }),
  ]);
  const ready = await waitFor(json, item => item.activeRevision === 8 && !item.workingDraft.value, "新修订未成功归档", 90000);
  const mesh = await json("/previews/8/mesh");
  const cuts = mesh.parts.flatMap(part => part.holes ?? []);
  for (const { id } of [round, overlap, copied, rect, slot, tiny]) {
    const actual = cuts.find(cut => cut.id === id);
    assert(actual?.cutArea > 0, id + " 归档实体应有实际切除");
  }
  assert(cuts.some(cut => [round.id, overlap.id].includes(cut.id) && cut.cutStatus === "merged"), "相交孔应按实际合并切除");
  assert(JSON.stringify(ready.previews.find(item => item.revision === 7).holes) === JSON.stringify(archived.holes),
    "回查 V07 应与初始归档孔位一致");
  await button("板面开孔").click();
  await chooseBoard("门板");
  await clickPlatePoint(595 - round.u, ready.previews.find(item => item.revision === 8).holes.find(item => item.id === round.id).v);
  await inspector.getByText(round.id + " · 圆孔", { exact: true }).waitFor();
  await inspector.getByText("手动补孔", { exact: false }).waitFor();
  await inspector.getByRole("combobox", { name: "相交孔位" }).click();
  await page.getByRole("option", { name: new RegExp("^" + overlap.id + " ·") }).click();
  await inspector.getByText(overlap.id + " · 圆孔", { exact: true }).waitFor();
  await capture("engineering-manual-opening-archived.jpg");
  mark("CAD 离线继续补小孔，恢复后同一草稿生成 V08，保留 V07");

  await button("工程出图").click();
  const drawingState = await json("/previews/8/drawings");
  if (drawingState.state === "idle") await button("生成本版图纸").click();
  const drawing = await waitFor(() => json("/previews/8/drawings"), item => item.state === "ready", "本版图纸未完成", 240000);
  const flat = drawing.sheets.find(sheet => sheet.name === "门板展开图");
  assert(flat?.cut, "应归档门板切割 DXF");
  const download = await page.request.get(new URL(drawing.downloads.find(item => item.name === "孔位表").url, launch).toString());
  const coordinates = await download.text();
  const rows = coordinates.split(/\r?\n/);
  assert([round, overlap, copied, rect, slot, tiny].every(item => rows.some(row => row.startsWith(item.id + ","))),
    "孔位表要包含本修订全部手动孔");
  assert(drawing.sheets.some(sheet => sheet.category === "assembly") && download.ok() && !errors.length,
    "展开图、三维与孔位表回读或页面运行异常");
  mark("V08 的 " + drawing.sheets.length + " 张图纸归档，孔位表与展开及实体校验通过");
  return passes;
}

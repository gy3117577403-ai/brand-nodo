const { test } = require("node:test");
const assert = require("node:assert/strict");
const { stripTypeScriptTypes } = require("node:module");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const file = join(__dirname, "../sales-workbench/arc-segmented-control/src/quote-cost-reader.ts");
// Load the production reader with a deterministic transport and no browser or project data.
const source = stripTypeScriptTypes(readFileSync(file, "utf8"))
  .replace(/^import [^;]+;/gm, "").replace(/^export /gm, "");
const turn = () => new Promise(resolve => setImmediate(resolve));
const targets = ["a", "b", "c"].map(key => ({
  line: { key, name: key, revision: 1 }, fields: { kind: "cabinet" }, grade: "SUS304",
  material: key + "-material", labor: key + "-labor", draft: false,
}));

function setup(overrides = {}) {
  const rows = Object.fromEntries(targets.map(({ line: { key } }) => [key, {
    stamp: key, revision: 1, laborVersion: 0, coatingVersion: 0, keys: { material: key, labor: key },
  }]));
  const calls = [], active = new Map();
  const api = {
    AbortController, DOMException, navigator: { onLine: true },
    window: Object.assign(new EventTarget(), { setTimeout, clearTimeout }), clearTimeout,
    reportCostTask(id, name, timing) { if (timing) active.set(id, timing); else active.delete(id); },
    costStamps: async () => ({ lines: rows, catalogue: "v1" }),
    previewMaterialCost: async (_, id) => { calls.push("plate-" + id); return { subtotal: 10 }; },
    measureLabor: async (_, id) => { calls.push("net-" + id); return { measured: true }; },
    ...overrides,
  };
  const Reader = vm.runInNewContext(source + "\nQuoteCostReader", api);
  return { api, rows, calls, active, reader: new Reader("test", () => {}) };
}

test("三项并行，产品切换、重复打开不重读，只更新变价的产品和分项", async () => {
  const { reader, calls, rows, active } = setup();
  await reader.sync(targets);
  await turn();
  assert.equal(new Set(calls).size, 6);
  assert.equal(active.size, 0);
  await reader.sync([...targets].reverse());
  assert.equal(calls.length, 6);
  rows.b.keys.material = "changed";
  await reader.sync(targets);
  await turn();
  assert.deepEqual(calls.slice(6), ["plate-b"]);
  assert.equal(reader.current(targets[1]).labor.data.measured, true);
  reader.clear();
  for (const row of Object.values(rows)) Object.assign(row, { material: { subtotal: 12 }, labor: { measured: true } });
  await reader.sync(targets);
  assert.equal(calls.length, 7);
  assert.equal(reader.current(targets[2]).material.data.subtotal, 12);
});

test("选型变更后丢弃迟到的响应，其他页面修改设置时隐藏旧价", async () => {
  let finish;
  const { reader, rows, api } = setup({ previewMaterialCost: () => new Promise(resolve => { finish = resolve; }) });
  await reader.sync([targets[0]]);
  const next = { ...targets[0], material: "new", draft: true, fields: { kind: "cabinet", width: 800 } };
  assert.equal(reader.current(next).material, undefined);
  api.previewMaterialCost = async () => ({ subtotal: 50 });
  await reader.sync([next]);
  finish({ subtotal: 1 });
  await turn();
  assert.equal(reader.current(next).material.data.subtotal, 50);
  rows.a.coatingVersion++;
  await reader.sync([next]);
  assert.equal(reader.current(next).material.timing.state, "failed");
  assert.equal(reader.current(next).material.data, undefined);
});

test("独立采购按编辑数量核对，来源柜体版本变化时不沿用原明细", async () => {
  const target = {
    ...targets[1], draft: true, labor: undefined, parent: targets[0].line,
    fields: { kind: "accessory", accessorySource: "a", quantity: "7" },
  };
  const { reader, rows, api, calls } = setup();
  api.costStamps = async (_, _known, _grades, drafts) => {
    assert.equal(drafts.b.quantity, "7");
    return { lines: rows, catalogue: "v1" };
  };
  rows.b.originRevision = 1;
  rows.b.material = { purchases: { quantity: 7, subtotal: 2, total: 14 } };
  await reader.sync([target]);
  assert.equal(reader.current(target).material.data.purchases.total, 14);
  assert.deepEqual(calls, []);
  rows.b.originRevision++;
  await reader.sync([target]);
  assert.equal(reader.current(target).material.data, undefined);
  assert.equal(reader.current(target).material.timing.state, "failed");
});

test("核对失败不显示旧金额，复核恢复后无重复测量", async () => {
  const { reader, api, calls } = setup();
  await reader.sync(targets);
  await turn();
  const recover = api.costStamps;
  api.costStamps = async () => { throw new Error("核对失败"); };
  await reader.sync(targets);
  assert.equal(reader.current(targets[0]).labor.data, undefined);
  assert.equal(reader.current(targets[1]).material.timing.state, "failed");
  api.costStamps = recover;
  await reader.sync(targets);
  assert.equal(reader.current(targets[1]).material.data.subtotal, 10);
  assert.equal(calls.length, 6);
});

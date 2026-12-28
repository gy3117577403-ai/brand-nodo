import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import profile from "../arc-segmented-control/src/ae-linkage.json" with { type: "json" };

// Sales overlays the shared Arc tree in build-office-sales.py.
const source = new URL("../sales-workbench/arc-segmented-control/src/quote-kits.ts", import.meta.url);
const hooks = registerHooks({
  resolve(specifier, ctx, next) {
    if (ctx.parentURL === source.href && specifier === "./ae-kits.ts") {
      return next(new URL("../arc-segmented-control/src/ae-kits.ts", import.meta.url).href, ctx);
    }
    return next(specifier, ctx);
  }
});
const { kitEntries, kitAmount, kitFor } = await import(source.href);
hooks.deregister();

const rods = profile.followerFamilies.find(family => family.key === "MS821").slots.map(slot => slot.code);
const { post03, post0301 } = profile.innerDoor.codes;
const posts = [post03, post0301];
function pair(codes) {
  return codes.map((code, i) => Object.freeze({ id: "id-" + code, code, unit: "件",
    perUnit: 2, total: 6, parentItemId: codes === posts ? "door" : "lock", amount: [0.1, 0.2][i] }));
}

test("同一装配快照成套展示，保留换锁、内门物料 ID 和数量", () => {
  const rows = Object.freeze([...pair(rods), ...pair(posts)]);
  const entries = kitEntries(rows);
  assert.deepEqual(entries.map(entry => entry.kit.name), ["配套锁杆", "内门立柱"]);
  assert.deepEqual(entries.flatMap(entry => entry.members), rows);
  for (const entry of entries) {
    assert.equal(entry.quantity, 2);
    assert.equal(entry.first.total, 6);
    assert.equal(kitFor(entry.members[1].code), entry.kit);
  }
  assert.deepEqual(kitEntries(rows.slice(2)).map(entry => entry.kit.name), ["内门立柱"]);
});

test("不同父件、数量、分组、重复或残缺的分件逐条保留", () => {
  const [a, b] = pair(posts);
  for (const rows of [[a], [a, b, a], [a, a], ...[{ parentItemId: "other" }, { total: 9 }, { perUnit: 1 },
    { group: "其他" }, { unit: "米" }, { id: a.id }].map(override => [a, { ...b, ...override }])]) {
    assert.deepEqual(kitEntries(rows), rows.map(first => ({ first })));
  }
});

test("分件金额只加一次，已含不计，缺价时整套不显示为完整价格", () => {
  const rows = pair(rods).map(({ perUnit, ...rest }) => ({ ...rest, quantity: perUnit }));
  const [entry] = kitEntries(rows);
  const [a, b] = entry.members;
  assert.equal(kitAmount(entry.members), 0.3);
  assert.equal(kitAmount([a, { ...b, included: true }]), 0.1);
  assert.equal(kitAmount([a, { ...b, amount: null }]), null);
  assert.equal(kitAmount([a, { ...b, issue: "待核算" }]), null);
  assert.equal(kitAmount(entry.members.map(row => ({ ...row, included: true }))), null);
});

test("同柜内外门按位置分别成套，扣回旧锁杆保留负数", () => {
  const rows = ["外门扣除", "内门"].flatMap((position,i) => rods.map((code,j) => ({
    key: position + code, position, code, unit:"件", perUnit:i ? 1 : -1,
    kitId:"kit:ae:rods", kitRole:j ? "bottom" : "top",
  })));
  assert.deepEqual(kitEntries(rows).map(g=>[g.kit.name,g.quantity]),[["配套锁杆",-1],["配套锁杆",1]]);
  assert.equal(kitEntries(rows.slice(0,2).map(p=>({...p,kitRole:"top"}))).length,2);
});

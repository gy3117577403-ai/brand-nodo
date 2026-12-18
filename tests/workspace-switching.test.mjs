import assert from "node:assert/strict";
import { test } from "node:test";
import { rowHeight, windowRange } from "../arc-segmented-control/src/table-window.ts";
import {
  clearWorkspaceSnapshots, recent, refreshSnapshot,
} from "../arc-segmented-control/src/workspace-snapshot.ts";

test("scrolling and resizing preserve the complete height and every visible row", () => {
  for (const count of [0, 1, 19, 39, 75]) {
    for (const height of [215, 562, 762]) {
      for (const top of [0, 112, 413, 3325, 9000]) {
        const { indices, before, after } = windowRange(count, top, height, true);
        assert.equal(before + indices.length + after, count);
        assert.deepEqual(indices, Array.from({ length: indices.length }, (_, i) => i + before));
        for (let i = Math.floor(top / rowHeight); i < Math.min(count, Math.ceil((top + height) / rowHeight)); i++) {
          assert.ok(indices.includes(i));
        }
        if (count && top + height >= rowHeight * count) assert.equal(indices.at(-1), count - 1);
      }
    }
  }
  assert.equal(windowRange(75, 310, 560, false).indices.length, 75);
});

test("a distant price editor keeps its original row without filling the gap", () => {
  for (const top of [0, 1352, 3325]) {
    const base = windowRange(75, top, 762, true);
    for (const pin of [0, 12, 33, 74, 75]) {
      const { indices, before, after, shift } = windowRange(75, top, 762, true, pin);
      assert.deepEqual(indices, [...new Set([...base.indices, pin])].filter(i => i < 75).sort((a,b) => a-b));
      assert.equal(before + indices.length + after, 75);
      indices.forEach((row, i) => assert.equal(before + i + (row === pin ? shift : 0), row));
    }
  }
});

test("closing one list leaves the shared request for the other list intact", async () => {
  const first = new AbortController();
  const data = Promise.withResolvers();
  let reads = 0;
  let transport;
  const read = signal => { reads++; transport = signal; return data.promise; };
  const price = refreshSnapshot("price", read, first.signal);
  const rules = refreshSnapshot("price", read);
  first.abort();
  await assert.rejects(price, { name: "AbortError" });
  assert.equal(reads, 1);
  assert.equal(transport.aborted, false);
  data.resolve({ items: [1] });
  const resolved = await rules;
  assert.equal(recent("price"), resolved);
  assert.equal(await refreshSnapshot("price", async () => ({ items: [1] })), resolved);
  assert.equal(recent("price", 0), undefined);
  clearWorkspaceSnapshots();
});

test("cancelled or invalidated reads cannot replace a newer response", async () => {
  for (const cancel of [true, false]) {
    const panel = new AbortController();
    const old = Promise.withResolvers();
    let transport;
    const previous = refreshSnapshot("projects", signal => { transport = signal; return old.promise; }, panel.signal);
    await Promise.resolve();
    if (cancel) {
      panel.abort();
      await assert.rejects(previous, { name: "AbortError" });
      assert.ok(transport.aborted);
    } else clearWorkspaceSnapshots();
    await refreshSnapshot("projects", async () => "current");
    old.resolve("old");
    await previous.catch(() => {});
    assert.equal(recent("projects"), "current");
    clearWorkspaceSnapshots();
  }
});

test("a failed refresh clears previously displayed data", async () => {
  await refreshSnapshot("rules", async () => ["first"]);
  await assert.rejects(refreshSnapshot("rules", async () => { throw new Error("unavailable"); }), /unavailable/);
  assert.equal(recent("rules"), undefined);
});

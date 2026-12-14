const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { webcrypto } = require("node:crypto");
const { runInNewContext } = require("node:vm");

for (const page of ["project-workbench.html", "sales-workbench/project-workbench.html"]) {
  test(page + " supports UUIDs on an HTTP office origin", () => {
    const source = readFileSync(resolve(__dirname, "..", page), "utf8");
    const fallback = source.match(/    if \(!crypto\.randomUUID\) \{[\s\S]*?\n    \}/)[0];
    const crypto = {getRandomValues: webcrypto.getRandomValues.bind(webcrypto)};
    runInNewContext(fallback, {crypto});
    const ids = new Set(Array.from({length: 20}, () => crypto.randomUUID()));
    assert.equal(ids.size, 20);
    for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const native = webcrypto.randomUUID;
    crypto.randomUUID = native;
    runInNewContext(fallback, {crypto});
    assert.equal(crypto.randomUUID, native);
  });
}

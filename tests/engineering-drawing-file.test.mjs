import assert from "node:assert/strict";
import test from "node:test";
import { readDrawingFile, saveDrawingFile } from "../arc-segmented-control/src/engineering-drawing-file.ts";

function response(ext, bytes, overrides = {}) {
  const name = encodeURIComponent("工程_V03_图纸." + ext);
  return new Response(bytes, { headers: {
    "Content-Disposition": "attachment; filename=\"fallback." + ext + "\"; filename*=UTF-8''" + name,
    ...overrides,
  } });
}

const read = (format) => readDrawingFile("/files", format, new AbortController().signal);

test("single drawing and bundle use the original Chinese names and preserve data", async t => {
  for (const [format, bytes] of [["DWG", "AC1032drawing"], ["ZIP", "PK\u0003\u0004archive"]]) {
    t.mock.method(globalThis, "fetch", async (_, options) => {
      assert.equal(options.credentials, "same-origin");
      assert.equal(options.redirect, "error");
      return response(format.toLowerCase(), bytes);
    });
    const { file, name } = await read(format);
    assert.equal(name, "工程_V03_图纸." + format.toLowerCase());
    assert.equal(await file.text(), bytes);
  }
});

test("reject login pages, incomplete files, wrong formats, and other accounts", async t => {
  for (const reply of [new Response("<html>login</html>"), response("dwg","AC1032", {"Content-Length":"121"}),
      response("zip","AC1032"), response("dwg","PK\u0003\u0004"), response("dwg",""),
      ...[401,403,404,500].map(status=>new Response(null,{status}))]) {
    t.mock.method(globalThis, "fetch", async () => reply);
    await assert.rejects(read("DWG"));
  }
  t.mock.method(globalThis,"fetch",async()=>response("zip","<html>bad</html>"));
  await assert.rejects(read("ZIP"));
});

test("temporary download link is attached during click and its URL is not revoked immediately", t => {
  const calls = [];
  const link = {click(){calls.push("click")},remove(){calls.push("remove")}};
  const url = URL.createObjectURL, revoke = URL.revokeObjectURL;
  let cleanup;
  try {
    globalThis.document = { createElement: () => link, body: {append(){calls.push("attach")}} };
    globalThis.window = { setTimeout(fn, ms){ assert.ok(ms>=1000); cleanup=fn; } };
    URL.createObjectURL = () => "blob:test";
    URL.revokeObjectURL = value => calls.push(value);
    saveDrawingFile(new Blob(["abc"]), "总装.dwg");
    assert.equal(link.download, "总装.dwg");
    assert.deepEqual(calls, ["attach", "click", "remove"]);
    cleanup();
    assert.equal(calls.at(-1), "blob:test");
  } finally {
    URL.createObjectURL = url;
    URL.revokeObjectURL = revoke;
    delete globalThis.document;
    delete globalThis.window;
  }
});

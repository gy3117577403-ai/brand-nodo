import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const hook = registerHooks({ resolve(name, context, next) {
  return next(name === "./work-progress" ? name + ".ts" : name, context);
} });
const { readDrawingFile, saveDrawingFile } = await import("../arc-segmented-control/src/engineering-drawing-file.ts");
hook.deregister();

// A single blank page, with byte offsets relative to the LF-delimited header.
const pdf = [
  "%PDF-1.7",
  "1 0 obj", "<< /Type /Catalog /Pages 2 0 R >>", "endobj",
  "2 0 obj", "<< /Type /Pages /Count 1 /Kids [3 0 R] >>", "endobj",
  "3 0 obj", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources <<>> >>", "endobj",
  "xref", "0 4", "0000000000 65535 f ", "0000000009 00000 n ", "0000000058 00000 n ", "0000000115 00000 n ",
  "trailer", "<< /Size 4 /Root 1 0 R >>", "startxref", "202", "%%EOF", "",
].join("\n");

function response(ext, bytes, overrides = {}) {
  const name = encodeURIComponent("工程_V03_图纸." + ext);
  return new Response(bytes, { headers: {
    "Content-Disposition": "attachment; filename=\"fallback." + ext + "\"; filename*=UTF-8''" + name,
    ...overrides,
  } });
}

const read = (format) => readDrawingFile("/files", format, new AbortController().signal);

test("DWG, ZIP and PDF downloads preserve Chinese names and original bytes", async t => {
  for (const [format, bytes] of [["DWG", "AC1032drawing"], ["ZIP", "PK\u0003\u0004archive"], ["PDF", pdf]]) {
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

test("PDF requires a matching attachment, file header and final EOF marker", async t => {
  for (const [reply, error] of [
    [response("zip", pdf), /文件名或附件类型异常/],
    [response("pdf", "<html>login</html>\n%%EOF"), /文件格式与图纸不符/],
    [response("pdf", "PK\u0003\u0004archive\n%%EOF"), /文件格式与图纸不符/],
    [response("pdf", ""), /文件接收不完整/],
    [response("pdf", pdf.slice(0, -3)), /文件接收不完整/],
    [response("pdf", pdf + "truncated update"), /文件接收不完整/],
    [response("pdf", pdf, { "Content-Length": String(pdf.length + 1) }), /文件接收不完整/],
    [new Response(null, { status: 401 }), /登录已失效/],
    [new Response(null, { status: 403 }), /当前账号无权/],
    [new Response(null, { status: 404 }), /此修订的图纸暂不可用/],
  ]) {
    t.mock.method(globalThis, "fetch", async () => reply);
    await assert.rejects(read("PDF"), error);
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

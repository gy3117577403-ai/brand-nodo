// node tests/drawing-orientation.browser.cjs
// Optionally set NODO_DRAWING_FOLDER and comma-separated NODO_EXPECTED_TURNS (sorted files, page order).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");
const client = path.resolve(__dirname, "../arc-segmented-control");
const assets = path.join(client, "node_modules/pdfjs-dist");

// Draw the same sheet in four orientations, independently of its PDF /Rotate entry.
function sheet({ turn = 0, rotate = 0, portrait = false, kind = "drawing" }) {
  const [w, h] = portrait ? [560, 800] : [800, 560];
  const matrices = ["1 0 0 1 0 0", "0 1 -1 0 " + h + " 0", "-1 0 0 -1 " + w + " " + h, "0 -1 1 0 0 " + w];
  const lines = [matrices[turn / 90] + " cm", "1.25 w"];
  const text = (x, y, value) => lines.push("BT /F 9 Tf " + x + " " + y + " Td (" + value + ") Tj ET");
  const rule = (x, y, x2, y2) => lines.push([x, y, "m", x2, y2, "l S"].join(" "));
  function block() {
    const x = w - 16, y = 16, size = Math.floor(w / 10);
    for (let i = 1; i <= 5; i++) {
      rule(x - 5 * size, y + i * 20, x, y + i * 20);
      rule(x - i * size, y, x - i * size, y + 100);
      if (kind !== "empty-grid") for (let j = 1; j <= 5; j++) text(x - j * size + 5, y + i * 20 - 13, "PART " + i + j);
    }
  }
  if (kind === "sparse") text(100, 120, "Ordinary page");
  if (kind !== "blank" && kind !== "sparse") {
    const left = kind === "ambiguous" || kind === "symmetric" ? 16 : 48;
    lines.push(left + " 16 " + (w - left - 16) + " " + (h - 32) + " re S");
    lines.push("125 180 260 195 re S", "165 215 180 120 re S");
    if (kind !== "frame") block();
    if (kind === "ambiguous") {
      lines.push("-1 0 0 -1 " + w + " " + h + " cm");
      block();
    }
  }
  const content = lines.join("\n") + "\n";
  const [width, height] = turn % 180 ? [h, w] : [w, h];
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + width + " " + height + "] /Rotate " + rotate +
      " /Resources << /Font << /F 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + content.length + " >>\nstream\n" + content + "endstream",
  ];
  let pdf = "%PDF-1.5\n", offsets = "";
  for (const [i, obj] of objects.entries()) {
    offsets += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += (i + 1) + " 0 obj\n" + obj + "\nendobj\n";
  }
  const xref = pdf.length;
  pdf += "xref\n0 6\n0000000000 65535 f \n" + offsets + "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
  return Buffer.from(pdf);
}

async function run() {
  const controls = [
    ...[0, 90, 180, 270].flatMap(turn => [false, true].map(portrait => ({ turn, portrait, expected: turn }))),
    { turn: 90, rotate: 90, expected: 0 }, { turn: 90, rotate: 270, expected: 180 },
    { kind: "symmetric", turn: 270, expected: 270 },
    ...["blank", "sparse", "frame", "empty-grid", "ambiguous"].map(kind => ({ kind, turn: 90, expected: 0 })),
  ];
  const folder = process.env.NODO_DRAWING_FOLDER;
  const files = folder ? fs.readdirSync(folder).filter(n => /\.pdf$/i.test(n)).sort() : [];
  if (folder) assert(files.length, "Expected PDF inputs");
  const source = stripTypeScriptTypes(fs.readFileSync(path.join(client, "src/drawing-orientation.ts"), "utf8"));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.NODO_BROWSER || undefined });
  try {
    const tab = await browser.newPage();
    const errors = [];
    tab.on("pageerror", error => errors.push(error.message));
    // Fulfil every request locally. Neither the application server nor an external site is needed.
    const origin = "http://127.0.0.1";
    await tab.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const name = url.pathname;
      if (name === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
      if (name === "/orientation.js") return route.fulfill({ contentType: "text/javascript", body: source });
      if (/^\/pdf\/\d+$/.test(name)) {
        const i = Number(name.slice(5));
        const data = i < controls.length ? sheet(controls[i]) : fs.readFileSync(path.join(folder, files[i - controls.length]));
        return route.fulfill({ contentType: "application/pdf", body: data });
      }
      if (/^\/(build|cmaps|standard_fonts|wasm|iccs)\/[\w.-]+$/.test(name)) {
        const contentType = name.endsWith(".mjs") ? "text/javascript" : name.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
        return route.fulfill({ path: path.join(assets, name), contentType });
      }
      return route.abort();
    });
    await tab.goto(origin);
    const result = await tab.evaluate(async count => {
      const pdf = await import("/build/pdf.min.mjs");
      pdf.GlobalWorkerOptions.workerSrc = "/build/pdf.worker.min.mjs";
      const { detectDrawingTurn } = await import("/orientation.js");
      const turns = [], embedded = [], elapsed = [];
      const signal = new AbortController().signal;
      const fallbacks = [await detectDrawingTurn({ getViewport() { throw new Error(); } }, signal)];
      for (let i = 0; i < count; i++) {
        const task = pdf.getDocument({ url: "/pdf/" + i, cMapUrl: "/cmaps/", cMapPacked: true,
          standardFontDataUrl: "/standard_fonts/", wasmUrl: "/wasm/", iccUrl: "/iccs/" });
        try {
          const doc = await task.promise;
          for (let n = 1; n <= doc.numPages; n++) {
            const page = await doc.getPage(n);
            if (i === 2) {
              const stop = new AbortController();
              const pending = detectDrawingTurn(page, stop.signal);
              stop.abort();
              fallbacks.push(await pending, await detectDrawingTurn(page, stop.signal));
            }
            const start = performance.now();
            embedded.push(page.rotate);
            turns.push(await detectDrawingTurn(page, signal));
            elapsed.push(Math.round(performance.now() - start));
          }
        } finally {
          await task.destroy();
        }
      }
      return { turns, embedded, elapsed, fallbacks };
    }, controls.length + files.length);
    const originals = result.turns.slice(controls.length);
    if (files.length) {
      console.log("Local PDF pages", originals.length, "embedded", result.embedded.slice(controls.length).join(","),
        "additional", originals.join(","), "ms", result.elapsed.slice(controls.length).join(","));
    }
    assert.deepEqual(result.fallbacks, [0, 0, 0]);
    assert.deepEqual(result.turns.slice(0, controls.length), controls.map(c => c.expected));
    if (process.env.NODO_EXPECTED_TURNS) assert.deepEqual(originals, process.env.NODO_EXPECTED_TURNS.split(",").map(Number));
    assert.deepEqual(errors, []);
    console.log("PASS", controls.length, "orientation controls, aborted and failed reads");
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });

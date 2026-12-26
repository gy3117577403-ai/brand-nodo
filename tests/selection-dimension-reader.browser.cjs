// node tests/selection-dimension-reader.browser.cjs
// Optional private input: NODO_DRAWING_FOLDER and NODO_DIMENSION_REGIONS (JSON).
// Each region has 1-based file (sorted PDF names), page, additional turn,
// relative x, y, width, height on the upright page, and expected [w,h,d] or [].
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");
const root = path.resolve(__dirname, "..");
const source = path.join(root, "sales-workbench/arc-segmented-control/src/selection-dimension-reader.ts");
const assets = path.join(root, "arc-segmented-control/node_modules/pdfjs-dist");

async function run() {
  const folder = process.env.NODO_DRAWING_FOLDER;
  const manifest = process.env.NODO_DIMENSION_REGIONS;
  const regions = manifest ? JSON.parse(fs.readFileSync(manifest, "utf8")) : [];
  if (manifest) assert(folder && regions.length, "Expected PDF samples and private regions");
  const files = regions.length ? fs.readdirSync(folder).filter(n => /\.pdf$/i.test(n)).sort() : [];
  const resolutions = (process.env.NODO_DIMENSION_RESOLUTIONS || "3200").split(",").map(Number);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.NODO_BROWSER || undefined });
  try {
    const tab = await browser.newPage();
    const errors = [];
    tab.on("pageerror", e => errors.push(e.message));
    const origin = "http://127.0.0.1";
    // All fetches (including worker requests) are fulfilled by this test process.
    await tab.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const name = url.pathname;
      if (name === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
      if (name === "/reader.js") return route.fulfill({ contentType: "text/javascript",
        body: stripTypeScriptTypes(fs.readFileSync(source, "utf8")) });
      if (/^\/pdf\/\d+$/.test(name)) {
        const file = files[Number(name.slice(5)) - 1];
        return file ? route.fulfill({ contentType: "application/pdf", path: path.join(folder, file) }) : route.abort();
      }
      if (/^\/(build|cmaps|standard_fonts|wasm|iccs)\/[\w.-]+$/.test(name)) {
        const contentType = name.endsWith(".mjs") ? "text/javascript" : name.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
        return route.fulfill({ contentType, path: path.join(assets, name) });
      }
      return route.abort();
    });
    await tab.goto(origin);
    const checks = await tab.evaluate(async () => {
      const { parseDimensions, readDimensions } = await import("/reader.js");
      const signal = new AbortController().signal;
      const draw = (lines, font = "48px Arial") => {
        const canvas = document.createElement("canvas");
        canvas.width = 1400;
        canvas.height = 85 * lines.length;
        const ctx = canvas.getContext("2d");
        ctx.font = font;
        lines.forEach((line, i) => ctx.fillText(line, 18, 60 + i * 85));
        return canvas;
      };
      const sample = draw(["型号 ES860*2120*935; 另加 240 高底座"]);
      const clipped = draw(["650 × 990 × 740"]);
      const edge = Math.ceil(24 + clipped.getContext("2d").measureText("650 × 990 × 74").width);
      const partial = document.createElement("canvas");
      partial.width = edge;
      partial.height = clipped.height;
      const ctx = partial.getContext("2d");
      ctx.drawImage(clipped, 0, 0);
      ctx.fillRect(edge - 1, 32, 1, 12);
      const stop = new AbortController();
      const pending = readDimensions(sample, stop.signal);
      stop.abort();
      return {
        fullwidth: parseDimensions("型号 B７２０＊１９５０＊４５０ 毫米，底座 150"),
        decimal: parseDimensions("规格 (W*H*D) 705.25mm x 1320mm X 382.5mm"),
        many: parseDimensions("480×820×625\n480×820×625\n460*750*320"),
        invalid: ["未标尺寸", "80x50", "360×450；150 高底座", "520×860\n×420", "80×50×65×100",
          "0*750*240", "-95x200x300", "1200 2200 400"].flatMap(parseDimensions),
        aborted: [await pending, await readDimensions(sample, stop.signal)],
        failed: await readDimensions({ width: 180, height: 48, getContext() { throw new Error(); } }, signal),
        dimensions: await readDimensions(sample, signal),
        partialAutoFill: (await readDimensions(partial, signal)).some(value => value.confident),
        short: await readDimensions(draw(["160 × 220 × 5"]), signal),
        spaces: await readDimensions(draw(["规格 (W*H*D) : 705 X 1320 X 382"], "48px Consolas"), signal),
        fraction: await readDimensions(draw(["650.5 x 1900.2 x 424.3 mm"]), signal),
        units: await readDimensions(draw(["800mm × 230mm × 450mm"]), signal),
        mixed: await readDimensions(draw(["1234 × 5678 × 900", "304X506X789", "304X506X789"]), signal),
        negative: await readDimensions(draw(["", "5×80=400", "M6X1.5", "45 75 85", "460*710  底座160", "240×360×890×240"]), signal),
      };
    });
    const dims = (width, height, depth, confident = true) => ({ width, height, depth, confident });
    assert.deepEqual(checks, {
      fullwidth: [dims("720", "1950", "450")], decimal: [dims("705.25", "1320", "382.5")],
      many: [dims("480", "820", "625", false), dims("460", "750", "320", false)],
      invalid: [], aborted: [[], []], failed: [],
      dimensions: [dims("860", "2120", "935")], partialAutoFill: false,
      short: [dims("160", "220", "5", false)], spaces: [dims("705", "1320", "382")],
      fraction: [dims("650.5", "1900.2", "424.3")], units: [dims("800", "230", "450")],
      mixed: [dims("1234", "5678", "900", false), dims("304", "506", "789", false)], negative: [],
    });
    if (regions.length) {
      const result = await tab.evaluate(async ({ regions, resolutions }) => {
        const { readDimensions } = await import("/reader.js");
        const pdf = await import("/build/pdf.min.mjs");
        pdf.GlobalWorkerOptions.workerSrc = "/build/pdf.worker.min.mjs";
        const signal = new AbortController().signal;
        const checks = [];
        for (const { file, page, turn, x, y, width, height, expected } of regions) {
          const task = pdf.getDocument({ url: "/pdf/" + file, cMapUrl: "/cmaps/", cMapPacked: true,
            standardFontDataUrl: "/standard_fonts/", wasmUrl: "/wasm/", iccUrl: "/iccs/" });
          try {
            const sheet = await (await task.promise).getPage(page);
            const rotation = (sheet.rotate + turn) % 360;
            const base = sheet.getViewport({ rotation, scale: 1 });
            for (const resolution of resolutions) {
              const viewport = sheet.getViewport({ rotation, scale: resolution / Math.min(base.width, base.height) });
              const canvas = document.createElement("canvas");
              canvas.width = Math.ceil(width * viewport.width);
              canvas.height = Math.ceil(height * viewport.height);
              await sheet.render({ canvas, viewport, background: "white",
                transform: [1, 0, 0, 1, -x * viewport.width, -y * viewport.height] }).promise;
              const values = await readDimensions(canvas, signal);
              const ok = expected.length ? values.length === 1 && values[0].confident &&
                ["width", "height", "depth"].every((key, i) => values[0][key] === String(expected[i])) : values.length === 0;
              checks.push({ file, page, resolution, ok });
            }
          } finally {
            await task.destroy();
          }
        }
        return checks;
      }, { regions, resolutions });
      assert.deepEqual(result.filter(check => !check.ok), []);
      console.log("PASS", result.length, "local PDF region checks");
    }
    assert.deepEqual(errors, []);
    console.log("PASS text, canvas OCR, multiple/partial dimensions and cancellation");
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });

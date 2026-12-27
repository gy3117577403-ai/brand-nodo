import {
  beginText, endText, PDFHexString, setFontAndSize, setTextMatrix, showText,
  type PDFDocument, type PDFName, type PDFPage, type PDFRef,
} from "pdf-lib";

// Type 3 uses one-byte codes. Embed each used glyph once, without requiring a
// local Chinese font on the printer or turning the whole sheet into an image.
const em = 160;
const descent = 40;
const pad = 8;
const advance = (char: string) => char.charCodeAt(0) < 128 ? em / 2 : em;
const hex = (code: number) => code.toString(16).padStart(2, "0");

type Subset = {
  ref: PDFRef;
  pages: WeakMap<PDFPage, PDFName>;
  chars: string[];
  bold: boolean;
};

function unicodeMap({ chars, ref }: Subset) {
  const mapping = chars.map((char, i) =>
    `<${hex(i + 1)}> <${PDFHexString.fromText(char).asString().slice(4)}>`); // UTF-16BE without BOM
  const blocks = [];
  while (mapping.length) {
    const block = mapping.splice(0, 100);
    blocks.push(`${block.length} beginbfchar\n${block.join("\n")}\nendbfchar`);
  }
  return `/CIDInit /ProcSet findresource begin
12 dict begin begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /NODO-UCS-${ref.objectNumber} def /CMapType 2 def
1 begincodespacerange <00> <FF> endcodespacerange
${blocks.join("\n")}
endcmap CMapName currentdict /CMap defineresource pop end end`;
}

// Collapse adjacent ink spans into rectangles. One fill per glyph avoids seams
// and per-reader mask compilation limits for complex Chinese characters.
function outline(data: Uint8ClampedArray, width: number, height: number) {
  type Stripe = { left: number; top: number; right: number; bottom: number };
  const stripes: Stripe[] = [];
  const latest: Stripe[] = [];
  for (let y = 0; y < height; y++) {
    const ink = (x: number) => data[4 * (y * width + x) + 3] >= 128;
    for (let x = 0; x < width; x++) {
      if (!ink(x)) continue;
      const left = x;
      while (x < width && ink(x)) x++;
      const prev = latest[left];
      if (prev?.bottom === y && prev.right === x) prev.bottom++;
      else {
        latest[left] = { left, top: y, right: x, bottom: y + 1 };
        stripes.push(latest[left]);
      }
    }
  }
  return stripes.map(({ left, top, right, bottom }) =>
    `${left - pad} ${em - bottom} ${right - left} ${bottom - top} re`).join("\n") + "\nf";
}

function embed(doc: PDFDocument, subset: Subset, pen: CanvasRenderingContext2D) {
  const { context } = doc;
  const procedures: Record<string, PDFRef> = {};
  const height = em + descent;
  pen.font = `${subset.bold ? "bold " : ""}${em}px SimSun, "Songti SC", serif`;
  pen.textAlign = "center";
  subset.chars.forEach((char, i) => {
    const name = "g" + (i + 1);
    const step = advance(char);
    const width = step + 2 * pad;
    pen.clearRect(0, 0, width, height);
    pen.fillText(char, width / 2, em, step);
    const { data } = pen.getImageData(0, 0, width, height);
    procedures[name] = context.register(context.flateStream(
      `${step} 0 -${pad} -${descent} ${step + pad} ${em} d1\n` + outline(data, width, height)));
  });
  context.assign(subset.ref, context.obj({
    Type: "Font", Subtype: "Type3", FontBBox: [-pad, -descent, em + pad, em],
    FontMatrix: [1 / em, 0, 0, 1 / em, 0, 0], CharProcs: procedures,
    FirstChar: 1, LastChar: subset.chars.length, Widths: subset.chars.map(advance),
    Encoding: { Type: "Encoding", Differences: [1, ...Object.keys(procedures)] },
    Resources: {}, ToUnicode: context.register(context.flateStream(unicodeMap(subset))),
  }));
}

export function productionFont(doc: PDFDocument) {
  const subsets: Subset[] = [];
  const glyphs = new Map<string, { subset: Subset; code: string }>();
  function glyph(char: string, bold: boolean) {
    const key = Number(bold) + char;
    const existing = glyphs.get(key);
    if (existing) return existing;
    let subset = subsets.find(face => face.bold === bold && face.chars.length < 255);
    if (!subset) {
      subset = { ref: doc.context.nextRef(), pages: new WeakMap(), chars: [], bold };
      subsets.push(subset);
    }
    const entry = { subset, code: hex(subset.chars.push(char)) };
    glyphs.set(key, entry);
    return entry;
  }

  function text(page: PDFPage, value: string, x: number, y: number, size: number, width: number, bold: boolean) {
    if (!value || width <= 0 || size <= 0) return;
    const runs: { subset: Subset; codes: string }[] = [];
    let units = 0;
    for (const char of value) {
      const { subset, code } = glyph(char, bold);
      units += advance(char);
      const last = runs.at(-1);
      if (last?.subset === subset) last.codes += code;
      else runs.push({ subset, codes: code });
    }
    // A font change inside one line preserves the PDF text cursor and reading order.
    page.pushOperators(beginText(), setTextMatrix(width * em / (size * units), 0, 0, 1, x - width / 2, y - size * .35));
    for (const { subset, codes } of runs) {
      let name = subset.pages.get(page);
      if (!name) {
        name = page.node.newFontDictionary("Form", subset.ref);
        subset.pages.set(page, name);
      }
      page.pushOperators(setFontAndSize(name, size), showText(PDFHexString.of(codes)));
    }
    page.pushOperators(endText());
  }

  function finish() {
    const canvas = document.createElement("canvas");
    canvas.width = em + 2 * pad;
    canvas.height = em + descent;
    const pen = canvas.getContext("2d", { willReadFrequently: true });
    if (!pen) throw new Error("无法绘制清单文字，请重新打开页面后导出。");
    for (const subset of subsets) embed(doc, subset, pen);
  }
  return { text, finish };
}

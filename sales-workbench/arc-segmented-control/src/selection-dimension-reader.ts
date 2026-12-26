type Dimensions = { width: string; height: string; depth: string; confident: boolean };

// A measurement elsewhere on the sheet (e.g. the plinth height) must never
// supply a missing member of a triple. A chain of four is ambiguous as well.
const measure = String.raw`(\d{1,8}(?:\.\d{1,8})?)\s*(?:mm|毫米)?`;
const times = String.raw`\s*[×✖✕∗x*]\s*`;
const triple = new RegExp([measure, measure, measure].join(times), "gi");

function triples(line: string, check: (start: number, end: number) => boolean) {
  const results: Dimensions[] = [];
  for (const match of line.matchAll(triple)) {
    const start = match.index!, end = start + match[0].trimEnd().length;
    if (/[\d.-]$|[\d.]\s*(?:mm|毫米)?\s*[×✖✕∗x*]\s*$/i.test(line.slice(0, start)) ||
        /^\d|^\.\d|^\s*[×✖✕∗x*]\s*\d/i.test(line.slice(end))) continue;
    const [, width, height, depth] = match;
    if ([width, height, depth].every(value => Number(value) > 0))
      results.push({ width, height, depth, confident: check(start, end) });
  }
  return results;
}

function distinct(values: Dimensions[]) {
  const output = new Map<string, Dimensions>();
  for (const value of values) {
    const key = [value.width, value.height, value.depth].join("×");
    if (!output.has(key) || value.confident) output.set(key, value);
  }
  return Array.from(output.values(), value => ({ ...value, confident: output.size === 1 && value.confident }));
}

export function parseDimensions(text: string): Dimensions[] {
  return distinct(text.normalize("NFKC").split(/\r?\n/).flatMap(line => triples(line, () => true)));
}

// The OCR alphabet is deliberately limited to measurements. It needs neither a
// language model nor network access, and no pixels from a selection are cached.
type Box = { x: number; y: number; w: number; h: number };
type Mask = { ink: Uint8Array; stride: number };

function mask(canvas: HTMLCanvasElement): Mask {
  const { width, height } = canvas;
  const rgba = canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
  // Transparent areas count as white. One blank pixel around the mask makes
  // eight-neighbour traversal safe even for a selection touching the ink.
  const stride = width + 2;
  const ink = new Uint8Array(stride * (height + 2));
  for (let y = 1, i = 0; y <= height; y++) {
    for (let x = 1; x <= width; x++, i += 4) {
      if ((765 - rgba[i] - rgba[i + 1] - rgba[i + 2]) * rgba[i + 3] > 36000) ink[y * stride + x] = 1;
    }
  }
  return { ink, stride };
}

function components({ ink, stride }: Mask) {
  const boxes: Box[] = [];
  const queue = new Int32Array(ink.length);
  const offsets = [-stride - 1, -stride, 1 - stride, -1, 1, stride - 1, stride, stride + 1];
  for (let i = 0; i < ink.length; i++) {
    if (ink[i] !== 1) continue;
    let left = stride, top = ink.length, right = 0, bottom = 0;
    queue[0] = i;
    ink[i] = 2;
    let size = 1;
    for (let j = 0; j < size; j++) {
      const p = queue[j], x = p % stride, y = (p - x) / stride;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
      for (const offset of offsets) {
        const next = p + offset;
        if (ink[next] === 1) {
          ink[next] = 2;
          queue[size++] = next;
        }
      }
    }
    const w = right - left + 1, h = bottom - top + 1;
    if (size >= 2 && w <= 2 * h && h <= 8 * w) boxes.push({ x: left, y: top, w, h });
    if (boxes.length > 5000) return [];
  }
  return boxes;
}

// Distribute ink between neighbouring samples, normalising stroke weight and
// glyph size separately so a thin CAD line and a rasterised font can both match.
function shape({ ink, stride }: Mask, { x, y, w, h }: Box) {
  const bins = new Float32Array(12 * 18);
  for (let row = 0; row < h; row++) {
    const v = 17 * (row + 0.5) / h, dy = v - Math.floor(v);
    for (let col = 0; col < w; col++) {
      if (!ink[(y + row) * stride + x + col]) continue;
      const u = 11 * (col + 0.5) / w, dx = u - Math.floor(u);
      const index = Math.floor(v) * 12 + Math.floor(u);
      bins[index] += (1 - dx) * (1 - dy);
      bins[index + 1] += dx * (1 - dy);
      bins[index + 12] += (1 - dx) * dy;
      bins[index + 13] += dx * dy;
    }
  }
  const length = Math.sqrt(bins.reduce((sum, value) => sum + value * value, 0));
  for (let i = 0; i < bins.length; i++) bins[i] /= length;
  return { bins, aspect: w / h };
}

// Generic single-stroke geometry for outline drawings. Also include an S so
// that a series prefix cannot be mistaken for a leading 5.
const strokes: Record<string, string> = {
  "0": "M5 0Q10 3 10 6V14Q10 17 5 20Q0 17 0 14V6Q0 3 5 0Z",
  "1": "M0 6L6 0V20",
  "2": "M0 4L3 0H7L10 3V6L0 20H10",
  "3": "M0 0H7L10 3V6L7 9H3H7L10 12V17L7 20H0",
  "4": "M5 0L0 15H10M7 10V20",
  "5": "M10 0H0V9H7L10 12V17L7 20H1L0 19",
  "6": "M8 0L3 5L0 11V17L3 20H7L10 17V12L7 9H1",
  "7": "M0 4V0H10L4 20",
  "8": "M3 0H7L9 2V7L7 9H3L1 7V2ZM3 9L0 12V17L3 20H7L10 17V12L7 9",
  "9": "M2 20L7 15L10 9V3L7 0H3L0 3V8L3 11H9",
  "S": "M10 2L8 0H2L0 2V6L10 14V18L8 20H2L0 18",
  "X": "M0 0L11 20M11 0L0 20",
  "*": "M0 0L10 10M0 10L10 0M5 0V10M0 5H10",
};

function references() {
  const samples = [];
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 88;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  for (const font of ["", "56px Arial", "bold 56px Arial", "56px Consolas", "56px Times New Roman", "56px Segoe UI", "56px Calibri", "56px SimSun", "56px Verdana"]) {
    for (const char of font ? "0123456789Xx×*SDJm" : Object.keys(strokes)) {
      ctx.clearRect(0, 0, 88, 88);
      if (font) {
        ctx.font = font;
        ctx.fillText(char, 8, 64);
      } else {
        ctx.setTransform(3, 0, 0, 3, 8, 8);
        ctx.lineWidth = 0.8;
        ctx.lineJoin = "round";
        ctx.stroke(new Path2D(strokes[char]));
        ctx.resetTransform();
      }
      const image = mask(canvas);
      const [box] = components(image);
      if (box) samples.push({ char: /[xX×*]/.test(char) ? "×" : char, ...shape(image, box) });
    }
  }
  return samples;
}

let alphabet: ReturnType<typeof references> | undefined;

function classify(image: Mask, box: Box) {
  const { bins, aspect } = shape(image, box);
  let best = 0, runnerUp = 0, char = "?";
  alphabet ??= references();
  for (const sample of alphabet) {
    let score = -0.07 * Math.abs(Math.log(aspect / sample.aspect));
    for (let i = 0; i < bins.length; i++) score += bins[i] * sample.bins[i];
    if (score > best) {
      if (char !== sample.char) runnerUp = best;
      best = score;
      char = sample.char;
    } else if (char !== sample.char) runnerUp = Math.max(runnerUp, score);
  }
  return { char: best >= (char === "×" ? 0.81 : 0.73) ? char : "?", sure: best >= 0.79 && best - runnerUp >= 0.035 };
}

function baselines(boxes: Box[]) {
  const rows: { center: number; height: number; count: number }[] = [];
  for (const { y, w, h } of boxes) {
    if (h < 9 || w > 1.3 * h) continue;
    const center = y + h / 2;
    const row = rows.find(r => Math.abs(h - r.height) < 0.2 * h && Math.abs(center - r.center) < 0.13 * h);
    if (!row) rows.push({ center, height: h, count: 1 });
    else {
      row.count++;
      row.height += (h - row.height) / row.count;
      row.center += (center - row.center) / row.count;
    }
  }
  return rows.filter(row => row.count >= 3).sort((a, b) => a.center - b.center);
}

// A clipped final digit may leave only a very thin sliver which the component
// filter discarded. Don't silently accept the shortened number in that case.
function clearEdges({ ink, stride }: Mask, { x, y, w, h }: Box) {
  if (y <= 1 || y + h >= ink.length / stride - 1) return false;
  const margin = 0.48 * h;
  const left = x <= margin, right = stride - x - w <= margin;
  if (left || right) {
    for (let row = y; row < y + h; row++) {
      if ((left && ink[row * stride + 1]) || (right && ink[row * stride + stride - 2])) return false;
    }
  }
  return true;
}

function readLine(image: Mask, boxes: Box[], center: number, height: number) {
  let line = "", right = -Infinity;
  const certain: boolean[] = [];
  for (const box of boxes) {
    const { x, y, w, h } = box;
    const dy = (y + h / 2 - center) / height;
    if (Math.abs(dy) > 0.51 || h > 1.28 * height || w > 1.5 * height) continue;
    const digit = h >= 0.74 * height && Math.abs(dy) <= 0.19;
    let char = "?", sure = false;
    if (h < 0.33 * height) {
      if (dy < 0.20 || w > 0.33 * height) continue;
      char = /\d$/.test(line) ? "." : "|";
      sure = w >= h / 2 && h >= w / 2;
    } else {
      const glyph = classify(image, box);
      if (digit || glyph.char === "×" || glyph.char === "m") {
        char = glyph.char;
        sure = glyph.sure;
      }
    }
    // Spaces may surround a multiplication sign but must not join separate
    // annotations into a larger number.
    const gap = (x - right) / height;
    if (gap > 1.7 || (gap > 0.54 && !/[×m.]/.test(char) && !/[×m.]$/.test(line))) {
      line += "|";
      certain.push(false);
    }
    line += char;
    certain.push(sure && clearEdges(image, box));
    right = x + w;
  }
  // A stray stroke can look like a single digit. Accept these short sizes
  // only in an otherwise clean run, and ask the operator to verify them.
  const results = triples(line, (a, b) => certain.slice(a, b).every(Boolean) &&
    line[a - 1] !== "?" && line[b] !== "?" && !/(?:^|×)0\d/.test(line.slice(a, b)));
  return results.flatMap(value => {
    if ([value.width, value.height, value.depth].every(part => part.length >= 2)) return [value];
    return value.confident ? [{ ...value, confident: false }] : [];
  });
}

export async function readDimensions(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<Dimensions[]> {
  if (signal.aborted || canvas.width < 16 || canvas.height < 9 || canvas.width * canvas.height > 8_000_000) return [];
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    if (signal.aborted) return [];
    const image = mask(canvas);
    const boxes = components(image).sort((a, b) => a.x - b.x);
    const results: Dimensions[] = [];
    let last = performance.now();
    for (const { center, height } of baselines(boxes)) {
      if (performance.now() - last > 16) {
        await new Promise(resolve => setTimeout(resolve, 0));
        if (signal.aborted) return [];
        last = performance.now();
      }
      results.push(...readLine(image, boxes, center, height));
    }
    return distinct(results);
  } catch {
    // A detached, unavailable or cross-origin canvas must leave fields untouched.
    return [];
  }
}

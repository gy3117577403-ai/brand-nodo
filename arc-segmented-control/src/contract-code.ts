import { trialPrefix } from "./trial-route";

// The complete contract ID stays intact in exports and in all lookups and writes.
export function contractExportCode(id?: string | null) {
  const code = String(id || "");
  return trialPrefix && /^HT-/i.test(code) ? "TEST-" + code : code;
}

export function contractCode(id?: string | null) {
  return contractExportCode(id).replace(/^((?:TEST-)?HT-[0-9a-f]{8})(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, "$1");
}

// Display only. Keep the complete contract ID for routes, lookups and writes.
export function contractCode(id?: string | null) {
  return String(id || "").replace(/^(HT-[0-9a-f]{8})(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, "$1");
}

export { aeKitPartName, kitEntries, kitFor } from "./ae-kits.ts";

export function kitAmount(rows: readonly { included?: boolean; amount: number | null; issue?: string }[]) {
  const charged = rows.filter(row => !row.included);
  if (!charged.length || charged.some(row => row.issue || row.amount == null)) return null;
  return charged.reduce((sum, row) => sum + Math.round(row.amount! * 100), 0) / 100;
}

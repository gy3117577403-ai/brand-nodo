// Stable catalog keys are shared by both workbenches and saved quotations.
export const partLabels = { accessory: "自制件", auxiliary: "采购件" } as const;

// Resolve only the type field of older quotes, leaving part names and files intact.
export function partTypeLabel(type?: string) {
  if (type === "附件") return partLabels.accessory;
  if (type === "辅料" || type === "外购件") return partLabels.auxiliary;
  return type;
}

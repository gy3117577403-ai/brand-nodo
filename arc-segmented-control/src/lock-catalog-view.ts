// These editions use X/Y for the door and +Z toward the viewer. Only set
// the initial camera. Keep the source axes for assembly and measurements.
type Mesh = { parts: unknown[] };

export function trialLockModel(mesh?: Mesh) {
  const part = mesh?.parts[0];
  if (!part || typeof part !== "object" || !("id" in part) || typeof part.id !== "string") return;
  return part.id.match(/^jn-(ms705-1|ms713-3a|ms830)-(?:steel|stainless)-v1-/)?.[1];
}

export function lockOrientation(mesh: Mesh) {
  const model = trialLockModel(mesh);
  return model === "ms713-3a" || model === "ms830" ? { view: "top" as const } : undefined;
}

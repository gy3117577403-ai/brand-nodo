import type { BomRow, Cabinet, Sheet } from "./bom-data";
import type { DoorBraceRule } from "./door-brace";
import type { HingePlan } from "./hinge-layout";
import type { FoamRule } from "./ae-linkage";
import { confirmedLocks } from "./door-lock-policy";

// These rules are in use for assembly. The model archive, shop drawing
// checks and signed machining decisions retain their original evidence.
type Scope = Pick<Cabinet, "model" | "hinge">;
type Rule = { family: string; revision: number; scopes: string[] };
function inUse(spec: Scope, rule: Rule | undefined, family: string, revision: number) {
  return spec?.model === "AE-101" && (spec.hinge === "left" || spec.hinge === "right") &&
    rule?.family === family && rule.revision === revision &&
    rule.scopes?.includes(spec.model + ":" + spec.hinge);
}

export function usesHingeJoint(spec: Scope, plan?: HingePlan) {
  const joint = plan?.joint, rule = joint?.rule;
  return !!(plan && joint && rule && inUse(spec, rule, "ae/door/hinge-joint", 2) &&
    !plan.issue && !plan.detached && !plan.tubeCount && plan.count > 0 &&
    plan.count === plan.levels?.length && plan.axis?.revision === 2 &&
    rule.fixedCode === "30209000001" && rule.tubeCode === "30209000002" &&
    joint.length === 25 && rule.inside === 26 && joint.endGap === 0.5 &&
    rule.pinDiameter === 4.9 && rule.pinLength === 60);
}

export function usesBrace(spec: Scope, rule: DoorBraceRule | undefined,
    brace: { length: number; endBore: number; count: number }, variant?: string) {
  return !variant && inUse(spec, rule, "ae/door/brace", 1) && rule?.code === "FJ.WJJ" &&
    brace.length === 510 && brace.endBore === 6 && brace.count === 18 &&
    rule.bore === 4.2 && rule.pitch === 25;
}

export function usesFoam(spec: Scope, rule?: FoamRule) {
  return inUse(spec, rule, "ae/door/foam", 1) && rule?.code === "R6" &&
    rule.radius === 6 && !rule.meeting;
}

export function hardwareRule(sheet: Sheet, row: BomRow) {
  const { spec, hingePlan, structurePlan, lockPlan } = sheet;
  if (row.depth || row.modelVersion !== 1 || spec?.material !== "steel" ||
      row.fitting?.placeholder || row.fitting?.trialLock || row.mountLink?.issue ||
      !["available", "pending"].includes(row.modelStatus)) return;
  if (row.code === "30209000001" && row.modelCode === "AE-PUR-30209000001" &&
      row.modelAsset === "ae-pur-30209000001-v1" && !row.fitting?.revision &&
      row.perUnit === hingePlan?.count && usesHingeJoint(spec, hingePlan))
    return "动静铰链 V2";
  const lock = confirmedLocks.MS813;
  if (row.code !== lock.code || row.modelCode !== lock.steel || row.modelAsset !== "jn-ms813-zinc-v1" ||
      !inUse(spec, structurePlan?.lockBraceRule, "ae/door/lock-brace", 4)) return;
  const mounts = lockPlan?.filter(m => m.id.startsWith(row.id + "/"));
  if (mounts?.length && mounts.length === row.perUnit && mounts.every(m =>
      m.kind === "MS813" && m.hand === spec.hinge && m.rule?.enabled && !m.issue &&
      !m.keeperReview && (!m.check || m.confirmed))) return "门锁与弯角件 V4";
}

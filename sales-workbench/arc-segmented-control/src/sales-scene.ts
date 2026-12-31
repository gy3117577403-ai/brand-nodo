import {aeBusinessName} from "./ae-kits";
import * as T from "three";
import { fixedToBody, planAssembly } from "./assembly-layout";
import type { Sheet } from "./bom-data";
import type { MeshData, Mount, TrialItem } from "./fitting-layout";
import type { PriceRecord } from "./price-library-api";
import { accessory, disposeTree, enclosure, locate, lockDoors, matchesCabinet, sealPaths } from "./fitting-geometry";
import { isolateJoint, jointGeometry } from "./hinge-geometry";
import { isJoint, type HingeSettings } from "./hinge-layout";
import { type LockRules } from "./lock-pattern";
import { refs } from "./control-layout";
import { buildRig, type Library } from "./control-rig";
import { drive } from "./lock-rig";
import { closed, defaultMotion, type Pose } from "./lock-motion";
import { readSalesScene, type Specs } from "./selection-api";

interface Assembly {
  sheet: Sheet;
  keys: Record<string, string>;
  meshes: Record<string, MeshData>;
  cabinet?: MeshData;
  items: TrialItem[];
  revision?: number;
  hingeSettings?: HingeSettings;
  lockRules?: LockRules;
}
export type ScenePacket = { signature: string; shareProof?:string } & Partial<Assembly>;
export type SalesModel = ReturnType<typeof assemble>;
export type Layer = "left" | "right" | "mount" | "inner" | "body" | "roof" | "base";
export type Component = { layer: Layer; name: string; major: boolean };
const names: Record<Layer, string> = { left: "左门板", right: "右门板", mount: "安装板", inner: "内门组件",
  body: "箱体", roof: "顶部组件", base: "底座组件" };

// One transform per physical root. A child already travels with its parent (lock, linkage, etc).
// Use the installed plate position, not a percentage of the smallest cabinet dimension.
function layout(spec: ReturnType<typeof planAssembly>["spec"], roots: Map<T.Object3D, Component>) {
  const bounds = new Map<Layer, T.Box3>();
  const movers: { node: T.Object3D; at: T.Vector3; layer: Layer }[] = [];
  for (const [node, {layer}] of roots) {
    if (layer === "body") continue;
    let parent = node.parent;
    while (parent && (!roots.has(parent) || roots.get(parent)?.layer === "body")) parent = parent.parent;
    if (parent) continue;
    const box = bounds.get(layer) ?? new T.Box3();
    box.expandByObject(node);
    bounds.set(layer, box);
    movers.push({node, at: node.position.clone(), layer});
  }
  const w = spec.width, d = spec.depth, h = spec.height, pair = spec.model === "AE-202";
  const plate = Number(bounds.has("mount")), inner = Number(bounds.has("inner"));
  const gap = Math.max(.21 * w, .26 * d);
  const first = .07 * w + .10 * d;
  const front = Math.max(.43 * w + .45 * d, first + (plate + inner) * gap);
  const lift = T.MathUtils.clamp(.27 * h, w * .16, w * .42);
  const offsets = new Map<Layer, {delta: T.Vector3; delay: number}>();
  for (const [layer, box] of bounds) {
    const c = box.getCenter(new T.Vector3());
    const delta = new T.Vector3();
    let delay = 0;
    if (layer === "roof" || layer === "base") {
      delta.z = layer === "roof" ? lift : -lift;
      delay = .12;
    } else {
      // A shallow fan leaves each projected face readable from the sales three-quarter view.
      // With two doors the leaves flank the inner assembly on opposite sides.
      let lane: number, y: number;
      if (layer === "mount") {
        lane = -1; y = -first; delay = inner ? .31 : .21;
      } else if (layer === "inner") {
        lane = pair && plate ? 1 : -1 - plate;
        y = plate ? -(front + first) / 2 : -first;
        delay = .15;
      } else {
        lane = !pair ? -1 - plate - inner : layer === "left" ? -.82 - Number(!!(plate || inner)) : .82 + plate * inner;
        y = -front;
      }
      const sideGap = lane > 0 ? d * .46 : 0;
      const dx = w * .5 + lane * w * 1.16 + sideGap - y * .46 - c.x;
      delta.set(dx, y - c.y, 0);
    }
    offsets.set(layer, {delta, delay});
  }
  return (value: number) => {
    for (const {node, at, layer} of movers) {
      const {delta, delay} = offsets.get(layer)!;
      const raw = T.MathUtils.smoothstep(value, delay, 1);
      // A delayed layer catches up by the 75% presentation stop, without a snap at 100%.
      const progress = raw + (.34 + 1.45 * delay) * raw * (1 - raw);
      // Bring the recessed plate clear of the opening before moving it across the housing.
      const advance = layer === "mount" ? .9 * T.MathUtils.smoothstep(value, delay, .72) + .1 * progress : progress;
      node.position.set(at.x + delta.x * progress, at.y + delta.y * advance, at.z + delta.z * progress);
    }
  };
}

// Geometry, hinge axes, machining and fixtures come from the engineering assembly.
// Only the transforms used to present the finished groups belong to this viewer.
function assemble(packet: Assembly & {signature:string}) {
  const { sheet, cabinet, keys, meshes } = packet;
  const assets = Object.fromEntries(Object.entries(keys).map(([id, key]) => [id, meshes[key]]));
  const records = sheet.rows.filter(row => !row.depth).map(row => ({
    ...row, version: row.modelVersion, meshUrl: assets[row.id] ? "installed" : "",
  })) as unknown as PriceRecord[];
  for (const kit of sheet.fixingPlan?.innerDoor?.kits ?? []) {
    const id = "@inner/" + kit.kind;
    if (assets[id] && !records.some(r => keys[r.id] === keys[id] && r.meshUrl)) {
      const version = (kit as {modelVersion?: number}).modelVersion;
      records.push({ ...kit, id, version, meshUrl: "installed" } as unknown as PriceRecord);
    }
  }
  const link = sheet.linkage?.settings;
  const config = link && { ...link, fixing: sheet.fixingPlan?.settings ?? link.fixing };
  const { spec, mounts, checks } = planAssembly(sheet, records, packet.items, false, sheet.structurePlan?.gauge.door,
    config, packet.lockRules ?? undefined, cabinet?.parameters?.holes ?? [], !!cabinet, packet.hingeSettings ?? undefined);
  if (cabinet && !matchesCabinet(spec, cabinet)) throw new Error("当前选型与技术模型不一致，请刷新后核对。");
  const { base, doors } = enclosure(spec, cabinet, true, !!config, !!sheet.hingePlan);
  const missing = new Set(checks.map(check => check.row.name));
  const pieces: { node: T.Group; mount: Mount }[] = [];
  const roots = new Map<T.Object3D, Component>();
  const assemblies = new Map<Layer, Component>();
  function tag(node: T.Object3D, layer: Layer, name = names[layer]) {
    // A folded plate, its lips and the several roots of an inner-door kit make one focus target.
    const major = name === names[layer];
    const entry = (major && assemblies.get(layer)) || {layer, name, major};
    if (major) assemblies.set(layer, entry);
    roots.set(node, entry);
  }
  tag(base, "body");
  for (const node of base.children) {
    const {surface, assembly} = node.userData;
    if (surface === "mount" || assembly === "structure/mount") tag(node, "mount");
    else if (node === doors.left?.parent) tag(node, "left");
    else if (node === doors.right?.parent) tag(node, "right");
    else if (surface === "stud" || surface === "earth") tag(node, "body", surface === "stud" ? "安装螺柱" : "接地螺柱");
  }
  const linked = mounts.filter(isJoint);
  const joints = sheet.hingePlan ? jointGeometry(base, doors, spec, linked.filter(m => m.hardware === "hinge"), !!cabinet) : [];
  for (const joint of joints) {
    const hinge = linked.find(item => item.id === joint.userData.item);
    if (hinge) tag(joint, hinge.hand, "铰链");
  }
  if (config) for (const foam of sealPaths(spec, doors, config, false))
    tag(foam, foam.parent === doors.right ? "right" : "left", "发泡密封条");
  const controls = sheet.structurePlan?.controls;
  const library: Library = {};
  for (const key of Object.keys(refs) as (keyof typeof refs)[]) {
    const row = records.find(r => r.code === refs[key] || r.modelCode === refs[key]);
    if (row) library[key] = assets[row.id];
  }
  if (assets["@stay"]) {
    library.originalStop = library.stop;
    library.stop = assets["@stay"];
  } else if (keys["@stay"]) missing.add("门限位器");
  const rig = controls && buildRig(spec, controls, library);
  if (rig) {
    base.add(rig.root);
    for (const node of rig.root.children) {
      const hand = node.children.find(child => child.name === "left-door" || child.name === "right-door");
      if (hand) tag(node, hand.name === "left-door" ? "left" : "right", "门控组件");
    }
  }
  for (const mount of mounts) {
    const parent = fixedToBody(mount) ? base : doors[mount.hand];
    const mesh = assets[mount.material.id];
    if (!parent || !mesh || mount.innerAssets?.some(r => !assets[r.id])) {
      missing.add(mount.material.name);
      continue;
    }
    const node = accessory(mesh, mount, spec, assets);
    parent.add(node);
    locate(node, mount, spec, false);
    pieces.push({ node, mount });
    let owner = mount;
    for (let depth = 0; owner.carrier && depth < mounts.length; depth++) owner = owner.carrier;
    const kind = owner.hardware;
    if (owner.inner || owner.siteInner || kind === "innerDoor") tag(node, "inner");
    else if (parent !== base || kind === "seal" || isJoint(owner)) {
      const name = isJoint(owner) ? "铰链" : mount.rod || mount.siteRod ? aeBusinessName(mount.material.code,mount.material.name) :
        kind === "seal" ? "密封条" : aeBusinessName(mount.material.code,mount.material.name) || "门板附件";
      tag(node, owner.hand, name);
    } else if (owner.outfit?.face === "top" || owner.material.fitting?.canopy ||
      kind === "ring" || kind === "plate") tag(node, "roof", aeBusinessName(owner.material.code,owner.material.name) || names.roof);
    else if (owner.outfit?.kind === "base" || owner.outfit?.kind === "cover") tag(node, "base");
    else if (owner.pose?.surface === "mount") tag(node, "mount", owner.material.name || names.mount);
    else tag(node, "body", aeBusinessName(owner.material.code,owner.material.name) || "箱体附件");
  }
  lockDoors(base, doors, spec, mounts, undefined);
  if (sheet.hingePlan) isolateJoint(base, doors, joints, undefined, undefined, linked, false);
  base.updateMatrixWorld(true);
  const spreadGroups = layout(spec, roots);
  let position = closed, expansion = 0;
  function apply(pose: Pose, spread: number) {
    position = pose;
    expansion = spread;
    if (doors.left) doors.left.parent!.rotation.z = -T.MathUtils.degToRad(pose.left);
    if (doors.right) doors.right.parent!.rotation.z = T.MathUtils.degToRad(pose.right);
    for (const { node, mount } of pieces) drive(node, mount, spec, pose.release, defaultMotion);
    if (spec.structure?.panels?.config.lock.drive)
      base.getObjectByName("ms830-drive")?.userData.slide(pose.release);
    rig?.pose(pose);
    spreadGroups(spread);
  }
  apply(closed, 0);
  const bounds = new T.Box3().setFromObject(base);
  // An export can outlive its tab. Lease the installed geometry, including the door
  // rig, and put every transform back synchronously before yielding to the UI.
  let readers = 0, retired = false;
  function retain() {
    if (retired) throw new Error("选型已切换，请重新打开分享。");
    readers++;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      if (!--readers && retired) disposeTree(base);
    };
  }
  function sample<T>(pose:Pose, level:number, render:()=>T) {
    const saved=position, spread=expansion;
    try { apply(pose, level); base.updateMatrixWorld(true); return render(); }
    finally { apply(saved,spread); base.updateMatrixWorld(true); }
  }
  return {base,spec,roots,bounds,apply,sample,retain,signature:packet.signature,
    held:()=>readers>0, revision:packet.revision,missing:[...missing],
    dispose() { if (!retired && !readers) disposeTree(base); retired=true; }};

}

// Scoped to one mounted quotation. Keep live geometry, never write engineering files to browser storage.
// Requests in flight are coalesced even if a product is quickly reselected during loading.
export class ScenePool {
  private models = new Map<string, SalesModel>();
  private loads = new Map<string, Promise<SalesModel>>();
  private bindings = new Map<string, string>();
  private tickets = new Map<string,string>();
  shareProof(key:string){ return this.tickets.get(key)??""; }
  private lifetime = new AbortController();
  private visible?: SalesModel;
  pin(model?: SalesModel) { this.visible = model; }
  load(key: string, quote: string, line: string, revision: number, fields?: Specs) {
    const signature = this.bindings.get(key);
    const ready = signature && this.models.get(signature);
    if (ready) {
      this.models.delete(signature);
      this.models.set(signature, ready);
      return Promise.resolve(ready);
    }
    const pending = this.loads.get(key);
    if (pending) return pending;
    const signal = this.lifetime.signal;
    const fetchModel = async () => {
      let packet = await readSalesScene(quote, line, revision, fields, Array.from(this.models.keys()), signal);
      signal.throwIfAborted();
      let model = this.models.get(packet.signature);
      if (!model && !packet.sheet) {
        // A concurrent read may have evicted the advertised hit.
        packet = await readSalesScene(quote, line, revision, fields, [], signal);
        signal.throwIfAborted();
        model = this.models.get(packet.signature);
      }
      if (!model) {
        if (!packet.sheet || !packet.keys || !packet.meshes || !packet.signature)
          throw new Error("未收到完整三维资料，请重试。");
        model = assemble(packet as Assembly & {signature:string});
      }
      this.models.delete(packet.signature);
      this.models.set(packet.signature, model);
      this.bindings.set(key, packet.signature);
      this.tickets.delete(key);
      if(packet.shareProof)this.tickets.set(key,packet.shareProof);
      if(this.tickets.size>64)this.tickets.delete(this.tickets.keys().next().value!);
      if (this.bindings.size > 64) this.bindings.delete(this.bindings.keys().next().value!);
      for (const [id, previous] of this.models) {
        if (this.models.size <= 12) break;
        if (previous === this.visible || previous === model || previous.held()) continue;
        for (const [key, value] of this.bindings) if (id === value) this.bindings.delete(key);
        previous.dispose();
        this.models.delete(id);
      }
      return model;
    };
    const work = fetchModel().finally(() => this.loads.delete(key));
    this.loads.set(key, work);
    return work;
  }
  dispose() {
    this.lifetime.abort();
    for (const model of this.models.values()) model.dispose();
    this.models.clear();
    this.bindings.clear();
    this.loads.clear();
  }
}

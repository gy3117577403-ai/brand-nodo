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
export type ScenePacket = { signature: string } & Partial<Assembly>;
export type SalesModel = ReturnType<typeof assemble>;
type Offset = { node: T.Object3D; at: T.Vector3; delta: T.Vector3; delay: number };

// Geometry, hinge axes, machining and fixtures come from the engineering assembly.
// Only the transforms used to present the finished groups belong to this viewer.
function assemble(packet: Assembly) {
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
  const offsets: Offset[] = [];
  const scale = Math.min(spec.width * .20, spec.height * .14, spec.depth * .38);
  const move = (node: T.Object3D, x: number, y: number, z: number, delay = 0) =>
    offsets.push({ node, at: node.position.clone(), delta: new T.Vector3(x, y, z).multiplyScalar(scale), delay });
  const skins = new Map<T.Material, { opacity: number; transparent: boolean; depthWrite: boolean }>();
  const skin = (node: T.Object3D) => node.traverse(part => {
    if (!(part instanceof T.Mesh)) return;
    const m = part.material;
    if (m instanceof T.MeshStandardMaterial && !skins.has(m))
      skins.set(m, { opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite });
  });
  for (const node of base.children) {
    const { surface, assembly, frame } = node.userData;
    if (surface === "mount" || assembly === "structure/mount") {
      move(node, 0, -.66, 0, .20);
    } else if (surface === "stud" || surface === "earth") {
      continue;
    } else if (node === doors.left?.parent || node === doors.right?.parent) {
      move(node, node === doors.left?.parent ? -.32 : .32, -1.12, 0);
      skin(node);
    } else if (surface || frame || assembly?.startsWith("structure/")) skin(node);
  }
  const linked = mounts.filter(isJoint);
  const joints = sheet.hingePlan ? jointGeometry(base, doors, spec, linked.filter(m => m.hardware === "hinge"), !!cabinet) : [];
  if (config) sealPaths(spec, doors, config, false);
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
      if (hand) move(node, hand.name === "left-door" ? -.32 : .32, -1.12, 0);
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
    // A roof, plinth or inner door moves as a kit. Never fan out its fixings.
    if (parent !== base) continue;
    let owner = mount;
    for (let depth = 0; owner.carrier && depth < mounts.length; depth++) owner = owner.carrier;
    if (owner.inner) move(node, 0, -.88, 0, .1);
    else if (owner.outfit?.face === "top" || owner.material.fitting?.canopy ||
      owner.hardware === "ring" || owner.hardware === "plate") move(node, 0, 0, .58, .18);
    else if (owner.outfit?.kind === "base" || owner.outfit?.kind === "cover") move(node, 0, 0, -.54, .18);
    else if (owner.pose?.surface === "mount") move(node, 0, -.66, 0, .2);
  }
  lockDoors(base, doors, spec, mounts, undefined);
  if (sheet.hingePlan) isolateJoint(base, doors, joints, undefined, undefined, linked, false);
  for (const door of Object.values(doors)) if (door?.userData.sketch) skin(door.userData.sketch);
  function apply(pose: Pose, spread: number, see: number) {
    if (doors.left) doors.left.parent!.rotation.z = -T.MathUtils.degToRad(pose.left);
    if (doors.right) doors.right.parent!.rotation.z = T.MathUtils.degToRad(pose.right);
    for (const { node, mount } of pieces) drive(node, mount, spec, pose.release, defaultMotion);
    if (spec.structure?.panels?.config.lock.drive)
      base.getObjectByName("ms830-drive")?.userData.slide(pose.release);
    rig?.pose(pose);
    for (const { node, at, delta, delay } of offsets) {
      node.position.copy(at).addScaledVector(delta, T.MathUtils.smoothstep(spread, delay, 1));
    }
    for (const [m, original] of skins) {
      const transparent = see > 0 || original.transparent;
      if (transparent !== m.transparent) { m.transparent = transparent; m.needsUpdate = true; }
      m.opacity = original.opacity * (1 - .84 * see);
      m.depthWrite = !see && original.depthWrite;
    }
  }
  apply(closed, 0, 0);
  const bounds = new T.Box3().setFromObject(base);
  return { base, spec, bounds, apply, revision: packet.revision, missing: [...missing], dispose: () => disposeTree(base) };
}

// Scoped to one mounted quotation. Keep live geometry, never write engineering files to browser storage.
// Requests in flight are coalesced even if a product is quickly reselected during loading.
export class ScenePool {
  private models = new Map<string, SalesModel>();
  private loads = new Map<string, Promise<SalesModel>>();
  private bindings = new Map<string, string>();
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
        model = assemble(packet as Assembly);
      }
      this.models.delete(packet.signature);
      this.models.set(packet.signature, model);
      this.bindings.set(key, packet.signature);
      if (this.bindings.size > 64) this.bindings.delete(this.bindings.keys().next().value!);
      for (const [id, previous] of this.models) {
        if (this.models.size <= 12) break;
        if (previous === this.visible || previous === model) continue;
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

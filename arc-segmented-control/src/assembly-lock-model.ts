import * as T from "three";
import { accessory, enclosure, locate } from "./fitting-geometry";
import { panelSize, type Hand, type MeshData } from "./fitting-layout";
import { opening } from "./fitting-panel";
import { frame, hardware, outlineLock, solid } from "./panel-geometry";
import { lockHoles, mainFace, type drawings } from "./panel-layout";
import type { Plan } from "./assembly-layout";
import {kindOf} from "./lock-pattern";
import {lockRails} from "./door-brace";

type Drawing = keyof typeof drawings.templates;

export function drawingLock(kind: Drawing, model = outlineLock(kind), gauge = 0) {
  // Add the rim only to this preview's locator.
  if (kind === "MS705") solid(model, new T.CylinderGeometry(10, 11, 5, 48), "#e0b77e", 0, -9, 0);
  const core = model.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.CylinderGeometry);
  if (core) {
    const ring = new T.TorusGeometry(6.7, .65, 12, 48);
    ring.rotateX(Math.PI / 2);
    solid(model, ring, "#efce98", 0, core.position.y - 3, core.position.z);
    solid(model, new T.BoxGeometry(7, .4, 1.5), "#342d26", 0, core.position.y - 3, core.position.z);
  }
  // Flat overlays on the rear show the original door cut profiles. They are
  // not mounting studs and are independent of the project's drilling switch.
  for (const hole of lockHoles(kind, "door", 0, 0, "preview")) {
    const profile = new T.Shape(opening(hole).getPoints(32));
    const shape = new T.ShapeGeometry(profile).rotateX(Math.PI / 2);
    solid(model, shape, "#364e60", 0, gauge + .2, 0, true).name = "图纸孔型";
  }
  return model;
}

export type LockPosition = {hand:Hand; edge:number; height:number; top?:number};
export type LockSite = LockPosition & {point:T.Vector3; bounds:T.Box3; layer:number};
export const doorLayer = 1;

// One model serves both views. Layer 0 includes the enclosure, 1 only the
// door leaves and their fittings, and each higher layer isolates one lock.
export function lockAssembly({spec, mounts}: Plan, assets: Record<string, MeshData>, drawing?: Drawing) {
  // Use the same folded AE shell, hinges and leaf origins as the assembly
  // viewer, omitting unrelated project parts, cutouts and fabrication details.
  const previewRails=spec.structure?.panels?{...spec.structure.panels.brace,disabled:spec.structure.panels.config.braceDisabled}:lockRails(spec.model==="AE-202",
    kindOf(mounts.find(m=>kindOf(m)))??"",spec.structure?.lockBraceRule,spec.structure?.doorBraceRule);
  const {base, doors} = enclosure({...spec, previewRails, structure:undefined, bodyCuts:undefined});
  const {width} = panelSize(spec);
  const sites: LockSite[] = [];
  function register(part:T.Group, hand:Hand) {
    const point = part.getWorldPosition(new T.Vector3());
    const local = doors[hand]!.worldToLocal(point.clone());
    const layer = 2 + sites.length;
    part.traverse(o => o.layers.enable(layer));
    sites.push({point, layer, hand, edge:hand === "right" ? local.x : width - local.x,
      height:local.z, bounds:new T.Box3().setFromObject(part, true)});
  }
  for (const m of mounts) {
    const mesh = assets[m.material.id];
    if (!mesh) continue;
    const part = accessory(mesh, m, spec);
    doors[m.hand]!.add(part);
    locate(part, m, spec, false);
    if (m.profile === "lock" || m.material.fitting?.trialLock) register(part, m.hand);
  }
  const cfg = spec.structure?.panels?.config ?? spec.structure?.config.panels;
  if (cfg && (drawing || cfg.lock.keeper)) {
    // The panel frame already mirrors right-hand leaves. Keep any optional
    // transmission or keeper on the door, outside the isolated part layer.
    for (const door of Object.values(doors)) {
      const hand: Hand = door.userData.hand;
      const face = spec.model === "AE-202" && hand === "right" ? "door_right" : "door";
      const layer = frame(spec, face);
      door.add(layer);
      hardware(layer, spec, {...cfg, vents:[]}, face);
      if (drawing && cfg.lock.kind === drawing && face === mainFace(spec)) {
        const body = layer.children.find(o => o.userData.pick === "l0");
        if (body instanceof T.Group) {
          const drive = body.getObjectByName("ms830-drive");
          if (drive) layer.attach(drive);
          register(drawingLock(drawing, body, spec.gauge ?? 2), hand);
        }
      }
    }
  }
  for (const door of Object.values(doors)) door.traverse(o => o.layers.enable(doorLayer));
  sites.sort((a,b) => b.height - a.height);
  if(sites.length===2)sites[0].top=panelSize(spec).height-sites[0].height;
  return {base, sites, spec};
}

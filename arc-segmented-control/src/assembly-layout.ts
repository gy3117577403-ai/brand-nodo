import type { BomRow, Sheet } from "./bom-data";
import type { PriceRecord } from "./price-library-api";
import { baseRule, eligible, initialRule, isAE, leftRight, overlaps, panelSize, pose, ruleKey, trialId,
  type Hand, type Mount, type Size, type Spec, type TrialItem } from "./fitting-layout";

export type Check = { row: BomRow; reason: string };
export type Plan = { spec: Spec; mounts: Mount[]; checks: Check[]; hasRods: boolean };
export const assemblySide = (m: Mount) => m.hardware === "ring" ? "箱顶" : m.hardware === "hinge"
  ? leftRight(m.hand)+"框" : leftRight(m.hand)+"门"+(m.rule.side === "inside" ? "内" : "外");
export function hardware(m:PriceRecord):Mount["hardware"] {
  if (m.version !== 1 || m.fitting?.revision || m.modelCode !== "AE-PUR-"+m.code) return;
  switch (m.code) {
    case "30209000001": return "hinge";
    case "30315000020": return "ring";
    case "30199000155": return "short";
    case "30199000156": return "long";
  }
}
export const fixedToBody = (m:Mount) => m.hardware === "ring" || m.hardware === "hinge";

function fixture(material:PriceRecord, index:number, kind:NonNullable<Mount["hardware"]>, hand:Hand,
  x:number, y:number, size:Size, issue="", direction?:1|-1):Mount {
  const rule = { ...initialRule("panel"), face:hand };
  return { id:trialId(material.id,index), material, index, hardware:kind, direction, rule,
    profile:"panel", size, hand, x, y, w:size[0], h:size[1], rotation:0, issue };
}

// Cabinet coordinates for body hardware. The moving door uses its own local coordinates.
function onBody(spec:Spec, material:PriceRecord, count:number, kind:"ring"|"hinge") {
  const double = spec.model === "AE-202";
  const { width, height, depth } = spec;
  return Array.from({length:count},(_,i) => {
    if (kind === "ring") {
      const x = count === 1 ? width/2 : 50 + i*(width-100)/(count-1);
      return fixture(material,i,kind,spec.hinge,x,height,[51.66,75,23.6],
        width<52 || depth<44 || (count>1 && (width-100)/(count-1)<52) ? "箱顶空间不足" : "");
    }
    const hand = double ? (i%2 ? "right" : "left") : spec.hinge;
    const n = double ? Math.ceil((count-i%2)/2) : count;
    const step = (height-115)/Math.max(1,n-1);
    const y = n===1 ? height/2 : 57.5 + (double ? Math.floor(i/2) : i)*step;
    const issue = double && count%2 ? "两侧数量不对称" :
      height<60 || (n>1 && step<60) || depth<45 || width<32 ? "柜框空间不足" : "";
    return fixture(material,i,kind,hand,hand==="right" ? width-9.1 : 9.1,y,[15,60,40.125],issue);
  });
}

export function planAssembly(sheet:Sheet, records:PriceRecord[], local:TrialItem[]=[], reverse=false, gauge?:number):Plan {
  const s=sheet.spec;
  if (!isAE(s.model)) throw new Error("请选择 AE 柜型");
  const spec:Spec={model:s.model,width:s.width,height:s.height,depth:s.depth,hinge:s.hinge==="left"?"left":"right",gauge:gauge||s.thickness};
  const mounts:Mount[]=[], checks:Check[]=[];
  const rods:{row:BomRow;material:PriceRecord;kind:"short"|"long"}[]=[];
  const seen=new Set<string>();
  const catalog=new Map(records.map(r=>[r.id,r]));
  const overrides=new Map(local.map(item=>[item.id,item]));
  for (const row of sheet.rows) {
    // A purchased assembly has one placement. Its BOM subrows are already inside the model.
    if (row.depth || seen.has(row.id)) continue;
    seen.add(row.id);
    const fail = (reason:string) => checks.push({row,reason});
    const live=catalog.get(row.id), custom=overrides.get(row.id);
    if (!row.modelVersion) { fail("未绑定三维模型"); continue; }
    if (!live?.meshUrl) { fail("模型不可用"); continue; }
    if (live.version!==row.modelVersion || live.modelCode!==row.modelCode || live.code!==row.code) {
      fail("模型版次不一致"); continue;
    }
    if (custom?.placement) { fail("沿用原工程定位"); continue; }
    const count=row.perUnit;
    if (row.measure!=="piece" || !Number.isInteger(count) || count<1 || count>12) {
      fail(row.measure==="piece"?"单项支持 1–12 件":"按长度计量"); continue;
    }
    const fitting=row.fitting ?? live.fitting;
    const material={...live, fitting, name:row.name};
    const kind=hardware(material);
    if (kind==="hinge" || kind==="ring") {
      mounts.push(...onBody(spec,material,count,kind)); continue;
    }
    if (kind==="short" || kind==="long") {
      if (count!==1) fail("请核对锁杆数量");
      else rods.push({row,material,kind});
      continue;
    }
    const rule=fitting && baseRule(spec,fitting.rules,0);
    if (!rule || !fitting?.size) { fail("待设置安装规则"); continue; }
    if (!eligible(rule,spec)) { fail(rule.enabled?"超出适用范围":"规则已停用"); continue; }
    const adjusted=custom?.version===row.modelVersion ? custom.fitOverrides : undefined;
    const use=adjusted?.[ruleKey(spec,adjusted)];
    for (let i=0;i<count;i++) {
      const chosen=use?.[i] ?? baseRule(spec,fitting.rules,i)!;
      const m=pose(spec,material,fitting.size,chosen,i);
      if (!eligible(chosen,spec)) m.issue="工程定位不适用";
      mounts.push(m);
    }
  }
  const locks=mounts.filter(m=>m.profile==="lock" && m.material.modelCode.startsWith("JN-MS821-"));
  for (const {row,material,kind} of rods) {
    if (locks.length!==1 || locks[0].issue || locks[0].rotation%2) {
      checks.push({row,reason:"需一把竖装 MS821"}); continue;
    }
    const lock=locks[0], dir=(kind==="short")!==reverse ? 1 : -1;
    // Keep the original length. The drive shaft sits 15 mm below the upright handle centre.
    const length=kind==="short"?520.6:854.6;
    const shaft=lock.y+(lock.rotation===2 ? 15 : -15);
    const y=shaft+dir*(length/2-8.5);
    const {width,height}=panelSize(spec);
    const excess=Math.max(0,length/2-y,y+length/2-height);
    const issue=excess>.001 ? "超出门板 "+Number(excess.toFixed(1))+" mm" :
      lock.x<27 || lock.x>width-27 || spec.depth<40 ? "门内空间不足" : "";
    mounts.push(fixture(material,0,kind,lock.hand,lock.x,y,[33.4,length,21.85],issue,dir));
  }
  const moving=mounts.filter(m=>!fixedToBody(m));
  for (const m of moving) {
    const other=moving.find(p=>!(p.direction && m.direction) && overlaps(m,p));
    if (!m.issue && other) m.issue="与"+other.material.name+"重叠";
  }
  return {spec,mounts,checks,hasRods:!!rods.length};
}

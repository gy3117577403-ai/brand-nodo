import {Mesh,type Object3D} from "three";
import type {CabinetStock,SheetKey} from "./engineering-api";
import {accessory,disposeTree} from "./fitting-geometry";
import type {MeshData,Mount,Spec} from "./fitting-layout";
import type {Plan as EntryPlan} from "./entry-layout";
import type {BomRow} from "./bom-data";
import {boardMetal,gauges,metal,spanText,type Measure} from "./assembly-mass";

type Part=MeshData["parts"][number]&{material?:{name?:string;grade?:string};volume?:number;size?:number[];valid?:boolean};
const rawName=(p:Part)=>[p.material?.name,p.material?.grade].filter(Boolean).join(" · ");
export function nativeMeasure(p:Part,stock?:CabinetStock):Measure{
  const id=p.id??"";
  const key:SheetKey|undefined=id.startsWith("brace_")?"brace":id.startsWith("door")?"door":
    id==="wrap"||id==="top"||id==="bottom"||id==="mount"?id:undefined;
  const value=key&&stock?boardMetal(stock,key):rawName(p);
  return {...metal(value,p.valid===false?undefined:p.volume),size:p.size&&spanText(p.size),gauge:gauges([p.thickness])};
}

// Volumes are measured in the part frame. World translations, exploded views,
// guides and independent fixing hardware must not affect a component's mass.
export function solidVolume(root:Object3D){
  let total=0,valid=true;
  root.traverseVisible(o=>{
    if(!(o instanceof Mesh)||o.userData.assembly||o.userData.earth||o.renderOrder>=40)return;
    const g=o.geometry,pos=g.getAttribute("position"),index=g.getIndex();
    if(!pos?.count)return;
    const n=index?.count??pos.count,at=(i:number)=>index?index.getX(i):i;
    let sum=0,nx=0,ny=0,nz=0,area=0;
    const x=pos.getX(0),y=pos.getY(0),z=pos.getZ(0);
    for(let i=0;i<n;i+=3){
      const a=at(i),b=at(i+1),c=at(i+2);
      const ax=pos.getX(a)-x,ay=pos.getY(a)-y,az=pos.getZ(a)-z;
      const u=pos.getX(b)-x-ax,v=pos.getY(b)-y-ay,w=pos.getZ(b)-z-az;
      const r=pos.getX(c)-x-ax,s=pos.getY(c)-y-ay,t=pos.getZ(c)-z-az;
      const dx=v*t-w*s,dy=w*r-u*t,dz=u*s-v*r;
      nx+=dx;ny+=dy;nz+=dz;area+=Math.hypot(dx,dy,dz);
      sum+=ax*dx+ay*dy+az*dz;
    }
    if(Math.hypot(nx,ny,nz)>area*1e-5||!Number.isFinite(sum)||!sum)valid=false;
    total+=Math.abs(sum*o.scale.x*o.scale.y*o.scale.z)/6;
  });
  return valid&&total>0?total:undefined;
}

// Drawing-defined stock for the catalogued versions. An explicit material or
// later revision wins. A lock option labelled "steel" describes compatibility.
function drawingMetal(code:string,version?:number|null){
  if(version!=null&&version>1&&code!=="FJ.A4")return "";
  if(/^JN-ATT-01[01]$/.test(code))return "碳钢";
  if(/^JN-ATT-01[01]-SS$/.test(code))return "不锈钢板 · SUS304";
  if(code==="FJ.AE.DHJQB.50")return "不锈钢板";
  if(code==="FJ.AE.HDXBGJ")return "镀锌板 · 图纸待核";
  if(code==="FJ.JP.XCZJ.30"||code==="FJ.AE.AZT.477")return "镀锌板";
  if(/^(FJ\.AE\.(DZ\.|ZJ\.800$|1UMB$|ATZJ1$|FJD1\.|DZJ\.)|FJ\.FYD\.|AE04\.600\.800\.(02|03)|FJ\.A4$)/.test(code))return "冷轧板";
  return "";
}
function partMaterial(row:BomRow,parts:Part[]){
  const values=Array.from(new Set(parts.map(rawName).filter(Boolean)));
  if(values.length>1)return "多材质";
  return row.material||values[0]||drawingMetal(row.code,row.modelVersion)||
    row.specification?.match(/(?:SUS\s*30[4]|冷轧板|镀锌板|碳钢|不锈钢板)(?!配置)/i)?.[0]||"";
}
export function installedMeasure(row:BomRow,m:Mount|undefined,asset:MeshData|undefined,spec:Spec,object?:Object3D):Measure{
  const parts:Part[]=asset?.parts??[],code=row.code,inner=m?.inner??m?.siteInner;
  const fit=m?.outfit??m?.material.fitting?.canopy;
  const material=partMaterial(row,parts);
  const box=/^JN-ATT-01[01](-SS)?$/.test(code);
  // fit.gauge describes the cabinet panel drilled at the interface.
  // Match the formed layers in outfitMesh, including the paired base members.
  const gauge=fit?.kind==="base"?gauges([2]):fit?.kind==="cover"?gauges([fit.depth]):
    fit?.kind==="slope"?gauges([1.5]):
    fit?gauges([fit.structure?.skin??fit.skin??1.5,fit.supportGauge,...(fit.structure?.plates??[]).map(q=>q.gauge)]):
    inner?gauges([inner.gauge]):gauges(parts.map(x=>x.thickness))??(row.modelVersion===1?box?"0.8 mm":
      // JN-ATT-026 v1 has two flat land pairs at z=0/2 and z=-8/-6.
      code==="JN-ATT-026"?"2 mm":undefined:undefined);
  const size=fit?spanText([fit.width,fit.height,fit.depth]):inner?spanText(inner.size):
    m?.hardware==="plate"?"Ø50 × Ø13.5 mm":m?.rod?.length?m.rod.length+" mm":
    m?.size?spanText(m.size):row.fitting?.size?spanText(row.fitting.size):undefined;
  const fields={size,gauge,material};
  if(!m||!asset||!parts.length||m.material.fitting?.placeholder)return {...fields,pending:"模型待核"};
  if(m.profile==="lock"||m.hardware==="seal"||row.kind!=="accessory")
    return {...fields,pending:"待核 · 缺实重"};
  if(fit||inner){
    // The current formed product can differ from its stock model. Count
    // the changing spans and fixed-size holes once, not the source plate.
    const piece=object??accessory(asset,m,spec);
    try{
      const body=inner?piece.children[0]:piece;
      const volume=body?solidVolume(body):undefined;
      return {...fields,...metal(material,volume,"装配模型估算")};
    }finally{if(!object)disposeTree(piece);}
  }
  if(m.direction||m.rod||m.site||m.interior||m.crossbar)return {...fields,pending:"装配尺寸待核"};
  const v=parts.every(p=>p.valid!==false&&p.volume!=null&&p.volume>0)
    ?parts.reduce((n,p)=>n+p.volume!,0):undefined;
  const source=code==="FJ.AE.HDXBGJ"&&row.modelVersion===1?"模型估算 · 图纸待核":
    code.startsWith("FJ.")||code.startsWith("AE04.")?"装配模型估算":"模型净体积";
  return {...fields,...metal(material,v,source)};
}
export function entryMeasure(plan?:EntryPlan):Measure|undefined{
  const t=plan?.standard,r=plan?.rule;
  if(!t||!r)return;
  const area=t.width*t.depth-(4-Math.PI)*t.radius**2-t.offsets.length*Math.PI*(r.bore/2)**2;
  const fields={gauge:gauges([r.gauge]),size:spanText([t.width,t.depth])};
  return {...fields,...metal("冷轧板",area*r.gauge,"formedHeight" in r?"装配模型估算":"盖板净体积")};
}

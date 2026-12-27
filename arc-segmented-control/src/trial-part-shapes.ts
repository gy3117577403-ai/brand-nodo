import profile from "./ae-linkage.json" with {type:"json"};
import { presets, type Model } from "./fitting-layout";
import { innerDefault, innerStandard, previewInner } from "./inner-door-layout";
import { mountLayout } from "./mount-layout";
import type { PriceRecord } from "./price-library-api";

export type TrialSize = {width:number; height:number};
export type TrialKind = "post03" | "post0301" | "plate";
const {mountPlateRule:plate, outerDoorRule:door} = profile;
const {width, height} = presets["AE-101"];
export const trialDefault:TrialSize = {width,height};
export const trialRange = {min:door.singleMin, max:door.doubleMax};
export const validTrialSize = (s:TrialSize) => [s.width,s.height].every(n =>
  Number.isFinite(n) && n >= trialRange.min && n <= trialRange.max);

// Match a catalogue record, never an uploaded file with a familiar name. The
// original STEP for 002 and JK has the same digest, so a mesh key alone is unsafe.
export function trialKind(item:PriceRecord):TrialKind|undefined {
  if(item.kind!=="accessory" || item.version!==1 || item.code!==item.modelCode ||
      item.customModel || item.supplySource) return;
  const kind = item.id==="accessory-model-19" && item.code==="JN-ATT-002" ? "plate"
    : item.id==="accessory-model-106355407" && item.code===innerStandard.codes.post03 ? "post03"
    : item.id==="accessory-model-264447082" && item.code===innerStandard.codes.post0301 ? "post0301" : undefined;
  // The server also verifies the exact asset revision. A missing marker may
  // mean the same item has had its original file replaced.
  return item.previewKind===kind ? kind : undefined;
}

export function trialPlate(input:TrialSize=trialDefault) {
  const size = validTrialSize(input) ? input : trialDefault;
  const model:Model = size.width>door.singleMax ? "AE-202" : "AE-101";
  const {b, studs} = mountLayout(size,profile.structure.defaults);
  const folded = size.height>plate.foldAbove;
  return {model,width:b.width,height:b.height,thickness:plate.thickness,slots:studs.length,
    folded,lip:folded ? plate.lip : 0,studs,origin:[b.x,b.z] as [number,number]};
}

// A single drawing shows one column. Use the same R5 hinge and clamp datums
// as the assembly, without adding the hardware or modifying the BOM.
export function trialPost(item:PriceRecord) {
  return previewInner({...presets["AE-101"],hinge:"left"},innerDefault,[item],undefined,undefined,innerStandard).parts[0];
}

const svg = (content:string) => "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="432" viewBox="0 0 640 432"
    stroke="#415567" stroke-width="1.2" stroke-linejoin="round">${content}</svg>`);

// Catalogue covers have no mesh dependency, including for cover-only accounts.
function postCover(item:PriceRecord) {
  const p = trialPost(item);
  const [w,h,d] = p.size, {lip,lipEnd,slot,slotDepth,postEnd} = innerStandard;
  const t=p.gauge, j=p.joint, end=innerStandard.panel.end;
  const [a,b]=j?.slot ?? innerStandard.joint.slot;
  const pitch=j?.pitch ?? innerStandard.joint.pitch;
  // V1 03.01 retains its own cut-outs. Only 03 uses the R5 screw centre.
  const center=j?.holeX ?? 33.95, levels=j?.levels ?? [end,h/2,h-end];
  const holes=levels.flatMap(y=>[y-pitch/2,y+pitch/2]).map(y=>
    `<rect x="${center-a/2}" y="${y-b/2}" width="${a}" height="${b}" rx="${b/2}"/>`).join("");
  const clamps=[postEnd,h/2,h-postEnd].map(y=>
    `<rect x="${slotDepth-slot[0]/2}" y="${y-slot[1]/2}" width="${slot[0]}" height="${slot[1]}" rx="${slot[1]/2}"/>`).join("");
  const bend=(x:number)=>`matrix(.39 -.37 .69 .11 ${58+.15*x} ${159+.66*x})`;
  return svg(`<g transform="${j?"rotate(180 320 216)":"translate(0 0)"}">
    <g transform="${bend(0)}"><rect width="${d}" height="${h}" fill="#c6d0da"/>
      <g fill="#405465">${clamps}</g></g>
    <g transform="matrix(.15 .66 .69 .11 58 159)"><rect width="${w}" height="${h}" fill="#99a9b6"/>
      <g fill="#405465">${holes}${j?"":'<circle cx="13.85" cy="411" r="8"/>'}</g></g>
    <rect transform="${bend(w)}" x="${t-lip}" y="${lipEnd}" width="${lip}" height="${h-2*lipEnd}" fill="#c6d0da"/>
  </g>`);
}

function plateCover(size:TrialSize) {
  const {width:w,height:h,folded,thickness:t,studs,origin:[x0,y0],model,lip}=trialPlate(size);
  const r=plate.slotWidth/2, inset=folded?t+1:0, c=model==="AE-101"?12.5:10;
  const row=(top:boolean)=>studs.filter(([,y])=>(y-y0<h/2)===top)
    .sort(([a],[b])=>top?a-b:b-a).map(([x,y])=>{
      const x1=x-x0,offset=top?r:-r,stop=y-y0+(top?plate.arcInset:-plate.arcInset);
      return `L${x1-offset} ${top?0:h} V${stop} A${r} ${r} 0 0 0 ${x1+offset} ${stop} V${top?0:h}`;
    }).join(" ");
  const path=`M${c} 0 ${row(true)} L${w-c} 0 L${w-inset} ${c} V${h-c} L${w-c} ${h}
    ${row(false)} L${c} ${h} L${inset} ${h-c} V${c} Z`;
  const k=Math.min(536/(w*.89+lip),352/(h*.96+w*.15+lip));
  const shift=t*.65, reach=(lip-t)*.65;
  return svg(`<g transform="translate(${320-k*w*.445} ${216-k*(h*.96+w*.15)/2})
      scale(${k}) matrix(.89 .15 0 .96 0 0)" stroke-width="${1.05/k}">
    <path transform="translate(${shift} ${-shift})" fill="#738798" d="${path}"/>
    <path fill="#a2b2c0" d="${path}"/>
    ${folded?[inset,w-inset].map(x=>
      `<path d="M${x} ${c} l${-reach} ${reach} v${h-2*c} l${reach} ${-reach} Z" fill="#738798"/>`).join(""):""}
  </g>`);
}

export function trialPartCover(item:PriceRecord,size:TrialSize=trialDefault) {
  if(!item.imageUrl && !item.image2x && !item.meshUrl) return;
  const kind=trialKind(item);
  if(kind) return kind==="plate" ? plateCover(size) : postCover(item);
}

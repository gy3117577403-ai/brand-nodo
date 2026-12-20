import type {Dims} from "./mount-review";
import type {OutfitPart} from "./outfit-layout";

export const kitNames={lid:"防雨顶板",left:"左顶盖固定板",right:"右顶盖固定板"};
export type Role=keyof typeof kitNames;
export const kitRoles=Object.keys(kitNames) as Role[];
type Stock={gaugeMode:"parent"|"fixed";gauge:number};
export type PlateRule=Stock&{
  bearing:"bottom"|"top";across:"sample"|"wall"|"holes"|"edge";edge:number;offset:number;fold:"out"|"in";
  lengthMode:"sample"|"parent"|"fixed"|"trim";length:number;end:number;highEnd:number;along:"center"|"low"|"high";
  firstMode:"center"|"low"|"high";first:number;last:number;pitchMode:"sample"|"ends"|"parent"|"fixed";pitch:number;radius:number;
  slotWidth:number;slotLength:number;height:number;width:number;
};
export type KitRules={lid:Stock&{notch:number;notchRadius:number;notchCenter:number;lowMode:"parent"|"fixed";low:number;riseMode:"sample"|"parent"|"fixed"|"slope";rise:number};left:PlateRule;right:PlateRule};
export type Structure={
  schema?:2;drawingMatch?:boolean|null;skin:number;notch:number;notchRadius?:number;notchCenter?:number;issues:string[];pending?:string[];xs?:number[];ys?:number[];
  plates:{role:"left"|"right";left:number;front:number;edge:number;end:number;lowEnd?:number;highEnd?:number;last?:number;radius?:number;first:number;localFirst:number;
    pitch:number;length:number;width:number;height:number;gauge:number;offset:number;slotX:number;
    slotWidth:number;slotLength:number;bearing:"bottom"|"top";lip:number;error:number[]}[];
};
export type KitPreview={
  part:OutfitPart&{structure:Structure};turn:number;rules:KitRules;baseline:KitRules;
  original:KitRules;converted:boolean;live:boolean;
  number:number;token:string;reviews:Partial<Record<Role,Dims>>;
};

import type {Datum} from "./datum-layout";
import type {Mount,Rule,Size} from "./fitting-layout";
import {doorPanel,type Board,type BoardFace} from "./mount-faces";

export const seats={model:"模型基准点","-x":"外形左面 −X","+x":"外形右面 +X","-y":"外形前面 −Y",
  "+y":"外形背面 +Y","-z":"外形底面 −Z","+z":"外形顶面 +Z"};
export type Layout=Pick<Rule,"across"|"vertical">&{
  seat:keyof typeof seats;gap:number;measure:"edge"|"pin";clearance:number;fit:"strict"|"contain"|"extend";
};
export type Panel=Pick<BoardFace,"board"|"inside">&{kind:"panel";host?:import("./mount-parents").ParentChoice;x:number;y:number;turn:number;layout?:Layout};
export type Located=Panel&{layout:Layout};
export const mm=(x:number)=>Number(x.toFixed(3));

export function axisNames(board:Board){
  const side=board==="left"||board==="right",flat=board==="top"||board==="bottom";
  const u=side?["前","后"]:["左","右"],v=flat?["前","后"]:["下","上"];
  const common={center:"居中偏移",ratio:"按比例"};
  return {
    x:u.join(""),y:flat?"前后":"上下",edges:[...u,...v],
    across:{left:"距"+u[0]+"边",right:"距"+u[1]+"边",...common,
      ...(doorPanel(board)?{hinge:"距铰链边",latch:"距锁边"}:{})},
    vertical:{bottom:"距"+v[0]+"边",top:"距"+v[1]+"边",...common},
  };
}
export function axisText(p:Located,k:"x"|"y"){
  const names=axisNames(p.host?"mount":p.board),mode=k==="x"?p.layout.across:p.layout.vertical;
  const labels=k==="x"?names.across:names.vertical;
  const value=mm(p[k]);
  if(mode==="ratio")return "从"+names.edges[k==="x"?0:2]+" "+value+"%";
  if(mode==="center"&&p.host?.point)return "原点偏移 "+value+" mm";
  if(mode==="center")return !value?names[k]+"居中":names[k]+"偏移 "+value+" mm";
  return (labels as Record<string,string>)[mode]+" "+value+" mm";
}
export function initLayout(m:Mount,datum:Datum):Layout{
  return {across:m.rule.across,vertical:m.rule.vertical,measure:m.pose?"pin":"edge",
    seat:"model",gap:datum.offset,clearance:0,fit:"strict"};
}

// Use only the server-supplied mesh bounds and original registration. A seat is
// expressed in model coordinates. An edition never becomes the next model origin.
export function seatDatum(d:Datum,bounds:[Size,Size],l:Layout):Datum{
  const result={...d,offset:l.gap,checkPlate:true,
    fit:{edge:l.measure==="edge",clearance:l.clearance,contain:l.fit==="contain",extend:l.fit==="extend"}};
  if(l.seat==="model")return result;
  const i="xyz".indexOf(l.seat[1]),high=l.seat[0]==="+";
  const pin=bounds[0].map((n,k)=>(n+bounds[1][k])/2) as Size,normal:Size=[0,0,0];
  pin[i]=bounds[high?1:0][i];normal[i]=high?-1:1;
  return {...result,pin,normal};
}

export function margins(m:Mount){
  const {rect:[l,b,r,t],width,height}=m.pose!;
  return [l,width-r,b,height-t].map(mm);
}

// Switching a measurement convention retains the displayed position. In
// particular, the registered pin need not be the centre of a nonstandard part.
export function rebase(p:Located,m:Mount,diff:Partial<Layout>,move?:[number,number]):Located{
  const layout={...p.layout,...diff};
  const {rect:[l,b,r,t],width,height}=m.pose!;
  const measure=(mode:string,pin:number,lo:number,hi:number,span:number,delta:number,i:number)=>{
    const near=mode==="left"||mode==="bottom"||mode==="hinge"&&m.hand==="left"||mode==="latch"&&m.hand==="right";
    const anchor=layout.measure==="pin"?pin:mode==="center"||mode==="ratio"?(lo+hi)/2:near?lo:hi;
    const at=anchor+delta;
    if(mode==="ratio")return Math.max(0,Math.min(100,mm(100*at/span)));
    if(mode==="center")return mm(at-span*(p.host?.point?.[i]??.5));
    return Math.max(0,mm(near?at:span-at));
  };
  const both=move||diff.measure;
  return {...p,layout,
    x:both||diff.across?measure(layout.across,m.x,l,r,width,move?.[0]??0,0):p.x,
    y:both||diff.vertical?measure(layout.vertical,m.y,b,t,height,move?.[1]??0,1):p.y};
}
export function onBoard(p:Located,v:BoardFace,hand:Mount["hand"]):Located{
  let {across}=p.layout;
  if(!doorPanel(v.board)){
    if(across==="hinge")across=hand;
    if(across==="latch")across=hand==="left"?"right":"left";
  }
  return {...p,host:undefined,board:v.board,inside:v.inside,layout:{...p.layout,across}};
}
export function atPoint(p:Located,m:Mount,at:[number,number]):Located{
  const {rect:[l,b,r,t],width,height}=m.pose!,pad=p.layout.clearance;
  const delta=(value:number,lo:number,hi:number,span:number)=>{
    const center=(lo+hi)/2,min=(hi-lo)/2+pad;
    return (p.layout.fit==="extend"?value:2*min>span?span/2:Math.min(span-min,Math.max(min,value)))-center;
  };
  return rebase(p,m,{},[delta(at[0],l,r,width),delta(at[1],b,t,height)]);
}

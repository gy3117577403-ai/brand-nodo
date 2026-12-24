import profile from "./ae-linkage.json" with {type:"json"};
import type {MeshData} from "./fitting-layout";

// AE01.380.210.02. Y is measured from the front, drop from the top.
// The two sides of a bend share the same cut in the developed blank.
export const headerFront=profile.structure.slot.front;
const fit=profile.headerFit;
export const headerTangent=headerFront+fit.crownRadius;
export const doubleHeaderDrop=fit.doubleDrop;
export type HeaderStation={cut:number;outer:[number,number];inner:[number,number]};
export function headerSection(t:number){
  const stations:HeaderStation[]=[];
  const {returnRadius:r,crownRadius:c,bendCenter:z}=fit;
  const returnY=headerFront-r-(10-2*Math.SQRT2);
  function bend(y:number,z:number,r:number,other:number,a:number,b:number,
                startCut:number,endCut:number,steps:number){
    for(let i=0;i<=steps;i++){
      const f=i/steps,theta=a+(b-a)*f;
      const point=(radius:number):[number,number]=>[y+radius*Math.cos(theta),z+radius*Math.sin(theta)];
      stations.push({cut:startCut+(endCut-startCut)*f,outer:point(r),inner:point(other)});
    }
  }
  const half=Math.PI/2;
  bend(headerTangent,c,c,c-t,-half,-Math.PI,1.5,2.22307,24);
  bend(headerFront-r,z,r,r+t,0,half,19.72307,21.741,24);
  bend(returnY,z,r,r+t,half,half*1.5,21.9,21.3445,12);
  const offset=(11-2*Math.SQRT2)*Math.SQRT1_2;
  const tip=stations[stations.length-1];
  const end=([y,d]:[number,number]):[number,number]=>[y-offset,d-offset];
  stations.push({cut:15.56066,outer:end(tip.outer),inner:end(tip.inner)});
  return stations;
}

// The whole moving linkage passes under the front return. Its pivot pin
// is higher than the arm. The fixed block bears on the rear of the web.
export function stayHeaderIssue(dual:boolean,t:number,down:number,back:number,
                                height:number,cabinet?:MeshData,guide?:typeof profile.innerDoor.guide,
                                end:"top"|"bottom"="top"){
  const upper=end==="top";
  const cap=cabinet?.parts.find(p=>p.id===end);
  t=cap?.thickness??t;
  const seatIssue=upper?"限位器上座与顶板折弯干涉":"限位器下座与底板折弯干涉";
  const armIssue=upper?"门限位器开合与上框折边干涉":"门限位器开合与下框折边干涉";
  const front=back-(guide?guide.depth/2:fit.staySeatHalf),seatTop=guide?t:profile.stayRule.top-fit.staySeatTopOffset;
  const pinTop=down-fit.stayPinRise;
  const eps=1e-4;
  if(cabinet){
    const points=cap?.vertices?.filter(([,y])=>y<=headerTangent+eps);
    if(!points?.length)return upper?"缺少顶板模型，无法核对门限位器":"缺少底板模型，无法核对门限位器";
    const distance=(z:number)=>upper?height-z:z;
    // Read the archived solid itself, not the nominal flange dimension.
    if(points.some(([,y,z])=>y>front+eps&&distance(z)>seatTop+eps&&distance(z)<seatTop+fit.staySeatHeight-eps))
      return seatIssue;
    if(points.some(([,,z])=>distance(z)>pinTop+eps))
      return armIssue;
  }else{
    const drop=dual?doubleHeaderDrop:Math.max(...headerSection(t).flatMap(p=>[p.outer[1],p.inner[1]]));
    if(drop>pinTop+eps)return armIssue;
  }
  if(t>2||headerFront+t>front+eps||t>seatTop+eps)return seatIssue;
  return "";
}

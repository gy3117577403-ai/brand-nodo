import type {Sheet} from "./bom-data";
import type {Note} from "./cabinet-review";
import type {CabinetHole} from "./engineering-api";

export type Destination="dimensions"|"hinge"|"panels"|"entry"|"points"|"core"|"controls"|"inner"|"interior"|"cross"|"assembly"|"board"|"audit"|"retry";
export type Problem={title:string;detail:string;level:"阻断"|"冲突"|"待核"|"提醒";go:Destination;
  target?:string;face?:string;point?:string;contact?:Note["contact"];action?:string};
export const blocks=(p:Problem)=>p.level==="阻断"||p.level==="冲突";
export const boardNames:Record<string,string>={door:"门板",door_right:"右门板",left:"左侧板",right:"右侧板",top:"顶板",bottom:"底板",mount:"安装板",back:"背板",returns:"围板前折边"};
export function destination(text:string):Destination{
  if(/离线|网络|连接|未配置|超时|读取|暂存|服务器|重新载入|CAD 计算/.test(text))return "retry";
  if(/柜高不足|柜宽不足|柜深不足|超出支持范围|允许的尺寸|柜体尺寸|高度范围|宽度范围/.test(text))return "dimensions";
  if(/铰链/.test(text))return "hinge";
  if(/限位|开关|门控|照明|提升/.test(text))return "controls";
  if(/底盖|进线|底板开口/.test(text))return "entry";
  if(/资料盒|接地|固定点/.test(text))return "points";
  if(/内门/.test(text))return "inner";
  if(/1U|横装/.test(text))return "cross";
  if(/安装条|扩展轨|灯支架/.test(text))return "interior";
  if(/风机|滤网|通风|图纸锁|图纸孔组|加强件定位/.test(text))return "panels";
  if(/安装板|板厚|密封槽|基础结构/.test(text))return "core";
  if(/门锁|MS8|锁杆|锁舌|锁具|吊环|壁挂|防雨顶/.test(text))return "assembly";
  if(/开孔|板面|孔位|手工孔|手动孔|孔组|导入/.test(text))return "board";
  if(/规格|柜高|柜深|柜宽|尺寸|高度|宽度|开门方向/.test(text))return "dimensions";
  return "audit";
}
export const actions:Record<Destination,string>={dimensions:"修改规格",hinge:"调整铰链",panels:"调整门板",entry:"调整进线",points:"核对固定点",core:"检查结构",controls:"调整门控",inner:"调整内门",interior:"柜内安装",cross:"调整支承",assembly:"调整位置",board:"核对孔位",audit:"定位问题",retry:"重新检查"};

export function problems(sheet:Sheet|undefined,notes:Note[],holes:CabinetHole[],failure:string,invalid:string){
  const all:Problem[]=[];
  function add(p:Problem){
    if(!p.title)return;
    const point=p.point??p.title.match(/\bH\d+\b/i)?.[0];
    const face=p.face??holes.find(h=>h.id===point)?.face;
    const old=all.find(item=>(p.title===item.title||p.title.endsWith(" · "+item.title)||item.title.endsWith(" · "+p.title))
      && (!item.target||!p.target||item.target===p.target)&&(!point||!item.point||item.point===point));
    if(old){old.target??=p.target;old.point??=point;old.face??=face;return;}
    all.push({...p,face,point});
  }
  if(invalid)add({title:invalid,detail:"基础规格",go:"dimensions",level:"阻断"});
  const c=sheet?.structurePlan,f=sheet?.fixingPlan,h=sheet?.hingePlan;
  const group=(title:string,go:Destination,detail:string,level:Problem["level"]="冲突",target?:string,face?:string)=>
    add({title,detail,go,level,target,face});
  if(h?.issue)group(h.issue,"hinge","铰链 · "+h.count+" 个");
  if(h?.check&&!h.confirmed)group("25 mm 铰链管焊后贴合","hinge","确认焊接工艺","待核");
  for(const g of sheet?.lockPlan??[]){
    const position=!g.rule?g.kind:g.kind+" · "+(boardNames[g.face]||"门板")+" · 距锁边 "+g.edge+" / 距底 "+g.y+" mm";
    if(g.issue)group(g.issue,"assembly",position,"冲突",g.id,g.face);
    if(g.check&&!g.confirmed)group(g.kind+" 锁扣配合","assembly",position,"待核",g.id,g.face);
  }
  for(const [source,go,label] of [[c?.panels,"panels","门板与通风"],[c?.entry,"entry","底部进线"],
    [c?.fastening,"points","内门与资料盒"],[c?.controls,"controls","门控与照明"],
    [f?.innerDoor,"inner","内门组件"],[f?.crossbars,"cross","横装支承"],
    [c,"core","基础结构"],[f,"assembly","安装件"]] as const)
    for(const msg of source?.issues??[])group(msg,go,label);
  if(c?.fastening?.pending)group("内门或资料盒固定点","points","核对后可加工","待核");
  if(c?.entry?.pending)group("底部进线口与紧固点","entry","核对后可加工","待核");
  if(c?.controls?.pending)group("顶板种焊点","controls","核对后可标记","待核");
  if(f?.outfit?.pending)group("外装件孔组","assembly","核对底座或防雨顶","待核");
  for(const title of c?.panels?.pending??[])group(title+" 图纸孔组","panels","核对后可加工","待核");
  for(const n of notes){
    const info=/参考价|待核价|缺价|较流程图|按柜宽推荐|板厚|仅设安装点|不装锁|仅定位/.test(n.text);
    if(/未开孔$/.test(n.text))continue;
    if(n.target&&!n.contact&&all.some(p=>p.target===n.target&&p.title.split(" · ").some(part=>part&&n.text.endsWith(" · "+part))))continue;
    const board=n.face&&boardNames[n.face]&&n.face!=="returns";
    const go=n.contact||info?"audit":board?"board":n.target?.includes("/")?"assembly":destination(n.text);
    add({title:n.text,detail:n.contact?"开合干涉":n.face?(boardNames[n.face]??n.face)+" "+(n.point??""):n.level,
      level:n.level==="干涉"?"冲突":info?"提醒":"待核",go,target:n.target,face:n.face,point:n.point,contact:n.contact});
  }
  if(failure&&!all.some(p=>failure.includes(p.title)||p.title.includes(failure))){
    const go=destination(failure);
    group(failure,go==="audit"&&/失败|重试|不可用/.test(failure)?"retry":go,"本次操作未完成","阻断");
  }
  return all.sort((a,b)=>Number(blocks(b))-Number(blocks(a)));
}

import {ChevronRight} from "lucide-react";
import {hands,handName,proof,structureProof} from "./assembly-evidence";
import {EvidenceTag} from "./assembly-badge";
import {clearFilter,tidy,type Filter} from "./mount-directory-data";
import type {Data,Subject} from "./mount-review";
import type {HingeJoint} from "./hinge-layout";

export function hingeBand(t:HingeJoint["rule"]["tiers"][number]){
  const range=t.below!=null?"＜"+t.below:t.above!=null?"＞"+t.above:t.minHeight+"–"+t.maxHeight;
  return range+" mm";
}

type Rule={revision:number;family?:string;scopes:string[];code?:string};
export function StructureIndex({data,list,filter,begin,update}:{data:Data;list:Subject[];filter:Filter;begin:(s:Subject)=>void;update:(f:Filter)=>void}){
  const d=data.directory;
  const roof=list.find(s=>s.item.id===d.roofSample?.id&&s.ready);
  const rows:[Rule|undefined,string,string,string,string][]=[
    [d.roofSample&&{revision:2,scopes:d.roofSample.scopes},"焊接式防雨顶","顶板外侧","防雨顶","PDF R2 · 孔距与原版分开核对"],
    [d.liftRule,"门提升器 TS015","门内自由边下部","TS015F3D001","特殊订单可选 · 推荐柜宽 ≥ "+d.liftRule?.minWidth+" 或柜高 ≥ "+d.liftRule?.minHeight+" mm · 每扇 1 件 · 2 个 7 × 14 长圆孔 · 2 根 M5×12 · 中心距自由边 "+d.liftRule?.edge+"、距门底 "+d.liftRule?.bottom+" mm · "+d.liftRule?.review.join("、")+"待核"],
    [d.stayRule,"门限位器 2519.000","铰链侧上下框","2519.000","每扇默认上下各 1 套 · 可逐套删除与恢复 · 距侧 "+d.stayRule?.side+" mm · "+d.stayRule?.angle+"° · 固定孔位、锁止配合待核"],
    [d.railRule,"AE 箱深度扩展轨","左右侧、顶底","扩展轨","D−23 · R3 折弯 · "+d.railRule?.pending.join("、")+"待核"],
    [d.mountPlateRule,"安装板","柜内背侧","AE03","2.5 mm 镀锌板 · 九宫格定位与 M8 缺口"],
    [d.studRule,"M8 安装板螺柱","背板","M8","按柜宽分档 · 可随板或逐点调整"],
    [d.earthRule,"M6×14 接地螺柱","围板","接地螺柱","单门铰链侧 2 根 · 双门每侧 2 根 · 距前折边 "+d.earthRule?.front+" mm · 间距 "+d.earthRule?.pitch+" mm · 距底 "+d.earthRule?.bottom+" mm"],
    [d.innerPostRule,"内门立柱与 M6×16 螺钉","围板","M6×16",d.innerPostRule?.followOuter?"同向开启 · 立柱距外门 "+d.innerPostRule.doorFaceGap+" mm 可调":"109 mm 焊点待核"],
    [d.entryRule,"凸台底盖板","底板","凸台","三档规格 · 6.6 mm 待核"],
    [d.flatEntryRule,"普通底盖板","底板","普通底盖板","方向与密封件待核，双开带底座仅验空间"],
    [d.outfitFastenerRule,"防雨顶 M6 紧固组件","柜顶内侧","防雨顶","4 套 · 向上穿入 · 防水垫圈 · 长度与锁紧待核"],
    [d.outfitFastenerRule,"底座 M8 紧固件及卡扣螺母","柜底内侧","底座",
      d.outfitFastenerRule?.base.seatDrop!=null?
        "4 套 · 向下穿入 · Ø9 / □14 · 底座下移 "+d.outfitFastenerRule.base.seatDrop+" mm · 长度、锁紧与压缩量待核":
        "4 套 · 向下穿入 · Ø9 / □14 · 长度与锁紧待核"],
    [d.baseWindowRule,"底座开口与盖板","底座四面","底座",(d.baseWindowRule?.revision??0)>=2?"高度默认 100，可直接修改 · 进深默认 D−20 · 端距 35 · 侧孔外移 5 · 盖板搭边 15 mm":"每面一口 · 4 × Ø4.2 · 孔距 160 × 60 mm"],
    [d.liftingRule,"吊环与加强板","顶板","吊环",d.liftingRule?.revision===2?"不限柜高 · 柜深 ≥ 500 mm 用 4 件，其他用 2 件 · 承载待核":"孔位、锁紧及承载待核"],
    [d.wallRule,"三款壁挂件","背板","壁挂",d.wallRule?.revision===2?"上下 / 左右安装 · 四角原孔 · 小壁挂件待核":"小壁挂件对应关系待核"],
    [d.outerDoorRule,"外门板","柜门","门缝","板厚、门缝及开启顺序"],
    [d.lockBraceRule,"门锁与弯角件","柜门","门锁与弯角件","MS813 / MS821 · 锁位与两侧边距"],
    [d.doorStripRule,"门安装条","门板内侧","门安装条","两列孔距 + 16 mm · 沿弯角件每 25 mm 调位"],
    [d.doorBraceRule,"弯角件","门板内侧","弯角件","Ø6 端孔待核"],
    [d.foamRule,"R6 密封条","门板内侧","密封条","外角和双门中缝待核"],
    [d.foamRule?.meeting,"双开中缝密封条","双门中缝","密封条",d.foamRule?.meeting?.leftOpen?"左右门三边 · 搭边纵条待核":d.foamRule?.meeting?.rightOpen?"右门三边 · 端部衔接待核":"右门留边 15 mm · 纵条衔接待核"],
    [d.hingeJointRule,"动静铰链与插销","门板折边","铰链",d.hingeJointRule?.tiers.map(t=>
      hingeBand(t)+" 每扇 "+t.single+" 套").join(" · ")??""]
  ];
  const shown=rows.filter(([r,n,p,q,t])=>r&&(!filter.scopes.length||r.scopes.some(s=>filter.scopes.includes(s)))&&
    tidy([n,p,q,t,r.code,r.family].join(" ")).includes(tidy(filter.query)));
  return <div className="ae-structures"><table aria-label="结构与联动规则">
    <thead><tr><th>规则名称</th><th>安装位置</th>{handName.map(l=><th key={l}>{l}</th>)}<th>核对要点</th></tr></thead>
    <tbody>{shown.map(([r,n,p,q,t])=>{
      if(!r)return null;
      const pdf=!r.family&&r.revision===2;
      const view=()=>pdf&&roof?begin(roof):update({...clearFilter,query:q});
      return <tr key={n}><td><button type="button" onClick={view}>{n}<ChevronRight size={14}/></button><small>R{r.revision}</small></td>
        <td>{p}</td>{hands.map(s=><td key={s}>{r.scopes.includes(s)?
          <EvidenceTag value={pdf?proof("trial",t):structureProof(r,s)}/>:<span className="ae-empty">—</span>}</td>)}<td>{t}</td></tr>;
    })}</tbody></table>
    {!shown.length&&<p role="status">没有匹配的结构规则</p>}</div>;
}

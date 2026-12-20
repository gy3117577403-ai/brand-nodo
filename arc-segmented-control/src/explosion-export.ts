import {formatPoint,pointOf,parentName,installationResult,type CheckInput,type CheckLine} from "./explosion-check";
import {summaryOf} from "./installation-features";
import {itemId,pathTo,type AssemblyTree} from "./explosion-tree";

export function revisionName(c:CheckInput){
  return c.revision==null?"当前草稿":"修订 "+c.revision+(c.frozen?" · 原版快照":" · 原版依据不全");
}
export function actualPoint(line:CheckLine){
  if(line.instance&&!line.instance.locationOnly&&!line.mount?.outfit)return pointOf(line.instance.world);
}
export function exportList(c:CheckInput,rows:CheckLine[],tree?:AssemblyTree){
  const s=c.plan.spec;
  const heading=["柜型","尺寸 mm","工程版本","本视图编号","总成","配件名称","物料编码","来源","单台用量","单位","实例","模型","模型版本","本柜规则","定位要求",
    "人工调整","规则安装面","实际归属","原位 XYZ mm","规则 XYZ mm","调整前参考 XYZ mm","偏差 mm","角差 °","位置结论","依据或限制","独立孔位","适用范围","结构层级","装配路径",
    "装配结论","几何比对","特征来源","配合明细 mm（规则 / 配件 / 对应面 / 比对）","待确认依据"];
  const values=rows.map(r=>[s.model,[s.width,s.height,s.depth].join(" × "),revisionName(c),r.no,r.group,r.name,r.row?.code,r.source,r.row?.perUnit,
    r.row?.unit,r.mount?r.mount.index+1:undefined,r.row?.modelCode,r.row?.modelVersion,r.edition,r.ruleText,r.manual?"有明确调整记录":"",r.side,
    r.instance&&parentName(r.instance.parent),formatPoint(actualPoint(r)),formatPoint(r.target&&pointOf(r.target)),formatPoint(r.original),
    r.delta?.toFixed(5),r.angle?.toFixed(5),r.result,r.reason,r.evidence,"仅核对本柜模型安装点，非实物验收",
    tree?.nodes.get(itemId(r))?.depth,tree&&pathTo(tree.nodes.get(itemId(r))!).map(u=>u.name).join(" / "),
    installationResult(r),r.audit&&summaryOf(r.audit),r.audit?.source,
    r.audit?.items.map(i=>[i.title,i.rule,i.part,i.mate,i.reading,i.state].join(" · ")).join(" | "),r.audit?.limit]);
  const cell=(value:unknown)=>{
    const s=String(value??"");
    return '"'+(/^[\s\uFEFF]*[=+@-]/.test(s)?"'":"")+s.replaceAll('"','""')+'"';
  };
  return "\ufeff"+[heading,...values].map(v=>v.map(cell).join(",")).join("\r\n");
}
export function download(blob:Blob,name:string){
  const url=URL.createObjectURL(blob),link=document.createElement("a");
  link.download=name;link.href=url;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}

// Shared, closed vocabulary. This module runs in the detached viewer too.
// Never import quotation state, pricing or workspace helpers here.
import type {MobileMesh} from "./sales-mobile-mesh";

export type Contact={name:string;phone:string;wechat:string;qr:string};
export type Brand={company:string;logo:string};
export type Card=Contact & Brand;
export type ExhibitAsset={mesh:MobileMesh;views:string[];thumb:string};
export type ShowcaseProduct={
  name:string;slot:number;metal:number;features:number[];spots:number[][];door:number;size:number[];partial:boolean;
};
export type Gallery={
  v:2;title:string;mark:string;brand:Brand|null;contact:Contact|null;
  permissions:number[];products:ShowcaseProduct[];
};
export type Packed={gallery:Gallery;assets:ExhibitAsset[]};
export const defaultTitle="AE 系列机柜";
export const headings=["整柜外观","开门展示","装配分解","外形尺寸"];
export const materials=["","冷轧板","镀锌板","不锈钢板","SUS304 不锈钢板","SUS316 不锈钢板"];
export const details=[
  ["门锁","用于锁闭柜门。可在开门视图查看柜门和箱体的相对位置。"],
  ["铰链","连接柜门与箱体。打开柜门可观察转动方向及所需空间。"],
  ["安装板","用于安装内部电气元件。请结合实际元件布置核对安装空间。"],
  ["内门","在外门内侧形成第二层操作面，打开外门可查看位置。"],
  ["密封条","沿门框贴合，闭门时填补门板与箱体间的缝隙。"],
  ["吊环","柜体顶部的吊装连接件。"],
  ["防雨顶","位于箱体上方，为柜顶提供遮挡。"],
  ["门限位器","限制柜门开启位置。"],
  ["底座","在柜体下方提供支承空间。"],
  ["锁杆（MS821）","随门锁联动，用于柜门的多点锁闭。"]
];
export const doorText=(door:number)=>["左单门","右单门","双开门"][door];
export const numeral=(n:number)=>String(n).padStart(2,"0");
export const designation=(door:number)=>"AE-"+(door===2?"202":"101")+" · "+doorText(door);
export const publicText=(s:string,max:number)=>s.length<=max &&
  /^[\p{Script=Han}A-Za-z0-9（）() 、·-]*$/u.test(s) &&
  !/报价|价格|金额|造价|成本|利润|折扣|单价|总价|底价|税率|含税|不含税|内部|客户编号|订单号|联系人|电话|微信|人民币|美元|元整|折让|物料编码|[零一二三四五六七八九十百千万亿\d]\s*元|[0-9]{5}|(?:^|[^A-Z])(?:S|PO|HT|SO)[ -]*\d{2,}|(?:CNY|RMB|USD|PRICE|COST|BOM|PROFIT|DISCOUNT)|[A-Z]{2,}\d+[A-Z]\d+/i.test(s);
export function contactError(c:Contact){
  if(!c.name || !publicText(c.name,16))return "请填写对外称呼，勿使用内部编号。";
  if(c.phone&&!/^\+?[0-9][0-9 -]{4,21}[0-9]$/.test(c.phone))return "请核对公开电话。";
  if(c.wechat&&!/^[a-zA-Z0-9_-]{5,24}$/.test(c.wechat))return "微信号请使用 5 至 24 位字母、数字、下划线或短横线。";
  return c.phone||c.wechat||c.qr?"":"请至少提供一种公开联系方式。";
}

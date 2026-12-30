import {Box,DoorOpen,DoorClosed,Fan,FolderOpen,Frame,Layers,Lightbulb,PanelBottom,PanelTop,Square,Wrench} from "lucide-react";
import type {Area} from "./cabinet-areas";

export const icons:Record<string,typeof Box>={"顶部组件":PanelTop,"外门组件":DoorOpen,"内门组件":DoorClosed,"柜体组件":Frame,
  "背部组件":Square,"内部安装":Layers,"电气附件":Lightbulb,"通风温控":Fan,"底部组件":PanelBottom,"底座组件":Box,"通用件与耗材":Wrench};
const original:Record<Area,string>={"顶板":"顶部组件","外门板":"外门组件","内门组件":"内门组件","围板":"柜体组件",
  "背板":"背部组件","安装板":"内部安装","底板":"底部组件","底座":"底座组件"};
export const fallbackSection=(area:Area)=>original[area];
export const sectionsFor=(order?:string[])=>[...(order??Object.keys(icons)),"待分类"].map(k=>[k,icons[k]||FolderOpen] as const);

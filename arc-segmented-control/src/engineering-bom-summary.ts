import type { Sheet } from "./bom-data";
import type { Delivery } from "./engineering-delivery";
import { engineeringBomLines } from "./engineering-bom-lines";
import { groupedBom } from "./engineering-bom-filter";
import { archiveBom } from "./engineering-bom-archive";

// One displayed kit may have several affected parts. Only the visible parts
// participate in the filter count. Cabinet messages have no material row.
export function reviewItems(groups:ReturnType<typeof groupedBom>) {
  return groups.filter(({row,pair})=>pair
    ? pair.parts.some(part=>part.issues.length>0)
    : row.issues.length>0).length;
}

export function drawingReviews(data:Delivery,sheet:Sheet|undefined,revision?:number) {
  const {lines,matched,warnings}=archiveBom(data,sheet,sheet?engineeringBomLines(sheet):[],revision);
  const count=reviewItems(groupedBom(lines,matched?sheet:undefined));
  return {
    count,
    label:[count && "待核 "+count+" 项",warnings.length && "整柜提示 "+warnings.length+" 条"].filter(Boolean).join(" · "),
  };
}

export function categoryLabel(category:string,archive:boolean) {
  return archive&&category==="配套件" ? "其中配套件" : category;
}

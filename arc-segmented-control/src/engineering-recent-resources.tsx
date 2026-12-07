import { Box, ChevronRight, Layers } from "lucide-react";
import { Card } from "./arc/card/card";
import type { RecentPriceView } from "./price-library-api";
import { formatQuoteTime } from "./quote-flow-api";

export function EngineeringRecentResources({ items, catalogHref }: {
  items: RecentPriceView[]; catalogHref: string;
}) {
  return <Card title="最近使用" role="region" aria-label="最近使用" className="engineering-card eng-recent-use">
    <ul className="eng-recent-list" role="list">
      {items.map(item => {
        const href = new URL(catalogHref);
        href.searchParams.set("library", item.kind);
        href.searchParams.set("priceItem", item.id);
        href.searchParams.set("modelVersion", String(item.version ?? ""));
        const attachment = item.kind === "accessory";
        const type = attachment ? "附件" : "辅料";
        const version = item.version === null ? "" : " · V" + String(item.version).padStart(2, "0");
        return <li key={item.id}>
          <a className="eng-recent-use-row" href={href.href} title={"上次打开 " + formatQuoteTime(item.openedAt)}>
            <span className="eng-recent-use-icon">
              {attachment ? <Box size={15} aria-hidden="true" /> : <Layers size={15} aria-hidden="true" />}
            </span>
            <span className="eng-recent-use-label"><strong>{item.name}</strong><small>{type}{version}</small></span>
            <ChevronRight size={14} aria-hidden="true" />
          </a>
        </li>;
      })}
    </ul>
  </Card>;
}

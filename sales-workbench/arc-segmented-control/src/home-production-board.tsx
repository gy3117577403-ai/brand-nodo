import { contractCode } from "./contract-code";
import { ExternalLink } from "lucide-react";
import Badge from "./arc/badge/badge";
import { productionBoardCards, productionBoardDay, productionBoardStages, productionSteps, type BoardContract,
  type BoardOrder, type ProductionCard } from "./production-board-data";

function ProductionCards({ items, orderHref }: {
  items: readonly ProductionCard[]; orderHref: (id: string) => string;
}) {
  if (!items.length) return <p className="order-flow-empty">暂无记录</p>;
  return <ul className="order-flow-cards">
    {items.map(card => <li key={card.id}>
      <a className="order-flow-card" data-order-id={card.href ? undefined : card.id} href={card.href || orderHref(card.id)}>
        <span className="order-flow-card-top">
          <span className="pipeline-source tabular">{contractCode(card.id)}</span><ExternalLink size={12} aria-hidden="true" />
        </span>
        {card.subject && <strong className="order-flow-subject">{card.subject}</strong>}
        {card.customer && <span className="order-flow-customer">{card.customer}</span>}
        <span className="order-flow-card-status">
          <Badge className="order-flow-card-activity" tone="info" size="sm">{card.label}</Badge>
        </span>
        {card.alerts.map(alert =>
          <span key={alert.text} className="production-tracking-alert" data-tone={alert.tone}>{alert.text}</span>)}
        <dl className="production-tracking-facts">
          {card.actor && <div><dt>当前负责人</dt><dd>{card.actor}</dd></div>}
          {card.facts.map(fact => <div key={fact.label}>
            <dt>{fact.label}</dt>
            <dd>{fact.date ? <time dateTime={fact.date}>{fact.value}</time> : contractCode(fact.value)}</dd>
          </div>)}
        </dl>
      </a>
    </li>)}
  </ul>;
}

export function HomeProductionBoard({ orders, contracts, orderHref }: {
  orders: readonly BoardOrder[];
  contracts: readonly BoardContract[];
  orderHref: (id: string) => string;
}) {
  const cards = productionBoardCards(orders, contracts, productionBoardDay());
  const lanes = new Map(productionBoardStages.map(stage => [stage.value, [] as ProductionCard[]]));
  for (const card of cards) lanes.get(card.stage)?.push(card);
  return <div className="order-flow-viewport" role="region" aria-label="生产看板" tabIndex={0}>
    <div className="production-tracking-board">
      {productionBoardStages.map(stage => {
        const items = lanes.get(stage.value) ?? [];
        const otherProduction = stage.value === "production" ? items.filter(card => !card.step) : [];
        return <section key={stage.value} className="production-tracking-lane" data-stage={stage.value}
          aria-labelledby={"production-tracking-" + stage.value}>
          <header className="production-tracking-heading">
            <h3 id={"production-tracking-" + stage.value}>{stage.label}</h3>
            <Badge size="sm" tone="neutral">{items.length}</Badge>
          </header>
          {stage.value === "production" ? <>
            <div className="production-tracking-steps">
              {productionSteps.map((step, index) => {
                const stepItems = items.filter(card => card.step === step);
                return <section className="production-tracking-step" key={step} aria-labelledby={"production-step-" + index}>
                  <header className="order-flow-step-heading">
                    <h4 id={"production-step-" + index}>{step}</h4>
                    <span className="tabular">{stepItems.length}</span>
                  </header>
                  <ProductionCards items={stepItems} orderHref={orderHref} />
                </section>;
              })}
            </div>
            {!!otherProduction.length && <section className="production-tracking-other" aria-labelledby="production-step-other">
              <header className="order-flow-step-heading"><h4 id="production-step-other">其他生产记录</h4></header>
              <ProductionCards items={otherProduction} orderHref={orderHref} />
            </section>}
          </> : <ProductionCards items={items} orderHref={orderHref} />}
        </section>;
      })}
    </div>
  </div>;
}

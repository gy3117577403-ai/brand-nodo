import { ChartColumn, CreditCard, FileText, Plus, ReceiptText, Users } from "lucide-react";
import { createRoot } from "react-dom/client";
import { HomeAlerts, type HomeAlertData } from "./home-alerts";
import { HomeQuoteFunnel } from "./home-quote-funnel";
import "./home-quote-followup.css";

const pendingShortcuts = [
  { label: "合同管理", icon: FileText, tone: "accent" },
  { label: "登记回款", icon: CreditCard, tone: "operation" },
  { label: "开票申请", icon: ReceiptText, tone: "operation" },
  { label: "客户档案", icon: Users, tone: "info" }
] as const;

function HomeQuickEntries({ onCreateQuote }: { onCreateQuote: () => void }) {
  return <section className="home-quote-card home-quick-entries" aria-labelledby="home-quick-entries-title">
    <header className="home-quote-heading"><h2 id="home-quick-entries-title">快捷入口</h2></header>
    <div className="home-quick-entry-grid">
      <button type="button" className="home-quick-entry" data-primary="" onClick={onCreateQuote} aria-haspopup="dialog">
        <span className="home-quick-icon"><Plus aria-hidden="true" /></span>
        <span>新建报价</span>
      </button>
      {pendingShortcuts.map(({ label, icon: Icon, tone }) => <button key={label} type="button" className="home-quick-entry" data-tone={tone} disabled>
        <span className="home-quick-icon"><Icon aria-hidden="true" /></span>
        <span>{label}</span><small>待接入</small>
      </button>)}
      <a className="home-quick-entry" href="#home-recent-quotes" onClick={event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const report = document.getElementById("recent-quotes-title");
        if (!report) return;
        event.preventDefault();
        report.focus({ preventScroll: true });
        report.closest("section")?.scrollIntoView({ block: "start" });
      }}>
        <span className="home-quick-icon"><ChartColumn aria-hidden="true" /></span>
        <span>经营报表</span>
      </a>
    </div>
  </section>;
}

export function mountHomeQuoteFollowup(host: HTMLElement, { formatAmount, onCreateQuote }: {
  formatAmount: (amount: number) => string;
  onCreateQuote: () => void;
}) {
  const root = createRoot(host);
  return (data: HomeAlertData, visible: boolean) => root.render(<div className="home-quote-stack">
    <HomeAlerts data={data} visible={visible} formatAmount={formatAmount} />
    <HomeQuoteFunnel formatAmount={formatAmount} />
    <HomeQuickEntries onCreateQuote={onCreateQuote} />
  </div>);
}

import { CalendarClock } from "lucide-react";
import { useEffect, useState } from "react";
import type { SyntheticEvent } from "react";
import Badge from "./arc/badge/badge";
import Button from "./arc/button/button";
import { DatePicker } from "./arc/date-picker/date-picker";
import type { SentQuoteRecord } from "./recent-quote-data";
import "./home-next-followup.css";

interface FollowupQuote extends Pick<SentQuoteRecord, "id" | "version" | "customer"> {
  subject: string;
}

const storagePrefix = "brand-nodo.next-followup.";
const previewLimit = 2;
const dateFormat: Intl.DateTimeFormatOptions = { month: "long", day: "numeric" };
const workbenchDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", dateStyle: "short" });

function storageKey({ id, version }: FollowupQuote) {
  return storagePrefix + encodeURIComponent(JSON.stringify([id, version]));
}

// Arc supplies local calendar dates. Keep the selected day when the browser's time zone changes.
function dateKey(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, "0")).join("-");
}

function readDate(key: string) {
  const saved = localStorage.getItem(key);
  if (!saved || !/^\d{4}-\d{2}-\d{2}$/.test(saved)) return undefined;
  const date = new Date(saved + "T12:00:00");
  return dateKey(date) === saved ? saved : undefined;
}

function readDates(quotes: FollowupQuote[]) {
  const dates = new Map<string, string>();
  try {
    for (const quote of quotes) {
      const key = storageKey(quote);
      const date = readDate(key);
      if (date) dates.set(key, date);
    }
  } catch {
    // The card still lists sent quotes if the browser blocks access to storage.
  }
  return dates;
}

function fitCalendar({ currentTarget: trigger }: SyntheticEvent<HTMLButtonElement>) {
  if (trigger.getAttribute("aria-expanded") === "true") return;
  const field = trigger.closest<HTMLElement>(".quote-followup-date");
  if (!field) return;
  const scrollFrame = field.closest(".home-workbench-scroll")?.getBoundingClientRect();
  const bounds = trigger.getBoundingClientRect();
  const above = bounds.top - Math.max(0, scrollFrame?.top ?? 0);
  const below = Math.min(innerHeight, scrollFrame?.bottom ?? innerHeight) - bounds.bottom;
  const openAbove = below < 420 && above > below;
  field.dataset.calendarSide = openAbove ? "above" : "below";
  field.style.setProperty("--quote-calendar-height", `${Math.max(120, Math.floor((openAbove ? above : below) - 12))}px`);
}

export function HomeNextFollowup({ quotes, now, quoteHref }: {
  quotes: FollowupQuote[];
  now: number;
  quoteHref: (id: string) => string;
}) {
  const [dates, setDates] = useState(() => readDates(quotes));
  const [showAll, setShowAll] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    const syncDates = () => setDates(readDates(quotes));
    syncDates();
    const onStorage = ({ key }: StorageEvent) => {
      if (key === null || key.startsWith(storagePrefix)) syncDates();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [quotes]);

  function saveDate(key: string, date: Date | undefined) {
    const day = date && dateKey(date);
    try {
      if (day) localStorage.setItem(key, day);
      else localStorage.removeItem(key);
    } catch {
      setSaveFailed(true);
      return;
    }
    setSaveFailed(false);
    setDates(previous => {
      const updated = new Map(previous);
      if (day) updated.set(key, day);
      else updated.delete(key);
      return updated;
    });
  }

  const today = workbenchDay.format(now);
  const items = quotes.map(quote => {
    const key = storageKey(quote);
    return { quote, key, day: dates.get(key) };
  }).sort((a, b) => {
    if (!a.day) return b.day ? 1 : 0;
    if (!b.day) return -1;
    return a.day.localeCompare(b.day);
  });
  const todayCount = items.filter(item => item.day === today).length;
  const visibleItems = showAll ? items : items.slice(0, previewLimit);

  return <section className="home-quote-card home-next-followup" aria-labelledby="home-next-followup-title">
    <header className="home-quote-heading">
      <h2 id="home-next-followup-title"><CalendarClock size={16} aria-hidden="true" />下次跟进</h2>
      <div className="quote-followup-controls arc-workbench-theme">
        {todayCount > 0 && <Badge className="quote-followup-count" tone="success" size="sm">{`今日 ${todayCount}`}</Badge>}
        {items.length > previewLimit && <Button
          variant="ghost" size="sm" aria-expanded={showAll} aria-controls="home-next-followup-list"
          onClick={() => setShowAll(open => !open)}
        >{showAll ? "收起" : "查看全部"}</Button>}
      </div>
    </header>
    {saveFailed && <p className="quote-followup-error" role="alert">跟进日期保存失败，请重试。</p>}
    <ul id="home-next-followup-list" className="quote-followup-list" role="list">
      {visibleItems.map(({ quote, key, day }) => <li className="quote-followup-row" key={key}>
        <a className="quote-followup-original" href={quoteHref(quote.id)}
          aria-label={`查看原报价 ${quote.id}，${quote.customer}，${quote.subject}`}>
          <strong title={quote.customer}>{quote.customer}</strong>
          <span className="quote-followup-reference">
            <span className="tabular">{quote.id}</span>
            <span title={quote.subject}>{quote.subject}</span>
          </span>
        </a>
        <DatePicker className="quote-followup-date arc-workbench-theme"
          label={`${quote.id} 跟进日期`}
          aria-label={day ? `修改 ${quote.id} 跟进日期，${day}` : `安排 ${quote.id} 跟进`}
          title={day}
          locale="zh-CN"
          format={dateFormat}
          placeholder="安排跟进"
          onClickCapture={fitCalendar}
          onKeyDownCapture={fitCalendar}
          value={day ? new Date(day + "T12:00:00") : undefined}
          onChange={date => saveDate(key, date)}
          data-planned={day ? "true" : undefined}
          data-today={day === today ? "true" : undefined}
        />
      </li>)}
    </ul>
    {visibleItems.length === 0 && <p className="quote-followup-empty">暂无已发出报价</p>}
  </section>;
}

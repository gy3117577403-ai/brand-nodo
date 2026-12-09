import {
  useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent,
} from "react";
import FullCalendar, { type CalendarRef, type DatesSetInfo, type EventApi, type EventClickInfo } from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import interactionPlugin from "@fullcalendar/react/interaction";
import zhLocale from "@fullcalendar/react/locales/zh-cn";
import monarchTheme from "@fullcalendar/react/themes/monarch";
import { CalendarDays, Plus, Search, X } from "lucide-react";
import { Dialog, DialogContent, DialogTrigger } from "../arc/dialog/dialog";
import { MeetingDayAgenda } from "./meeting-agenda";
import { MeetingBrowse, meetingViews, type MeetingView } from "./meeting-browse";
import {
  loadMeetingPreferences, MeetingCalendarFilters, MeetingCalendarSettings, MeetingPanelToggle,
  type MeetingPopover, type MeetingPreferences,
} from "./meeting-controls";
import { MeetingDetails } from "./meeting-detail";
import { MeetingEditor, type MeetingEditorRequest } from "./meeting-editor";
import {
  formatDay, guestNames, loadMeetings, localDay, meetingDayAvailability, meetingTeamIds,
  minuteLabel, offsetDay, overlapsDays, shiftMeeting,
  type Meeting, type MeetingInterval, type MeetingReply, type MeetingTeam,
} from "./meeting-data";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/monarch/theme.css";
import "./meeting-calendar.css";

const calendarPlugins = [monarchTheme, dayGridPlugin, interactionPlugin];
const calendarToolbar = { start: "title", end: "prev,meetingToday,next" };
const categories: Record<MeetingTeam, { background: string; text: string }> = {
  sales: { background: "var(--green-surface)", text: "var(--green-ink)" },
  engineering: { background: "var(--blue-surface)", text: "var(--blue-ink)" },
  purchasing: { background: "var(--amber-surface)", text: "var(--amber-ink)" },
};
const arrowOffsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const narrowPanelWidth = 620;
const upcomingDays = 30;

interface WorkspaceMeetingsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ownerId: string;
  ownerName: string;
  people: readonly string[];
}

interface MeetingFeedback {
  message: string;
  undo?: { id: string; previous?: Meeting };
}

function replaceMeeting(meetings: Meeting[], id: string, updated?: Meeting) {
  const remaining = meetings.filter(meeting => meeting.id !== id);
  return updated ? [...remaining, updated] : remaining;
}

function clickedCalendarDay({ el, jsEvent }: EventClickInfo) {
  const originalDay = el.closest<HTMLElement>("[data-date]")?.dataset.date;
  if (!jsEvent.detail) return originalDay;
  const cells = el.closest('[role="row"]')?.querySelectorAll<HTMLElement>('[role="cell"][data-date]');
  const clicked = Array.from(cells ?? []).find(cell => {
    const { left, right } = cell.getBoundingClientRect();
    return jsEvent.clientX >= left && jsEvent.clientX < right;
  });
  return clicked?.dataset.date ?? originalDay;
}

function monthStart(day: string) {
  return day.slice(0, 7) + "-01";
}

function isWeekend(day: string) {
  const weekday = new Date(day + "T12:00:00").getDay();
  return weekday === 0 || weekday === 6;
}

export function WorkspaceMeetings({ open, onOpenChange, ownerId, ownerName, people }: WorkspaceMeetingsProps) {
  const today = localDay(new Date());
  const storageKey = "brand-nodo.meetings." + ownerId;
  const preferencesKey = storageKey + ".display";
  const [meetings, setMeetings] = useState(() => loadMeetings(storageKey));
  const [selectedDay, setSelectedDay] = useState(today);
  const [cursorDay, setCursorDay] = useState(today);
  const [month, setMonth] = useState(monthStart(today));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTeams, setActiveTeams] = useState<readonly MeetingTeam[]>(meetingTeamIds);
  const [person, setPerson] = useState("");
  const [filter, setFilter] = useState("");
  const [view, setView] = useState<MeetingView>("month");
  const [editor, setEditor] = useState<MeetingEditorRequest | null>(null);
  const [feedback, setFeedback] = useState<MeetingFeedback | null>(null);
  const [popover, setPopover] = useState<MeetingPopover>(null);
  const [preferences, setPreferences] = useState(() => loadMeetingPreferences(preferencesKey));
  const [panelOpen, setPanelOpen] = useState<boolean | null>(null);
  const [panelWidth, setPanelWidth] = useState<number>();
  const [layoutWidth, setLayoutWidth] = useState(0);
  const calendar = useRef<CalendarRef>(null);
  const calendarRegion = useRef<HTMLElement>(null);
  const layout = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const panelToggle = useRef<HTMLButtonElement>(null);
  const newMeetingButton = useRef<HTMLButtonElement>(null);
  const dayCreateButton = useRef<HTMLButtonElement>(null);
  const editorReturnFocus = useRef<HTMLElement | null>(null);
  const detailReturnFocus = useRef<HTMLElement | null>(null);
  const dayScroll = useRef<HTMLDivElement>(null);
  const lastDayScroll = useRef(0);
  const resizeStart = useRef<{ x: number; width: number } | null>(null);

  const narrow = layoutWidth > 0 && layoutWidth <= narrowPanelWidth;
  const panelVisible = panelOpen ?? !narrow;
  const panelMin = layoutWidth > 800 ? 270 : 232;
  const panelMax = Math.max(panelMin, Math.round(layoutWidth * .49));
  const resolvedPanelWidth = Math.min(panelMax, Math.max(panelMin, panelWidth ?? Math.round(layoutWidth * .32)));
  const columns = preferences.showWeekends ? 7 : 5;
  const filtered = activeTeams.length !== meetingTeamIds.length || Boolean(person) || Boolean(filter.trim());

  const personMeetings = useMemo(
    () => person ? meetings.filter(meeting => guestNames(meeting.attendees).includes(person)) : meetings,
    [meetings, person],
  );
  const visibleMeetings = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase("zh-CN");
    return personMeetings.filter(meeting => activeTeams.includes(meeting.team)
      && (!query || [meeting.title, meeting.room, meeting.attendees, meeting.notes].some(
        value => value.toLocaleLowerCase("zh-CN").includes(query),
      ))).sort((left, right) => left.start.localeCompare(right.start) || left.title.localeCompare(right.title, "zh-CN"));
  }, [personMeetings, activeTeams, filter]);

  const calendarEvents = useMemo(() => visibleMeetings.map(meeting => {
    const nextDay = offsetDay(meeting.start.slice(0, 10), 1);
    return {
      id: meeting.id,
      title: meeting.title,
      start: meeting.start,
      end: meeting.end,
      allDay: meeting.allDay,
      color: categories[meeting.team].background,
      contrastColor: categories[meeting.team].text,
      extendedProps: { spansDays: overlapsDays(meeting, nextDay, nextDay), reply: meeting.reply },
    };
  }), [visibleMeetings]);

  const teamCounts = useMemo(() => {
    const counts: Record<MeetingTeam, number> = { sales: 0, engineering: 0, purchasing: 0 };
    const next = new Date(month + "T12:00:00");
    next.setMonth(next.getMonth() + 1);
    const last = offsetDay(localDay(next), -1);
    for (const meeting of meetings) {
      if (overlapsDays(meeting, month, last)) counts[meeting.team]++;
    }
    return counts;
  }, [meetings, month]);
  const pending = meetings.filter(meeting => meeting.reply === "pending").length;
  const dayMeetings = visibleMeetings.filter(meeting => overlapsDays(meeting, selectedDay, selectedDay));
  const upcoming = visibleMeetings.filter(meeting => overlapsDays(meeting, today, offsetDay(today, upcomingDays - 1)));
  const invitations = visibleMeetings.filter(meeting => meeting.reply);
  const selected = visibleMeetings.find(meeting => meeting.id === selectedId);
  const availability = useMemo(
    () => meetingDayAvailability(personMeetings, selectedDay),
    [personMeetings, selectedDay],
  );

  const attachLayout = useCallback((element: HTMLDivElement | null) => {
    layout.current = element;
    if (!element) return;
    setLayoutWidth(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => setLayoutWidth(entry.contentRect.width));
    observer.observe(element);
    return () => {
      observer.disconnect();
      layout.current = null;
    };
  }, []);

  useEffect(() => {
    if (!open || view !== "month") return;
    const links = Array.from(calendarRegion.current?.querySelectorAll<HTMLAnchorElement>(".meeting-day-link") ?? []);
    const first = dayLink(cursorDay) ?? dayLink(selectedDay) ?? links[0];
    for (const link of links) link.tabIndex = link === first ? 0 : -1;
  }, [open, view, month, cursorDay, selectedDay, preferences]);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const grid = calendarRegion.current?.querySelector('[role="rowgroup"]');
    const animation = grid?.animate([{ opacity: .55 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
    return () => animation?.cancel();
  }, [month]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), feedback.undo ? 12000 : 5000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  function dayLink(day: string) {
    return calendarRegion.current?.querySelector<HTMLElement>('[data-date="' + day + '"] .meeting-day-link');
  }

  function focusDayPanel() {
    requestAnimationFrame(() => {
      const element = layout.current?.querySelector<HTMLElement>(".meeting-detail-back") ?? dayCreateButton.current;
      element?.focus({ preventScroll: true });
    });
  }

  function changeDialog(next: boolean) {
    setEditor(null);
    setPopover(null);
    if (next) setPanelOpen(null);
    onOpenChange(next);
  }

  function changeView(next: MeetingView) {
    if (editor) return;
    setView(next);
    setSelectedId(null);
    lastDayScroll.current = 0;
  }

  function closePanel() {
    const focusWasInPanel = Boolean(document.activeElement?.closest("#meeting-schedule"));
    setPanelOpen(false);
    if (focusWasInPanel) requestAnimationFrame(() => panelToggle.current?.focus({ preventScroll: true }));
  }

  function selectDay(day: string) {
    if (editor) return;
    setSelectedDay(day);
    setCursorDay(day);
    setSelectedId(null);
    setPanelOpen(true);
    lastDayScroll.current = 0;
    dayScroll.current?.scrollTo({ top: 0 });
    if (monthStart(day) !== month) calendar.current?.getApi().gotoDate(day);
  }

  function showDetails(meeting: Meeting, day: string, trigger?: HTMLElement, focus = true) {
    if (editor) return;
    detailReturnFocus.current = trigger ?? null;
    lastDayScroll.current = dayScroll.current?.scrollTop ?? 0;
    setSelectedDay(day);
    setCursorDay(day);
    setSelectedId(meeting.id);
    setPanelOpen(true);
    if (focus) focusDayPanel();
  }

  function closeDetails() {
    setSelectedId(null);
    requestAnimationFrame(() => {
      const scroller = dayScroll.current;
      if (scroller) scroller.scrollTop = lastDayScroll.current;
      const trigger = detailReturnFocus.current;
      const row = scroller?.querySelector<HTMLElement>('[data-meeting-id="' + CSS.escape(selectedId ?? "") + '"]');
      const next = trigger?.isConnected ? trigger : row ?? dayCreateButton.current ?? newMeetingButton.current;
      next?.focus({ preventScroll: true });
    });
  }

  function syncMonth(info: DatesSetInfo) {
    const first = localDay(info.view.currentStart);
    const after = localDay(info.view.currentEnd);
    setMonth(first);
    if (editor || (selectedDay >= first && selectedDay < after)) return;
    const day = today >= first && today < after ? today : first;
    setSelectedDay(current => current >= first && current < after ? current : day);
    setCursorDay(current => current >= first && current < after ? current : day);
    setSelectedId(null);
    lastDayScroll.current = 0;
  }

  function jumpToToday() {
    if (editor) return;
    setView("month");
    setMonth(monthStart(today));
    selectDay(today);
    calendar.current?.getApi().today();
  }

  function openEditor(request: MeetingEditorRequest) {
    if (editor) return;
    editorReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPanelOpen(true);
    setPopover(null);
    setEditor(request);
  }

  function cancelEditor() {
    setEditor(null);
    requestAnimationFrame(() => {
      const trigger = editorReturnFocus.current;
      const fallback = layout.current?.querySelector<HTMLElement>(".meeting-detail-back") ?? dayCreateButton.current;
      (trigger?.isConnected && !trigger.matches(":disabled") ? trigger : fallback ?? newMeetingButton.current)
        ?.focus({ preventScroll: true });
    });
  }

  function createOnSelectedDay() {
    openEditor({ day: selectedDay, team: activeTeams[0] });
  }

  function persist(next: Meeting[], notice: MeetingFeedback) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      notice = { ...notice, message: notice.message + "，浏览器未能保存。" };
    }
    setMeetings(next);
    setFeedback(notice);
  }

  function updateMeeting(updated: Meeting, previous: Meeting | undefined, message: string) {
    persist(replaceMeeting(meetings, updated.id, updated), { message, undo: { id: updated.id, previous } });
  }

  function unfilterForMeeting(meeting: Meeting) {
    if (!activeTeams.includes(meeting.team)) setActiveTeams([...activeTeams, meeting.team]);
    if (person && !guestNames(meeting.attendees).includes(person)) setPerson("");
    setFilter("");
  }

  function revealMeeting(meeting: Meeting) {
    unfilterForMeeting(meeting);
    const day = meeting.start.slice(0, 10);
    setView("month");
    setMonth(monthStart(day));
    calendar.current?.getApi().gotoDate(day);
    setSelectedDay(day);
    setCursorDay(day);
    setSelectedId(meeting.id);
    setPanelOpen(true);
    lastDayScroll.current = 0;
    detailReturnFocus.current = null;
    focusDayPanel();
  }

  function saveMeeting(meeting: Meeting) {
    const previous = meetings.find(item => item.id === meeting.id);
    updateMeeting(meeting, previous, previous ? "会议已更新" : "会议已创建");
    setEditor(null);
    if (view !== "month" && selectedId === meeting.id) {
      setSelectedDay(meeting.start.slice(0, 10));
      unfilterForMeeting(meeting);
      focusDayPanel();
      return;
    }
    revealMeeting(meeting);
  }

  function reserveFocus(slot: MeetingInterval, trigger: HTMLButtonElement) {
    const meeting: Meeting = {
      id: crypto.randomUUID(),
      title: "专注时段",
      team: activeTeams[0] ?? "sales",
      start: selectedDay + "T" + minuteLabel(slot.start),
      end: selectedDay + "T" + minuteLabel(slot.end),
      allDay: false,
      room: "",
      attendees: ownerName,
      notes: "",
      kind: "focus",
    };
    unfilterForMeeting(meeting);
    updateMeeting(meeting, undefined, "专注时段已安排");
    requestAnimationFrame(() => {
      if (!trigger.isConnected) {
        dayScroll.current?.querySelector<HTMLElement>('[data-meeting-id="' + CSS.escape(meeting.id) + '"]')
          ?.focus({ preventScroll: true });
      }
    });
  }

  function recordMove(moved: Meeting, previous: Meeting, focusEvent = false) {
    updateMeeting(moved, previous, "已改期至 " + formatDay(moved.start.slice(0, 10)));
    if (view === "month") {
      const day = moved.start.slice(0, 10);
      setSelectedDay(day);
      setCursorDay(day);
      if (monthStart(day) !== month) calendar.current?.getApi().gotoDate(day);
    }
    if (focusEvent) requestAnimationFrame(() => {
      layout.current?.querySelector<HTMLElement>('[data-meeting-id="' + CSS.escape(moved.id) + '"]')
        ?.focus({ preventScroll: true });
    });
  }

  function moveMeeting(info: { event: EventApi; revert: () => void }) {
    const previous = meetings.find(meeting => meeting.id === info.event.id);
    if (!previous || !info.event.startStr || !info.event.endStr) {
      info.revert();
      return;
    }
    const dateLength = info.event.allDay ? 10 : 16;
    recordMove({
      ...previous,
      allDay: info.event.allDay,
      start: info.event.startStr.slice(0, dateLength),
      end: info.event.endStr.slice(0, dateLength),
    }, previous);
  }

  function removeMeeting(meeting: Meeting) {
    persist(replaceMeeting(meetings, meeting.id), {
      message: "会议已删除",
      undo: { id: meeting.id, previous: meeting },
    });
    if (selectedId === meeting.id) closeDetails();
  }

  function replyToMeeting(meeting: Meeting, reply: Exclude<MeetingReply, "pending">) {
    if (meeting.reply === reply) return;
    updateMeeting({ ...meeting, reply }, meeting, "已在本机记录回复");
    if (document.activeElement?.closest(".meeting-invite-actions") && meeting.reply === "pending") {
      requestAnimationFrame(() => {
        const row = layout.current?.querySelector<HTMLElement>('.meeting-browse [data-meeting-id="' + CSS.escape(meeting.id) + '"]');
        row?.parentElement?.querySelector<HTMLElement>('.meeting-reply [aria-pressed="true"]')?.focus();
      });
    }
  }

  function changeMeetingTeam(meeting: Meeting, team: MeetingTeam) {
    if (!activeTeams.includes(team)) setActiveTeams([...activeTeams, team]);
    updateMeeting({ ...meeting, team }, meeting, "已更改所属日历");
  }

  function undoLastChange() {
    const undo = feedback?.undo;
    if (!undo) return;
    persist(replaceMeeting(meetings, undo.id, undo.previous), { message: "已撤销上一步操作" });
    if (!undo.previous && selectedId === undo.id) closeDetails();
    if (undo.previous && !overlapsDays(undo.previous, selectedDay, selectedDay)) {
      const day = undo.previous.start.slice(0, 10);
      const changed = meetings.find(meeting => meeting.id === undo.id);
      if (changed && overlapsDays(changed, selectedDay, selectedDay) && view === "month") {
        setSelectedDay(day);
        setCursorDay(day);
        if (monthStart(day) !== month) calendar.current?.getApi().gotoDate(day);
      }
    }
  }

  function changePreferences(next: MeetingPreferences) {
    setPreferences(next);
    try {
      localStorage.setItem(preferencesKey, JSON.stringify(next));
    } catch {
      // The current view still uses the requested preferences.
    }
  }

  function keyboardNavigation(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target;
    if (event.defaultPrevented || event.nativeEvent.isComposing || editor || !(target instanceof HTMLElement)
      || target.closest("input, select, textarea, [contenteditable], .meeting-popover")) return;
    const key = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey) {
      if (key === "k") {
        event.preventDefault();
        setPopover("filters");
      }
      return;
    }
    const offset = arrowOffsets[event.key];
    const id = target.closest<HTMLElement>("[data-meeting-id]")?.dataset.meetingId;
    const meeting = id && visibleMeetings.find(item => item.id === id);
    if (event.altKey) {
      if (meeting && offset) {
        event.preventDefault();
        recordMove(shiftMeeting(meeting, offset), meeting, true);
      }
      return;
    }
    if (meeting && (key === "backspace" || key === "delete")) {
      event.preventDefault();
      removeMeeting(meeting);
      return;
    }
    const link = target.closest(".meeting-day-link");
    const date = link?.closest<HTMLElement>("[data-date]")?.dataset.date;
    if (date && offset) {
      event.preventDefault();
      let next = offsetDay(date, offset);
      while (!preferences.showWeekends && isWeekend(next)) next = offsetDay(next, Math.sign(offset));
      if (!dayLink(next)) calendar.current?.getApi().gotoDate(next);
      setCursorDay(next);
      requestAnimationFrame(() => dayLink(next)?.focus({ preventScroll: true }));
    } else if (date && key === " ") {
      event.preventDefault();
      selectDay(date);
    } else if (key === "pageup" || key === "pagedown") {
      const api = calendar.current?.getApi();
      if (!api) return;
      event.preventDefault();
      if (key === "pageup") api.prev();
      else api.next();
    } else if (key === "t") {
      event.preventDefault();
      jumpToToday();
    } else if (key === "n") {
      event.preventDefault();
      createOnSelectedDay();
    } else if (key === "/") {
      event.preventDefault();
      search.current?.focus();
    } else if (key === "?") {
      event.preventDefault();
      setPopover(popover === "shortcuts" ? null : "shortcuts");
    }
  }

  function beginResize(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeStart.current = { x: event.clientX, width: resolvedPanelWidth };
  }

  function resizePanel(event: PointerEvent<HTMLDivElement>) {
    const start = resizeStart.current;
    if (start) setPanelWidth(Math.min(panelMax, Math.max(panelMin, start.width + start.x - event.clientX)));
  }

  function resizeWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === "ArrowLeft" ? 16 : event.key === "ArrowRight" ? -16 : 0;
    if (!step && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const width = event.key === "Home" ? panelMin : event.key === "End" ? panelMax : resolvedPanelWidth + step;
    setPanelWidth(Math.min(panelMax, Math.max(panelMin, width)));
  }

  return (
    <Dialog open={open} onOpenChange={changeDialog}>
      <DialogTrigger asChild>
        <button className="workspace-meeting-trigger" type="button" aria-label="会议日历" title="会议日历">
          <CalendarDays size={16} strokeWidth={1.75} aria-hidden="true" />
          <span className="workspace-rail-label" aria-hidden="true">会议日历</span>
        </button>
      </DialogTrigger>
      <DialogContent
        className="arc-workbench-theme meeting-dialog"
        title="会议"
        aria-describedby={undefined}
        onPointerDownOutside={event => event.preventDefault()}
        onEscapeKeyDown={event => {
          if (popover) {
            event.preventDefault();
            setPopover(null);
          } else if (editor) {
            event.preventDefault();
            cancelEditor();
          } else if (event.target === search.current && filter) {
            event.preventDefault();
            setFilter("");
          } else if (selected && panelVisible) {
            event.preventDefault();
            closeDetails();
          } else if (narrow && panelVisible) {
            event.preventDefault();
            closePanel();
          }
        }}
      >
        <div className="meeting-workspace" onKeyDown={keyboardNavigation}>
          <div className="meeting-toolbar">
            <nav className="meeting-navigation" aria-label="会议视图">
              {(Object.keys(meetingViews) as MeetingView[]).map(id => (
                <button key={id} className="meeting-view" type="button" disabled={Boolean(editor)}
                  aria-pressed={view === id} onClick={() => changeView(id)}>
                  {meetingViews[id]}{id === "invitations" && pending > 0 && <span>{pending}</span>}
                </button>
              ))}
            </nav>
            <div className="meeting-tools">
              <label className="meeting-search">
                <Search size={14} aria-hidden="true" />
                <input ref={search} type="search" aria-label="搜索会议" placeholder="搜索会议"
                  value={filter} disabled={Boolean(editor)} onChange={event => {
                    setFilter(event.target.value);
                    setSelectedId(null);
                  }} />
              </label>
              <MeetingCalendarFilters open={popover === "filters"} disabled={Boolean(editor)}
                onOpenChange={next => setPopover(current => next ? "filters" : current === "filters" ? null : current)}
                activeTeams={activeTeams} teamCounts={teamCounts} onTeamsChange={teams => {
                  setActiveTeams(teams);
                  setSelectedId(null);
                }} people={people} person={person} onPersonChange={name => {
                  setPerson(name);
                  setSelectedId(null);
                }} />
              <MeetingPanelToggle ref={panelToggle} visible={panelVisible} disabled={Boolean(editor)}
                onClick={() => panelVisible ? closePanel() : setPanelOpen(true)} />
              <MeetingCalendarSettings mode={popover} onChange={setPopover}
                preferences={preferences} onPreferencesChange={changePreferences} />
              <button ref={newMeetingButton} className="meeting-control meeting-primary" type="button"
                disabled={Boolean(editor)} onClick={createOnSelectedDay}>
                <Plus size={15} aria-hidden="true" />新建会议
              </button>
            </div>
          </div>
          <div className="meeting-layout" ref={attachLayout} data-panel={panelVisible ? "open" : "closed"}
            style={{ "--meeting-panel-size": resolvedPanelWidth + "px" } as CSSProperties}>
            {view === "month" ? (
              <section className="meeting-calendar" ref={calendarRegion} aria-label="会议月历"
                style={{ "--meeting-columns": columns } as CSSProperties}>
                <FullCalendar
                  ref={calendar}
                  className="meeting-month-grid"
                  plugins={calendarPlugins}
                  initialView="dayGridMonth"
                  initialDate={month}
                  locale={zhLocale}
                  firstDay={preferences.startOnMonday ? 1 : 0}
                  weekends={preferences.showWeekends}
                  height="100%"
                  headerToolbar={calendarToolbar}
                  buttons={{ meetingToday: { text: "今天", hint: "回到今天", click: jumpToToday } }}
                  toolbarTitleClass="meeting-month-title"
                  dayCellClass={info => localDay(info.date) === selectedDay ? "meeting-calendar-day-selected" : undefined}
                  eventClass={info => [
                    info.event.extendedProps.spansDays ? "meeting-calendar-range-event" : "",
                    info.event.allDay ? "" : "meeting-calendar-timed-event",
                    info.event.id === selected?.id ? "meeting-calendar-event-selected" : "",
                    info.event.extendedProps.reply === "pending" ? "meeting-calendar-pending" : "",
                  ].filter(Boolean).join(" ")}
                  eventContent={info => {
                    if (!info.event.extendedProps.spansDays) return true;
                    return (
                      <span className="meeting-calendar-range-labels">
                        {Array.from({ length: columns }, (_, index) => (
                          <span key={index} className="meeting-calendar-range-day" aria-hidden={index > 0 || undefined}>
                            <span className="meeting-calendar-range-chip">
                              {index === 0 && info.isStart && info.timeText && (
                                <strong className="meeting-event-time">{info.timeText} </strong>
                              )}
                              {info.event.title}
                            </span>
                          </span>
                        ))}
                      </span>
                    );
                  }}
                  eventDidMount={info => { info.el.dataset.meetingId = info.event.id; }}
                  eventTitleClass="meeting-event-title"
                  eventTimeClass="meeting-event-time"
                  dateClick={info => selectDay(info.dateStr.slice(0, 10))}
                  navLinks
                  navLinkClass="meeting-day-link"
                  navLinkDayClick={date => selectDay(localDay(date))}
                  datesSet={syncMonth}
                  events={calendarEvents}
                  eventDisplay="block"
                  nextDayThreshold="00:00:00"
                  eventTimeFormat={{ hour: "2-digit", minute: "2-digit", hour12: false }}
                  eventClick={info => {
                    const meeting = visibleMeetings.find(item => item.id === info.event.id);
                    if (!meeting) return;
                    const clickedDay = clickedCalendarDay(info);
                    const day = clickedDay && overlapsDays(meeting, clickedDay, clickedDay) ? clickedDay : meeting.start.slice(0, 10);
                    showDetails(meeting, day, info.el, narrow);
                  }}
                  eventDrop={moveMeeting}
                  eventResize={moveMeeting}
                  editable={!editor}
                  selectable={!editor}
                  selectMinDistance={6}
                  select={info => {
                    const day = info.startStr.slice(0, 10);
                    const through = offsetDay(info.endStr.slice(0, 10), -1);
                    if (day < through) openEditor({ day, through, team: activeTeams[0] });
                    info.view.calendar.unselect();
                  }}
                  dayMaxEvents={2}
                  moreLinkContent={info => "+" + info.num + " 场"}
                  moreLinkHint={count => "还有 " + count + " 场，查看当天全部会议"}
                  moreLinkDidMount={info => {
                    info.el.removeAttribute("aria-haspopup");
                    info.el.removeAttribute("aria-expanded");
                    info.el.removeAttribute("aria-controls");
                  }}
                  moreLinkClick={info => {
                    selectDay(localDay(info.date));
                    return "dayGridMonth";
                  }}
                />
              </section>
            ) : (
              <MeetingBrowse view={view} meetings={view === "upcoming" ? upcoming : invitations} today={today}
                selectedId={selected?.id ?? null} pending={pending}
                onSelect={(meeting, trigger) => showDetails(meeting, meeting.start.slice(0, 10), trigger)}
                onReply={replyToMeeting} onOpenCalendar={revealMeeting} />
            )}
            {panelVisible && <>
              <div className="meeting-resize-handle" role="separator" tabIndex={0} aria-label="调整日程栏宽度"
                aria-orientation="vertical" aria-valuenow={resolvedPanelWidth} aria-valuemin={panelMin} aria-valuemax={panelMax}
                onPointerDown={beginResize} onPointerMove={resizePanel} onLostPointerCapture={() => { resizeStart.current = null; }}
                onKeyDown={resizeWithKeyboard} />
              <aside id="meeting-schedule" className="meeting-schedule" aria-label="日程和会议详情">
                {!editor && <div className="meeting-compact-close">
                  <button type="button" className="meeting-control meeting-icon-control" aria-label="关闭日程面板" onClick={closePanel}>
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>}
                {editor ? (
                  <MeetingEditor request={editor} people={people} onCancel={cancelEditor} onSave={saveMeeting} />
                ) : selected ? (
                  <MeetingDetails key={selected.id} meeting={selected}
                    returnLabel={view === "month" ? "返回 " + formatDay(selectedDay) : "返回" + meetingViews[view]}
                    onBack={closeDetails} onEdit={() => openEditor({ day: selectedDay, meeting: selected })}
                    onDelete={() => removeMeeting(selected)} onTeamChange={team => changeMeetingTeam(selected, team)}
                    onReply={reply => replyToMeeting(selected, reply)} />
                ) : (
                  <>
                    <div className="meeting-schedule-scroll" ref={dayScroll}>
                      <div className="meeting-swap" key={selectedDay}>
                        <MeetingDayAgenda day={selectedDay} today={today} meetings={dayMeetings} availability={availability}
                          filtered={filtered} onSelect={(meeting, trigger) => showDetails(meeting, selectedDay, trigger)}
                          onReserve={!person || person === ownerName ? reserveFocus : undefined} />
                      </div>
                    </div>
                    <footer className="meeting-agenda-footer">
                      <button ref={dayCreateButton} type="button" className="meeting-control meeting-day-create" onClick={createOnSelectedDay}>
                        <Plus size={15} aria-hidden="true" />在 {formatDay(selectedDay)} 新建会议
                      </button>
                    </footer>
                  </>
                )}
              </aside>
            </>}
          </div>
          {feedback && (
            <div className="meeting-feedback">
              <span role="status">{feedback.message}</span>
              {feedback.undo && <button type="button" disabled={Boolean(editor)} onClick={undoLastChange}>撤销</button>}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

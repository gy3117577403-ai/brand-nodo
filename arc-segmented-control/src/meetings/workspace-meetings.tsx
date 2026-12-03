import { useEffect, useMemo, useRef, useState } from "react";
import FullCalendar, { type CalendarRef, type DatesSetInfo, type EventApi, type EventClickInfo } from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import interactionPlugin from "@fullcalendar/react/interaction";
import zhLocale from "@fullcalendar/react/locales/zh-cn";
import monarchTheme from "@fullcalendar/react/themes/monarch";
import { CalendarDays, ChevronRight, Clock3, MapPin, Plus, Search, UsersRound, Video } from "lucide-react";
import { Dialog, DialogContent, DialogTrigger } from "../arc/dialog/dialog";
import { MeetingDayAgenda } from "./meeting-agenda";
import { MeetingEditor, type MeetingEditorRequest } from "./meeting-editor";
import {
  formatDay, getMeetingVideo, loadMeetings, localDay, meetingDateAndTime, meetingDayAvailability,
  meetingReplies, meetingTeams, offsetDay, overlapsDays,
  type Meeting, type MeetingInterval, type MeetingReply, type MeetingTeam,
} from "./meeting-data";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/monarch/theme.css";
import "./meeting-calendar.css";

const calendarPlugins = [monarchTheme, dayGridPlugin, interactionPlugin];
const weekDays = [0, 1, 2, 3, 4, 5, 6];
const calendarToolbar = { start: "title", end: "prev,today,next" };
const categories: Record<MeetingTeam, { background: string; text: string }> = {
  sales: { background: "var(--green-surface)", text: "var(--green-ink)" },
  engineering: { background: "var(--blue-surface)", text: "var(--blue-ink)" },
  purchasing: { background: "var(--amber-surface)", text: "var(--amber-ink)" },
};
const views = { day: "当天", upcoming: "近期", invitations: "待回复" } as const;
type MeetingView = keyof typeof views;
type TeamFilter = MeetingTeam | "all";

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
  if (!jsEvent.detail) return el.closest<HTMLElement>("[data-date]")?.dataset.date;
  const row = el.closest('[role="row"]');
  const cells = row?.querySelectorAll<HTMLElement>('[role="cell"][data-date]');
  return Array.from(cells ?? []).find(cell => {
    const { left, right } = cell.getBoundingClientRect();
    return jsEvent.clientX >= left && jsEvent.clientX < right;
  })?.dataset.date;
}

export function WorkspaceMeetings({ open, onOpenChange, ownerId, ownerName, people }: WorkspaceMeetingsProps) {
  const today = localDay(new Date());
  const storageKey = "brand-nodo.meetings." + ownerId;
  const [meetings, setMeetings] = useState(() => loadMeetings(storageKey, today, ownerName));
  const [selectedDay, setSelectedDay] = useState(today);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [team, setTeam] = useState<TeamFilter>("all");
  const [filter, setFilter] = useState("");
  const [view, setView] = useState<MeetingView>("day");
  const [editor, setEditor] = useState<MeetingEditorRequest | null>(null);
  const [feedback, setFeedback] = useState<MeetingFeedback | null>(null);
  const calendar = useRef<CalendarRef>(null);
  const newMeetingButton = useRef<HTMLButtonElement>(null);
  const dayCreateButton = useRef<HTMLButtonElement>(null);
  const editorReturnFocus = useRef<HTMLElement | null>(null);
  const scheduleScroll = useRef<HTMLDivElement>(null);

  const visibleMeetings = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase("zh-CN");
    return meetings.filter(meeting => (team === "all" || meeting.team === team)
      && (!query || [meeting.title, meeting.room, meeting.attendees].some(
        value => value.toLocaleLowerCase("zh-CN").includes(query),
      ))).sort((left, right) => left.start.localeCompare(right.start) || left.title.localeCompare(right.title, "zh-CN"));
  }, [meetings, team, filter]);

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
      extendedProps: { spansDays: overlapsDays(meeting, nextDay, nextDay) },
    };
  }), [visibleMeetings]);

  const invitations = visibleMeetings.filter(meeting => meeting.reply === "pending");
  const list = view === "day"
    ? visibleMeetings.filter(meeting => overlapsDays(meeting, selectedDay, selectedDay))
    : view === "upcoming"
      ? visibleMeetings.filter(meeting => overlapsDays(meeting, today, offsetDay(today, 13)))
      : invitations;
  const selected = list.find(meeting => meeting.id === selectedId);
  const availability = useMemo(() => meetingDayAvailability(meetings, selectedDay), [meetings, selectedDay]);

  useEffect(() => {
    const scroll = scheduleScroll.current;
    const detail = scroll?.querySelector(".meeting-details");
    if (!open || !scroll || !detail) return;
    const panel = scroll.getBoundingClientRect();
    const card = detail.getBoundingClientRect();
    if (card.top < panel.top || card.height >= panel.height) {
      scroll.scrollTop += card.top - panel.top - 12;
    } else if (card.bottom > panel.bottom) {
      scroll.scrollTop += card.bottom - panel.bottom + 12;
    }
  }, [open, editor, selected?.id]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), feedback.undo ? 12000 : 5000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  function changeDialog(next: boolean) {
    if (next) setEditor(null);
    onOpenChange(next);
  }

  function changeView(next: MeetingView) {
    setView(next);
    setSelectedId(null);
    scheduleScroll.current?.scrollTo({ top: 0 });
  }

  function selectDay(day: string, id: string | null = null) {
    if (editor) return;
    setSelectedDay(day);
    setSelectedId(id);
    setView("day");
    scheduleScroll.current?.scrollTo({ top: 0 });
  }

  function syncMonth(info: DatesSetInfo) {
    const first = localDay(info.view.currentStart);
    const after = localDay(info.view.currentEnd);
    setSelectedDay(day => {
      if (day >= first && day < after) return day;
      return today >= first && today < after ? today : first;
    });
  }

  function openEditor(request: MeetingEditorRequest) {
    editorReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEditor(request);
    scheduleScroll.current?.scrollTo({ top: 0 });
  }

  function cancelEditor() {
    setEditor(null);
    requestAnimationFrame(() => {
      const trigger = editorReturnFocus.current;
      const selectedRow = scheduleScroll.current?.querySelector<HTMLButtonElement>('.meeting-row[aria-pressed="true"]');
      (trigger?.isConnected ? trigger : selectedRow ?? dayCreateButton.current ?? newMeetingButton.current)?.focus({ preventScroll: true });
    });
  }

  function createOnSelectedDay(timing?: MeetingInterval) {
    openEditor({ day: selectedDay, timing, team: team === "all" ? undefined : team });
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

  function saveMeeting(meeting: Meeting) {
    const previous = meetings.find(item => item.id === meeting.id);
    persist(replaceMeeting(meetings, meeting.id, meeting), {
      message: previous ? "会议已更新" : meeting.kind === "focus" ? "专注时段已创建" : "会议已创建",
      undo: { id: meeting.id, previous },
    });
    const day = meeting.start.slice(0, 10);
    setEditor(null);
    setTeam("all");
    setFilter("");
    calendar.current?.getApi().gotoDate(day);
    setSelectedDay(day);
    setSelectedId(meeting.id);
    setView("day");
  }

  function moveMeeting(info: { event: EventApi; revert: () => void }) {
    const previous = meetings.find(meeting => meeting.id === info.event.id);
    if (!previous || !info.event.startStr || !info.event.endStr) {
      info.revert();
      return;
    }
    const dateLength = info.event.allDay ? 10 : 16;
    const moved = {
      ...previous,
      allDay: info.event.allDay,
      start: info.event.startStr.slice(0, dateLength),
      end: info.event.endStr.slice(0, dateLength),
    };
    persist(replaceMeeting(meetings, moved.id, moved), {
      message: "会议时间已更新",
      undo: { id: moved.id, previous },
    });
    selectDay(moved.start.slice(0, 10), moved.id);
  }

  function removeMeeting(meeting: Meeting) {
    persist(replaceMeeting(meetings, meeting.id), {
      message: "会议已删除",
      undo: { id: meeting.id, previous: meeting },
    });
    setSelectedId(null);
  }

  function replyToMeeting(meeting: Meeting, reply: Exclude<MeetingReply, "pending">) {
    persist(replaceMeeting(meetings, meeting.id, { ...meeting, reply }), {
      message: "已在本机记录回复",
      undo: { id: meeting.id, previous: meeting },
    });
    selectDay(meeting.start.slice(0, 10), meeting.id);
  }

  function undoLastChange() {
    const undo = feedback?.undo;
    if (!undo) return;
    persist(replaceMeeting(meetings, undo.id, undo.previous), { message: "已撤销上一步操作" });
    if (undo.previous) {
      const day = undo.previous.start.slice(0, 10);
      calendar.current?.getApi().gotoDate(day);
      selectDay(day, undo.id);
    } else {
      setSelectedId(null);
    }
  }

  const detail = selected && !editor && <MeetingDetails
    key={selected.id}
    meeting={selected}
    onEdit={() => openEditor({ day: selectedDay, meeting: selected })}
    onDelete={() => removeMeeting(selected)}
    onReply={reply => replyToMeeting(selected, reply)}
  />;

  return (
    <Dialog open={open} onOpenChange={changeDialog}>
      <DialogTrigger asChild>
        <button className="workspace-meeting-trigger" type="button" aria-label="会议日历" title="会议日历">
          <CalendarDays size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </DialogTrigger>
      <DialogContent
        className="arc-workbench-theme meeting-dialog"
        title="会议"
        aria-describedby={undefined}
        onPointerDownOutside={event => event.preventDefault()}
        onEscapeKeyDown={event => {
          if (editor) {
            event.preventDefault();
            cancelEditor();
          } else if (event.target instanceof HTMLInputElement && event.target.type === "search" && filter) {
            event.preventDefault();
            setFilter("");
          } else if (selected) {
            event.preventDefault();
            scheduleScroll.current?.querySelector<HTMLButtonElement>('.meeting-row[aria-pressed="true"]')?.focus({ preventScroll: true });
            setSelectedId(null);
          }
        }}
      >
        <div className="meeting-workspace">
          <div className="meeting-toolbar">
            <div className="meeting-filters" role="group" aria-label="按团队筛选">
              <button className="meeting-filter" type="button" aria-pressed={team === "all"} onClick={() => setTeam("all")}>全部</button>
              {Object.entries(meetingTeams).map(([id, label]) => (
                <button key={id} className="meeting-filter" type="button" data-team={id} aria-pressed={team === id} onClick={() => setTeam(id as MeetingTeam)}>
                  <i aria-hidden="true" />{label}
                </button>
              ))}
            </div>
            <div className="meeting-tools">
              <label className="meeting-search">
                <Search size={14} aria-hidden="true" />
                <input type="search" aria-label="搜索会议" placeholder="搜索会议" value={filter} onChange={event => setFilter(event.target.value)} />
              </label>
              <button ref={newMeetingButton} className="meeting-control meeting-primary" type="button" disabled={Boolean(editor)} onClick={() => createOnSelectedDay()}>
                <Plus size={15} aria-hidden="true" />新建会议
              </button>
            </div>
          </div>
          <div className="meeting-layout">
            <section className="meeting-calendar" aria-label="会议月历">
              <FullCalendar
                ref={calendar}
                className="meeting-month-grid"
                plugins={calendarPlugins}
                initialView="dayGridMonth"
                initialDate={selectedDay}
                locale={zhLocale}
                firstDay={1}
                height="100%"
                headerToolbar={calendarToolbar}
                toolbarTitleClass="meeting-month-title"
                dayCellClass={info => localDay(info.date) === selectedDay ? "meeting-calendar-day-selected" : undefined}
                eventClass={info => [
                  info.event.extendedProps.spansDays ? "meeting-calendar-range-event" : "",
                  info.event.allDay ? "" : "meeting-calendar-timed-event",
                  info.event.id === selected?.id ? "meeting-calendar-event-selected" : "",
                ].filter(Boolean).join(" ")}
                eventContent={info => {
                  if (!info.event.extendedProps.spansDays) return true;
                  return (
                    <span className="meeting-calendar-range-labels">
                      {weekDays.map(day => (
                        <span key={day} className="meeting-calendar-range-day" aria-hidden={day > 0 || undefined}>
                          <span className="meeting-calendar-range-chip">
                            {day === 0 && info.isStart && info.timeText && (
                              <strong className="meeting-event-time">{info.timeText} </strong>
                            )}
                            {info.event.title}
                          </span>
                        </span>
                      ))}
                    </span>
                  );
                }}
                eventTitleClass="meeting-event-title"
                eventTimeClass="meeting-event-time"
                dateClick={info => selectDay(info.dateStr.slice(0, 10))}
                navLinks
                navLinkDayClick={date => selectDay(localDay(date))}
                datesSet={syncMonth}
                events={calendarEvents}
                eventDisplay="block"
                nextDayThreshold="00:00:00"
                eventTimeFormat={{ hour: "2-digit", minute: "2-digit", hour12: false }}
                eventClick={info => {
                  const meeting = visibleMeetings.find(item => item.id === info.event.id);
                  if (meeting) {
                    const clickedDay = clickedCalendarDay(info);
                    const day = clickedDay && overlapsDays(meeting, clickedDay, clickedDay)
                      ? clickedDay
                      : meeting.start.slice(0, 10);
                    selectDay(day, meeting.id);
                  }
                }}
                eventDrop={moveMeeting}
                eventResize={moveMeeting}
                editable={!editor}
                selectable={!editor}
                selectMinDistance={6}
                select={info => {
                  const start = info.startStr.slice(0, 10);
                  const through = offsetDay(info.endStr.slice(0, 10), -1);
                  if (start < through) openEditor({ day: start, through });
                  info.view.calendar.unselect();
                }}
                dayMaxEvents={2}
                moreLinkContent={info => "+" + info.num + " 场"}
                moreLinkHint={count => "在右侧查看另外 " + count + " 场会议"}
                moreLinkClick={info => {
                  selectDay(localDay(info.date), info.hiddenSegs[0]?.event.id);
                  return "dayGridMonth";
                }}
              />
            </section>
            <aside className="meeting-schedule" aria-label="日程和会议详情">
              {editor ? <MeetingEditor request={editor} people={people} onCancel={cancelEditor} onSave={saveMeeting} /> : <>
                <div className="meeting-schedule-views" role="group" aria-label="日程范围">
                  {Object.entries(views).map(([id, label]) => (
                    <button key={id} className="meeting-view" type="button" aria-pressed={view === id} onClick={() => changeView(id as MeetingView)}>
                      {label}{id === "invitations" && invitations.length > 0 && <span>{invitations.length}</span>}
                    </button>
                  ))}
                </div>
                <div className="meeting-schedule-scroll" ref={scheduleScroll}>
                  {view === "day" ? (
                    <MeetingDayAgenda
                      day={selectedDay}
                      today={today}
                      meetings={list}
                      availability={availability}
                      selectedId={selected?.id}
                      filtered={team !== "all" || Boolean(filter.trim())}
                      onSelect={setSelectedId}
                      onReserve={createOnSelectedDay}
                      detail={detail}
                    />
                  ) : <>
                    <header className="meeting-schedule-heading">
                      <h3>{view === "upcoming" ? "未来 14 天" : "会议邀请"}</h3>
                      <p>{list.length} 场会议</p>
                    </header>
                    {list.length ? (
                      <ul className="meeting-list" aria-label={views[view] + "会议"}>
                        {list.map(meeting => (
                          <li key={meeting.id}>
                            <button className="meeting-row" type="button" data-team={meeting.team} aria-pressed={selected?.id === meeting.id} onClick={() => setSelectedId(meeting.id)}>
                              <i aria-hidden="true" />
                              <span><strong>{meeting.title}</strong><small>{meetingDateAndTime(meeting)}</small></span>
                              <ChevronRight size={14} aria-hidden="true" />
                            </button>
                            {selected?.id === meeting.id && detail}
                          </li>
                        ))}
                      </ul>
                    ) : <p className="meeting-empty">{filter.trim() ? "没有匹配的会议" : view === "invitations" ? "暂无待回复邀请" : "暂无会议"}</p>}
                  </>}
                </div>
                {view === "day" && (
                  <footer className="meeting-agenda-footer">
                    <button ref={dayCreateButton} type="button" className="meeting-control meeting-day-create" onClick={() => createOnSelectedDay()}>
                      <Plus size={15} aria-hidden="true" />在 {formatDay(selectedDay)} 新建会议
                    </button>
                  </footer>
                )}
              </>}
            </aside>
          </div>
          {feedback && (
            <div className="meeting-feedback">
              <span role="status">{feedback.message}</span>
              {feedback.undo && <button type="button" onClick={undoLastChange}>撤销</button>}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface MeetingDetailsProps {
  meeting: Meeting;
  onEdit: () => void;
  onDelete: () => void;
  onReply: (reply: Exclude<MeetingReply, "pending">) => void;
}

function MeetingDetails({ meeting, onEdit, onDelete, onReply }: MeetingDetailsProps) {
  const video = getMeetingVideo(meeting.videoUrl);
  return (
    <article className="meeting-details meeting-swap" aria-label="会议详情">
      <div className="meeting-detail-top">
        <span className="meeting-detail-team" data-team={meeting.team}><i aria-hidden="true" />{meetingTeams[meeting.team]}</span>
        {meeting.reply && <span className="meeting-reply-state">{meetingReplies[meeting.reply]}</span>}
      </div>
      <h3>{meeting.title}</h3>
      <dl>
        <div><dt><Clock3 size={14} aria-hidden="true" /><span className="sr-meeting-label">时间</span></dt><dd>{meetingDateAndTime(meeting)}</dd></div>
        {meeting.room && <div><dt><MapPin size={14} aria-hidden="true" /><span className="sr-meeting-label">地点</span></dt><dd>{meeting.room}</dd></div>}
        {video && <div>
          <dt><Video size={14} aria-hidden="true" /><span className="sr-meeting-label">视频会议</span></dt>
          <dd><a className="meeting-video-link" href={video.url} target="_blank" rel="noopener noreferrer">打开 {video.label} 链接</a></dd>
        </div>}
        {meeting.attendees && <div><dt><UsersRound size={14} aria-hidden="true" /><span className="sr-meeting-label">与会人</span></dt><dd>{meeting.attendees}</dd></div>}
      </dl>
      {meeting.notes && <p className="meeting-notes">{meeting.notes}</p>}
      {meeting.reply && (
        <div className="meeting-reply" role="group" aria-label="回复邀请">
          {(["accepted", "tentative", "declined"] as const).map(reply => (
            <button type="button" key={reply} className="meeting-control" aria-pressed={meeting.reply === reply} onClick={() => onReply(reply)}>
              {meetingReplies[reply]}
            </button>
          ))}
        </div>
      )}
      <div className="meeting-detail-actions">
        <button type="button" className="meeting-control" onClick={onEdit}>编辑</button>
        <button type="button" className="meeting-control meeting-delete" onClick={onDelete}>删除</button>
      </div>
    </article>
  );
}
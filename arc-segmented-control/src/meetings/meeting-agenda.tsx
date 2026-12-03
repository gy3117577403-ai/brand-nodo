import type { ReactNode } from "react";
import { ChevronRight, FileText, MapPin, Package, Plus, Ruler, Timer, Video } from "lucide-react";
import {
  allDayDates, durationLabel, formatDay, formatWeekday, getMeetingVideo, meetingDayAvailability,
  meetingWorkday, minuteLabel, timedMeetingOnDay, type Meeting, type MeetingInterval,
} from "./meeting-data";

const availabilityTicks = [9 * 60, 12 * 60, 15 * 60, 18 * 60];
const teamIcons = { sales: FileText, engineering: Ruler, purchasing: Package };

interface MeetingDayAgendaProps {
  day: string;
  today: string;
  meetings: Meeting[];
  availability: ReturnType<typeof meetingDayAvailability>;
  selectedId?: string;
  filtered: boolean;
  onSelect: (id: string) => void;
  onReserve: (slot: MeetingInterval) => void;
  detail: ReactNode;
}

type AgendaEntry = (MeetingInterval & { type: "meeting"; meeting: Meeting })
  | (MeetingInterval & { type: "free" });

export function MeetingDayAgenda({
  day, today, meetings, availability, selectedId, filtered, onSelect, onReserve, detail,
}: MeetingDayAgendaProps) {
  const allDay = meetings.filter(meeting => meeting.allDay);
  const timeline: AgendaEntry[] = availability.free.filter(slot => slot.end - slot.start >= 45)
    .map(slot => ({ ...slot, type: "free" }));
  for (const meeting of meetings) {
    const slot = timedMeetingOnDay(meeting, day);
    if (slot) timeline.push({ ...slot, type: "meeting", meeting });
  }
  timeline.sort((a, b) => a.start - b.start);
  const period = meetingWorkday.end - meetingWorkday.start;

  return (
    <>
      <header className="meeting-day-overview">
        <div className="meeting-day-title">
          <div>
            <p>{formatWeekday(day)}</p>
            <h3>{formatDay(day)}</h3>
          </div>
          {day === today && <span className="meeting-today-mark">今天</span>}
        </div>
        <dl className="meeting-day-metrics" aria-label="当天日程统计" title="时长按 09:00–18:00 内全部有时段的日程计算">
          <div><dt>日程</dt><dd>{availability.count}<small> 条</small></dd></div>
          <div><dt>已占用</dt><dd aria-label={durationLabel(availability.booked)}>{durationLabel(availability.booked, true)}</dd></div>
          <div><dt>可安排</dt><dd aria-label={durationLabel(availability.available)}>{durationLabel(availability.available, true)}</dd></div>
        </dl>
        <div className="meeting-availability" role="img" aria-label={"09:00–18:00 忙闲分布，已占用 " + durationLabel(availability.booked)}>
          <div className="meeting-availability-track" aria-hidden="true">
            {availability.busy.map(slot => (
              <span key={slot.start} style={{
                insetInlineStart: ((slot.start - meetingWorkday.start) / period * 100) + "%",
                width: ((slot.end - slot.start) / period * 100) + "%",
              }} />
            ))}
          </div>
          <div className="meeting-availability-ticks" aria-hidden="true">
            {availabilityTicks.map(tick => <span key={tick}>{minuteLabel(tick)}</span>)}
          </div>
        </div>
      </header>

      {allDay.length > 0 && (
        <section className="meeting-agenda-section" aria-label="全天日程">
          <h4>全天</h4>
          <ul className="meeting-list" aria-label="全天会议">
            {allDay.map(meeting => (
              <li key={meeting.id}>
                <button type="button" className="meeting-row meeting-all-day-row" data-team={meeting.team}
                  aria-pressed={meeting.id === selectedId} onClick={() => onSelect(meeting.id)}>
                  <span className="meeting-entry-icon"><MeetingKindIcon meeting={meeting} /></span>
                  <span><strong>{meeting.title}</strong><small>{allDayDates(meeting)}</small></span>
                  <ChevronRight size={13} aria-hidden="true" />
                </button>
                {meeting.id === selectedId && detail}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="meeting-agenda-section" aria-label="分时日程">
        <h4>分时日程</h4>
        {filtered && meetings.length === 0 && <p className="meeting-empty">没有匹配的会议</p>}
        <ul className="meeting-list meeting-timeline" aria-label="当天会议">
          {timeline.map(item => {
            if (item.type === "free") {
              return (
                <li className="meeting-free-slot" key={"free-" + item.start}>
                  <div><span>可安排</span><strong>{minuteLabel(item.start)}–{minuteLabel(item.end)}</strong></div>
                  <button className="meeting-control" type="button" onClick={() => onReserve(item)}
                    aria-label={"留作专注 " + minuteLabel(item.start) + " 至 " + minuteLabel(item.end)}>
                    <Plus size={12} aria-hidden="true" />留作专注
                  </button>
                </li>
              );
            }
            const { meeting } = item;
            return (
              <li key={meeting.id}>
                <TimedMeetingRow meeting={meeting} slot={item} active={meeting.id === selectedId} onSelect={() => onSelect(meeting.id)} />
                {meeting.id === selectedId && detail}
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}

function MeetingKindIcon({ meeting }: { meeting: Meeting }) {
  const Icon = meeting.kind === "focus" ? Timer : teamIcons[meeting.team];
  return <Icon size={14} strokeWidth={1.7} aria-hidden="true" />;
}

function TimedMeetingRow({ meeting, slot, active, onSelect }: {
  meeting: Meeting;
  slot: MeetingInterval;
  active: boolean;
  onSelect: () => void;
}) {
  const video = getMeetingVideo(meeting.videoUrl);
  return (
    <button type="button" className="meeting-row meeting-timed-row" data-team={meeting.team} aria-pressed={active} onClick={onSelect}>
      <span className="meeting-agenda-time"><strong>{minuteLabel(slot.start)}</strong><small>{durationLabel(slot.end - slot.start, true)}</small></span>
      <span className="meeting-entry-info">
        <span className="meeting-entry-title"><MeetingKindIcon meeting={meeting} /><strong>{meeting.title}</strong></span>
        {video
          ? <small><Video size={12} aria-hidden="true" />{video.label}</small>
          : meeting.room && <small><MapPin size={12} aria-hidden="true" />{meeting.room}</small>}
      </span>
      <ChevronRight size={13} aria-hidden="true" />
    </button>
  );
}
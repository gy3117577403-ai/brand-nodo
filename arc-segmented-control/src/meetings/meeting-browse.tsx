import { CalendarDays, ChevronRight } from "lucide-react";
import { MeetingReplyButtons } from "./meeting-detail";
import {
  formatDay, formatWeekday, meetingDateAndTime, meetingReplies, meetingTeams,
  type Meeting, type MeetingReply,
} from "./meeting-data";

export type MeetingView = "month" | "upcoming" | "invitations";
export const meetingViews: Record<MeetingView, string> = {
  month: "月历", upcoming: "近期", invitations: "来邀",
};

interface MeetingBrowseProps {
  view: Exclude<MeetingView, "month">;
  meetings: Meeting[];
  today: string;
  selectedId: string | null;
  pending: number;
  onSelect: (meeting: Meeting, trigger: HTMLButtonElement) => void;
  onOpenCalendar: (meeting: Meeting) => void;
  onReply: (meeting: Meeting, reply: Exclude<MeetingReply, "pending">) => void;
}

export function MeetingBrowse({ view, meetings, today, selectedId, pending, onSelect, onOpenCalendar, onReply }: MeetingBrowseProps) {
  const upcoming = view === "upcoming";
  const groups = new Map<string, Meeting[]>();
  for (const meeting of meetings) {
    const date = meeting.start.slice(0, 10);
    const group = upcoming ? (date < today ? today : date) : (meeting.reply === "pending" ? "待回复" : "已回复");
    const items = groups.get(group);
    if (items) items.push(meeting);
    else groups.set(group, [meeting]);
  }
  const orderedGroups = upcoming ? [...groups.keys()] : ["待回复", "已回复"].filter(group => groups.has(group));

  return (
    <section className="meeting-browse meeting-swap" aria-label={upcoming ? "近期会议" : "会议邀请"}>
      <header className="meeting-browse-header">
        <h3>{upcoming ? "未来 30 天" : "会议邀请"}</h3>
        <p>{upcoming ? meetings.length + " 场会议" : pending + " 场待回复"}</p>
      </header>
      {meetings.length === 0 && <p className="meeting-empty">{upcoming ? "没有符合当前筛选的会议" : "没有符合当前筛选的邀请"}</p>}
      {orderedGroups.map(group => (
        <section className="meeting-browse-group" key={group}
          aria-label={upcoming ? formatDay(group) : group}>
          <h4>{upcoming
            ? <>{formatDay(group)} <small>{group === today ? "今天" : formatWeekday(group)}</small></>
            : group}</h4>
          <ul className="meeting-list">
            {groups.get(group)?.map(meeting => (
              <li className="meeting-browse-item" key={meeting.id}>
                <button type="button" className="meeting-row" data-team={meeting.team} data-meeting-id={meeting.id}
                  aria-pressed={selectedId === meeting.id} onClick={event => onSelect(meeting, event.currentTarget)}>
                  <i aria-hidden="true" />
                  <span>
                    <strong>{meeting.title}</strong>
                    <small>{meetingDateAndTime(meeting)} · {meetingTeams[meeting.team]}{meeting.room && " · " + meeting.room}</small>
                  </span>
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
                {!upcoming && <div className="meeting-invite-actions">
                  {meeting.reply && <span className="meeting-reply-state">{meetingReplies[meeting.reply]}</span>}
                  <MeetingReplyButtons meeting={meeting} onReply={reply => onReply(meeting, reply)} />
                  <button type="button" className="meeting-control" onClick={() => onOpenCalendar(meeting)}>
                    <CalendarDays size={13} aria-hidden="true" />在月历查看
                  </button>
                </div>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}

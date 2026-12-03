import { useState, type FormEvent } from "react";
import { CalendarDays, Check, Video, X } from "lucide-react";
import { Avatar } from "../arc/avatar/avatar";
import {
  formatDay, formatWeekday, getMeetingVideo, meetingTeams, minuteLabel, offsetDay,
  type Meeting, type MeetingInterval, type MeetingTeam,
} from "./meeting-data";

export interface MeetingEditorRequest {
  meeting?: Meeting;
  day: string;
  through?: string;
  timing?: MeetingInterval;
  team?: MeetingTeam;
}

interface MeetingEditorProps {
  request: MeetingEditorRequest;
  people: readonly string[];
  onCancel: () => void;
  onSave: (meeting: Meeting) => void;
}

function guestNames(value: string) {
  return Array.from(new Set(value.split(/[、,，;；\n]+/).map(name => name.trim()).filter(Boolean)));
}

export function MeetingEditor({ request, people, onCancel, onSave }: MeetingEditorProps) {
  const meeting = request.meeting;
  const kind = meeting?.kind ?? (request.timing ? "focus" : undefined);
  const [allDay, setAllDay] = useState(meeting?.allDay ?? Boolean(request.through));
  const [error, setError] = useState("");
  const [startDay, setStartDay] = useState(meeting?.start.slice(0, 10) ?? request.day);
  const [endDay, setEndDay] = useState(() => {
    if (!meeting) return request.through ?? request.day;
    return meeting.allDay ? offsetDay(meeting.end, -1) : meeting.end.slice(0, 10);
  });
  const [startTime, setStartTime] = useState(meeting?.start.slice(11) || (request.timing ? minuteLabel(request.timing.start) : "09:00"));
  const [endTime, setEndTime] = useState(meeting?.end.slice(11) || (request.timing ? minuteLabel(request.timing.end) : "09:45"));
  const [attendees, setAttendees] = useState(meeting?.attendees ?? "");
  const [videoEnabled, setVideoEnabled] = useState(Boolean(meeting?.videoUrl));
  const [videoUrl, setVideoUrl] = useState(meeting?.videoUrl ?? "");
  const confirmedGuests = guestNames(attendees);
  const video = videoEnabled ? getMeetingVideo(videoUrl.trim()) : null;
  const heading = meeting ? "编辑会议" : kind === "focus" ? "留作专注" : "新建会议";

  function changeStartDay(day: string) {
    if (day && (endDay === startDay || endDay < day)) setEndDay(day);
    setStartDay(day);
  }

  function toggleGuest(name: string) {
    const next = confirmedGuests.includes(name)
      ? confirmedGuests.filter(guest => guest !== name)
      : [...confirmedGuests, name];
    setAttendees(next.join("、"));
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const read = (key: string) => String(fields.get(key) ?? "").trim();
    const title = read("title");
    const start = allDay ? startDay : startDay + "T" + startTime;
    const end = allDay ? offsetDay(endDay, 1) : endDay + "T" + endTime;
    if (!title || end <= start) {
      setError(!title ? "请输入会议名称。" : "结束时间须晚于开始时间。");
      return;
    }
    if (videoEnabled && !video) {
      setError("请填写有效的 HTTP 或 HTTPS 会议链接。");
      return;
    }
    onSave({
      id: meeting?.id ?? crypto.randomUUID(),
      title,
      team: read("team") as MeetingTeam,
      start,
      end,
      allDay,
      room: read("room"),
      attendees: confirmedGuests.join("、"),
      notes: read("notes"),
      reply: meeting?.reply,
      videoUrl: video?.url,
      kind,
    });
  }

  return (
    <form className="meeting-editor meeting-swap" onSubmit={save} onChange={() => error && setError("")}>
      <header className="meeting-editor-heading">
        <h3>{heading}</h3>
        <button className="meeting-editor-close" type="button" aria-label="关闭编辑" onClick={onCancel}>
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <div className="meeting-editor-fields">
        <label className="meeting-form-title">会议名称
          <input name="title" required maxLength={64} defaultValue={meeting?.title ?? (kind === "focus" ? "专注时段" : "")}
            placeholder="输入会议名称" autoFocus />
        </label>
        <fieldset className="meeting-editor-dates">
          <legend><CalendarDays size={14} aria-hidden="true" />{startDay ? formatDay(startDay) + " · " + formatWeekday(startDay) : "会议日期"}</legend>
          <label className="meeting-checkbox">
            <input type="checkbox" checked={allDay} onChange={event => setAllDay(event.target.checked)} />全天会议
          </label>
          <div className="meeting-editor-pair">
            <label>开始
              <input type="date" aria-label="开始日期" required value={startDay} onInput={event => changeStartDay(event.currentTarget.value)} />
              {!allDay && <input type="time" aria-label="开始时间" required value={startTime} onInput={event => setStartTime(event.currentTarget.value)} />}
            </label>
            <label>结束
              <input type="date" aria-label="结束日期" required min={startDay || undefined} value={endDay} onInput={event => setEndDay(event.currentTarget.value)} />
              {!allDay && <input type="time" aria-label="结束时间" required value={endTime} onInput={event => setEndTime(event.currentTarget.value)} />}
            </label>
          </div>
        </fieldset>
        <label>地点<input name="room" maxLength={120} defaultValue={meeting?.room} placeholder="会议室或地址" /></label>
        <div className="meeting-editor-video">
          <label className="meeting-checkbox">
            <input type="checkbox" checked={videoEnabled} onChange={event => setVideoEnabled(event.target.checked)} />
            <Video size={14} aria-hidden="true" />添加视频会议链接
          </label>
          {videoEnabled && <label>视频会议链接
            <input type="url" required maxLength={800} value={videoUrl} onChange={event => setVideoUrl(event.target.value)} placeholder="粘贴已有会议链接" />
          </label>}
        </div>
        <fieldset className="meeting-editor-guests">
          <legend>与会人</legend>
          <div className="meeting-guest-options" role="group" aria-label="选择与会人">
            {people.map(name => {
              const active = confirmedGuests.includes(name);
              return (
                <button key={name} type="button" aria-pressed={active} onClick={() => toggleGuest(name)}>
                  <Avatar name={name} size="sm" className="meeting-guest-avatar" aria-hidden="true" />
                  <span>{name}</span>{active && <Check size={11} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          <input type="text" aria-label="与会人名单" maxLength={200} value={attendees} onChange={event => setAttendees(event.target.value)}
            placeholder="可输入其他姓名，用顿号分隔" />
        </fieldset>
        <label>所属日历
          <select name="team" defaultValue={meeting?.team ?? request.team ?? "sales"}>
            {Object.entries(meetingTeams).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>备注<textarea name="notes" rows={2} maxLength={300} defaultValue={meeting?.notes} /></label>
      </div>
      <footer className="meeting-editor-footer">
        {error && <p className="meeting-error" role="alert">{error}</p>}
        <div className="meeting-editor-actions">
          <button className="meeting-control" type="button" onClick={onCancel}>取消</button>
          <button className="meeting-control meeting-primary" type="submit">{kind === "focus" ? "保存专注时段" : "保存会议"}</button>
        </div>
      </footer>
    </form>
  );
}
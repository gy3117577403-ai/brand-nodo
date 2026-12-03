import { useState, type FormEvent } from "react";
import { meetingTeams, offsetDay, type Meeting, type MeetingTeam } from "./meeting-data";

export interface MeetingEditorRequest {
  meeting?: Meeting;
  day: string;
  through?: string;
}

interface MeetingEditorProps {
  request: MeetingEditorRequest;
  onCancel: () => void;
  onSave: (meeting: Meeting) => void;
}

export function MeetingEditor({ request, onCancel, onSave }: MeetingEditorProps) {
  const meeting = request.meeting;
  const [allDay, setAllDay] = useState(meeting?.allDay ?? Boolean(request.through));
  const [error, setError] = useState("");
  const startDay = meeting?.start.slice(0, 10) ?? request.day;
  const endDay = meeting
    ? meeting.allDay ? offsetDay(meeting.end, -1) : meeting.end.slice(0, 10)
    : request.through ?? request.day;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const read = (key: string) => String(fields.get(key) ?? "").trim();
    const title = read("title");
    const start = allDay ? read("startDay") : read("startDay") + "T" + read("startTime");
    const end = allDay ? offsetDay(read("endDay"), 1) : read("endDay") + "T" + read("endTime");
    if (!title || end <= start) {
      setError(!title ? "请输入会议名称。" : "结束时间须晚于开始时间。");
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
      attendees: read("attendees"),
      notes: read("notes"),
      reply: meeting?.reply,
    });
  }

  return (
    <form className="meeting-editor meeting-swap" onSubmit={save}>
      <h3>{meeting ? "编辑会议" : "新建会议"}</h3>
      <label>会议名称<input name="title" required maxLength={64} defaultValue={meeting?.title} autoFocus /></label>
      <div className="meeting-editor-pair">
        <label>所属团队
          <select name="team" defaultValue={meeting?.team ?? "sales"}>
            {Object.entries(meetingTeams).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="meeting-checkbox"><input type="checkbox" checked={allDay} onChange={event => setAllDay(event.target.checked)} />全天会议</label>
      </div>
      <fieldset className="meeting-editor-pair">
        <legend>开始</legend>
        <input type="date" name="startDay" aria-label="开始日期" required defaultValue={startDay} />
        {!allDay && <input type="time" name="startTime" aria-label="开始时间" required defaultValue={meeting?.start.slice(11) || "09:00"} />}
      </fieldset>
      <fieldset className="meeting-editor-pair">
        <legend>结束</legend>
        <input type="date" name="endDay" aria-label="结束日期" required defaultValue={endDay} />
        {!allDay && <input type="time" name="endTime" aria-label="结束时间" required defaultValue={meeting?.end.slice(11) || "09:45"} />}
      </fieldset>
      <label>地点<input name="room" maxLength={40} defaultValue={meeting?.room} /></label>
      <label>与会人<input name="attendees" maxLength={100} defaultValue={meeting?.attendees} /></label>
      <label>备注<textarea name="notes" rows={2} maxLength={300} defaultValue={meeting?.notes} /></label>
      {error && <p className="meeting-error" role="alert">{error}</p>}
      <div className="meeting-editor-actions">
        <button className="meeting-control" type="button" onClick={onCancel}>取消</button>
        <button className="meeting-control meeting-primary" type="submit">保存会议</button>
      </div>
    </form>
  );
}
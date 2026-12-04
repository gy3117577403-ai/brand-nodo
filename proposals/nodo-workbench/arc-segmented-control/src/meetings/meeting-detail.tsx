import { useState } from "react";
import { ArrowLeft, Clock3, Copy, MapPin, Pencil, Trash2, UsersRound, Video } from "lucide-react";
import {
  durationLabel, getMeetingVideo, meetingDateAndTime, meetingReplies, meetingReplyOptions,
  meetingTeamIds, meetingTeams, type Meeting, type MeetingReply, type MeetingTeam,
} from "./meeting-data";

type Reply = Exclude<MeetingReply, "pending">;

interface MeetingDetailsProps {
  meeting: Meeting;
  returnLabel: string;
  onBack: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onTeamChange: (team: MeetingTeam) => void;
  onReply: (reply: Reply) => void;
}

export function MeetingReplyButtons({ meeting, onReply }: { meeting: Meeting; onReply: (reply: Reply) => void }) {
  return (
    <div className="meeting-reply" role="group" aria-label="回复邀请">
      {meetingReplyOptions.map(reply => (
        <button type="button" key={reply} className="meeting-control" aria-pressed={meeting.reply === reply} onClick={() => onReply(reply)}>
          {meetingReplies[reply]}
        </button>
      ))}
    </div>
  );
}

export function MeetingDetails({
  meeting, returnLabel, onBack, onEdit, onDelete, onTeamChange, onReply,
}: MeetingDetailsProps) {
  const video = getMeetingVideo(meeting.videoUrl);
  const [copyMessage, setCopyMessage] = useState("");
  const duration = meeting.allDay ? "" : durationLabel(Math.round((Date.parse(meeting.end) - Date.parse(meeting.start)) / 60000));

  async function copyLink() {
    if (!video) return;
    try {
      await navigator.clipboard.writeText(video.url);
      setCopyMessage("链接已复制");
    } catch {
      setCopyMessage("复制未成功，可从链接菜单复制地址。");
    }
  }

  return (
    <>
      <header className="meeting-detail-header">
        <button type="button" className="meeting-control meeting-detail-back" onClick={onBack}>
          <ArrowLeft size={14} aria-hidden="true" />{returnLabel}
        </button>
        <button type="button" className="meeting-control meeting-delete" aria-label="删除会议" onClick={onDelete}>
          <Trash2 size={14} aria-hidden="true" />
        </button>
      </header>
      <div className="meeting-schedule-scroll">
        <article className="meeting-details meeting-swap" aria-label="会议详情">
          <div className="meeting-detail-top">
            <span className="meeting-detail-team" data-team={meeting.team}><i aria-hidden="true" />{meetingTeams[meeting.team]}</span>
            {meeting.reply && <span className="meeting-reply-state">{meetingReplies[meeting.reply]}</span>}
          </div>
          <h3 key={meeting.id}>{meeting.title}</h3>
          <dl>
            <div>
              <dt><Clock3 size={14} aria-hidden="true" /><span className="sr-meeting-label">时间</span></dt>
              <dd>{meetingDateAndTime(meeting)}{duration && <small>{duration}</small>}</dd>
            </div>
            {meeting.room && <div>
              <dt><MapPin size={14} aria-hidden="true" /><span className="sr-meeting-label">地点</span></dt>
              <dd>{meeting.room}</dd>
            </div>}
            {video && <div>
              <dt><Video size={14} aria-hidden="true" /><span className="sr-meeting-label">视频会议</span></dt>
              <dd>
                <a className="meeting-video-link" href={video.url} target="_blank" rel="noopener noreferrer">{video.label}</a>
                <button className="meeting-control meeting-copy-link" type="button" onClick={copyLink}>
                  <Copy size={12} aria-hidden="true" />复制链接
                </button>
                <small role="status">{copyMessage}</small>
              </dd>
            </div>}
            {meeting.attendees && <div>
              <dt><UsersRound size={14} aria-hidden="true" /><span className="sr-meeting-label">与会人</span></dt>
              <dd>{meeting.attendees}</dd>
            </div>}
          </dl>
          {meeting.notes && <p className="meeting-notes">{meeting.notes}</p>}
          {meeting.reply && <MeetingReplyButtons meeting={meeting} onReply={onReply} />}
        </article>
      </div>
      <footer className="meeting-agenda-footer meeting-detail-footer">
        <label>
          <span>所属日历</span>
          <select value={meeting.team} onChange={event => onTeamChange(event.target.value as MeetingTeam)}>
            {meetingTeamIds.map(team => <option key={team} value={team}>{meetingTeams[team]}</option>)}
          </select>
        </label>
        <button type="button" className="meeting-control" onClick={onEdit}>
          <Pencil size={13} aria-hidden="true" />编辑
        </button>
      </footer>
    </>
  );
}

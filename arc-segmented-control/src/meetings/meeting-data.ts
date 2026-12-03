export const meetingTeams = {
  sales: "销售",
  engineering: "技术",
  purchasing: "采购",
} as const;

export const meetingReplies = {
  pending: "待回复",
  accepted: "出席",
  tentative: "待定",
  declined: "谢绝",
} as const;

export type MeetingTeam = keyof typeof meetingTeams;
export type MeetingReply = keyof typeof meetingReplies;

export interface Meeting {
  id: string;
  title: string;
  team: MeetingTeam;
  start: string;
  end: string;
  allDay: boolean;
  room: string;
  attendees: string;
  notes: string;
  reply?: MeetingReply;
}

const meetingDateFormat = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" });
const meetingWeekdayFormat = new Intl.DateTimeFormat("zh-CN", { weekday: "long" });

export function localDay(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function offsetDay(day: string, offset: number) {
  const date = new Date(day + "T12:00:00");
  date.setDate(date.getDate() + offset);
  return localDay(date);
}

export function formatDay(day: string) {
  return meetingDateFormat.format(new Date(day + "T12:00:00"));
}

export function formatWeekday(day: string) {
  return meetingWeekdayFormat.format(new Date(day + "T12:00:00"));
}

export function overlapsDays(meeting: Meeting, from: string, through: string) {
  const start = meeting.allDay ? meeting.start + "T00:00" : meeting.start;
  const end = meeting.allDay ? meeting.end + "T00:00" : meeting.end;
  return start < offsetDay(through, 1) + "T00:00" && end > from + "T00:00";
}

export function meetingTime(meeting: Meeting) {
  if (meeting.allDay) return "全天";
  return meeting.start.slice(11, 16) + "–" + meeting.end.slice(11, 16);
}

export function meetingDateAndTime(meeting: Meeting) {
  const startDay = meeting.start.slice(0, 10);
  const endDay = meeting.allDay ? offsetDay(meeting.end, -1) : meeting.end.slice(0, 10);
  if (startDay === endDay) return formatDay(startDay) + " · " + meetingTime(meeting);
  if (meeting.allDay) return formatDay(startDay) + " – " + formatDay(endDay) + " · 全天";
  return formatDay(startDay) + " " + meeting.start.slice(11, 16)
    + " – " + formatDay(endDay) + " " + meeting.end.slice(11, 16);
}

function sampleMeetings(today: string, owner: string): Meeting[] {
  const timed = (offset: number, time: string) => offsetDay(today, offset) + "T" + time;
  return [
    {
      id: "ae202-review",
      title: "AE-202 报价评审",
      team: "sales",
      start: timed(0, "09:30"),
      end: timed(0, "10:00"),
      allDay: false,
      room: "会议室 2A",
      attendees: owner + "、周临、沈清",
      notes: "核对 AE-202 对客报价 V2、交付周期和需向客户确认的事项。",
    },
    {
      id: "cabinet-drawing",
      title: "柜体图纸会审",
      team: "engineering",
      start: timed(0, "14:00"),
      end: timed(0, "14:45"),
      allDay: false,
      room: "技术会议室",
      attendees: "周临、" + owner,
      notes: "确认柜体进线方向、安装空间和现场尺寸。",
      reply: "pending",
    },
    {
      id: "supply-check",
      title: "采购交期协调",
      team: "purchasing",
      start: timed(0, "16:00"),
      end: timed(0, "16:30"),
      allDay: false,
      room: "会议室 2A",
      attendees: "许衡、沈清",
      notes: "确认短缺器件的到货日期及备选方案。",
    },
    {
      id: "sales-handoff",
      title: "项目交接同步",
      team: "sales",
      start: timed(1, "10:00"),
      end: timed(1, "10:30"),
      allDay: false,
      room: "会议室 2A",
      attendees: owner + "、周临",
      notes: "交接报价、现场资料和下一步责任人。",
    },
    {
      id: "planning-days",
      title: "产前联合排期",
      team: "engineering",
      start: offsetDay(today, 4),
      end: offsetDay(today, 6),
      allDay: true,
      room: "项目现场",
      attendees: "周临、许衡",
      notes: "跨部门确认组装、检验和交付窗口。",
    },
    {
      id: "incoming-review",
      title: "到货计划复核",
      team: "purchasing",
      start: timed(11, "11:00"),
      end: timed(11, "11:30"),
      allDay: false,
      room: "采购会议室",
      attendees: "许衡、" + owner,
      notes: "复核关键器件和机柜的到货节点。",
      reply: "pending",
    },
  ];
}

function isMeeting(value: unknown): value is Meeting {
  if (!value || typeof value !== "object") return false;
  const meeting = value as Partial<Meeting>;
  const datePattern = meeting.allDay ? /^\d{4}-\d{2}-\d{2}$/ : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
  return typeof meeting.id === "string"
    && typeof meeting.title === "string"
    && typeof meeting.team === "string" && Object.hasOwn(meetingTeams, meeting.team)
    && typeof meeting.allDay === "boolean"
    && typeof meeting.start === "string" && datePattern.test(meeting.start)
    && typeof meeting.end === "string" && datePattern.test(meeting.end) && meeting.end > meeting.start
    && typeof meeting.attendees === "string"
    && typeof meeting.notes === "string"
    && typeof meeting.room === "string"
    && (meeting.reply === undefined || Object.hasOwn(meetingReplies, meeting.reply));
}

export function loadMeetings(key: string, today: string, owner: string): Meeting[] {
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null) {
      const records: unknown = JSON.parse(saved);
      if (Array.isArray(records) && records.every(isMeeting)) return records;
    }
  } catch {
    // Use sample data when browser storage is unavailable or invalid.
  }
  return sampleMeetings(today, owner);
}
import { useRef, useState, type Ref } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ChevronDown, CircleHelp, ListFilter, PanelRight, Settings2, X } from "lucide-react";
import { meetingTeamIds, meetingTeams, type MeetingTeam } from "./meeting-data";

export type MeetingPopover = "filters" | "settings" | "shortcuts" | null;
export interface MeetingPreferences {
  showWeekends: boolean;
  startOnMonday: boolean;
}

const defaultPreferences: MeetingPreferences = { showWeekends: true, startOnMonday: true };

export function loadMeetingPreferences(key: string): MeetingPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof saved?.showWeekends === "boolean" && typeof saved.startOnMonday === "boolean") return saved;
  } catch {
    // Calendar preferences are optional when browser storage is unavailable.
  }
  return defaultPreferences;
}

interface MeetingCalendarFiltersProps {
  open: boolean;
  disabled: boolean;
  onOpenChange: (open: boolean) => void;
  activeTeams: readonly MeetingTeam[];
  teamCounts: Record<MeetingTeam, number>;
  onTeamsChange: (teams: readonly MeetingTeam[]) => void;
  people: readonly string[];
  person: string;
  onPersonChange: (person: string) => void;
}

export function MeetingCalendarFilters({
  open, disabled, onOpenChange, activeTeams, teamCounts, onTeamsChange, people, person, onPersonChange,
}: MeetingCalendarFiltersProps) {
  const [query, setQuery] = useState("");
  const personSearch = useRef<HTMLInputElement>(null);
  const visiblePeople = people.filter(name => name.toLocaleLowerCase("zh-CN").includes(query.trim().toLocaleLowerCase("zh-CN")));
  const filtered = activeTeams.length !== meetingTeamIds.length || Boolean(person);

  return (
    <Popover.Root open={open} onOpenChange={next => {
      if (!next) setQuery("");
      onOpenChange(next);
    }}>
      <Popover.Trigger asChild>
        <button className="meeting-control meeting-toolbar-filter" type="button" disabled={disabled}
          data-filtered={filtered || undefined} aria-label="日历筛选" title="日历筛选">
          <ListFilter size={15} aria-hidden="true" /><span>日历</span><ChevronDown size={11} aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Content className="meeting-popover meeting-swap" align="end" sideOffset={7} collisionPadding={16}
        aria-label="日历筛选" onOpenAutoFocus={event => {
          event.preventDefault();
          personSearch.current?.focus();
        }}>
        <header className="meeting-popover-heading">
          <h3>日历筛选</h3>
          {filtered && <button type="button" className="meeting-control" onClick={() => {
            onTeamsChange(meetingTeamIds);
            onPersonChange("");
          }}>重置</button>}
        </header>
        <div className="meeting-popover-section" role="group" aria-label="团队日历">
          <h4>团队日历</h4>
          {meetingTeamIds.map(team => {
            const active = activeTeams.includes(team);
            return (
              <div className="meeting-filter-line" key={team}>
                <button type="button" className="meeting-filter" data-team={team} aria-pressed={active}
                  onClick={() => onTeamsChange(active ? activeTeams.filter(id => id !== team) : [...activeTeams, team])}>
                  <i aria-hidden="true" />{meetingTeams[team]}<span aria-label={teamCounts[team] + " 场本月会议"}>{teamCounts[team]}</span>
                </button>
                <button className="meeting-control meeting-only-filter" type="button" aria-label={"只看" + meetingTeams[team]}
                  onClick={() => onTeamsChange([team])}>只看</button>
              </div>
            );
          })}
        </div>
        <div className="meeting-popover-section" role="group" aria-label="按与会人查看">
          <h4>按与会人查看</h4>
          <input ref={personSearch} className="meeting-popover-search" type="search" aria-label="查找同事"
            value={query} onChange={event => setQuery(event.target.value)} placeholder="查找同事" />
          <div className="meeting-people-options">
            <button type="button" className="meeting-control" aria-pressed={!person} onClick={() => onPersonChange("")}>所有人</button>
            {visiblePeople.map(name => (
              <button key={name} type="button" className="meeting-control" aria-pressed={name === person}
                onClick={() => onPersonChange(name === person ? "" : name)}>{name}</button>
            ))}
          </div>
          {visiblePeople.length === 0 && <p className="meeting-empty">没有匹配的同事</p>}
        </div>
      </Popover.Content>
    </Popover.Root>
  );
}

const shortcuts = [
  ["方向键", "移动日期焦点"],
  ["Enter / 空格", "查看焦点日期"],
  ["Page Up / Down", "切换月份"],
  ["T", "回到今天"],
  ["N", "在选中日期新建"],
  ["/", "搜索会议"],
  ["Alt + 方向键", "移动焦点会议"],
  ["Delete / Backspace", "删除焦点会议，可撤销"],
  ["Ctrl / ⌘ + K", "搜索与会人"],
  ["Esc", "关闭当前操作"],
] as const;

export function MeetingCalendarSettings({ mode, onChange, preferences, onPreferencesChange }: {
  mode: MeetingPopover;
  onChange: (mode: MeetingPopover) => void;
  preferences: MeetingPreferences;
  onPreferencesChange: (preferences: MeetingPreferences) => void;
}) {
  const showHelp = mode === "shortcuts";
  const title = showHelp ? "键盘快捷键" : "日历显示";
  return (
    <Popover.Root open={mode === "settings" || showHelp} onOpenChange={open => onChange(open ? "settings" : null)}>
      <Popover.Trigger asChild>
        <button className="meeting-control meeting-icon-control" type="button" aria-label="日历设置" title="日历设置">
          <Settings2 size={15} aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Content className="meeting-popover meeting-swap" align="end" sideOffset={7} collisionPadding={16} aria-label={title}>
        <header className="meeting-popover-heading">
          <h3>{title}</h3>
          <Popover.Close asChild>
            <button className="meeting-control meeting-icon-control" type="button" aria-label="关闭设置"><X size={14} aria-hidden="true" /></button>
          </Popover.Close>
        </header>
        {showHelp ? (
          <dl className="meeting-shortcuts">
            {shortcuts.map(([keys, action]) => <div key={keys}><dt>{action}</dt><dd><kbd>{keys}</kbd></dd></div>)}
          </dl>
        ) : (
          <div className="meeting-popover-section meeting-display-options">
            <label className="meeting-checkbox">
              <input type="checkbox" checked={preferences.startOnMonday}
                onChange={event => onPreferencesChange({ ...preferences, startOnMonday: event.target.checked })} />一周从周一开始
            </label>
            <label className="meeting-checkbox">
              <input type="checkbox" checked={preferences.showWeekends}
                onChange={event => onPreferencesChange({ ...preferences, showWeekends: event.target.checked })} />显示周末
            </label>
            <button type="button" className="meeting-control" onClick={() => onChange("shortcuts")}>
              <CircleHelp size={14} aria-hidden="true" />键盘快捷键 <kbd>?</kbd>
            </button>
          </div>
        )}
      </Popover.Content>
    </Popover.Root>
  );
}

export function MeetingPanelToggle({ visible, disabled, onClick, ref }: {
  visible: boolean; disabled: boolean; onClick: () => void; ref: Ref<HTMLButtonElement>;
}) {
  const title = visible ? "收起日程" : "展开日程";
  return (
    <button ref={ref} type="button" className="meeting-control meeting-icon-control" disabled={disabled}
      aria-label={title} title={title} aria-expanded={visible} aria-controls="meeting-schedule" onClick={onClick}>
      <PanelRight size={15} aria-hidden="true" />
    </button>
  );
}

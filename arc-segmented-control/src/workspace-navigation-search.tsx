import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent } from "react";
import { CornerDownLeft, Pin, Search, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export interface NavigationSearchResult {
  key: string;
  label: string;
  action?: boolean;
  group: string;
  href: string;
  icon: LucideIcon;
}

const initials: Record<string, string> = {
  工作台:"gzt sy", 客户:"kh khgl", 数据看板:"sjkb bb", 价格库:"jgk", 物料总库:"wlzk wlk fjk ae",
  装配库:"zpk zp 标准配置库 bzpzk bpk", 三维装配规则:"swzpgz zpgzk zp 装配规则库", 选型基础库:"xxjck cp xlk", 柜体面价:"gtmj",
  包装价格:"bzjg", 运费单价:"yfdj", 单据模板:"djmb", 开票信息:"kpxx", 员工账号:"ygzh",
  权限管理:"qxgl", 客诉处理:"kscl zl", 销售报价:"xsbj dbj 报价 待报价", 发起报价:"fqbj xjbj",
  新建订单:"xjdd", 新建客户:"xjkh", 新建合同:"xjht", 新建商机:"xjsj", 新建客诉:"xjks",
  "3D 模型配置":"mxpz 3d mx", 技术任务:"jsrw", 订单管理:"ddgl", 项目列表:"xmlb",
  我的订单:"wddd", 技术报表:"jsbb", 全部任务:"qbrw", 可领取:"klq", 处理中:"clz", 已完成:"ywc"
};

function normalize(text: string) {
  return text.normalize("NFKC").toLocaleLowerCase();
}

export function WorkspaceNavigationSearch({ id, entries, recent, pinned, onPin, onClose, onNavigate }: {
  id: string;
  entries: NavigationSearchResult[];
  recent: string[];
  pinned: string[];
  onPin: (key: string) => void;
  onClose: () => void;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  const ordered = [...new Set([...recent, ...pinned, ...entries.map(entry => entry.key)])];
  const matches = terms.length ? entries.filter(entry => {
    const index = normalize([entry.label, entry.group, initials[entry.label], initials[entry.group]].join(" "));
    return terms.every(term => index.includes(term));
  }) : ordered.flatMap(key => entries.filter(entry => entry.key === key));
  const heading = (key: string) => terms.length ? "匹配功能" : recent.includes(key) ? "最近访问"
    : pinned.includes(key) ? "常用" : "全部功能";
  const activeIndex = Math.min(index, matches.length - 1);
  const listId = id + "-search-results";

  useLayoutEffect(() => {
    field.current?.focus({ preventScroll: true });
  }, []);

  function onSearchKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || matches.length === 0) return;
    if (event.key === "Enter") {
      event.preventDefault();
      const current = matches[activeIndex];
      if (event.ctrlKey || event.metaKey) {
        if (!current.action) onPin(current.key);
      } else results.current?.querySelectorAll("a")[activeIndex]?.click();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next = (activeIndex + step + matches.length) % matches.length;
    setIndex(next);
    results.current?.querySelectorAll("a")[next]?.scrollIntoView({ block: "nearest" });
  }

  return (
    <div className="workspace-nav-search">
      <div className="workspace-nav-search-field">
        <Search size={18} strokeWidth={1.7} aria-hidden="true" />
        <input
          ref={field}
          type="text"
          role="combobox"
          aria-label="搜索功能"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={activeIndex >= 0 ? listId + "-" + activeIndex : undefined}
          placeholder="搜索功能或拼音首字母"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={event => { setQuery(event.target.value); setIndex(0); }}
          onKeyDown={onSearchKeys}
        />
        <button type="button" aria-label="关闭搜索" className="workspace-nav-search-close" onClick={onClose}>
          <X size={17} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
      {matches.length === 0 && <p role="status" className="workspace-nav-search-empty">没有找到匹配的功能</p>}
      <ul id={listId} ref={results} role="listbox" aria-label="导航搜索结果" className="workspace-nav-search-results">
        {matches.map(({ key, href, label, group, action, icon: Icon }, resultIndex) => (
          <li key={key} role="presentation">
            {(!resultIndex || heading(matches[resultIndex-1].key) !== heading(key)) &&
              <div className="workspace-rail-caption" aria-hidden="true">{heading(key)}</div>}
            <div className="workspace-search-row">
            <a
              id={listId + "-" + resultIndex}
              href={href}
              data-rail-key={key}
              role="option"
              tabIndex={-1}
              aria-selected={resultIndex === activeIndex}
              className="workspace-nav-destination workspace-nav-search-result"
              onPointerMove={event => { if (event.pointerType === "mouse") setIndex(resultIndex); }}
              onClick={onNavigate}
            >
              <Icon size={16} strokeWidth={1.65} aria-hidden="true" />
              <span className="workspace-nav-result-name">{label}</span>
              <span className="workspace-nav-search-group">{group}</span>
              <CornerDownLeft size={13} strokeWidth={1.75} aria-hidden="true" className="workspace-nav-search-enter" />
            </a>
            {!action && <button type="button" className="workspace-search-pin" aria-pressed={pinned.includes(key)}
              title={pinned.includes(key) ? "从常用移除" : "固定到常用"}
              aria-label={(pinned.includes(key) ? "从常用移除" : "固定到常用") + label}
              onClick={() => onPin(key)}><Pin size={14} aria-hidden/></button>}
            </div>
          </li>
        ))}
      </ul>
      <div className="workspace-search-keys" aria-hidden="true"><span>↑ ↓ 选择</span><span>Enter 进入</span><span>Ctrl Enter 固定 / 移除</span><span>Esc 关闭</span></div>
    </div>
  );
}

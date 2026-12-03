import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { CornerDownLeft, Search, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useIsPresent } from "motion/react";

export interface NavigationSearchResult {
  label: string;
  description?: string;
  group: string;
  href: string;
  icon: LucideIcon;
  keywords?: string;
}

function normalize(text: string) {
  return text.normalize("NFKC").toLocaleLowerCase();
}

export function WorkspaceNavigationSearch({ id, entries, suggestions, onClose, onNavigate }: {
  id: string;
  entries: NavigationSearchResult[];
  suggestions: NavigationSearchResult[];
  onClose: () => void;
  onNavigate: () => void;
}) {
  const present = useIsPresent();
  const field = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  const matches = terms.length ? entries.filter(entry => {
    const searchable = normalize([entry.label, entry.description, entry.group, entry.keywords].join(" "));
    return terms.every(term => searchable.includes(term));
  }) : suggestions;
  const activeIndex = Math.min(index, matches.length - 1);
  const listId = id + "-search-results";

  useLayoutEffect(() => {
    if (!present) return;
    setQuery("");
    setIndex(0);
    field.current?.focus({ preventScroll: true });
  }, [present]);

  function onSearchKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || matches.length === 0) return;
    if (event.key === "Enter") {
      event.preventDefault();
      results.current?.querySelectorAll("a")[activeIndex]?.click();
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
    <div className="workspace-nav-search" inert={!present}>
      <div className="workspace-nav-search-field">
        <Search size={18} strokeWidth={1.7} aria-hidden="true" />
        <input
          ref={field}
          type="text"
          role="combobox"
          aria-label="搜索模块、项目和报价"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={activeIndex >= 0 ? listId + "-" + activeIndex : undefined}
          placeholder="搜索模块、项目和报价"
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
      <p className="workspace-nav-search-label" aria-live="polite">
        {terms.length ? "搜索结果 · " + matches.length + " 条" : "常用入口"}
      </p>
      {matches.length === 0 && <p className="workspace-nav-search-empty">没有找到匹配的模块、项目或报价</p>}
      <ul id={listId} ref={results} role="listbox" aria-label="导航搜索结果" className="workspace-nav-search-results">
        {matches.map(({ href, label, description, group, icon: Icon }, resultIndex) => (
          <li key={href} role="presentation">
            <a
              id={listId + "-" + resultIndex}
              href={href}
              role="option"
              tabIndex={-1}
              aria-selected={resultIndex === activeIndex}
              className="workspace-nav-destination workspace-nav-search-result"
              onPointerMove={event => { if (event.pointerType === "mouse") setIndex(resultIndex); }}
              onClick={onNavigate}
            >
              <span className="workspace-nav-destination-icon"><Icon size={16} strokeWidth={1.65} aria-hidden="true" /></span>
              <span className="workspace-nav-destination-label">
                <span>{label}</span>
                {description && <small>{description}</small>}
              </span>
              <span className="workspace-nav-search-group">{group}</span>
              <CornerDownLeft size={13} strokeWidth={1.75} aria-hidden="true" className="workspace-nav-search-enter" />
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

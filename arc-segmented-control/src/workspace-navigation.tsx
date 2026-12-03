// Reuses the link structure and motion presets from the MIT-licensed Arc SiteHeader adaptation.
// Copyright (c) 2026 Elia Kuratli. License in public/ARC-LICENSE.txt.
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ChevronDown } from "lucide-react";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { motionTokens } from "./arc/lib/motion-tokens";

interface NavigationItem {
  value: string;
  label: string;
  href: string;
}

interface WorkspaceNavigationProps {
  items: NavigationItem[];
  current: string;
}

function moveFocus(event: KeyboardEvent<HTMLUListElement>, previousKey: string, nextKey: string) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

  const links = Array.from(event.currentTarget.querySelectorAll("a"));
  const index = links.findIndex(link => link === event.target);
  if (index < 0) return;

  let next: number;
  switch (event.key) {
    case previousKey: next = (index + links.length - 1) % links.length; break;
    case nextKey: next = (index + 1) % links.length; break;
    case "Home": next = 0; break;
    case "End": next = links.length - 1; break;
    default: return;
  }

  event.preventDefault();
  links[next].focus();
}

export function WorkspaceNavigation({ items, current }: WorkspaceNavigationProps) {
  const id = useId();
  const reduced = useReducedMotion();
  const [hovered, setHovered] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const [menuOpen, setMenuOpen] = useState(false);
  const previewed = focused ?? hovered ?? current;
  const currentLabel = items.find(item => item.value === current)?.label ?? "工作台";

  useEffect(() => {
    if (!menuOpen) return;
    const viewport = window.matchMedia("(max-width: 540px)");
    const closeOnWiden = () => { if (!viewport.matches) setMenuOpen(false); };
    viewport.addEventListener("change", closeOnWiden);
    return () => viewport.removeEventListener("change", closeOnWiden);
  }, [menuOpen]);

  return (
    <>
      <LayoutGroup id={id}>
        <ul
          className="workspace-nav-list"
          onPointerLeave={() => setHovered(undefined)}
          onKeyDown={event => moveFocus(event, "ArrowLeft", "ArrowRight")}
        >
          {items.map(item => (
            <li className="workspace-nav-cell" key={item.value}>
              <a
                className="workspace-nav-item"
                href={item.href}
                data-workspace-view={item.value}
                aria-current={current === item.value ? "page" : undefined}
                onPointerEnter={event => {
                  if (event.pointerType !== "mouse") return;
                  setFocused(undefined);
                  setHovered(item.value);
                }}
                onFocus={event => {
                  if (event.currentTarget.matches(":focus-visible")) setFocused(item.value);
                }}
                onBlur={() => setFocused(undefined)}
              >
                {previewed === item.value && (
                  <motion.span
                    layoutId="workspace-nav-highlight"
                    className="workspace-nav-indicator"
                    transition={reduced ? { duration: 0 } : motionTokens.spring.morph}
                    aria-hidden="true"
                  />
                )}
                <span className="workspace-nav-label">{item.label}</span>
              </a>
            </li>
          ))}
        </ul>
      </LayoutGroup>
      <Popover.Root open={menuOpen} onOpenChange={setMenuOpen}>
        <Popover.Trigger
          className="workspace-nav-disclosure"
          aria-label={"切换模块，当前为" + currentLabel}
        >
          <span className="workspace-nav-label">{currentLabel}</span>
          <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
        </Popover.Trigger>
        <Popover.Content className="workspace-nav-menu" aria-label="切换工作台模块" collisionPadding={12}>
          <ul onKeyDown={event => moveFocus(event, "ArrowUp", "ArrowDown")}>
            {items.map(item => (
              <li key={item.value}>
                <Popover.Close asChild>
                  <a
                    href={item.href}
                    data-workspace-view={item.value}
                    aria-current={current === item.value ? "page" : undefined}
                  >
                    <span className="workspace-nav-label">{item.label}</span>
                  </a>
                </Popover.Close>
              </li>
            ))}
          </ul>
        </Popover.Content>
      </Popover.Root>
    </>
  );
}

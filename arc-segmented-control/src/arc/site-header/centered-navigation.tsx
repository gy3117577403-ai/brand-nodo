// Adapted from Arc UI SiteHeader (https://uiarc.dev/r/site-header.json).
// Copyright (c) 2026 Elia Kuratli. MIT license in public/ARC-LICENSE.txt.
import { useId } from "react";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { motionTokens } from "../lib/motion-tokens";

interface NavigationItem {
  value: string;
  label: string;
  href: string;
}

interface CenteredNavigationProps {
  items: NavigationItem[];
  current: string;
}

export function CenteredNavigation({ items, current }: CenteredNavigationProps) {
  const id = useId();
  const reduced = !!useReducedMotion();

  return (
    <LayoutGroup id={id}>
      <ul className="workspace-nav-list">
        {items.map(item => {
          const isCurrent = current === item.value;
          return (
            <li className="workspace-nav-cell" key={item.value}>
              <a
                className="workspace-nav-item"
                href={item.href}
                data-workspace-view={item.value}
                aria-current={isCurrent ? "page" : undefined}
              >
                {isCurrent && (
                  <motion.span
                    key="current-centered"
                    layoutId="current-centered"
                    className="workspace-nav-indicator"
                    transition={reduced ? { duration: 0 } : motionTokens.spring.morph}
                    aria-hidden="true"
                  />
                )}
                <span className="workspace-nav-label">{item.label}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </LayoutGroup>
  );
}

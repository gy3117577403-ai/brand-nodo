// Adapted from shadcn/ui's Base UI Item. The original MIT notice is in SHADCN-UI-LICENSE.txt.
// https://github.com/shadcn-ui/ui/blob/main/apps/v4/registry/bases/base/ui/item.tsx
import { useRender } from "@base-ui/react/use-render";
import type { ComponentProps } from "react";

export function ItemGroup(props: ComponentProps<"div">) {
  return <div role="list" data-slot="item-group" {...props} />;
}

type ItemProps = useRender.ComponentProps<"div"> & {
  variant?: "default" | "outline" | "muted";
  size?: "default" | "sm" | "xs";
};

export function Item({ render, variant = "default", size = "default", ...props }: ItemProps) {
  return useRender({
    defaultTagName: "div",
    props,
    render,
    state: { slot: "item", variant, size }
  });
}

// Phrasing elements let the entire item render as a native button.
export function ItemMedia(props: ComponentProps<"span">) {
  return <span data-slot="item-media" data-variant="icon" {...props} />;
}

export function ItemContent(props: ComponentProps<"span">) {
  return <span data-slot="item-content" {...props} />;
}

export function ItemTitle(props: ComponentProps<"span">) {
  return <span data-slot="item-title" {...props} />;
}

export function ItemDescription(props: ComponentProps<"span">) {
  return <span data-slot="item-description" {...props} />;
}

export function ItemActions(props: ComponentProps<"span">) {
  return <span data-slot="item-actions" {...props} />;
}

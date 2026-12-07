export function EngineeringCardArt({ kind }: { kind: "tasks" | "reviews" | "models" }) {
  return <span className="eng-card-art" data-kind={kind} aria-hidden="true">
    <span /><span /><span />
  </span>;
}

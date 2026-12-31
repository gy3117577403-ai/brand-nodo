// Only the current document can receive the committed assignment delta.
// BroadcastChannel carries no records, user details, or prices.
export type ScopeChange = {
  id: string;
  before: { version: number };
  after: { version: number; targets: string[]; aeRule?: boolean };
};

export class ScopeChanged extends Event {
  constructor(readonly changes: Map<string, ScopeChange>, readonly recheck: boolean, readonly batch?: number) { super(materialsChanged); }
}
export const materialsChanged = "nodo-materials-changed";
// The workbench and the price library can be separate bundles in one tab.
// Use a single channel per window so we never receive our own "refresh" as a
// remote mutation. Event classes may also come from different bundles.
export function isScopeChange(event: Event): event is ScopeChanged {
  return event.type === materialsChanged && "changes" in event && event.changes instanceof Map;
}

function materialChannel() {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  const owner = window as Window & { nodoMaterialChannel?: BroadcastChannel };
  if (owner.nodoMaterialChannel) return owner.nodoMaterialChannel;
  try {
    const channel = new BroadcastChannel("nodo.materials.assignments.1");
    let timer: number | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = undefined;
      document.removeEventListener("visibilitychange", resume);
      window.dispatchEvent(new Event(materialsChanged));
    };
    const resume = () => { if (!document.hidden) refresh(); };
    channel.onmessage = e => {
      if (e.data !== "refresh") return;
      clearTimeout(timer);
      if (document.hidden) document.addEventListener("visibilitychange", resume);
      else timer = window.setTimeout(refresh, 180);
    };
    owner.nodoMaterialChannel = channel;
    return channel;
  } catch { /* A new view always revalidates without cross-tab messaging. */ }
}
const channel = materialChannel();

export function notifyMaterialsChanged() {
  window.dispatchEvent(new Event(materialsChanged));
  broadcast();
}

function broadcast() {
  try { channel?.postMessage("refresh"); } catch { /* The local commit still stands. */ }
}

export function notifyScopeChanged(changes: ScopeChange[], recheck = true, batch?: number) {
  const delta = new Map(changes.map(({id, before, after}) => [id, {
    id, before: {version: before.version},
    after: {version: after.version, targets: after.targets, aeRule: after.aeRule},
  }]));
  window.dispatchEvent(new ScopeChanged(delta, recheck, batch));
  broadcast();
}

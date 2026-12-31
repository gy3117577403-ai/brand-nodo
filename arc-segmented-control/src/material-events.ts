// Only the current document can receive the committed assignment delta.
// BroadcastChannel carries no records, user details, or prices.
export type ScopeChange = {
  id: string;
  before: { version: number };
  after: { version: number; targets: string[]; aeRule?: boolean };
};

export class ScopeChanged extends Event {
  constructor(readonly changes: Map<string, ScopeChange>) { super(materialsChanged); }
}
export const materialsChanged = "nodo-materials-changed";
let channel: BroadcastChannel | undefined;
if (typeof window !== "undefined" && typeof BroadcastChannel !== "undefined") {
  try {
    channel = new BroadcastChannel("nodo.materials.assignments.1");
    channel.onmessage = e => {
      if (e.data === "refresh") window.dispatchEvent(new Event(materialsChanged));
    };
  } catch { /* A new view always revalidates without cross-tab messaging. */ }
}

export function notifyMaterialsChanged() {
  window.dispatchEvent(new Event(materialsChanged));
  broadcast();
}

function broadcast() {
  try { channel?.postMessage("refresh"); } catch { /* The local commit still stands. */ }
}

export function notifyScopeChanged(changes: ScopeChange[]) {
  const delta = new Map(changes.map(({id, before, after}) => [id, {
    id, before: {version: before.version},
    after: {version: after.version, targets: after.targets, aeRule: after.aeRule},
  }]));
  window.dispatchEvent(new ScopeChanged(delta));
  broadcast();
}

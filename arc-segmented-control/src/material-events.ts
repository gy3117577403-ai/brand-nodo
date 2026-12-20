// Share only a refresh signal. Each live view reloads through its own account.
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
  channel?.postMessage("refresh");
}

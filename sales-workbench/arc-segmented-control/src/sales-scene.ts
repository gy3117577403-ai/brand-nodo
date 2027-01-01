import { readSalesScene, type Specs } from "./selection-api";
import { assemble, type Assembly, type SalesModel } from "./ae-preview-assembly";
export type { Layer, Component, ScenePacket, SalesModel } from "./ae-preview-assembly";

// Scoped to one mounted quotation. Keep live geometry, never write engineering files to browser storage.
// Requests in flight are coalesced even if a product is quickly reselected during loading.
export class ScenePool {
  private models = new Map<string, SalesModel>();
  private loads = new Map<string, Promise<SalesModel>>();
  private bindings = new Map<string, string>();
  private tickets = new Map<string,string>();
  shareProof(key:string){ return this.tickets.get(key)??""; }
  private lifetime = new AbortController();
  private visible?: SalesModel;
  pin(model?: SalesModel) { this.visible = model; }
  load(key: string, quote: string, line: string, revision: number, fields?: Specs) {
    const signature = this.bindings.get(key);
    const ready = signature && this.models.get(signature);
    if (ready) {
      this.models.delete(signature);
      this.models.set(signature, ready);
      return Promise.resolve(ready);
    }
    const pending = this.loads.get(key);
    if (pending) return pending;
    const signal = this.lifetime.signal;
    const fetchModel = async () => {
      let packet = await readSalesScene(quote, line, revision, fields, Array.from(this.models.keys()), signal);
      signal.throwIfAborted();
      let model = this.models.get(packet.signature);
      if (!model && !packet.sheet) {
        // A concurrent read may have evicted the advertised hit.
        packet = await readSalesScene(quote, line, revision, fields, [], signal);
        signal.throwIfAborted();
        model = this.models.get(packet.signature);
      }
      if (!model) {
        if (!packet.sheet || !packet.keys || !packet.meshes || !packet.signature)
          throw new Error("未收到完整三维资料，请重试。");
        model = assemble(packet as Assembly & {signature:string});
      }
      this.models.delete(packet.signature);
      this.models.set(packet.signature, model);
      this.bindings.set(key, packet.signature);
      this.tickets.delete(key);
      if(packet.shareProof)this.tickets.set(key,packet.shareProof);
      if(this.tickets.size>64)this.tickets.delete(this.tickets.keys().next().value!);
      if (this.bindings.size > 64) this.bindings.delete(this.bindings.keys().next().value!);
      for (const [id, previous] of this.models) {
        if (this.models.size <= 12) break;
        if (previous === this.visible || previous === model || previous.held()) continue;
        for (const [key, value] of this.bindings) if (id === value) this.bindings.delete(key);
        previous.dispose();
        this.models.delete(id);
      }
      return model;
    };
    const work = fetchModel().finally(() => this.loads.delete(key));
    this.loads.set(key, work);
    return work;
  }
  dispose() {
    this.lifetime.abort();
    for (const model of this.models.values()) model.dispose();
    this.models.clear();
    this.bindings.clear();
    this.loads.clear();
  }
}

import type { CadKernelStatus, CadWorkerRequest, CadWorkerResponse, PrimitiveParameters } from './kernelTypes';
export class KernelClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, (response: CadWorkerResponse) => void>();
  constructor(onStatus: (status: CadKernelStatus, message: string) => void) {
    this.worker = new Worker(new URL('./cad.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<CadWorkerResponse>) => {
      const response = event.data;
      this.pending.get(response.id)?.(response);
      this.pending.delete(response.id);
      onStatus(response.status, response.message);
    };
    this.worker.onerror = (event) => onStatus('error', `CAD-Worker konnte nicht starten: ${event.message || 'Unbekannter Fehler'}`);
  }
  private send(request: Omit<CadWorkerRequest, 'id'>): Promise<CadWorkerResponse> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, resolve);
      this.worker.postMessage({ ...request, id });
      window.setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('Zeitüberschreitung beim CAD-Kern.')); } }, 60000);
    });
  }
  initialize() { return this.send({ type: 'initialize' }); }
  createPrimitive(parameters: PrimitiveParameters) { return this.send({ type: 'create-primitive', parameters }); }
  dispose() { this.worker.terminate(); this.pending.clear(); }
}

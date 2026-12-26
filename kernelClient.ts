import type { CadKernelStatus, CadWorkerRequest, CadWorkerResponse } from './kernelTypes';

/** Thin typed boundary between the UI and the OpenCascade worker. */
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
    this.worker.onerror = () => onStatus('error', 'Der CAD-Worker konnte nicht gestartet werden.');
  }

  initialize(): Promise<CadWorkerResponse> {
    const id = this.nextId++;
    const request: CadWorkerRequest = { id, type: 'initialize' };
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.worker.postMessage(request);
    });
  }

  dispose() { this.worker.terminate(); this.pending.clear(); }
}

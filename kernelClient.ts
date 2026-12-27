import type { CadKernelStatus, CadWorkerCommand, CadWorkerResponse, ModelTransform, PrimitiveParameters } from './kernelTypes';
import type { FigureCadDocument } from './figureTypes';

export class KernelClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, { resolve: (response: CadWorkerResponse) => void; reject: (error: Error) => void; timeout: number }>();

  constructor(onStatus: (status: CadKernelStatus, message: string) => void) {
    this.worker = new Worker(new URL('./cad.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<CadWorkerResponse>) => {
      const response = event.data;
      const task = this.pending.get(response.id);
      if (task) {
        window.clearTimeout(task.timeout);
        task.resolve(response);
        this.pending.delete(response.id);
      }
      if (response.type === 'status') onStatus(response.status, response.message);
    };
    this.worker.onerror = (event) => {
      const error = new Error(event.message || 'Unbekannter CAD-Worker-Fehler');
      for (const task of this.pending.values()) {
        window.clearTimeout(task.timeout);
        task.reject(error);
      }
      this.pending.clear();
      onStatus('error', `CAD-Worker konnte nicht starten: ${error.message}`);
    };
  }

  private send(request: CadWorkerCommand): Promise<CadWorkerResponse> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Zeitüberschreitung beim CAD-Kern nach 120 Sekunden.'));
      }, 120000);
      this.pending.set(id, { resolve, reject, timeout });
      this.worker.postMessage({ ...request, id });
    });
  }

  initialize() { return this.send({ type: 'initialize' }); }
  createPrimitive(parameters: PrimitiveParameters, transform?: ModelTransform) { return this.send({ type: 'create-primitive', parameters, transform }); }
  createFigure(document: FigureCadDocument) { return this.send({ type: 'create-figure', document }); }

  dispose() {
    this.worker.terminate();
    for (const task of this.pending.values()) {
      window.clearTimeout(task.timeout);
      task.reject(new Error('CAD-Worker wurde beendet.'));
    }
    this.pending.clear();
  }
}

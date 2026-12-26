/// <reference lib="webworker" />
import type { CadWorkerRequest, CadWorkerResponse } from './kernelTypes';

const scope = self as DedicatedWorkerGlobalScope;
let initialized = false;

scope.onmessage = async (event: MessageEvent<CadWorkerRequest>) => {
  const request = event.data;
  if (request.type !== 'initialize') return;

  const response: CadWorkerResponse = initialized
    ? { id: request.id, type: 'status', status: 'ready', message: 'CAD-Kern ist initialisiert.' }
    : {
        id: request.id,
        type: 'status',
        status: 'error',
        message: 'OpenCascade-WASM-Initialisierung ist der nächste Integrationsschritt. Die Projektstruktur und Worker-Schnittstelle sind vorbereitet; es wird noch keine CAD-Berechnung vorgetäuscht.'
      };
  scope.postMessage(response);
};

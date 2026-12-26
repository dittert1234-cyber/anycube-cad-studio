/// <reference lib="webworker" />
import opencascade from 'replicad-opencascadejs/src/replicad_single.js';
import wasmUrl from 'replicad-opencascadejs/src/replicad_single.wasm?url';
import { setOC, makeBaseBox, makeCylinder, makeSphere } from 'replicad';
import type { CadWorkerRequest, CadWorkerResponse } from './kernelTypes';

const scope = self as DedicatedWorkerGlobalScope;
let initialized = false;
let initPromise: Promise<void> | null = null;

async function initializeKernel() {
  if (initialized) return;
  if (!initPromise) {
    initPromise = (async () => {
      const oc = await opencascade({ locateFile: () => wasmUrl });
      setOC(oc);
      initialized = true;
    })();
  }
  await initPromise;
}

scope.onmessage = async (event: MessageEvent<CadWorkerRequest>) => {
  const request = event.data;
  try {
    await initializeKernel();
    if (request.type === 'initialize') {
      const response: CadWorkerResponse = { id: request.id, type: 'status', status: 'ready', message: 'OpenCascade ist geladen und Replicad ist initialisiert.' };
      scope.postMessage(response);
      return;
    }
    if (request.type === 'create-primitive') {
      const p = request.parameters;
      let shape;
      if (p.kind === 'box') shape = makeBaseBox(p.width, p.depth, p.height);
      else if (p.kind === 'cylinder') shape = makeCylinder(p.diameter / 2, p.height);
      else shape = makeSphere(p.diameter / 2);
      const stl = shape.blobSTL({ tolerance: 0.1, angularTolerance: 0.1 });
      const bytes = await stl.arrayBuffer();
      const response: CadWorkerResponse = {
        id: request.id, type: 'primitive-result', status: 'ready',
        message: `${p.kind === 'box' ? 'Quader' : p.kind === 'cylinder' ? 'Zylinder' : 'Kugel'} wurde als echter OpenCascade-Volumenkörper berechnet. STL: ${bytes.byteLength.toLocaleString('de-DE')} Bytes.`,
        stl: bytes,
      };
      scope.postMessage(response, [bytes]);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const response: CadWorkerResponse = { id: request.id, type: 'status', status: 'error', message: `CAD-Kern-Fehler: ${message}` };
    scope.postMessage(response);
  }
};

/// <reference lib="webworker" />
// @ts-expect-error Replicad ships this runtime file, but does not export the deep path in package.json.\nimport opencascade from './node_modules/replicad-opencascadejs/src/replicad_single.js';
import wasmUrl from './node_modules/replicad-opencascadejs/src/replicad_single.wasm?url';
import { setOC, makeBaseBox, makeCylinder, makeSphere } from 'replicad';
import type { CadWorkerRequest, CadWorkerResponse, PrimitiveParameters } from './kernelTypes';

const scope = self as DedicatedWorkerGlobalScope;
let initialized = false;
let initPromise: Promise<void> | null = null;

async function initializeKernel() {
  if (initialized) return;
  if (!initPromise) {
    initPromise = (async () => {
      const oc = await opencascade({ locateFile: () => wasmUrl });
      setOC(oc as Parameters<typeof setOC>[0]);
      initialized = true;
    })().catch((error) => {
      initPromise = null;
      throw error;
    });
  }
  await initPromise;
}

function validate(p: PrimitiveParameters) {
  const values = [p.width, p.depth, p.height, p.diameter, p.edgeAmount, p.holeDiameter];
  if (values.some((value) => !Number.isFinite(value) || value <= 0)) {
    throw new Error('Alle Maße müssen positive Zahlen größer als 0 sein.');
  }
  if (p.kind === 'box' && (p.width > 2000 || p.depth > 2000 || p.height > 2000)) {
    throw new Error('Die Abmessungen dürfen maximal 2000 mm betragen.');
  }
  if (p.kind === 'cylinder' && (p.diameter > 2000 || p.height > 2000)) {
    throw new Error('Durchmesser und Höhe dürfen maximal 2000 mm betragen.');
  }
  if (p.kind === 'sphere' && p.diameter > 2000) {
    throw new Error('Der Kugeldurchmesser darf maximal 2000 mm betragen.');
  }
  if (p.edgeTreatment !== 'none' && p.kind === 'sphere') {
    throw new Error('Eine Kugel besitzt keine scharfen Außenkanten für Abrundung oder Fase.');
  }
  const smallest = p.kind === 'box' ? Math.min(p.width, p.depth, p.height) : Math.min(p.diameter, p.height);
  if (p.edgeTreatment !== 'none' && p.edgeAmount >= smallest / 2) {
    throw new Error('Abrundung/Fase ist zu groß. Wähle weniger als die Hälfte des kleinsten Maßes.');
  }
  if (p.holeEnabled && p.holeDiameter >= (p.kind === 'box' ? Math.min(p.width, p.depth) : p.diameter)) {
    throw new Error('Der Bohrungsdurchmesser muss kleiner als die Bauteilbreite sein.');
  }
}

function buildShape(p: PrimitiveParameters) {
  validate(p);
  let shape = p.kind === 'box'
    ? makeBaseBox(p.width, p.depth, p.height)
    : p.kind === 'cylinder'
      ? makeCylinder(p.diameter / 2, p.height)
      : makeSphere(p.diameter / 2);

  if (p.edgeTreatment === 'fillet') shape = shape.fillet(p.edgeAmount);
  if (p.edgeTreatment === 'chamfer') shape = shape.chamfer(p.edgeAmount);

  if (p.holeEnabled) {
    const radius = p.holeDiameter / 2;
    const length = p.kind === 'sphere' ? p.diameter + 2 : p.height + 2;
    const startZ = p.kind === 'sphere' ? -p.diameter / 2 - 1 : -1;
    const centerX = p.kind === 'box' ? p.width / 2 : 0;
    const centerY = p.kind === 'box' ? p.depth / 2 : 0;
    const cutter = makeCylinder(radius, length, [centerX, centerY, startZ], [0, 0, 1]);
    shape = shape.cut(cutter);
  }
  return shape;
}

scope.onmessage = async (event: MessageEvent<CadWorkerRequest>) => {
  const request = event.data;
  try {
    await initializeKernel();
    if (request.type === 'initialize') {
      const response: CadWorkerResponse = {
        id: request.id, type: 'status', status: 'ready',
        message: 'OpenCascade ist geladen. Parametrische B-Rep-Berechnung ist bereit.',
      };
      scope.postMessage(response);
      return;
    }
    const p = request.parameters;
    const shape = buildShape(p);
    const stl = await shape.blobSTL({ tolerance: 0.08, angularTolerance: 0.08 }).arrayBuffer();
    const step = await shape.blobSTEP().arrayBuffer();
    const label = p.kind === 'box' ? 'Quader' : p.kind === 'cylinder' ? 'Zylinder' : 'Kugel';
    const response: CadWorkerResponse = {
      id: request.id, type: 'primitive-result', status: 'ready',
      message: `${label} als OpenCascade-Volumenkörper berechnet. STL und STEP wurden erzeugt.`,
      stl, step,
    };
    scope.postMessage(response, [stl, step]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const response: CadWorkerResponse = request.type === 'initialize'
      ? { id: request.id, type: 'status', status: 'error', message: `CAD-Kern konnte nicht initialisiert werden: ${message}` }
      : { id: request.id, type: 'operation-error', status: 'ready', message: `Geometrie konnte nicht berechnet werden: ${message}` };
    scope.postMessage(response);
  }
};

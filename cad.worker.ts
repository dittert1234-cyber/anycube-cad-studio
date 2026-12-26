/// <reference lib="webworker" />
// @ts-ignore Replicad runtime file is resolved by Vite from node_modules.
import opencascade from 'replicad-opencascadejs';
import wasmUrl from 'replicad-opencascadejs/wasm?url';
import { setOC, makeBaseBox, makeCylinder, makeSphere } from 'replicad';
// @ts-ignore replicad-threads ships its runtime bundle without TypeScript declarations.
import { makeThread, metricThreadConfig } from 'replicad-threads';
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
  const values = [p.width, p.depth, p.height, p.diameter, p.edgeAmount];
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
  if (!Array.isArray(p.holes) || p.holes.length > 32) {
    throw new Error('Es sind maximal 32 Bohrungen pro Bauteil möglich.');
  }
  const outerRadius = p.diameter / 2;
  if (p.thread) {
    if (p.kind !== 'cylinder') throw new Error('Außengewinde sind derzeit nur für Zylinder verfügbar.');
    const nominal = Number(p.thread.size.slice(1));
    if (!Number.isFinite(nominal) || Math.abs(p.diameter - nominal) > 0.001) {
      throw new Error(`Für ${p.thread.size} muss der Zylinderdurchmesser ${nominal} mm betragen.`);
    }
    const pitches: Record<string, number> = { M3: 0.5, M4: 0.7, M5: 0.8, M6: 1, M8: 1.25, M10: 1.5, M12: 1.75 };
    if (p.height < pitches[p.thread.size] * 2) throw new Error(`Das Bauteil ist für ${p.thread.size} zu kurz. Mindestlänge: ${(pitches[p.thread.size] * 2).toFixed(2)} mm.`);
  }
  for (let i = 0; i < p.holes.length; i++) {
    const hole = p.holes[i];
    if (![hole.x, hole.y, hole.diameter].every(Number.isFinite) || hole.diameter <= 0 || hole.diameter > 2000) {
      throw new Error(`Bohrung ${i + 1}: Bitte gültige Positionen und einen positiven Durchmesser eingeben.`);
    }
    const r = hole.diameter / 2;
    if (p.kind === 'box' && (Math.abs(hole.x) + r >= p.width / 2 || Math.abs(hole.y) + r >= p.depth / 2)) {
      throw new Error(`Bohrung ${i + 1} liegt zu nah an oder außerhalb der Bauteilkante.`);
    }
    if (p.kind === 'cylinder' && Math.hypot(hole.x, hole.y) + r >= outerRadius) {
      throw new Error(`Bohrung ${i + 1} liegt zu nah am Rand des Zylinders.`);
    }
    if (p.kind === 'sphere' && Math.hypot(hole.x, hole.y) + r >= outerRadius) {
      throw new Error(`Bohrung ${i + 1} liegt außerhalb der möglichen Durchgangsfläche der Kugel.`);
    }
    for (let j = 0; j < i; j++) {
      const other = p.holes[j];
      if (Math.hypot(hole.x - other.x, hole.y - other.y) < r + other.diameter / 2) {
        throw new Error(`Bohrung ${i + 1} überschneidet sich mit Bohrung ${j + 1}.`);
      }
    }
  }
}

function buildShape(p: PrimitiveParameters) {
  validate(p);
  const threadConfig = p.thread ? metricThreadConfig(p.thread.size, p.height, true, 0) : null;
  let shape = p.kind === 'box'
    ? makeBaseBox(p.width, p.depth, p.height)
    : p.kind === 'cylinder'
      ? makeCylinder(threadConfig?.radius ?? p.diameter / 2, p.height)
      : makeSphere(p.diameter / 2);

  if (p.edgeTreatment === 'fillet') shape = shape.fillet(p.edgeAmount);
  if (p.edgeTreatment === 'chamfer') shape = shape.chamfer(p.edgeAmount);

  if (threadConfig) {
    const helicalThread = makeThread(threadConfig);
    shape = shape.fuse(helicalThread);
  }

  for (const hole of p.holes) {
    const radius = hole.diameter / 2;
    const length = p.kind === 'sphere' ? p.diameter + 2 : p.height + 2;
    const startZ = p.kind === 'sphere' ? -p.diameter / 2 - 1 : -1;
    const centerX = p.kind === 'box' ? p.width / 2 + hole.x : hole.x;
    const centerY = p.kind === 'box' ? p.depth / 2 + hole.y : hole.y;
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
    const holeText = p.holes.length === 1 ? '1 Bohrung' : `${p.holes.length} Bohrungen`;
    const threadText = p.thread ? `; metrisches Außengewinde ${p.thread.size} als Helix erzeugt` : '';
    const response: CadWorkerResponse = {
      id: request.id, type: 'primitive-result', status: 'ready',
      message: `${label} als OpenCascade-Volumenkörper berechnet; ${holeText} berücksichtigt${threadText}. STL und STEP wurden erzeugt.`,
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

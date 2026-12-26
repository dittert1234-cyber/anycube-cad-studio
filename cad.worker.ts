/// <reference lib="webworker" />
// @ts-ignore Replicad runtime file is resolved by Vite from node_modules.
import opencascade from 'replicad-opencascadejs';
import wasmUrl from 'replicad-opencascadejs/wasm?url';
import { setOC, makeBaseBox, makeCylinder, makeSphere } from 'replicad';
// @ts-ignore replicad-threads ships its runtime bundle without TypeScript declarations.
import { makeThread, metricThreadConfig } from 'replicad-threads';
import { strToU8, zipSync } from 'fflate';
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
  const nominalOuterRadius = p.diameter / 2;
  const outerRadius = p.thread?.mode === 'external' ? metricThreadConfig(p.thread.size, p.height, true, 0).radius : nominalOuterRadius;
  if (p.hollow) {
    const { wallThickness, bottomThickness, openTop } = p.hollow;
    if (![wallThickness, bottomThickness].every((v) => Number.isFinite(v) && v > 0) || typeof openTop !== 'boolean') throw new Error('Wand- und Bodenstärke müssen positive Maße sein.');
    if (p.kind === 'box' && (wallThickness * 2 >= p.width || wallThickness * 2 >= p.depth || bottomThickness >= p.height || (!openTop && bottomThickness * 2 >= p.height))) throw new Error('Die Wand- oder Bodenstärke ist für diesen Quader zu groß.');
    if (p.kind === 'cylinder' && (wallThickness >= outerRadius || bottomThickness >= p.height || (!openTop && bottomThickness * 2 >= p.height))) throw new Error('Die Wand- oder Bodenstärke ist für diesen Zylinder zu groß.');
    if (p.kind === 'sphere' && wallThickness >= outerRadius) throw new Error('Die Wandstärke ist für diese Kugel zu groß.');
  }
  if (p.thread) {
    const nominal = Number(p.thread.size.slice(1));
    const pitches: Record<string, number> = { M3: 0.5, M4: 0.7, M5: 0.8, M6: 1, M8: 1.25, M10: 1.5, M12: 1.75 };
    const pitch = pitches[p.thread.size];
    if (!Number.isFinite(pitch)) throw new Error('Unbekannte metrische Gewindegröße.');
    if (p.thread.mode === 'external') {
      if (p.kind !== 'cylinder') throw new Error('Außengewinde sind derzeit nur für Zylinder verfügbar.');
      if (!Number.isFinite(nominal) || Math.abs(p.diameter - nominal) > 0.001) throw new Error(`Für ${p.thread.size} muss der Zylinderdurchmesser ${nominal} mm betragen.`);
      if (p.height < pitch * 2) throw new Error(`Das Bauteil ist für ${p.thread.size} zu kurz. Mindestlänge: ${(pitch * 2).toFixed(2)} mm.`);
    } else {
      if (p.kind === 'sphere') throw new Error('Innengewinde sind nur in Quadern und Zylindern möglich.');
      const depth = p.thread.depth ?? p.height;
      const x = p.thread.x ?? 0;
      const y = p.thread.y ?? 0;
      if (![depth, x, y].every(Number.isFinite) || depth < pitch * 2 || depth > p.height) throw new Error(`Die Gewindetiefe für ${p.thread.size} muss mindestens ${(pitch * 2).toFixed(2)} mm und höchstens ${p.height} mm betragen.`);
      if (p.hollow && depth > p.hollow.bottomThickness) throw new Error('Bei einem Hohlkörper darf das Innengewinde nicht tiefer als die Bodenstärke reichen.');
      if (p.hollow && p.kind === 'box' && (Math.abs(x) + nominal / 2 >= p.width / 2 - p.hollow.wallThickness || Math.abs(y) + nominal / 2 >= p.depth / 2 - p.hollow.wallThickness)) throw new Error('Das Innengewinde muss vollständig innerhalb der Bodenfläche liegen.');
      if (p.hollow && p.kind === 'cylinder' && Math.hypot(x, y) + nominal / 2 >= outerRadius - p.hollow.wallThickness) throw new Error('Das Innengewinde muss vollständig innerhalb der Bodenfläche liegen.');
      if (p.kind === 'box' && (Math.abs(x) + nominal / 2 >= p.width / 2 || Math.abs(y) + nominal / 2 >= p.depth / 2)) throw new Error('Das Innengewinde liegt zu nah an oder außerhalb der Bauteilkante.');
      if (p.kind === 'cylinder' && Math.hypot(x, y) + nominal / 2 >= outerRadius) throw new Error('Das Innengewinde liegt zu nah am Zylinderrand.');
      for (let i = 0; i < p.holes.length; i++) {
        const hole = p.holes[i];
        if (Math.hypot(x - hole.x, y - hole.y) < nominal / 2 + hole.diameter / 2) throw new Error(`Das Innengewinde überschneidet sich mit Bohrung ${i + 1}.`);
      }
    }
  }
  for (let i = 0; i < p.holes.length; i++) {
    const hole = p.holes[i];
    if (![hole.x, hole.y, hole.diameter].every(Number.isFinite) || hole.diameter <= 0 || hole.diameter > 2000) {
      throw new Error(`Bohrung ${i + 1}: Bitte gültige Positionen und einen positiven Durchmesser eingeben.`);
    }
    if (hole.depth !== undefined && (p.kind === 'sphere' || !Number.isFinite(hole.depth) || hole.depth <= 0 || hole.depth > p.height)) throw new Error(`Bohrung ${i + 1}: Sacklochtiefe muss größer 0 und höchstens ${p.height} mm sein. Bei Kugeln sind Sacklöcher nicht verfügbar.`);
    if (hole.depth !== undefined && p.hollow && hole.depth > p.hollow.bottomThickness) throw new Error(`Bohrung ${i + 1}: Ein Sackloch im Hohlkörper darf nicht tiefer als die Bodenstärke sein.`);
    const r = hole.diameter / 2;
    if (p.hollow && p.kind === 'box' && (Math.abs(hole.x) + r >= p.width / 2 - p.hollow.wallThickness || Math.abs(hole.y) + r >= p.depth / 2 - p.hollow.wallThickness)) throw new Error(`Bohrung ${i + 1} muss vollständig innerhalb der Bodenfläche liegen.`);
    if (p.hollow && p.kind === 'cylinder' && Math.hypot(hole.x, hole.y) + r >= outerRadius - p.hollow.wallThickness) throw new Error(`Bohrung ${i + 1} muss vollständig innerhalb der Bodenfläche liegen.`);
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

function create3MF(stl: ArrayBuffer): ArrayBuffer {
  if (stl.byteLength < 84) throw new Error('STL-Daten sind unvollständig; 3MF kann nicht erzeugt werden.');
  const view = new DataView(stl);
  const triangleCount = view.getUint32(80, true);
  if (triangleCount < 1 || 84 + triangleCount * 50 !== stl.byteLength) {
    throw new Error('Der CAD-Kern hat kein gültiges binäres STL geliefert; 3MF-Export abgebrochen.');
  }

  const vertexIndices = new Map<string, number>();
  const vertices: string[] = [];
  const triangles: string[] = [];
  const format = (value: number) => Number(value.toFixed(6)).toString();
  const getVertexIndex = (x: number, y: number, z: number) => {
    const key = `${format(x)},${format(y)},${format(z)}`;
    const existing = vertexIndices.get(key);
    if (existing !== undefined) return existing;
    const index = vertices.length;
    vertexIndices.set(key, index);
    vertices.push(`<vertex x="${format(x)}" y="${format(y)}" z="${format(z)}"/>`);
    return index;
  };

  let offset = 84;
  for (let i = 0; i < triangleCount; i++) {
    offset += 12;
    const indices: number[] = [];
    for (let vertex = 0; vertex < 3; vertex++) {
      const x = view.getFloat32(offset, true);
      const y = view.getFloat32(offset + 4, true);
      const z = view.getFloat32(offset + 8, true);
      offset += 12;
      if (![x, y, z].every(Number.isFinite)) throw new Error('STL enthält ungültige Koordinaten.');
      indices.push(getVertexIndex(x, y, z));
    }
    offset += 2;
    triangles.push(`<triangle v1="${indices[0]}" v2="${indices[1]}" v3="${indices[2]}"/>`);
  }

  const modelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <metadata name="Title">Anycube CAD Studio</metadata>
  <metadata name="Application">Anycube CAD Studio</metadata>
  <resources>
    <object id="1" type="model" name="Anycube CAD Studio">
      <mesh>
        <vertices>${vertices.join('')}</vertices>
        <triangles>${triangles.join('')}</triangles>
      </mesh>
    </object>
  </resources>
  <build><item objectid="1"/></build>
</model>`;
  const relationships = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Override PartName="/3D/3dmodel.model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`;
  const archive = zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(relationships),
    '3D/3dmodel.model': strToU8(modelXml),
  }, { level: 6 });
  return archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength) as ArrayBuffer;
}

function buildShape(p: PrimitiveParameters) {
  validate(p);
  const threadConfig = p.thread?.mode === 'external' ? metricThreadConfig(p.thread.size, p.height, true, 0) : null;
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

  if (p.hollow) {
    const { wallThickness, bottomThickness, openTop } = p.hollow;
    if (p.kind === 'box') {
      const cavityHeight = openTop ? p.height - bottomThickness + 1 : p.height - bottomThickness * 2;
      const cavity = makeBaseBox(p.width - wallThickness * 2, p.depth - wallThickness * 2, cavityHeight).translate([wallThickness, wallThickness, bottomThickness]);
      shape = shape.cut(cavity);
    } else if (p.kind === 'cylinder') {
      const cavityHeight = openTop ? p.height - bottomThickness + 1 : p.height - bottomThickness * 2;
      const cavity = makeCylinder((threadConfig?.radius ?? p.diameter / 2) - wallThickness, cavityHeight, [0, 0, bottomThickness], [0, 0, 1]);
      shape = shape.cut(cavity);
    } else {
      shape = shape.cut(makeSphere(p.diameter / 2 - wallThickness));
    }
  }

  if (p.thread?.mode === 'internal') {
    const x = p.kind === 'box' ? p.width / 2 + (p.thread.x ?? 0) : (p.thread.x ?? 0);
    const y = p.kind === 'box' ? p.depth / 2 + (p.thread.y ?? 0) : (p.thread.y ?? 0);
    const depth = p.thread.depth ?? p.height;
    const radius = Number(p.thread.size.slice(1)) / 2;
    const bore = makeCylinder(radius, depth + 1, [x, y, -1], [0, 0, 1]);
    shape = shape.cut(bore);
    const internalConfig = metricThreadConfig(p.thread.size, depth, false, 0);
    const internalHelix = makeThread(internalConfig).translate([x, y, 0]);
    shape = shape.fuse(internalHelix);
  }

  for (const hole of p.holes) {
    const radius = hole.diameter / 2;
    const length = p.kind === 'sphere' ? p.diameter + 2 : (hole.depth ?? p.height) + 1;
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
    const stl = await shape.blobSTL({ binary: true, tolerance: 0.08, angularTolerance: 0.08 }).arrayBuffer();
    const step = await shape.blobSTEP().arrayBuffer();
    const threeMf = create3MF(stl);
    const label = p.kind === 'box' ? 'Quader' : p.kind === 'cylinder' ? 'Zylinder' : 'Kugel';
    const blindCount = p.holes.filter((hole) => hole.depth !== undefined).length;
    const holeText = p.holes.length === 1 ? '1 Bohrung' : `${p.holes.length} Bohrungen`;
    const blindText = blindCount ? `, davon ${blindCount} Sackloch${blindCount === 1 ? '' : 'bohrungen'}` : '';
    const threadText = p.thread ? `; metrisches ${p.thread.mode === 'external' ? 'Außen' : 'Innen'}gewinde ${p.thread.size} als Helix erzeugt` : '';
    const hollowText = p.hollow ? `; Hohlkörper mit ${p.hollow.wallThickness} mm Wandstärke${p.kind === 'sphere' ? '' : ` und ${p.hollow.bottomThickness} mm Bodenstärke (${p.hollow.openTop ? 'oben offen' : 'geschlossen'})`}` : '';
    const response: CadWorkerResponse = {
      id: request.id, type: 'primitive-result', status: 'ready',
      message: `${label} als OpenCascade-Volumenkörper berechnet; ${holeText} berücksichtigt${blindText}${threadText}${hollowText}. STL, STEP und 3MF wurden erzeugt.`,
      stl, step, threeMf,
    };
    scope.postMessage(response, [stl, step, threeMf]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const response: CadWorkerResponse = request.type === 'initialize'
      ? { id: request.id, type: 'status', status: 'error', message: `CAD-Kern konnte nicht initialisiert werden: ${message}` }
      : { id: request.id, type: 'operation-error', status: 'ready', message: `Geometrie konnte nicht berechnet werden: ${message}` };
    scope.postMessage(response);
  }
};

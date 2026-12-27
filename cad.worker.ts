/// <reference lib="webworker" />
// @ts-ignore Replicad runtime file is resolved by Vite from node_modules.
import opencascade from 'replicad-opencascadejs';
import wasmUrl from 'replicad-opencascadejs/wasm?url';
import { setOC, makeBaseBox, makeCylinder, makeSphere, draw, compoundShapes } from 'replicad';
// @ts-ignore replicad-threads ships its runtime bundle without TypeScript declarations.
import { makeThread, metricThreadConfig } from 'replicad-threads';
import { strToU8, zipSync } from 'fflate';
import type { CadEdgeData, CadFaceMesh, CadWorkerRequest, CadWorkerResponse, PrimitiveParameters } from './kernelTypes';
import { validateFigureCadDocument } from './figureTypes';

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

function pointInPolygon(point: [number, number], polygon: [number, number][]) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    const crosses = (yi > point[1]) !== (yj > point[1]) &&
      point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

function distanceToSegment(point: [number, number], a: [number, number], b: [number, number]) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point[0] - a[0], point[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSquared));
  return Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dy));
}

function segmentsIntersect(a: [number, number], b: [number, number], c: [number, number], d: [number, number]) {
  const orient = (p: [number, number], q: [number, number], r: [number, number]) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return ((o1 > 1e-8 && o2 < -1e-8) || (o1 < -1e-8 && o2 > 1e-8)) &&
    ((o3 > 1e-8 && o4 < -1e-8) || (o3 < -1e-8 && o4 > 1e-8));
}

function validateSketch(points: [number, number][]) {
  if (!Array.isArray(points) || points.length < 3 || points.length > 80) throw new Error('Eine Skizze benötigt mindestens 3 und höchstens 80 Punkte.');
  if (points.some((point) => !Array.isArray(point) || point.length !== 2 || !point.every((v) => Number.isFinite(v) && Math.abs(v) <= 50))) throw new Error('Skizzenpunkte müssen gültige X/Y-Werte zwischen -50 und +50 mm enthalten.');
  for (let i = 0; i < points.length; i++) {
    const next = points[(i + 1) % points.length];
    if (Math.hypot(points[i][0] - next[0], points[i][1] - next[1]) < 0.25) throw new Error('Zwei aufeinanderfolgende Skizzenpunkte liegen zu dicht beieinander.');
  }
  let twiceArea = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    twiceArea += a[0] * b[1] - b[0] * a[1];
  }
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    for (let j = i + 1; j < points.length; j++) {
      if (j === i || j === (i + 1) % points.length || i === (j + 1) % points.length) continue;
      const c = points[j];
      const d = points[(j + 1) % points.length];
      if (segmentsIntersect(a, b, c, d)) throw new Error('Die Skizze schneidet sich selbst. Bitte eine einfache geschlossene Kontur zeichnen.');
    }
  }
  if (Math.abs(twiceArea) < 0.5) throw new Error('Die Skizzenfläche ist zu klein oder hat keine Fläche.');
}

function validate(p: PrimitiveParameters) {
  // Validate only dimensions that are actually used by the selected primitive.
  // This mirrors the UI JSON importer and prevents irrelevant zero values from
  // rejecting otherwise valid AI-generated CAD instructions.
  const activeDimensions = p.kind === 'box'
    ? [p.width, p.depth, p.height]
    : p.kind === 'cylinder'
      ? [p.diameter, p.height]
      : p.kind === 'sphere'
        ? [p.diameter]
        : [p.height];
  if (activeDimensions.some((value) => !Number.isFinite(value) || value <= 0 || value > 2000)) {
    throw new Error('Die für diesen Grundkörper benötigten Maße müssen größer als 0 und höchstens 2000 mm sein.');
  }
  if (p.edgeTreatment !== 'none' && (!Number.isFinite(p.edgeAmount) || p.edgeAmount <= 0)) {
    throw new Error('Für Abrundung oder Fase muss das Bearbeitungsmaß größer als 0 sein.');
  }
  if (p.kind === 'box' && (p.width > 2000 || p.depth > 2000 || p.height > 2000)) {
    throw new Error('Die Abmessungen dürfen maximal 2000 mm betragen.');
  }
  if (p.kind === 'cylinder' && (p.diameter > 2000 || p.height > 2000)) {
    throw new Error('Durchmesser und Höhe dürfen maximal 2000 mm betragen.');
  }
  if (p.kind === 'extrusion') {
    validateSketch(p.sketchPoints);
    if (p.height > 2000) throw new Error('Die Extrusionshöhe darf maximal 2000 mm betragen.');
    if (p.thread) throw new Error('Gewinde auf Skizzen-Extrusionen sind noch nicht verfügbar.');
    if (p.hollow) throw new Error('Hohlkörper aus Skizzen-Extrusionen folgen in einer späteren Ausbaustufe.');
  }
  if (p.kind === 'sphere' && p.diameter > 2000) {
    throw new Error('Der Kugeldurchmesser darf maximal 2000 mm betragen.');
  }
  if (p.edgeTreatment !== 'none' && p.kind === 'sphere') {
    throw new Error('Eine Kugel besitzt keine scharfen Außenkanten für eine Abrundung oder Fase.');
  }
  const sketchBounds = p.kind === 'extrusion' ? {
    width: Math.max(...p.sketchPoints.map(([x]) => x)) - Math.min(...p.sketchPoints.map(([x]) => x)),
    depth: Math.max(...p.sketchPoints.map(([, y]) => y)) - Math.min(...p.sketchPoints.map(([, y]) => y)),
  } : null;
  const smallest = p.kind === 'box' ? Math.min(p.width, p.depth, p.height) : p.kind === 'extrusion' ? Math.min(p.height, sketchBounds!.width, sketchBounds!.depth) : Math.min(p.diameter, p.height);
  if (p.edgeTreatment !== 'none' && p.edgeAmount >= smallest / 2) {
    throw new Error('Abrundung/Fase ist zu groß. Wähle weniger als die Hälfte des kleinsten Maßes.');
  }
  if (p.booleanOperation) {
    const operand = p.booleanOperation;
    if (!['union', 'subtract', 'intersect'].includes(operand.operation) || !['box', 'cylinder', 'sphere'].includes(operand.kind)) {
      throw new Error('Die boolesche Operation oder die Form des zweiten Körpers ist ungültig.');
    }
    const dimensions = operand.kind === 'box'
      ? [operand.width, operand.depth, operand.height]
      : operand.kind === 'cylinder' ? [operand.diameter, operand.height] : [operand.diameter];
    if (dimensions.some((value) => !Number.isFinite(value) || value <= 0 || value > 2000) ||
        ![operand.x, operand.y, operand.z].every((value) => Number.isFinite(value) && Math.abs(value) <= 5000)) {
      throw new Error('Maße des zweiten Körpers müssen zwischen 0 und 2000 mm liegen; Positionen zwischen −5000 und +5000 mm.');
    }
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
      const startZ = p.thread.z ?? 0;
      const x = p.thread.x ?? 0;
      const y = p.thread.y ?? 0;
      if (![depth, startZ, x, y].every(Number.isFinite) || depth < pitch * 2 || depth > p.height || startZ < 0 || startZ + depth > p.height + 0.001) throw new Error(`Gewindetiefe und Position für ${p.thread.size} müssen mindestens ${(pitch * 2).toFixed(2)} mm tief sein und innerhalb der Bauteilhöhe liegen.`);
      if (p.hollow && p.kind === 'box' && (Math.abs(x) + nominal / 2 >= p.width / 2 - p.hollow.wallThickness || Math.abs(y) + nominal / 2 >= p.depth / 2 - p.hollow.wallThickness)) throw new Error('Das Innengewinde muss vollständig innerhalb der Wand- oder Schulterfläche liegen.');
      if (p.hollow && p.kind === 'cylinder' && nominal / 2 + p.hollow.wallThickness >= outerRadius) throw new Error('Das Innengewinde ist für den vorhandenen Außendurchmesser und die Wandstärke zu groß.');
      if (p.hollow && p.kind === 'cylinder' && p.hollow.openTop && startZ <= p.hollow.bottomThickness) throw new Error('Bei einer Dose muss das Innengewinde oberhalb des Bodens am Dosenhals liegen.');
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
    if (p.kind === 'extrusion') {
      const points = p.sketchPoints;
      if (!pointInPolygon([hole.x, hole.y], points) || points.some((point, index) => distanceToSegment([hole.x, hole.y], point, points[(index + 1) % points.length]) < r)) throw new Error(`Bohrung ${i + 1} liegt außerhalb der Skizzenfläche oder zu nah an deren Rand.`);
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

function buildFigure(input: unknown) {
  const validation = validateFigureCadDocument(input);
  if (!validation.valid) throw new Error('Figuren-CAD-JSON ungültig: ' + validation.errors.join(' '));
  const document = validation.document;
  const unionShapes: any[] = [];
  const separateShapes: any[] = [];
  for (const part of document.parts) {
    const d = part.dimensions;
    const thread = part.thread ?? null;
    const threadRadius = thread ? Number(thread.size.slice(1)) / 2 : 0;
    let shape = part.kind === 'box'
      ? makeBaseBox(d.width!, d.depth!, d.height!).translate([-d.width! / 2, -d.depth! / 2, -d.height! / 2])
      : part.kind === 'cylinder'
        ? makeCylinder(thread?.mode === 'external' ? Math.max(0.1, d.diameter! / 2 - thread.clearance) : d.diameter! / 2, d.height!).translateZ(-d.height! / 2)
        : makeSphere(d.diameter! / 2);
    if (thread) {
      const threadZ = thread.startZ - d.height! / 2;
      if (thread.mode === 'external') {
        const config = metricThreadConfig(thread.size, thread.depth, true, 0);
        const helix = makeThread(config).translate([0, 0, threadZ]);
        shape = shape.fuse(helix);
      } else {
        const bore = makeCylinder(threadRadius + thread.clearance, thread.depth + 1, [0, 0, threadZ - 0.5], [0, 0, 1]);
        shape = shape.cut(bore);
        const config = metricThreadConfig(thread.size, thread.depth, false, 0);
        const helix = makeThread(config).translate([0, 0, threadZ]);
        shape = shape.fuse(helix);
      }
    }
    // Rotate around the part's local origin, then move it into figure coordinates.
    if (part.rotation.x) shape = shape.rotate(part.rotation.x, [0, 0, 0], [1, 0, 0]);
    if (part.rotation.y) shape = shape.rotate(part.rotation.y, [0, 0, 0], [0, 1, 0]);
    if (part.rotation.z) shape = shape.rotate(part.rotation.z, [0, 0, 0], [0, 0, 1]);
    shape = shape.translate([part.position.x, part.position.y, part.position.z]);
    (part.assembly === 'union' ? unionShapes : separateShapes).push(shape);
  }
  // Parts marked "union" are fused into one printable body; "separate" parts
  // remain independent solids inside the exported compound.
  let unionBody: any = null;
  for (const partShape of unionShapes) unionBody = unionBody ? unionBody.fuse(partShape) : partShape;
  const exportShapes = [...(unionBody ? [unionBody] : []), ...separateShapes];
  return { shape: exportShapes.length === 1 ? exportShapes[0] : compoundShapes(exportShapes), document };
}

/**
 * Preserve the OpenCascade B-Rep face identity in the viewport payload.
 * Each face is triangulated independently, so the browser can pick the exact
 * kernel face instead of trying to reconstruct it from a merged STL mesh.
 */
function extractCadEdges(shape: any): CadEdgeData[] {
  const edges = Array.isArray(shape.edges) ? shape.edges : [];
  return edges.map((edge: any, index: number) => {
    const start = edge.startPoint.toTuple() as [number, number, number];
    const end = edge.endPoint.toTuple() as [number, number, number];
    const dx = end[0] - start[0], dy = end[1] - start[1], dz = end[2] - start[2];
    const chord = Math.hypot(dx, dy, dz) || 1;
    const points: number[] = [];
    const sampleCount = String(edge.geomType ?? '') === 'LINE' ? 1 : 32;
    for (let sample = 0; sample <= sampleCount; sample++) {
      const point = edge.pointAt(sample / sampleCount).toTuple();
      points.push(point[0], point[1], point[2]);
    }
    return {
      edgeId: index,
      curveType: String(edge.geomType ?? 'unknown'),
      length: Number(edge.length),
      start,
      end,
      direction: [dx / chord, dy / chord, dz / chord] as [number, number, number],
      points,
    };
  });
}

function extractCadFaces(shape: any): CadFaceMesh[] {
  const faces = Array.isArray(shape.faces) ? shape.faces : [];
  return faces.map((face: any, index: number) => {
    const triangulation = face.triangulation(0);
    if (!triangulation?.vertices || !triangulation?.trianglesIndexes) {
      throw new Error(`OpenCascade-Fläche ${index + 1} konnte nicht trianguliert werden.`);
    }

    // Replicad exposes triangulation data as typed arrays in the browser runtime,
    // not necessarily plain JavaScript arrays. Convert both representations into
    // transferable plain arrays before sending them to the UI thread.
    const vertices = Array.from(triangulation.vertices as ArrayLike<number>);
    const rawIndices = Array.from(triangulation.trianglesIndexes as ArrayLike<number>);
    if (vertices.length < 9 || vertices.length % 3 !== 0 || rawIndices.length < 3 || rawIndices.length % 3 !== 0) {
      throw new Error(`OpenCascade-Fläche ${index + 1} enthält ungültige Triangulierungsdaten.`);
    }

    // OpenCascade Poly_Triangulation node indices are 1-based.
    const minIndex = Math.min(...rawIndices);
    const maxIndex = Math.max(...rawIndices);
    const indexOffset = minIndex >= 1 && maxIndex <= vertices.length / 3 ? 1 : 0;
    const triangles = rawIndices.map((value) => value - indexOffset);
    if (triangles.some((value) => !Number.isInteger(value) || value < 0 || value >= vertices.length / 3)) {
      throw new Error(`OpenCascade-Fläche ${index + 1} enthält ungültige Dreiecksindizes.`);
    }

    let area = 0;
    let nx = 0, ny = 0, nz = 0;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < vertices.length; i += 3) {
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis], vertices[i + axis]);
        max[axis] = Math.max(max[axis], vertices[i + axis]);
      }
    }
    for (let i = 0; i + 2 < triangles.length; i += 3) {
      const a = triangles[i] * 3;
      const b = triangles[i + 1] * 3;
      const c = triangles[i + 2] * 3;
      const abx = vertices[b] - vertices[a], aby = vertices[b + 1] - vertices[a + 1], abz = vertices[b + 2] - vertices[a + 2];
      const acx = vertices[c] - vertices[a], acy = vertices[c + 1] - vertices[a + 1], acz = vertices[c + 2] - vertices[a + 2];
      const cx = aby * acz - abz * acy, cy = abz * acx - abx * acz, cz = abx * acy - aby * acx;
      const magnitude = Math.hypot(cx, cy, cz);
      area += magnitude / 2;
      nx += cx; ny += cy; nz += cz;
    }
    const normalLength = Math.hypot(nx, ny, nz) || 1;
    return {
      faceId: index,
      surfaceType: String(face.geomType ?? 'unknown'),
      vertices,
      triangles,
      area,
      normal: [nx / normalLength, ny / normalLength, nz / normalLength] as [number, number, number],
      dimensions: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] as [number, number, number],
    };
  });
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
  const threadDepth = p.thread?.depth ?? p.height;
  const threadStartZ = p.thread?.z ?? 0;
  if (p.thread && (threadDepth <= 0 || threadDepth > p.height || threadStartZ < 0 || threadStartZ + threadDepth > p.height + 0.001)) {
    throw new Error('Gewindetiefe und Gewindeposition müssen vollständig innerhalb der Bauteilhöhe liegen.');
  }
  const threadConfig = p.thread?.mode === 'external' ? metricThreadConfig(p.thread.size, threadDepth, true, 0) : null;
  let shape = p.kind === 'box'
    ? makeBaseBox(p.width, p.depth, p.height)
    : p.kind === 'cylinder'
      ? makeCylinder(threadConfig?.radius ?? p.diameter / 2, p.height)
      : p.kind === 'sphere'
        ? makeSphere(p.diameter / 2)
        : (() => {
        const pen = draw(p.sketchPoints[0]);
        for (const point of p.sketchPoints.slice(1)) pen.lineTo(point);
        const profile = pen.close().sketchOnPlane('XY') as any;
        return profile.extrude(p.height);
      })();

  if (p.edgeTreatment === 'fillet') shape = shape.fillet(p.edgeAmount);
  if (p.edgeTreatment === 'chamfer') shape = shape.chamfer(p.edgeAmount);

  if (threadConfig) {
    const helicalThread = makeThread(threadConfig).translate([0, 0, threadStartZ]);
    shape = shape.fuse(helicalThread);
  }

  if (p.hollow) {
    const { wallThickness, bottomThickness, openTop } = p.hollow;
    if (p.kind === 'box') {
      const cavityHeight = openTop ? p.height - bottomThickness + 1 : p.height - bottomThickness * 2;
      const cavity = makeBaseBox(p.width - wallThickness * 2, p.depth - wallThickness * 2, cavityHeight).translate([wallThickness, wallThickness, bottomThickness]);
      shape = shape.cut(cavity);
    } else if (p.kind === 'cylinder') {
      // With an internal thread, stop the main cavity at the thread shoulder.
      // The smaller threaded bore is cut separately above this shoulder.
      const threadedNeck = p.thread?.mode === 'internal';
      const cavityTop = threadedNeck ? threadStartZ : (openTop ? p.height + 1 : p.height - bottomThickness);
      const cavityHeight = cavityTop - bottomThickness;
      if (cavityHeight <= 0) throw new Error('Die Gewindeposition lässt keinen ausreichenden Innenraum für den Hohlkörper übrig.');
      const cavity = makeCylinder((p.diameter / 2) - wallThickness, cavityHeight, [0, 0, bottomThickness], [0, 0, 1]);
      shape = shape.cut(cavity);
    } else {
      shape = shape.cut(makeSphere(p.diameter / 2 - wallThickness));
    }
  }

  if (p.thread?.mode === 'internal') {
    const x = p.kind === 'box' ? p.width / 2 + (p.thread.x ?? 0) : (p.thread.x ?? 0);
    const y = p.kind === 'box' ? p.depth / 2 + (p.thread.y ?? 0) : (p.thread.y ?? 0);
    const depth = p.thread.depth ?? p.height;
    const startZ = p.thread.z ?? 0;
    const radius = Number(p.thread.size.slice(1)) / 2;
    const bore = makeCylinder(radius, depth + 1, [x, y, startZ - 1], [0, 0, 1]);
    shape = shape.cut(bore);
    const internalConfig = metricThreadConfig(p.thread.size, depth, false, 0);
    const internalHelix = makeThread(internalConfig).translate([x, y, startZ]);
    shape = shape.fuse(internalHelix);
  }

  if (p.booleanOperation) {
    const operand = p.booleanOperation;
    let tool = operand.kind === 'box'
      ? makeBaseBox(operand.width, operand.depth, operand.height).translate([
          operand.x - operand.width / 2,
          operand.y - operand.depth / 2,
          operand.z,
        ])
      : operand.kind === 'cylinder'
        ? makeCylinder(operand.diameter / 2, operand.height, [operand.x, operand.y, operand.z], [0, 0, 1])
        : makeSphere(operand.diameter / 2).translate([operand.x, operand.y, operand.z]);
    if (operand.operation === 'union') shape = shape.fuse(tool);
    else if (operand.operation === 'subtract') shape = shape.cut(tool);
    else shape = shape.intersect(tool);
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
    let shape;
    let resultMessage: string;
    if (request.type === 'create-figure') {
      const result = buildFigure(request.document);
      shape = result.shape;
      resultMessage = `Figur "${result.document.name}" mit ${result.document.parts.length} Einzelteilen als OpenCascade-Baugruppe berechnet. STL, STEP und 3MF wurden erzeugt.`;
    } else {
      const p = request.parameters;
      shape = buildShape(p);
      const label = p.kind === 'box' ? 'Quader' : p.kind === 'cylinder' ? 'Zylinder' : p.kind === 'sphere' ? 'Kugel' : 'Skizzen-Extrusion';
      const blindCount = p.holes.filter((hole) => hole.depth !== undefined).length;
      const holeText = p.holes.length === 1 ? '1 Bohrung' : `${p.holes.length} Bohrungen`;
      const blindText = blindCount ? `, davon ${blindCount} Sackloch${blindCount === 1 ? '' : 'bohrungen'}` : '';
      const threadText = p.thread ? `; metrisches ${p.thread.mode === 'external' ? 'Außen' : 'Innen'}gewinde ${p.thread.size} als Helix erzeugt` : '';
      const booleanText = p.booleanOperation ? `; boolesche ${p.booleanOperation.operation === 'union' ? 'Vereinigung' : p.booleanOperation.operation === 'subtract' ? 'Differenz' : 'Schnittmenge'} mit zweitem ${p.booleanOperation.kind === 'box' ? 'Quader' : p.booleanOperation.kind === 'cylinder' ? 'Zylinder' : 'Kugel'} berechnet` : '';
      const hollowText = p.hollow ? `; Hohlkörper mit ${p.hollow.wallThickness} mm Wandstärke${p.kind === 'sphere' ? '' : ` und ${p.hollow.bottomThickness} mm Bodenstärke (${p.hollow.openTop ? 'oben offen' : 'geschlossen'})`}` : '';
      resultMessage = `${label} als OpenCascade-Volumenkörper berechnet; ${holeText} berücksichtigt${blindText}${threadText}${hollowText}${booleanText}. STL, STEP und 3MF wurden erzeugt.`;
    }
    // Mesh the complete B-Rep before asking individual faces for their
    // triangulation. Replicad creates the OpenCascade face triangulations as
    // part of STL meshing; before that, Face.triangulation() can return null.
    const stl = await shape.blobSTL({ binary: true, tolerance: 0.08, angularTolerance: 0.08 }).arrayBuffer();
    const faces = extractCadFaces(shape);
    const edges = extractCadEdges(shape);
    const step = await shape.blobSTEP().arrayBuffer();
    const threeMf = create3MF(stl);
    const response: CadWorkerResponse = {
      id: request.id, type: 'primitive-result', status: 'ready',
      message: resultMessage,
      stl, step, threeMf, faces, edges,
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

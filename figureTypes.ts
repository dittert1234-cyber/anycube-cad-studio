/** Versioned, provider-independent scene format for multi-part AI figure designs. */
export type FigurePrimitiveKind = 'box' | 'cylinder' | 'sphere';

export type FigurePart = {
  id: string;
  name: string;
  kind: FigurePrimitiveKind;
  /** Optional ordered boolean operation for the build123d engine. */
  operation?: 'add' | 'cut' | 'intersect';
  /** Dimensions in millimetres. Only dimensions required by kind are used. */
  dimensions: {
    width?: number;
    depth?: number;
    height?: number;
    diameter?: number;
  };
  /** Position in millimetres relative to the figure origin. */
  position: { x: number; y: number; z: number };
  /** Euler rotation in degrees. */
  rotation: { x: number; y: number; z: number };
  /** Optional parent part; transforms are still expressed in figure coordinates in v1. */
  parentId: string | null;
  /** union = intended to fuse with the main printable body; separate = its own printable body. */
  assembly: 'union' | 'separate';
};

export type FigureCadDocument = {
  schema: 'anycube.figure';
  version: 1;
  name: string;
  units: 'mm';
  targetHeight: number;
  parts: FigurePart[];
};

export type FigureValidationResult =
  | { valid: true; document: FigureCadDocument }
  | { valid: false; errors: string[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const hasOnlyKeys = (value: Record<string, unknown>, allowed: string[]) =>
  Object.keys(value).every((key) => allowed.includes(key));

const positiveDimension = (value: unknown): value is number =>
  isFiniteNumber(value) && value > 0 && value <= 2000;

/**
 * Validates untrusted JSON returned by an AI before it can reach the CAD kernel.
 * It deliberately validates structure and safe numeric ranges, not printability:
 * geometric intersections and minimum wall thickness require kernel-level checks.
 */
export function validateFigureCadDocument(input: unknown): FigureValidationResult {
  const errors: string[] = [];
  if (!isRecord(input)) return { valid: false, errors: ['Die Eingabe muss ein JSON-Objekt sein.'] };

  if (!hasOnlyKeys(input, ['schema', 'version', 'name', 'units', 'targetHeight', 'parts'])) errors.push('Das Figuren-JSON enthält unbekannte Eigenschaften.');
  if (input.schema !== 'anycube.figure') errors.push('schema muss "anycube.figure" sein.');
  if (input.version !== 1) errors.push('Nur Figure-CAD-Version 1 wird unterstützt.');
  if (input.units !== 'mm') errors.push('Alle Maße müssen in mm angegeben sein.');
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 100) {
    errors.push('Der Figurenname muss 1 bis 100 Zeichen lang sein.');
  }
  if (!positiveDimension(input.targetHeight)) errors.push('targetHeight muss zwischen 0 und 2000 mm liegen.');
  if (!Array.isArray(input.parts) || input.parts.length < 1 || input.parts.length > 100) {
    errors.push('Eine Figur benötigt 1 bis 100 Einzelteile.');
    return { valid: false, errors };
  }

  const ids = new Set<string>();
  const parts: FigurePart[] = [];
  for (const [index, rawPart] of input.parts.entries()) {
    const prefix = 'Teil ' + (index + 1) + ': ';
    if (!isRecord(rawPart)) {
      errors.push(prefix + 'Ungültiger Eintrag.');
      continue;
    }
    if (!hasOnlyKeys(rawPart, ['id', 'name', 'kind', 'dimensions', 'position', 'rotation', 'parentId', 'assembly', 'operation'])) errors.push(prefix + 'Unbekannte Eigenschaften sind nicht erlaubt.');
    const { id, name, kind, dimensions, position, rotation, parentId, assembly, operation } = rawPart;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(id)) {
      errors.push(prefix + 'id darf nur Buchstaben, Zahlen, _ und - enthalten (max. 40 Zeichen).');
      continue;
    }
    if (ids.has(id)) errors.push(prefix + 'id "' + id + '" ist doppelt.');
    ids.add(id);
    if (typeof name !== 'string' || !name.trim() || name.length > 80) errors.push(prefix + 'name muss 1 bis 80 Zeichen lang sein.');
    if (kind !== 'box' && kind !== 'cylinder' && kind !== 'sphere') errors.push(prefix + 'kind muss box, cylinder oder sphere sein.');
    if (!isRecord(dimensions)) {
      errors.push(prefix + 'dimensions fehlt.');
    } else if (!hasOnlyKeys(dimensions, ['width', 'depth', 'height', 'diameter'])) {
      errors.push(prefix + 'dimensions enthält unbekannte Eigenschaften.');
    } else if (kind === 'box') {
      if (!positiveDimension(dimensions.width) || !positiveDimension(dimensions.depth) || !positiveDimension(dimensions.height)) {
        errors.push(prefix + 'Quader benötigen width, depth und height zwischen 0 und 2000 mm.');
      }
    } else if (kind === 'cylinder') {
      if (!positiveDimension(dimensions.diameter) || !positiveDimension(dimensions.height)) {
        errors.push(prefix + 'Zylinder benötigen diameter und height zwischen 0 und 2000 mm.');
      }
    } else if (kind === 'sphere' && !positiveDimension(dimensions.diameter)) {
      errors.push(prefix + 'Kugeln benötigen diameter zwischen 0 und 2000 mm.');
    }
    for (const [label, vector] of [['position', position], ['rotation', rotation]] as const) {
      if (!isRecord(vector) || !['x', 'y', 'z'].every((axis) => isFiniteNumber(vector[axis]))) {
        errors.push(prefix + label + ' muss gültige x/y/z-Werte enthalten.');
      } else if (label === 'position' && !['x', 'y', 'z'].every((axis) => Math.abs(vector[axis] as number) <= 5000)) {
        errors.push(prefix + 'Positionen dürfen maximal 5000 mm vom Ursprung entfernt sein.');
      } else if (label === 'rotation' && !['x', 'y', 'z'].every((axis) => Math.abs(vector[axis] as number) <= 36000)) {
        errors.push(prefix + 'Drehwinkel dürfen maximal ±36000 Grad betragen.');
      }
    }
    if (parentId !== null && typeof parentId !== 'string') errors.push(prefix + 'parentId muss eine Teil-ID oder null sein.');
    if (assembly !== 'union' && assembly !== 'separate') errors.push(prefix + 'assembly muss union oder separate sein.');
    if (operation !== undefined && operation !== 'add' && operation !== 'cut' && operation !== 'intersect') errors.push(prefix + 'operation muss add, cut oder intersect sein.');

    if (typeof name === 'string' && (kind === 'box' || kind === 'cylinder' || kind === 'sphere') &&
        isRecord(dimensions) && isRecord(position) && isRecord(rotation) &&
        ['x', 'y', 'z'].every((axis) => isFiniteNumber(position[axis]) && isFiniteNumber(rotation[axis])) &&
        (parentId === null || typeof parentId === 'string') &&
        (assembly === 'union' || assembly === 'separate')) {
      parts.push({
        id, name, kind, operation: (operation as FigurePart['operation']) ?? 'add',
        dimensions: dimensions as FigurePart['dimensions'],
        position: position as FigurePart['position'],
        rotation: rotation as FigurePart['rotation'],
        parentId: parentId as string | null,
        assembly,
      });
    }
  }

  const validPartIds = new Set(parts.map((part) => part.id));
  for (const part of parts) {
    if (part.parentId !== null && !validPartIds.has(part.parentId)) {
      errors.push('Teil "' + part.id + '": parentId "' + part.parentId + '" verweist auf kein gültiges Teil.');
    }
    if (part.parentId === part.id) errors.push('Teil "' + part.id + '" darf nicht sein eigener Elternteil sein.');
  }

  // Reject parent cycles so a later assembly/transform traversal cannot loop forever.
  const parentById = new Map(parts.map((part) => [part.id, part.parentId]));
  for (const part of parts) {
    const visited = new Set<string>([part.id]);
    let current = part.parentId;
    while (current) {
      if (visited.has(current)) {
        errors.push('Die Elternstruktur enthält einen Zyklus bei Teil "' + part.id + '".');
        break;
      }
      visited.add(current);
      current = parentById.get(current) ?? null;
    }
  }

  if (errors.length) return { valid: false, errors };
  return {
    valid: true,
    document: input as unknown as FigureCadDocument,
  };
}

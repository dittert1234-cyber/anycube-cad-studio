export type CadFeatureKind = 'box' | 'cylinder' | 'sphere' | 'cone' | 'torus' | 'extruded_profile';
export type CadOperation = 'add' | 'union' | 'cut' | 'intersect' | 'separate';

export type CadPlanFeature = {
  id: string;
  name: string;
  kind: CadFeatureKind;
  dimensions: [number, number, number];
  position: [number, number, number];
  operation: CadOperation;
  stage_note: string;
  profile?: [number, number][];
};

export type ValidatedCadPlan = {
  name: string;
  features: CadPlanFeature[];
};

const kinds = new Set<CadFeatureKind>(['box', 'cylinder', 'sphere', 'cone', 'torus', 'extruded_profile']);
const operations = new Set<CadOperation>(['add', 'union', 'cut', 'intersect', 'separate']);
const finiteTuple = (value: unknown, length: number, limit: number) =>
  Array.isArray(value) && value.length === length &&
  value.every((part) => typeof part === 'number' && Number.isFinite(part) && Math.abs(part) <= limit);

/** Validate and normalize untrusted LLM output before it reaches the CAD service. */
export function validateCadPlan(input: unknown): { valid: true; plan: ValidatedCadPlan } | { valid: false; errors: string[] } {
  const errors: string[] = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { valid: false, errors: ['Die KI-Antwort ist kein JSON-Objekt.'] };
  const raw = input as Record<string, unknown>;
  if (!Array.isArray(raw.features) || raw.features.length < 1 || raw.features.length > 60) {
    return { valid: false, errors: ['Der Plan muss zwischen 1 und 60 CAD-Features enthalten.'] };
  }
  const ids = new Set<string>();
  const features: CadPlanFeature[] = [];
  raw.features.forEach((item, index) => {
    const prefix = 'Feature ' + (index + 1) + ': ';
    if (!item || typeof item !== 'object' || Array.isArray(item)) { errors.push(prefix + 'kein gültiges Objekt.'); return; }
    const f = item as Record<string, unknown>;
    if (typeof f.id !== 'string' || !f.id.trim() || f.id.length > 80 || ids.has(f.id)) errors.push(prefix + 'ID fehlt, ist zu lang oder doppelt.');
    else ids.add(f.id);
    if (typeof f.name !== 'string' || !f.name.trim() || f.name.length > 120) errors.push(prefix + 'Name fehlt oder ist ungültig.');
    if (typeof f.kind !== 'string' || !kinds.has(f.kind as CadFeatureKind)) errors.push(prefix + 'Form wird nicht unterstützt.');
    if (!finiteTuple(f.dimensions, 3, 2000) || (Array.isArray(f.dimensions) && f.dimensions.some((v) => typeof v !== 'number' || v <= 0))) {
      errors.push(prefix + 'drei positive Maße bis 2000 mm erforderlich.');
    }
    const dimensions = f.dimensions as number[];
    if (Array.isArray(f.dimensions) && f.dimensions.length === 3 && f.kind === 'sphere' && Math.max(...dimensions) - Math.min(...dimensions) > 1e-6) errors.push(prefix + 'Kugel benötigt drei gleiche Durchmesser.');
    if (Array.isArray(f.dimensions) && f.dimensions.length === 3 && f.kind === 'cylinder' && Math.abs(dimensions[0] - dimensions[1]) > 1e-6) errors.push(prefix + 'Zylinder benötigt gleiche X- und Y-Durchmesser.');
    if (Array.isArray(f.dimensions) && f.dimensions.length === 3 && f.kind === 'torus' && dimensions[1] >= dimensions[0]) errors.push(prefix + 'Torus: Rohrdurchmesser muss kleiner als Außendurchmesser sein.');
    if (f.position !== undefined && !finiteTuple(f.position, 3, 5000)) errors.push(prefix + 'Position muss aus drei Zahlen innerhalb ±5000 mm bestehen.');
    const operation = f.operation === undefined ? 'separate' : f.operation;
    if (typeof operation !== 'string' || !operations.has(operation as CadOperation)) errors.push(prefix + 'Boolesche Operation ist ungültig.');
    let profile: [number, number][] | undefined;
    if (f.kind === 'extruded_profile') {
      if (!Array.isArray(f.profile) || f.profile.length < 3 || f.profile.length > 300 ||
        !f.profile.every((point) => finiteTuple(point, 2, 2000))) errors.push(prefix + 'Profil benötigt 3 bis 300 gültige 2D-Punkte.');
      else profile = f.profile as [number, number][];
    }
    if (typeof f.id === 'string' && f.id.trim() && typeof f.name === 'string' && f.name.trim() &&
      typeof f.kind === 'string' && kinds.has(f.kind as CadFeatureKind) && finiteTuple(f.dimensions, 3, 2000) &&
      (f.dimensions as number[]).every((v) => v > 0) &&
      (f.position === undefined || finiteTuple(f.position, 3, 5000)) &&
      typeof operation === 'string' && operations.has(operation as CadOperation) &&
      (f.kind !== 'extruded_profile' || profile)) {
      features.push({
        id: f.id, name: f.name, kind: f.kind as CadFeatureKind,
        dimensions: f.dimensions as [number, number, number],
        position: (f.position ?? [0, 0, 0]) as [number, number, number],
        operation: operation as CadOperation,
        stage_note: typeof f.stage_note === 'string' ? f.stage_note.slice(0, 500) : '',
        ...(profile ? { profile } : {}),
      });
    }
  });
  if (errors.length) return { valid: false, errors: errors.slice(0, 12) };
  return { valid: true, plan: { name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.slice(0, 120) : 'Anycube CAD Modell', features } };
}

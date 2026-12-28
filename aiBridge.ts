import type { PrimitiveParameters } from './kernelTypes';

export type AnycubeBridgeStatus = {
  ready: boolean;
  busy: boolean;
  kernel: string;
  parameters: unknown;
  modelBuilt: boolean;
};
export type AnycubeBridge = {
  version: "1.0";
  getStatus(): AnycubeBridgeStatus;
  createPrimitive(parameters?: Record<string, unknown>): Promise<{ ok: boolean; message: string }>;
  getScreenshot(): string | null;
};

const allowedKeys = new Set([
  "kind", "width", "depth", "height", "diameter", "edgeTreatment", "edgeAmount",
]);

/** Merge only validated primitive-level fields; reject unknown or malformed remote input. */
export function mergePrimitiveParameters(
  current: PrimitiveParameters,
  input: Record<string, unknown>,
): PrimitiveParameters {
  const next = { ...current };
  for (const [key, value] of Object.entries(input)) {
    if (!allowedKeys.has(key)) throw new Error(`Nicht unterstütztes KI-CAD-Feld: ${key}`);
    if (key === "kind") {
      if (value !== "box" && value !== "cylinder" && value !== "sphere" && value !== "extrusion") {
        throw new Error("Ungültige Grundform.");
      }
      next.kind = value;
    } else if (key === "edgeTreatment") {
      if (value !== "none" && value !== "fillet" && value !== "chamfer") {
        throw new Error("Ungültige Kantenbearbeitung.");
      }
      next.edgeTreatment = value;
    } else {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new Error(`Ungültiger Zahlenwert für ${key}.`);
      }
      if (key !== "edgeAmount" && (value <= 0 || value > 2000)) {
        throw new Error(`${key} muss größer als 0 und höchstens 2000 mm sein.`);
      }
      if (key === "edgeAmount" && (value < 0 || value > 100)) {
        throw new Error("Kantenmaß muss zwischen 0 und 100 mm liegen.");
      }
      (next as unknown as Record<string, unknown>)[key] = value;
    }
  }
  return next;
}

declare global {
  interface Window { anycube?: AnycubeBridge }
}
export function installAnycubeBridge(bridge: AnycubeBridge) {
  window.anycube = bridge;
  window.dispatchEvent(new CustomEvent("anycube:bridge-ready", { detail: { version: bridge.version } }));
  return () => { if (window.anycube === bridge) delete window.anycube; };
}

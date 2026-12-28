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
declare global {
  interface Window { anycube?: AnycubeBridge }
}
export function installAnycubeBridge(bridge: AnycubeBridge) {
  window.anycube = bridge;
  window.dispatchEvent(new CustomEvent("anycube:bridge-ready", { detail: { version: bridge.version } }));
  return () => { if (window.anycube === bridge) delete window.anycube; };
}

export type PrimitiveKind = 'box' | 'cylinder' | 'sphere';
export type EdgeTreatment = 'none' | 'fillet' | 'chamfer';
export type PrimitiveParameters = {
  kind: PrimitiveKind;
  width: number;
  depth: number;
  height: number;
  diameter: number;
  edgeTreatment: EdgeTreatment;
  edgeAmount: number;
  holeEnabled: boolean;
  holeDiameter: number;
};
export type CadKernelStatus = 'not-initialized' | 'initializing' | 'ready' | 'error';
export type CadWorkerCommand =\n  | { type: 'initialize' }\n  | { type: 'create-primitive'; parameters: PrimitiveParameters };\nexport type CadWorkerRequest =
  | { id: number; type: 'initialize' }
  | { id: number; type: 'create-primitive'; parameters: PrimitiveParameters };
export type CadWorkerResponse =
  | { id: number; type: 'status'; status: CadKernelStatus; message: string }
  | { id: number; type: 'operation-error'; status: 'ready'; message: string }
  | { id: number; type: 'primitive-result'; status: 'ready'; message: string; stl: ArrayBuffer; step: ArrayBuffer };

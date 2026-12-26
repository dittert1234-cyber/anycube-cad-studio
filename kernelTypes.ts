export type PrimitiveKind = 'box' | 'cylinder' | 'sphere';
export type PrimitiveParameters = { kind: PrimitiveKind; width: number; depth: number; height: number; diameter: number };
export type CadKernelStatus = 'not-initialized' | 'initializing' | 'ready' | 'error';
export type CadWorkerRequest =
  | { id: number; type: 'initialize' }
  | { id: number; type: 'create-primitive'; parameters: PrimitiveParameters };
export type CadWorkerResponse =
  | { id: number; type: 'status'; status: CadKernelStatus; message: string }
  | { id: number; type: 'primitive-result'; status: CadKernelStatus; message: string; stl: ArrayBuffer };

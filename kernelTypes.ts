export type PrimitiveKind = 'box' | 'cylinder' | 'sphere';
export type PrimitiveParameters = {
  kind: PrimitiveKind;
  width: number;
  depth: number;
  height: number;
  diameter: number;
};

export type CadKernelStatus = 'not-initialized' | 'initializing' | 'ready' | 'error';
export type CadWorkerRequest = { id: number; type: 'initialize' };
export type CadWorkerResponse = { id: number; type: 'status'; status: CadKernelStatus; message: string };

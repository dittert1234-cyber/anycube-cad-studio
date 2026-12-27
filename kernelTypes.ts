export type PrimitiveKind = 'box' | 'cylinder' | 'sphere' | 'extrusion';
export type SketchPoint = [number, number];
export type EdgeTreatment = 'none' | 'fillet' | 'chamfer';
export type HoleDefinition = { id: string; x: number; y: number; diameter: number; depth?: number };
export type ThreadSize = 'M3' | 'M4' | 'M5' | 'M6' | 'M8' | 'M10' | 'M12';
export type ThreadDefinition = { mode: 'external' | 'internal'; size: ThreadSize; x?: number; y?: number; depth?: number };
export type HollowDefinition = { wallThickness: number; bottomThickness: number; openTop: boolean };
export type BooleanDefinition = { operation: 'union' | 'subtract' | 'intersect'; kind: 'box' | 'cylinder' | 'sphere'; width: number; depth: number; height: number; diameter: number; x: number; y: number; z: number };
export type PrimitiveParameters = {
  kind: PrimitiveKind;
  width: number;
  depth: number;
  height: number;
  diameter: number;
  edgeTreatment: EdgeTreatment;
  edgeAmount: number;
  holes: HoleDefinition[];
  thread: ThreadDefinition | null;
  hollow: HollowDefinition | null;
  sketchPoints: SketchPoint[];
  booleanOperation: BooleanDefinition | null;
};
export type CadKernelStatus = 'not-initialized' | 'initializing' | 'ready' | 'error';
import type { FigureCadDocument } from './figureTypes';

export type ModelTransform = {
  position: [number, number, number];
  rotation: [number, number, number];
  scale: number;
};
export const defaultModelTransform: ModelTransform = {
  position: [0, 0, 0], rotation: [0, 0, 0], scale: 1,
};
export type CadWorkerCommand =
  | { type: 'initialize' }
  | { type: 'create-primitive'; parameters: PrimitiveParameters; transform?: ModelTransform }
  | { type: 'create-figure'; document: FigureCadDocument };
export type CadWorkerRequest = ({ id: number } & CadWorkerCommand);
export type CadFaceMesh = { faceId: number; surfaceType: string; vertices: number[]; triangles: number[]; area: number; normal: [number, number, number]; dimensions: [number, number, number] };
export type CadEdgeData = { edgeId: number; curveType: string; length: number; start: [number, number, number]; end: [number, number, number]; direction: [number, number, number]; points: number[] };
export type CadWorkerResponse =
  | { id: number; type: 'status'; status: CadKernelStatus; message: string }
  | { id: number; type: 'operation-error'; status: 'ready'; message: string }
  | { id: number; type: 'primitive-result'; status: 'ready'; message: string; stl: ArrayBuffer; step: ArrayBuffer; threeMf: ArrayBuffer; faces: CadFaceMesh[]; edges: CadEdgeData[] };
